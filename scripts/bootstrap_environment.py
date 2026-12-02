"""Create or repair the standalone environment before launching Studio.

Release launchers are tracked under packaging/windows; the macOS launchers are
`Start-Studio.command` and `start-studio.sh` (MAC1). This module checks Torch
and installed requirements, repairing interrupted setup without replacing a
working venv. The platform selector supplies the existing Torch/CUDA defaults,
the ROCm build for AMD cards on Linux (AMD1) and the pinned Apple Silicon
build; requirements.txt intentionally does not install an unspecified Torch
build.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

APP_ROOT = Path(__file__).resolve().parents[1]
VENV_DIR = APP_ROOT / "venv"
REQUIREMENTS = APP_ROOT / "requirements.txt"

# The launchers and the Windows installer run this file as a SCRIPT, so only
# scripts/ is on sys.path, and `modules.platform_selection` /
# `modules.accelerator_probe` (stdlib-only) are not importable until app/ is.
# Done once, here, rather than inside the functions that need it: 1.0.1 did it
# inside `torch_selection()` and `torch_install_command()` imported before
# calling it, so every fresh install died at "Installing Torch" (CI run
# 46542284871). Call order must not decide whether an import works.
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

#: The interpreter versions Studio is known to run on.
#:
#: A RANGE rather than a single pin: the vendored core supports several, and
#: refusing a working interpreter because it is not the one this was written on
#: is the same class of invented limit the AR6 sweep spent a day removing.
MINIMUM_PYTHON = (3, 11)
MAXIMUM_PYTHON = (3, 13)


class BootstrapError(RuntimeError):
    """Something the owner has to fix, phrased so they can."""


@dataclass(frozen=True)
class EnvironmentState:
    """What exists right now, before anything is done about it."""

    interpreter: Path | None
    torch_present: bool
    #: `torch.__version__` as the venv reports it, e.g. `2.11.0+rocm7.2`.
    torch_version: str | None = None
    #: AMD's per-chip kernel packages installed beside a Windows ROCm torch,
    #: e.g. ("amd-torch-device-gfx1200",). Empty on every other build. AMD2.
    amd_devices: tuple[str, ...] = ()

    @property
    def complete(self) -> bool:
        return self.interpreter is not None and self.torch_present


def venv_interpreter(venv_dir: Path = VENV_DIR) -> Path:
    """Where the venv's interpreter lives on this platform."""

    if os.name == "nt":
        return venv_dir / "Scripts" / "python.exe"
    return venv_dir / "bin" / "python"


def inspect(venv_dir: Path = VENV_DIR,
            runner: Callable[..., subprocess.CompletedProcess] | None = None
            ) -> EnvironmentState:
    """What is already in place. Cheap, and touches no network.

    Called on EVERY launch, so the healthy answer has to be fast: one
    `exists()` and one in-process import check, and nothing else.
    """

    interpreter = venv_interpreter(venv_dir)
    if not interpreter.is_file():
        return EnvironmentState(interpreter=None, torch_present=False)

    run = runner or subprocess.run
    try:
        # The version rides along with the import check: one probe either
        # way, and it is what tells a CUDA torch on an AMD machine (AMD1),
        # and a Windows ROCm torch whose chip kernels never arrived (AMD2).
        probe = run([str(interpreter), "-c", _TORCH_PROBE],
                    capture_output=True, text=True, check=False)
    except OSError:
        # An interpreter that cannot be executed is not an interpreter.
        return EnvironmentState(interpreter=None, torch_present=False)
    present = probe.returncode == 0
    output = (getattr(probe, "stdout", None) or "").strip() if present else ""
    lines = output.splitlines()
    version = next((line.split("=", 1)[1] for line in lines
                    if line.startswith("STUDIO_TORCH=")), None)
    if version is None and lines:
        version = lines[-1]  # an older probe's shape: the version, last
    devices = next((line.split("=", 1)[1] for line in lines
                    if line.startswith("STUDIO_AMD_DEVICES=")), "")
    return EnvironmentState(interpreter=interpreter, torch_present=present,
                            torch_version=version,
                            amd_devices=tuple(d for d in devices.split(",") if d))


#: One process: import torch, then name its version and any AMD kernel
#: packages. Markers, because torch may print its own lines first.
_TORCH_PROBE = (
    "import torch; print('STUDIO_TORCH=' + torch.__version__); "
    "import importlib.metadata as md; "
    "print('STUDIO_AMD_DEVICES=' + ','.join(sorted("
    "(d.metadata['Name'] or '').lower() for d in md.distributions() "
    "if (d.metadata['Name'] or '').lower().startswith('amd-torch-device-'))))"
)


