"""What graphics hardware and Torch build this machine has, without starting either. AMD1.

Standard library only, and safe to import from a bare system Python: the
environment bootstrap uses it before `app/venv` exists, and the runtime uses it
before the first torch import (the allocator and ROCm variables must be set
before then). Nothing here imports torch, spawns a process or touches the
network. Every root is injectable, so the Linux answers are testable on any
machine.

These are hardware facts, not identity: a PCI vendor id and a VRAM size are
shared by everyone who owns the same card.

Source review: Evidence/source-review/AMD1-linux-rocm.md
"""

from __future__ import annotations

import os
from pathlib import Path

NVIDIA = "nvidia"
AMD = "amd"
INTEL = "intel"

#: PCI vendor ids (`/sys/bus/pci/devices/*/vendor`).
_VENDORS = {"0x10de": NVIDIA, "0x1002": AMD, "0x8086": INTEL}

#: PCI class 0x03xxxx is "display controller": VGA, 3D and other display.
_DISPLAY_CLASS = "0x03"


def linux_display_vendors(sys_root: str | os.PathLike[str] = "/sys") -> frozenset[str]:
    """`{"nvidia", "amd", "intel"}`, whichever have a display device. Never raises.

    Read from sysfs, which every Linux kernel has and which needs no driver
    tools: an AMD machine running PyTorch's ROCm wheels usually has no
    `rocm-smi`, because the wheels bundle the ROCm libraries themselves.

    An empty set means "could not tell" (no sysfs, a container), never "no GPU".
    """

    found: set[str] = set()
    devices = Path(sys_root) / "bus" / "pci" / "devices"
    try:
        entries = list(devices.iterdir())
    except OSError:
        return frozenset()
    for entry in entries:
        try:
            if not (entry / "class").read_text().strip().startswith(_DISPLAY_CLASS):
                continue
            vendor = _VENDORS.get((entry / "vendor").read_text().strip().lower())
        except OSError:
            continue
        if vendor:
            found.add(vendor)
    return frozenset(found)


#: Windows' display-adapter device class. Each numbered subkey is one adapter
#: the system knows a driver for; `MatchingDeviceId` names its PCI vendor.
_WINDOWS_DISPLAY_CLASS = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"


def _windows_matching_ids() -> list[str]:
    """`pci\\ven_1002&dev_7590...` for each display adapter. Never raises."""

    try:
        import winreg  # Windows only; absent elsewhere
    except ImportError:
        return []
    ids: list[str] = []
    try:
        root = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _WINDOWS_DISPLAY_CLASS)
    except OSError:
        return []
    with root:
        index = 0
        while True:
            try:
                name = winreg.EnumKey(root, index)
            except OSError:
                break
            index += 1
            if not name.isdigit():
                continue
            try:
                with winreg.OpenKey(root, name) as adapter:
                    value, _kind = winreg.QueryValueEx(adapter, "MatchingDeviceId")
            except OSError:
                continue
            ids.append(str(value))
    return ids


def windows_display_vendors(matching_ids: list[str] | None = None) -> frozenset[str]:
    """The same answer as `linux_display_vendors`, from Windows' registry. AMD2.

    Read with `winreg` (standard library): no WMI, no PowerShell, no process.
    `matching_ids` is for tests. Empty means "could not tell".
    """

    ids = _windows_matching_ids() if matching_ids is None else matching_ids
    found: set[str] = set()
    for value in ids:
        lowered = str(value).lower()
        for pci, vendor in _VENDORS.items():
            if f"ven_{pci[2:]}" in lowered:
                found.add(vendor)
    return frozenset(found)


def display_vendors() -> frozenset[str]:
    """This machine's display vendors, on Linux or Windows; empty elsewhere."""

    import sys

    if sys.platform.startswith("linux"):
        return linux_display_vendors()
    if os.name == "nt":
        return windows_display_vendors()
    return frozenset()


def amd_vram_bytes(sys_root: str | os.PathLike[str] = "/sys") -> list[int]:
    """VRAM of each AMD card the `amdgpu` driver has bound, largest first.

    `mem_info_vram_total` is written by `amdgpu` only, so a card without the
    driver is simply absent. An integrated GPU reports its carve-out, which is
    small, so it sorts last.
    """

    sizes: list[int] = []
    drm = Path(sys_root) / "class" / "drm"
    try:
        cards = [c for c in drm.iterdir() if c.name.startswith("card") and "-" not in c.name]
    except OSError:
        return []
    for card in cards:
        device = card / "device"
        try:
            if (device / "vendor").read_text().strip().lower() != "0x1002":
                continue
            sizes.append(int((device / "mem_info_vram_total").read_text().strip()))
        except (OSError, ValueError):
            continue
    return sorted(sizes, reverse=True)


def kfd_accessible(device: str | os.PathLike[str] = "/dev/kfd") -> bool | None:
    """Whether this user may open the ROCm compute device.

    None when it does not exist (no `amdgpu` driver, or not Linux). False is
    the classic first-run failure: the user is not in the `render` group, and
    PyTorch then reports no GPU at all rather than a permission error.
    """

    path = Path(device)
    if not path.exists():
        return None
    return os.access(path, os.R_OK | os.W_OK)


def installed_torch_version() -> str | None:
    """`2.11.0+rocm7.2` and the like, from package metadata. Never imports torch."""

    from importlib import metadata

    try:
        return metadata.version("torch")
    except metadata.PackageNotFoundError:
        return None
    except Exception:  # noqa: BLE001 - a broken install is "not known"
        return None


def is_rocm_build(version: str | None) -> bool:
    """Whether a torch version string is one of PyTorch's ROCm builds."""

    return "+rocm" in str(version or "").lower()


def torch_is_rocm() -> bool:
    """Whether the torch installed in THIS interpreter is a ROCm build."""

    return is_rocm_build(installed_torch_version())


__all__ = (
    "AMD",
    "INTEL",
    "NVIDIA",
    "amd_vram_bytes",
    "display_vendors",
    "installed_torch_version",
    "is_rocm_build",
    "kfd_accessible",
    "linux_display_vendors",
    "torch_is_rocm",
    "windows_display_vendors",
)
