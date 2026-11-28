"""Safe dtypes and honest failures on Apple Silicon (MPS). MAC1, ADAPTER-003.

Neo already runs on MPS: it selects the device, keeps text encoders on the CPU
(`vram_state = SHARED`), stores and computes in bf16 only from macOS 14
(`should_use_bf16`), and keeps the VAE in bf16 or fp32 (`vae_dtype`). Three
gaps remain, read from Neo `97ff3a40` (Evidence/source-review/MAC1-mps-device.md):

1. **fp8 weights reach Metal.** `backend/loader.py:440` keeps an fp8 state
   dict in fp8 (`storage_dtype = state_dict_dtype`) whatever the device, and
   the text-encoder branches (:171, :205, :239, :280, :334) do the same. Metal
   has no float8 type, so the first move to the device fails. Fix: on MPS,
   plain fp8 tensors are upcast as they are read, to bf16 where Neo would
   compute in bf16 (macOS 14+) and fp16 otherwise -- the dtype Neo then picks
   for the model anyway.
2. **Scaled fp8 cannot be upcast correctly.** A `scaled_fp8` / `comfy_quant`
   file stores weights that are only meaningful with their scales, which
   Neo's mixed-precision ops apply at run time (`backend/state_dict.py:105-160`).
   Those ops are fp8 kernels. Upcasting the raw weights would load a model
   that generates noise, so the load is refused with a sentence instead.
3. **The out-of-memory check calls CUDA.** `memory_management.is_oom`, given
   an error that is an OOM by message but not by type, calls
   `discard_cuda_async_error`, which runs `torch.cuda.synchronize()`. On a Mac
   that raises "Torch not compiled with CUDA enabled" from inside the VAE's
   OOM handler, replacing the real error and skipping Neo's tiled-decode
   retry. Fix: on MPS that one function synchronizes Metal instead.

And one guard: `vae_dtype` never returns fp16 on MPS unless a command-line
flag forces it; Studio passes none. The SDXL VAE overflows in fp16 (black
images), so if fp16 ever comes back, it is replaced by bf16 or fp32.

Installed once by `bootstrap_backend`, and only when Neo's memory manager is
in MPS mode. On CUDA nothing is wrapped, so the CUDA path is Neo's.
"""

from __future__ import annotations

import logging
import os
import sys
from typing import Any, Callable

LOG = logging.getLogger("studio.mps")

#: Marks a wrapper so a second install never stacks another one.
_WRAPPED = "_studio_mps_adapter"

#: Every float8 dtype name Neo knows (`memory_management.py:75`).
FLOAT8_NAMES = ("float8_e4m3fn", "float8_e4m3fnuz", "float8_e5m2",
                "float8_e5m2fnuz", "float8_e8m0fnu")

QUANTIZED_FP8_MESSAGE = (
    "This model file is a scaled fp8 build ({marker}). Apple Silicon GPUs "
    "cannot run fp8, and this kind of file cannot be converted safely while "
    "loading. Download the fp16 or bf16 version of the same model and choose "
    "that instead."
)

STATE: dict[str, Any] = {"installed": False, "reason": "not_installed"}


def float8_dtypes(torch: Any) -> tuple[Any, ...]:
    return tuple(getattr(torch, name) for name in FLOAT8_NAMES if hasattr(torch, name))


def quantization_marker(state_dict: Any, metadata: Any = None) -> str:
    """The first sign that a state dict is scaled/quantized fp8, or ""."""

    if isinstance(metadata, dict) and "_quantization_metadata" in metadata:
        return "_quantization_metadata"
    for key in state_dict:
        text = str(key)
        if text.endswith("scaled_fp8"):
            return "scaled_fp8"
        if text.endswith(".comfy_quant"):
            return "comfy_quant"
        if text.endswith(".scale_weight"):
            return "scale_weight"
    return ""


def upcast_target(memory_management: Any, torch: Any) -> Any:
    """bf16 where Neo computes in bf16 on this Mac (macOS 14+), else fp16."""

    try:
        if memory_management.should_use_bf16(torch.device("mps")):
            return torch.bfloat16
    except Exception:  # noqa: BLE001 - an unreadable macOS version is not bf16
        pass
    return torch.float16


