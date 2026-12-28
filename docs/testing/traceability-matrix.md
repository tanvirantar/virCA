# virCA Plan 11 Traceability Matrix

- **Status:** Approved Planning Baseline
- **Governing Plan:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`
- **Scope:** Complete 36-section traceability mapping each section of Plan 11 to its authoritative documentation anchor and verification test.

| Section | Title | Primary Documentation | Exact Anchor / Heading | Assertion Test Name | Status |
|---|---|---|---|---|---|
| **§1** | Purpose | `docs/testing/README.md` | `## 1. Purpose (Plan 11 Section 1)` | `Plan 11 - Section 1: Purpose and Verification Architecture` | Validated |
| **§2** | Scope & Boundaries | `docs/testing/README.md` | `## 2. Scope & Boundaries (Plan 11 Section 2)` | `Plan 11 - Section 2: Scope and Boundary Exclusions` | Validated |
| **§3** | Core Testing Principles | `docs/testing/README.md` | `## 3. Core Testing Principles (Plan 11 Section 3)` | `Plan 11 - Section 3: The 6 Core Testing Principles Invariant` | Validated |
| **§4** | Testing Architecture & Layers | `docs/testing/README.md` | `## 4. Testing Architecture & Verification Layers (Plan 11 Section 4)` | `Plan 11 - Section 4: Testing Architecture and Verification Layers` | Validated |
| **§5** | Test Ownership | `docs/testing/ownership-and-organization.md` | `## 1. Test Ownership Architecture (Plan 11 Section 5)` | `Plan 11 - Section 5: Test Ownership Architecture` | Validated |
| **§6** | Test Directory & Naming Conventions | `docs/testing/ownership-and-organization.md` | `## 2. Directory Structure & Naming Conventions (Plan 11 Section 6)` | `Plan 11 - Section 6: Test Directory Layout and Naming Conventions` | Validated |
| **§7** | Unit Testing | `docs/testing/test-levels.md` | `## 1. Unit Testing (Plan 11 Section 7)` | `Plan 11 - Section 7: Unit Testing Specification` | Validated |
| **§8** | Component Testing | `docs/testing/test-levels.md` | `## 2. Component Testing (Plan 11 Section 8)` | `Plan 11 - Section 8: Component Testing Specification` | Validated |
| **§9** | Contract Testing | `docs/testing/test-levels.md` | `## 3. Contract Testing (Plan 11 Section 9)` | `Plan 11 - Section 9: Contract Testing Specification` | Validated |
| **§10** | Worker Testing | `docs/testing/subsystem-verification.md` | `## 1. Worker Testing (Plan 11 Section 10)` | `Plan 11 - Section 10: Worker Testing Specification` | Validated |
| **§11** | Department & Hierarchy Workflow Testing | `docs/testing/subsystem-verification.md` | `## 2. Department & Organizational Workflow Testing (Plan 11 Section 11)` | `Plan 11 - Section 11: Department and Hierarchy Workflow Testing` | Validated |
| **§12** | Provider & Model Adapter Testing | `docs/testing/subsystem-verification.md` | `## 3. Provider & Model Adapter Testing (Plan 11 Section 12)` | `Plan 11 - Section 12: Provider and Model Adapter Testing` | Validated |
| **§13** | Tool Integration Testing | `docs/testing/subsystem-verification.md` | `## 4. Tool Integration Testing (Plan 11 Section 13)` | `Plan 11 - Section 13: Tool Integration Testing` | Validated |
| **§14** | Security Testing | `docs/testing/security-and-resilience-testing.md` | `## 1. Security Testing (Plan 11 Section 14)` | `Plan 11 - Section 14: Security Testing Specification` | Validated |
| **§15** | Failure, Retry & Recovery Testing | `docs/testing/security-and-resilience-testing.md` | `## 2. Failure, Retry & Recovery Testing (Plan 11 Section 15)` | `Plan 11 - Section 15: Failure, Retry and Recovery Testing` | Validated |
| **§16** | Persistence & Data Integrity Testing | `docs/testing/security-and-resilience-testing.md` | `## 3. Persistence & Data Integrity Testing (Plan 11 Section 16)` | `Plan 11 - Section 16: Persistence and Data Integrity Testing` | Validated |
| **§17** | System & End-to-End Testing | `docs/testing/test-levels.md` | `## 4. System & End-to-End Testing (Plan 11 Section 17)` | `Plan 11 - Section 17: System and End-to-End Testing` | Validated |
| **§18** | Acceptance Testing | `docs/testing/test-levels.md` | `## 5. Acceptance Testing (Plan 11 Section 18)` | `Plan 11 - Section 18: Acceptance Testing Specification` | Validated |
| **§19** | Static Analysis & Build Verification | `docs/testing/static-analysis-and-coverage.md` | `## 1. Static Analysis & Build Verification (Plan 11 Section 19)` | `Plan 11 - Section 19: Static Analysis and Build Verification` | Validated |
| **§20** | Coverage Policy | `docs/testing/static-analysis-and-coverage.md` | `## 2. Coverage Policy & Metrics (Plan 11 Section 20)` | `Plan 11 - Section 20: Coverage Policy and Metrics` | Validated |
| **§21** | Test Data & Fixtures | `docs/testing/fixtures-and-doubles.md` | `## 1. Test Data & Fixtures (Plan 11 Section 21)` | `Plan 11 - Section 21: Test Data and Fixtures Specification` | Validated |
| **§22** | Test Doubles Architecture | `docs/testing/fixtures-and-doubles.md` | `## 2. Test Doubles Architecture (Plan 11 Section 22)` | `Plan 11 - Section 22: Test Doubles Architecture` | Validated |
| **§23** | Time, Randomness & Concurrency | `docs/testing/fixtures-and-doubles.md` | `## 3. Time, Randomness & Concurrency (Plan 11 Section 23)` | `Plan 11 - Section 23: Time, Randomness and Concurrency Testing` | Validated |
| **§24** | Performance & Resource Testing | `docs/testing/platform-and-performance.md` | `## 2. Performance & Resource Testing (Plan 11 Section 24)` | `Plan 11 - Section 24: Performance and Resource Testing` | Validated |
| **§25** | Platform Compatibility Testing | `docs/testing/platform-and-performance.md` | `## 1. Platform Compatibility Testing (Plan 11 Section 25)` | `Plan 11 - Section 25: Platform Compatibility Testing` | Validated |
| **§26** | CI & Automated Quality Gates | `docs/testing/ci-and-execution-profiles.md` | `## 1. CI Pipeline & Automated Quality Gates (Plan 11 Section 26)` | `Plan 11 - Section 26: CI and Automated Quality Gates` | Validated |
| **§27** | Test Execution Profiles | `docs/testing/ci-and-execution-profiles.md` | `## 2. Test Execution Profiles (Plan 11 Section 27)` | `Plan 11 - Section 27: Test Execution Profiles Specification` | Validated |
| **§28** | Flaky Test Policy | `docs/testing/ci-and-execution-profiles.md` | `## 3. Flaky Test Governance & Quarantine Policy (Plan 11 Section 28)` | `Plan 11 - Section 28: Flaky Test Governance and Policy` | Validated |
| **§29** | Defect Classification | `docs/testing/defect-and-architecture-governance.md` | `## 1. Defect Classification & Severity Taxonomy (Plan 11 Section 29)` | `Plan 11 - Section 29: Defect Classification and Severity Taxonomy` | Validated |
| **§30** | Architecture Verification | `docs/testing/defect-and-architecture-governance.md` | `## 2. Architecture Verification & Anti-Drift Policy (Plan 11 Section 30)` | `Plan 11 - Section 30: Architecture Verification and Anti-Drift Policy` | Validated |
| **§31** | Verification Reports | `docs/testing/defect-and-architecture-governance.md` | `## 3. Verification Reports & Status Vocabulary (Plan 11 Section 31)` | `Plan 11 - Section 31: Verification Reports and Status Vocabulary` | Validated |
| **§32** | Release Acceptance Gates | `docs/testing/gates-and-acceptance.md` | `## 1. Release Acceptance Gates (Plan 11 Section 32)` | `Plan 11 - Section 32: Release Acceptance Gates (Gates A–H)` | Validated |
| **§33** | Definition of Done | `docs/testing/gates-and-acceptance.md` | `## 2. Definition of Done (Plan 11 Section 33)` | `Plan 11 - Section 33: Definition of Done (10 Criteria)` | Validated |
| **§34** | Implementation Phases | `docs/testing/gates-and-acceptance.md` | `## 3. Implementation Phases Roadmap (Plan 11 Section 34)` | `Plan 11 - Section 34: Implementation Phases Roadmap (Phases 1–10)` | Validated |
| **§35** | Audit Checklist | `docs/testing/gates-and-acceptance.md` | `## 4. Plan 11 Final Audit Checklist (Plan 11 Section 35)` | `Plan 11 - Section 35: Plan 11 Final Audit Checklist` | Validated |
| **§36** | Final Status | `docs/testing/gates-and-acceptance.md` | `## 5. Final Status (Plan 11 Section 36)` | `Plan 11 - Section 36: Final Status Distinction` | Validated |
