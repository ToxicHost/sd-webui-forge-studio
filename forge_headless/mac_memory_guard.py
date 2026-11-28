"""Stop a job before it drowns a Mac in swap. MAC2.

On a Mac the GPU shares the machine's memory, and Metal lets a job grow well
past what fits before it raises an out-of-memory error; macOS meets the
difference with compression and swap. The first real Mac run (M4 Pro, 24 GB)
reached 47 GB, 20 GB of it on the SSD, and the whole machine lagged for half
an hour. Neo and the Extension have nothing that watches for this
(Evidence/source-review/MAC2-mac-memory-safeguards.md).

While a job runs on the Apple GPU, `MemoryGuard` samples, once a second:

- how much swap has grown since the job started (`psutil.swap_memory`);
- macOS's own memory-pressure level (`kern.memorystatus_vm_pressure_level`:
  1 normal, 2 warning, 4 critical -- the red in Activity Monitor).

**Soft stop** -- swap grew by `soft_swap_gib`, or pressure stayed critical for
`critical_seconds`: the job is asked to stop at its next step and fails with
a sentence saying why. **Hard stop** -- after a soft stop, swap grew by
`hard_swap_gib` in total, or pressure stayed critical for `hard_seconds`:
something that cannot be interrupted (one huge decode) is still eating the
machine, so Studio exits. The launcher's supervisor (OOM1) restarts it and the
page shows the crash notice. Losing the job is better than freezing the Mac.

Mac only: `enabled_here()` is False unless the engine runs on MPS. Owners who
want the old behaviour start Studio with `STUDIO_MAC_MEMORY_GUARD=off`.
Never raises into the job; a reading it cannot take is simply not used.
"""

from __future__ import annotations

import logging
import os
import sys
import threading
import time
from typing import Any, Callable

LOG = logging.getLogger("studio.mac_memory")

GIB = 1024 ** 3

#: Environment switch. Anything in OFF_VALUES turns the guard off.
ENV_SWITCH = "STUDIO_MAC_MEMORY_GUARD"
OFF_VALUES = frozenset({"0", "off", "false", "no"})

#: macOS memory-pressure levels (`sys/kern_memorystatus.h`).
PRESSURE_CRITICAL = 4

SOFT_MESSAGE = (
    "Stopped to protect this Mac: it ran out of memory and started using the "
    "disk as memory ({detail}). Try a smaller size, a lower Hires scale, or "
    "close other apps, then generate again."
)
HARD_MESSAGE = (
    "Studio closed itself to protect this Mac: memory kept running out after "
    "the job was stopped ({detail}). Studio will restart; your canvas and "
    "settings are kept."
)


def swap_used() -> int | None:
    try:
        import psutil  # noqa: PLC0415

        return int(psutil.swap_memory().used)
    except Exception:  # noqa: BLE001 - no reading, no decision from it
        return None


def pressure_level() -> int | None:
    """macOS's memory-pressure level, or None anywhere it cannot be read."""

    if sys.platform != "darwin":
        return None
    try:
        import ctypes  # noqa: PLC0415
        import ctypes.util  # noqa: PLC0415

        libc = ctypes.CDLL(ctypes.util.find_library("c"), use_errno=True)
        value = ctypes.c_int(0)
        size = ctypes.c_size_t(ctypes.sizeof(value))
        if libc.sysctlbyname(b"kern.memorystatus_vm_pressure_level",
                             ctypes.byref(value), ctypes.byref(size), None, 0) != 0:
            return None
        return int(value.value)
    except Exception:  # noqa: BLE001
        return None


def enabled_here(memory_management: Any = None, environ: Any = None) -> bool:
    """True only when the engine runs on Apple's GPU and nobody turned it off."""

    environ = os.environ if environ is None else environ
    if str(environ.get(ENV_SWITCH, "")).strip().lower() in OFF_VALUES:
        return False
    if memory_management is None:
        memory_management = sys.modules.get("backend.memory_management")
    if memory_management is None:
        return False
    try:
        return bool(memory_management.mps_mode())
    except Exception:  # noqa: BLE001
        return False


