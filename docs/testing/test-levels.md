# virCA — Test Levels & Specifications (Plan 11)

- **Plan 11 Sections:** 7 (Unit), 8 (Component), 9 (Contract), 17 (System & E2E), 18 (Acceptance)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Unit Testing (Plan 11 Section 7)

### 1.1 Purpose & Scope (§7.1)
Unit tests verify the smallest practical units of deterministic logic in complete isolation:
- Identifier validation, prefix parsing, and branded type casting (Plan 9 §5)
- State machine transition tables and illegal transition rejection (e.g., Task, Assignment, Recovery)
- Error classification, normalization, and categorization into canonical `VirError`
- Capability token parsing, scope evaluation, and hierarchy invariant checks
- Retry backoff mathematical calculations and jitter bounds
- Request serialization and response parsing logic
- Metadata header extraction and correlation context propagation

### 1.2 Isolation & Speed Constraints (§7.2, §7.3)
Every unit test must strictly adhere to isolation constraints:
- **Zero I/O:** No live network requests, no unmocked disk access, no IPC.
- **Zero Live Secrets:** No real API keys, passwords, or credentials.
- **Controlled Time:** No reliance on `Date.now()` or `setTimeout()`; fake clocks only.
- **Speed Ceilings:** Execution duration should average `< 5ms` per unit test case.
- **Hermetic Execution:** Each test allocates its own in-memory state and cleans up on exit.

### 1.3 Negative Cases & Boundary Assertions (§7.4)
Unit tests must mandate extensive boundary and negative testing:
- Missing mandatory fields and undefined inputs
- Malformed identifiers and unsafe ASCII/control characters
- Unsupported enum values and unknown state codes
- Empty strings, empty collections, and boundary-value limits (e.g., max payload lengths)
- Type coercion attempts and invalid object shapes

---

## 2. Component Testing (Plan 11 Section 8)

Component tests verify a complete package or logical subsystem through its public facade, using real internal modules while replacing external dependencies with controlled in-memory fakes.

### 2.1 Component Boundaries
- **Model Registry Component:** Verifies model selection, tier routing, and fallback chains using an in-memory catalog repository.
- **Workflow Orchestration Component:** Verifies delegation sequences, assignment tracking, and rollup aggregation using fake worker executors.
- **Authorization Engine Component:** Verifies capability checks, role evaluation, and default-deny policies using in-memory principal context.
- **Provider Adapter Component:** Verifies HTTP header construction, streaming chunk parsing, and error mapping against a mocked network transport.
- **Tool Dispatch Component:** Verifies confirmation gate interception, path sanitization, and execution mediation using a fake tool boundary.

Component tests establish that a package behaves cohesively without requiring the entire application or multi-package runtime to start.

---

## 3. Contract Testing (Plan 11 Section 9)

Plan 9 defines the authoritative data schemas and communication contracts. Plan 11 verifies that all producers and consumers strictly conform to those contracts.

### 3.1 Contract Test Coverage (§9.1)
Contract tests exhaustively assert:
1. **Schema Validation:** Structural conformance of all canonical contracts (Plan 9 §§6–16: UserRequest, Task, CEODirective, COOAssignment, WorkerExecution, Provider, Tool, DomainEvent, AuditEvent).
2. **Identifier Formats:** Canonical prefix invariants (`usr_`, `tsk_`, `dir_`, `asg_`, `wrk_`, `mdl_`, `prv_`, `tol_`, `sec_`, `evt_`, `aud_`).
3. **Required vs Optional Fields:** Rejection of omitted required fields and preservation of defined optional fields.
4. **State Transition Tables:** Exact enforcement of legal state sequences for Tasks (9 states) and Assignments (7 states).
5. **Serialization Parity:** Round-trip JSON serialization and deserialization without data corruption or loss.
6. **Error Structures:** Canonical `VirError` payload structure and category validation.

