# virCA Test Doubles & Fixtures Specification (Plan 11)

**Document Reference:** Task 11 / Plan 11 Sections 21–23  
**Status:** Approved Test Doubles Baseline  

---

## 1. The Fake Model Provider (`FakeModelProvider`)

To ensure fast, offline, and 100% deterministic testing without incurring external API costs, virCA provides a first-class test double implementing `ModelProviderPort`:

```typescript
export class FakeModelProvider implements ModelProviderPort {
  readonly providerId = 'fake-provider';
  private cannedResponses: Map<string, ModelResponse> = new Map();

  enqueueResponse(pattern: string | RegExp, response: ModelResponse): void;
  async complete(request: ModelRequest): Promise<ModelResponse>;
  async *streamComplete(request: ModelRequest): AsyncIterable<string>;
}
```

- **Deterministic Matching:** Injects responses based on prompt keyword matching or sequential FIFO queue.
- **Simulated Failures:** Can be configured to simulate rate limits (429), timeouts, or malformed JSON payloads.

---

## 2. Mock Tool Boundary (`MockToolBoundary`)

Allows testing worker logic without mutating the developer's actual working tree:
- In-memory virtual filesystem representing project folders.
- Isolated subprocess simulator returning predefined exit codes and terminal strings.
- Audit event recorder verifying that actions are logged accurately.

---

## 3. Deterministic Time & Randomness Control

- **Time Freezing:** Tests involving timeouts or backoff delays use simulated clocks (`timeKeeper.advanceBy(ms)`).
- **ID Seeding:** Unique ID generators accept static seed strings during testing to produce predictable identifier sequences.
