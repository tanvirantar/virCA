# virCA Audit Logging, Error Taxonomy & Incident Handling (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 22, 23 & 31  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. Secure Logging & Audit Records (Plan 10 Section 22)

Security audit records are architecturally separated from ordinary diagnostic logs. While diagnostic logs capture low-level debug tracing and may be rotated or silenced, security audit records capture non-repudiable state events and authorization decisions.

### TypeScript Contract Specification

```typescript
export interface SecurityAuditRecord {
  /** Canonical audit event identifier (e.g., 'aud_01hpx...') */
  id: string;
  /** ISO-8601 UTC timestamp of the security event */
  occurredAt: string;
  /** Principal ID of the entity initiating the action */
  principalId: string;
  /** Specific action requested (e.g., 'tool.invoke:delete_file') */
  action: string;
  /** Target resource URI or path */
  resource: string;
  /** Final operational or authorization outcome */
  decision: 'allow' | 'deny' | 'success' | 'failure';
  /** End-to-end correlation span */
  correlationId: string;
  /** Machine-readable audit justification code */
  reasonCode: string;
  /** Optional hash of target diff or payload; raw secrets strictly forbidden */
  payloadHash?: string | undefined;
}
```

### Audit Trail Invariant Rules (Plan 10 Section 22)
1. **Append-Only Tamper Evidence:** Audit records are written to `$HOME/.virca/audit/audit.log` using append-only file operations (`fs.appendFileSync()`). Each record includes a SHA-256 hash chaining back to the previous record's hash to detect truncation or unauthorized editing.
2. **Denial Recording:** Every authorization denial, scope violation, and failed authentication attempt must produce an audit record.
3. **Zero Secrets in Audit Streams:** Payloads passed to the audit logger pass through mandatory pattern scrubbing. No plaintext API keys, passwords, or tokens are ever recorded in audit files.
4. **Fail-Closed Audit Policy:** If an audit record write fails during a `high` or `critical` risk operation (e.g. disk full), the operational action must be immediately aborted with `SecurityError(AUDIT_WRITE_FAILED)`. Operations must not proceed un-audited.
5. **Restricted Audit Permissions:** The audit log directory is created with POSIX permissions `0700` and files with `0600`. Execution workers have zero write access to audit logs; only the dedicated security audit service may append entries.

---

## 2. Security Error Contract & Taxonomy (Plan 10 Section 23)

virCA defines an authoritative, normalized error taxonomy for all security and authorization failures.

### TypeScript Contract Specification

```typescript
export type SecurityErrorCategory =
  | 'authentication'
  | 'authorization'
  | 'policy'
  | 'secret'
  | 'validation'
  | 'integrity'
  | 'approval'
  | 'recovery';

export interface SecurityError {
  /** Canonical machine-readable error code */
  code: string;
  /** Categorical classification */
  category: SecurityErrorCategory;
  /** Sanitized human-readable error explanation */
  message: string;
  /** Traceable correlation ID */
  correlationId: string;
  /** Explicit retryability flag */
  retryable: boolean;
  /** Safe diagnostic details (recursively scrubbed of secrets) */
  details?: Record<string, unknown> | undefined;
}
```

### Authoritative Security Error Codes

| Error Code | Category | Retryable | Cause & Description |
|---|---|---|---|
| `AUTHENTICATION_FAILED` | `authentication` | `false` | Missing, malformed, or unverified principal credentials. |
| `CREDENTIAL_EXPIRED` | `authentication` | `false` | Token or session credential has expired. |
| `AUTHORIZATION_DENIED` | `authorization` | `false` | Principal lacks required capability or resource scope. |
| `HIERARCHY_BYPASS_ATTEMPT` | `authorization` | `false` | Assignment or report attempted to skip organizational supervisory tier. |
| `POLICY_EVALUATION_FAILED` | `policy` | `false` | Security policy rule parsing failure; fails closed to deny. |
| `SECRET_RESOLUTION_FAILED` | `secret` | `false` | Unable to locate or decrypt secret reference in secure store. |
| `SECRET_LEAKAGE_DETECTED` | `secret` | `false` | Scrubbing engine intercepted secret pattern in unredacted stream. |
| `BOUNDARY_VIOLATION` | `validation` | `false` | Path escapes workspace root, or payload violates contract schema. |
| `INTEGRITY_CHECK_FAILED` | `integrity` | `false` | Hash mismatch or state snapshot corruption detected. |
| `APPROVAL_REQUIRED` | `approval` | `true` | Operation requires human confirmation before execution can proceed. |
| `APPROVAL_TIMEOUT` | `approval` | `false` | Interactive human confirmation prompt expired without user input. |
| `RECOVERY_EXHAUSTED` | `recovery` | `false` | Automatic recovery attempts exceeded retry budget. |

### Error Handling Rules
- **No Warning Downgrading:** Security errors are fatal to the immediate operation; they must never be silently converted into warnings or ignored.
- **Fail-Closed Default:** Any unclassified error crossing the security boundary is treated as `category: 'policy'` and `decision: 'deny'`.

---

## 3. Security Incident Handling Lifecycle (Plan 10 Section 31)

virCA implements an explicit 7-phase incident response lifecycle:

```text
[ DETECTED ] ──► [ CLASSIFIED ] ──► [ CONTAINED ] ──► [ INVESTIGATED ]
                                                             │
[ CLOSED ]   ◄── [ VERIFIED ]   ◄── [ REMEDIATED ] ◄─────────┘
```

### Incident Lifecycle Specification

```typescript
export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

export type IncidentStatus =
  | 'detected'
  | 'classified'
  | 'contained'
  | 'investigated'
  | 'remediated'
  | 'verified'
  | 'closed';

export interface SecurityIncident {
  /** Canonical incident identifier (e.g., 'inc_01hpx...') */
  id: string;
  /** Component or sensor detecting the anomaly */
  detectionSource: string;
  /** Assessed severity */
  severity: IncidentSeverity;
  /** Current lifecycle status */
  status: IncidentStatus;
  /** Resource URIs or paths affected */
  affectedResources: string[];
  /** Immediate actions taken to prevent exploit continuation */
  initialContainment: string;
  /** References to audit records, core dumps, or diffs */
  evidenceReferences: string[];
  /** Documented root-cause corrective actions */
  remediationSteps: string[];
  /** Status of state restoration */
  recoveryStatus: string;
  /** Evidence verifying successful remediation */
  verificationResult?: string | undefined;
  /** Justification for incident closure */
  closureReason?: string | undefined;
}
```

### The 7 Incident Phases
1. **Detected:** Anomaly identified by runtime monitors (e.g. repeated directory traversal attempts, secret pattern detection, rapid authorization failures).
2. **Classified:** Severity determined based on affected resources and attacker potential (`low` to `critical`).
3. **Contained:** Immediate automated containment applied: active worker is halted (`SIGTERM`), uncommitted file changes are rolled back, and affected capability grants are temporarily suspended.
4. **Investigated:** Audit logs and execution traces are inspected to identify root cause and propagation vectors.
5. **Remediated:** Root cause addressed: if secret exposure occurred, credential rotation is enforced; if corrupted state occurred, state is quarantined.
6. **Verified:** Automated regression tests run to confirm that the vulnerability is closed and restored data is structurally intact.
7. **Closed:** Formal closure recorded with attributable human verification. Model-generated claims that an incident is resolved are **never** accepted as verification.