### 3.2 Contract Ownership & Breaking Change Governance (§9.2, §9.3, §9.4)
- **Authoritative Owner:** The package owning the schema is authoritative; downstream consumers must not silently invent divergent interpretations or unsupported fields.
- **Compatibility Policy:** Breaking changes to stable schemas, identifiers, or state enums are prohibited without documented deprecation cycles, cross-department impact analysis, and explicit approval.

---

## 4. System & End-to-End Testing (Plan 11 Section 17)

System tests verify complete end-to-end user journeys spanning multiple real internal subsystems, driven through application boundaries (e.g., CLI).

### 4.1 Minimum End-to-End Scenarios (§17.1)
The system test suite must validate 12 core application scenarios:
1. **Application Startup:** Clean boot, configuration loading, environment integrity checks.
2. **Configuration Validation:** Graceful failure when mandatory configuration is missing or malformed.
3. **User Request Intake:** Parsing, correlation ID generation, and metadata envelope attachment.
4. **Request Validation:** Input sanitization, size checking, and structural validation.
5. **Organizational Task Assignment:** CEO directive synthesis and COO operational delegation.
6. **Execution with Controlled Fakes:** End-to-end task execution using `FakeModelProvider` and `MockToolBoundary`.
7. **Result Aggregation:** Rollup of worker outputs into a coherent synthesized solution.
8. **Quality Verification:** Automated validation of execution outputs against acceptance criteria.
9. **User-Facing Response:** Deterministic formatting of results returned to user/CLI.
10. **Cancellation:** Clean propagation of user cancellation (`Ctrl+C` / abort signal) with complete resource cleanup.
11. **Controlled Failure:** Proper categorization and graceful shutdown on unrecoverable subsystem failure.
12. **Recovery & Safe Termination:** Write-ahead journal recovery and clean terminal state resumption.

### 4.2 Deterministic & Offline Baseline (§17.2)
System tests run 100% offline without live external provider APIs or real network calls, ensuring fast, reproducible, and zero-cost test execution across developer machines and CI pipelines.

### 4.3 Interactive CLI Scenarios (§17.3)
CLI acceptance validates terminal ergonomics:
- Argument parsing and help/version display
- Non-zero exit codes on errors and clean zero exit codes on success
- Signal trapping (`SIGINT`, `SIGTERM`) with cooperative cancellation
- Non-interactive batch execution mode (`--non-interactive` / CI flag)

---

## 5. Acceptance Testing (Plan 11 Section 18)

Acceptance testing evaluates whether virCA satisfies user-visible requirements and contractual expectations.

### 5.1 Acceptance Criteria Specification (§18.1)
Each acceptance test defines:
- **Requirement Reference:** Traceable user story or capability requirement.
- **Preconditions:** Initial repository state, configuration, and environment setup.
- **Test Scenario:** Concrete sequence of user actions or commands.
- **Expected Result:** Observable outcome, error message, or output artifact.
- **Acceptance Verdict:** Explicit status (`PASS`, `FAIL`, `BLOCKED`).

### 5.2 Mandatory User-Visible Invariants (§18.1)
- Valid requests yield expected code modifications or outputs.
- Invalid requests produce clear, actionable error messages without internal stack leakages.
- Permission and capability denials are explicit with exact denial reasons.
- Partial execution failures are never reported as complete successes.
- Unverified results are explicitly flagged as unverified.
- Credentials and private tokens never appear in terminal output, logs, or reports.

### 5.3 Acceptance Evidence (§18.2)
Acceptance claims must be accompanied by concrete verification evidence:
- Test execution results across targeted suites
- Execution logs with all sensitive data and credentials scrubbed
- Contract validation and schema conformance output
- Build artifacts and static analysis logs
- Platform execution reports (specifically on Termux ARM hardware)
- Security review findings and capability audit results
- Reproduction steps for defects or known constraints
- Documented limitation records and known-issue registers

