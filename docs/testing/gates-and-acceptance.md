# virCA — Release Acceptance Gates & Definition of Done (Plan 11)

- **Plan 11 Sections:** 32 (Release Acceptance Gates A–H), 33 (Definition of Done), 34 (Implementation Phases 1–10), 35 (Audit Checklist), 36 (Final Status)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Release Acceptance Gates (Plan 11 Section 32)

A virCA milestone or release candidate is eligible for formal acceptance only when all eight release gates (Gates A through H) are satisfied with recorded empirical evidence.

| Gate | Title | Acceptance Invariants & Required Evidence |
| :--- | :--- | :--- |
| **Gate A** | **Build & Static Quality** | Successful compilation (`npm run build`); zero TypeScript errors (`tsc --noEmit`); zero ESLint errors/warnings; 100% Prettier formatting compliance; zero illegal cross-package imports. |
| **Gate B** | **Canonical Contracts** | All Plan 9 schemas compile and validate; canonical prefix rules enforced; request/response envelopes conform; 100% contract test pass rate; zero unapproved breaking schema changes. |
| **Gate C** | **Functional Correctness** | All package-level unit and component tests pass; workflow orchestration verified; core user flows execute cleanly under deterministic mock adapters; zero regressions. |
| **Gate D** | **Security & Sandboxing** | All Plan 10 capability checks pass (22 capabilities); Boundaries A–H verified; zero secret leaks in logs, errors, or reports; prompt-injection test vectors neutralized; confirmation gates trigger on high/critical actions. |
| **Gate E** | **Failure & Recovery** | Fault injection tests pass; all 36 recovery state machine transitions verified; write-ahead rollback journals consistently restore state; non-retryable errors fail closed without retry loops. |
| **Gate F** | **Platform Compatibility** | Full test suite executed and passing on Android Termux (ARM64/ARM32) and Linux; memory watchdog asserts heap usage `< 450MB`; native addon independence confirmed. |
| **Gate G** | **Quality & Test Adequacy** | Coverage thresholds met (Statement >= 80%, Branch >= 70%, Critical Paths >= 90%); zero unquarantined flaky tests; full regression suite passing; mutation assertions verified. |
| **Gate H** | **Release & Governance** | Zero open Critical or High defects; migration and rollback plans documented; release artifacts SHA-256 hashed and verified; formal sign-off recorded by Quality (DH-07) and Security (DH-08). |

---

## 2. Definition of Done (Plan 11 Section 33)

An individual feature, worker, tool, or capability in virCA is considered implementation-complete and "Done" only when all of the following criteria are met:

1. **Traceable Requirements:** Feature is traceable to an approved Plan section and capability definition.
2. **Canonical Contracts:** Implements canonical Plan 9 request/response schemas and branded identifier types.
3. **Comprehensive Tests:** Accompanied by deterministic unit and component tests covering positive, negative, and boundary paths.
4. **Contract Verification:** Producer and consumer contract tests pass with 100% schema validation.
5. **Security Verification:** Validated against default-deny authorization, capability tokens, and automated secret scrubbing.
6. **Failure & Resilience:** Failure paths, timeout handling, cancellation signals, and resource cleanup are verified.
7. **Zero Static Violations:** Passes strict TypeScript typecheck, ESLint, and Prettier formatting without suppression comments.
8. **Documentation Updated:** Public APIs, contracts, error codes, and configuration parameters are documented in markdown.
9. **Regression Integration:** All new tests are committed to the regression suite and run cleanly in the standard test profile.
10. **Independent Sign-Off:** Formally reviewed and accepted by the independent Quality Department.

---

## 3. Implementation Phases Roadmap (Plan 11 Section 34)

Plan 11 outlines a structured, 10-phase sequence for rolling out the testing infrastructure as development advances into Task 12+:

