# virCA — Test Fixtures, Doubles & Concurrency (Plan 11)

- **Plan 11 Sections:** 21 (Test Data & Fixtures), 22 (Test Doubles), 23 (Time, Randomness & Concurrency)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Test Data & Fixtures (Plan 11 Section 21)

### 1.1 Fixture Principles (§21.1)
All test fixtures in virCA must be:
- **Deterministic:** Produce identical output under identical test execution.
- **Minimal:** Contain only the fields necessary to validate the targeted behavior.
- **Sanitized:** 100% free of real secrets, API keys, or private conversation data.
- **Versioned:** Stored in version control and updated alongside contract changes.
- **Clearly Labeled:** Documented with purpose, target schema, and boundary conditions.

### 1.2 Fixture Categories (§21.2)
The test framework maintains structured fixtures under `test/fixtures/`:
1. **Valid Input Fixtures:** Conforming UserRequests, CEO Directives, and Worker Execution tasks.
2. **Invalid Input Fixtures:** Missing required fields, invalid canonical IDs, out-of-range parameters.
3. **Boundary Fixtures:** Payloads at maximum byte size, empty collections, single-character tokens.
4. **Provider Response Fixtures:** Mocked OpenAI, Anthropic, Gemini JSON completions and SSE streams.
5. **Tool Response Fixtures:** Simulated git status, diff chunks, file trees, and linter JSON outputs.
6. **Error Response Fixtures:** Standardized provider 429, 500, network ECONNRESET payloads.
7. **Adversarial Security Fixtures:** Prompt-injection test vectors, path traversal strings, null byte sequences.
8. **Recovery Snapshot Fixtures:** Corrupted rollback journals, partial task states, migration test records.

### 1.3 Prohibited Fixture Content (§21.3)
The repository strictly prohibits committing:
- Live API tokens, SSH keys, passwords, or cloud credentials
- Real customer or developer private code repositories
- Production database dumps or unanonymized user conversation histories

### 1.4 Fixture Evolution Policy (§21.4)
When canonical contracts change in Plan 9, associated fixtures must be updated explicitly. Tests must never silently mutate outdated fixtures to conceal schema drift.

---

## 2. Test Doubles Architecture (Plan 11 Section 22)

virCA adopts an intentional taxonomy of test doubles to maintain fast, hermetic, and deterministic test runs without external dependencies.

### 2.1 Test Double Taxonomy

| Type | Definition | Usage in virCA |
| :--- | :--- | :--- |
| **Stub** | Supplies canned answers to function calls | Static configuration providers, fixed clock readers |
| **Fake** | Working implementation with simplified in-memory logic | `FakeModelProvider`, in-memory key-value store |
| **Mock** | Pre-programmed with expectations about calls and parameters | Verifying confirmation gate prompts, audit event loggers |
| **Spy** | Wraps real implementation to observe arguments and calls | Counting event emissions, tracking execution durations |
| **Simulator** | Models complex external subsystem behavior | In-memory virtual filesystem, subprocess execution simulator |

### 2.2 Canonical Test Double Implementations

#### `FakeModelProvider`
Implements `ModelProviderPort` without network access:
```typescript
export class FakeModelProvider implements ModelProviderPort {
  readonly providerId = 'fake-provider';
  private responses: Map<string | RegExp, ModelResponse> = new Map();
  private queue: ModelResponse[] = [];

  enqueueResponse(response: ModelResponse): void;
  registerPattern(pattern: string | RegExp, response: ModelResponse): void;
  async complete(request: ModelRequest): Promise<ModelResponse>;
  async *streamComplete(request: ModelRequest): AsyncIterable<string>;
}
```

#### `MockToolBoundary`
Safely validates worker actions against an in-memory virtual directory without modifying the host filesystem or executing dangerous shell commands.

---

## 3. Time, Randomness & Concurrency (Plan 11 Section 23)

### 3.1 Controlled Time (§23.1)
- Tests must never depend on real-world wall-clock delays (`setTimeout`, `sleep()`).
- Time-sensitive logic (retry backoff, lease expiry, confirmation timeout) injects a `TimeKeeper` or fake timer utility (`advanceBy(ms)`).
- Timeouts in tests are configured with generous ceilings to prevent false positives on slow mobile hardware.

### 3.2 Controlled Randomness & ID Seeding (§23.2)
- Unique ID generators support deterministic seeding during test runs.
- Math.random-based jitter in backoff logic accepts an injectable RNG or deterministic seed.
- Security-critical randomness (session tokens, cryptographic nonces) is never replaced with weak test generators in production code paths.

### 3.3 Concurrency & Race-Condition Verification (§23.3)
Tests simulate concurrent execution to expose subtle synchronization defects:
- Concurrent task assignment updates to the same parent directive
- Out-of-order event delivery and duplicate domain events
- Optimistic locking conflicts during state transitions
- Abort signal firing while an asynchronous I/O operation is in flight
- Race conditions between tool execution completion and cancellation requests
