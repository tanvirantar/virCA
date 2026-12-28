# virCA Delegation Security & Assignment Context (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 12 & 13  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. 10-Tier Organizational Delegation Security (Plan 10 Section 12)

Authority in virCA flows strictly downward through the authoritative 10-tier organizational hierarchy:

```text
Tier 1:  USER
           │
Tier 2:  CEO (Chief Executive Officer)
           │
Tier 3:  COO (Chief Operating Officer)
           │
Tier 4:  Department (1 of 10 Specialized Departments)
           │
Tier 5:  Department Head (DH)
           │
Tier 6:  Unit
           │
Tier 7:  Unit Leader (UL)
           │
Tier 8:  Team
           │
Tier 9:  Team Leader (TL)
           │
Tier 10: Worker (Terminal Execution Agent)
```

### 10-Tier Hierarchy Authority, Delegation & Reporting Boundaries

| Tier | Role / Entity | Authority Boundary | Delegation Target (Strict Direct Child) | Reporting Target (Strict Direct Parent) | Prohibited Actions & Invariants |
|---|---|---|---|---|---|
| **Tier 1** | **USER** | Sovereign authority; approves critical actions, policy modifications, destructive changes | Direct intake to **CEO (Tier 2)** | N/A (Root principal) | Cannot delegate below CEO; cannot bypass authentication |
| **Tier 2** | **CEO** | Global objective definition, directive decomposition, overall acceptance criteria | Direct directives to **COO (Tier 3)** | Reports directly to **USER (Tier 1)** | Cannot issue assignments directly to DH, Unit, UL, Team, TL, or Worker; cannot execute tools |
| **Tier 3** | **COO** | Cross-department operational workflow coordination, departmental assignment creation | Direct assignments to **Department (Tier 4)** | Reports directly to **CEO (Tier 2)** | Cannot bypass DH or Unit tiers; cannot directly command workers or alter global security policy |
| **Tier 4** | **Department** | Organizational domain boundary; enforces departmental responsibility and state isolation | Direct coordination to **Department Head (Tier 5)** | Reports directly to **COO (Tier 3)** | Cannot access or mutate another department's state; no global authorization engine |
| **Tier 5** | **Department Head (DH)** | Departmental strategy, assignment decomposition to specialized units, departmental state review | Direct delegations to **Unit (Tier 6)** | Reports directly to **Department (Tier 4)** / **COO** | Cannot delegate directly to Team, TL, or Worker; cannot grant capabilities outside department |
| **Tier 6** | **Unit** | Specialized technical functional domain (e.g. runtime, parser, testing) | Direct coordination to **Unit Leader (Tier 7)** | Reports directly to **Department Head (Tier 5)** | Cannot bypass Unit Leader; cannot cross functional unit boundaries without DH approval |
| **Tier 7** | **Unit Leader (UL)** | Technical unit coordination, task decomposition to operational teams | Direct assignments to **Team (Tier 8)** | Reports directly to **Unit (Tier 6)** / **DH** | Cannot assign directly to Workers; cannot escalate unit capability boundaries |
| **Tier 8** | **Team** | Operational team grouping; owns intermediate execution milestone deliverables | Direct coordination to **Team Leader (Tier 9)** | Reports directly to **Unit Leader (Tier 7)** | Cannot execute directly without Team Leader mediation; no cross-team tampering |
| **Tier 9** | **Team Leader (TL)** | Atomic task dispatch to workers, intermediate result validation, worker retry budgets | Direct task assignments to **Worker (Tier 10)** | Reports directly to **Team (Tier 8)** / **UL** | Cannot self-delegate; cannot grant capabilities exceeding parent assignment; cannot bypass validation |
| **Tier 10** | **Worker** | Bounded terminal execution agent; executes concrete, least-privilege technical assignments | **None** (Terminal node; cannot delegate) | Reports directly to **Team Leader (Tier 9)** | Strictly forbidden from delegating, spawning sub-workers, or communicating directly with other workers |

### All 10 Departments Authority, Delegation & Reporting Boundaries

