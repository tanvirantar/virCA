# virCA 10-Tier Hierarchy Delegation & Upward-Reporting Contracts (Plan 9)

**Document Reference:** Task 9 / Plan 9 Sections 9, 10, 13  
**Status:** Approved Tier Delegation & Reporting Contracts  
**Governing Sources:** `/storage/emulated/0/a-vir/vir primary.md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. The Mandatory 10-Tier Chain of Command

In strict accordance with `vir primary.md` and Plan 5 Section 4.1, virCA mandates an unalterable 10-tier chain of command. Every tier communicates **exclusively** with its immediate parent and immediate child. Skipping any layer or reversing direction is strictly prohibited.

```text
Tier 0: USER (Human Operator)
  │ ▲
  ▼ │ [Handoff 1 / Report 1]
Tier 1: CEO (Chief Executive Officer)
  │ ▲
  ▼ │ [Handoff 2 / Report 2]
Tier 2: COO (Chief Operating Officer)
  │ ▲
  ▼ │ [Handoff 3 / Report 3]
Tier 3: DEPARTMENT (Functional Domain)
  │ ▲
  ▼ │ [Handoff 4 / Report 4]
Tier 4: DH (Department Head)
  │ ▲
  ▼ │ [Handoff 5 / Report 5]
Tier 5: UNIT (Operational Division)
  │ ▲
  ▼ │ [Handoff 6 / Report 6]
Tier 6: UL (Unit Leader)
  │ ▲
  ▼ │ [Handoff 7 / Report 7]
Tier 7: TEAM (Working Group)
  │ ▲
  ▼ │ [Handoff 8 / Report 8]
Tier 8: TL (Team Leader)
  │ ▲
  ▼ │ [Handoff 9 / Report 9]
Tier 9: WORKER (Terminal Execution Role)
```

### Exact Boundary Invariants
1. **COO Delegation Boundary:** The COO coordinates operational workflows across departments and delegates work **strictly to Department (Tier 3)**. The COO is strictly forbidden from directly commanding DH, Unit, UL, Team, TL, or Worker.
2. **Immediate Parent-Child Rule:** No tier may delegate work to any entity other than its direct child ($T_{i} \to T_{i+1}$).
3. **Immediate Supervisor Reporting Rule:** No tier may submit execution reports to any entity other than its direct parent ($T_{i} \to T_{i-1}$).
4. **No Layer Skipping:** Bypassing intermediate tiers (e.g., CEO commanding Department, COO commanding Worker, TL bypassing UL) is an immediate architectural violation.

---

## 2. The 9 Downward Delegation Contracts ($T_{i} \to T_{i+1}$)

### 2.1 Handoff 1: Tier 0 (USER) $\to$ Tier 1 (CEO) — `UserRequest`
```typescript
import type { RequestId, ContractMetadata } from './entities.js';

export interface UserRequest {
  id: RequestId;
  metadata: ContractMetadata;
  fromTier: 0;
  toTier: 1;
  input: {
    text: string;
    attachments?: Array<{ id: string; mediaType: string; reference: string; sizeBytes?: number }>;
  };
  preferences?: {
    providerPreference?: string[];
    executionMode?: 'automatic' | 'guided';
  };
}
```

### 2.2 Handoff 2: Tier 1 (CEO) $\to$ Tier 2 (COO) — `CEODirective`
```typescript
import type { TaskId } from './entities.js';

export interface CEODirective {
  directiveId: TaskId;
  requestId: RequestId;
  fromTier: 1;
  toTier: 2;
  objective: string;
  constraints: string[];
  acceptanceCriteria: string[];
  priority: number;
  metadata: ContractMetadata;
}
```

### 2.3 Handoff 3: Tier 2 (COO) $\to$ Tier 3 (Department) — `COODepartmentAssignment`
```typescript
import type { AssignmentId, DepartmentId } from './entities.js';

export interface COODepartmentAssignment {
  id: AssignmentId;
  requestId: RequestId;
  taskId: TaskId;
  fromTier: 2;
  toTier: 3;
  departmentId: DepartmentId;
  objective: string;
  deliverables: string[];
  constraints: string[];
  deadline?: string;
  metadata: ContractMetadata;
}
```
*Rule: COO delegates exclusively to Department (Tier 3). Direct delegation to DH, Unit, UL, Team, TL, or Worker is prohibited.*

### 2.4 Handoff 4: Tier 3 (Department) $\to$ Tier 4 (DH) — `DepartmentToDHAssignment`
```typescript
export interface DepartmentToDHAssignment {
  id: AssignmentId;
  cooAssignmentId: AssignmentId;
  fromTier: 3;
  toTier: 4;
  departmentId: DepartmentId;
  dhTitle: string;
  departmentObjective: string;
  allocatedResources: string[];
  metadata: ContractMetadata;
}
```

### 2.5 Handoff 5: Tier 4 (DH) $\to$ Tier 5 (Unit) — `DHToUnitAllocation`
```typescript
import type { UnitId } from './entities.js';

