# Sessions

## Persistent agent sessions

With the file persistence driver enabled, CLI agent runs save their conversation history in the configured persistence directory (default: `.virca/agent_sessions.json`). Session records include messages, timestamps, lifecycle status, and revision information. Interrupted runs can be resumed by reusing the same session ID.

Start or continue a named session:

```sh
virCA run "Inspect the project architecture" --session project-review
virCA run "Continue with the API layer" --session project-review
```

List saved sessions:

```sh
virCA session list
```

Export a session as JSON, Markdown, or standalone HTML:

```sh
virCA session export project-review --format json
virCA session export project-review --format md
virCA session export project-review --format html
```

Import a JSON session export into another project:

```sh
virCA session import ./project-review.json
```

Imports preserve the session ID, lifecycle state, timestamps, revision, and messages. An existing session with the same ID is never overwritten; choose a different ID before importing if there is a conflict.

Permanently delete a saved session only with an explicit confirmation flag:

```sh
virCA session delete project-review --confirm
```

Without `--confirm`, the CLI refuses to delete it.

The CLI generates a session ID automatically when `--session` is omitted. Use `--session` when you want to continue a specific conversation. With the memory persistence driver, session data is process-local and does not survive a process restart.

## Legacy Web sessions

Existing Web UI sessions stored under `.virCA/sessions/` remain readable by the CLI list/export commands for compatibility. New CLI/RPC agent sessions use the configured persistence store.


## Read-only multi-model candidate collection

The models department exposes `createAgentLoopDurableCandidateWorker` to collect independent candidate outputs from an explicit list of at least two active model IDs. Each candidate runs in Plan Mode and receives only tools explicitly marked read-only. Candidate runs are concurrent and share the orchestration cancellation signal. If any candidate fails, the adapter aborts sibling runs and waits for their cancellation before returning the batch failure. An optional per-candidate `maxToolCalls` limit bounds tool-handler executions (the core default is 40). The adapter marks every candidate `inconclusive` by default; its confidence value is only a ranking hint and is not verification evidence. A separate synthesizer may resolve a top-rank tie, and the orchestration still requires an independent verifier before accepting the final handoff.

Example:

```ts
const candidateWorker = createAgentLoopDurableCandidateWorker({
  provider,
  registry,
  modelIds: ['model-a', 'model-b'],
  tools,
});
await runDurableOrchestration(store, parentTaskId, undefined, {
  candidateWorker,
  synthesizer,
  verifier,
});
```

## Durable task lifecycle

The persistence package also exposes `createTaskStore({ store })` for durable agent-task state. Tasks move through explicit `queued`, `running`, `completed`, `failed`, `interrupted`, and `cancelled` states. Each transition records an event, increments a revision, and checks the expected revision when supplied. Running attempts are counted against a configurable per-task maximum; completed tasks require a result and failed tasks require an error.

Tasks can be associated with a parent task and session, and queried by status or relationship. The recoverable view includes queued and interrupted tasks. On process startup, call `recoverOnStartup()` to convert every previously running task into `interrupted`, recording that its outcome requires reconciliation; completed tasks remain untouched. `authorizeRetry(id)` is an explicit transition from interrupted to queued and records the decision. Attempt limits still apply when the task is started again. The store records lifecycle state; it does not itself replay side effects. A recovery coordinator must inspect the last durable state and decide whether retry is safe.


This generic `agent_tasks` store is distinct from the existing `@virca/taskstore` department-execution records: the persistence API tracks cross-interface agent task lifecycle and parent/session relationships, while the department task store retains assignment, capability, progress, verification, and rollback-specific fields.


## Parent-child task coordination

The durable task store supports hierarchical work records through `parentTaskId`. A child can only be created beneath an existing non-terminal parent; parent references are established at creation and cannot be reassigned through the lifecycle API. Use `children(parentId)` for direct children and `tree(taskId)` for a recursive snapshot of the hierarchy. A parent cannot transition to completed while any direct child remains queued, running, or interrupted. Failed and cancelled children are terminal, but the coordinator remains responsible for interpreting their outcomes before reporting the parent result. This store records coordination state; it does not itself schedule or replay worker side effects.


## Durable multi-agent orchestration

`@virca/models-department` can persist a validated orchestration plan using the persistence task store. One parent task represents the overall objective; each subtask is a child with its dependency IDs, role, and required capabilities in metadata. `readyDurableSubtasks` reconstructs the runnable queue from child state, so callers do not need the original in-memory plan after restart. Workers still own actual execution and must transition child records through running/completed/failed/interrupted/cancelled. Parent completion is explicit and is rejected by the task store while any child remains non-terminal. A failed or cancelled child is terminal, but the coordinator must decide whether the overall result is acceptable.

