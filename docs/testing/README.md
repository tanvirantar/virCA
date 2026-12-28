# virCA — Plan 11: Testing, Verification & Acceptance Planning

- **Status:** FINAL PLANNING BASELINE
- **Plan:** 11
- **Project:** virCA — VIR Code Agent
- **Runtime:** Node.js 22+
- **Language:** TypeScript (Strict)
- **Module System:** ESM (`NodeNext`)
- **Architecture:** Modular Monolith
- **Primary Platform:** Android Termux (ARM64 / ARM32)
- **Future Platforms:** Linux, Windows, macOS
- **Architecture Baselines:** Plans 5.01–5.25
- **Contract Baseline:** Plan 9 — Data Schemas, API & Communication Contracts
- **Security Baseline:** Plan 10 — Security, Permission & Recovery Planning
- **Implementation Status:** Planning baseline complete; runtime implementation deferred to Task 12+.

---

## 1. Purpose (Plan 11 Section 1)

Plan 11 defines the complete testing, verification, quality-gate, and acceptance architecture for virCA. Its purpose is to ensure that virCA can be implemented incrementally while maintaining:
- Correct observable behavior
- Contract compatibility across packages
- Architectural consistency and boundary integrity
- Strict security invariants and default-deny protection
- Failure containment and verifiable recovery correctness
- Resource and platform compatibility (specifically mobile Termux environments)
- Deterministic, reproducible offline verification
- Reliable, evidence-based release acceptance

Plan 11 establishes how virCA proves that its implementation conforms to approved architecture and contracts. It does not implement the application itself.

---

## 2. Scope & Boundaries (Plan 11 Section 2)

Plan 11 owns:
1. Testing architecture and verification layers
2. Test categories, boundaries, and ownership
3. Test directory and naming conventions
4. Deterministic fixtures and controlled test doubles
5. Unit, component, contract, integration, system, and acceptance testing
6. Worker, department workflow, and organizational hierarchy verification
7. Provider, model adapter, and tool integration testing
8. Security, prompt injection, and permission verification
9. Failure containment, retry safety, idempotency, and recovery verification
10. Persistence, migration, and data integrity verification
11. Platform compatibility and resource ceiling verification (Termux ARM64/ARM32)
12. CI quality gates, test execution profiles, and flaky test governance
13. Defect severity classification and verification reports
14. Release acceptance gates (Gates A–H) and Definition of Done (DoD)

Plan 11 does not redefine:
- Organizational hierarchy (owned by Plans 5.02, 5.15, 7)
- Data schemas and communication contracts (owned by Plan 9)
- Security policies, RBAC capabilities, and threat models (owned by Plan 10)
- Runtime execution implementations (deferred to Task 12+)

---

## 3. Core Testing Principles (Plan 11 Section 3)

The virCA testing architecture is governed by six fundamental principles:

1. **Verification Before Acceptance (§3.1):** A component is never accepted merely because it exists or appears to work. Acceptance strictly requires empirical test evidence.
2. **Deterministic by Default (§3.2):** Tests must produce 100% predictable outcomes using controlled dependencies, isolated fixtures, fake clocks, seeded identifiers, and offline fake external services.
3. **Test Behavior, Not Private Implementation (§3.3):** Tests validate observable contracts, public interfaces, and domain invariants. Internal implementation mechanics are not asserted unless they represent an essential invariant.
4. **Fail Closed for Critical Security Checks (§3.4):** Authorization, permission validation, secret redaction, and boundary tests must never treat missing verification or unhandled branches as successful verification.
5. **Independent Verification (§3.5):** The Quality Department (Department 07) operates independently from implementing departments and has final rejection authority. Quality never modifies code under test to force a pass.
6. **No False Certification (§3.6):** Passing a local test suite does not imply production readiness, security certification, cross-platform compatibility, or architectural compliance without explicit evidence.

---

## 4. Testing Architecture & Verification Layers (Plan 11 Section 4)