def _gpu_vendors() -> frozenset[str]:
    """The display adapters' vendors: sysfs on Linux, the registry on Windows
    (AMD2). Empty means "could not tell"."""

    from modules.accelerator_probe import display_vendors

    return display_vendors()


def torch_selection():
    """The vendored selector's answer for this machine. Raises nothing itself."""

    if str(APP_ROOT) not in sys.path:
        sys.path.insert(0, str(APP_ROOT))
    import platform

    from modules.platform_selection import select_torch_command

    return select_torch_command(system=platform.system(),
                                machine=platform.machine(),
                                gpu_vendors=_gpu_vendors())


def _wants_rocm_replacement(state: EnvironmentState) -> bool:
    """A non-ROCm torch is installed where Studio would install ROCm. AMD1.

    The repair for a machine set up before Studio knew AMD (or by hand): it
    got PyTorch's CUDA build and can never reach its card. Only a PLATFORM
    DEFAULT asks for this -- an owner's `TORCH_COMMAND` is never second-guessed.
    """

    if not state.torch_present or state.torch_version is None:
        return False
    try:
        selection = torch_selection()
        from modules.accelerator_probe import is_rocm_build
        from modules.platform_selection import PLATFORM_DEFAULT, ROCM
    except Exception:  # noqa: BLE001 - a question that cannot be answered is "no"
        return False
    return (selection.acceleration_family == ROCM
            and selection.source == PLATFORM_DEFAULT
            and not is_rocm_build(state.torch_version))


#: Measured 2026-11-30 from the wheels' own zip directories (download.pytorch.org,
#: cp313 manylinux): torch 2.11.0+rocm7.2 is 6.22 GB to download and 14.18 GB
#: unpacked; pytorch-triton-rocm 3.5.1 is 0.27 GB and 0.90 GB.
ROCM_DOWNLOAD_NOTE = "about 6.5 GB to download, about 15 GB on disk"

#: Measured 2026-12-01 the same way on AMD's stable index, for an RX 9060 XT
#: (gfx1200), cp313 win_amd64: rocm-sdk-core 0.76 GB (2.23 GB unpacked),
#: rocm-sdk-libraries 0.12 (0.69), torch 0.11 (0.48), the gfx1200 kernels
#: 0.38 + 0.05 + 0.16 (0.84). Other chips differ a little.
ROCM_WINDOWS_DOWNLOAD_NOTE = "about 1.7 GB to download, about 4.5 GB on disk"


def install_note(selection, gpu_vendors: frozenset[str]) -> str:
    """One line saying what was detected and which PyTorch build follows. AMD1.

    Printed BEFORE the download, so a wrong detection is seen in seconds
    rather than after gigabytes. It says "Found" only for what the machine
    actually showed: the PCI bus on Linux, the registry on Windows (AMD2).
    """

    from modules.platform_selection import (
        CUDA, ENVIRONMENT_OVERRIDE, LINUX, MPS, ROCM, WINDOWS)

    if selection.source == ENVIRONMENT_OVERRIDE:
        return "Installing PyTorch with your TORCH_COMMAND."
    family = selection.acceleration_family
    if family == ROCM and selection.platform_family == WINDOWS:
        return ("Found an AMD graphics card: installing AMD's ROCm build of PyTorch "
                f"({ROCM_WINDOWS_DOWNLOAD_NOTE}).")
    if family == ROCM:
        return ("Found an AMD graphics card: installing PyTorch's ROCm build "
                f"({ROCM_DOWNLOAD_NOTE}).")
    if family == MPS:
        return "Found Apple Silicon: installing PyTorch's Mac build."
    if family != CUDA:
        return ""
    if selection.platform_family not in (LINUX, WINDOWS):
        return "Installing PyTorch's NVIDIA (CUDA) build."
    vendors = set(gpu_vendors or ())
    if "nvidia" in vendors:
        also = " (and an AMD one; Studio uses the NVIDIA card)" if "amd" in vendors else ""
        return f"Found an NVIDIA graphics card{also}: installing PyTorch's CUDA build."
    if vendors:
        return ("Found no NVIDIA or AMD graphics card; installing PyTorch's NVIDIA "
                "(CUDA) build. Studio needs an NVIDIA or AMD card to generate.")
    return ("Could not read this computer's graphics cards; installing PyTorch's "
            "NVIDIA (CUDA) build.")