`startDurableOrchestration` explicitly moves the parent into running before worker dispatch. Interrupted parents are not silently restarted; the persistence task store requires `authorizeRetry` after interruption review.


## Durable orchestration recovery

Durable orchestration status can be reconstructed with `inspectDurableOrchestration`; inspection is read-only and reports ready, dependency-blocked, running, failed, interrupted, completed, and cancelled child tasks. Queued work is considered ready only while its parent orchestration is running.

A failed or interrupted child is never silently dispatched again. After reviewing its recorded outcome, the coordinator may call `authorizeDurableSubtaskRetry`. The helper requires the parent to remain running, verifies that the child belongs to that parent, checks the expected revision when supplied, and confirms all declared prerequisites are still completed. It only requeues the child; a separate scheduler must dispatch it. The persistence task store also rejects direct failed/interrupted-to-queued transitions unless they carry the explicit retry-authorization reason, and records that review in the lifecycle event history.


## Durable worker scheduling and handoff

The orchestration package provides two scheduler primitives. `claimReadyDurableSubtasks(store, parentId, limit)` moves dependency-ready queued children to running using their observed revision, returning the durable claims for dispatch. It does not execute worker code. If another scheduler changes a task first, the revision-checked transition fails and the caller must reload state rather than dispatch a stale claim.

When a worker finishes, `completeDurableSubtask(store, parentId, childId, handoff)` validates that the parent is running, the child belongs to it and is running, and the handoff subtask ID matches the persisted child identity. It stores output and evidence references together in the task result while transitioning the child to completed. Dependents become ready only after this durable completion. The worker runtime remains responsible for actual execution, cancellation, and translating failures into failed or interrupted task states.


## Durable orchestration coordinator

`runDurableOrchestration(store, parentId, worker, options)` now provides a provider-agnostic sequential coordinator over the durable scheduler. It starts a queued parent, claims one dependency-ready child at a time, invokes the injected worker callback, validates and persists its handoff, and completes the parent once every child succeeds. A worker/handoff failure is persisted on that child and the parent is marked failed; queued dependent work is preserved for review rather than silently discarded. A dispatch limit leaves the parent running so a later coordinator invocation can continue.

Cancellation never accepts a late worker result: an in-flight child is marked interrupted, the parent is interrupted, and undispatched queued children remain durable. Resumption requires explicit review: authorize the parent retry, start the parent, and authorize retry for each interrupted/failed child before invoking the coordinator again. The coordinator itself does not choose models, grant tool permissions, or replay uncertain side effects; the injected worker is responsible for honoring the supplied abort signal and the existing permission policy.

For multi-model candidate workflows, pass `undefined` as the single-worker argument and configure `candidateWorker`, `verifier`, and (when a top-rank tie occurs) `synthesizer` in the options. The candidate worker returns independently produced outputs with model IDs, verification states, confidence values, and optional evidence references. The coordinator runs `reconcile`: a unique top candidate is selected directly, while a tie requires the synthesis callback. Synthesized output must identify every tied source exactly once, come from a model outside the entire candidate set (including lower-ranked and rejected candidates), include bounded confidence and non-blank string evidence references. All worker handoffs and verifier evidence references are also validated as arrays of non-blank strings; arbitrary objects or blank values are rejected rather than coerced into misleading reference text. Synthesized results remain marked inconclusive until reviewed. The coordinator passes all candidate model IDs to the verifier; the model-backed verifier excludes them during model selection, and the coordinator independently rejects any verifier identity that matches a candidate. The configured independent verifier then evaluates the selected or synthesized handoff; only a `passed` result is persisted as completed. Candidate workflows require a verifier even when `requireVerification` is not separately set. Missing synthesis on a tie, malformed provenance, or failed/inconclusive verification fails the child and parent closed.


## Core agent-loop worker adapter

`createAgentLoopDurableWorker({ provider, registry, ... })` connects durable orchestration to the actual core `runAgentLoop`. It selects an active model from the models-department registry using each subtask's persisted required capabilities, or validates a supplied role assignment against the same eligibility rules. The selected model is passed to the provider runtime, and the agent loop's existing permission checks, cancellation propagation, timeout, and default 40-call tool budget remain active.

The adapter returns a validated handoff containing the agent's final text, selected model ID, step count, and tool-call count. Non-completed agent-loop outcomes are treated as worker failures/interruption rather than accepted as successful results. Provider-specific model ID mapping can be supplied with `resolveModelId` where the provider runtime uses a different identifier. Call-level evidence is persisted when an evidence store (or its backing record store) is supplied: file mutation tools are recorded as artifacts, test-like commands as test evidence, command execution as command evidence, and other tool results as checks. The worker returns the resulting evidence IDs in its handoff. These records prove that a tool returned a result; they do not independently prove that a test suite or artifact passed review. Supply a read-only or otherwise policy-approved `tools` list when a worker needs a restricted tool surface.


