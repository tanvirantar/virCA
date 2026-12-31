# virCA Identity, Principal & Authentication Contracts (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 7 & 8  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. Principal Contract (Plan 10 Section 7)

A `Principal` represents any authenticated entity requesting or performing an operation within virCA. Every entity in the runtime—whether human operator, supervisory tier, worker, tool, or provider—must be bound to an immutable `Principal` record.

### TypeScript Contract Specification

```typescript
export type PrincipalType =
  | 'user'
  | 'system'
  | 'organization-role'
  | 'worker'
  | 'provider'
  | 'tool';

export interface Principal {
  /** Canonical, stable, branded identifier (e.g., 'usr_01hpx...', 'wrk_01hpx...') */
  id: string;
  /** Categorical principal type */
  type: PrincipalType;
  /** Optional display name; strictly non-authoritative for security decisions */
  displayName?: string | undefined;
  /** Verification status confirming identity validity */
  authenticated: boolean;
  /** Verified security attributes and metadata tags */
  attributes?: Record<string, string> | undefined;
}
```

### Principal Invariant Rules (Plan 10 Section 7)
1. **Stable Identifiers:** Principal IDs must be permanently stable and use canonical prefix formatting (`usr_`, `wrk_`, `tool_`, `prv_`, `sys_`, `role_`).
2. **Display Names Non-Authoritative:** Display names (`displayName`) are strictly for human rendering; security policy evaluation must never match against display names.
3. **No Intrinsic Permissions:** Principal type alone (`type: 'system'` or `type: 'user'`) does not confer authority or bypass permission checks. All actions require explicit capability evaluation.
4. **Unauthenticated Reject Rule:** An unauthenticated principal (`authenticated: false`) must be blocked from initiating any protected or mutative operation.
5. **System Identity Restrictions:** A `system` principal does not possess universal superuser or root privileges; system actions remain bounded by explicit system capability allowlists.
6. **Attribute Validation:** All principal attributes must be validated against schema constraints upon issuance; unvalidated or arbitrary attributes are rejected.
7. **Sensitive Attribute Protection:** Credentials, encryption keys, and confidential tokens must never be embedded inside principal attributes.
8. **Internal vs. External Isolation:** External provider identities (e.g. Google API project IDs, Anthropic organization keys) must never be conflated with internal organizational principals.

---

## 2. Authentication Contract (Plan 10 Section 8)

Authentication verifies identity; authorization determines whether an authenticated identity is permitted to perform a requested action.

### TypeScript Contract Specification

```typescript
import type { SecurityError } from './security-error.js';

export interface AuthenticationCredential {
  /** Credential mechanism type (e.g., 'local-session', 'api-key-ref', 'token-ref') */
  type: string;
  /** Indirect reference or locator for the secret; never the raw secret itself */
  reference?: string | undefined;
  /** Metadata describing issuance or expiration context */
  metadata?: Record<string, unknown> | undefined;
}

export interface AuthenticationResult {
  /** True if identity is successfully verified */
  authenticated: boolean;
  /** The resolved principal entity upon successful authentication */
  principal?: Principal | undefined;
  /** Normalized security errors detailing reason for authentication failure */
  errors?: SecurityError[] | undefined;
}

export interface AuthenticationService {
  /**
   * Authenticates the provided credential reference and resolves the associated Principal.
   * @param credential The credential reference to verify
   * @returns Resolves to an AuthenticationResult
   */
  authenticate(credential: AuthenticationCredential): Promise<AuthenticationResult>;
}
```

### Authentication Invariant Rules (Plan 10 Section 8)
1. **Zero Raw Secrets in Contracts:** Raw credential strings (passwords, private API keys) must never be passed through `AuthenticationCredential`. Only secure references (e.g. environment variable name or vault key) are permitted.
2. **Safe Failure Reporting:** Authentication failures must never reveal sensitive diagnostic details, secret substrings, or whether an account/principal exists.
3. **Identity / Secret Decoupling:** Principal records and credential storage are physically decoupled; identity manifests reside in runtime state, while credentials reside in secure storage.
4. **Local Execution Trust Model:** In single-user local CLI mode, the local OS user maps to an authenticated `user` principal (`usr_local_operator`). However, this principal is **not** automatically authorized for every action; high-risk actions still require explicit confirmation gates.
5. **Provider Credential Boundary:** Provider API keys authenticate outbound requests to external LLM provider endpoints; they do **not** authenticate users or confer internal application permissions.
6. **Risk-Based Revalidation:** Operations classified as `critical` or credential-rotation events require re-authentication or explicit interactive re-confirmation before execution proceeds.
