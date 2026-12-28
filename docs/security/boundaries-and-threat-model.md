# virCA Security Boundaries & Threat Model (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 4, 5 & 38  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`  

---

## 1. Security Architecture Boundaries (Plan 10 Section 4)

virCA explicitly delineates eight fundamental trust and security boundaries (Boundaries A through H). Every interaction crossing these boundaries must be mediated by explicit authorization, schema validation, and sanitization.

```text
       [ USER / CLI ]
             │   Boundary A (User Input Boundary)
             ▼
   [ APPLICATION ORCHESTRATION ]
             │   Boundary B (Application Security Boundary)
             ▼
   [ 10-TIER ORGANIZATIONAL HIERARCHY ] (CEO ◄─► COO ◄─► DH ◄─► UL ◄─► TL)
             │   Boundary C (Organizational Delegation Boundary)
             ▼
      [ WORKER RUNTIME ]
         │          │          │
Boundary D   Boundary E   Boundary F
(Worker)     (Provider)   (Tool Invocation)
         │          │          │
         ▼          ▼          ▼
   [ PERSISTENCE ]  [ LLM PROVIDERS ]   [ TOOLS & OS MEDIATION ]
    Boundary G                          Boundary H
   (Storage DAC)                       (Filesystem / Process / Network)
```

### Boundary A — User Input Boundary
- **Crossing rule:** CLI input enters only through the user-request parser.
- **Mandatory checks:** Authenticate local principal, validate schema, classify as `user-provided`, and scan attachments.
- **Enforcement owner:** `packages/security` identity validation consumed by the CLI adapter.
- **Failure behavior:** Reject before task creation.
- **Error codes:** `AUTHENTICATION_FAILED`, `BOUNDARY_VIOLATION`.

### Boundary B — Application Orchestration Boundary
- **Crossing rule:** Orchestration may coordinate only after central authorization.
- **Mandatory checks:** Principal, action, resource scope, assignment scope, and policy result.
- **Enforcement owner:** `AuthorizationService` in `packages/security`.
- **Failure behavior:** Fail closed with no delegation or side effect.
- **Error codes:** `AUTHORIZATION_DENIED`, `POLICY_EVALUATION_FAILED`.

### Boundary C — Organizational Delegation Boundary
- **Crossing rule:** Delegation crosses only from a tier to its immediate child.
- **Mandatory checks:** Parent authority, child responsibility, capability subset, constraints, and deadline.
- **Enforcement owner:** Organization delegation validator using `packages/security` policy.
- **Failure behavior:** Reject assignment before dispatch.
- **Error codes:** `HIERARCHY_BYPASS_ATTEMPT`, `AUTHORIZATION_DENIED`.

### Boundary D — Worker Execution Boundary
- **Crossing rule:** A worker executes only actions named by its accepted assignment.
- **Mandatory checks:** Recipient identity, assignment integrity, capability, scope, expiry, and execution-time reauthorization.
- **Enforcement owner:** Execution runtime through `AuthorizationService`.
- **Failure behavior:** Abort action and report to the immediate Team Leader.
- **Error codes:** `AUTHORIZATION_DENIED`, `BOUNDARY_VIOLATION`.

### Boundary E — Model Provider Boundary
- **Crossing rule:** Only a concrete provider adapter may cross with an indirect credential reference.
- **Mandatory checks:** Endpoint allowlist, HTTPS or approved local-loopback exception, timeout, scrubbing, response schema, and trust label.
- **Enforcement owner:** Provider adapter under Models department security policy.
- **Failure behavior:** Normalize and return failure without weakening authorization.
- **Error codes:** `AUTHENTICATION_FAILED`, `PAYLOAD_TOO_LARGE`, `BOUNDARY_VIOLATION`.

### Boundary F — Tool Execution Boundary
- **Crossing rule:** A registered tool runs only after risk and capability checks.
- **Mandatory checks:** Tool identity, input schema, immutable risk, exact approval where required, and idempotency.
- **Enforcement owner:** Tool mediator in the execution runtime.
- **Failure behavior:** Do not start the tool; fail closed.
- **Error codes:** `APPROVAL_REQUIRED`, `APPROVAL_TIMEOUT`, `AUTHORIZATION_DENIED`.

### Boundary G — Persistence Boundary
- **Crossing rule:** Persistence adapters accept only schema-valid records within caller scope.
- **Mandatory checks:** Schema version, access scope, integrity hash, migration compatibility, and private-storage permissions.
- **Enforcement owner:** Data persistence adapter.
- **Failure behavior:** Roll back or quarantine; never report success.
- **Error codes:** `INTEGRITY_CHECK_FAILED`, `BOUNDARY_VIOLATION`.

