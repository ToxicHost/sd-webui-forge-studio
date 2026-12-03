"""Send to Folio: Gallery images into Folio's Images tray. F1.

Folio is the owner's page-layout app (comic assembly). Its launcher accepts
images from local programs over HTTP; the contract is Folio's, agreed with
the Folio session on 2026-10-04 (`docs/STUDIO_HANDSHAKE.md` in the Folio
folder, protocol 1):

  * discovery: `launcher.json` in Folio's data folder names a port and a
    per-start token; it can be stale, so `GET /__folio` must answer
    `{"app": "folio", "protocol": 1}` before anything is sent;
  * sending: one `POST /__folio/inbox?name=` per image, in selection order,
    waiting for each reply, the original bytes unmodified, `X-Folio-Token`,
    an image `Content-Type`, and NO `Origin` header -- Folio refuses browser
    origins, which is why Studio's backend sends and the page does not.

Studio-side rules, the Gallery's own: the page names images by row id only,
and the path is read from the index here (`gallery_actions`' rule). Only
127.0.0.1 is ever contacted; the file supplies a port and a token, never a
host. Folio is never started from Studio.

F2 adds Folio's picture requests ("Ask Studio for a picture"): a launcher
whose `/__folio` lists the `"requests"` feature keeps a queue at
`/__folio/requests`; Studio lists it, answers one with the same inbox POST
plus `&for=<id>`, and dismisses with `DELETE /__folio/requests/<id>`. A
launcher without the feature is never asked for its queue.

Source review: Evidence/source-review/F1-send-to-folio.md,
Evidence/source-review/F2-folio-requests.md
"""

from __future__ import annotations

import http.client
import json
import os
import re
import threading
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

HOST = "127.0.0.1"
PROTOCOL = 1
#: Folio refuses larger; checked here so a huge file fails without a transfer.
MAX_BYTES = 100 * 1024 * 1024
CONTENT_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                 ".webp": "image/webp", ".gif": "image/gif"}
_TOKEN = re.compile(r"^[0-9a-f]{32}$")
_DISCOVERY_TIMEOUT = 3.0
_SEND_TIMEOUT = 60.0

NOT_RUNNING = "Folio isn't running. Start Folio, then try again."
SENDER = "Studio"


class FolioUnavailable(Exception):
    """Folio cannot take anything right now; the reason is owner-facing."""


def data_folder(env: Any = None, *, os_name: str | None = None, home: Any = None) -> Path:
    """The contract's data folder: FOLIO_DATA, else the system's own.

    Decided by what the machine HAS, not by its name (Studio's owned code
    does not branch on the platform): `os.name` separates Windows' APPDATA
    from POSIX, and a home with `Library/Application Support` is a Mac.
    """

    env = os.environ if env is None else env
    home = Path(home) if home is not None else Path.home()
    if env.get("FOLIO_DATA"):
        return Path(env["FOLIO_DATA"])
    if (os_name or os.name) == "nt":
        return Path(env.get("APPDATA") or home / "AppData" / "Roaming") / "Folio"
    support = home / "Library" / "Application Support"
    if support.is_dir():
        return support / "Folio"
    return Path(env.get("XDG_DATA_HOME") or home / ".local" / "share") / "Folio"


def installed(folder: Path | None = None) -> bool:
    """Folio creates its data folder the first time it runs. A machine that
    has never run Folio has none, and is never offered Send to Folio."""

    try:
        return (folder or data_folder()).is_dir()
    except OSError:
        return False


def _read_launcher(folder: Path) -> tuple[int, str]:
    target = folder / "launcher.json"
    try:
        if not target.is_file() or target.stat().st_size > 4096:
            raise FolioUnavailable(NOT_RUNNING)
        record = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise FolioUnavailable(NOT_RUNNING) from None
    if not isinstance(record, dict) or record.get("app") != "folio":
        raise FolioUnavailable(NOT_RUNNING)
    if record.get("protocol") != PROTOCOL:
        raise FolioUnavailable("This version of Folio uses a different hand-off. "
                               "Update Studio or Folio so they match.")
    port, token = record.get("port"), record.get("token")
    if (isinstance(port, bool) or not isinstance(port, int) or not 1024 <= port <= 65535
            or not isinstance(token, str) or not _TOKEN.match(token)):
        raise FolioUnavailable(NOT_RUNNING)
    return port, token


