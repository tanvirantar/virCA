# virCA Plan 10 Traceability Matrix

**Document Reference:** Task 10 / Plan 10 Sections 1–53  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `vir primary.md`  

---

## Plan 10 Authoritative Section-to-Document Traceability Matrix

This matrix establishes 100% complete, exhaustive traceability from each of the 53 sections of the authoritative specification `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md` to its implementation-ready document, exact subsection anchor heading, and test verification assertion in `test/security.test.ts`.

| Section | Title | Primary Document | Specific Subsection Heading Anchor | Verification Test Assertion (`test/security.test.ts`) |
|---|---|---|---|---|
| **§1** | Purpose | `README.md` | `## 1. Purpose & Scope (Plan 10 Sections 1 & 2)` | `Plan 10 - Section 1: Purpose and Non-Bypass Architecture` |
| **§2** | Scope | `README.md` | `### Scope Summary` | `Plan 10 - Section 2: Scope and Boundary Exclusions` |
| **§3** | Security Principles | `README.md` | `## 2. The 20 Core Security Principles (Plan 10 Section 3)` | `Plan 10 - Section 3: The 20 Core Security Principles Invariant` |
| **§4** | Security Architecture Boundaries | `boundaries-and-threat-model.md` | `## 1. Security Architecture Boundaries (Plan 10 Section 4)` | `Plan 10 - Section 4: Eight Architectural Security Boundaries (A–H)` |
| **§5** | Threat Model | `boundaries-and-threat-model.md` | `## 2. Protected Assets (Plan 10 Section 5)` | `Plan 10 - Section 5: Threat Model (Assets, Actors, Categories)` |
| **§6** | Security Package Ownership | `platform-and-dependencies.md` | `## 3. Package API & Architecture Dependency Rules (Plan 10 Sections 6 & 34)` | `Plan 10 - Section 6: Security Package Ownership and Architecture` |
| **§7** | Principal Contract | `identity-and-auth.md` | `## 1. Principal Contract (Plan 10 Section 7)` | `Plan 10 - Section 7: Principal Contract and Stable Identifiers` |
| **§8** | Authentication Contract | `identity-and-auth.md` | `## 2. Authentication Contract (Plan 10 Section 8)` | `Plan 10 - Section 8: Authentication Contract and Credential Handling` |
| **§9** | Authorization Contract | `authorization-and-rbac.md` | `## 1. Authorization Contract (Plan 10 Section 9)` | `Plan 10 - Section 9: Authorization Contract and Default-Deny Engine` |
| **§10** | Role and Capability Model | `authorization-and-rbac.md` | `## 2. Role and Capability Model (Plan 10 Section 10)` | `Plan 10 - Section 10: Role and Capability Model (22 Canonical Capabilities)` |
| **§11** | Scoped Permission Grants | `authorization-and-rbac.md` | `## 3. Scoped Permission Grants (Plan 10 Section 11)` | `Plan 10 - Section 11: Scoped Permission Grants and Bounded Authority` |
| **§12** | Organizational Delegation Security | `delegation-and-assignments.md` | `## 1. 10-Tier Organizational Delegation Security (Plan 10 Section 12)` | `Plan 10 - Section 12: 10-Tier Organizational Delegation Security` |
| **§13** | Assignment Security | `delegation-and-assignments.md` | `## 2. Assignment Security Context (Plan 10 Section 13)` | `Plan 10 - Section 13: Assignment Security Context Specification` |
| **§14** | Trust Classification | `trust-and-injection.md` | `## 1. Trust Classification Model (Plan 10 Section 14)` | `Plan 10 - Section 14: Trust Classification Model (6 Tiers)` |
| **§15** | Prompt Injection and Instruction Security | `trust-and-injection.md` | `## 2. Prompt Injection & Instruction-Confusion Defense (Plan 10 Section 15)` | `Plan 10 - Section 15: Prompt Injection and Instruction Security` |
| **§16** | Secret Management | `secrets-and-privacy.md` | `## 1. Secret Management Architecture (Plan 10 Section 16)` | `Plan 10 - Section 16: Secret Management and Storage Boundaries` |
| **§17** | Filesystem Security | `tools-and-sandbox.md` | `## 3. Filesystem Sandboxing & Path Containment (Plan 10 Section 17)` | `Plan 10 - Section 17: Filesystem Sandboxing and Path Containment` |
| **§18** | Network and Process Security | `tools-and-sandbox.md` | `## 4. Network & Subprocess Sandboxing (Plan 10 Section 18)` | `Plan 10 - Section 18: Network and Subprocess Sandboxing` |
| **§19** | Tool Risk Classification | `tools-and-sandbox.md` | `## 1. Tool Risk Classification Model (Plan 10 Section 19)` | `Plan 10 - Section 19: Tool Risk Classification (4 Tiers)` |
| **§20** | Approval and Confirmation | `tools-and-sandbox.md` | `## 2. Security Approval & Confirmation Contract (Plan 10 Section 20)` | `Plan 10 - Section 20: Security Approval and Confirmation Contract` |
| **§21** | Data Privacy and Classification | `secrets-and-privacy.md` | `## 2. Data Privacy & Classification Model (Plan 10 Section 21)` | `Plan 10 - Section 21: Data Privacy and Automated Secret Scrubbing` |
| **§22** | Secure Logging and Audit | `audit-and-incidents.md` | `## 1. Secure Logging & Audit Records (Plan 10 Section 22)` | `Plan 10 - Section 22: Secure Logging and Audit Trail` |
| **§23** | Security Error Contract | `audit-and-incidents.md` | `## 2. Security Error Contract & Taxonomy (Plan 10 Section 23)` | `Plan 10 - Section 23: Security Error Contract and Taxonomy (8 Categories)` |
| **§24** | Failure Containment | `recovery-and-resilience.md` | `## 1. Failure Containment Architecture (Plan 10 Section 24)` | `Plan 10 - Section 24: Failure Containment and Resource Ceilings` |
| **§25** | Retry Safety | `recovery-and-resilience.md` | `## 2. Retry Safety & Policy (Plan 10 Section 25)` | `Plan 10 - Section 25: Retry Safety Policy and Non-Retryable Errors` |
| **§26** | Idempotency and Replay Protection | `recovery-and-resilience.md` | `## 3. Idempotency & Replay Protection (Plan 10 Section 26)` | `Plan 10 - Section 26: Idempotency and Replay Protection` |
| **§27** | Recovery State Model | `recovery-and-resilience.md` | `## 4. Recovery State Machine (Plan 10 Section 27)` | `Plan 10 - Section 27: Recovery State Machine (6 States & 36 Transitions)` |
| **§28** | Rollback and Compensation | `recovery-and-resilience.md` | `## 5. Rollback & Compensation Model (Plan 10 Section 28)` | `Plan 10 - Section 28: Rollback and Compensation Model (4 Categories)` |
| **§29** | Backup and Restore | `recovery-and-resilience.md` | `## 6. Backup, Restore & Migration Security (Plan 10 Sections 29 & 30)` | `Plan 10 - Section 29: Backup and Restore Security` |
| **§30** | Migration Security | `recovery-and-resilience.md` | `### Migration Security Rules` | `Plan 10 - Section 30: Migration Security and Record Quarantine` |
| **§31** | Incident Handling | `audit-and-incidents.md` | `## 3. Security Incident Handling Lifecycle (Plan 10 Section 31)` | `Plan 10 - Section 31: Security Incident Handling Lifecycle (7 Phases)` |
| **§32** | Dependency and Supply-Chain Security | `platform-and-dependencies.md` | `## 2. Dependency & Supply-Chain Security (Plan 10 Section 32)` | `Plan 10 - Section 32: Dependency and Supply-Chain Security` |
| **§33** | Platform Security | `platform-and-dependencies.md` | `## 1. Multi-Platform Security Posture (Plan 10 Section 33)` | `Plan 10 - Section 33: Multi-Platform Security Posture (Termux DAC)` |
| **§34** | Package API and Dependency Rules | `platform-and-dependencies.md` | `## 3. Package API & Architecture Dependency Rules (Plan 10 Sections 6 & 34)` | `Plan 10 - Section 34: Package API and Architecture Dependency Rules` |
| **§35** | Security Validation Strategy | `testing-and-acceptance.md` | `## 1. Multi-Boundary Security Validation Strategy (Plan 10 Section 35)` | `Plan 10 - Section 35: Multi-Boundary Security Validation Strategy` |
| **§36** | Security Testing | `testing-and-acceptance.md` | `## 2. Security Testing Taxonomy (Plan 10 Section 36)` | `Plan 10 - Section 36: Security Testing Taxonomy` |
| **§37** | Implementation Strategy | `testing-and-acceptance.md` | `## 3. Implementation Roadmap: Phases 0–10 (Plan 10 Sections 37–49)` | `Plan 10 - Section 37: Implementation Strategy` |
| **§38** | Phase 0 — Security Baseline Audit | `boundaries-and-threat-model.md` | `## 7. Phase 0 Security Baseline Audit & Conflict Register (Plan 10 Section 38)` | `Plan 10 - Section 38: Phase 0 Security Baseline Audit & Conflict Register` |
| **§39** | Phase 1 — Security Contracts | `testing-and-acceptance.md` | `Phase 1 — Security Contracts (§39)` | `Plan 10 - Section 39: Phase 1 Security Contracts Roadmap` |
| **§40** | Phase 2 — Authentication and Authorization | `testing-and-acceptance.md` | `Phase 2 — Auth & Authorization (§40)` | `Plan 10 - Section 40: Phase 2 Authentication and Authorization Roadmap` |
| **§41** | Phase 3 — Delegation and Execution Security | `testing-and-acceptance.md` | `Phase 3 — Delegation Security (§41)` | `Plan 10 - Section 41: Phase 3 Delegation and Execution Security Roadmap` |
| **§42** | Phase 4 — Secrets and Trust Boundaries | `testing-and-acceptance.md` | `Phase 4 — Secrets & Trust (§42)` | `Plan 10 - Section 42: Phase 4 Secrets and Trust Boundaries Roadmap` |
| **§43** | Phase 5 — Tool and Filesystem Security | `testing-and-acceptance.md` | `Phase 5 — Tools & Sandboxing (§43)` | `Plan 10 - Section 43: Phase 5 Tool and Filesystem Security Roadmap` |
| **§44** | Phase 6 — Provider Security | `provider-security.md` | `## 2. Provider Credential Isolation (Plan 10 Section 44)` | `Plan 10 - Section 44: Phase 6 Provider Security Specifications` |
| **§45** | Phase 7 — Recovery Foundation | `testing-and-acceptance.md` | `Phase 7 — Recovery Foundation (§45)` | `Plan 10 - Section 45: Phase 7 Recovery Foundation Roadmap` |
| **§46** | Phase 8 — Audit and Incident Handling | `testing-and-acceptance.md` | `Phase 8 — Audit & Incidents (§46)` | `Plan 10 - Section 46: Phase 8 Audit and Incident Handling Roadmap` |
| **§47** | Phase 9 — Platform Security | `testing-and-acceptance.md` | `Phase 9 — Platform Hardening (§47)` | `Plan 10 - Section 47: Phase 9 Platform Security Roadmap` |
| **§48** | Phase 10 — Quality and Security Acceptance | `testing-and-acceptance.md` | `Phase 10 — Acceptance Gate (§48)` | `Plan 10 - Section 48: Phase 10 Quality and Security Acceptance Roadmap` |
| **§49** | Recommended Implementation Order | `testing-and-acceptance.md` | `### Phase Summary & Mandatory Gates` | `Plan 10 - Section 49: Recommended Implementation Order Roadmap` |
| **§50** | Ownership and Conflict Prevention | `testing-and-acceptance.md` | `## 4. Ownership & Conflict Prevention Rules (Plan 10 Section 50)` | `Plan 10 - Section 50: Ownership and Conflict Prevention Rules` |
| **§51** | Security Definition of Done | `testing-and-acceptance.md` | `## 5. Security Definition of Done (Plan 10 Section 51)` | `Plan 10 - Section 51: Security Definition of Done (19 Criteria)` |
| **§52** | Final Audit Checklist | `testing-and-acceptance.md` | `### Final Audit Checklist (Plan 10 Section 52)` | `Plan 10 - Section 52: Final Audit Checklist` |
| **§53** | Final Status | `testing-and-acceptance.md` | `### Status Distinction (Plan 10 Section 53)` | `Plan 10 - Section 53: Final Status Distinction` |
