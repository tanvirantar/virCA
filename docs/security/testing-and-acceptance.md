# virCA Security Validation, Testing & Acceptance Gates (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 35, 36, 37–53  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `vir primary.md`  

---

## 1. Multi-Boundary Security Validation Strategy (Plan 10 Section 35)

virCA mandates runtime validation at every critical trust boundary crossing:

| Boundary | Validation Focus | Authoritative Checks & Assertions |
|---|---|---|
| **Boundary A — Authentication** | Principal & Credentials | Principal exists; ID prefix matches type; credential reference format valid; token not expired; attributes sanitized. |
| **Boundary B — Authorization** | Action & Policy | Action has explicit capability mapping; principal holds active grant; target resource within grant scope; context risk assessed. |
| **Boundary C — Delegation** | Hierarchy & Subsetting | Delegated capabilities are a strict subset of delegator capabilities; direct child tier only; constraints preserved; deadline valid. |
| **Boundary D — Tool Invocation** | Execution Risk & Input | Input parameters adhere to tool schema; risk tier assessed; human confirmation verified for high/critical; idempotency evaluated. |
| **Boundary E — Provider Invocation** | Network & Content | HTTPS allowlist matched; prompt scrubbed of secrets; timeout registered; response validated against schema; errors normalized. |
| **Boundary F — Persistence** | Integrity & Versioning | Schema version recognized; record checksum verified; POSIX DAC permissions checked; unknown fields handled per policy. |
| **Boundary G — Recovery** | Safety & Evidence | Recovery initiator authorized; retry budget remains; source state valid; rollback snapshots preserved; restoration verified. |

---

## 2. Security Testing Taxonomy (Plan 10 Section 36)

virCA defines five distinct categories of automated security tests:

### 1. Unit Tests
- Deterministic policy engine evaluation (allow vs. deny).
- Capability string parsing and prefix matching.
- Exact resource scope matching (exact match, prefix, directory globs).
- Grant lifecycle state transitions, expiration checks, and immediate revocation.
- Automated secret scrubbing pattern matching against diverse API key formats.
- Trust level transitions and elevation prevention.
- Recovery state machine transitions and retry budget counters.

### 2. Contract Tests
- TypeScript interface compile-time conformance across `packages/security/src/contracts/`.
- Runtime schema validation for `Principal`, `AuthorizationRequest`, `AuthorizationResult`, `PermissionGrant`, `SecurityApproval`, `SecurityAuditRecord`, and `SecurityError`.
- Public export invariants ensuring no vendor SDK types escape package boundaries.

### 3. Integration Tests
- End-to-end 10-tier delegation flow: `USER → CEO → COO → DH → UL → TL → Worker`.
- Cross-department access denial between `dept_engineering` and `dept_security`.
- Realtime worker execution authorization interception.
- Full cycle: file edit -> write-ahead rollback creation -> error injection -> atomic rollback verification.
- Audit log emission and SHA-256 hash chaining verification.

### 4. Negative Tests (Adversarial Exploit Scenarios)
- **Privilege Escalation:** Subordinate worker attempting to invoke ungranted tools or self-issue permission grants.
- **Path Traversal:** Filenames containing `../../etc/passwd`, null bytes, or escaping symlink targets.
- **Prompt Injection:** Adversarial instructions embedded in retrieved files attempting to override system behavior.
- **Secret Leakage:** Error messages containing simulated API keys triggering redaction fail-safes.
- **Replay Attack:** Duplicate submission of mutative operations with conflicting payloads.
- **Corrupted Backup:** Attempting to restore a backup archive with mismatched SHA-256 checksums or forged signatures.

### 5. Security Regression Tests
- Every confirmed vulnerability or bug report must produce a regression test fixture before closure.

---

## 3. Implementation Roadmap: Phases 0–10 (Plan 10 Sections 37–49)

Implementation proceeds strictly in dependency order; no skipping of phases is permitted:

```text
Phase 0: Baseline Audit & Conflict Register
    │
Phase 1: Security Contracts & Runtime Schemas
    │
Phase 2: Identity & Central Authorization Engine
    │
Phase 3: 10-Tier Delegation & Execution Security
    │
Phase 4: Secrets, Redaction & Trust Boundaries
    │
Phase 5: Tool Risk Registry, Filesystem & Subprocess Sandboxing
    │
Phase 6: Model Provider Security Boundary
    │
Phase 7: Recovery Engine, Rollback & Idempotency
    │
Phase 8: Tamper-Evident Audit & Incident Lifecycle
    │
Phase 9: Multi-Platform (Termux DAC & Mobile) Hardening
    │
Phase 10: Quality Verification & Security Acceptance Gate
```

