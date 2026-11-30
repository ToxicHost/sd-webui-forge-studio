"""Which GPU Studio runs on. G1.

Neo takes `--gpu-device-id N` and turns it into `CUDA_VISIBLE_DEVICES=N`
before torch loads (`modules_forge/initialization.py:31-33`). Studio never
runs that code and never passes the flag, so it always used the first card.
This is the same mechanism, driven by a Settings choice instead of a command
line:

  * `list_gpus()` asks `nvidia-smi`, which sees every card without starting
    CUDA in this process (torch, once loaded, sees only the visible ones);
  * `apply_choice(choice)` runs at start-up, BEFORE the first torch import,
    exactly where `runtime_options.apply_environment` sets the allocator.
    It also sets `CUDA_DEVICE_ORDER=PCI_BUS_ID`: CUDA otherwise orders cards
    fastest-first while `nvidia-smi` numbers them by bus, so "card 1" in the
    list could have meant a different card to CUDA.

A choice takes effect at the next start; a running engine cannot move its
models to another card. `CUDA_VISIBLE_DEVICES` already set in the environment
(Start-Studio.bat, the escape hatch) wins over Settings, and says so.

AMD cards (AMD1), when the installed torch is a ROCm build:

  * PyTorch's ROCm wheels bring their own ROCm libraries, so `rocm-smi` is
    usually absent. The cards are listed by a child process of THIS
    interpreter's torch, with every visibility variable removed, so names,
    memory and order are HIP's own -- the order `HIP_VISIBLE_DEVICES` indexes.
    The child takes seconds, so the answer is kept for the process: cards do
    not change while Studio runs.
  * The choice is applied with `HIP_VISIBLE_DEVICES`. `HIP_VISIBLE_DEVICES` or
    `ROCR_VISIBLE_DEVICES` already set is the escape hatch, as
    `CUDA_VISIBLE_DEVICES` is.

Source review: Evidence/source-review/G1-gpu-selector.md,
Evidence/source-review/AMD1-linux-rocm.md
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from typing import Any, Callable

#: What `apply_choice` did at this start, for Settings to show.
STARTUP: dict[str, Any] = {"requested": "auto", "applied": None, "source": "default"}

#: Variables that hide cards from CUDA or HIP. Any of them set by hand wins.
VISIBILITY_VARIABLES = ("CUDA_VISIBLE_DEVICES", "HIP_VISIBLE_DEVICES", "ROCR_VISIBLE_DEVICES")

#: The ROCm listing, once per process (see the module docstring).
_ROCM_CACHE: list[dict[str, Any]] | None = None

_ROCM_LISTING = (
    "import json, torch\n"
    "cards = []\n"
    "if torch.cuda.is_available():\n"
    "    for i in range(torch.cuda.device_count()):\n"
    "        p = torch.cuda.get_device_properties(i)\n"
    "        cards.append({'index': i, 'name': str(p.name),\n"
    "                      'memory_gb': round(p.total_memory / 1024 ** 3, 1)})\n"
    "print(json.dumps(cards))\n"
)


def _torch_is_rocm() -> bool:
    try:
        from modules.accelerator_probe import torch_is_rocm

        return torch_is_rocm()
    except Exception:  # noqa: BLE001 - unknown is "not ROCm", the old answer
        return False


def list_gpus(run: Callable[..., Any] = subprocess.run,
              rocm: bool | None = None) -> list[dict[str, Any]]:
    """`[{"index", "name", "memory_gb"}]` in the order the choice indexes. Never raises.

    nvidia-smi's (bus) order on CUDA; HIP's own order on a ROCm build.
    """

    if _torch_is_rocm() if rocm is None else rocm:
        return list_rocm_gpus(run)
    tool = shutil.which("nvidia-smi")
    if tool is None:
        return []
    try:
        done = run([tool, "--query-gpu=index,name,memory.total", "--format=csv,noheader,nounits"],
                   capture_output=True, text=True, timeout=10, check=False)
    except (OSError, subprocess.SubprocessError):
        return []
    if getattr(done, "returncode", 1) != 0:
        return []
    return parse_nvidia_smi(getattr(done, "stdout", "") or "")


def parse_nvidia_smi(text: str) -> list[dict[str, Any]]:
    gpus = []
    for line in text.splitlines():
        parts = [part.strip() for part in line.split(",")]
        if len(parts) < 3 or not parts[0].isdigit():
            continue
        try:
            memory_gb = round(float(parts[-1]) / 1024, 1)
        except ValueError:
            memory_gb = None
        gpus.append({"index": int(parts[0]), "name": ", ".join(parts[1:-1]), "memory_gb": memory_gb})
    return gpus


def list_rocm_gpus(run: Callable[..., Any] = subprocess.run) -> list[dict[str, Any]]:
    """AMD cards as this interpreter's ROCm torch sees them, unhidden. Never raises."""

    global _ROCM_CACHE
    if _ROCM_CACHE is not None:
        return [dict(card) for card in _ROCM_CACHE]
    environment = {key: value for key, value in os.environ.items()
                   if key not in VISIBILITY_VARIABLES}
    try:
        done = run([sys.executable, "-c", _ROCM_LISTING], capture_output=True,
                   text=True, timeout=120, check=False, env=environment)
    except (OSError, subprocess.SubprocessError):
        return []
    if getattr(done, "returncode", 1) != 0:
        return []
    cards = parse_rocm_listing(getattr(done, "stdout", "") or "")
    _ROCM_CACHE = cards
    return [dict(card) for card in cards]