def _windows_rocm_default() -> bool:
    """Studio, not the owner, chose AMD's Windows ROCm build here. AMD2."""

    try:
        from modules.platform_selection import PLATFORM_DEFAULT, ROCM, WINDOWS

        selection = torch_selection()
    except Exception:  # noqa: BLE001 - unanswerable means "no", the old path
        return False
    return (selection.acceleration_family == ROCM and selection.platform_family == WINDOWS
            and selection.source == PLATFORM_DEFAULT)


def _warn_if_rocm_cannot_open_the_card() -> None:
    """Said BEFORE a multi-gigabyte download that would end in "no GPU". AMD1.

    Linux only: /dev/kfd is the Linux driver's device. Windows has none.
    """

    if not sys.platform.startswith("linux"):
        return
    try:
        from modules.accelerator_probe import kfd_accessible

        access = kfd_accessible()
    except Exception:  # noqa: BLE001
        return
    if access is False:
        print("  Note: this user cannot open /dev/kfd, so PyTorch will not see the "
              "AMD card.\n"
              "  Fix: sudo usermod -aG render,video \"$USER\", then log out and in "
              "again.", flush=True)
    elif access is None:
        print("  Note: /dev/kfd is missing, so the amdgpu driver is not running "
              "for compute.\n"
              "  Studio will install anyway; generation needs that driver.", flush=True)


#: Run by the venv's interpreter after step one on Windows. AMD's own detector
#: (`rocm-bootstrap`, MIT) reads the chip through `clinfo`; the copy the ROCm
#: runtime just installed is put first on PATH, so no driver tool is assumed.
#: AMD's `ROCM_BOOTSTRAP_FORCE_GFX_ARCH=gfx1200` overrides detection.
_DETECT_PROBE = (
    "import os, sysconfig\n"
    "bin = os.path.join(sysconfig.get_paths()['purelib'], '_rocm_sdk_core', 'bin')\n"
    "os.environ['PATH'] = bin + os.pathsep + os.environ.get('PATH', '')\n"
    "from rocm_bootstrap.detect import main\n"
    "main(['--unique'])\n"
)


def detect_rocm_targets(interpreter: Path,
                        runner: Callable[..., subprocess.CompletedProcess]) -> list[str]:
    """The AMD chips (`gfx1200`, ...) the installed ROCm runtime sees. AMD2."""

    import re

    try:
        done = runner([str(interpreter), "-c", _DETECT_PROBE],
                      capture_output=True, text=True, check=False, timeout=120)
    except (OSError, subprocess.SubprocessError):
        return []
    if getattr(done, "returncode", 1) != 0:
        return []
    found = []
    for line in (getattr(done, "stdout", "") or "").splitlines():
        name = line.strip().lower()
        if re.fullmatch(r"gfx[0-9a-f]{3,4}", name) and name not in found:
            found.append(name)
    return found


def rocm_device_install_command(targets: Sequence[str]) -> tuple[list[str], list[str]]:
    """Step two's pip arguments for the supported chips, and the chips left out."""

    from modules.platform_selection import (
        ROCM_WINDOWS_DEVICE_TARGETS, rocm_windows_device_command)

    supported = [t for t in targets if t in ROCM_WINDOWS_DEVICE_TARGETS]
    skipped = [t for t in targets if t not in ROCM_WINDOWS_DEVICE_TARGETS]
    if not supported:
        return [], skipped
    # One command for every chip: pip accepts several extras on one package.
    first = rocm_windows_device_command(supported[0]).split()
    if len(supported) > 1:
        extras = ",".join(f"device-{t}" for t in supported)
        first = [part.replace(f"[device-{supported[0]}]", f"[{extras}]") for part in first]
    if first[:1] == ["pip"]:
        first = first[1:]
    return first, skipped


def _install_rocm_kernels(interpreter: Path,
                          runner: Callable[..., subprocess.CompletedProcess]) -> None:
    """Step two on Windows: name the chip, then install its kernels. AMD2."""

    targets = detect_rocm_targets(interpreter, runner)
    if not targets:
        raise BootstrapError(
            "AMD's ROCm runtime is installed, but it could not see your AMD graphics card.\n"
            "Update AMD Software: Adrenalin Edition to the newest version, restart the PC,\n"
            f"then run {_launcher_name()} again. Setup continues from here.\n"
            "(If you know your card's chip, set ROCM_BOOTSTRAP_FORCE_GFX_ARCH, e.g. gfx1200.)")
    command, skipped = rocm_device_install_command(targets)
    if not command:
        raise BootstrapError(
            f"AMD ships no PyTorch kernels for this card's chip ({', '.join(skipped)}),\n"
            "so Studio cannot use it.")
    if skipped:
        print(f"  Note: no AMD kernels exist for {', '.join(skipped)}; that GPU will be "
              "left out.", flush=True)
    chips = ", ".join(t for t in targets if t not in skipped)
    _run([str(interpreter), "-m", "pip"] + command,
         f"Installing the kernels for your AMD card ({chips})", runner)


