# virCA Failure Containment, Recovery & Resilience (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 24, 25, 26, 27, 28, 29 & 30  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. Failure Containment Architecture (Plan 10 Section 24)

Failures within virCA must remain strictly bounded to prevent cascading outages across subsystems, departments, or host resources.

### Containment Controls & Invariant Rules
1. **Subsystem & Departmental Isolation:** A failure, exception, or timeout inside a terminal Worker or Department does not crash the core application process. Errors are caught, packaged into structured result envelopes, and returned up the supervisory hierarchy to the immediate supervisor. Failure in `dept_research` cannot corrupt active operations in `dept_engineering`.
2. **Resource Exhaustion Guards (32-bit & Mobile Posture):**
   - On 32-bit Termux runtimes, Node.js V8 RSS memory is strictly capped at **450MB** (safe threshold below the 512MB kernel OOM threshold).
   - If memory usage exceeds 85% of this ceiling, non-essential background tasks (e.g. index caching) are halted, and explicit garbage collection is requested.
3. **No Authority Escalation on Failure:** An error, crash, timeout, or degraded state must **never** grant additional privileges or broaden an entity's resource scope. All failure paths fail closed.
4. **Tool & Provider Failure Decoupling:** Tool failure (e.g. compiler error) or provider API failure (e.g. rate limit) must never trigger unrestricted fallback or bypass authorization checks.
5. **Data Quarantine:** Corrupted state files or unparseable JSON records encountered during persistence scans are immediately quarantined (`.corrupted.<timestamp>`) and excluded from active execution, preventing crashes during boot.

---

## 2. Retry Safety & Policy (Plan 10 Section 25)

Retries are strictly controlled to prevent infinite loops, duplicate side effects, or resource exhaustion.

### Permitted Retry Conditions
A retry is permitted if and only if **all** of the following conditions are met:
- The error is explicitly classified as `retryable: true` (e.g. network rate limit, transient lock).
- The original authorization grant has not expired.
- The assignment's global deadline (`deadline`) has not elapsed.
- The supervisor's retry budget has not been exhausted (default max 3 attempts).
- The operation is proven safe to repeat or protected by an active idempotency record.
- No irreversible external side effect has been ambiguously completed.

### Strict Non-Retryable Error Classes
The following error categories must **never** be automatically retried:
- `category: 'authorization'` (e.g. `AUTHORIZATION_DENIED`)
- `category: 'validation'` (e.g. schema constraint violation, syntax error)
- `category: 'policy'` (e.g. security rule denial)
- Arbitrary non-idempotent shell commands or unvetted external webhook calls.

---

## 3. Idempotency & Replay Protection (Plan 10 Section 26)

Consequential or mutative operations must support idempotency to prevent duplicate mutations during retries.

### TypeScript Contract Specification

```typescript
export interface IdempotencyRecord {
  /** Canonical idempotency key (e.g., 'idm_01hpx...') */
  key: string;
  /** Specific action or operation identifier */
  operation: string;
  /** Principal ID of the entity performing the action */
  principalId: string;
  /** Resource scopes or file paths affected */
  resourceScope: string[];
  /** Execution status of the mutation */
  status: 'in-progress' | 'completed' | 'failed';
  /** Cached result payload if status === 'completed' */
  cachedResult?: unknown | undefined;
  /** ISO-8601 creation timestamp */
  createdAt: string;
  /** ISO-8601 expiration timestamp */
  expiresAt?: string | undefined;
}
```

### Idempotency Key Computation & Invariants
1. **Deterministic Key Generation:**
   ```typescript
   idempotencyKey = 'idm_' + sha256(`${principalId}:${operation}:${targetPath}:${payloadHash}`).slice(0, 24);
   ```
2. **Replay Protection Enforcement:** When an operation is submitted with an active idempotency key:
   - If `status === 'completed'`: The cached result is returned immediately without executing the operation again.
   - If `status === 'in-progress'`: The duplicate invocation is rejected or blocked to prevent race conditions.
   - If payload parameters differ from the original key registration: Rejected with `IDEMPOTENCY_CONFLICT`.
3. **External Provider Assumption Rule:** Idempotency is **never** assumed for external model providers or external network endpoints unless explicitly supported by vendor headers.

---

## 4. Recovery State Machine (Plan 10 Section 27)

Recovery workflows are governed by an authoritative 6-state finite state machine:

```typescript
export type RecoveryStatus =
  | 'not-required'
  | 'pending'
  | 'in-progress'
  | 'succeeded'
  | 'failed'
  | 'manual-review';
```