Evidence persistence is opt-in through `evidenceStore` or `evidenceRecordStore` on the adapter. Each tool result is hashed and stored against the durable child task ID; the corresponding evidence IDs travel with the child result. No synthetic test-pass evidence is created when the agent only returns prose, and an empty evidence list means no tool-level evidence was captured.


Candidate fan-out is bounded by `maxCandidates` (default: 4) both in the model-backed candidate adapter and at the durable coordinator boundary, including injected candidate workers. The coordinator rejects oversized batches before reconciliation, synthesis, or verification. Raise the limit deliberately when the provider budget and concurrency capacity allow it. Each candidate also has its own `maxToolCalls` limit (core default: 40; explicit `0` means unlimited), so the aggregate tool budget can scale with the number of candidates.

## Independent verification gate

The durable coordinator accepts an optional independent `verifier` callback. When configured, a handoff is not committed as completed until the verifier returns `status: "passed"`; failed or inconclusive results fail the child and parent rather than being treated as success. `requireVerification: true` makes the gate mandatory and rejects coordinator startup if no verifier is supplied. Verification identity and summary are persisted alongside the output and evidence references, and a verifier whose ID matches the producing model is rejected.

`createAgentLoopDurableVerifier({ provider, registry, ... })` supplies a model-backed verifier adapter. It selects or validates the verifier role assignment while excluding the producer model, passes the handoff and optionally loaded evidence to a separate agent-loop run, and exposes only tools explicitly marked `readOnly: true`. Malformed reviewer output becomes inconclusive, never a pass. When an evidence store is configured, the verifier also persists a `review` evidence record and returns its ID with the verification result. The verifier can load evidence records through `loadEvidence`, or directly from an `evidenceStore` / `evidenceRecordStore` using the task ID and handoff evidence IDs. Handoff and evidence content are explicitly treated as untrusted data in the verifier system instructions. Without an evidence loader/store it can inspect only the references and worker output. Enable the gate with `runDurableOrchestration(..., { verifier, requireVerification: true })` where independent review is a release requirement.


## Multi-model result reconciliation

The orchestration `reconcile` helper compares independent candidate outputs using verification status first and bounded confidence second. Candidates must have unique, non-empty model IDs, an explicit output, a recognized verification status, and a finite confidence in the inclusive range 0–1. Failed candidates are excluded from selection but retained in `rejectedCandidates` for audit context. If every candidate failed verification, reconciliation stops instead of selecting or synthesizing an unverified result. A tie at the highest verification/confidence rank is returned as `synthesisRequired` with the tied candidates; it is not silently resolved by array order. When an evidence store is supplied, the reconciliation decision is recorded as check evidence, and persistence failures are surfaced to the caller rather than silently ignored.

This helper identifies when synthesis is required; it does not itself generate a synthesized answer. A caller must run a separate synthesis step over the tied candidates and preserve the resulting provenance before accepting a final result.


## Independent multi-model synthesis

`createAgentLoopDurableSynthesizer({ provider, registry, ... })` executes a real core agent-loop synthesis pass when reconciliation finds a tie at the highest verification/confidence rank. It selects an active model distinct from every candidate model (or validates the configured synthesizer role assignment), uses a read-only Plan Mode tool surface, and requires structured JSON containing the synthesized output, a 0–1 confidence score, and a rationale. Malformed output or missing fields fail closed. The synthesis record preserves source model IDs and is optionally written as check evidence.

A synthesis is always marked `verification: "inconclusive"`; synthesis confidence is not proof of correctness. The synthesized result must pass a separate independent verification gate before it can be accepted as completed work. The adapter refuses to synthesize when reconciliation does not identify a top-rank tie. `assignRoles` now assigns a synthesizer only when a fourth eligible model is available, keeping it distinct from specialist, reviewer, and verifier. With a three-model pool the synthesizer assignment is omitted, allowing the adapter to select an independent eligible model dynamically at synthesis time; if no such model exists, synthesis fails closed.


## Worker and department cancellation propagation

The scheduler accepts an optional parent `AbortSignal`. Aborting it cancels active node signals and prevents queued nodes from starting. The COO plan dispatcher forwards each scheduler node signal to the department runtime, which forwards it to the worker engine. Worker runs accept an optional parent signal, report a cancelled outcome, and clean up their timeout and abort listeners after settling. Cancellation is not treated as successful department completion.
