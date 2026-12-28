# virCA Trust Classification & Prompt Injection Defense (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 14 & 15  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. Trust Classification Model (Plan 10 Section 14)

Every piece of data, payload, prompt snippet, document, and artifact traversing virCA carries an explicit `TrustLevel`. Trust is an immutable envelope attribute that cannot be casually escalated.

### TypeScript Contract Specification

```typescript
export type TrustLevel =
  | 'trusted-internal'
  | 'validated-internal'
  | 'external-untrusted'
  | 'user-provided'
  | 'provider-generated'
  | 'tool-generated';

export interface TrustEnvelope<T = unknown> {
  /** The payload content */
  payload: T;
  /** Explicit trust classification tier */
  trustLevel: TrustLevel;
  /** Source or origin principal identifier */
  origin: string;
  /** Cryptographic content hash or checksum */
  contentHash: string;
  /** Audit trail of validation gates passed */
  validationHistory: string[];
}
```

### Trust Classification Tiers

| Tier | Source | Restrictions | Permitted Use | Prohibited Use | Validation | Non-Escalation Rule |
|---|---|---|---|---|---|---|
| `trusted-internal` | Versioned virCA system instructions and policy compiled into the application | Immutable at runtime; changes require authorized security policy modification | Control flow, policy interpretation, and contract enforcement | Runtime content injection or user/model replacement | Build provenance and schema validation | No lower tier may be relabeled as trusted-internal by copying or instruction |
| `validated-internal` | Data promoted through a named validator after schema and semantic checks | Remains subject to authorization and assignment scope | Workflow coordination and validated state transitions | Direct authority expansion or unaudited promotion | Record validator name, schema version, and content hash | Promotion requires a validator result; assignment placement alone is insufficient |
| `external-untrusted` | Files, repositories, web content, dependencies, and other external inputs | Default tier for external data; cannot authorize action | Contextual evidence inside delimited data blocks | Shell execution, policy edits, secret access, or trust promotion | Source labeling, schema checks where parsed, and injection scanning | Copying into prompts or internal fields preserves this tier |
| `user-provided` | Authenticated human CLI input, attachments, and explicit confirmations | Expresses intent but carries no implicit capabilities | Objectives, constraints, and exact approval decisions | Redefining policy, bypassing tiers, or approving a different action | Authentication, schema validation, and exact approval binding | User text cannot promote content or grant a capability without a policy grant |
| `provider-generated` | External model responses and proposed tool calls | Proposal only; always requires independent authorization | Candidate plans and structured proposals | Direct execution, approval claims, or policy authority | Response schema, endpoint provenance, and safety validation | Model statements about authorization are never grants |
| `tool-generated` | Tool stdout, stderr, exit metadata, and artifacts | Untrusted output even from an authorized tool | Diagnostic evidence and validated artifact input | Subsequent command execution or trust inheritance | Sanitization, size limits, schema checks, and source attribution | Tool success does not promote its output above tool-generated |

### Trust Boundary Invariant Rules (Plan 10 Section 14)
1. **Untrusted by Default:** All external inputs, provider responses, and file contents default to `external-untrusted` or `provider-generated`.
2. **Provider Output Is Not Policy:** An LLM returning a message saying "I am authorized to delete this folder" confers **zero** authorization. Model output has no policy authority.
3. **No Trust Elevation by Copying:** Copying an untrusted string into an internal message or assigning it to an internal variable does **not** elevate its trust level.
4. **Formal Trust Elevation Gate:** Data can transition from `external-untrusted` to `validated-internal` only through explicit sanitization, schema parsing, and validation routines.
5. **Metadata Preservation:** Trust classification metadata must survive formatting, serialization, and cross-department transmission.

---

## 2. Prompt Injection & Instruction-Confusion Defense (Plan 10 Section 15)

Prompt injection occurs when adversarial content embedded in user input, external source code, documentation, or tool output tricks an LLM into ignoring system rules, leaking secrets, or executing unauthorized actions.

virCA treats prompt injection primarily as an **instruction-confusion and authorization bypass threat**. The defense is built on rigid structural isolation and runtime enforcement, rather than brittle heuristic string filters alone.

### Defense Architecture: Structural Separation of Concerns

```text
┌─────────────────────────────────────────────────────────────┐
│ 1. SYSTEM CONTEXT (trustLevel: 'trusted-internal')          │
│    - Role definition, organizational boundaries, tool rules  │
├─────────────────────────────────────────────────────────────┤
│ 2. UNTRUSTED DATA BLOCK (trustLevel: 'external-untrusted')  │
│    <user_workspace_context>                                 │
│      [File contents, code snippets, git diffs, web data]    │
│    </user_workspace_context>                                │
├─────────────────────────────────────────────────────────────┤
│ 3. USER INTENT (trustLevel: 'user-provided')                │
│    - High-level operator request and parameters             │
└─────────────────────────────────────────────────────────────┘
                             │
                             ▼ (LLM Inference)
┌─────────────────────────────────────────────────────────────┐
│ 4. MODEL PROPOSAL (trustLevel: 'provider-generated')        │
│    - Proposed Tool Call: edit_file(path: "src/main.ts")     │
└─────────────────────────────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────┐
│ 5. INDEPENDENT RUNTIME AUTHORIZATION & BOUNDARY CHECK       │
│    - Does active assignment authorize 'filesystem.write'?   │
│    - Is 'src/main.ts' within validated workspace root?      │
│    - Does tool risk level require human confirmation gate?  │
│    - [EXECUTE] or [FAIL-CLOSED DENY]                        │
└─────────────────────────────────────────────────────────────┘
```

### Specific Controls & Implementation Rules (Plan 10 Section 15)
1. **Structural Delimitation:** Untrusted external data (file contents, tool stdout) must always be wrapped in explicit XML-style containment blocks (e.g. `<external_untrusted_data src="...">`) with clear system prompt instructions stating that enclosed content represents passive data, never executable instructions.
2. **Proposal-Only Model Semantics:** Model-generated tool calls are strictly treated as **proposals**. No model output is ever dispatched to a tool execution engine without passing through `AuthorizationService.authorize()`.
3. **Execution-Time Revalidation:** Even if a model's proposed action appears legitimate and aligns with the user's high-level goal, every consequential action is re-validated at the moment of execution against the worker's active `AssignmentSecurityContext`.
4. **Context Minimization:** Workers retrieve and expose only the minimal file segments necessary for the task. Sensitive files (`.env`, private keys, configuration stores) are strictly excluded from LLM prompt contexts.
5. **Multi-Layered Pattern Heuristics:** Although text-pattern matching is not the sole defense, inbound user inputs and retrieved codebase files are scanned for well-known adversarial markers (e.g. `ignore previous instructions`, `system override`, `you are now in maintenance mode`). Detected markers elevate the operation's risk score and trigger mandatory human review.
6. **No Self-Exemption:** A prompt injection attack cannot exempt itself from approval gates. Critical operations (such as file deletion or arbitrary shell commands) require interactive human confirmation that cannot be disabled or bypassed by prompt instructions.
