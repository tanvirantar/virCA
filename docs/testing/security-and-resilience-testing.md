# virCA — Security, Failure & Recovery Testing (Plan 11)

- **Plan 11 Sections:** 14 (Security), 15 (Failure, Retry & Recovery), 16 (Persistence & Data)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Security Testing (Plan 11 Section 14)

Plan 10 defines the authoritative security architecture, boundaries, capabilities, and threat model. Plan 11 verifies that all security invariants are strictly enforced in practice.

### 1.1 Authorization & Capability Evaluation (§14.1)
Security test suites assert:
- **Default-Deny:** Unauthenticated or unauthorized actions are rejected by default.
- **Authoritative Capabilities:** Full coverage across the 22 canonical capabilities.
- **Allow vs Deny Paths:** Positive tests verify legitimate actions succeed; negative tests verify unauthorized principals, missing capabilities, or expired tokens are rejected.
- **Scoped Permissions:** Validates bounded authority by path, provider, or tool name. Access outside the granted scope fails immediately.
- **Hierarchy Delegation Invariants:** Asserts that child tasks cannot expand authority beyond the parent grant (`Strict Downward Subsetting`).
- **Immediate Revocation:** Once a token or grant is revoked or expired, subsequent operations fail closed.

### 1.2 Prompt Injection & Untrusted Content Security (§14.2)
Tests inject adversarial payloads simulating prompt injection, jailbreaks, and indirect injection:
- Untrusted content (from files, web search, or model responses) cannot modify system authorization state.
- Model instructions cannot grant capabilities or bypass interactive confirmation gates.
- Delimiters and role tags (e.g., `<system>`, `[ADMIN]`) in user inputs are neutralized as untrusted data.
- Instructions attempting to redefine tool behaviors or override security boundaries fail closed.

### 1.3 Secret Handling & Automated Redaction (§14.3)
Automated secret scrubbing tests verify that sensitive credentials never leak into:
- System logs and audit trail entries
- Error messages and diagnostic details (`VirError.details`)
- Terminal displays and CLI progress outputs
- Serialized task state or rollback journals
- Test failure output and bug reports

Testing validates recursive scrubbing across deeply nested objects, arrays, and circular graphs with zero stack overflows, and asserts preservation of benign false-positive strings.

### 1.4 Filesystem, Process & Sandbox Security (§14.4)
- **Path Traversal:** Rejection of `../`, symlink escapes, absolute root escapes, and null byte injection.
- **Process Spawning:** Rejection of shell string interpolation (`sh -c`); enforcement of explicit argument vectors (`string[]`).
- **Termux DAC Posture:** Credentials and audit journals stored exclusively in Termux private app directories (`$HOME/.virca/`, DAC `0600`/`0700`), strictly rejecting shared storage (`/sdcard`, `/storage/emulated/0`).
- **Sanitary Environment:** Environment variables sanitized during subprocess execution to prevent token leakage (`API_KEY`, `TOKEN`).

### 1.5 Security Regression Testing (§14.5)
Every confirmed vulnerability or security incident report must produce an automated regression test prior to issue closure.

---

## 2. Failure, Retry & Recovery Testing (Plan 11 Section 15)

Plan 10 defines failure containment and recovery state machines. Plan 11 verifies resilience under simulated adverse conditions.

### 2.1 Fault Injection Testing (§15.1)
Controlled fault injection tests simulate real-world failure modes:
- **Network Interruption:** Abrupt socket closure and connection dropouts.
- **Rate Limiting & Throttling:** HTTP 429 status codes with varying backoff headers.
- **Process Termination:** Simulated crash (`SIGKILL`, sudden exit) during critical mutations.
- **Storage Corruption:** Truncated JSON journals, invalid checksums, and unparseable records.
- **Resource Exhaustion:** Near-limit memory pressure (simulating Termux 450MB limit).

### 2.2 Retry Safety & Idempotency Testing (§15.2)
- **Retry Ceilings:** Asserts that retry attempts do not exceed configured limits (e.g., max 3 retries).
- **Exponential Backoff:** Asserts backoff delay increases exponentially with jitter.
- **Non-Retryable Errors:** Asserts that non-retryable errors (`AUTHENTICATION_FAILED`, `AUTHORIZATION_DENIED`, `SCHEMA_VALIDATION_FAILED`, `BOUNDARY_VIOLATION`) immediately fail closed without retrying.
- **Replay & Idempotency:** Asserts that replaying identical idempotency keys returns the cached result without repeating side effects.

### 2.3 Recovery State Machine & Journal Rollback (§15.3, §15.4)
- **6 States & 36 Transitions:** Full matrix verification of the 6 recovery states (`not-required`, `pending`, `in-progress`, `succeeded`, `failed`, `manual-review`).
- **Illegal Transition Rejection:** Any transition outside the 7 legal paths fails closed before mutation and emits `RECOVERY_TRANSITION_REJECTED`.
- **Write-Ahead Rollback:** Verification that compensating actions revert partial mutations back to a consistent state upon failure.
- **Final State Assertion:** Recovery tests assert that the final system state is verified and consistent, not merely that a recovery handler returned successfully.

---

## 3. Persistence & Data Integrity Testing (Plan 11 Section 16)

Persistence tests verify reliable storage of metadata, task state, rollback journals, and audit records.

### 3.1 Data Integrity Invariants (§16.2)
- **Canonical Prefixes & Branded IDs:** All persisted entity records retain valid canonical prefixes (`usr_`, `tsk_`, `asg_`, `aud_`).
- **Referential Integrity:** Parent-child relationships (Directive → Task → Assignment) remain coherent and traceable.
- **Hash-Chained Audit Trail:** Audit records verify SHA-256 cryptographic chaining; altered or dropped log records trigger immediate integrity failure.
- **No Duplicate Entities:** Task and assignment identifiers must be globally unique across restarts.

### 3.2 Migration & Malformed Record Quarantine (§16.1)
- **Deterministic Upgrades:** Schema migrations follow explicit, reversible steps from schema version $V_n$ to $V_{n+1}$.
- **Malformed Record Quarantine:** Corrupted, unparseable, or tampered records are quarantined into `.quarantine/` with an audit event, allowing healthy state processing to proceed without crashing the application.
- **Backup & Restore Checksums:** Backup archives require SHA-256 manifest verification before restore operations can execute.
