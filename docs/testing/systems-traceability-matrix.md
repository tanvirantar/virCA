# virCA 40-System Testing Traceability Matrix (Plan 11)

**Document Reference:** Task 11 / Plan 11 Sections 7–18 & Task 7 System Planning  
**Status:** Approved Testing Traceability Baseline  
**Governing Sources:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`, Task 7 Logical Systems (01–40)  

---

## 1. Traceability Overview & Status Discipline

This matrix maps each of the 40 logical systems established in Task 7 to its authoritative test category, target test suite file path, verification gate (M0–M6), and explicit acceptance criteria.

**Status Legend:**
- **FOUNDATION EVIDENCE:** Preliminary foundation utilities and environment tests actively running in `@virca/core` and root test suites as empirical planning baseline proof.
- **PLANNED (TASK 12+):** Target system implementation and verification scheduled for Task 12+ per `vir primary.md`. Planned tests are not claimed as completed application code.

*Note (Plan 11 §36 / vir primary.md):* Steps 1–11 constitute planning and preparation baselines. Full production implementation of all 40 logical systems begins at Step 12.

---

## 2. Traceability Matrix

| System ID & Name | Layer | Owning Package | Test Category | Target Test File Path | Status | Verification Gate | Primary Acceptance Criteria |
|---|---|---|---|---|---|---|---|
| **01. Toolchain & Runtime** | Foundation | `packages/platform` | Platform / Unit | `test/environment.test.ts` | **FOUNDATION EVIDENCE** | M0 | Node.js >=22.0.0, ESM NodeNext, 32-bit ARM Termux compatibility, 0 vulnerabilities. |
| **02. Configuration Management** | Foundation | `packages/config` | Unit / Security | `packages/config/test/config.test.ts` | **PLANNED (TASK 12+)** | M1 | Schema validation for all env variables; zero plaintext secret emission. |
| **03. Canonical Identity** | Foundation | `packages/core` | Unit / Contract | `packages/core/test/core.test.ts` | **FOUNDATION EVIDENCE** | M1 | Nominal branded ID generation (`generateBrandedId`) and strict alphanumeric validation. |
| **04. Contract Management** | Foundation | `packages/contracts`| Contract | `packages/contracts/test/contracts.test.ts` | **PLANNED (TASK 12+)** | M1 | Strict schema parsing for all DTOs; illegal field rejections throw validation errors. |
| **05. Error Handling & Taxonomy**| Foundation | `packages/core` | Unit / Security | `packages/core/test/core.test.ts` | **FOUNDATION EVIDENCE** | M1 | Plan 9 error category taxonomy; automatic recursive secret redaction in message and details. |
| **06. Observability & Audit** | Foundation | `packages/observability`| Integration | `packages/observability/test/observability.test.ts` | **PLANNED (TASK 12+)** | M1 | Structured JSON log generation via Pino; append-only `audit.log` integrity. |
| **07. Persistence Infrastructure**| Foundation | `packages/data` | Integration | `packages/data/test/persistence.test.ts` | **PLANNED (TASK 12+)** | M2 | ACID transaction rollback verification; atomic file writes; zero partial writes. |
| **08. Registry Framework** | Foundation | `packages/core` | Unit | `packages/core/test/registry.test.ts` | **PLANNED (TASK 12+)** | M1 | Type-safe registration, lookup, duplicate collision rejection, and lifecycle disposal. |
| **09. Security Policy Engine** | Foundation | `packages/security`| Security / Unit | `packages/security/test/policy.test.ts` | **PLANNED (TASK 12+)** | M1 | Fail-closed capability evaluation; risk tier classification (low/med/high/critical). |
| **10. Event Envelopes** | Foundation | `packages/contracts`| Contract | `packages/contracts/test/events.test.ts` | **PLANNED (TASK 12+)** | M1 | Plan 9 Section 16 `DomainEvent` envelope schema compliance; causation chaining. |
| **11. Model Adapters** | Execution | `packages/providers`| Contract / Integration| `packages/providers/test/providers.test.ts` | **PLANNED (TASK 12+)** | M2 | Provider-neutral completion/streaming; error mapping to `provider` category. |
| **12. Model Registry** | Execution | `packages/models` | Unit | `packages/models/test/model-registry.test.ts` | **PLANNED (TASK 12+)** | M2 | Model capability resolution, token pricing lookup, default fallback routing. |
| **13. Worker Registry** | Execution | `packages/execution`| Unit | `packages/execution/test/worker-registry.test.ts` | **PLANNED (TASK 12+)** | M2 | Registration of terminal worker instances; capability catalog matching. |
| **14. Worker Execution Engine** | Execution | `packages/execution`| Integration / Worker | `packages/execution/test/worker-engine.test.ts` | **PLANNED (TASK 12+)** | M2 | Sandbox execution, wall-clock timeout enforcement, result packaging. |
| **15. Tool Execution Boundary** | Execution | `packages/tools` | Security / Integration| `packages/tools/test/tool-boundary.test.ts` | **PLANNED (TASK 12+)** | M2 | Realpath workspace boundary checks, symlink traversal blocking, 50KB output cap. |
| **16. Task Store & State** | Execution | `packages/workflow` | Integration | `packages/workflow/test/task-store.test.ts` | **PLANNED (TASK 12+)** | M2 | State machine transitions per Plan 9 Section 15; checkpoint record persistence. |
| **17. Workflow Scheduler** | Execution | `packages/workflow` | Integration | `packages/workflow/test/scheduler.test.ts` | **PLANNED (TASK 12+)** | M2 | DAG dependency execution; max concurrency throttling (max 2 on Termux 32-bit). |
| **18. Resilience & Recovery** | Execution | `packages/workflow` | Integration / Failure | `packages/workflow/test/recovery.test.ts` | **PLANNED (TASK 12+)** | M2 | Checkpoint rollback; retry policy honoring retryable flags and idempotency keys. |
| **19. Organization Registry** | Organization | `packages/organization`| Unit / Contract | `packages/organization/test/org-registry.test.ts` | **PLANNED (TASK 12+)** | M3 | Strict 10-tier hierarchy registration; validation of parent-child links. |
| **20. Department Catalog** | Organization | `packages/organization`| Unit | `packages/organization/test/department-catalog.test.ts` | **PLANNED (TASK 12+)** | M3 | Verification of all 10 mandatory departments and single accountable ownership. |
| **21. Department Delegation** | Organization | `packages/organization`| Integration | `packages/organization/test/delegation.test.ts` | **PLANNED (TASK 12+)** | M3 | Top-down delegation (`DH → UL → TL → Worker`); zero tier skipping. |
| **22. COO Orchestrator** | Organization | `packages/organization`| Integration | `packages/organization/test/coo.test.ts` | **PLANNED (TASK 12+)** | M3 | Directs work strictly to Department Heads; consolidation of departmental reports. |
| **23. CEO Request Lifecycle** | Organization | `packages/application` | Integration | `packages/application/test/ceo.test.ts` | **PLANNED (TASK 12+)** | M3 | User prompt intake; strategic directive formulation; final response synthesis. |
| **24. Conflict Escalation** | Organization | `packages/organization`| Integration | `packages/organization/test/escalation.test.ts` | **PLANNED (TASK 12+)** | M3 | Reverse escalation rollup (`Worker → TL → UL → DH → COO → CEO → USER`). |
| **25. CLI Adapter** | User Int. | `apps/cli` | Integration / E2E | `apps/cli/test/cli-commands.test.ts` | **PLANNED (TASK 12+)** | M4 | Command-line parsing, option handling, signal trapping (`SIGINT`/`SIGTERM`). |
| **26. Status Presentation** | User Int. | `apps/cli` | Component | `apps/cli/test/presentation.test.ts` | **PLANNED (TASK 12+)** | M4 | ANSI formatting, progress rendering, terminal output truncation protection. |
| **27. Models Capability** | Department 01 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-models.test.ts` | **PLANNED (TASK 12+)** | M4 | Model evaluation, provider telemetry benchmarking, prompt optimization. |
| **28. Engineering Capability** | Department 02 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-engineering.test.ts`| **PLANNED (TASK 12+)** | M3 / M4 | Source file reading, syntax verification, AST editing, patch generation. |
| **29. Research Capability** | Department 03 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-research.test.ts` | **PLANNED (TASK 12+)** | M4 | Codebase indexing, dependency analysis, documentation synthesis. |
| **30. Data Capability** | Department 04 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-data.test.ts` | **PLANNED (TASK 12+)** | M4 | State migration runners, schema verification, checkpoint validation. |
| **31. Integration Capability** | Department 05 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-integration.test.ts` | **PLANNED (TASK 12+)** | M4 | Git repository staging, safe commits, external CLI subprocess wrappers. |
| **32. Creative Capability** | Department 06 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-creative.test.ts` | **PLANNED (TASK 12+)** | M4 | UX text formulation, prompt engineering variations, template formatting. |
| **33. Quality Capability** | Department 07 | `packages/quality` | Integration / Dept | `packages/quality/test/dept-quality.test.ts` | **PLANNED (TASK 12+)** | M3 / M4 | Independent verification, automated test runner execution, defect reporting. |
| **34. Security Capability** | Department 08 | `packages/security`| Integration / Dept | `packages/security/test/dept-security.test.ts` | **PLANNED (TASK 12+)** | M4 | Secret detection scanning, dependency CVE checks, boundary audit verification. |
| **35. Infrastructure Capability**| Department 09 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-infra.test.ts` | **PLANNED (TASK 12+)** | M4 | Filesystem housekeeping, cache reclamation, disk space diagnostics. |
| **36. Experience Capability** | Department 10 | `packages/organization`| Integration / Dept | `packages/organization/test/dept-experience.test.ts` | **PLANNED (TASK 12+)** | M4 | Interactive prompt dialogue, human approval gate interaction, telemetry summary. |
| **37. Installation Diagnostics** | Readiness | `packages/platform` | Platform | `packages/platform/test/doctor.test.ts` | **PLANNED (TASK 12+)** | M5 | `doctor` diagnostic command; verifies Node.js, Termux memory, and pure JS tooling. |
| **38. Backup and Recovery** | Readiness | `packages/data` | Failure / Recovery | `packages/data/test/backup-recovery.test.ts` | **PLANNED (TASK 12+)** | M5 | State checkpoint recovery from unexpected SIGKILL; transaction integrity. |
| **39. Platform Verification** | Readiness | `packages/platform` | Platform | `packages/platform/test/termux-arm.test.ts` | **PLANNED (TASK 12+)** | M5 | Empirical verification on 32-bit ARM Termux (`armv7l`) under memory caps. |
| **40. End-to-End Verification** | Readiness | `apps/cli` | System / E2E | `tests/e2e/mvs-flow.test.ts` | **PLANNED (TASK 12+)** | M6 | Full user prompt-to-verified-code MVS flow across all 10 hierarchy tiers. |