export interface DHToUnitAllocation {
  id: AssignmentId;
  dhAssignmentId: AssignmentId;
  fromTier: 4;
  toTier: 5;
  departmentId: DepartmentId;
  unitId: UnitId;
  unitScope: string;
  deliverables: string[];
  constraints: string[];
  metadata: ContractMetadata;
}
```

### 2.6 Handoff 6: Tier 5 (Unit) $\to$ Tier 6 (UL) — `UnitToULAssignment`
```typescript
export interface UnitToULAssignment {
  id: AssignmentId;
  unitAllocationId: AssignmentId;
  fromTier: 5;
  toTier: 6;
  unitId: UnitId;
  ulTitle: string;
  operationalGoals: string[];
  metadata: ContractMetadata;
}
```

### 2.7 Handoff 7: Tier 6 (UL) $\to$ Tier 7 (Team) — `ULToTeamDelegation`
```typescript
import type { TeamId } from './entities.js';

export interface ULToTeamDelegation {
  id: AssignmentId;
  ulAssignmentId: AssignmentId;
  fromTier: 6;
  toTier: 7;
  unitId: UnitId;
  teamId: TeamId;
  teamMission: string;
  deliverables: string[];
  constraints: string[];
  deadline?: string;
  metadata: ContractMetadata;
}
```

### 2.8 Handoff 8: Tier 7 (Team) $\to$ Tier 8 (TL) — `TeamToTLAssignment`
```typescript
export interface TeamToTLAssignment {
  id: AssignmentId;
  teamDelegationId: AssignmentId;
  fromTier: 7;
  toTier: 8;
  teamId: TeamId;
  tlTitle: string;
  sprintObjectives: string[];
  metadata: ContractMetadata;
}
```

### 2.9 Handoff 9: Tier 8 (TL) $\to$ Tier 9 (Worker) — `TLToWorkerTaskAssignment`
```typescript
import type { WorkerId, ExecutionContext } from './entities.js';

export interface TLToWorkerTaskAssignment<TPayload = unknown> {
  id: AssignmentId;
  tlAssignmentId: AssignmentId;
  fromTier: 8;
  toTier: 9;
  teamId: TeamId;
  workerId: WorkerId;
  taskId: TaskId;
  capabilityRequired: string;
  payload: TPayload;
  context: ExecutionContext;
  metadata: ContractMetadata;
}
```

---

## 3. The 9 Upward Reporting Contracts ($T_{i} \to T_{i-1}$)

### 3.1 Report 9: Tier 9 (Worker) $\to$ Tier 8 (TL) — `WorkerToTLReport`
```typescript
import type { NormalizedError } from './events-and-errors.js';
import type { ArtifactReference } from './entities.js';

