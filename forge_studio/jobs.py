"""One public job identity from submission to terminal state.

The final live run exposed a structural gap, not a bug: a lifecycle-queued
job had NO id any transport verb could name, because the backend id is minted
only after the lease is acquired. Cancelling a queued job therefore required
in-process access -- fine for a runner, unusable for a frontend.

`JobCoordinator` closes that gap by making the lifecycle token THE public job
id, minted before anything else happens:

```text
submit(request)
  public_id = lifecycle.mint_job_token()      exists BEFORE any lease/backend
  record QUEUED
  queue worker picks the next id and records RUNNING:
    application.submit_generation(request, job_token=public_id)
      -> lifecycle queues/acquires under public_id
      -> backend mints its internal id AFTER the lease
    record backend id and COMPLETED / FAILED / CANCELLED
cancel(public_id)
  queued   -> discard the pending request: terminal CANCELLED,
              never reaches adapter/session/port, no processing object,
              no publication, no per-job release
  running  -> application.cancel_generation(mapped backend id) -- the
              pre-existing active-cancel path, unchanged
  terminal -> reported as already terminal, idempotently
  unknown  -> stable scalar refusal
```

One id, stable through QUEUED -> RUNNING -> COMPLETED/FAILED/CANCELLED. The
backend's internal id still exists but never needs to reach a client.

Threading: one worker drains the ordered queue. Submitting, reordering,
removing a request and going idle use the same gate. Only the admitted
request reaches model reconciliation and the lifecycle lease.

Import-safe, stdlib-only, and mutation is serialized behind one lock.
"""

from __future__ import annotations

import contextlib
import contextvars
import logging
import threading
from collections import deque
from typing import Any, Callable, Iterator

from .application import RESULT_HANDLES
from .contracts import StructuredError, StudioError
from .job_log import JobLog

JOB_NOT_FOUND = "JOB_NOT_FOUND"
JOB_ALREADY_TERMINAL = "JOB_ALREADY_TERMINAL"
JOB_CANCEL_TOO_LATE = "JOB_CANCEL_TOO_LATE"
JOB_NOT_QUEUED = "JOB_NOT_QUEUED"
QUEUE_ORDER_INVALID = "QUEUE_ORDER_INVALID"

#: Public job states. QUEUED covers minted-through-waiting; RUNNING begins
#: when the lease is granted and the backend accepts the submission.
QUEUED = "queued"
RUNNING = "running"
COMPLETED = "completed"
FAILED = "failed"
CANCELLED = "cancelled"

TERMINAL_STATES = frozenset({COMPLETED, FAILED, CANCELLED})

#: The jobs feed keeps more history than the small Recent view. Only finished
#: jobs count against the limit, even when the queue is reordered.
RECENT_TERMINAL_LIMIT = 12
JOB_HISTORY_LIMIT = RESULT_HANDLES

#: The owner-facing vocabulary, mapped from the backend's richer stage labels.
#:
#: The backend keeps nine lifecycle states and gains more with every phase;
#: the owner gets words about their picture. This is a projection, not a
#: rename -- `state` is unchanged on the wire, and `stage` is added beside it,
#: so nothing that reads the existing contract moves.
STAGE_QUEUED = "Queued"
STAGE_STARTING = "Starting"
STAGE_GENERATING = "Generating"
STAGE_HIRES = "Hires"
#: One owner-facing word for all three slots. The backend keeps them apart --
#: `message` still says "Auto Detail 2" -- but the owner is being told what is
#: happening to their picture, and "which of three detector passes" is not
#: that. The acceptance harnesses read the LABEL for slot order.
STAGE_AUTO_DETAIL = "Auto Detail"
STAGE_PUBLISHING = "Publishing"
STAGE_COMPLETED = "Completed"
STAGE_FAILED = "Failed"
STAGE_CANCELLED = "Cancelled"

#: Backend stage label -> owner-facing stage. An unmapped label still falls
#: back to Generating rather than leaking an internal word, which is what kept
#: the Auto Detail slots degrading safely before they were mapped here.
_BACKEND_STAGES: dict[str, str] = {
    "queued": STAGE_QUEUED,
    "loading model": STAGE_STARTING,
    "encoding prompt": STAGE_STARTING,
    "sampling": STAGE_GENERATING,
    "preparing hires pass": STAGE_HIRES,
    "hires sampling": STAGE_HIRES,
    "auto detail 1": STAGE_AUTO_DETAIL,
    "auto detail 2": STAGE_AUTO_DETAIL,
    "auto detail 3": STAGE_AUTO_DETAIL,
    "decoding": STAGE_PUBLISHING,
    "publishing result": STAGE_PUBLISHING,
    "completed": STAGE_COMPLETED,
    "cancelled": STAGE_CANCELLED,
    "failed": STAGE_FAILED,
}