def torch_install_command() -> list[str]:
    """The pip arguments that install the RIGHT torch for this machine.

    Delegated to the vendored selector rather than reproduced. It knows the
    CUDA index, the ROCm build for AMD cards on Linux (AMD1), the Mac builds,
    and that `TORCH_COMMAND` is owner input to be used verbatim -- and
    reproducing any of that here would be a second answer to one question.
    """

    from modules.platform_selection import CPU, ENVIRONMENT_OVERRIDE, MACOS

    selection = torch_selection()
    if not selection.supported:
        raise BootstrapError(
            "Studio has no Torch build for this platform.\n"
            f"  {selection.reason}\n"
            "Set TORCH_COMMAND to install one yourself.")
    if (selection.platform_family == MACOS and selection.acceleration_family == CPU
            and selection.source != ENVIRONMENT_OVERRIDE):
        # An Intel Mac has no GPU Studio can use, and Studio does not generate
        # on the processor alone. Said here, before a long download that
        # could only end in the same refusal at the first Generate.
        raise BootstrapError(
            "Studio needs a Mac with Apple Silicon (M1 or newer).\n"
            "This Mac has an Intel processor, which has no GPU Studio can use.")
    # "pip install a b --extra-index-url c" -> ["install", "a", "b", ...]
    parts = selection.command.split()
    if parts[:1] == ["pip"]:
        parts = parts[1:]
    return parts


def _launcher_name() -> str:
    """The file an owner double-clicks on this operating system."""

    if os.name == "nt":
        return "Start-Studio.bat"
    if sys.platform.startswith("linux"):
        return "start-studio.sh"
    return "Start-Studio.command"


def _install_python_hint() -> str:
    if os.name == "nt":
        return "Install Python 3.13 with its launcher"
    if sys.platform.startswith("linux"):
        return ("Install Python 3.13 (or 3.12) and its venv package with your "
                "distribution's package manager")
    # macOS ships /usr/bin/python3 as 3.9, which is too old. python.org's
    # installer is the one route that needs neither Homebrew nor a terminal.
    return "Install Python 3.13 from python.org (the macOS 64-bit universal2 installer)"


def _require_supported_interpreter() -> None:
    version = sys.version_info[:2]
    if not (MINIMUM_PYTHON <= version <= MAXIMUM_PYTHON):
        raise BootstrapError(
            f"Studio needs Python {MINIMUM_PYTHON[0]}.{MINIMUM_PYTHON[1]} "
            f"to {MAXIMUM_PYTHON[0]}.{MAXIMUM_PYTHON[1]}. "
            f"This is {version[0]}.{version[1]}, at {sys.executable}.\n"
            "Install a supported Python and launch again, or set PYTHON to "
            "one you already have.")


def _python_probe() -> str:
    return (
        "import json,sys; "
        "print(json.dumps({'version':list(sys.version_info[:2]),'executable':sys.executable}))"
    )


def _probe_candidate(command: list[str], run: Callable[..., subprocess.CompletedProcess],
                     env: dict[str, str] | None = None) -> str | None:
    """The executable behind `command` if it is a supported Python, else None."""
    try:
        result = run([*command, "-c", _python_probe()],
                     capture_output=True, text=True, encoding="utf-8",
                     errors="replace", check=False, timeout=10, env=env)
        if result.returncode != 0:
            return None
        found = json.loads(result.stdout)
        version = tuple(found["version"])
        executable = found["executable"]
        if (MINIMUM_PYTHON <= version <= MAXIMUM_PYTHON
                and isinstance(executable, str) and executable.strip()):
            return executable
    except (OSError, subprocess.TimeoutExpired, ValueError, KeyError, TypeError):
        return None
    return None