def upcast_float8(state_dict: dict, target: Any, torch: Any) -> int:
    """Replace plain fp8 tensors with `target` copies, in place. Returns how many."""

    kinds = float8_dtypes(torch)
    converted = 0
    for key in list(state_dict):
        value = state_dict[key]
        if getattr(value, "dtype", None) in kinds:
            state_dict[key] = value.to(dtype=target)
            converted += 1
    return converted


def wrap_load_torch_file(original: Callable[..., Any], memory_management: Any,
                         torch: Any) -> Callable[..., Any]:
    """`backend.loader.load_torch_file`, made safe for Metal."""

    if getattr(original, _WRAPPED, False):
        return original

    def load_torch_file(ckpt: str, *args: Any, **kwargs: Any) -> Any:
        result = original(ckpt, *args, **kwargs)
        if isinstance(result, tuple):
            state_dict, metadata = result[0], (result[1] if len(result) > 1 else None)
        else:
            state_dict, metadata = result, None
        if not isinstance(state_dict, dict):
            return result
        kinds = float8_dtypes(torch)
        if not any(getattr(v, "dtype", None) in kinds for v in state_dict.values()):
            return result
        marker = quantization_marker(state_dict, metadata)
        if marker:
            from .contracts import HeadlessError

            raise HeadlessError("MPS_SCALED_FP8_UNSUPPORTED",
                                QUANTIZED_FP8_MESSAGE.format(marker=marker))
        target = upcast_target(memory_management, torch)
        count = upcast_float8(state_dict, target, torch)
        # The file name only, never the folder it lives in.
        LOG.warning("Apple GPU: %d fp8 tensors in %s were converted to %s while "
                    "loading (Metal has no fp8). This uses more memory than on "
                    "NVIDIA.", count, os.path.basename(str(ckpt)),
                    str(target).replace("torch.", ""))
        return result

    setattr(load_torch_file, _WRAPPED, True)
    load_torch_file.__wrapped__ = original  # type: ignore[attr-defined]
    return load_torch_file


def wrap_vae_dtype(original: Callable[..., Any], memory_management: Any,
                   torch: Any) -> Callable[..., Any]:
    """`memory_management.vae_dtype`, never fp16 on MPS."""

    if getattr(original, _WRAPPED, False):
        return original

    def vae_dtype(*args: Any, **kwargs: Any) -> Any:
        chosen = original(*args, **kwargs)
        if chosen != torch.float16:
            return chosen
        safe = torch.float32
        try:
            if memory_management.should_use_bf16(torch.device("mps")):
                safe = torch.bfloat16
        except Exception:  # noqa: BLE001
            pass
        return safe

    setattr(vae_dtype, _WRAPPED, True)
    vae_dtype.__wrapped__ = original  # type: ignore[attr-defined]
    return vae_dtype


def metal_discard_async_error(torch: Any) -> Callable[[], None]:
    """Neo's `discard_cuda_async_error`, for a Mac: sync Metal, never raise."""

    def discard_cuda_async_error() -> None:
        try:
            torch.mps.synchronize()
        except Exception:  # noqa: BLE001 - the caller is already handling an error
            pass

    setattr(discard_cuda_async_error, _WRAPPED, True)
    return discard_cuda_async_error


# -- MAC2: bounded attention and VAE tiling chosen up front ------------------
#
# Every memory fallback Neo has is triggered by an out-of-memory EXCEPTION.
# On a Mac, Metal swaps long before it raises one, so none of them fire and
# the machine thrashes instead (the first real Mac run: 47 GB on a 24 GB Mac).
# These two wrappers move the decision before the allocation. Record:
# Evidence/source-review/MAC2-mac-memory-safeguards.md.

#: Most fp32 attention scores one SDPA call may hold on a Mac. 512 MiB keeps a
#: 1536² SDXL layer to ~14 chunks and the VAE's single-head mid-block to ~40.
ATTENTION_SCORE_BUDGET = 512 * 1024 * 1024

#: Memory left to macOS and everything else when deciding a VAE fits.
VAE_FREE_MARGIN = int(2.0 * 1024 ** 3)