def _hard_exit(message: str) -> None:
    LOG.critical(message)
    for stream in (sys.stdout, sys.stderr):
        try:
            print(f"Studio: {message}", file=stream, flush=True)
            break
        except Exception:  # noqa: BLE001
            continue
    os._exit(75)  # noqa: SLF001 - a frozen job cannot be unwound any other way


class MemoryGuard:
    """Watch one job. `start()` before it runs, `stop()` after; idempotent."""

    def __init__(self, on_soft_stop: Callable[[str], None], *,
                 soft_swap_gib: float = 3.0, hard_swap_gib: float = 8.0,
                 critical_seconds: float = 5.0, hard_seconds: float = 45.0,
                 interval: float = 1.0,
                 read_swap: Callable[[], int | None] = swap_used,
                 read_pressure: Callable[[], int | None] = pressure_level,
                 clock: Callable[[], float] = time.monotonic,
                 hard_exit: Callable[[str], None] = _hard_exit) -> None:
        self._on_soft_stop = on_soft_stop
        self._soft_swap = int(soft_swap_gib * GIB)
        self._hard_swap = int(hard_swap_gib * GIB)
        self._critical_seconds = float(critical_seconds)
        self._hard_seconds = float(hard_seconds)
        self._interval = float(interval)
        self._read_swap = read_swap
        self._read_pressure = read_pressure
        self._clock = clock
        self._hard_exit = hard_exit
        self._baseline: int | None = None
        self._critical_since: float | None = None
        self._soft_at: float | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        #: The sentence the job failed with, once the guard stopped it.
        self.message: str = ""

    @property
    def tripped(self) -> bool:
        return bool(self.message)

    def start(self) -> "MemoryGuard":
        self._baseline = self._read_swap()
        self._thread = threading.Thread(target=self._run, name="studio-mac-memory-guard",
                                        daemon=True)
        self._thread.start()
        return self

    def stop(self) -> None:
        self._stop.set()
        thread = self._thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=2.0)

    def __enter__(self) -> "MemoryGuard":
        return self.start()

    def __exit__(self, *_exc: Any) -> None:
        self.stop()

    def _run(self) -> None:
        while not self._stop.wait(self._interval):
            try:
                if self.check():
                    return
            except Exception:  # noqa: BLE001 - the guard must never hurt the job
                LOG.debug("memory guard reading failed", exc_info=True)

    def check(self) -> bool:
        """One sample. True once a hard stop was called (the loop ends)."""

        now = self._clock()
        swap = self._read_swap()
        grown = 0
        if swap is not None:
            if self._baseline is None:
                self._baseline = swap
            grown = max(0, swap - self._baseline)
        level = self._read_pressure()
        if level is not None and level >= PRESSURE_CRITICAL:
            if self._critical_since is None:
                self._critical_since = now
        else:
            self._critical_since = None
        critical_for = 0.0 if self._critical_since is None else now - self._critical_since
        detail = f"swap grew {grown / GIB:.1f} GB"
        if critical_for:
            detail += f", memory pressure critical for {critical_for:.0f} s"

        if self._soft_at is None:
            if grown >= self._soft_swap or critical_for >= self._critical_seconds:
                self._soft_at = now
                self.message = SOFT_MESSAGE.format(detail=detail)
                LOG.warning(self.message)
                try:
                    self._on_soft_stop(self.message)
                except Exception:  # noqa: BLE001
                    LOG.warning("memory guard could not stop the job", exc_info=True)
            return False
        if grown >= self._hard_swap or critical_for >= self._hard_seconds:
            self._hard_exit(HARD_MESSAGE.format(detail=detail))
            return True
        return False


__all__ = (
    "ENV_SWITCH",
    "HARD_MESSAGE",
    "MemoryGuard",
    "PRESSURE_CRITICAL",
    "SOFT_MESSAGE",
    "enabled_here",
    "pressure_level",
    "swap_used",
)