def find_supported_python_posix(
    runner: Callable[..., subprocess.CompletedProcess] | None = None,
    which: Callable[[str], str | None] | None = None,
) -> str | None:
    """`python3.13`, `python3.12`, `python3.11` on PATH, newest first; never installs.

    python.org's macOS installer links `python3.13` into /usr/local/bin, which
    is on the default PATH, so this finds it without searching the disk.
    """
    import shutil

    run = runner or subprocess.run
    locate = which or shutil.which
    for minor in range(MAXIMUM_PYTHON[1], MINIMUM_PYTHON[1] - 1, -1):
        candidate = locate(f"python3.{minor}")
        if not candidate:
            continue
        found = _probe_candidate([candidate], run)
        if found:
            return found
    return None


def find_supported_python(
    runner: Callable[..., subprocess.CompletedProcess] | None = None,
) -> str | None:
    """Ask Windows' launcher for an installed supported Python; never install it."""
    if os.name != "nt":
        return find_supported_python_posix(runner)
    run = runner or subprocess.run
    env = os.environ.copy()
    env.pop("PYLAUNCHER_ALLOW_INSTALL", None)
    env.pop("PYLAUNCHER_ALWAYS_INSTALL", None)
    env["PYTHON_MANAGER_AUTOMATIC_INSTALL"] = "false"
    probe = (
        "import json,sys; "
        "print(json.dumps({'version':list(sys.version_info[:2]),'executable':sys.executable}))"
    )
    for minor in range(MAXIMUM_PYTHON[1], MINIMUM_PYTHON[1] - 1, -1):
        try:
            result = run(["py", f"-3.{minor}", "-c", probe],
                         capture_output=True, text=True, encoding="utf-8",
                         errors="replace", check=False, timeout=10, env=env)
            if result.returncode != 0:
                continue
            found = json.loads(result.stdout)
            version = tuple(found["version"])
            executable = found["executable"]
            if (MINIMUM_PYTHON <= version <= MAXIMUM_PYTHON
                    and isinstance(executable, str) and executable.strip()):
                return executable
        except (OSError, subprocess.TimeoutExpired, ValueError, KeyError, TypeError):
            continue
    return None


def select_interpreter(argv: list[str]) -> int | None:
    """Re-execute setup when PATH picked an unsupported Python.

    Windows asks the `py` launcher; macOS and Linux look for `python3.13`,
    `python3.12` and `python3.11` on PATH (macOS's own `python3` is 3.9).

    None means the current interpreter is supported. An integer is the exit
    code of setup in the selected interpreter. Explicit choices and existing
    app environments are never silently replaced.
    """
    try:
        _require_supported_interpreter()
        return None
    except BootstrapError as original:
        if os.environ.get("PYTHON"):
            raise BootstrapError(
                f"{original}\nPYTHON is explicitly set. Update it to a supported "
                "executable, or clear it to enable automatic selection.") from original
        if venv_interpreter(VENV_DIR).is_file():
            raise BootstrapError(
                f"{original}\nThe existing app/venv has been preserved. "
                "Use a fresh extraction with supported Python to rebuild setup.") from original
        if "--no-python-search" in argv:
            raise
        selected = find_supported_python()
        if selected is None:
            where = ("through the Windows py launcher" if os.name == "nt"
                     else "on PATH (python3.13, python3.12 or python3.11)")
            raise BootstrapError(
                f"{original}\nNo supported Python was found {where}. "
                f"{_install_python_hint()}, then run {_launcher_name()} again.") from original
        print(f"PATH selected Python {sys.version_info[0]}.{sys.version_info[1]}; "
              f"using compatible Python at {selected}.", flush=True)
        try:
            result = subprocess.run(
                [selected, str(Path(__file__).resolve()), *argv, "--no-python-search"],
                check=False)
        except OSError as error:
            raise BootstrapError(f"Could not start selected Python: {error}") from error
        return result.returncode


def _run(command: Sequence[str], what: str,
         runner: Callable[..., subprocess.CompletedProcess]) -> None:
    print(f"  {what} ...", flush=True)
    result = runner(list(command), check=False)
    if result.returncode != 0:
        raise BootstrapError(
            f"{what} failed (exit {result.returncode}).\n"
            f"  {' '.join(command)}")


def requirements_satisfied(interpreter: Path, requirements: Path,
                           runner: Callable[..., subprocess.CompletedProcess]) -> bool:
    """Inspect installed metadata; never import detector libraries or use pip."""
    probe = """
import sys
from importlib import metadata
from pathlib import Path
from packaging.requirements import Requirement
for line in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
    line = line.strip()
    if not line or line.startswith("#"):
        continue
    requirement = Requirement(line)
    if requirement.marker and not requirement.marker.evaluate():
        continue
    try:
        version = metadata.version(requirement.name)
    except metadata.PackageNotFoundError:
        sys.exit(1)
    if version not in requirement.specifier:
        sys.exit(1)
"""
    try:
        result = runner([str(interpreter), "-c", probe, str(requirements)],
                        capture_output=True, check=False)
    except OSError:
        return False
    return result.returncode == 0


