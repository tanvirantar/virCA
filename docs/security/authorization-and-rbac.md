# virCA Authorization, RBAC & Capability Model (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 9, 10 & 11  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. Authorization Contract (Plan 10 Section 9)

Authorization evaluates whether an authenticated `Principal` possesses the explicit capability and resource scope to perform a requested `action` against a specific `resource`. Authorization is centrally evaluated by `AuthorizationService`.

### TypeScript Contract Specification

```typescript
import type { Principal } from './principal.js';

export type AuthorizationDecision = 'allow' | 'deny';

export interface SecurityResource {
  /** Target resource category (e.g., 'filesystem', 'task', 'tool', 'config') */
  type: string;
  /** Unique resource identifier or path (e.g., 'file:///home/user/project/src/index.ts') */
  id: string;
  /** Optional file or directory path */
  path?: string | undefined;
  /** Department owning the target resource */
  departmentId?: string | undefined;
  /** Associated security attributes and sensitivity tags */
  attributes?: Record<string, string> | undefined;
}

export interface AuthorizationContext {
  /** Correlation span for end-to-end audit tracing */
  correlationId: string;
  /** Associated active assignment identifier */
  assignmentId?: string | undefined;
  /** Explicit capability tokens requested for this operation */
  requestedCapabilities?: string[] | undefined;
  /** Assessed operational risk tier */
  riskLevel?: 'low' | 'medium' | 'high' | 'critical' | undefined;
}

export interface AuthorizationResult {
  /** Final access decision: strictly 'allow' or 'deny' */
  decision: AuthorizationDecision;
  /** Machine-readable audit reason code (e.g., 'AUTHZ_ALLOWED', 'SCOPE_EXCEEDED') */
  reasonCode: string;
  /** Post-authorization security obligations (e.g., 'MANDATORY_AUDIT_LOG', 'TEMP_CLEANUP') */
  obligations?: string[] | undefined;
}

export interface AuthorizationService {
  /**
   * Evaluates an authorization request against security policies, grants, and constraints.
   * @param request The contextual authorization request
   * @returns Resolves to an AuthorizationResult
   */
  authorize(request: AuthorizationRequest): Promise<AuthorizationResult>;
}

export interface AuthorizationRequest {
  principal: Principal;
  action: string;
  resource: SecurityResource;
  context: AuthorizationContext;
}
```

### Authorization Invariant Rules (Plan 10 Section 9)
1. **Default-Deny:** In the absence of an explicit positive grant matching the principal, action, and resource scope, the decision must be `'deny'`.
2. **Missing Policy Fail-Closed:** If a policy definition is missing, corrupted, or encounters an internal evaluation error, authorization fails closed to `'deny'`.
3. **Pre-Execution Evaluation:** Authorization must be checked immediately prior to executing any mutative side effect, not merely during initial task decomposition or assignment dispatch.
4. **Scope-Change Recheck:** If an assignment or workflow transitions into a new resource scope or requests elevated tools, authorization must be re-evaluated.
5. **Deterministic Evaluation:** Authorization policies must be pure, deterministic functions; evaluation must yield the same result given identical state inputs.
6. **Auditable Decisions:** All authorization decisions (both allowances and denials) must be recorded in the security audit stream with their corresponding `reasonCode` and `correlationId`.
7. **Information Leakage Prevention:** Denial messages delivered to callers or model prompts must communicate refusal cleanly without exposing internal policy logic or confidential system paths.

---

## 2. Role and Capability Model (Plan 10 Section 10)

virCA enforces a strict conceptual distinction between **Roles** and **Capabilities**:
- **Roles:** Define organizational position, delegation boundaries, and operational accountability within the 10-tier hierarchy.
- **Capabilities:** Represent granular, executable permissions authorizing specific atomic actions on designated resource types.

**Core Rule:** Role membership alone **never** bypasses capability checks. Having the role of `CEO` or `Department Head` does not grant unrestricted filesystem, network, or process access.

### The 6 Organizational Roles
1. **CEO (`role_ceo`):** Direct recipient of user directives; defines global objectives, strategy, and overall acceptance criteria.
2. **COO (`role_coo`):** Operational coordinator; translates CEO directives into department-level assignments across the 10 departments.
3. **Department Head (`role_dh`):** Departmental authority; coordinates departmental strategy, unit assignments, and departmental state.
4. **Unit Leader (`role_ul`):** Unit coordinator; manages specialized technical units and delegates to team leaders.
5. **Team Leader (`role_tl`):** Operational team manager; decomposes unit assignments into discrete worker tasks.
6. **Worker (`role_worker`):** Terminal execution agent; executes bounded, least-privilege technical assignments.