def parse_rocm_listing(text: str) -> list[dict[str, Any]]:
    """The child's JSON line, checked field by field; anything else lists nothing."""

    lines = [line for line in text.splitlines() if line.strip().startswith("[")]
    if not lines:
        return []
    try:
        raw = json.loads(lines[-1])
    except ValueError:
        return []
    cards = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("index"), int):
            continue
        memory = item.get("memory_gb")
        cards.append({"index": item["index"], "name": str(item.get("name") or "AMD GPU"),
                      "memory_gb": memory if isinstance(memory, (int, float)) else None})
    return cards


def apply_choice(choice: Any, environ: Any = None, modules: Any = None,
                 rocm: bool | None = None) -> dict[str, Any]:
    """Make the chosen card the only visible one. Before torch, or not at all."""

    environ = os.environ if environ is None else environ
    modules = sys.modules if modules is None else modules
    requested = str(choice or "auto").strip() or "auto"
    state = {"requested": requested, "applied": None, "source": "default"}
    preset = next((name for name in VISIBILITY_VARIABLES
                   if environ.get(name) not in (None, "")), None)
    if preset is not None:
        state.update(applied=environ[preset], source="environment")
    elif requested != "auto" and requested.isdigit():
        if "torch" in modules:
            state["source"] = "too_late"
        elif _torch_is_rocm() if rocm is None else rocm:
            # HIP indexes its own enumeration, which is what the listing
            # showed; CUDA_DEVICE_ORDER means nothing to it.
            environ["HIP_VISIBLE_DEVICES"] = requested
            state.update(applied=requested, source="settings")
        else:
            environ["CUDA_DEVICE_ORDER"] = "PCI_BUS_ID"
            environ["CUDA_VISIBLE_DEVICES"] = requested
            state.update(applied=requested, source="settings")
    STARTUP.clear()
    STARTUP.update(state)
    return dict(state)


def describe(selected: Any) -> dict[str, Any]:
    """The Settings view: the cards, the saved choice, and what is in use."""

    gpus = list_gpus()
    choice = str(selected or "auto").strip() or "auto"
    applied = STARTUP.get("applied")
    # Named only when Settings chose it. On Automatic, CUDA picks the card it
    # ranks fastest, which need not be nvidia-smi's index 0, so naming one
    # here would be a guess. (HIP's device 0 is its listing's first, but the
    # rule stays one rule.)
    in_use = None
    if STARTUP.get("source") == "settings" and applied is not None:
        in_use = next((g for g in gpus if str(g["index"]) == str(applied)), None)
    return {
        "gpus": gpus,
        "selected": choice,
        "in_use": in_use,
        "source": STARTUP.get("source", "default"),
        "restart_required": choice != STARTUP.get("requested", "auto"),
    }
