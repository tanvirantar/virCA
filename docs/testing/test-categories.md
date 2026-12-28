# virCA Test Categories & Verification Scope (Plan 11)

**Document Reference:** Task 11 / Plan 11 Sections 7–18  
**Status:** Approved Test Categories Baseline  

---

## 1. Unit Testing (`tests/unit/`)
- **Scope:** Pure functions, state transitions, mathematical calculations, identifier generation, configuration parsing, and error normalization.
- **Constraints:** Zero I/O, zero network calls, zero filesystem access; execution duration `< 5ms` per test.
- **Tools:** Node.js native test runner (`node:test`, `node:assert/strict`).

---

## 2. Contract Testing (`tests/contract/`)
- **Scope:** Schema validations, JSON schema compliance, backward compatibility of DTOs, and event envelope format verification.
- **Negative Testing:** Injects malformed payloads, invalid enum values, and missing mandatory fields, asserting rejection with `SchemaValidationError`.

---

## 3. Worker & Department Testing (`tests/integration/`)
- **Worker Testing:** Validates execution lifecycle (`INITIALIZING → EXECUTING → COMPLETED/FAILED`), timeout enforcement, tool dispatch mediation, and result packaging.
- **Department Workflow Testing:** Validates full downward delegation (`DH → Unit → UL → Team → TL → Worker`) and reverse report rollup across each department slice.
- **Hierarchy Invariant Testing:** Negative tests verifying that attempting to bypass any tier (e.g. CEO → Worker) throws `HierarchyBypassError`.

---

## 4. Security & Boundary Testing (`tests/security/`)
- **Scope:** Path traversal attempts (`../../`), unauthorized tool execution, risk tier classification, confirmation gate interception, and secret scrubbing verification.
- **Secret Scanning Verification:** Synthetic test suite of 50+ known API key and token patterns asserting 100% regex masking in logs and errors.

---

## 5. End-to-End System Testing (`tests/e2e/`)
- **Scope:** Realistic user workflows driven through the CLI adapter:
  1. Complete code editing and build verification loop (MVS).
  2. Ambiguous prompt clarification dialogue.
  3. Interactive confirmation gate approval and denial.
  4. Graceful cancellation via `Ctrl+C` with rollback.
  5. Recovery from simulated sudden process termination.
