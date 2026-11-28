"""SF1. The fonts installed on this PC, for the Canvas Text tool.

A page cannot list the installed fonts: browsers hide them, because the set is
close to unique per machine. Studio's server runs on the same PC, so it reads
the operating system's font folders and hands the page each family by name,
and each servable face by an opaque id. The page then loads the face from
`/studio/font?id=...`, same-origin, which works in every browser and is not
subject to Firefox's font-visibility rules.

Only files a scan found are ever served, and only by the id the scan minted.
No path reaches the page.

Collections (`.ttc`/`.otc`) are listed by family but not served: browsers do
not load a collection through `@font-face`. The page draws them by their
installed name, as it always could.

Source review: Evidence/source-review/SF1-installed-fonts.md.
"""
from __future__ import annotations

import hashlib
import os

import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

#: Served as files. Everything else in a font folder is skipped, except the
#: collections below, which are listed by name only.
SERVED = {".ttf": "font/ttf", ".otf": "font/otf"}
COLLECTIONS = {".ttc", ".otc"}
#: A font file larger than this is listed by name but not served.
MAX_SERVED_BYTES = 64 * 1024 * 1024
#: Faces read from one collection at most.
MAX_COLLECTION_FACES = 32

#: Style words to CSS weights, most specific first.
_WEIGHTS = (
    ("extralight", 200), ("ultralight", 200), ("semilight", 350), ("demilight", 350),
    ("semibold", 600), ("demibold", 600), ("extrabold", 800), ("ultrabold", 800),
    ("thin", 100), ("hairline", 100), ("light", 300), ("book", 400),
    ("regular", 400), ("normal", 400), ("medium", 500), ("bold", 700),
    ("black", 900), ("heavy", 900),
)