```text
               ┌────────────────┐
               │  not-required  │
               └───────┬────────┘
                       │ (Failure Occurs)
                       ▼
               ┌────────────────┐
         ┌────►│    pending     │
         │     └───────┬────────┘
         │             │ (Recovery Dispatched)
         │             ▼
         │     ┌────────────────┐
         │     │  in-progress   │
         │     └────┬───┬───┬───┘
         │          │   │   │
(Retry   │          │   │   │ (Compensation/Restore
Exhausted)          │   │   │  Successful)
         │          │   │   ▼
         │          │   │ ┌────────────────┐
         │          │   │ │   succeeded    │
         │          │   │ └────────────────┘
         │          │   │
         │          │   └── (Unrecoverable /
         │          │        Threshold Exceeded)
         │          │        ▼
         │          │     ┌────────────────┐
         │          │     │ manual-review  │ (Terminal)
         │          │     └────────────────┘
         │          │
         │          ▼
         │     ┌────────────────┐
         └─────┤     failed     │
               └────────────────┘
```

### Recovery State Definitions

| State | Definition & Transition Conditions |
|---|---|
| `not-required` | Normal operating state; no failure has occurred. |
| `pending` | Failure detected; recovery strategy evaluated against retry budget and reversibility. |
| `in-progress` | Active compensation, file rollback, or state reconstruction underway. |
| `succeeded` | State successfully verified against integrity checks; evidence recorded in audit log. Terminal success state. |
| `failed` | Recovery attempt failed; increments retry count; transitions back to `pending` if budget remains. |
| `manual-review` | Terminal safe state; automatic recovery halted; requires human operator intervention. |

### Legal and Illegal Transitions (Comprehensive 36-Transition Matrix)

In a 6-state recovery system, exactly $6 \times 6 = 36$ state transitions are possible. Exactly **7 transitions are Legal**, and all remaining **29 transitions are strictly Illegal**. Any illegal transition attempt fails closed immediately with error code `RECOVERY_TRANSITION_REJECTED`, preserving diagnostic evidence without altering permissions.

#### The 7 Authoritative Legal Transitions
| # | From | To | Trigger Condition | Mandatory Guards | Post-Transition Recovery Action |
|---|---|---|---|---|---|
| **L1** | `not-required` | `pending` | Operational failure leaves residual or ambiguous state | Failure evidence captured; root task ID recorded | Initialize recovery ledger; evaluate reversibility category |
| **L2** | `pending` | `in-progress` | Recovery dispatch authorized | Valid grant (`backup.restore` or `assignment.create`); retry budget > 0; reversibility confirmed | Execute authorized rollback snapshot or compensation action |
| **L3** | `pending` | `manual-review` | Failure cannot be automated safely | Reversibility is unknown, retry budget exhausted, or credentials missing | Quarantine state; generate escalation prompt for human review |
| **L4** | `in-progress` | `succeeded` | Rollback or compensation succeeds & passes verification | Post-recovery integrity checks pass; state reconstruction verified | Mark recovery complete; write SHA-256 evidence record to audit log |
| **L5** | `in-progress` | `failed` | Rollback or compensation action fails | Original failure evidence preserved; failure normalized | Increment recovery attempt counter; halt failed action |
| **L6** | `failed` | `pending` | Additional recovery attempt permitted | Remaining retry budget > 0; error category is retryable | Schedule next bounded recovery attempt with backoff |
| **L7** | `failed` | `manual-review` | Retry budget exhausted or non-retryable failure | Retry attempts >= max budget (3); or irreversible corruption | Cease automatic recovery; transition to terminal human escalation |