def chunked_attention(sdpa: Callable[..., Any], q: Any, k: Any, v: Any,
                      attn_mask: Any = None, *, budget: int, upcast_to: Any = None,
                      **kwargs: Any) -> Any:
    """`sdpa(q, k, v)` over slices of the query rows, each within `budget`.

    Exact: softmax runs along the key axis, so every query row's output depends
    on that row alone. `q` is (..., Lq, D); `attn_mask`, if any, broadcasts to
    (..., Lq, Lk) and is sliced along its query axis only when it has one.
    `upcast_to` computes in that dtype and returns the input dtype.
    """

    out_dtype = q.dtype
    if upcast_to is not None and q.dtype != upcast_to:
        q, k, v = q.to(upcast_to), k.to(upcast_to), v.to(upcast_to)
        if attn_mask is not None and attn_mask.is_floating_point():
            attn_mask = attn_mask.to(upcast_to)
    lq, lk = int(q.shape[-2]), int(k.shape[-2])
    rows_elsewhere = 1
    for size in q.shape[:-2]:
        rows_elsewhere *= int(size)
    per_row = max(1, rows_elsewhere * lk * 4)  # scores held as fp32
    step = max(1, min(lq, budget // per_row))
    if step >= lq:
        out = sdpa(q, k, v, attn_mask=attn_mask, **kwargs)
        return out.to(out_dtype) if out.dtype != out_dtype else out
    mask_rows = attn_mask is not None and attn_mask.dim() >= 2 and int(attn_mask.shape[-2]) == lq
    pieces = []
    for start in range(0, lq, step):
        end = min(lq, start + step)
        mask = attn_mask[..., start:end, :] if mask_rows else attn_mask
        pieces.append(sdpa(q[..., start:end, :], k, v, attn_mask=mask, **kwargs).to(out_dtype))
    import torch  # noqa: PLC0415 - only reached with real tensors

    return torch.cat(pieces, dim=-2)


def wrap_sdpa(original: Callable[..., Any], memory_management: Any,
              torch: Any, budget: int = ATTENTION_SCORE_BUDGET, *,
              device_type: str = "mps") -> Callable[..., Any]:
    """`backend.operations.scaled_dot_product_attention`, bounded on Metal.

    `device_type` exists so tests can drive the bounded path with CPU tensors.
    """

    if getattr(original, _WRAPPED, False):
        return original

    def upcast_for(dtype: Any) -> Any:
        try:
            return memory_management.force_upcast_attention_dtype().get(dtype)
        except Exception:  # noqa: BLE001 - no upcast is Neo's default
            return None

    def scaled_dot_product_attention(q: Any, k: Any, v: Any, *args: Any, **kwargs: Any) -> Any:
        device = getattr(q, "device", None)
        if (getattr(device, "type", "") != device_type or args or kwargs.get("is_causal")
                or float(kwargs.get("dropout_p", 0.0) or 0.0) != 0.0):
            return original(q, k, v, *args, **kwargs)
        mask = kwargs.pop("attn_mask", None)
        kwargs.pop("dropout_p", None)
        kwargs.pop("is_causal", None)
        return chunked_attention(original, q, k, v, mask, budget=budget,
                                 upcast_to=upcast_for(q.dtype), **kwargs)

    setattr(scaled_dot_product_attention, _WRAPPED, True)
    scaled_dot_product_attention.__wrapped__ = original  # type: ignore[attr-defined]
    return scaled_dot_product_attention


def _free_for_vae(memory_management: Any, device: Any) -> int:
    """What the VAE may use: Neo's own free-memory figure, less a margin."""

    try:
        free = int(memory_management.get_free_memory(device))
    except Exception:  # noqa: BLE001 - unknown means "do as Neo does"
        return -1
    return max(0, free - VAE_FREE_MARGIN)


def _encode_shape(vae: Any, pixel_samples: Any) -> tuple[int, ...]:
    """The shape Neo's `VAE.encode` hands its estimate (`vae.py:258-262`)."""

    shape = list(pixel_samples.shape)
    shape = shape[:1] + shape[-1:] + shape[1:-1]  # movedim(-1, 1)
    if getattr(vae, "is_wan", False) and len(shape) < 5:
        shape = [1, shape[1], shape[0]] + shape[2:]  # movedim(1, 0).unsqueeze(0)
    return tuple(shape)


def wrap_vae_methods(vae_class: Any, memory_management: Any) -> bool:
    """Tile `VAE.decode`/`encode` up front on Metal when Neo's estimate won't fit."""

    decode, encode = vae_class.decode, vae_class.encode
    if getattr(decode, _WRAPPED, False):
        return False

    def too_big(vae: Any, needed: int, what: str) -> bool:
        free = _free_for_vae(memory_management, vae.device)
        if free < 0 or needed <= free:
            return False
        LOG.warning("Apple GPU: the VAE %s needs about %.1f GB and %.1f GB is free; "
                    "using tiled %s so the Mac does not run out of memory.",
                    what, needed / 1024 ** 3, free / 1024 ** 3, what)
        return True

    def tiled_decode(self: Any, samples_in: Any) -> Any:
        if not getattr(memory_management, "VAE_ALWAYS_TILED", False):
            try:
                needed = int(self.memory_used_decode(samples_in.shape, self.vae_dtype))
            except Exception:  # noqa: BLE001
                needed = 0
            if too_big(self, needed, "decode"):
                return self.decode_tiled(samples_in).to(self.output_device)
        return decode(self, samples_in)

    def tiled_encode(self: Any, pixel_samples: Any) -> Any:
        if not getattr(memory_management, "VAE_ALWAYS_TILED", False):
            try:
                needed = int(self.memory_used_encode(_encode_shape(self, pixel_samples),
                                                     self.vae_dtype))
            except Exception:  # noqa: BLE001
                needed = 0
            if too_big(self, needed, "encode"):
                return self.encode_tiled(pixel_samples)
        return encode(self, pixel_samples)

    for wrapper, original in ((tiled_decode, decode), (tiled_encode, encode)):
        setattr(wrapper, _WRAPPED, True)
        wrapper.__wrapped__ = original  # type: ignore[attr-defined]
    vae_class.decode = tiled_decode
    vae_class.encode = tiled_encode
    return True


def install(memory_management: Any = None, loader: Any = None,
            torch: Any = None, operations: Any = None,
            vae_class: Any = None) -> dict[str, Any]:
    """Install on MPS only. Never raises; returns what it did."""

    STATE.clear()
    memory_management = memory_management or sys.modules.get("backend.memory_management")
    if memory_management is None:
        STATE.update(installed=False, reason="engine_not_loaded")
        return dict(STATE)
    try:
        on_mps = bool(memory_management.mps_mode())
    except Exception:  # noqa: BLE001
        on_mps = False
    if not on_mps:
        STATE.update(installed=False, reason="not_mps")
        return dict(STATE)
    try:
        if torch is None:
            import torch  # noqa: PLC0415
        if loader is None:
            import backend.loader as loader  # noqa: PLC0415

        loader.load_torch_file = wrap_load_torch_file(
            loader.load_torch_file, memory_management, torch)
        memory_management.vae_dtype = wrap_vae_dtype(
            memory_management.vae_dtype, memory_management, torch)
        if not getattr(memory_management.discard_cuda_async_error, _WRAPPED, False):
            memory_management.discard_cuda_async_error = metal_discard_async_error(torch)
        # MAC2: attention in bounded chunks, VAE tiled before it can swap.
        if operations is None:
            import backend.operations as operations  # noqa: PLC0415
        if vae_class is None:
            from backend.patcher.vae import VAE as vae_class  # noqa: PLC0415
        operations.scaled_dot_product_attention = wrap_sdpa(
            operations.scaled_dot_product_attention, memory_management, torch)
        wrap_vae_methods(vae_class, memory_management)
        target = upcast_target(memory_management, torch)
    except Exception as exc:  # noqa: BLE001 - startup reports, never dies
        STATE.update(installed=False, reason=f"failed: {type(exc).__name__}: {exc}"[:200])
        LOG.warning("Apple GPU adapter not installed: %s", STATE["reason"])
        return dict(STATE)
    STATE.update(installed=True, reason="mps",
                 fp8_upcast_to=str(target).replace("torch.", ""))
    return dict(STATE)


__all__ = (
    "ATTENTION_SCORE_BUDGET",
    "VAE_FREE_MARGIN",
    "chunked_attention",
    "wrap_sdpa",
    "wrap_vae_methods",
    "FLOAT8_NAMES",
    "QUANTIZED_FP8_MESSAGE",
    "STATE",
    "install",
    "metal_discard_async_error",
    "quantization_marker",
    "upcast_float8",
    "upcast_target",
    "wrap_load_torch_file",
    "wrap_vae_dtype",
)
