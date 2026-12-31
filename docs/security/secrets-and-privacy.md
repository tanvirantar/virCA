# virCA Secret Management & Data Privacy Contracts (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 16 & 21  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. Secret Management Architecture (Plan 10 Section 16)

Secrets in virCA include provider API keys (Google Gemini, Anthropic Claude, OpenAI), session tokens, authentication credentials, private encryption keys, and sensitive database/service connection strings.

### Secret Storage Boundaries & Platform Realities
1. **Separation from Configuration:** Secrets are strictly segregated from ordinary runtime configurations (`config.json`). Configuration files are versionable and shareable; secret manifests are strictly non-versionable and isolated.
2. **Android Termux Storage Posture (Plan 10 §16, §33):**
   - **Termux Private App Directory (`$HOME/.virca/secrets.json`):** Protected by Linux DAC and Android SELinux (UID isolation). Standard POSIX file permissions (`chmod 0600` for files, `chmod 0700` for directories) must be enforced. All credentials, API tokens, and private session states must reside exclusively here.
   - **Shared External Storage Prohibition (`/sdcard`, `/storage/emulated/0`):** Shared external storage emulates FAT32/sdcardfs and does **not** enforce POSIX DAC permissions (`chmod` is an effective no-op). Files stored on shared storage are world-readable by any application holding Android storage permissions. **Secrets, private keys, and audit logs must NEVER be stored on shared external storage.**
   - **No Unsupported Hardware Claims:** virCA does **not** claim hardware-backed Android Keystore or TPM-backed enclave protection in userspace Termux unless verified and supported on the target platform.
3. **Indirect Secret References:** Components pass indirect secret references (e.g. `secretRef: 'env:GEMINI_API_KEY'` or `secretRef: 'store:provider.anthropic'`), rather than plaintext API keys.
4. **Adapter-Level Injection:** Plaintext secrets are resolved and injected exclusively at the concrete provider adapter boundary (e.g. inside `packages/providers/gemini`). Intermediate workers, supervisory tiers, and tools never receive raw secret values.

### Secret Reference Contract Specification

```typescript
export interface SecretReference {
  /** Unique reference token */
  id: string;
  /** Storage medium ('env' | 'encrypted-store' | 'file') */
  source: 'env' | 'encrypted-store' | 'file';
  /** Key or variable lookup locator */
  key: string;
  /** Cryptographic hash of the secret value for rotation detection */
  fingerprint: string;
}

export interface SecretProvider {
  /**
   * Resolves a secret reference to its plaintext value.
   * Restricted strictly to callers possessing 'secret.reference.read'.
   */
  resolveSecret(ref: SecretReference): Promise<string>;
  
  /**
   * Rotates an existing credential.
   */
  rotateSecret(ref: SecretReference, newSecret: string): Promise<SecretReference>;
}
```

### Secret Invariant Rules (Plan 10 Section 16)
- **Zero Plaintext in Source / Commits:** Raw credentials must never be hardcoded into codebase files, test fixtures, or committed to Git.
- **Strict Capability Enforcement:** Querying `SecretProvider.resolveSecret()` requires the caller to possess the explicit capability `secret.reference.read`.
- **Worker Isolation:** Domain workers executing code refactoring or research are never granted `secret.reference.read`. Only concrete network provider adapters can resolve secret references.
- **Rotation and Revocation:** The secret subsystem supports hot credential rotation. When a key is marked revoked, active cached credentials are immediately invalidated.

---

## 2. Data Privacy & Classification Model (Plan 10 Section 21)

All application data, files, variables, and communications are categorized under a 4-tier sensitivity hierarchy:

```text
[ PUBLIC ] ───► [ INTERNAL ] ───► [ CONFIDENTIAL ] ───► [ SECRET ]
(Lowest)                                               (Highest)
```

| Data Tier | Definition | Example Artifacts | Transmission & Storage Policy |
|---|---|---|---|
| `PUBLIC` | Information intended for public distribution. | Open-source code, release notes, public documentation, CLI help text. | No transmission or storage restrictions. |
| `INTERNAL` | Internal operational state and metadata. | Task lifecycle states, unit assignment trees, performance metrics. | Stored in local database; excluded from external provider prompts. |
| `CONFIDENTIAL` | User workspace source code and sensitive project files. | Proprietary business logic, local source files, internal architecture specs. | Minimized before sending to LLMs; excluded from third-party telemetry. |
| `SECRET` | Cryptographic credentials and authentication tokens. | Provider API keys, session tokens, passwords, private keys. | Stored exclusively in DAC `0600` private storage; **never transmitted to LLM prompts**. |

### Data Protection & Privacy Invariant Rules (Plan 10 Section 21)
1. **Zero Remote Telemetry:** virCA collects zero analytics, telemetry, diagnostics, or crash reports by default. Telemetry is disabled at compile time.
2. **Context Minimization:** Only code snippets and file fragments strictly necessary for task execution are included in LLM context windows. Entire repositories are never slurped into provider requests.
3. **Artifact Retention & Cleanup:** Temporary files created during compilation or testing (`.tmp`, cache files) are bound to task lifecycles and purged upon assignment completion.
4. **Physical vs. Logical Deletion:** When state is deleted, virCA distinguishes logical marking (`is_deleted: true`) from verified physical filesystem unlinking (`fs.unlinkSync()`). Deletions are audited.
5. **No Cross-Worker Contamination:** Workers cannot access artifacts or private scratchpads belonging to other workers without supervisory authorization.