#### The 29 Strictly Illegal Transitions (Rejected Fail-Closed with `RECOVERY_TRANSITION_REJECTED`)
| Category | Attempted Transition | Reason for Rejection & Threat Vector Prevented | Fail-Closed Enforcement Behavior |
|---|---|---|---|
| **Self-Loops (6)** | `not-required` → `not-required`<br>`pending` → `pending`<br>`in-progress` → `in-progress`<br>`succeeded` → `succeeded`<br>`failed` → `failed`<br>`manual-review` → `manual-review` | Redundant state transition or infinite loop evasion; state transitions must be driven by concrete lifecycle events. | Emits `RECOVERY_TRANSITION_REJECTED`; state remains unchanged; audit record created. |
| **Terminal Success Escapes (5)** | `succeeded` → `not-required`<br>`succeeded` → `pending`<br>`succeeded` → `in-progress`<br>`succeeded` → `failed`<br>`succeeded` → `manual-review` | Terminal state immutable. A completed task recovery cannot be reopened or retroactively failed. New failures require a distinct root task ID. | Emits `RECOVERY_TRANSITION_REJECTED`; state remains `succeeded`; access denied. |
| **Terminal Review Escapes (5)** | `manual-review` → `not-required`<br>`manual-review` → `pending`<br>`manual-review` → `in-progress`<br>`manual-review` → `succeeded`<br>`manual-review` → `failed` | Terminal safe state. Automated recovery or agent cannot de-escalate or self-resolve a quarantined failure. Only human CLI operator can resolve. | Emits `RECOVERY_TRANSITION_REJECTED`; state remains `manual-review`; automated actions blocked. |
| **Direct Jumps from Clean State (4)** | `not-required` → `in-progress`<br>`not-required` → `succeeded`<br>`not-required` → `failed`<br>`not-required` → `manual-review` | Bypassing failure classification and authorization triage. Execution cannot commence without prior pending evaluation. | Emits `RECOVERY_TRANSITION_REJECTED`; state remains `not-required`; no recovery launched. |
| **Illegal Jumps from Pending (3)** | `pending` → `not-required`<br>`pending` → `succeeded`<br>`pending` → `failed` | Cannot erase detected failure without remediation; cannot declare success without execution; cannot fail without an execution attempt. | Emits `RECOVERY_TRANSITION_REJECTED`; state remains `pending`; preserves failure record. |
| **Illegal Jumps from In-Progress (3)** | `in-progress` → `not-required`<br>`in-progress` → `pending`<br>`in-progress` → `manual-review` | Cannot silently erase active recovery; cannot return to pending without recording failure; cannot jump to review without evaluating attempt outcome. | Emits `RECOVERY_TRANSITION_REJECTED`; state remains `in-progress`; forces completion. |
| **Illegal Jumps from Failed (3)** | `failed` → `not-required`<br>`failed` → `in-progress`<br>`failed` → `succeeded` | Cannot erase failed recovery history; cannot re-enter execution without pending budget check; cannot falsely claim success directly from failure. | Emits `RECOVERY_TRANSITION_REJECTED`; state remains `failed`; enforces budget check. |

### Recovery Invariants
- **Authorization Enforcement:** Recovery workflows require explicit authorization (`backup.restore` or `assignment.create`); recovery cannot silently bypass permission checks.
- **Evidence Preservation:** A recovery attempt must never overwrite, truncate, or conceal the diagnostic error logs of the original failure that triggered recovery.
- **Restored vs. Reconstructed State:** The recovery engine explicitly records whether state was restored from an exact byte-for-byte snapshot or semantically reconstructed from task history.

---

## 5. Rollback & Compensation Model (Plan 10 Section 28)

Every mutative operation in virCA declares its reversibility category:

| Reversibility Category | Description | Example Operations | Recovery Strategy |
|---|---|---|---|
| **Reversible** | Can be reverted to exact prior state without semantic side effects. | Modifying a local workspace source file. | Automatic restoration from write-ahead backup snapshot (`.virca_backup_*`). |
| **Compensatable** | Cannot be undone directly, but can be semantically counteracted. | Git commit, creating a directory, external webhook dispatch. | Separate authorized compensation action (e.g. `git revert`, directory removal). |
| **Irreversible** | Cannot be undone or compensated; permanent host mutation. | Physical file deletion without trash, remote git push to main. | Requires mandatory pre-execution confirmation gate (`critical`). |
| **Unknown Reversibility** | Reversibility cannot be determined. | Arbitrary custom shell script execution. | Treated conservatively as irreversible; requires human confirmation. |

### Rollback Invariant Rules
1. **Write-Ahead Rollback Journals:** Before `edit_file` or `write_file` modifies any file, a temporary backup (`.virca_backup_[filename]`) is created. If writing fails or the process is killed mid-write, the backup is atomically restored.
2. **Independent Compensation Authorization:** A compensating action (e.g. `git revert`) is a distinct operational action that requires its own capability check and audit record.
3. **No False Reversal Claims:** Compensation must never falsely record that the original action never occurred; both the original action and the compensation action remain permanently in the audit trail.

---

## 6. Backup, Restore & Migration Security (Plan 10 Sections 29 & 30)

### Backup & Restore Specifications
1. **Backup Scope & Integrity:** Backups encapsulate workspace configuration, task history, and persistent SQLite/JSON state. Every backup archive includes a manifest containing:
   - Canonical virCA schema version.
   - SHA-256 integrity checksums for every encapsulated file.
   - ISO-8601 creation timestamp and initiating principal ID.
2. **Pre-Restore Safety Snapshot:** Before restoring state from a backup archive, virCA automatically takes a safety snapshot of the active state. If restore fails, the pre-restore snapshot is automatically restored.
3. **Restore Authorization Gate:** Restoring state is classified as a `critical` action requiring explicit human confirmation. Restore will reject archives with invalid signatures or incompatible schema versions.

### Migration Security Rules
1. **Source & Target Schema Validation:** All persistence records must validate against source schemas before migration begins, and against target schemas upon completion.
2. **Deterministic & Safe:** Migrations must execute deterministically in single transactional units. If migration fails, changes roll back immediately.
3. **Malformed Record Quarantine:** Any record that cannot be migrated is moved to a quarantine store (`.virca/quarantine/`) with a diagnostic error envelope. Unknown fields must never be silently discarded without an explicit recorded policy.