export interface WorkerToTLReport<TOutput = unknown> {
  fromTier: 9;
  toTier: 8;
  workerId: WorkerId;
  taskId: TaskId;
  assignmentId: AssignmentId;
  status: 'succeeded' | 'failed' | 'partial';
  output?: TOutput;
  errors?: NormalizedError[];
  warnings?: string[];
  artifacts?: ArtifactReference[];
  completedAt: string;
  metadata: ContractMetadata;
}
```

### 3.2 Report 8: Tier 8 (TL) $\to$ Tier 7 (Team) — `TLToTeamReport`
```typescript
export interface TLToTeamReport {
  fromTier: 8;
  toTier: 7;
  teamId: TeamId;
  tlTitle: string;
  status: 'completed' | 'failed' | 'cancelled';
  workerResults: WorkerToTLReport[];
  artifacts: ArtifactReference[];
  errors: NormalizedError[];
  summary: string;
  completedAt: string;
  metadata: ContractMetadata;
}
```

### 3.3 Report 7: Tier 7 (Team) $\to$ Tier 6 (UL) — `TeamToULReport`
```typescript
export interface TeamToULReport {
  fromTier: 7;
  toTier: 6;
  teamId: TeamId;
  unitId: UnitId;
  status: 'completed' | 'failed' | 'cancelled' | 'expired';
  tlReport: TLToTeamReport;
  deliverables: ArtifactReference[];
  errors: NormalizedError[];
  summary: string;
  completedAt: string;
  metadata: ContractMetadata;
}
```

### 3.4 Report 6: Tier 6 (UL) $\to$ Tier 5 (Unit) — `ULToUnitReport`
```typescript
export interface ULToUnitReport {
  fromTier: 6;
  toTier: 5;
  unitId: UnitId;
  ulTitle: string;
  status: 'completed' | 'failed' | 'cancelled';
  teamReports: TeamToULReport[];
  deliverables: ArtifactReference[];
  errors: NormalizedError[];
  summary: string;
  completedAt: string;
  metadata: ContractMetadata;
}
```

### 3.5 Report 5: Tier 5 (Unit) $\to$ Tier 4 (DH) — `UnitToDHReport`
```typescript
export interface UnitToDHReport {
  fromTier: 5;
  toTier: 4;
  unitId: UnitId;
  departmentId: DepartmentId;
  status: 'completed' | 'failed' | 'cancelled' | 'expired';
  ulReport: ULToUnitReport;
  deliverables: ArtifactReference[];
  errors: NormalizedError[];
  summary: string;
  completedAt: string;
  metadata: ContractMetadata;
}
```

### 3.6 Report 4: Tier 4 (DH) $\to$ Tier 3 (Department) — `DHToDepartmentReport`
```typescript
export interface DHToDepartmentReport {
  fromTier: 4;
  toTier: 3;
  departmentId: DepartmentId;
  dhTitle: string;
  status: 'completed' | 'failed' | 'cancelled';
  unitReports: UnitToDHReport[];
  deliverables: ArtifactReference[];
  errors: NormalizedError[];
  summary: string;
  completedAt: string;
  metadata: ContractMetadata;
}
```

### 3.7 Report 3: Tier 3 (Department) $\to$ Tier 2 (COO) — `DepartmentToCOOReport`
```typescript
export interface DepartmentToCOOReport {
  fromTier: 3;
  toTier: 2;
  departmentId: DepartmentId;
  cooAssignmentId: AssignmentId;
  taskId: TaskId;
  requestId: RequestId;
  status: 'completed' | 'failed' | 'cancelled' | 'expired';
  dhReport: DHToDepartmentReport;
  deliverables: ArtifactReference[];
  errors: NormalizedError[];
  summary: string;
  completedAt: string;
  metadata: ContractMetadata;
}
```
*Rule: COO receives reports exclusively from Department (Tier 3). Direct reporting from DH, Unit, UL, Team, TL, or Worker to the COO is prohibited.*

### 3.8 Report 2: Tier 2 (COO) $\to$ Tier 1 (CEO) — `COOToCEOReport`
```typescript
export interface COOToCEOReport {
  fromTier: 2;
  toTier: 1;
  requestId: RequestId;
  directiveId: TaskId;
  overallStatus: 'succeeded' | 'failed' | 'partial';
  departmentReports: DepartmentToCOOReport[];
  consolidatedDeliverables: ArtifactReference[];
  unresolvedErrors: NormalizedError[];
  completedAt: string;
  metadata: ContractMetadata;
}
```

### 3.9 Report 1: Tier 1 (CEO) $\to$ Tier 0 (USER) — `CEOToUserResponse`
```typescript
export interface CEOToUserResponse {
  fromTier: 1;
  toTier: 0;
  requestId: RequestId;
  status: 'succeeded' | 'failed' | 'partial';
  answerText: string;
  deliverables: ArtifactReference[];
  notifications: string[];
  metadata: ContractMetadata;
}
```

---

## 4. Hierarchy Validation Rules & Transition Logic

To programmatically enforce these contracts at every communication boundary, any dispatch or reporting call must validate the participating tiers:

```typescript
export type HierarchyTier = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export function validateDelegation(fromTier: HierarchyTier, toTier: HierarchyTier): void {
  if (toTier !== fromTier + 1) {
    throw new Error(
      `Illegal delegation from Tier ${fromTier} to Tier ${toTier}. Delegation must strictly follow immediate child progression (toTier === fromTier + 1).`,
    );
  }
}

export function validateReporting(fromTier: HierarchyTier, toTier: HierarchyTier): void {
  if (toTier !== fromTier - 1) {
    throw new Error(
      `Illegal reporting from Tier ${fromTier} to Tier ${toTier}. Reporting must strictly follow immediate parent progression (toTier === fromTier - 1).`,
    );
  }
}
```

Hierarchy levels DH, Unit, UL, Team, and TL now have real multi-child, capacity, escalation, and rollup logic.