---

## 3. Automated Secret Scrubbing & Masking Engine (Plan 10 Sections 16 & 21)

To prevent credential leakage through error messages, CLI terminal output, or diagnostic logs, all strings traversing output channels pass through automated, recursive pattern redaction.

### Authoritative Redaction Patterns & Targeted Credentials

The scrubbing engine enforces exactly 9 canonical regular expressions in `SENSITIVE_PATTERNS`:

```typescript
export const SENSITIVE_PATTERNS = [
  /AIza[0-9A-Za-z-_]{35}/g,                      // Pattern 1: Google Gemini / Cloud API Key
  /sk-ant-api[0-9a-zA-Z-_]{86}/g,                // Pattern 2: Anthropic Claude API Key
  /sk-[a-zA-Z0-9-_]{32,}/g,                      // Pattern 3: OpenAI API Key (standard and sk-proj)
  /ghp_[a-zA-Z0-9]{36}/g,                         // Pattern 4: GitHub Personal Access Token
  /gho_[a-zA-Z0-9]{36}/g,                         // Pattern 5: GitHub OAuth Access Token
  /bearer\s+[a-zA-Z0-9_\-\.]+/gi,                 // Pattern 6: HTTP Bearer Authorization Header
  /password\s*[:=]\s*["']?([^"' \n]+)["']?/gi,     // Pattern 7: Generic Password fields
  /secret\s*[:=]\s*["']?([^"' \n]+)["']?/gi,       // Pattern 8: Generic Secret fields
  /private_key\s*[:=]\s*["']?([^"' \n]+)["']?/gi  // Pattern 9: Private key markers
];
```

| Pattern # | Target Credential Format | Regex Definition | Representative Match Target | Redaction Behavior |
|---|---|---|---|---|
| **1** | Google Gemini / Cloud API Key | `/AIza[0-9A-Za-z-_]{35}/g` | `AIzaSyD-abcd1234efgh5678ijkl9012mnop345` | Replaces full 39-character key with `[REDACTED_SECRET]` |
| **2** | Anthropic Claude API Key | `/sk-ant-api[0-9a-zA-Z-_]{86}/g` | `sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghij` | Replaces full 97-character token with `[REDACTED_SECRET]` |
| **3** | OpenAI API Key (standard/proj) | `/sk-[a-zA-Z0-9-_]{32,}/g` | `sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF` | Replaces prefix and key material with `[REDACTED_SECRET]` |
| **4** | GitHub Personal Access Token | `/ghp_[a-zA-Z0-9]{36}/g` | `ghp_1234567890abcdefghijklmnopqrstuvwxyz` | Replaces GitHub PAT with `[REDACTED_SECRET]` |
| **5** | GitHub OAuth Access Token | `/gho_[a-zA-Z0-9]{36}/g` | `gho_abcdefghijklmnopqrstuvwxyz1234567890` | Replaces OAuth token with `[REDACTED_SECRET]` |
| **6** | HTTP Bearer Token Header | `/bearer\s+[a-zA-Z0-9_\-\.]+/gi` | `Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9` | Replaces bearer header and JWT/token with `[REDACTED_SECRET]` |
| **7** | Generic Password Assignment | `/password\s*[:=]\s*["']?([^"' \n]+)["']?/gi` | `password: "SuperSecretPassword123!"` | Replaces assigned credential with `[REDACTED_SECRET]` |
| **8** | Generic Secret Assignment | `/secret\s*[:=]\s*["']?([^"' \n]+)["']?/gi` | `secret = "top-secret-token-xyz"` | Replaces assigned secret with `[REDACTED_SECRET]` |
| **9** | Private Key Indicator | `/private_key\s*[:=]\s*["']?([^"' \n]+)["']?/gi` | `private_key: "-----BEGIN RSA PRIVATE KEY-----"` | Replaces private key indicator with `[REDACTED_SECRET]` |

### Recursive Sanitization Implementation
- **Message Scrubbing:** Every error message, stack trace, and log string is processed against `SENSITIVE_PATTERNS`, replacing matches with `[REDACTED_SECRET]`.
- **Deep Object Traversal:** Error details (`details?: unknown`) are recursively scrubbed across nested objects, arrays, and map entries. Circular references are safely detected and truncated using a visited `Set` to prevent infinite recursion.
- **Mandatory Channels:** Redaction runs before CLI display, logs, audit details, provider requests, artifacts, and recovery evidence.
- **Storage Failure:** Secrets remain only in `$HOME/.virca` with file mode `0600` and directory mode `0700`; storage elsewhere, plaintext exposure, or redaction failure rejects with `BOUNDARY_VIOLATION` and fail-closed behavior.