_TERMINAL_STAGES: dict[str, str] = {
    COMPLETED: STAGE_COMPLETED,
    FAILED: STAGE_FAILED,
    CANCELLED: STAGE_CANCELLED,
}


def _is_live_frame(request: Any) -> bool:
    """LV1. A Live Painting frame (`forge_headless.generation_request.is_live_frame`,
    imported here rather than at module scope: `forge_studio` stays light)."""
    from forge_headless.generation_request import is_live_frame

    return is_live_frame(request)


def owner_stage(state: str, backend_stage: str | None) -> str:
    """One human stage word for one job.

    Terminal state wins over any label: a cancelled job that last reported
    "Sampling" is Cancelled, not Generating. That ordering is the whole
    reason this is a function rather than a dict lookup at the call site.
    """

    terminal = _TERMINAL_STAGES.get(state)
    if terminal is not None:
        return terminal
    if state == QUEUED:
        return STAGE_QUEUED
    label = (backend_stage or "").strip().casefold()
    return _BACKEND_STAGES.get(label, STAGE_GENERATING)


def _error(code: str, message: str, field: str | None = None) -> StudioError:
    return StudioError(StructuredError(code=code, message=message, field=field))


def _failure_record(exc: BaseException) -> dict[str, str]:
    """Record why a job failed, keeping an owned error when there is one.

    `StudioError` is handled by its own branch. A backend adapter raises its
    OWN exception type instead -- `HeadlessBackendError` is not a
    `StudioError` -- while still carrying an owned `StructuredError` built
    deliberately for the client. Recording `type(exc).__name__` discarded
    exactly that: a live generation refused for `GENERATION_SEED_NOT_FIXED`,
    with a plain-English message and `field="seed"`, reached the owner as the
    single word "HeadlessBackendError" and took a whole diagnostic session to
    attribute.

    Only the owned, already-plain `code`/`message` are copied -- the same two
    fields the `StudioError` branch reports and the same pair
    `presentation.py` reads back off an exception -- so no runtime, path, or
    traceback detail can reach the wire. Anything else keeps the opaque
    fallback.
    """

    owned = getattr(exc, "error", None)
    code = getattr(owned, "code", None)
    message = getattr(owned, "message", None)
    if isinstance(code, str) and code and isinstance(message, str) and message:
        return {"code": code, "message": message}
    return {"code": "GENERATION_FAILED", "message": type(exc).__name__}


def _reported_reason(progress: Any) -> dict[str, Any] | None:
    """The failure detail a backend REPORTED on its progress, or None.

    The sibling of `_failure_record`, for the path where nothing was raised.
    A backend that catches its own failure and marks its progress FAILED
    returns normally, so the handlers in `_run` never see an exception and the
    reason reaches the record only if something reads it off the observation.

    Deliberately the SAME discipline as `_failure_record`: only an owned,
    already-plain `code`/`message` pair travels, so no runtime, path or
    traceback detail can reach the wire. Anything else yields None, and the
    record keeps the honest `null` rather than an invented reason.
    """

    owned = getattr(progress, "error", None)
    code = getattr(owned, "code", None)
    message = getattr(owned, "message", None)
    if isinstance(code, str) and code and isinstance(message, str) and message:
        return {"code": code, "message": message}
    return None


def _expansion_facts(request: Any) -> dict[str, Any] | None:
    """The wildcard resolution, flattened for a JSON view.

    None when nothing expanded, which is the common case and keeps the job
    view unchanged for every host without a wildcard service.

    Prompts appear here deliberately. `FirstImageRequest.to_dict` omits them
    and should -- that is a diagnostic view of a REQUEST, and its length field
    exists so a bug report carries no prose. This is the owner's own result
    record, and section 68 requires both halves of the prompt in it.
    """

    record = getattr(request, "prompt_expansion", None)
    if record is None or not getattr(record, "expanded", False):
        return None
    return {
        "original_prompt": record.original_prompt,
        "resolved_prompt": record.resolved_prompt,
        "original_negative_prompt": record.original_negative_prompt,
        "resolved_negative_prompt": record.resolved_negative_prompt,
        "choices": list(record.choices),
        "missing": list(record.missing),
        "warnings": list(record.warnings),
        "truncated": bool(record.truncated),
        "seed": int(record.seed),
        "version": int(record.version),
    }


