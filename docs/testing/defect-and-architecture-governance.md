# virCA — Defect Classification & Architecture Governance (Plan 11)

- **Plan 11 Sections:** 29 (Defect Classification), 30 (Architecture Verification), 31 (Verification Reports)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Defect Classification & Severity Taxonomy (Plan 11 Section 29)

virCA adopts an objective, impact-based defect classification standard. Defect severity is assigned strictly by real-world system impact, never by team convenience.

| Severity | Impact Criteria | Examples in virCA | Acceptance & Release Policy |
| :--- | :--- | :--- | :--- |
| **Critical** | Compromise of security, uncontained privilege escalation, credential exposure, irrecoverable data loss, or system-wide deadlock. | Bypass of capability check; API key leaking in plain logs; journal corruption causing permanent boot failure. | **Blocker.** Zero Critical defects permitted in any release. |
| **High** | Complete failure of a primary workflow, severe cross-package contract incompatibility, or failure of recovery state machines without permanent data loss. | CEO directive delegation fails to dispatch; legal recovery transition rejected; CLI hangs on cancellation signal. | **Blocker.** Must be resolved prior to release unless an authorized mitigation is formally approved. |
| **Medium** | Partial functional failure, non-critical workflow degradation, minor platform compatibility quirk, or performance threshold breach. | Non-critical metadata field omitted in audit record; retry backoff exceeds expected upper jitter bound. | Can release with documented issue and assigned resolution timeline. |
| **Low** | Minor cosmetic issue, non-essential diagnostic formatting discrepancy, or documentation typo. | Terminal formatting misalignment in CLI help message; non-critical progress spinner flicker. | May be deferred to future backlog with documented rationale. |

---

## 2. Architecture Verification & Anti-Drift Policy (Plan 11 Section 30)

Automated architectural tests prevent architectural erosion over time. Conformance to approved architectural plans (Plans 5, 8, 9, 10) is actively asserted by the test suite.

### 2.1 Enforced Architectural Checks (§30.1)
The test suite continuously verifies:
1. **Modular Monolith Boundaries:** Packages interact strictly through public APIs (`index.ts`); internal module traversal is prohibited.
2. **Circular Dependency Prohibition:** No circular imports between packages or internal modules.
3. **Canonical Security Engine:** All authorization logic resides exclusively in `@virca/security`. Departments must not implement independent permission engines.
4. **Shared Core Neutrality:** `@virca/core` contains only domain primitives, canonical IDs, and error types. Core must not import provider SDKs, departmental implementations, or shell utilities.
5. **Decoupled External Adapters:** Provider and tool adapters must not leak external third-party SDK types or conventions into domain core or contracts.
6. **Hierarchy Decoupled from Package Dependencies:** Organizational tiers (Tiers 1–10) are domain abstractions; they must never force a physical chained import hierarchy between packages.

### 2.2 Architectural Drift Protocol (§30.2)
When an implementation requires deviating from an approved architectural baseline:
1. Formally document the proposed deviation and the technical constraint necessitating it.
2. Evaluate downstream impact on contracts, security models, and recoverability.
3. Obtain written approval from Quality (DH-07) and Security (DH-08).
4. Update the authoritative architectural plans and documentation files.
5. Add explicit automated test assertions enforcing the updated invariant.
6. Tests must never be loosened or bypassed merely to conceal architectural drift.

---

## 3. Verification Reports & Status Vocabulary (Plan 11 Section 31)

Every verification run produces a structured, machine-readable verification report documenting test outcomes, coverage, and environmental facts.

### 3.1 Verification Report Schema (§31.1)
```json
{
  "reportId": "rep_01J...",
  "timestamp": "2025-12-10T12:00:00.000Z",
  "projectVersion": "0.2.4",
  "gitCommit": "a1b2c3d...",
  "testProfile": "standard",
  "environment": {
    "nodeVersion": "v22.20.0",
    "platform": "android",
    "arch": "arm64",
    "isTermux": true
  },
  "summary": {
    "totalSuites": 4,
    "totalTests": 96,
    "passed": 96,
    "failed": 0,
    "skipped": 0,
    "durationMs": 1841.98
  },
  "coverage": {
    "statements": 88.5,
    "branches": 82.1,
    "functions": 91.0,
    "lines": 88.5
  },
  "securityFindings": [],
  "gateStatus": "PASS"
}
```

### 3.2 Authoritative Status Vocabulary (§31.2)
To prevent ambiguity, verification reports use explicit statuses:
- `NOT RUN`: Test suite has not yet executed.
- `RUNNING`: Execution currently active.
- `PASS`: All assertions satisfied without defect.
- `FAIL`: One or more assertions failed.
- `BLOCKED`: Preconditions not met (e.g., missing fixture).
- `SKIPPED`: Explicitly bypassed due to configuration.
- `NOT APPLICABLE`: Feature not supported on current platform.
- `INCONCLUSIVE`: Outcome indeterminate due to environmental anomaly.

**Rule:** BLOCKED, SKIPPED, or INCONCLUSIVE outcomes must never be counted as a PASS.

### 3.3 Evidence Integrity & Secret Protection (§31.3)
- Verification reports are bound to specific git commit hashes and execution timestamps.
- All verification reports pass through automated secret scrubbing prior to saving or transmission. Zero credentials, API keys, or private tokens may appear in verification artifacts.
