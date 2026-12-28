# virCA Security, Permission & Recovery Planning (Plan 10)

**Document Reference:** Task 10 / Plan 10  
**Status:** Approved Planning Baseline (Plan 10 Final)  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `vir primary.md`, `virCA-Plan-8-Final-Technical-Architecture.md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  
**Runtime Baseline:** Node.js 22+ | TypeScript 5.9+ | ESM (`NodeNext`) | Modular Monolith  
**Primary Target Platform:** Android Termux (ARM64 / ARM32) | **Tier-2 Platforms:** Linux, Windows, macOS  

---

## 1. Purpose & Scope (Plan 10 Sections 1 & 2)

Plan 10 defines virCA's comprehensive security architecture, authorization contracts, permission enforcement model, trust boundaries, credential and secret management, failure containment, resilience and recovery behavior, multi-platform security posture, and security verification strategy.

### Scope Summary
- **Included (Plan 10 §2):** Threat modeling, 8 security architecture boundaries (A–H), canonical principal identity, authentication service contract, authorization engine and default-deny policies, role vs. capability distinction, scoped permission grant lifecycle, 10-tier hierarchy delegation security, assignment security context, trust classification, prompt injection defenses, credential protection, filesystem containment, process and network mediation, tool risk tiers, human approval gates, data privacy classification, secure audit trail, security error taxonomy, failure containment, retry safety, idempotency and replay protection, 6-state recovery engine, rollback and compensation, backup/restore verification, migration safety, 7-step incident response lifecycle, dependency/supply-chain controls, platform-specific security limitations, package dependency rules, multi-boundary validation, and security test suites.
- **Excluded (Plan 10 §2):** Production third-party security certification, formal penetration-test certification, concrete external authentication-provider implementation, actual production credential provisioning, guaranteed immunity against novel zero-day attacks, and runtime verification of platform-specific kernel modules.

---

## 2. The 20 Core Security Principles (Plan 10 Section 3)

Every subsystem, package, tier, and workflow in virCA must strictly adhere to these 20 governing principles:

1. **Least Privilege:** Every principal, worker, tool, and subsystem is granted only the minimum capabilities required for its specific declared assignment scope.
2. **Deny by Default:** In the absence of an explicit positive authorization grant, access is strictly denied.
3. **Explicit Authorization:** Every consequential operation requires an unambiguous authorization check at execution time.
4. **Separation of Duties:** Operational roles (e.g. execution) and security evaluation (authorization, approval, audit) must not be performed by the same component.
5. **Trust-Boundary Validation:** All data crossing architectural boundaries must be rigorously validated against runtime schemas; types alone do not protect runtime.
6. **No Implicit Privilege Escalation:** Subordinate tiers, workers, or retries cannot expand their granted scope without explicit parental or user authorization.
7. **No Authorization Based Solely on Display Names:** Authorization binds exclusively to canonical, stable, branded identifiers (`PrincipalId`, `TaskId`, `AssignmentId`).
8. **No Secrets in Ordinary Logs:** Credentials, API tokens, and private keys must never appear in diagnostic logs, terminal stdout/stderr, or unencrypted error dumps.
9. **No Automatic Retry of Unsafe Operations:** Retries are strictly forbidden for non-idempotent, irreversible, or permission-denied actions.
10. **No Unvalidated External Output Becoming Trusted Instructions:** Model-generated outputs and tool responses are untrusted external data; they are never executed directly as instructions without mediation.
11. **No Direct Bypass of Orchestration Security:** Workers, tools, and CLI commands cannot bypass the central security authorization engine or supervisory hierarchy.
12. **No Silent Recovery That Conceals Data Loss:** Recovery workflows must record all compensation actions, partial completions, or data discards transparently.
13. **No Destructive Operation Without Safeguards:** Operations involving file deletion, overwrite, process termination, or network modification require risk-proportionate safeguards and approval gates.
14. **No Security Policy Defined Independently by Competing Packages:** Central security policy ownership resides solely in `packages/security/`; departments cannot invent divergent policies.
15. **No False Claims of Successful Recovery:** Recovery states require verifiable evidence; unsupported recovery claims must fail closed into manual review.
16. **Security Controls Must Remain Testable:** Every authorization rule, trust boundary, redaction filter, and recovery transition must have automated negative and regression tests.
17. **Platform-Specific Security Limitations Must Be Documented:** Hardware or OS sandbox constraints (such as Termux shared storage world-readability) must be explicitly recorded and mitigated.
18. **Authorization Checked at Execution Time:** Validating permissions at planning or assignment dispatch is insufficient; checks must re-occur immediately before side effects are executed.
19. **Security-Sensitive State Transitions Must Be Auditable:** Every permission grant, denial, approval, role change, and recovery state shift must be emitted to the tamper-evident audit log.
20. **Failure Must Not Automatically Increase Permissions:** An error, crash, timeout, or degraded state must fail closed and never broaden principal authority.

---

## 3. Security Package Ownership & Architecture (Plan 10 Sections 6, 34, 50)

In accordance with Plan 8 Technical Architecture and Plan 10 Section 6, the canonical owner of all security policies, contracts, authorization logic, and credential abstractions is:

`packages/security/`

### Recommended Package Directory Structure
```text
packages/security/
  src/
    index.ts
    contracts/
      principal.ts          # Principal and Identity contracts
      authorization.ts      # AuthorizationRequest, Result, Decision contracts
      capability.ts         # Capability catalog and Grant contracts
      policy.ts             # Policy engine evaluation contracts
      approval.ts           # Human confirmation gate contracts
      audit.ts              # SecurityAuditRecord and audit contracts
      security-event.ts     # Domain security events
      recovery.ts           # Recovery state machine and idempotency contracts
    identity/               # Principal resolution and authentication adapter interfaces
    authorization/          # Central authorization service and scope evaluators
    policy/                 # Deterministic policy rules and grant lifecycle
    capabilities/           # Capability registry and permission check algorithms
    secrets/                # Credential abstraction, store adapters, rotation
    redaction/             # Recursive secret scrubbing and pattern masking
    trust/                  # Trust classification and boundary elevation
    risk/                   # Tool and action risk classification registry
    audit/                  # Tamper-evident append-only audit logger
    recovery/               # Recovery engine, rollback journals, idempotency store
    validation/             # Multi-boundary runtime validator schemas
  tests/