class JobCoordinator:
    """Public job records over the application's blocking submit."""

    def __init__(self, application: Any) -> None:
        lifecycle = getattr(application, "model_lifecycle", None)
        if lifecycle is None or not getattr(lifecycle, "gates_generation", False):
            raise _error(
                "COORDINATOR_REQUIRES_LIFECYCLE",
                "Job coordination needs a lifecycle-gated application.",
            )
        self._application = application
        self._lifecycle = lifecycle
        self._lock = threading.RLock()
        self._jobs: dict[str, dict[str, Any]] = {}
        self._order: list[str] = []
        self._retired: deque[str] = deque()
        self._closed = False
        #: Public ids awaiting admission, in EXECUTION order. This list is the
        #: queue: the order shown to the owner and the order jobs actually run
        #: in are the same list, which rule 8 requires and the previous
        #: arrangement could not promise.
        self._pending: list[str] = []
        # Raw requests can hold large inline images. Keep them off the public
        # records and release them at pickup or immediately on cancellation.
        self._requests: dict[str, Any] = {}
        self._worker: threading.Thread | None = None
        #: The one job allowed past the gate. Exactly one GPU pipeline runs at
        #: a time, and that is now a stated invariant rather than a property
        #: emerging from whichever thread won a condition variable.
        self._admitted: str | None = None
        self._gate = threading.Condition(self._lock)
        #: Per-job console output. Nothing was logged per job -- not one line
        #: -- across an entire owner session driving four generations. This is
        #: the layer that knows a job's public id, its queue position and its
        #: terminal outcome, so it is the layer that reports them.
        self._log = JobLog(names=getattr(application, "model_display_name", None))
        #: LV1. Live Painting frames: kept out of the console's per-job lines
        #: and out of the owner's queue history, and forgotten once delivered
        #: (`forget`). A Live session logs one line per frame itself.
        self._live: set[str] = set()
        # The host owns preferences and knows whether Live is between frames.
        self.unload_after_queue: Callable[[], bool] | None = None

    # -- submission ----------------------------------------------------------

    def submit(self, request: Any) -> dict[str, Any]:
        """Enqueue a snapshot. The first submission starts the queue worker."""

        with self._lock:
            if self._closed:
                raise _error(
                    "COORDINATOR_CLOSED", "Studio is shutting down.", "job_id"
                )
            # A submission that cannot possibly run is still refused HERE,
            # synchronously, before a record or worker exists: a refusal the
            # client has to poll a job to discover is worse than one it gets
            # from the call it made. A race with a concurrent unload still
            # fails safely in the worker.
            #
            # But "nothing is loaded" is no longer such a case. A job that
            # NAMES its selection makes itself runnable -- the application
            # reconciles the selection before leasing -- so refusing on
            # `accepting_jobs` here would reinstate the Load step at the one
            # gate the owner cannot see. This was the last refusal standing
            # between the owner and a Load-free Generate, and it survived
            # every unit test because they all submitted with a model already
            # resident.
            snapshot = self._lifecycle.state()
            names_a_selection = bool(getattr(request, "model_selection", None))
            if not snapshot.get("accepting_jobs") and not names_a_selection:
                raise _error(
                    "MODEL_NOT_READY",
                    "No model is chosen or loaded. Choose one in the Model box.",
                    "job_id",
                )
            public_id = self._lifecycle.mint_job_token()
            record: dict[str, Any] = {
                "job_id": public_id,
                "state": QUEUED,
                "backend_job_id": None,
                "error": None,
                "cancel_requested": False,
                # Section 28: the wildcard facts must survive the job, not just
                # the request. They rode on the request and no consumer could
                # read them -- the headless side never receives them (Studio
                # resolves before translating, deliberately), and the result
                # metadata is built there. So the job record is where the two
                # halves can actually meet a reader.
                #
                # Recorded at SUBMIT, not at terminal: a cancelled or failed
                # job still answers what it was asked to draw.
                "prompt_expansion": _expansion_facts(request),
            }
            # Starting under the gate makes the handoff to an idle queue
            # atomic. If start fails, no unreachable job has been published.
            if self._worker is None:
                worker = threading.Thread(target=self._drain, daemon=True, name="studio-job-worker")
                worker.start()
                self._worker = worker
            self._requests[public_id] = request
            self._jobs[public_id] = record
            self._order.append(public_id)
            self._pending.append(public_id)
            position = len(self._pending)
            depth = len(self._pending)
            live = _is_live_frame(request)
            if live:
                self._live.add(public_id)
        if not live:
            self._log.accepted(
                public_id,
                queue_position=position,
                selection=dict(getattr(request, "model_selection", None) or {}),
            )
            self._log.queue("enqueued", job_id=public_id, depth=depth)

        return {
            "job_id": public_id,
            "state": QUEUED,
            "queue_position": position,
        }

    # -- admission -------------------------------------------------------------

    def _drain(self) -> None:
        while True:
            with self._gate:
                # Only a side task can hold admission while we wait here.
                self._gate.wait_for(lambda: not self._pending or self._admitted is None)
                if not self._pending:
                    self._worker = None
                    self._gate.notify_all()
                    return
                public_id = self._pending.pop(0)
                request = self._requests.pop(public_id)
                self._admitted = public_id
                self._jobs[public_id]["state"] = RUNNING
                depth = len(self._pending)
                live = public_id in self._live
            try:
                if not live:
                    self._log.queue("starting", job_id=public_id, depth=depth)
                # Preserve the fresh per-job context of separate threads.
                contextvars.Context().run(self._run_admitted, public_id, request)
            except BaseException as exc:  # even a reporting error must not strand later jobs
                with self._gate:
                    record = self._jobs.get(public_id)
                    if record is not None and record["state"] not in TERMINAL_STATES:
                        record.update(state=FAILED, error=_failure_record(exc))
                logging.getLogger(__name__).warning("Queue worker error (%s)", type(exc).__name__)
            finally:
                del request
                with self._gate:
                    self._finish_admission(public_id)
                    self._retire_locked(public_id)

    @contextlib.contextmanager
    def gpu_side_task(self, label: str) -> Iterator[None]:
        """Hold the one-job gate for GPU work outside the queue. CN1.

        A ControlNet preview loads its preprocessor's model onto the card. It
        takes the same slot a job takes at admission, so no job can start
        underneath it; a job submitted meanwhile waits at the gate
        as it would behind another job. Refused rather than waited on when a
        job is running or queued: the owner's queued work comes first. The
        token is never a job id, and every reader of `_admitted` checks
        against `_jobs`.
        """

        token = f"side-task:{label}"
        with self._gate:
            if self._closed:
                raise _error("COORDINATOR_CLOSED", "Studio is shutting down.", "job_id")
            if self._admitted is not None or self._pending:
                raise _error("GPU_BUSY",
                             "Studio is generating. Try again when it finishes.")
            self._admitted = token
        try:
            yield
        finally:
            self._finish_admission(token)

    def _finish_admission(self, public_id: str) -> None:
        with self._gate:
            if self._admitted == public_id:
                # Decide and unload under the same gate as submit. The next
                # job cannot slip between the empty check and session close.
                try:
                    if (not self._pending and not self._closed
                            and public_id in self._jobs and public_id not in self._live
                            and self.unload_after_queue and self.unload_after_queue()):
                        snapshot = self._lifecycle.state()
                        if (snapshot.get("model_loaded") and not snapshot.get("active_job")
                                and not snapshot.get("queued_jobs")):
                            self._lifecycle.unload()
                except BaseException as exc:  # noqa: BLE001 - worker boundary
                    # The result is final. Even a hook that exits its thread
                    # must let the single worker drain or unregister itself.
                    logging.getLogger(__name__).warning(
                        "Could not unload after queue completion (%s)", type(exc).__name__)
                finally:
                    self._admitted = None
            self._gate.notify_all()

    def _retire_locked(self, public_id: str) -> None:
        # Live has its own reader that forgets a frame after delivery.
        if public_id in self._jobs and public_id not in self._live:
            self._retired.append(public_id)
            if len(self._retired) > JOB_HISTORY_LIMIT:
                self.forget(self._retired.popleft())

    def _discard_waiting_locked(self, public_id: str) -> None:
        self._requests.pop(public_id)
        self._jobs[public_id].update(state=CANCELLED, cancel_requested=True)
        self._retire_locked(public_id)

    def _run_admitted(self, public_id: str, request: Any) -> None:
        try:
            identity = self._application.submit_generation(
                request, job_token=public_id
            )
        except StudioError as exc:
            with self._lock:
                record = self._jobs[public_id]
                if record["state"] not in TERMINAL_STATES:
                    if exc.error.code == "MODEL_JOB_CANCELLED":
                        record["state"] = CANCELLED
                    else:
                        record["state"] = FAILED
                        record["error"] = {
                            "code": exc.error.code,
                            "message": exc.error.message,
                        }
            self._report_terminal(public_id)
            return
        except BaseException as exc:  # noqa: BLE001 - scalar only
            with self._lock:
                record = self._jobs[public_id]
                if record["state"] not in TERMINAL_STATES:
                    record["state"] = FAILED
                    record["error"] = _failure_record(exc)
            self._report_terminal(public_id)
            return

        backend_id = getattr(identity, "job_id", None)
        with self._lock:
            record = self._jobs[public_id]
            record["backend_job_id"] = backend_id
            if record["state"] not in TERMINAL_STATES:
                # The blocking submit has already run the job to its backend
                # terminal by the time it returns; the backend poll below is
                # what reports which terminal it was.
                state, reason = self._terminal_from_backend(backend_id)
                record["state"] = state
                # A failure the backend REPORTED rather than RAISED still has a
                # reason, and it used to stop here. `submit_generation` returns
                # normally in that case, so neither handler above fires, and
                # this branch recorded the state while leaving `error` at the
                # None it was initialised with. That made `error: null` on a
                # FAILED job ambiguous between "the backend process died" and
                # "the backend failed and we discarded why" -- and the runbook
                # taught only the first reading, so a healthy process with an
                # intact log read as a crash.
                #
                # `project_progress` has always built a proper StructuredError
                # for this case. Nothing ever read it.
                #
                # Repro: generate with sampler "NotASampler". `create_sampler`
                # asserts, the backend marks its own progress failed, and the
                # job reported `failed` with no reason at all.
                if state == FAILED and reason is not None:
                    record["error"] = reason
        self._report_terminal(public_id)

    def _report_terminal(self, public_id: str) -> None:
        """One closing line per job, whichever terminal it reached.

        Placed here rather than at each of the three branches above so a
        fourth outcome cannot be added without one -- the failure reason in
        particular now EXISTS, after the `error: null` repair, and the console
        still did not print it.
        """

        with self._lock:
            record = dict(self._jobs.get(public_id) or {})
        state = record.get("state")
        if state == FAILED:
            error = record.get("error") or {}
            self._log.failure(
                public_id,
                code=str(error.get("code", "")),
                message=str(error.get("message", "")),
            )
        elif state == CANCELLED:
            self._log.queue("cancelled", job_id=public_id, depth=len(self._pending))
        elif state == COMPLETED and public_id not in self._live:
            self._log.result(public_id)

    def _terminal_from_backend(
        self, backend_id: str | None
    ) -> tuple[str, dict[str, Any] | None]:
        """Which terminal the backend reached, and why when it failed."""

        if not backend_id:
            return FAILED, None
        try:
            progress = self._application.poll_or_stream_progress(backend_id)
        except BaseException:  # noqa: BLE001 - observation never raises
            return FAILED, None
        state = str(getattr(progress, "state", "")).lower()
        if "cancel" in state:
            return CANCELLED, None
        if "fail" in state or "error" in state:
            return FAILED, _reported_reason(progress)
        return COMPLETED, None

    # -- observation ---------------------------------------------------------

    def _presented(self, record: dict[str, Any]) -> dict[str, Any]:
        """A record as a client sees it.

        The queue worker sets RUNNING at admission. A host that promotes
        a job independently can also publish it through the lifecycle.
        """

        presented = dict(record)
        if presented["state"] == QUEUED:
            try:
                if self._lifecycle.state().get("active_job") == presented["job_id"]:
                    presented["state"] = RUNNING
            except BaseException:  # noqa: BLE001 - observation never raises
                pass
        # Where it sits in the order it will actually run in -- the same list,
        # not a parallel one. 1-based, because it is shown to a person.
        job_id = presented["job_id"]
        presented["queue_position"] = (
            self._pending.index(job_id) + 1 if job_id in self._pending else None
        )
        return presented

    def _backend_id_locked(self, record: dict[str, Any]) -> str | None:
        """Resolve the backend id before the next job can take admission."""
        backend_id = record.get("backend_job_id")
        if not backend_id and record["job_id"] == self._admitted:
            return self._in_flight_backend_id()
        return backend_id

    def describe(self, public_id: str) -> dict[str, Any]:
        """The public record, merged with live backend progress when mapped."""

        with self._lock:
            record = self._jobs.get(public_id)
            if record is None:
                raise _error(JOB_NOT_FOUND, "That job is not known.", "job_id")
            merged = self._presented(record)
            # Live Preview and progress must refer to the same job.
            backend_id = self._backend_id_locked(record)
            merged["backend_job_id"] = backend_id
        if backend_id and merged["state"] in (RUNNING, COMPLETED, FAILED):
            try:
                progress = self._application.poll_or_stream_progress(backend_id)
                merged["step"] = getattr(progress, "step", None)
                merged["total_steps"] = getattr(progress, "total_steps", None)
                merged["progress"] = getattr(progress, "progress", None)
                # The STAGE LABEL, which this merge did not carry.
                #
                # The rest of defect 6, found by the live P0.7 re-run. Steps
                # became observable and the label did not, so `/api/jobs/<id>`
                # reported a moving counter with no idea which pass it was
                # counting -- and at TERMINAL it looked fine, because
                # `job_status` takes a different path for a completed job
                # (`poll()`, which returns the whole event). Mid-flight None,
                # terminal correct: the shape that reads as working.
                #
                # `project_progress` carries this deliberately -- it is the
                # only place the nine-state lifecycle survives the five-state
                # projection. Two things depend on it and neither could work:
                # the acceptance harness cancels from the job's own reported
                # phase, so both cancellation legs fired at None and never
                # cancelled at all; and `owner_stage` had nothing to project,
                # so the Jobs panel said "Generating" through a Hires pass.
                merged["message"] = getattr(progress, "message", "") or ""
                # BM1. A Batch-mode job says which picture it is on; every
                # other job's view is unchanged.
                pictures = getattr(progress, "pictures", None)
                if pictures:
                    merged["picture"] = getattr(progress, "picture", None)
                    merged["pictures"] = pictures
            except BaseException:  # noqa: BLE001 - observation never raises
                pass
        return merged

    def list_jobs(self) -> list[dict[str, Any]]:
        with self._lock:
            return [self._presented(self._jobs[job_id]) for job_id in self._order]

    def running_job_id(self) -> str | None:
        """The public id of the job executing right now, or None.

        The progress WebSocket asks this ten times a second per connection.
        Skip terminal records without copying them or computing queue positions.

        The fallback loop mirrors `queue_view` and `cancel_all`: a job
        promoted through a path this class did not admit still counts as
        running, because the alternative is a socket that goes silent for a
        job the owner can see.
        """

        with self._lock:
            if self._admitted is not None and self._admitted in self._jobs:
                return self._admitted
            for job_id in self._order:
                record = self._jobs[job_id]
                if record["state"] in TERMINAL_STATES:
                    continue
                if self._presented(record)["state"] == RUNNING:
                    return job_id
        return None

    # -- the owner-facing queue -------------------------------------------------

    def queue_view(self) -> dict[str, Any]:
        """Running, queued and recently finished, in the owner's vocabulary.

        The panel this replaces showed BUSY, an Unload button and
        `1 active - 0 queued`: lifecycle internals exposed to someone who
        should never have to reason about leases, cache ownership or session
        state. Those remain, as diagnostics, on `/api/model/state`. This is
        the answer to "what is running, what is waiting, and what can I do
        about it".
        """

        with self._lock:
            pending = list(self._pending)
            running_id = self.running_job_id()
            # A description may poll the backend. Select the visible ids
            # first and leave the full result feed available to list_jobs.
            recent_ids = []
            for job_id in reversed(self._order):
                if job_id not in self._live and self._jobs[job_id]["state"] in TERMINAL_STATES:
                    recent_ids.append(job_id)
                    if len(recent_ids) == RECENT_TERMINAL_LIMIT:
                        break

        running = self._describe_for_queue(running_id) if running_id is not None else None

        queued = []
        for position, job_id in enumerate(pending, start=1):
            entry = self._describe_for_queue(job_id)
            entry["queue_position"] = position
            queued.append(entry)

        recent = [self._describe_for_queue(job_id) for job_id in recent_ids]

        return {
            "running": running,
            "queued": queued,
            "recent": recent,
            "queue_depth": len(queued),
        }

    def _describe_for_queue(self, public_id: str) -> dict[str, Any]:
        try:
            entry = self.describe(public_id)
        except StudioError:
            return {"job_id": public_id, "state": CANCELLED,
                    "stage": STAGE_CANCELLED}
        entry["stage"] = owner_stage(entry.get("state", ""), entry.get("message"))
        return entry

    def reorder(self, order: list[str]) -> dict[str, Any]:
        """Set the execution order of the QUEUED jobs.

        `order` must be a permutation of exactly the currently pending ids.
        Refused otherwise rather than reconciled: a client working from a
        stale view would otherwise silently drop or duplicate a job, and the
        owner would see a queue that ran in an order they never chose. They
        should re-read and try again.
        """

        wanted = [str(job_id) for job_id in order]
        with self._gate:
            if sorted(wanted) != sorted(self._pending):
                raise _error(
                    QUEUE_ORDER_INVALID,
                    "The queue changed since that order was read; "
                    "re-read the queue and reorder again.",
                    "order",
                )
            self._pending = wanted
            self._gate.notify_all()
        self._log.queue("reordered", depth=len(wanted))
        return self.queue_view()

    def forget(self, public_id: str) -> bool:
        """LV1. Drop a FINISHED job's record. Live Painting makes a job every
        couple of seconds and reads each once; kept, the records would only
        grow. A job that has not finished is never forgotten."""

        with self._lock:
            record = self._jobs.get(public_id)
            if record is None or record.get("state") not in TERMINAL_STATES:
                return False
            del self._jobs[public_id]
            if public_id in self._order:
                self._order.remove(public_id)
            self._live.discard(public_id)
            return True

    def remove(self, public_id: str) -> dict[str, Any]:
        """Drop a job that has not started. Never loads or allocates anything.

        Distinct from `cancel` on purpose: cancel is one verb for any state
        and will reach the backend for a running job. This one refuses if the
        job is not still waiting, so a client cannot ask to "remove" the
        picture that is currently being made and get it stopped instead.
        """

        with self._gate:
            record = self._jobs.get(public_id)
            if record is None:
                raise _error(JOB_NOT_FOUND, "That job is not known.", "job_id")
            if public_id not in self._pending:
                raise _error(
                    JOB_NOT_QUEUED,
                    "That job has already started or finished.",
                    "job_id",
                )
            self._pending.remove(public_id)
            self._discard_waiting_locked(public_id)
            self._gate.notify_all()
            depth = len(self._pending)
        self._log.queue("removed_before_start", job_id=public_id, depth=depth)
        return {"job_id": public_id, "state": CANCELLED, "removed_before_start": True}

    def _clear_waiting_locked(self) -> list[str]:
        removed = list(self._pending)
        for job_id in removed:
            self._discard_waiting_locked(job_id)
        self._pending.clear()
        self._gate.notify_all()
        return removed

    def clear_queued(self) -> dict[str, Any]:
        """Remove every waiting job. The running one is left alone.

        Stated in the name and honoured in the code: an owner clearing a
        queue of five is not asking to lose the image currently being made.
        """

        with self._gate:
            removed = self._clear_waiting_locked()
        if removed:
            self._log.queue("cleared", depth=0)
        return {"removed": removed, "count": len(removed), "cancelled_running": False}

    def cancel_all(self) -> dict[str, Any]:
        """Clear the queue AND stop the running job.

        A separate verb from `clear_queued` because the difference matters
        and a flag on one call would be read wrong exactly once, at the cost
        of an image that was nearly finished.
        """

        # Capture the entire target set under one lock. Work submitted
        # after this point belongs to the next queue.
        with self._gate:
            removed = self._clear_waiting_locked()
            running = self.running_job_id()
        if removed:
            self._log.queue("cleared", depth=0)
        cancelled_running = False
        if running is not None:
            try:
                cancelled_running = self.cancel(running)["cancelled"]
            except StudioError:
                # Already terminal, or in the promotion window. The queue is
                # still cleared, which is most of what was asked for, and the
                # answer says truthfully that the running job was not stopped.
                cancelled_running = False
        return {
            "removed": removed,
            "count": len(removed),
            "cancelled_running": cancelled_running,
            "running_job_id": running,
        }

    def _in_flight_backend_id(self) -> str | None:
        """The running job's backend id, before the blocking submit returns.

        `record["backend_job_id"]` is only written AFTER `submit_generation`
        returns, and that call blocks until the job is finished. So for the
        entire duration of every job the id was None, `describe()` skipped its
        progress merge, and `/api/jobs/<id>` reported no step, no total and no
        stage label -- then all of it at once at terminal. Not a Hires problem:
        NO job had observable progress through this route.

        The page never noticed because it takes progress over the WebSocket.
        Anything else -- the polling flow the runbook documents, and any
        non-browser client -- saw a job that appeared to do nothing and then
        be done.

        Read defensively: a host whose backend does not publish this simply
        keeps the previous behaviour rather than failing.
        """

        # The explicit chain, verified rather than probed: the application
        # holds the backend adapter, and the adapter holds the generation
        # session that mints the id. A speculative attribute walk would keep
        # "working" by silently finding nothing the day either name changes.
        backend = getattr(self._application, "_backend", None)
        session = getattr(backend, "_generation", None)
        job_id = getattr(session, "in_flight_job_id", None)
        return job_id if isinstance(job_id, str) and job_id else None

    def backend_id_for(self, public_id: str) -> str | None:
        with self._lock:
            record = self._jobs.get(public_id)
            return record.get("backend_job_id") if record else None

    def mark_running(self, public_id: str, backend_id: str) -> None:
        """Called by the transport layer when backend identity is known early.

        The blocking submit returns only at terminal, so RUNNING is normally
        inferred; a backend that reports identity mid-flight can upgrade the
        record here. Never downgrades a terminal state.
        """

        with self._lock:
            record = self._jobs.get(public_id)
            if record and record["state"] == QUEUED:
                record["state"] = RUNNING
                record["backend_job_id"] = backend_id

    # -- cancellation ---------------------------------------------------------

    def skip(self, public_id: str) -> bool:
        """SK1. Skip the running job's current pass. Touches no record: the job
        goes on. False when there is no running pass to skip."""

        with self._lock:
            record = self._jobs.get(public_id)
            if record is None or record["state"] != RUNNING:
                return False
            backend_id = self._backend_id_locked(record)
        skip = getattr(self._application, "skip_generation", None)
        return bool(backend_id and callable(skip) and skip(backend_id))

    def cancel(self, public_id: str) -> dict[str, Any]:
        """One cancel verb for queued AND backend jobs. Idempotent."""

        with self._lock:
            record = self._jobs.get(public_id)
            if record is None:
                raise _error(JOB_NOT_FOUND, "That job is not known.", "job_id")
            state = record["state"]
            if state in TERMINAL_STATES:
                return {
                    "job_id": public_id,
                    "state": state,
                    "already_terminal": True,
                    # NOTHING was cancelled -- the job had already finished,
                    # failed or been cancelled before this call arrived. Every
                    # branch of this method reports `cancelled` because the
                    # adapter above defaulted a MISSING key to True, so an
                    # idempotent no-op was reported to the owner as "Cancelled."
                    "cancelled": False,
                }
            record["cancel_requested"] = True
            # Waiting at the admission gate: this is the whole cancellation.
            # The job has not reconciled a model, taken a lease, or reached
            # the adapter, session or port.
            if public_id in self._pending:
                self._pending.remove(public_id)
                self._discard_waiting_locked(public_id)
                self._gate.notify_all()
                return {
                    "job_id": public_id,
                    "state": CANCELLED,
                    "cancelled_while_queued": True,
                    "cancelled": True,
                }

        # Queued in the LIFECYCLE rather than here -- a job submitted through
        # a path that did not pass this coordinator's gate. Still the whole
        # cancellation, for the same reason.
        if self._lifecycle.cancel_queued_job(public_id):
            with self._lock:
                record["state"] = CANCELLED
            return {"job_id": public_id, "state": CANCELLED,
                    "cancelled_while_queued": True,
                    "cancelled": True}

        # The lifecycle check can outlive the job. Its successor must
        # never inherit a cancellation intended for this public id.
        with self._lock:
            if record["state"] in TERMINAL_STATES:
                return {"job_id": public_id, "state": record["state"],
                        "already_terminal": True, "cancelled": False}
            backend_id = self._backend_id_locked(record)
        # MH1. A model-handoff job is two backend jobs under one lease. The
        # flag stops it going on to its next half; between the halves, while
        # the model switches, it is the whole cancellation.
        handoff = getattr(self._application, "cancel_handoff", None)
        handed_off = bool(handoff(public_id)) if callable(handoff) else False
        if not backend_id and handed_off:
            with self._lock:
                if record["state"] not in TERMINAL_STATES:
                    record["state"] = CANCELLED
            return {"job_id": public_id, "state": CANCELLED,
                    "cancelled_while_queued": False,
                    "cancelled": True}
        if backend_id:
            result = self._application.cancel_generation(backend_id)
            with self._lock:
                # A finished picture can be available before the worker has
                # recorded its final state. Let the worker publish it.
                if not handed_off and getattr(result, "cancelled", None) is False:
                    return {"job_id": public_id, "state": record["state"],
                            "cancelled": False, "cancelled_while_queued": False,
                            "message": getattr(result, "message", "")}
                if record["state"] not in TERMINAL_STATES:
                    record["state"] = CANCELLED
            return {"job_id": public_id, "state": CANCELLED,
                    "cancelled_while_queued": False,
                    "cancelled": True,
                    "backend_result": getattr(result, "state", None)}

        raise _error(
            JOB_CANCEL_TOO_LATE,
            "That job is being promoted and can no longer be cancelled "
            "before it starts.",
            "job_id",
        )

    # -- teardown --------------------------------------------------------------

    def close(self) -> None:
        with self._gate:
            self._closed = True
            self.clear_queued()


__all__ = (
    "CANCELLED",
    "COMPLETED",
    "FAILED",
    "JOB_ALREADY_TERMINAL",
    "JOB_CANCEL_TOO_LATE",
    "JOB_NOT_FOUND",
    "JOB_NOT_QUEUED",
    "QUEUED",
    "QUEUE_ORDER_INVALID",
    "RECENT_TERMINAL_LIMIT",
    "RUNNING",
    "STAGE_CANCELLED",
    "STAGE_COMPLETED",
    "STAGE_FAILED",
    "STAGE_GENERATING",
    "STAGE_HIRES",
    "STAGE_PUBLISHING",
    "STAGE_QUEUED",
    "STAGE_STARTING",
    "TERMINAL_STATES",
    "JobCoordinator",
    "owner_stage",
)
