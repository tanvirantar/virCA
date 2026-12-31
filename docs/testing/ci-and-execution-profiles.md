# virCA — CI Quality Gates, Profiles & Flaky Test Governance (Plan 11)

- **Plan 11 Sections:** 26 (CI & Automated Quality Gates), 27 (Test Execution Profiles), 28 (Flaky Test Policy)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. CI Pipeline & Automated Quality Gates (Plan 11 Section 26)

virCA enforces an automated multi-stage quality pipeline that prevents broken contracts, security vulnerabilities, and platform regressions from entering the codebase.

### 1.1 Pull Request (PR) Gate (§26.1)
The PR gate must execute quickly (under 3 minutes) on every incoming change:
1. **Repository & Config Validation:** Manifest check, npm workspace integrity.
2. **Formatting Check:** `npm run format:check` (`prettier --check .`).
3. **Linter Check:** `npm run lint` (`eslint .`).
4. **Static Typecheck:** `npm run typecheck` (`tsc --noEmit`).
5. **Architecture Invariant Tests:** Circular dependency and boundary checks (`architecture.test.ts`).
6. **Unit & Component Tests:** Fast, isolated unit tests (`core.test.ts`).
7. **Contract Tests:** Canonical schema and prefix validation (`contracts.test.ts`).
8. **Security Regression Tests:** Capability and secret redaction checks (`security.test.ts`).
9. **Build Verification:** Successful compilation of all packages (`npm run build`).

### 1.2 Main Branch Gate (§26.2)
Executes upon merge to the `main` branch:
- All checks from the PR Gate.
- Full multi-package integration tests.
- Core system workflow simulations (offline E2E flows).
- Failure injection, rollback journal, and recovery machine verification.
- Test coverage evaluation against minimum thresholds (Statement >= 80%, Branch >= 70%).
- Monorepo package consistency and artifact integrity verification.

### 1.3 Release Candidate (RC) Gate (§26.3)
Mandatory checks prior to creating a tagged release:
- Complete regression test suite execution across all packages.
- Platform matrix verification (automated runs on Termux ARM64 and Linux x64).
- Formal security audit checklist review (zero unresolved Critical or High defects).
- Schema migration and rollback verification with real snapshot fixtures.
- Performance and memory ceiling audit (confirming `< 450MB` heap ceiling).
- Release manifest generation and cryptographic SHA-256 artifact signing.

### 1.4 Optional & Decoupled Jobs (§26.4)
- Live model provider checks, network-dependent integration tests, and long-running fuzzing runs are isolated into dedicated, manual-trigger jobs.
- Failure of external live provider APIs must never block or conceal failures in deterministic offline gates.

---

## 2. Test Execution Profiles (Plan 11 Section 27)

To ensure developer velocity while maintaining rigorous standards, virCA provides four distinct execution profiles:

| Profile | Command | Target Duration | Included Suites | Target Environment |
| :--- | :--- | :--- | :--- | :--- |
| **Fast** | `npm run test:fast` | `< 15s` | Unit tests, static typecheck, schema validation | Local pre-commit / edit loop |
| **Standard** | `npm test` | `< 60s` | Fast profile + component, contract & security tests | Local pre-push & CI PR gate |
| **Full** | `npm run test:full` | `< 5m` | Standard + integration, recovery, E2E & platform | Main merge & RC verification |
| **Live** | `npm run test:live` | Variable | Optional tests against live third-party APIs | Scheduled or manual opt-in |

---

## 3. Flaky Test Governance & Quarantine Policy (Plan 11 Section 28)

A flaky test (a test that produces inconsistent outcomes for identical code) is treated as a severe defect in the verification infrastructure.

### 3.1 Flaky Test Response Protocol (§28.1)
When an intermittent test failure is detected:
1. **Immediate Triage:** Log the failure details, seed parameters, and environment diffs.
2. **Defect Root Cause Analysis:** Determine whether the flakiness is due to product race conditions or test harness defects (uncontrolled timers, shared state, unseeded RNGs).
3. **Reproduction in Isolation:** Run the test in a dedicated loop (e.g., 100 consecutive runs) to confirm root cause.
4. **Remediation:** Refactor the test to use injectable clocks, deterministic test doubles, or proper synchronization locks.
5. **Stability Verification:** Verify 100 consecutive green executions before re-enabling.

### 3.2 Quarantine Policy (§28.2)
- Tests that cannot be stabilized immediately must be explicitly moved to a quarantine suite (`test/quarantine/`).
- Every quarantined test must have:
  - An assigned engineering owner
  - An associated tracking issue with root cause analysis
  - A strict review deadline (maximum 14 days)
  - Explicit visibility in verification reports (never hidden)
- Quarantine must never be used to mask real implementation regressions.

### 3.3 Prohibition of Retries to Conceal Failures (§28.3)
- Automated retry plugins (e.g., retrying 3 times until green) are strictly prohibited from masking test failures in CI.
- A test run is either deterministic or broken. Hiding flakiness behind test retries undermines the entire quality baseline.