def ensure(venv_dir: Path = VENV_DIR,
           requirements: Path = REQUIREMENTS,
           runner: Callable[..., subprocess.CompletedProcess] | None = None
           ) -> bool:
    """Make the environment usable. Returns True if anything was installed.

    Idempotent by design: a complete environment costs one file check and one
    import probe, because this runs before every launch.
    """

    run = runner or subprocess.run
    state = inspect(venv_dir, runner=run)
    if not requirements.is_file():
        raise BootstrapError(f"Requirements file is missing: {requirements}")
    replace_torch = _wants_rocm_replacement(state)
    windows_rocm = _windows_rocm_default()
    # AMD2: a Windows ROCm torch is only half an install until its chip's
    # kernels are beside it (an interrupted step two, or a new card).
    kernels_missing = (windows_rocm and state.torch_present and not replace_torch
                       and not state.amd_devices)
    if (state.complete and not replace_torch and not kernels_missing
            and requirements_satisfied(state.interpreter, requirements, run)):
        return False

    _require_supported_interpreter()
    print("Preparing the Studio environment. This happens once.", flush=True)

    interpreter = state.interpreter
    if interpreter is None:
        try:
            _run([sys.executable, "-m", "venv", str(venv_dir)],
                 f"Creating {venv_dir.name}", run)
        except BootstrapError as error:
            if sys.platform.startswith("linux"):
                # Debian and Ubuntu split venv out of the interpreter, and the
                # failure ("ensurepip is not available") does not say so.
                minor = sys.version_info[1]
                raise BootstrapError(
                    f"{error}\nOn Debian or Ubuntu, install the venv package first: "
                    f"sudo apt install python3.{minor}-venv") from error
            raise
        interpreter = venv_interpreter(venv_dir)
        if not interpreter.is_file():
            raise BootstrapError(
                f"The environment was created but {interpreter} is not there.")
        # Best effort. An old pip still installs; it just warns more.
        try:
            _run([str(interpreter), "-m", "pip", "install", "--upgrade", "pip"],
                 "Updating pip", run)
        except BootstrapError:
            print("  (pip could not be updated; continuing)", flush=True)

    if not state.torch_present or replace_torch:
        if replace_torch:
            size = ROCM_WINDOWS_DOWNLOAD_NOTE if windows_rocm else ROCM_DOWNLOAD_NOTE
            print(f"  This computer has an AMD graphics card, but the installed "
                  f"PyTorch ({state.torch_version}) cannot use it. Replacing it "
                  "with PyTorch's ROCm build "
                  f"({size}).", flush=True)
        try:
            from modules.platform_selection import ROCM

            selection = torch_selection()
            if not replace_torch:
                note = install_note(selection, _gpu_vendors())
                if note:
                    print(f"  {note}", flush=True)
            if selection.acceleration_family == ROCM:
                _warn_if_rocm_cannot_open_the_card()
        except Exception:  # noqa: BLE001 - a note, never a reason to stop
            pass
        _run([str(interpreter), "-m", "pip"] + torch_install_command(),
             "Installing Torch for your GPU", run)

    if windows_rocm and (not state.torch_present or replace_torch or kernels_missing):
        _install_rocm_kernels(interpreter, run)

    if requirements.is_file():
        _run([str(interpreter), "-m", "pip", "install", "-r", str(requirements)],
             "Installing the remaining packages", run)

    print("Environment ready.", flush=True)
    return True


def main(argv: Sequence[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    try:
        selected_exit = select_interpreter(argv)
        if selected_exit is not None:
            return selected_exit
        if "--check-python" in argv:
            print(f"Supported Python {sys.version_info[0]}.{sys.version_info[1]}: {sys.executable}")
            return 0
        changed = ensure()
    except BootstrapError as error:
        print(file=sys.stderr)
        print("Studio cannot start.", file=sys.stderr)
        print(file=sys.stderr)
        for line in str(error).splitlines():
            print(f"  {line}", file=sys.stderr)
        print(file=sys.stderr)
        return 1
    if "--quiet" not in argv and not changed:
        print("Environment already in place.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