### Canonical Capability Catalog (Plan 10 Section 10)

virCA establishes exactly 22 authoritative canonical capabilities: the 21 examples required by Plan 10 plus the distinct `security.policy.modify` capability required for policy changes. Every row is denied by default unless all listed conditions pass, and every decision emits the listed audit event.

| Capability | Owner | Permitted Principal | Required Scope | Preconditions | Validation | Approval | Explicit Deny | Audit Event |
|---|---|---|---|---|---|---|---|---|
| `request.read` | CEO | Authenticated CEO or COO | One `req_*` or assigned request collection | Principal authenticated; grant unexpired | Request exists and scope matches exactly | None | Missing grant, expired grant, or unrelated request | `capability.request.read.decision` |
| `request.create` | User | Authenticated local user | New request intake channel | CLI schema valid; no embedded credential | Reject malformed input and direct shell syntax | None | Unauthenticated caller or invalid schema | `capability.request.create.decision` |
| `task.read` | Task owner | Assigned supervisory role or recipient worker | One `task_*` within assignment lineage | Assignment active and unexpired | Caller is owner, ancestor, or assigned recipient | None | Cross-department task or expired assignment | `capability.task.read.decision` |
| `task.create` | Immediate parent tier | CEO, COO, DH, UL, or TL | Parent task and recipient domain | Parent owns objective; recipient is direct child | No tier skip and scope is subset of parent | None | Worker creation or cross-tier creation | `capability.task.create.decision` |
| `task.cancel` | Task owner | User, CEO, COO, or owning TL | Exact active `task_*` | Cancellation reason supplied | State permits cancellation | User approval when work has side effects | Cancelling unrelated or completed task | `capability.task.cancel.decision` |
| `assignment.create` | Delegating tier | COO, DH, UL, or TL | Direct-child recipient and declared resources | Delegator holds every delegated capability | Capability subset, deadline, and constraints valid | Required when delegated risk is high or critical | Self-assignment, upward assignment, or scope expansion | `capability.assignment.create.decision` |
| `assignment.accept` | Recipient tier | Named DH, UL, TL, or Worker | Exact `asn_*` | Recipient identity matches assignment | Deadline unexpired and constraints noncontradictory | None | Accepting another recipient's assignment | `capability.assignment.accept.decision` |
| `assignment.delegate` | Current recipient | COO, DH, UL, or TL | Direct-child subset of current assignment | Current assignment accepted | Child scope, capabilities, and deadline are subsets | Reapproval when child action differs materially | Worker delegation or authority expansion | `capability.assignment.delegate.decision` |
| `artifact.read` | Producing assignment owner | Assigned ancestor or recipient | Exact artifact ID | Artifact linked to authorized task | Classification permits caller access | None | Secret artifact or unrelated department artifact | `capability.artifact.read.decision` |
| `artifact.write` | Assigned worker | Assigned worker or mediated tool | Assignment artifact namespace | Assignment accepted and writable | Path, size, and schema validated | High-risk artifact publication requires approval | Writing outside assignment namespace | `capability.artifact.write.decision` |
| `filesystem.read` | Assignment owner | Assigned worker through mediated tool | Canonical path inside granted root | Grant and assignment unexpired | Realpath confinement and type/size checks pass | None | Traversal, symlink escape, or ungranted path | `capability.filesystem.read.decision` |
| `filesystem.write` | Assignment owner | Assigned worker through mediated tool | Canonical writable path inside granted root | Parent exists or creation is authorized | Realpath, collision, and atomic-write checks pass | High-risk overwrite requires exact approval | Sensitive file, traversal, or out-of-scope write | `capability.filesystem.write.decision` |
| `filesystem.delete` | User | Assigned worker through mediated tool | Exact canonical target | Delete capability and critical approval present | Target remains inside root at execution time | Critical exact-path approval | Recursive, unapproved, or out-of-scope deletion | `capability.filesystem.delete.decision` |
| `provider.invoke` | Models department | Models worker or authorized provider adapter | Approved provider and model IDs | Credential reference valid; endpoint allowlisted | Payload scrubbed, timeout set, schema valid | High-cost or data-exporting call requires approval | Unlisted endpoint, raw secret, or excessive payload | `capability.provider.invoke.decision` |
| `tool.invoke` | Security policy owner | Assigned worker | Exact tool ID and argument scope | Tool registered and risk immutable | Schema, capability, risk, and idempotency checks pass | High or critical tool approval as required | Unregistered tool, downgraded risk, or mismatched approval | `capability.tool.invoke.decision` |
| `secret.reference.read` | Security policy owner | Concrete provider adapter | One indirect secret reference | Caller isolated to provider adapter | Reference exists; plaintext never returned upstream | Critical approval for new reference exposure | Worker, log, prompt, or direct plaintext request | `capability.secret.reference.read.decision` |
| `configuration.read` | Configuration owner | Authenticated authorized runtime principal | Named non-secret configuration key | Configuration schema valid | Secret fields removed before return | None | Secret configuration or unauthenticated read | `capability.configuration.read.decision` |
| `configuration.write` | User | Authenticated user | Exact configuration key | Current value and proposed value validated | Change is schema-compatible and auditable | High approval for security-relevant changes | Worker write or policy bypass through configuration | `capability.configuration.write.decision` |
| `backup.create` | Infrastructure department | Authorized infrastructure principal | Explicit backup scope | Sensitive exclusions applied | Manifest and checksum generation succeed | None | Scope includes plaintext secrets | `capability.backup.create.decision` |
| `backup.restore` | User | Authenticated user | Exact verified backup manifest | Pre-restore snapshot completed | Integrity, version, and compatibility checks pass | Critical exact-manifest approval | Corrupt, incompatible, or unapproved restore | `capability.backup.restore.decision` |
| `security.policy.read` | Security department | Security auditor principal | Named policy or grant record | Caller has audit duty | Response redacts secrets and private attributes | None | Non-auditor or sensitive-attribute disclosure | `capability.security.policy.read.decision` |
| `security.policy.modify` | User | Authenticated user with security duty | Exact policy rule | Impact analysis recorded | Rule remains deterministic and fail-closed | Critical approval | Worker modification or self-escalating rule | `capability.security.policy.modify.decision` |