def default_folders() -> list[Path]:
    """The operating system's font folders for this platform."""

    home = Path.home()
    if os.name == "nt":
        folders = [Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"]
        local = os.environ.get("LOCALAPPDATA")
        if local:
            folders.append(Path(local) / "Microsoft" / "Windows" / "Fonts")
        return folders
    # macOS and Linux together: a folder that does not exist is skipped by
    # the scan, so there is no need to tell the two apart (owned code does
    # not branch on `sys.platform`; test_device_capability).
    return [Path("/System/Library/Fonts"), Path("/Library/Fonts"), home / "Library" / "Fonts",
            Path("/usr/share/fonts"), Path("/usr/local/share/fonts"),
            home / ".local" / "share" / "fonts", home / ".fonts"]


@dataclass(frozen=True)
class Face:
    family: str
    style: str           # "normal" | "italic"
    weight: str          # CSS weight, or "min max" for a variable font
    path: Path | None    # None: listed by name, not served
    media_type: str = ""

    @property
    def face_id(self) -> str:
        if self.path is None:
            return ""
        return hashlib.sha256(str(self.path).encode("utf-8", "surrogatepass")).hexdigest()[:24]


def _weight_of(style_name: str) -> int:
    words = style_name.lower().replace("-", "").replace(" ", "")
    for word, weight in _WEIGHTS:
        if word in words:
            return weight
    return 400


def _faces_in(path: Path) -> list[Face]:
    """The faces one file holds; empty when it is not a readable font."""

    from PIL import ImageFont

    suffix = path.suffix.lower()
    if suffix not in SERVED and suffix not in COLLECTIONS:
        return []
    served = suffix in SERVED
    try:
        if served and path.stat().st_size > MAX_SERVED_BYTES:
            served = False
    except OSError:
        return []
    faces: list[Face] = []
    for index in range(MAX_COLLECTION_FACES if suffix in COLLECTIONS else 1):
        try:
            font = ImageFont.truetype(str(path), 12, index=index)
            family, style_name = font.getname()
        except Exception:  # noqa: BLE001 - a broken or exotic file is skipped
            break
        family = str(family or "").strip()
        if not family or family.startswith("@"):     # "@" = vertical CJK alias
            continue
        style_name = str(style_name or "")
        italic = any(word in style_name.lower() for word in ("italic", "oblique"))
        weight = str(_weight_of(style_name))
        try:
            axes = font.get_variation_axes()
        except Exception:  # noqa: BLE001 - not a variable font
            axes = []
        for axis in axes or ():
            name = axis.get("name")
            name = name.decode("ascii", "ignore") if isinstance(name, bytes) else str(name or "")
            if name.lower() == "weight":
                weight = f"{int(axis['minimum'])} {int(axis['maximum'])}"
        faces.append(Face(family=family, style="italic" if italic else "normal", weight=weight,
                          path=path if served else None,
                          media_type=SERVED.get(suffix, "")))
    return faces


class FontCatalogue:
    """The installed fonts, scanned once and again when a folder changes."""

    def __init__(self, folders: Iterable[Path] | None = None) -> None:
        self._folders = [Path(folder) for folder in (folders if folders is not None else default_folders())]
        self._lock = threading.Lock()
        self._stamp: tuple | None = None
        self._faces: list[Face] = []
        self._by_id: dict[str, Face] = {}

    def _current_stamp(self) -> tuple:
        stamp = []
        for folder in self._folders:
            try:
                stamp.append((str(folder), folder.stat().st_mtime_ns))
            except OSError:
                stamp.append((str(folder), None))
        return tuple(stamp)

    def _files(self) -> list[Path]:
        found: list[Path] = []
        for folder in self._folders:
            if not folder.is_dir():
                continue
            for root, _dirs, names in os.walk(folder):
                for name in names:
                    if Path(name).suffix.lower() in SERVED or Path(name).suffix.lower() in COLLECTIONS:
                        found.append(Path(root) / name)
        return found

    def _refresh(self) -> None:
        stamp = self._current_stamp()
        if stamp == self._stamp:
            return
        faces: list[Face] = []
        seen: set[tuple[str, str, str, str]] = set()
        for path in sorted(self._files(), key=lambda p: str(p).lower()):
            for face in _faces_in(path):
                key = (face.family.lower(), face.style, face.weight, "file" if face.path else "name")
                if key in seen:
                    continue
                seen.add(key)
                faces.append(face)
        self._faces = faces
        self._by_id = {face.face_id: face for face in faces if face.path is not None}
        self._stamp = stamp

    def families(self) -> list[dict]:
        """`[{"family", "faces": [{"id", "weight", "style"}]}]`, by family name."""

        with self._lock:
            self._refresh()
            faces = list(self._faces)
        grouped: dict[str, dict] = {}
        partial: set[str] = set()
        for face in faces:
            key = face.family.lower()
            entry = grouped.setdefault(key, {"family": face.family, "faces": []})
            if face.path is not None:
                entry["faces"].append({"id": face.face_id, "weight": face.weight, "style": face.style})
            else:
                partial.add(key)
        # A family with a face that cannot be served (Cambria's regular sits in
        # a collection) is drawn by name only. Registering only the served
        # faces would make the browser match every request against those, so
        # plain Cambria would draw from the bold or the italic file.
        for key in partial:
            grouped[key]["faces"] = []
        return [grouped[key] for key in sorted(grouped)]

    def read(self, face_id: str) -> tuple[bytes, str] | None:
        """A served face's bytes and media type, by the id a scan minted."""

        face_id = str(face_id or "")
        with self._lock:
            if not self._by_id:
                self._refresh()
            face = self._by_id.get(face_id)
        if face is None or face.path is None:
            return None
        try:
            data = face.path.read_bytes()
        except OSError:
            return None
        if len(data) > MAX_SERVED_BYTES:
            return None
        return data, face.media_type


_DEFAULT: FontCatalogue | None = None
_DEFAULT_LOCK = threading.Lock()


def default_catalogue() -> FontCatalogue:
    global _DEFAULT
    with _DEFAULT_LOCK:
        if _DEFAULT is None:
            _DEFAULT = FontCatalogue()
        return _DEFAULT