### Boundary H — Operating System Boundary
- **Crossing rule:** OS access passes through platform mediation immediately before effect.
- **Mandatory checks:** Canonical realpath, root confinement, argument vector, filtered environment, timeout, and network allowlist.
- **Enforcement owner:** Platform adapter.
- **Failure behavior:** Stop before syscall or process spawn.
- **Error codes:** `BOUNDARY_VIOLATION`, `AUTHORIZATION_DENIED`.

---

## 2. Protected Assets (Plan 10 Section 5)

virCA explicitly identifies and categorizes 11 protected asset classes:

1. **User Data:** User workspace files, proprietary source code, task inputs, and custom configurations.
2. **Source Code & Project Files:** Workspace source tree managed or modified by virCA workers.
3. **API Credentials & Secrets:** LLM provider API keys, tokens, session identifiers, and authentication credentials.
4. **Provider Configuration:** Endpoint URLs, model assignments, temperature parameters, and rate-limit settings.
5. **Tool Authorization:** Tool capability allowlists, active permission grants, and user approval confirmations.
6. **Execution Artifacts:** Intermediate compiler outputs, diffs, test summaries, and synthesized patch proposals.
7. **Task & Assignment Records:** Task lifecycle state history, delegation lineage, and operational contexts.
8. **Audit Logs:** Immutable, append-only security and operational audit records (`audit.log`).
9. **Persistent State:** Database files, JSON snapshots, recovery journals, and backup archives.
10. **Security Policy:** Access control rules, role definitions, capability mappings, and risk tiers.
11. **Runtime Integrity:** Node.js memory safety, process state, internal package contracts, and failure containment bounds.

---

## 3. Threat Actors (Plan 10 Section 5)

virCA models 10 distinct threat actors:

1. **Malicious User Input:** Adversarial prompt input designed to trigger unauthorized commands or trick the agent into exfiltrating data.
2. **Malicious / Compromised External Content:** Untrusted repositories, downloaded dependencies, remote web pages, or markdown documentation containing embedded attack vectors.
3. **Prompt Injection Embedded in Files:** Trojaned comments or documentation in inspected codebase files attempting to override system instructions.
4. **Compromised Provider Responses:** LLM provider responses containing hallucinations, corrupted structured schemas, or attacker-controlled payloads.
5. **Malicious / Corrupted Tool Output:** Subprocess outputs, compiler errors, or tool responses containing shell escape sequences or spoofed status messages.
6. **Unauthorized Worker or Agent:** A compromised, rogue, or buggy internal worker attempting to access resources or invoke tools outside its assigned scope.
7. **Compromised Dependency / Supply Chain:** Malicious npm packages or transitive dependencies attempting lifecycle script execution or credential theft.
8. **Local Process with Unauthorized Access:** Other Android applications or local desktop processes attempting to read virCA files on shared storage.
9. **Accidental Operator Error:** User accidentally executing destructive actions, specifying incorrect paths, or confirming dangerous operations.
10. **Corrupted Persistent Records:** Disk corruption, interrupted writes, or manual edits causing deserialization crashes or state bypass.

---

## 4. Threat Categories & Architectural Mitigations (Plan 10 Section 5)

