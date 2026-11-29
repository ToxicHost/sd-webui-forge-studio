"""Check for Updates and Update Now, for a Git checkout. U1.

The page (`app.js` `UpdateBanner`, the Settings "Check for Updates" button)
calls `/studio/api/check-update`, `/studio/api/update` and
`/studio/api/update-status`; Standalone answered all three with mock text.

The Extension's updater (`scripts/studio_api.py:6717-6864`) asks the GitHub API
for the branch head and overlays a downloaded zip on its folder. Standalone is
installed differently: testers `git clone` the release branch and update with
`git pull --ff-only` (`docs/studio/GIT_INSTALL.md`). A zip overlay would leave
every changed file "modified" against the old commit, and the documented
`git pull --ff-only` would then refuse. So this updater is that documented
command, run for the owner:

  * check: fetch the branch this checkout tracks, then count what it is behind;
  * update: fast-forward only -- never a merge, reset or clean -- then ask for a
    restart, because the running server is still the old code.

It refuses, with a reason the page shows, when the copy is not a Git checkout,
tracks no remote branch, or has its own commits (diverged). A developer tree is
one of those, so it is never touched.

U4. Edited files no longer refuse an update. One the update does not change
is kept, as Git's fast-forward keeps it. One the update DOES change is named
to the page, which asks the owner: replace it (their copy is backed up in
`update-backups/` first) or keep theirs (the update then can't promise the two
work together). Owner's decision, 2026-11-13; the Extension overwrites without
asking. Every check and update is logged. Review:
Evidence/source-review/U4-edited-files-ask.md

U3. Releases moved from `release/tester-alpha-prep` to `main`. Installed copies
fetch their branch by name, so a copy that follows the old one is pointed at
`main` the next time it checks or updates. Nothing else moves it: Studio goes
online only when the owner presses, so a copy updated by hand with `git pull`
gets a console line at startup instead (`follows_retired_branch`).

ZA1. A copy downloaded with GitHub's "Code > Download ZIP" has no Git history.
GitHub writes the commit it was made from into `.studio-commit`
(`export-subst` in .gitattributes), so the first check or update turns such a
folder into a Git copy in place: Git (the PC's, Studio's own from
Forge-Studio-Setup.exe, or MinGit fetched now, pinned by hash) fetches `main`
deep enough to hold that commit, and HEAD is set to it with the files left as
they are. The owner's edits then show as edits, and U4 asks about them as for
anyone. Owner's request, 2026-11-29.

Source review: Evidence/source-review/U1-check-for-updates.md,
Evidence/source-review/U3-move-to-main.md, Evidence/source-review/ZA1-zip-updates.md
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable

logger = logging.getLogger("studio.update")

#: U4. Where a replaced file's edited copy goes, inside the Studio folder.
BACKUP_FOLDER = "update-backups"
#: The page's answers when the update changes a file the owner edited.
REPLACE, KEEP = "replace", "keep"

_FETCH_TIMEOUT = 120
_LOCAL_TIMEOUT = 30
#: U3. The old release branch stays on GitHub, frozen on the last release that
#: can move a copy: anyone further behind updates to it, then moves.
_RETIRED_BRANCH = "release/tester-alpha-prep"
_RELEASE_BRANCH = "main"

#: ZA1. Filled with the commit by GitHub's Download ZIP; a placeholder in Git.
STAMP_FILE = ".studio-commit"
#: Where a ZIP copy is adopted from.
SOURCE_URL = "https://github.com/ToxicHost/sd-webui-forge-studio.git"
#: Studio's own Git: put there by Forge-Studio-Setup.exe, or fetched for a ZIP
#: copy on Windows. The same MinGit as the installer (a test keeps them equal).
OWN_GIT = Path(".installer") / "git" / "cmd" / "git.exe"
MINGIT_URL = ("https://github.com/git-for-windows/git/releases/download/"
              "v2.56.1.windows.1/MinGit-2.56.1-64-bit.zip")
MINGIT_SHA256 = "4a92850b6e917da4fd010669b614b55dccf5b0ec333a534cc4be4700dfefdafd"
_DOWNLOAD_TIMEOUT = 300
#: How far back `main` is fetched, in steps, looking for the ZIP's commit.
_DEEPEN_STEP, _DEEPEN_TIMES = 25, 8


def _remove_tree(path: Path) -> None:
    """Delete a folder Git wrote. Git marks its pack files read-only on
    Windows, and a plain `rmtree` gives up on them, leaving a `.git` that Git
    can no longer read (found on a real GitHub ZIP, 2026-11-29)."""

    def writable(func: Callable[..., Any], target: str, _error: Any) -> None:
        try:
            os.chmod(target, stat.S_IWRITE)
            func(target)
        except OSError:
            pass

    if not path.exists():
        return
    if sys.version_info >= (3, 12):
        shutil.rmtree(path, onexc=writable)
    else:  # pragma: no cover - Studio runs 3.11 to 3.13
        shutil.rmtree(path, onerror=writable)


def _download(url: str, target: Path) -> None:
    """Fetch `url` to `target`. Replaced in tests; runs only on the owner's press."""

    request = urllib.request.Request(url, headers={"User-Agent": "Forge-Studio-updater"})
    with urllib.request.urlopen(request, timeout=_DOWNLOAD_TIMEOUT) as response, \
            open(target, "wb") as out:
        shutil.copyfileobj(response, out, 1024 * 1024)