| Department ID | Department Name | Authority Boundary & Core Domain | Permitted Inputs & Triggers | Reporting & Output Channel | Security Restrictions & Strict Prohibitions |
|---|---|---|---|---|---|
| `dept_models` | Models Department | Model catalog, provider routing, prompt optimization, model evaluation | COO directives for model capability mapping | Model selection manifests & token metrics to COO | Cannot resolve raw provider secrets; cannot execute tools; cannot alter security policy |
| `dept_engineering` | Engineering Department | Code modification, refactoring, build caching, TypeScript compilation | COO directives for software development | Verified source code & test artifacts to COO | Cannot approve its own high-risk writes; cannot modify files outside assigned workspace root |
| `dept_research` | Research Department | External information gathering, documentation analysis, web search | COO directives for codebase research | Research synthesis with untrusted trust labels to COO | Output stamped `external-untrusted`; cannot translate retrieved text into executable instructions |
| `dept_data` | Data Department | Persistence schemas, migration management, state integrity validation | COO directives for database operations | Verified data snapshots & migration receipts to COO | Cannot bypass access scopes; cannot delete records without critical user confirmation |
| `dept_integration` | Integration Department | External service adapters, webhook dispatches, protocol bridges | COO directives for third-party systems | Integration status envelopes & receipts to COO | Cannot open arbitrary network connections; restricted to validated allowlist endpoints |
| `dept_creative` | Creative Department | Prompt generation, UX copy, template design, narrative formatting | COO directives for creative content | Proposed copy and layout templates to COO | Output is proposal-only; cannot alter security policy or execution authority |
| `dept_quality` | Quality Department | Test execution, validation audits, code quality gates, linting | COO directives for acceptance verification | Quality reports, coverage metrics & test results to COO | Must remain independent of executing workers; cannot waive security failures or self-certify |
| `dept_security` | Security Department | Security policy definitions, RBAC audits, threat modeling, error taxonomy | Direct CEO/COO mandate; user directives | Security audit trails & threat assessments to COO/CEO | Cannot modify policy without user-approved `security.policy.modify`; independent of all workers |
| `dept_infrastructure` | Infrastructure Department | Environment readiness, memory limits, backup orchestration, cleanup | COO directives for host resource management | Backup manifests & platform health metrics to COO | Cannot restore backups without critical user confirmation; cannot execute arbitrary root commands |
| `dept_experience` | Experience Department | CLI interactions, terminal formatting, user confirmation prompt presentation | User terminal commands & system events | User requests to CEO; formatted terminal UI to USER | Renders interactive confirmation gates; cannot fabricate or forge user approval responses |

### Delegation Security Invariant Rules (Plan 10 Section 12)
- **Strict Downward Subsetting:** Delegated authority must always be a strict subset of the delegator's active granted authority. A parent tier cannot grant capabilities or resource scopes it does not itself possess.
- **No Hierarchy Bypass:** Skipping supervisory tiers (e.g. CEO assigning directly to a Worker, or Worker reporting directly to COO) is strictly rejected.
- **No Cross-Department Tampering:** A worker in `dept_engineering` cannot read or write private state belonging to `dept_security` or `dept_infrastructure` without explicit cross-departmental authorization brokered by the COO.
- **Position Does Not Imply Resource Access:** Being a CEO or Department Head does not confer direct filesystem write, shell execution, or provider secret access. All access must be capability-backed.
- **Independent Security Review:** Security policy auditing and verification (conducted by `dept_security` and `dept_quality`) must remain architecturally independent of the engineering worker performing the execution.

---

## 2. Assignment Security Context (Plan 10 Section 13)

Every assignment passed across organizational boundaries must encapsulate a comprehensive, tamper-evident security context. Assignments missing mandatory security metadata must be rejected fail-closed.

### TypeScript Contract Specification

```typescript
import type { Principal } from './principal.js';
import type { ToolRiskLevel } from './risk.js';

export interface AssignmentSecurityContext {
  /** Canonical assignment identifier (e.g., 'asn_01hpx...') */
  assignmentId: string;
  /** Principal representing the assigning supervisor */
  delegatedBy: Principal;
  /** Principal representing the assigned recipient */
  delegatedTo: Principal;
  /** Associated root Task ID */
  taskId: string;
  /** Bounded functional action scope permitted (e.g., ['test:run', 'file:edit']) */
  actionScope: string[];
  /** Bounded resource locators/paths permitted (e.g., ['/workspace/src/core/**']) */
  resourceScope: string[];
  /** Explicit capability tokens required for assignment execution */
  capabilityRequirements: string[];
  /** Operational constraints (e.g., read-only, no-network, timeout-seconds) */
  constraints: Record<string, string | number | boolean>;
  /** Strict ISO-8601 execution deadline; assignment expires thereafter */
  deadline: string;
  /** Assessed tool/operational risk classification */
  riskClassification: ToolRiskLevel;
  /** Reference to originating positive authorization grant */
  authorizationRef: string;
}
```

### Assignment Validation Invariant Rules (Plan 10 Section 13)
1. **Ownership Validation:** The assignment recipient (`delegatedTo`) must match the authenticated executing principal. Assignments with mismatched ownership are rejected with `AUTHORIZATION_DENIED`.
2. **Contradictory Constraint Rejection:** If an assignment contains contradictory constraints (e.g. `read-only: true` alongside `capabilityRequirements: ['filesystem.write']`), the assignment is rejected immediately at validation.
3. **Escalation Rejection:** If `capabilityRequirements` contains any capability not currently authorized for `delegatedBy`, the assignment fails validation.
4. **Deadline Expiration:** If `Date.now() > Date.parse(deadline)`, the assignment is expired; the worker must abort execution and return `ASSIGNMENT_EXPIRED`.
5. **Departmental Domain Boundary:** The assignment's actions and resource scopes must align with the recipient's departmental charter.
6. **Pre-Execution Integrity Verification:** The runtime must verify assignment integrity and valid authorization references prior to executing any mutative side effect.
7. **Auditable Mutation:** Any amendment or cancellation of an active assignment produces an immutable audit record in the security log.
8. **No Future Pre-Authorization:** Successful validation of an active assignment authorizes only actions explicitly declared within its scope; it provides zero authorization for subsequent or unrelated tasks.