| Threat Category | Potential Impact | Architectural Mitigations |
|---|---|---|
| **Privilege Escalation** | Worker executes tools reserved for higher tiers. | Deterministic capability verification at execution time; strict downward delegation subset rules; no self-escalation. |
| **Unauthorized File Access** | Worker reads/writes files outside project workspace. | `fs.realpathSync` path canonicalization; workspace confinement check; sensitive directory (`.git/`, `.env*`) write protection. |
| **Secret Disclosure** | API keys or tokens printed to logs or console. | Separation of secrets from config; recursive regex scrubbing engine across all loggers, errors, and CLI streams; DAC `0600` storage. |
| **Prompt Injection** | Attacker hijacks agent control flow via untrusted data. | Structural separation of system instructions and untrusted data; execution-time revalidation of all actions; proposal-only model execution. |
| **Data Exfiltration** | Sensitive local source code transmitted to external network. | Zero remote telemetry policy; network access restricted strictly to configured LLM provider endpoints; outbound request payload minimization. |
| **Tool Misuse** | Dangerous shell commands or destructive operations executed. | 4-tier risk classification; interactive human confirmation gates for `critical` and unapproved `high` tools; no shell string interpolation. |
| **Destructive Filesystem Actions** | Accidental mass deletion or overwriting of source files. | Write-ahead rollback journals; atomic file writing; file deletion classified as `critical` requiring human approval. |
| **Supply-Chain Compromise** | Malicious npm dependency executes arbitrary code. | Strict lockfile enforcement (`package-lock.json`); automated audit scans; isolation of provider SDKs; zero unnecessary dependencies. |
| **Malformed Provider Responses** | Corrupted LLM output causes runtime crash or logic flaws. | Runtime schema validation (`validateContractMetadata`, etc.); strict error normalization; fallback to supervisor without crashing process. |
| **Replay & Duplicate Execution** | Duplicate task execution causes double mutation. | Cryptographic idempotency keys (`IdempotencyKey`); replay protection registry; non-idempotent operations classified non-retryable. |
| **State Corruption** | Interrupted write leaves persisted database unreadable. | Atomic write patterns (`.tmp` file followed by rename); pre-restore safety snapshots; schema migration versioning; malformed record quarantine. |
| **Unsafe Recovery** | Recovery engine retries destructive actions automatically. | Recovery state machine requiring authorization; retry budget bounds; manual review terminal state when ambiguity arises. |
| **Audit Manipulation** | Compromised worker deletes or alters audit logs. | Separate audit logger component; append-only file storage; read-only access for execution workers. |
| **Denial of Service** | Infinite loops or runaway memory exhaustion. | RSS memory ceilings (450MB on 32-bit Termux, 1GB on 64-bit); command execution timeouts (default 30s); structured failure containment. |
| **Unauthorized Config Changes** | Subordinate alters system security policy or model routing. | Security policy owned canonically by `packages/security/`; configuration changes audited and restricted to authorized administrative principal. |

---

## 5. Threat Modeling Requirements (Plan 10 Section 5)

Every security-sensitive subsystem, provider adapter, tool, or departmental unit in virCA must document:
1. **Target Assets:** The specific assets accessed or manipulated.
2. **Trust Boundaries:** The exact boundaries crossed (A through H).
3. **Entry Points:** Exposed public interfaces, methods, or IPC channels.
4. **Required Capabilities:** Minimal capability tokens needed to execute.
5. **Identified Threat Scenarios:** Failure and adversarial exploit vectors.
6. **Preventive Controls:** Architectural controls preventing the exploit.
7. **Detection Controls:** Audit events and telemetry detecting an attempt.
8. **Recovery Controls:** Rollback, compensation, or quarantine mechanisms.
9. **Residual Risks:** Accepted platform or operational constraints.

Threat models must be re-evaluated and updated whenever a new tool, provider adapter, or platform target is introduced into virCA.

---

## 6. Cross-Plan Vocabulary Distinction (Plans 5, 7, 8, and 9)

Approved earlier plans remain unchanged. Their labels are contextual, not competing Plan 10 security authorities:

- Plan 9 defines five validation boundaries in `docs/contracts/api-and-boundaries.md` §2. Plan 10 defines eight security boundaries A–H in §1 of this document.
- Plan 5.22 defines four operational risk tiers in `docs/architecture/security-and-recoverability.md` §2. Plan 10 defines `low`, `medium`, `high`, and `critical` tool risks in `tools-and-sandbox.md` §1.
- Plans 7 and 8 define organizational and technical ownership. They do not add principals, departments, capabilities, or authorization engines.

## 7. Phase 0 Security Baseline Audit & Conflict Register (Plan 10 Section 38)

In accordance with Phase 0 requirements, the following baseline audit findings and conflict resolutions are formally registered:

| Audit Item | Baseline Finding | Conflict Resolution & Approved Decision |
|---|---|---|
| **Auth Policy Duplication** | Risk of individual departments creating isolated permission checks. | **Prohibited.** Exactly one canonical authorization engine located in `packages/security/`. |
| **Credential Storage on Mobile** | Android `/sdcard` shared storage does not enforce POSIX DAC permissions (`chmod` is a no-op). | **Mandatory Rule:** Credentials and audit logs must reside strictly in Termux private app directory (`$HOME/.virca/`, DAC `0600`). Never on `/sdcard`. |
| **Subprocess Shell Spawning** | Shell execution (`sh -c`) invites command injection via interpolation. | **Mandatory Rule:** Subprocess execution must pass explicit argument vectors (`string[]`) directly to `child_process.spawn()` without shell wrapping. |
| **Model Output Trust Confusion** | Risk of treating model response text as authenticated user commands. | **Mandatory Rule:** Model outputs are strictly classified as `provider-generated` untrusted data. They propose actions, but execution-time authorization is mandatory. |
| **Audit Log Failure Handling** | Audit logger failure could silently permit unlogged high-risk actions. | **Fail-Closed Rule:** If audit recording fails for a `high` or `critical` action, execution is immediately aborted with `SecurityError(AUDIT_WRITE_FAILED)`. |