def _request(port: int, method: str, path: str, *, body: bytes | None = None,
             headers: dict[str, str] | None = None, timeout: float,
             max_bytes: int = 64 * 1024) -> tuple[int, Any]:
    """One HTTP exchange with 127.0.0.1. `http.client` adds no Origin."""

    connection = http.client.HTTPConnection(HOST, port, timeout=timeout)
    try:
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        raw = response.read(max_bytes)
        try:
            payload = json.loads(raw.decode("utf-8")) if raw else {}
        except (UnicodeDecodeError, ValueError):
            payload = {}
        return response.status, payload
    finally:
        connection.close()


class FolioClient:
    def __init__(self, folder: Path | None = None,
                 request: Callable[..., tuple[int, Any]] = _request) -> None:
        self._folder = folder or data_folder()
        self._request = request
        self._target: tuple[int, str] | None = None
        #: F2. What the launcher said it can do, from its `/__folio` reply.
        #: An older launcher sends no `features`, which reads as none.
        self.features: frozenset[str] = frozenset()

    def connect(self) -> tuple[int, str]:
        """Read the hint, then ask the port who it is."""

        port, token = _read_launcher(self._folder)
        try:
            status, reply = self._request(port, "GET", "/__folio", timeout=_DISCOVERY_TIMEOUT)
        except (OSError, http.client.HTTPException):
            raise FolioUnavailable(NOT_RUNNING) from None
        if status != 200 or not isinstance(reply, dict) or reply.get("app") != "folio" \
                or reply.get("protocol") != PROTOCOL:
            raise FolioUnavailable(NOT_RUNNING)
        features = reply.get("features")
        self.features = frozenset(
            item for item in features if isinstance(item, str)
        ) if isinstance(features, list) else frozenset()
        self._target = (port, token)
        return self._target

    def forget(self) -> None:
        """Drop the cached port and token; the next call re-reads the file."""

        self._target = None

    def send(self, data: bytes, name: str, content_type: str, *,
             for_id: str | None = None) -> None:
        """One image. A 401 means a restarted Folio: re-read once, retry once.

        F2: `for_id` answers one of Folio's picture requests. Without it the
        request line is exactly F1's.
        """

        answering = "" if for_id is None else "&for=" + quote(for_id, safe="")
        for attempt in (1, 2):
            port, token = self._target or self.connect()
            try:
                # `from=` names the sender in Folio's note ("N pictures from
                # Studio"); optional in the contract, 40 characters at most.
                status, _ = self._request(
                    port, "POST",
                    "/__folio/inbox?name=" + quote(name, safe="") + "&from=" + SENDER + answering,
                    body=data,
                    headers={"X-Folio-Token": token, "Content-Type": content_type,
                             "Content-Length": str(len(data))},
                    timeout=_SEND_TIMEOUT)
            except (OSError, http.client.HTTPException):
                raise FolioUnavailable(NOT_RUNNING) from None
            if status == 201:
                return
            if status == 401 and attempt == 1:
                self._target = None
                continue
            raise _refusal_for(status)


class _ItemRefused(Exception):
    """This one image was not taken; the rest may still go."""


def _refusal_for(status: int) -> Exception:
    if status == 507:
        # Folio says 507 at 200 pictures OR 500 MB waiting, so no number here.
        return FolioUnavailable("Folio's Images tray is full. Place some pictures, "
                                "then send the rest.")
    if status == 413:
        return _ItemRefused("Larger than Folio accepts (100 MB).")
    if status == 400:
        return _ItemRefused("Folio couldn't read this image.")
    if status == 401:
        return FolioUnavailable("Folio didn't accept Studio's key. Restart Folio, "
                                "then try again.")
    return FolioUnavailable(f"Folio refused the image ({status}).")


def send_images(targets: list[tuple[Any, Path, str]], client: FolioClient | None = None) -> dict[str, Any]:
    """Send `[(id, path, filename)]` in order; report each outcome.

    Not all-or-nothing, like the Gallery's other bulk actions: an image Folio
    cannot take is named and the rest still go. Folio becoming unreachable or
    full stops the batch, and every image not yet sent is reported with why.
    """

    client = client or FolioClient()
    sent = 0
    failures: list[dict[str, Any]] = []
    stopped: str | None = None
    for image_id, path, filename in targets:
        if stopped is not None:
            failures.append({"id": image_id, "error": stopped})
            continue
        content_type = CONTENT_TYPES.get(path.suffix.lower())
        if content_type is None:
            failures.append({"id": image_id, "error": "Folio takes PNG, JPEG, WebP or GIF images."})
            continue
        try:
            if path.stat().st_size > MAX_BYTES:
                failures.append({"id": image_id, "error": "Larger than Folio accepts (100 MB)."})
                continue
            data = path.read_bytes()
        except OSError:
            failures.append({"id": image_id, "error": "The file could not be read."})
            continue
        try:
            client.send(data, filename, content_type)
            sent += 1
        except _ItemRefused as refusal:
            failures.append({"id": image_id, "error": str(refusal)})
        except FolioUnavailable as unavailable:
            stopped = str(unavailable)
            failures.append({"id": image_id, "error": stopped})
    reply: dict[str, Any] = {"ok": not failures, "sent": sent, "failed": len(failures),
                             "failures": failures}
    if stopped is not None:
        reply["error"] = stopped
    return reply


