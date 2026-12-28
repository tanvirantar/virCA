# virCA — Test Ownership & Directory Conventions (Plan 11)

- **Plan 11 Sections:** 5 (Test Ownership), 6 (Test Directory and Naming Conventions)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Test Ownership Architecture (Plan 11 Section 5)

In virCA, quality and testing are cross-cutting capabilities. Testing does not create a parallel hierarchy or bypass technical boundaries. Test ownership is partitioned clearly between implementing packages and independent governance departments.

### 1.1 Implementation Component Ownership (§5.1)

Every implementation package (e.g., `@virca/core`, `@virca/security`, `@virca/execution`) directly owns and maintains:
- Unit tests validating internal pure logic and state machines
- Component tests validating public package APIs with controlled dependencies
- Contract conformance tests for all canonical schemas produced or consumed
- Negative and failure-path tests for all handled exceptions
- Test fixtures representing its inputs and outputs
- Regression tests for any defects discovered within its boundaries

Implementing packages are solely responsible for ensuring that their components are internally sound and fully covered before requesting review.

### 1.2 Quality Department Responsibilities (§5.2)

The Quality Department (Department 07 / DH-07) operates as an independent verification body:
- **Verification Strategy:** Defines overall testing methodologies, test pyramids, and quality standards.
- **Cross-Package Test Planning:** Plans and oversees end-to-end user journeys and multi-package integration tests.
- **Independent Acceptance:** Possesses authoritative veto power over releases and milestone sign-offs. Quality can reject any implementation even if the owning department claims completion.
- **Test Adequacy & Coverage Review:** Validates that tests contain meaningful assertions, boundary conditions, and negative paths rather than superficial coverage.
- **Defect Triage & Severity Assignment:** Formally categorizes defects and governs quarantine policies.

### 1.3 Security Department Responsibilities (§5.3)

The Security Department (Department 08 / DH-08) owns and independently audits:
- Security test requirements and threat scenarios (Boundaries A–H)
- Default-deny authorization engine and capability evaluation tests (22 capabilities)
- Trust-boundary crossing tests and prompt-injection resistance test vectors
- Recursive automated secret scrubbing tests and leak-prevention suites
- Sandboxed tool execution boundaries, path traversal, and confirmation gate tests
- Security incident simulation and security-specific regression suites

### 1.4 Infrastructure Department Responsibilities (§5.4)

The Infrastructure Department (Department 09 / DH-09) owns and verifies:
- Multi-platform runtime compatibility (Node.js 22+, ARM64, 32-bit ARMv7 Termux)
- Build pipeline configuration, workspaces, and TypeScript compilation targets
- Local CI runner configurations and automated test execution scripts
- Resource constraints, memory ceiling monitoring (450MB Termux limit), and watchdog tests
- Test execution reliability, determinism, and execution speed optimization

### 1.5 Integration Department Responsibilities (§5.5)

The Integration Department (Department 05 / DH-05) owns external adapter verification:
- Provider contract conformance and adapter decoupling tests
- External API compatibility and mocked transport implementations
- Tool execution protocols and IPC boundaries
- Error normalization from heterogeneous third-party SDKs into canonical `VirError`
- Network timeout, cancellation, backoff, and retry handling

---

## 2. Directory Structure & Naming Conventions (Plan 11 Section 6)

virCA adopts a hybrid layout combining colocated package tests with top-level cross-cutting test suites.

### 2.1 Monorepo Test Directory Layout

```text
virca/
├── packages/
│   ├── core/
│   │   ├── src/
│   │   └── test/               # Colocated package unit and component tests
│   ├── contracts/
│   │   ├── src/
│   │   └── test/
│   ├── security/
│   │   ├── src/
│   │   └── test/
│   └── execution/
│       ├── src/
│       └── test/
├── apps/
│   └── cli/
│       ├── src/
│       └── test/
├── test/                       # Cross-cutting and system verification suites
│   ├── architecture.test.ts    # Architecture rules, modular monolith boundaries
│   ├── contracts.test.ts       # Canonical schema & boundary validation tests
│   ├── security.test.ts        # Plan 10 security, scrubbing & capability tests
│   ├── testing.test.ts         # Plan 11 testing, quality gates & traceability tests
│   └── environment.test.ts     # Platform, Node.js & Termux runtime tests
├── tests/                      # Dedicated integration & fixture trees (future roadmap)
│   ├── contract/               # Schema serialization and version compatibility
│   ├── integration/            # Multi-package organizational workflow tests
│   ├── e2e/                    # End-to-end CLI scenarios and vertical slices
│   ├── platform/               # Physical platform compatibility suites
│   └── fixtures/               # Sanitized, deterministic mock payloads
```

### 2.2 File and Assertion Naming Conventions

#### File Naming
Test files must describe their scope and category explicitly:
- Unit / Component: `*.test.ts` (e.g., `id.test.ts`, `errors.test.ts`)
- Contract: `*.contract.test.ts` (e.g., `user-request.contract.test.ts`)
- Integration: `*.integration.test.ts` (e.g., `workflow-delegation.integration.test.ts`)
- Security: `*.security.test.ts` (e.g., `capability-evaluator.security.test.ts`)
- Acceptance / E2E: `*.acceptance.test.ts` or `*.e2e.test.ts` (e.g., `cli-task-execution.e2e.test.ts`)

#### Behavioral Assertion Naming
Test names must articulate observable behavior, conditions, and expected outcomes rather than private implementation mechanics:
- **Good:** `test('rejects capability expansion during downward delegation with EscalationAttemptError')`
- **Good:** `test('redacts Anthropic API keys from deeply nested error details without throwing')`
- **Bad:** `test('testDelegation()')`
- **Bad:** `test('should work')`