- **Phase 1 — Test Foundation:** Test runner configuration (`node:test`), directory layout, naming standards, fixture loaders, and `FakeModelProvider` base class.
- **Phase 2 — Static Quality:** Automated CI scripts for `typecheck`, `lint`, `format:check`, and circular dependency detection.
- **Phase 3 — Contract Verification:** Complete schema validation suite covering all Plan 9 data contracts, envelopes, and prefixes.
- **Phase 4 — Package Testing:** Colocated unit and component test suites across `@virca/core`, `@virca/security`, `@virca/execution`, `@virca/models`, `@virca/tools`, and `@virca/platform`.
- **Phase 5 — Integration Verification:** Multi-package workflow orchestration, task lifecycle, and departmental delegation rollup verification.
- **Phase 6 — Security and Recovery:** Capability evaluator tests, prompt-injection suites, automated secret scrubbing, fault injection, and recovery state machines.
- **Phase 7 — System and Acceptance:** End-to-end CLI scenarios, user journey simulations, interactive confirmation gates, and cancellation tests.
- **Phase 8 — Platform Matrix:** Automated execution across Termux ARM64, 32-bit ARMv7, and Linux x64 with memory limit assertions.
- **Phase 9 — CI and Release Gates:** Automated quality gate scripts for PR, Main, and Release Candidate pipelines.
- **Phase 10 — Independent Audit:** Complete traceability audit, test adequacy review, and final release acceptance certification.

---

## 4. Plan 11 Final Audit Checklist (Plan 11 Section 35)

The following checklist governs the verification of Plan 11:

### Architecture
- [x] Plan 11 does not redefine Plans 9 or 10.
- [x] Testing remains a cross-cutting quality capability without becoming an isolated silo.
- [x] Department ownership remains intact across all 10 departments.
- [x] Quality verification is independently reviewable with veto authority.
- [x] Package boundaries are testable and decoupled from organizational hierarchy.

### Test Design
- [x] Unit tests are deterministic and free of network I/O.
- [x] Contract tests validate canonical schemas from Plan 9.
- [x] Integration tests cover critical package interactions.
- [x] System tests cover core user journeys offline.
- [x] Acceptance tests are traceable to documented requirements.

### Security
- [x] Authorization tests cover positive allow and negative deny paths across 22 capabilities.
- [x] Capability boundaries and downward subsetting are verified.
- [x] Automated secret scrubbing is tested across nested objects, arrays, and circular references.
- [x] Untrusted content and prompt-injection boundaries are tested.
- [x] Dangerous tool operations execute in temporary, disposable environments.

### Reliability
- [x] Retry safety and exponential backoff are tested; non-retryable errors fail closed.
- [x] Fault injection simulates network drops, process crashes, and resource limits.
- [x] Recovery state machine validates all 36 transitions (7 legal, 29 illegal).
- [x] Idempotency is verified against replay attacks.
- [x] Flaky tests are governed by strict triage, reproduction, and quarantine policies.

### Platform
- [x] Android Termux ARM64 is established as the primary target.
- [x] Android Termux 32-bit ARMv7 memory constraints (450MB) are actively verified.
- [x] Platform support claims require empirical execution evidence.
- [x] Native addon independence is maintained.

### Acceptance
- [x] Release acceptance gates (Gates A–H) are explicit and objective.
- [x] Coverage is treated as evidence of thoroughness, not proof of correctness.
- [x] Verification reports are machine-readable and cryptographically bound to commits.
- [x] Release acceptance is evidence-based and requires independent Quality sign-off.
- [x] BLOCKED, SKIPPED, and INCONCLUSIVE statuses are never treated as PASS.

---

## 5. Final Status (Plan 11 Section 36)

**Plan 11 — Testing, Verification & Acceptance Planning**  
**Status:** FINAL PLANNING BASELINE

This document establishes the approved testing, verification, quality-gate, and acceptance architecture for virCA. It is fully aligned with Plans 5, 8, 9, and 10.

It is an authoritative planning baseline. Runtime implementation of the complete application and advanced testing suites is deferred to Task 12+ per the virCA Master Plan (`vir primary.md`).