# -- F2: Folio's picture requests ----------------------------------------------

#: The `/__folio` feature that says the launcher keeps a request queue.
REQUESTS_FEATURE = "requests"
#: Folio keeps 100 at most, in memory.
MAX_REQUESTS = 100
_REQUEST_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_POLL_TIMEOUT = 3.0
#: Folio shows its "Ask Studio" item for 30 s after the last listing.
KEEPALIVE_SECONDS = 10.0
#: F1's 64 KB reply cap would cut a full queue of long prompts mid-JSON.
_LIST_MAX_BYTES = 2 * 1024 * 1024
_MAX_PROMPT = 8000
_MAX_LABEL = 200
_MAX_SIDE = 100_000
#: -1 is "random", as in Studio's own seed field; 32 bits above it.
_MIN_SEED, _MAX_SEED = -1, 2**32 - 1


class _Unsupported(Exception):
    """This launcher has no request queue (an older Folio)."""


def _launcher_signature(folder: Path) -> tuple[int, int] | None:
    try:
        stat = (folder / "launcher.json").stat()
    except OSError:
        return None
    return (stat.st_mtime_ns, stat.st_size)


def _side(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not 0 < value <= _MAX_SIDE:
        return None
    return max(1, int(round(value)))


def _requests_from(reply: Any) -> list[dict[str, Any]]:
    """Folio's list, oldest first, keeping only well-formed requests.

    The prompt and label are another program's text: they are shortened here
    and escaped by the page, never interpreted.
    """

    requests: list[dict[str, Any]] = []
    for item in reply if isinstance(reply, list) else []:
        if len(requests) >= MAX_REQUESTS:
            break
        if not isinstance(item, dict):
            continue
        identifier = item.get("id")
        width, height = _side(item.get("width")), _side(item.get("height"))
        if not isinstance(identifier, str) or not _REQUEST_ID.match(identifier) \
                or width is None or height is None:
            continue
        prompt, label, created = item.get("prompt"), item.get("label"), item.get("created")
        entry: dict[str, Any] = {
            "id": identifier,
            "prompt": prompt[:_MAX_PROMPT] if isinstance(prompt, str) else "",
            "label": label[:_MAX_LABEL] if isinstance(label, str) else "",
            "width": width,
            "height": height,
            "created": created if isinstance(created, (int, float))
            and not isinstance(created, bool) else None,
        }
        # Optional fields (2026-12-02, owner: "the request needs to include
        # everything it needs"). Passed on only when Folio sends them and
        # they are well-formed; a bad one is dropped, never the request.
        negative = item.get("negative_prompt")
        if isinstance(negative, str):
            entry["negative_prompt"] = negative[:_MAX_PROMPT]
        seed = item.get("seed")
        if isinstance(seed, int) and not isinstance(seed, bool) and _MIN_SEED <= seed <= _MAX_SEED:
            entry["seed"] = seed
        requests.append(entry)
    return requests


class FolioRequests:
    """F2. Folio's "Ask Studio for a picture" queue, for the page's poll.

    One per Studio server. `status()` is cheap enough to call every few
    seconds: it reuses the identified launcher until `launcher.json` changes,
    and an older launcher (no `"requests"` feature) is remembered as such, so
    it is never sent `/__folio/requests` and not even re-identified until its
    file changes. Every failure is quiet: the page shows nothing rather than
    an error, because Folio not running is the normal case.
    """

    def __init__(self, folder: Path | None = None,
                 request: Callable[..., tuple[int, Any]] = _request) -> None:
        self._folder = folder or data_folder()
        self._request = request
        self._client = FolioClient(self._folder, request)
        self._signature: tuple[int, int] | None = None
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._keepalive: threading.Thread | None = None

    # -- listening -----------------------------------------------------------

    def start_keepalive(self, interval: float = KEEPALIVE_SECONDS) -> None:
        """List Folio's requests every `interval` seconds while Studio runs.

        Folio offers "Ask Studio for a picture" only while some program has
        listed its requests in the last 30 seconds (Folio's handshake,
        section 5, 2026-12-02). The page's own poll cannot be relied on for
        that: the owner is in Folio's window when they ask, and a browser
        slows a background tab's timers to as little as once a minute. A
        machine without Folio costs one directory check per interval.
        """

        if self._keepalive is not None:
            return

        def run() -> None:
            while not self._stop.wait(interval):
                try:
                    self.status()
                except Exception:  # noqa: BLE001 - listening never takes Studio down
                    pass

        self._keepalive = threading.Thread(target=run, name="folio-requests", daemon=True)
        self._keepalive.start()

    def stop_keepalive(self) -> None:
        self._stop.set()

    # -- the launcher ------------------------------------------------------

    def _reconnect(self) -> tuple[int, str]:
        self._client.forget()
        self._signature = _launcher_signature(self._folder)
        return self._client.connect()

    def _ensure(self) -> tuple[int, str]:
        target = self._client._target
        if target is not None and _launcher_signature(self._folder) == self._signature:
            return target
        return self._reconnect()

    def _require_requests(self) -> None:
        if REQUESTS_FEATURE not in self._client.features:
            raise _Unsupported()

    def _exchange(self, method: str, path: str, **options: Any) -> tuple[int, Any]:
        """One call with the token. A refused connection or a 401 means a
        restarted Folio: re-read `launcher.json` once and retry once."""

        port, token = self._ensure()
        self._require_requests()
        for attempt in (1, 2):
            try:
                status, reply = self._request(port, method, path,
                                              headers={"X-Folio-Token": token},
                                              timeout=_POLL_TIMEOUT, **options)
            except (OSError, http.client.HTTPException):
                if attempt == 1:
                    port, token = self._reconnect()
                    self._require_requests()
                    continue
                self._client.forget()
                raise FolioUnavailable(NOT_RUNNING) from None
            if status == 401 and attempt == 1:
                port, token = self._reconnect()
                self._require_requests()
                continue
            if status == 401:
                # Still refused after a fresh read: the file and the running
                # launcher disagree. Try again from scratch next time.
                self._client.forget()
            return status, reply
        raise FolioUnavailable(NOT_RUNNING)  # pragma: no cover - loop returns

    # -- what the page calls -------------------------------------------------

    def status(self) -> dict[str, Any]:
        """`{"state", "requests"}`; state is absent, offline, unsupported or ready."""

        if not installed(self._folder):
            # Never run on this machine: no file read, nothing contacted.
            return {"state": "absent", "requests": []}
        with self._lock:
            try:
                status, reply = self._exchange("GET", "/__folio/requests",
                                               max_bytes=_LIST_MAX_BYTES)
            except _Unsupported:
                return {"state": "unsupported", "requests": []}
            except FolioUnavailable:
                return {"state": "offline", "requests": []}
        if status == 200 and isinstance(reply, list):
            return {"state": "ready", "requests": _requests_from(reply)}
        if status == 404:
            return {"state": "unsupported", "requests": []}
        return {"state": "offline", "requests": []}

    def answer(self, request_id: Any, data: bytes, name: str,
               content_type: str) -> dict[str, Any]:
        """Send one picture with `&for=<id>`. An unknown id is harmless:
        Folio files the picture in its Images tab instead."""

        if not isinstance(request_id, str) or not _REQUEST_ID.match(request_id):
            return {"ok": False, "error": "That is not one of Folio's requests."}
        if content_type not in CONTENT_TYPES.values():
            return {"ok": False, "error": "Folio takes PNG, JPEG, WebP or GIF images."}
        if len(data) > MAX_BYTES:
            return {"ok": False, "error": "Larger than Folio accepts (100 MB)."}
        # Its own client, outside the lock: a 60 s upload must not hold up
        # the page's poll.
        try:
            FolioClient(self._folder, self._request).send(
                data, name, content_type, for_id=request_id)
        except (_ItemRefused, FolioUnavailable) as refusal:
            return {"ok": False, "error": str(refusal)}
        return {"ok": True}

    def dismiss(self, request_id: Any) -> dict[str, Any]:
        """Remove a request from Folio's queue. Already gone (404) is done."""

        if not isinstance(request_id, str) or not _REQUEST_ID.match(request_id):
            return {"ok": False, "error": "That is not one of Folio's requests."}
        with self._lock:
            try:
                status, _ = self._exchange("DELETE", "/__folio/requests/"
                                           + quote(request_id, safe=""))
            except _Unsupported:
                return {"ok": False, "error": "This version of Folio has no requests."}
            except FolioUnavailable as unavailable:
                return {"ok": False, "error": str(unavailable)}
        if status in (204, 404):
            return {"ok": True}
        return {"ok": False, "error": f"Folio refused ({status})."}
