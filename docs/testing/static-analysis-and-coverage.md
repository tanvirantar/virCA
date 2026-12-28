# virCA — Static Analysis & Coverage Policy (Plan 11)

- **Plan 11 Sections:** 19 (Static Analysis & Build Verification), 20 (Coverage Policy)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Static Analysis & Build Verification (Plan 11 Section 19)

Static verification is virCA's first line of defense. All static checks must pass with zero errors and zero warnings before code can be accepted.

### 1.1 Strictness Standards (§19.1)
- **TypeScript Configuration:** Strict mode enabled (`"strict": true`, `"noImplicitAny": true`, `"strictNullChecks": true`, `"noUncheckedIndexedAccess": true`).
- **Module System:** Strict ESM (`"moduleResolution": "NodeNext"`, `"module": "NodeNext"`).
- **Linter Compliance:** ESLint configured with strict type-aware rules; zero unused variables, zero unhandled promises, and zero unnecessary escapes.
- **Formatting Invariance:** Prettier formatting enforced across all TypeScript, JSON, and Markdown files (`prettier --check .`).

### 1.2 Monorepo Architecture & Dependency Rules (§19.2)
Automated checks and tests continuously assert architectural boundaries:
- **No Circular Package Dependencies:** Cross-package imports must form a strict Directed Acyclic Graph (DAG).
- **Core Package Neutrality:** `@virca/core` must have zero runtime dependencies on provider SDKs, external databases, or shell execution.
- **Security Package Primacy:** Exactly one canonical authorization engine located in `@virca/security`. Departments must not implement independent or duplicate authorization checks.
- **No Direct Internal Leakage:** Packages must only import from the official public export points (`index.ts` / `package.json` `exports`) of other packages, never traversing into `src/internal/*`.
- **Organizational Decoupling:** Departmental hierarchy is an organizational coordination abstraction, never a hardcoded package dependency chain.

---

## 2. Coverage Policy & Metrics (Plan 11 Section 20)

Coverage in virCA is treated as an operational indicator of test thoroughness, not as definitive proof of correctness. High coverage with poor assertions is rejected during code review.

### 2.1 Coverage Targets (§20.1)

| Area | Statement Coverage | Branch Coverage | Enforcement |
| :--- | :--- | :--- | :--- |
| **Overall Codebase Target** | `>= 80%` | `>= 70%` | These are planning targets, not currently measured results |
| **Critical Security, Authorization, State-Transition, and Recovery Paths** | n/a | `>= 90%` where practical | Planning target; reductions require documented justification |
| **Canonical Schemas & Contracts** | High assertion density | High assertion density | Meaningful positive and negative assertions |
| **Secret Scrubbing** | High assertion density | High assertion density | Nested, circular, and false-positive cases |

### 2.2 Critical Path Invariants (§20.2)
The following subsystems are designated critical paths requiring high-density positive and negative branch testing:
1. **Authorization Engine:** All 22 capabilities, scoped grants, and default-deny rejections.
2. **Capability Token Evaluator:** Grant parsing, expiry validation, and revocation logic.
3. **Automated Secret Scrubbing:** Deeply nested structures, circular references, and false-positive preservation.
4. **Task & Assignment Lifecycle:** Legal transitions and invalid skip/reverse rejections.
5. **Recovery State Machine:** All 36 state transition pairs (7 legal, 29 illegal).
6. **Tool Sandboxing & Confirmation Gates:** Timeout handling, parameter validation, and user approval gates.
7. **Hash-Chained Audit Trail:** Append-only log integrity, SHA-256 hash chaining, and corruption detection.

### 2.3 Coverage Limitations & Mutation Testing (§20.3)
- Coverage does not prove the absence of defects or the correctness of business logic.
- Tests must validate assertion depth (checking returned values, error codes, and side effects) rather than executing lines blindly.
- Mutation testing concepts (verifying that deliberate behavioral mutations cause tests to fail) are applied to critical security and recovery modules.