### Phase Summary & Mandatory Gates
- **Phase 0 — Security Baseline Audit (§38):** Identify all trust boundaries, audit existing code, create threat register. *Gate:* All architectural conflicts reconciled.
- **Phase 1 — Security Contracts (§39):** Implement `packages/security/src/contracts/`. *Gate:* Types compile, schemas validate, zero vendor SDK leakage.
- **Phase 2 — Auth & Authorization (§40):** Central authorization engine and default-deny policies. *Gate:* Default-deny passes; unauthorized requests fail.
- **Phase 3 — Delegation Security (§41):** 10-tier hierarchy and capability subsetting. *Gate:* Delegation cannot escalate authority; skip/reverse rejected.
- **Phase 4 — Secrets & Trust (§42):** Secret references, DAC 0600 storage, scrubbing engine, prompt injection defenses. *Gate:* Zero secrets in logs; model outputs proposal-only.
- **Phase 5 — Tools & Sandboxing (§43):** Tool risk registry, approval gates, realpath confinement, subprocess arg vectors. *Gate:* Traversal blocked; critical actions require approval.
- **Phase 6 — Provider Security (§44):** Endpoint whitelisting, credential isolation, response parsing, error normalization. *Governing Specification:* `docs/security/provider-security.md`. *Gate:* Provider failures fail closed without leaking keys.
- **Phase 7 — Recovery Foundation (§45):** Idempotency store, write-ahead rollback journals, 6-state recovery engine, backup integrity. *Gate:* Unsafe retries rejected; rollbacks verified.
- **Phase 8 — Audit & Incidents (§46):** Tamper-evident hash-chained audit logging, security error taxonomy, 7-step incident response runbook. *Gate:* Auditing fail-closed for high-risk actions.
- **Phase 9 — Platform Hardening (§47):** Android Termux POSIX DAC enforcement, memory ceiling guards, platform limitations documented. *Gate:* Termux compatibility verified.
- **Phase 10 — Acceptance Gate (§48):** Full test suite execution, regression suite, documentation audit. *Gate:* 100% security tests passing.

---

## 4. Ownership & Conflict Prevention Rules (Plan 10 Section 50)

1. **One Canonical Owner:** All authorization rules, capability registries, and security policy engines belong exclusively to `packages/security/`.
2. **No Departmental Duplication:** Individual departments (`dept_engineering`, `dept_models`) are strictly forbidden from implementing isolated or divergent authorization engines.
3. **No Worker Self-Definition:** Workers cannot define or alter capability semantics.
4. **Provider Neutrality:** Security interfaces must never depend on vendor-specific model implementations.
5. **Recovery Subordination:** Recovery workflows cannot bypass authorization; recovery operations require explicit capability grants.

---

## 5. Security Definition of Done (Plan 10 Section 51)

Plan 10 is considered complete when all 19 verification requirements are satisfied:

1. [x] Principal contracts defined with stable branded IDs and non-authoritative display names.
2. [x] Authentication boundary and local trust posture specified.
3. [x] Authorization contract centrally defined with default-deny and fail-closed rules.
4. [x] Role vs. Capability distinction established with 21+ canonical capabilities.
5. [x] Scoped permission grant lifecycle and expiration rules documented.
6. [x] 10-tier delegation hierarchy and capability subsetting enforcement designed.
7. [x] Assignment security context with mandatory security metadata defined.
8. [x] Trust classification model with 6 distinct trust tiers established.
9. [x] Prompt injection defense architecture with proposal-only model execution designed.
10. [x] Secret management with Termux DAC `0600` vs. `/sdcard` storage boundaries specified.
11. [x] Automated secret scrubbing engine with recursive masking patterns designed.
12. [x] Tool risk classification (4 tiers) and human confirmation gates defined.
13. [x] Filesystem path canonicalization (`fs.realpathSync`) and workspace confinement designed.
14. [x] Subprocess sandboxing (no shell interpolation, timeout/SIGKILL) specified.
15. [x] Model provider boundary security, endpoint whitelisting, and error normalization designed.
16. [x] Tamper-evident audit logging and normalized security error taxonomy established.
17. [x] 6-state recovery engine, retry safety policy, and idempotency protection designed.
18. [x] 7-step incident response lifecycle and runbook specified.
19. [x] Multi-platform security posture (Termux, Linux, Windows, macOS) explicitly documented.

---

## 6. Final Audit Checklist & Status Distinction (Plan 10 Sections 52 & 53)

### Final Audit Checklist (Plan 10 Section 52)
- **Architecture:** Modular Monolith preserved; `packages/security/` canonical ownership established; zero circular dependencies; provider neutrality maintained.
- **Identity & Authorization:** Principal contract specified; authentication interface defined; default-deny policy established; capability catalog documented; delegation subsetting enforced.
- **Trust & Secrets:** 6-tier trust classification established; prompt injection defense specified; secret storage boundaries documented; automated redaction designed.
- **Tools & Sandboxing:** Tool risk tiers defined; human confirmation gates established; realpath path sanitization designed; subprocess controls specified.
- **Recovery:** Retry safety policy documented; idempotency keys specified; 6-state recovery machine established; rollback journals defined; backup integrity specified.
- **Audit & Incidents:** Audit record schema specified; 7-step incident lifecycle defined; security test taxonomy documented.

### Status Distinction (Plan 10 Section 53)
- **Planning Baseline:** **FINAL & APPROVED**.
- **Implementation Status:** In accordance with the project sequence established in `vir primary.md`, Plans 1–11 constitute the preparatory and planning phase. Actual implementation of `packages/security/` and runtime coding will take place during Task 12 (Actual Coding) and Task 13 (System-by-System Implementation).
- **Runtime Security:** Not certified by this document; requires physical execution in Task 13–15.