Testing is a cross-cutting quality capability; it does not introduce an additional organizational department. The Quality Department coordinates independent acceptance while individual departments remain responsible for unit and component tests within their boundaries.

### 4.1 Verification Layers

| Layer | Primary Purpose | Scope & Dependencies |
| :--- | :--- | :--- |
| **Static Verification** | Type safety, linting, formatting, dependency rules | `tsc`, `eslint`, `prettier`, import boundary checks |
| **Unit Tests** | Isolated deterministic component behavior | Single function, class, or state machine; zero I/O |
| **Component Tests** | Package-level behavior with controlled dependencies | Package public API; in-memory repositories & fakes |
| **Contract Tests** | Conformance to Plan 9 canonical contracts | Schemas, envelopes, serialization, boundary invariants |
| **Integration Tests** | Interaction between real internal packages | Multi-package flows, event dispatch, workflow orchestration |
| **Security Tests** | Authorization, isolation, secrets, threat controls | 22 capabilities, 8 boundaries, secret scrubbing, injection |
| **Recovery Tests** | Failure containment, retry, rollback, restore | 6 recovery states, 36 transitions, journal rollback |
| **System Tests** | End-to-end application behavior | Full internal pipeline using deterministic mock adapters |
| **Acceptance Tests** | User-visible requirements and release criteria | User requests, CLI flows, interactive confirmation gates |
| **Platform Tests** | Runtime behavior on supported platforms | Android Termux (ARM64/ARM32), Linux, Node.js 22+ |
| **Performance Tests**| Latency, resource usage, memory ceilings | 450MB Termux memory limits, CPU bounds, cleanup checks |
| **Regression Tests** | Prevent previously resolved defects from returning | Bug reproduction cases and defect validation |

### 4.2 Testing Pyramid

virCA balances thoroughness with rapid feedback:
- **Broad Base:** Many fast, deterministic unit and component tests.
- **Robust Middle:** Strict contract tests and focused integration suites.
- **Lean Top:** Targeted end-to-end user journey tests and platform compatibility suites.
- **Priority:** Assertion depth, boundary coverage, determinism, and risk mitigation take precedence over arbitrary test counts.

---

## 5. Documentation Directory Map

The Plan 11 specification is organized into focused documents under `docs/testing/`:

1. [`README.md`](./README.md) — Purpose, scope, core principles, verification layers (§1–§4)
2. [`ownership-and-organization.md`](./ownership-and-organization.md) — Department ownership, directory conventions, file naming (§5–§6)
3. [`test-levels.md`](./test-levels.md) — Unit, component, contract, system, and acceptance testing (§7–§9, §17–§18)
4. [`subsystem-verification.md`](./subsystem-verification.md) — Worker, department workflow, provider adapter, tool testing (§10–§13)
5. [`security-and-resilience-testing.md`](./security-and-resilience-testing.md) — Security, failure injection, retry, recovery, persistence (§14–§16)
6. [`fixtures-and-doubles.md`](./fixtures-and-doubles.md) — Test fixtures, test doubles, time/randomness/concurrency (§21–§23)
7. [`static-analysis-and-coverage.md`](./static-analysis-and-coverage.md) — Static checks, strictness, dependency rules, coverage policy (§19–§20)
8. [`platform-and-performance.md`](./platform-and-performance.md) — Platform matrix (Termux focus), performance, resource limits (§24–§25)
9. [`ci-and-execution-profiles.md`](./ci-and-execution-profiles.md) — CI quality gates, execution profiles, flaky test governance (§26–§28)
10. [`defect-and-architecture-governance.md`](./defect-and-architecture-governance.md) — Defect severity, architecture verification, reports (§29–§31)
11. [`gates-and-acceptance.md`](./gates-and-acceptance.md) — Release gates A–H, Definition of Done, 10 implementation phases (§32–§34)
12. [`traceability-matrix.md`](./traceability-matrix.md) — Authoritative 36-row matrix mapping Plan 11 §§1–36 to anchors and tests
