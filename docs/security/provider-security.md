# virCA Model Provider Security Boundary (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 4 (Boundary E), 35 (Boundary E) & 44  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `VirCA — Plan 9_ Data Schemas, API & Communication Contracts (1).md`  

---

## 1. Provider Boundary Architecture (Plan 10 Section 4 — Boundary E)

Model providers (Google Gemini, Anthropic Claude, OpenAI, local Ollama) reside outside virCA's internal security perimeter. All communications crossing the provider boundary must be mediated by strict credential isolation, payload sanitization, endpoint whitelisting, and response validation.

```text
┌─────────────────────────────────────────────────────────────┐
│                 INTERNAL virCA TRUST DOMAIN                 │
│                                                             │
│  [ Worker / Models Dept ]                                   │
│        │                                                    │
│        ▼ (Passes request payload & model options)           │
│  [ Provider Adapter Boundary ]                              │
│        │  - Injects API Key from private DAC 0600 store     │
│        │  - Validates endpoint URL against allowlist        │
│        │  - Scrubs sensitive credentials from prompt        │
│        │  - Enforces request timeout & cancellation token   │
└────────┼────────────────────────────────────────────────────┘
         │
         │ Boundary E (HTTPS / Network Boundary)
         ▼
┌─────────────────────────────────────────────────────────────┐
│                 EXTERNAL PROVIDER DOMAIN                    │
│                                                             │
│  [ External LLM API ] (Gemini, Claude, OpenAI, Ollama)      │
│        │                                                    │
│        ▼ (Returns raw completion / error)                   │
└────────┼────────────────────────────────────────────────────┘
         │
         │ Boundary E (Untrusted Response Boundary)
         ▼
┌─────────────────────────────────────────────────────────────┐
│                 INTERNAL virCA TRUST DOMAIN                 │
│                                                             │
│  [ Provider Adapter Ingress ]                               │
│        │  - Scrubs raw provider errors / debug headers      │
│        │  - Normalizes vendor errors into VirError          │
│        │  - Parses & validates response against schema       │
│        │  - Stamps trustLevel: 'provider-generated'         │
│        ▼                                                    │
│  [ Models Dept / Calling Worker ]                           │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. Provider Credential Isolation (Plan 10 Section 44)

1. **Adapter-Level Enclosure:** Provider API keys are resolved from protected storage (`$HOME/.virca/secrets.json` or filtered `process.env`) strictly within the concrete adapter package (`packages/providers/*`).
2. **Zero Upstream Secret Leaks:** Domain workers, supervisors, and task records receive only neutral provider identifiers (`ProviderId: 'prv_google'`), never the underlying credentials.
3. **Key Rotation & Revocation:** When an API key is revoked or updated, the provider adapter re-reads the credential reference without requiring an application restart. Revoked keys fail closed immediately.
4. **Header Sanitization:** Debug logging within provider adapters must strip `Authorization`, `x-api-key`, and other authentication headers before emitting network trace logs.

---

## 3. Endpoint Whitelisting & Network Scoping (Plan 10 Section 44)

1. **Protocol Invariant:** Outbound provider traffic must use secure HTTPS (`https://`). Plaintext HTTP (`http://`) is strictly prohibited, except for local loopback instances (`http://127.0.0.1:<port>` or `http://localhost:<port>`) configured for local Ollama runtimes.
2. **Authoritative Endpoint Allowlist:**
   - Google Gemini: `https://generativelanguage.googleapis.com/**`
   - Anthropic Claude: `https://api.anthropic.com/**`
   - OpenAI: `https://api.openai.com/**`
   - Local Ollama: `http://127.0.0.1:11434/**`
3. **Redirect Disablement:** HTTP automatic redirects are disabled on provider HTTP clients to prevent redirect-based credential leakage or SSRF routing.

---

## 4. Request Payload Minimization & Secret Scrubbing (Plan 10 Section 44)

1. **Prompt Context Minimization:** Prompt payloads sent to external providers must contain strictly the context relevant to the active assignment. Full repository scans or sensitive environment configurations must never be transmitted.
2. **Pre-Transmission Scrubbing:** Every prompt payload is passed through the regex scrubbing engine (`SENSITIVE_PATTERNS`) prior to network transmission. Any accidentally included API keys, tokens, or local absolute credential paths are replaced with `[REDACTED_SECRET]`.
3. **Timeout & Cancellation Enforcement:** Every provider request enforces a wall-clock timeout (default 60 seconds; configurable per model tier). `AbortController` signals propagate through all asynchronous network spans to ensure immediate connection teardown upon user cancellation.

---

## 5. Untrusted Response Validation & Error Normalization (Plan 10 Sections 4, 23 & 44)

1. **Trust Classification Stamping:** All data returned from model providers is stamped with `trustLevel: 'provider-generated'`. It is treated as untrusted data until parsed and verified against strict domain schemas.
2. **Strict Schema Parsing:** Structured tool calls or JSON outputs emitted by models are validated using schema validators (e.g. `validateContractMetadata`). Malformed JSON, extra forbidden properties, or mismatched types trigger immediate normalization into `VALIDATION_FAILED` errors.
3. **Vendor Error Normalization:** Raw HTTP 4xx/5xx responses, rate-limit warnings, and vendor-specific exceptions are intercepted by the provider adapter and mapped into standard `VirError` structures:
   - Rate limit (429) -> `PROVIDER_RATE_LIMITED` (retryable: true)
   - Invalid key / auth (401/403) -> `AUTHENTICATION_FAILED` (retryable: false)
   - Context length exceeded -> `PAYLOAD_TOO_LARGE` (retryable: false)
   - Model server error (500/503) -> `PROVIDER_UNAVAILABLE` (retryable: true)
4. **Error Echo Sanitization:** If a vendor error message echoes back the original prompt or headers containing sensitive data, the error message is scrubbed before being raised into the application core.