### Capability Invariant Rules (Plan 10 Section 10)
1. **Canonical Token Format:** Capabilities must use exact lower-case dot-separated notation (`<domain>.<action>`). Ad-hoc or informal names are rejected.
2. **Mandatory Scope Attachment:** Every capability grant must bind to an explicit resource scope (e.g. `filesystem.write` bound to `['/workspace/src/**']`).
3. **Risk-Proportionate Safeguards:** Capabilities with destructive potential (`filesystem.delete`, `backup.restore`, `configuration.write`) require secondary confirmation or approval gates.
4. **Least-Privilege Worker Grants:** Workers receive strictly the minimal capabilities declared in their assignment envelope.
5. **Explicit Revocation:** Capability revocation takes effect immediately upon persistence; cached authorization results are invalidated.
6. **No Wildcard Escalation:** Global wildcard grants (`*.*` or `filesystem.*`) are strictly prohibited in runtime worker assignments. Wildcard grants must be restricted and explicitly approved.

---

## 3. Scoped Permission Grants (Plan 10 Section 11)

A `PermissionGrant` represents an explicit, time-bounded authorization contract issued to a principal.

### TypeScript Contract Specification

```typescript
export interface PermissionGrant {
  /** Canonical grant identifier (e.g., 'grnt_01hpx...') */
  id: string;
  /** Principal receiving the capability grant */
  principalId: string;
  /** Authoritative capability token being granted */
  capability: string;
  /** Explicit resource scopes, paths, or glob patterns permitted */
  resourceScope: string[];
  /** ISO-8601 timestamp of grant issuance */
  grantedAt: string;
  /** Optional ISO-8601 expiration timestamp; mandatory for temporary worker grants */
  expiresAt?: string | undefined;
  /** Principal ID of the supervisory entity authorizing the grant */
  grantedBy: string;
  /** Documented business or operational justification for the grant */
  reason: string;
}
```

### Grant Lifecycle Invariant Rules (Plan 10 Section 11)
1. **Full Attribution:** Every grant must unambiguously record who issued it (`grantedBy`), when (`grantedAt`), and why (`reason`). Anonymous or unauthenticated grants are invalid.
2. **Scope Boundaries:** `resourceScope` must be an explicit array of canonical resource locators. An empty or missing `resourceScope` means zero resource access.
3. **Automatic Expiration Enforcement:** Expired grants (`Date.now() >= Date.parse(expiresAt)`) are immediately rejected. Expired grants are never silently renewed.
4. **Grant Issuance Authorization:** Only principals possessing delegation authority (`assignment.create` or `security.policy.modify`) may create new grants.
5. **No Self-Granting:** Subordinate workers cannot issue or modify their own permission grants.
6. **Downward Subsetting:** A principal cannot issue a grant containing capabilities or resource scopes broader than its own authorized grants.