```

### Architectural Dependency Invariants
- `packages/security/` depends only on `packages/contracts/` and `packages/core/`.
- `packages/security/` **must never** depend on CLI presentation, UI frameworks, or provider vendor SDKs (`@google/genai`, `@anthropic-ai/sdk`, `openai`).
- Application services and tools consume `packages/security/` interfaces; no package may bypass or duplicate security evaluation.
- No circular dependencies are permitted across packages.

---

## 4. Plan 10 Documentation Index

Plan 10 is documented across 13 modular, single-responsibility specifications:

| Document | Responsibility | Primary Plan 10 Sections |
|---|---|---|
| `boundaries-and-threat-model.md` | 8 Security Architecture Boundaries (A–H), Protected Assets, Threat Actors & Categories, Threat Modeling Requirements, Phase 0 Security Conflict Register | §§4, 5, 38 |
| `identity-and-auth.md` | Principal Contract, Branded Identifiers, Authentication Contract, Local Trust Model, Provider Key Separation | §§7, 8 |
| `authorization-and-rbac.md` | Authorization Contract, Default Deny, Roles vs. Capabilities Model, 21+ Canonical Capabilities, Scoped Permission Grants | §§9, 10, 11 |
| `delegation-and-assignments.md` | 10-Tier Hierarchy Delegation Security, Capability Subsetting, All 10 Departments, Assignment Security Context & Invariants | §§12, 13 |
| `trust-and-injection.md` | 6 Trust Classification Levels, Boundary Elevation Rules, Prompt Injection & Instruction-Confusion Defense Architecture | §§14, 15 |
| `secrets-and-privacy.md` | Secret Storage Boundaries (Termux DAC `0600` vs. `/sdcard`), In-Memory Isolation, 4-Tier Data Privacy, Automated Scrubbing Engine | §§16, 21 |
| `tools-and-sandbox.md` | Tool Risk Classification (4 Tiers), Interactive Human Approval Gates, Filesystem Canonicalization & Confinement, Subprocess Isolation | §§17, 18, 19, 20 |
| `provider-security.md` | Model Provider Security Boundary, Credential Isolation, Endpoint Whitelisting, Request Scoping, Response Validation & Scrubbing | §§4 (Boundary E), 44 |
| `audit-and-incidents.md` | Secure Logging & Tamper-Evident Audit Records, Normalized Security Error Contract (8 Categories), 7-Step Incident Response Lifecycle | §§22, 23, 31 |
| `recovery-and-resilience.md` | Failure Containment, Retry Safety Policy, Idempotency & Replay Protection, 6-State Recovery Engine, Rollback & Compensation, Backup/Restore, Migration Safety | §§24, 25, 26, 27, 28, 29, 30 |
| `platform-and-dependencies.md` | Multi-Platform Security (Termux, Linux, Windows, macOS), Dependency & Supply-Chain Controls, Package Dependency Architecture | §§32, 33, 34 |
| `testing-and-acceptance.md` | Multi-Boundary Validation Strategy (Boundaries A–G), Security Test Taxonomy (Unit, Contract, Integration, Negative, Regression), Implementation Phases 0–10, Definition of Done, Final Audit Checklist | §§35, 36, 37–49, 50, 51, 52, 53 |
| `traceability-matrix.md` | Exhaustive cross-reference mapping of all 53 Plan 10 sections to concrete documents, interfaces, invariant rules, and verification tests | §§1–53 |
