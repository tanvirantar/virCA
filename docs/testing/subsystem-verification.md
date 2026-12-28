# virCA — Subsystem Verification Specifications (Plan 11)

- **Plan 11 Sections:** 10 (Worker), 11 (Department Workflow), 12 (Provider & Model Adapter), 13 (Tool Integration)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Worker Testing (Plan 11 Section 10)

Workers represent the terminal execution units in the virCA 10-tier hierarchy. Worker tests verify that workers execute strictly within their assigned boundaries, adhere to execution contracts, and handle errors robustly.

### 1.1 Worker Test Requirements (§10.1)
Each worker implementation must be verified across 12 behavioral dimensions:
1. **Input Validation:** Rejection of incomplete, malformed, or untyped task parameters.
2. **Responsibility Boundaries:** Rejection of work outside the worker's specialized domain.
3. **Output Correctness:** Conformance of produced artifacts to the expected output schema.
4. **Error Reporting:** Normalization of caught errors into canonical `VirError` instances.
5. **Cancellation Responsiveness:** Prompt abort on cancellation signal with zero dangling processes.
6. **Timeout Enforcement:** Clean termination and error generation when execution exceeds configured limits.
7. **Permission Enforcement:** Execution blocked if the worker lacks required capabilities.
8. **State Transitions:** Legal transition progression (`pending → in-progress → completed/failed`).
9. **Retry Safety:** Deterministic, safe behavior on idempotent retries; rejection on non-retryable errors.
10. **Dependency Failure Handling:** Graceful degradation when injected dependencies or fakes fail.
11. **Audit Event Emission:** Recording of execution start, critical milestones, and completion.
12. **Resource Cleanup:** Guaranteed cleanup of temporary buffers, files, and child handles on exit.

### 1.2 Worker Isolation & Privilege Ceilings (§10.2)
- Workers receive only the minimal capabilities and scoped tools necessary for their assigned task.
- Tests assert that workers cannot elevate privileges through injected dependencies or perform unauthorized out-of-band actions.
- Passing a happy-path test is insufficient; negative, timeout, and boundary tests are required for worker acceptance (§10.3).

---

## 2. Department & Organizational Workflow Testing (Plan 11 Section 11)

Departmental testing validates that organizational hierarchy operates in complete harmony with technical security and communication contracts.

### 2.1 Hierarchy Invariants (§11.1)
Tests continuously assert the fundamental hierarchy rules established in Plans 5.02, 5.15, and 10:
- **USER Authority:** The USER request remains the authoritative root objective.
- **CEO Coordination:** CEO owns overall strategic synthesis and outcome governance.
- **COO Operational Delegation:** COO manages cross-department routing and operational handoffs.
- **Department Specialization:** All 10 departments execute strictly within approved departmental domains.
- **Department Head (DH) Oversight:** DH oversees and coordinates units within their department.
- **Strict Downward Subsetting:** Authority narrows at every tier down to workers (`Tier 1 → Tier 10`).
- **Hierarchy Bypass Rejection:** Negative tests assert that attempting to skip tiers (e.g., CEO directly assigning tasks to Workers, or Workers messaging CEO directly) throws `HIERARCHY_BYPASS_ATTEMPT`.
- **Non-Bypass Rule:** Organizational hierarchy never overrides or substitutes for technical security and package boundaries.

### 2.2 Delegation & Assignment Tests (§11.2)
- **Context Preservation:** Delegated tasks inherit correlation identifiers and security contexts.
- **No Self-Escalation:** Delegated tasks cannot expand granted capabilities beyond the delegating parent.
- **Exact Attribution:** Rollup reports and domain events are strictly attributable to the actual executor.
- **Failure & Cancellation Propagation:** Upward rollup of worker failures and downward cancellation of child assignments.
- **Idempotent Assignments:** Duplicate assignments do not result in duplicate side effects or corrupted state.

### 2.3 Workflow State Machines (§11.3)
Exhaustive verification of Task (9 states) and Assignment (7 states) lifecycles:
- Validation of legal linear transitions
- Strict rejection of illegal backwards or skipping transitions
- Resolution of concurrent update conflicts via optimistic versioning
- Deterministic handling of partial completions and dependency timeouts

---

## 3. Provider & Model Adapter Testing (Plan 11 Section 12)

Provider integrations connect virCA to external, probabilistic LLM services. Testing must strictly decouple deterministic adapter logic from live provider network calls.

### 3.1 Offline Adapter Verification (§12.1)
Offline adapter tests run without network access or live credentials:
- **Request Serialization:** Correct construction of provider-specific JSON payloads.
- **Model Identifier Mapping:** Mapping canonical virCA model tiers to provider model strings.
- **Authentication Header Handling:** Correct formatting of auth headers without leaking tokens in logs.
- **Response Parsing:** Structural extraction of generated content, token counts, and stop reasons.
- **Streaming Parsing:** Incremental handling of Server-Sent Events (SSE) and chunk decoding.
- **Error Normalization:** Deterministic mapping of HTTP 400, 401, 403, 429, 500, 503 to `VirError`.
- **Rate-Limit & Backoff Handling:** Header extraction (`Retry-After`) and exponential backoff calculations.
- **Malformed Response Handling:** Rejection of truncated JSON or missing required fields.

### 3.2 Provider Contract Tests & Sanitized Fixtures (§12.2)
- Contract tests execute against pre-recorded, sanitized fixtures or controlled mock transports (`FakeModelProvider`).
- **Prohibited in Fixtures:** Zero live API keys, zero customer secrets, zero proprietary conversation data.

### 3.3 Live Provider Testing Policy (§12.3)
- Live tests are completely optional, run in a dedicated profile (`npm run test:live`), and require explicit user opt-in with local environment variables.
- Live failures due to external network outages or quota exhaustion must never fail standard offline build gates.
- Output from live tests is passed through automated secret redaction before display.

### 3.4 Probabilistic Model Output Policy (§12.4)
- Tests evaluate structural conformance, protocol invariants, and execution flows.
- Tests must never assert exact natural-language strings from non-deterministic models; deterministic tests rely entirely on canned fake responses.

---

## 4. Tool Integration Testing (Plan 11 Section 13)

Tools provide workers with executable capabilities (filesystem access, command execution, code search). Tool testing verifies strict sandboxing and mediation.

### 4.1 Tool Safety & Boundary Verification
Every tool must be tested for:
- Strict input parameter schema validation
- Capability check before execution (fails closed on missing capability)
- Path traversal rejection (`../../` escape attempts rejected with `BOUNDARY_VIOLATION`)
- Execution timeouts and signal abort handling
- Output size limits (prevention of memory exhaustion from oversized terminal outputs)
- Automatic secret scrubbing on all tool stdout and stderr streams
- Complete cleanup of temporary child processes and temporary files

### 4.2 Non-Destructive Test Execution (§13.1)
- Tool tests must never execute destructive actions against real user files or repositories.
- All filesystem-altering tests execute within disposable, temporary directories (`tmpdir`) and clean up immediately upon test completion.
- Subprocess execution tests use controlled mock executables or argument-array validation without shell wrapping.

### 4.3 Confirmation Gate Verification (§13.2)
- Tests assert that `high` and `critical` risk tools trigger the interactive confirmation gate.
- Missing confirmation, expired confirmations (default 300s), or rejected confirmations immediately abort tool execution with `APPROVAL_REQUIRED` or `SECURITY_CONFIRMATION_REJECTED`.
- Approvals granted for one specific tool invocation cannot be reused for subsequent or different invocations.