class UpdateService:
    def __init__(self, checkout: Any, *, run: Callable[..., Any] = subprocess.run,
                 source_url: str = SOURCE_URL,
                 download: Callable[[str, Path], None] = _download) -> None:
        self._root = Path(checkout)
        self._run = run
        self._source_url = source_url
        self._download = download
        self._lock = threading.Lock()
        self._progress = {"phase": "idle", "pct": 0, "message": ""}

    # -- git --------------------------------------------------------------------

    def _git(self, *args: str, timeout: int = _LOCAL_TIMEOUT, raw: bool = False) -> tuple[int, str, str]:
        """`raw` keeps stdout exactly as Git wrote it: a porcelain line starts
        with a meaningful space (" M path"), which stripping would eat."""

        git = self._git_executable()
        if git is None:
            raise _Refusal("Git isn't installed, so Studio can't update itself. "
                           "Install Git for Windows, or download the new version by hand.")
        env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_ASKPASS": "", "LC_ALL": "C"}
        # U2. Git refuses a repository whose folder another Windows account
        # owns ("dubious ownership") -- the usual state of a clone on a second
        # drive or one made from an elevated prompt -- and every command,
        # `rev-parse` included, fails. Studio then said the copy "wasn't
        # installed with Git" to a tester who had just cloned it. Trusting the
        # folder for THESE commands only is safe: `-C` pins them to Studio's
        # own install, whose code is already running, and nothing is written
        # to the owner's Git configuration. `-c` is protected configuration,
        # which `safe.directory` honours.
        trust = ["-c", f"safe.directory={self._root.resolve().as_posix()}"]
        try:
            done = self._run([git, *trust, "-C", str(self._root), *args], capture_output=True,
                             text=True, timeout=timeout, env=env, check=False)
        except subprocess.TimeoutExpired:
            raise _Refusal("Git took too long to answer.", offline=args[:1] == ("fetch",)) from None
        except OSError as error:
            raise _Refusal(f"Git could not be run: {error.strerror or error}") from None
        out = done.stdout or ""
        return done.returncode, (out if raw else out.strip()), (done.stderr or "").strip()

    def _git_executable(self) -> str | None:
        """Studio's own Git first (the installer's, or one fetched for a ZIP
        copy), then the PC's."""

        own = self._root / OWN_GIT
        return str(own) if own.is_file() else shutil.which("git")

    # -- ZA1: a copy from GitHub's Download ZIP ------------------------------------

    def _stamp(self) -> str | None:
        """The commit GitHub wrote into a ZIP copy, or None (a Git copy still
        has the placeholder; an old ZIP has no file)."""

        try:
            text = (self._root / STAMP_FILE).read_text(encoding="ascii", errors="replace").strip()
        except OSError:
            return None
        return text if re.fullmatch(r"[0-9a-f]{40}", text) else None

    def _ensure_git(self) -> None:
        """Git for adopting a ZIP copy: the PC's or Studio's own, else MinGit
        fetched into `.installer/git` on Windows, checked against its hash."""

        if self._git_executable() is not None:
            return
        if os.name != "nt":
            raise _Refusal("Studio needs Git to update itself. Install Git (on a Mac: "
                           "xcode-select --install), then check for updates again.")
        folder = self._root / OWN_GIT.parents[1]
        folder.parent.mkdir(parents=True, exist_ok=True)
        archive = folder.parent / "mingit.zip"
        logger.info("UPDATE fetching Git for this ZIP copy (%s)", MINGIT_URL.rsplit("/", 1)[-1])
        try:
            self._download(MINGIT_URL, archive)
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            if digest != MINGIT_SHA256:
                raise _Refusal("The Git download didn't match its checksum, so Studio didn't use "
                               "it. Try again later.", detail=f"sha256 {digest}")
            _remove_tree(folder)
            with zipfile.ZipFile(archive) as bundle:
                bundle.extractall(folder)
        except _Refusal:
            raise
        except (OSError, zipfile.BadZipFile) as error:
            raise _Refusal("Studio couldn't download Git, which it needs to update a copy "
                           "downloaded as a ZIP.", offline=True, detail=str(error)) from None
        finally:
            if archive.exists():
                archive.unlink()
        if not (self._root / OWN_GIT).is_file():
            raise _Refusal("Studio couldn't set up Git for updates.")

    def _adopt_zip_copy(self) -> None:
        """Turn a stamped ZIP copy into a Git copy at the ZIP's commit, files
        untouched. Does nothing for a Git copy or an unstamped folder. A
        failure removes the `.git` it made, so the next press starts clean."""

        stamp = self._stamp()
        if stamp is None or (self._root / ".git").exists():
            return
        self._ensure_git()
        logger.info("UPDATE turning this ZIP copy (%s) into a Git copy", stamp[:8])

        def step(*args: str, timeout: int = _LOCAL_TIMEOUT) -> str:
            code, out, err = self._git(*args, timeout=timeout)
            if code != 0:
                raise _Refusal("Studio couldn't prepare this copy for updates.",
                               offline=args[:1] == ("fetch",), detail=err)
            return out

        try:
            step("init", "--quiet")
            step("symbolic-ref", "HEAD", f"refs/heads/{_RELEASE_BRANCH}")
            step("remote", "add", "-t", _RELEASE_BRANCH, "origin", self._source_url)
            if os.name == "nt":
                # Git for Windows' own default; cmd.exe can misread LF batch files.
                step("config", "core.autocrlf", "true")
            tracking = f"refs/remotes/origin/{_RELEASE_BRANCH}"
            step("fetch", "--quiet", "--depth", "1", "origin", _RELEASE_BRANCH, timeout=_FETCH_TIMEOUT)
            found = False
            for _ in range(_DEEPEN_TIMES + 1):
                if self._git("merge-base", "--is-ancestor", stamp, tracking)[0] == 0:
                    found = True
                    break
                step("fetch", "--quiet", f"--deepen={_DEEPEN_STEP}", "origin", _RELEASE_BRANCH,
                     timeout=_FETCH_TIMEOUT)
            if not found:
                # The rest of the history, unless there is none left to fetch
                # (Git refuses --unshallow on a complete repository).
                if self._git("rev-parse", "--is-shallow-repository")[1] == "true":
                    step("fetch", "--quiet", "--unshallow", "origin", _RELEASE_BRANCH, timeout=_FETCH_TIMEOUT)
                if self._git("merge-base", "--is-ancestor", stamp, tracking)[0] != 0:
                    raise _Refusal("This ZIP isn't from Studio's release branch, so it can't "
                                   "update itself. Download Studio again from GitHub.")
            step("update-ref", f"refs/heads/{_RELEASE_BRANCH}", stamp)
            step("branch", f"--set-upstream-to=origin/{_RELEASE_BRANCH}", _RELEASE_BRANCH)
            # Index from the ZIP's commit; the files on disk stay exactly as they are.
            step("reset", "--quiet")
            # The stamp itself goes back to the placeholder Git holds. A commit
            # from before the stamp existed has none: the leftover file goes,
            # or it would block the update that brings the real one.
            if self._git("ls-files", "--error-unmatch", STAMP_FILE)[0] == 0:
                step("checkout", "--", STAMP_FILE)
            else:
                (self._root / STAMP_FILE).unlink(missing_ok=True)
        except _Refusal:
            _remove_tree(self._root / ".git")
            raise
        logger.info("UPDATE this ZIP copy now follows origin/%s at %s", _RELEASE_BRANCH, stamp[:8])

    def _tracked(self) -> tuple[str, str, str]:
        """`(remote, branch, upstream)` for the checked-out branch, or a refusal."""

        code, inside, err = self._git("rev-parse", "--is-inside-work-tree")
        if code != 0 or inside != "true":
            # U2. A `.git` that Git cannot read is not "not installed with
            # Git"; say what Git said instead.
            if (self._root / ".git").exists():
                raise _Refusal("Git couldn't read this copy of Studio, so it can't update "
                               "itself" + (f": {err.splitlines()[0][:200]}" if err else "."),
                               detail=err)
            # ZA1. A stamped ZIP copy was adopted before this; what is left is an
            # older ZIP, from before GitHub's ZIPs carried their commit.
            raise _Refusal("This copy of Studio can't update itself: it was downloaded before "
                           "Studio's downloads could update. Download Studio once more from "
                           "GitHub; that copy will update itself.")
        code, upstream, _ = self._git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
        if code != 0 or "/" not in upstream:
            raise _Refusal("This copy doesn't follow a release branch, so it can't update "
                           "itself.")
        code, remote, _ = self._git("config", "--get", f"branch.{self._branch()}.remote")
        remote = remote if code == 0 and remote else upstream.split("/", 1)[0]
        branch = upstream[len(remote) + 1:] if upstream.startswith(remote + "/") else upstream.split("/", 1)[1]
        return remote, branch, upstream

    def _follow_release_branch(self, remote: str, branch: str, upstream: str) -> tuple[str, str, str]:
        """U3. Point a copy on the retired branch at `main`, if that loses nothing.

        Returns what the copy now follows. Files and HEAD are not touched, and
        every way this can fail leaves the copy on the old branch to try again
        at the next press. Only a copy with no commits of its own, whose HEAD is
        already part of `main`, moves; anything else (a fork whose `main` is
        unrelated, say) carries on as it was.
        """

        stay = remote, branch, upstream
        if branch != _RETIRED_BRANCH or self._status(upstream)["ahead"]:
            return stay
        tracking = f"refs/remotes/{remote}/{_RELEASE_BRANCH}"
        # A named refspec: a `--branch` clone's own refspec covers only the old
        # branch, so a plain `fetch origin main` would update no tracking ref.
        code, _, _ = self._git("fetch", "--quiet", remote, f"+refs/heads/{_RELEASE_BRANCH}:{tracking}",
                               timeout=_FETCH_TIMEOUT)
        if code != 0 or self._git("merge-base", "--is-ancestor", "HEAD", tracking)[0] != 0:
            return stay
        _, refspecs, _ = self._git("config", "--get-all", f"remote.{remote}.fetch")
        single_branch = "refs/heads/*" not in refspecs
        if single_branch and tracking not in refspecs:
            if self._git("remote", "set-branches", "--add", remote, _RELEASE_BRANCH)[0] != 0:
                return stay
        # The move itself: one config write.
        if self._git("branch", f"--set-upstream-to={remote}/{_RELEASE_BRANCH}", self._branch())[0] != 0:
            return stay
        if single_branch:
            # So a later `git pull` no longer depends on the old branch. Failing
            # here costs nothing: the copy has already moved.
            self._git("remote", "set-branches", remote, _RELEASE_BRANCH)
        return remote, _RELEASE_BRANCH, f"{remote}/{_RELEASE_BRANCH}"

    def follows_retired_branch(self) -> bool:
        """U3. Local only, for the startup line: this asks Git, not GitHub."""

        try:
            return self._tracked()[1] == _RETIRED_BRANCH
        except _Refusal:
            return False

    def _branch(self) -> str:
        code, branch, _ = self._git("rev-parse", "--abbrev-ref", "HEAD")
        return branch if code == 0 else "HEAD"

    def _fetch(self, remote: str, branch: str) -> None:
        code, _, err = self._git("fetch", "--quiet", remote, branch, timeout=_FETCH_TIMEOUT)
        if code == 0:
            return
        # GitHub answered: reporting this as offline would send the owner
        # looking at their network.
        if "couldn't find remote ref" in err:
            raise _Refusal(f"GitHub no longer has the branch this copy follows ({branch}), so it "
                           "can't update itself. Install it again from the install guide.", detail=err)
        raise _Refusal("Cannot reach GitHub", offline=True, detail=err)

    def _status(self, upstream: str) -> dict[str, Any]:
        _, head, _ = self._git("rev-parse", "HEAD")
        _, remote_head, _ = self._git("rev-parse", upstream)
        code, counts, _ = self._git("rev-list", "--left-right", "--count", f"HEAD...{upstream}")
        ahead, behind = (int(n) for n in counts.split()) if code == 0 and counts else (0, 0)
        return {"head": head, "remote": remote_head, "ahead": ahead, "behind": behind}

    # -- U4: edited files ---------------------------------------------------------

    def _edited(self) -> list[str]:
        """Tracked files that differ from HEAD (modified, deleted or staged),
        as Git names them. Untracked files are not Studio's."""

        code, out, err = self._git("status", "--porcelain=v1", "-z", "--untracked-files=no", raw=True)
        if code != 0:
            raise _Refusal("Git couldn't list Studio's files.", detail=err)
        paths: list[str] = []
        fields = out.split("\0")
        index = 0
        while index < len(fields):
            entry = fields[index]
            index += 1
            if len(entry) < 4:
                continue
            paths.append(entry[3:])
            if entry[0] in "RC":
                # A rename's source follows as its own field.
                paths.append(fields[index])
                index += 1
        return sorted(set(path for path in paths if path))

    def _changed_by(self, upstream: str) -> set[str]:
        """Every path the update changes, a rename's both ends included."""

        code, out, err = self._git("diff", "--name-only", "--no-renames", "-z", "HEAD", upstream,
                                   raw=True)
        if code != 0:
            raise _Refusal("Git couldn't compare this copy with the update.", detail=err)
        return {path for path in out.split("\0") if path}

    def _clashes(self, upstream: str) -> list[str]:
        """Edited files the update would overwrite. Edits elsewhere survive a
        fast-forward untouched, so they are nobody's concern."""

        changed = self._changed_by(upstream)
        return [path for path in self._edited() if path in changed]

    def _file(self, path: str) -> Path:
        return self._root / Path(*path.split("/"))

    def _back_up(self, paths: list[str]) -> tuple[str, list[str]]:
        """Copy the owner's versions into `update-backups/<date_time>/`.
        Returns that folder, relative to the Studio folder, and the files
        copied. A file the owner deleted has nothing to keep."""

        stamp = time.strftime("%Y-%m-%d_%H%M%S")
        folder = self._root / BACKUP_FOLDER / stamp
        suffix = 1
        while folder.exists():
            suffix += 1
            folder = self._root / BACKUP_FOLDER / f"{stamp}-{suffix}"
        copied: list[str] = []
        for path in paths:
            source = self._file(path)
            if source.is_file():
                target = folder / Path(*path.split("/"))
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
                copied.append(path)
        return (folder.relative_to(self._root).as_posix() if copied else ""), copied

    def _hold(self, paths: list[str]) -> dict[str, bytes | None]:
        """The owner's bytes for each file; None where they deleted it."""

        held: dict[str, bytes | None] = {}
        for path in paths:
            source = self._file(path)
            held[path] = source.read_bytes() if source.is_file() else None
        return held

    def _put_back(self, held: dict[str, bytes | None]) -> None:
        for path, data in held.items():
            target = self._file(path)
            if data is None:
                if target.is_file():
                    target.unlink()
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)

    # -- routes -----------------------------------------------------------------

    def check(self) -> dict[str, Any]:
        """`/studio/api/check-update`, in the Extension's reply shape."""

        try:
            self._adopt_zip_copy()
            remote, branch, upstream = self._follow_release_branch(*self._tracked())
            self._fetch(remote, branch)
            state = self._status(upstream)
        except _Refusal as refusal:
            logger.warning("UPDATE check refused: %s%s", refusal.message,
                           f" ({refusal.detail})" if refusal.detail else "")
            return refusal.reply()
        current = state["head"][:8]
        if state["behind"] == 0:
            logger.info("UPDATE check: up to date at %s (%s)", current, branch)
            return {"update_available": False, "current_commit": current}
        if state["ahead"]:
            logger.warning("UPDATE check: %s has %d commit(s) of its own; not updating",
                           current, state["ahead"])
            return {"update_available": False, "current_commit": current,
                    "error": "This copy has its own commits, so it can't update itself. "
                             "Update it with Git directly."}
        _, log, _ = self._git("log", "--format=%h %s", "-20", f"HEAD..{upstream}")
        logger.info("UPDATE check: %d new commit(s), %s -> %s (%s)", state["behind"],
                    current, state["remote"][:8], branch)
        return {"update_available": True, "current_commit": current,
                "remote_commit": state["remote"][:8], "commits_behind": state["behind"],
                "changelog": [line for line in log.splitlines() if line.strip()]}

    def status(self) -> dict[str, Any]:
        return dict(self._progress)

    def _phase(self, phase: str, pct: int, message: str = "") -> None:
        self._progress = {"phase": phase, "pct": pct, "message": message}

    def apply(self, edited: str | None = None) -> dict[str, Any]:
        """`/studio/api/update`: fetch, then fast-forward. Synchronous, as the
        page expects; it polls `status()` meanwhile.

        `edited` is the owner's answer when the update changes files they
        edited: "replace" (back theirs up, take the release's) or "keep". With
        no answer, such an update stops before touching anything and names
        the files, and the page asks.
        """

        if not self._lock.acquire(blocking=False):
            return {"ok": False, "error": "An update is already running."}
        try:
            self._phase("checking", 5, "Checking update")
            self._adopt_zip_copy()
            remote, branch, upstream = self._follow_release_branch(*self._tracked())
            self._phase("downloading", 10, "Downloading")
            self._fetch(remote, branch)
            state = self._status(upstream)
            if state["behind"] == 0:
                self._phase("idle", 0)
                return {"ok": False, "error": "Already up to date."}
            if state["ahead"]:
                raise _Refusal("This copy has its own commits, so it can't update itself. "
                               "Update it with Git directly.")
            clashes = self._clashes(upstream)
            if clashes and edited not in (REPLACE, KEEP):
                self._phase("idle", 0)
                logger.info("UPDATE waiting for the owner: the update changes edited file(s) %s",
                            ", ".join(clashes))
                return {"ok": False, "needs_choice": True, "files": clashes,
                        "error": "This update changes files you edited: " + ", ".join(clashes)}
            return self._fast_forward(upstream, state, clashes, edited)
        except _Refusal as refusal:
            self._phase("error", 0, refusal.message)
            logger.warning("UPDATE refused: %s%s", refusal.message,
                           f" ({refusal.detail})" if refusal.detail else "")
            return {"ok": False, "error": refusal.message + (f" ({refusal.detail})" if refusal.detail else "")}
        finally:
            self._lock.release()

    def _fast_forward(self, upstream: str, state: dict[str, Any], clashes: list[str],
                      edited: str | None) -> dict[str, Any]:
        """Restore the clashing files, fast-forward, then keep or back up the
        owner's versions. Their bytes are held throughout, so an update that
        fails puts them back exactly as they were."""

        self._phase("copying", 60, "Copying files")
        held = self._hold(clashes)
        backup, backed_up = "", []
        if clashes and edited == REPLACE:
            backup, backed_up = self._back_up(clashes)
        if clashes:
            code, _, err = self._git("checkout", "HEAD", "--", *clashes)
            if code != 0:
                self._put_back(held)
                raise _Refusal("Git couldn't set your edited files aside.", detail=err)
        code, _, err = self._git("merge", "--ff-only", "--quiet", upstream, timeout=_FETCH_TIMEOUT)
        if code != 0:
            self._put_back(held)
            raise _Refusal("Git could not apply the update.", detail=err)
        kept: list[str] = []
        if clashes and edited == KEEP:
            self._put_back(held)
            kept = clashes
        self._phase("finishing", 95, "Finishing")
        _, head, _ = self._git("rev-parse", "HEAD")
        self._phase("restart", 100, "Restart required")
        logger.info("UPDATE applied: %s -> %s (%d commit(s))%s%s", state["head"][:8], head[:8],
                    state["behind"],
                    f"; backed up {', '.join(backed_up)} to {backup}" if backed_up else "",
                    f"; kept the owner's {', '.join(kept)}" if kept else "")
        reply: dict[str, Any] = {
            "ok": True, "restart_required": True, "new_commit": head[:8] or "latest",
            "message": "Updated. Close Studio and run Start-Studio.bat again to "
                       "finish; refresh the browser afterwards."}
        if backed_up:
            reply["backed_up"] = backed_up
            reply["backup_folder"] = backup
        if clashes and edited == REPLACE:
            # Files the owner deleted: restored, with nothing to back up.
            reply["replaced"] = clashes
        if kept:
            reply["kept"] = kept
        return reply


class _Refusal(Exception):
    def __init__(self, message: str, *, offline: bool = False, detail: str = "") -> None:
        super().__init__(message)
        self.message = message
        self.offline = offline
        # Git's own first line, which names no path the owner did not type.
        self.detail = (detail or "").splitlines()[0][:200] if detail else ""

    def reply(self) -> dict[str, Any]:
        out: dict[str, Any] = {"update_available": False, "error": self.message}
        if self.offline:
            out["offline"] = True
        return out
