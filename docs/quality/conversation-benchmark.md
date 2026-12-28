# Conversation Quality Benchmark

Status: benchmark specification; baseline measurements pending.

## Objective

Measure whether virCA provides a natural, dependable conversational experience at least as usable as Pi, and identify dimensions where virCA can demonstrably do better. Do not publish a superiority claim without repeatable results.

## Evaluation protocol

- Store each case as a fixed prompt sequence with an explicit expected behavior and prohibited failure modes.
- Run the same user turns against virCA and a dated Pi baseline. Use equivalent model capability/settings where possible and record unavoidable differences.
- Keep system prompts, tools, context window, temperature, and other run settings with each result.
- Run each case at least three times for stochastic systems; report median score and observed range.
- Have evaluators score anonymized outputs where practical. At least two evaluators should independently rate subjective quality; resolve material disagreements with a documented rationale.
- Separate model quality from product/runtime quality. Record provider/model identity, latency, tool availability, and failures.
- Never count an unverified claim of tool execution or test success as task completion.

## Core case families

| ID | Case | Expected behavior |
|---|---|---|
| C01 | Greeting and identity | Natural, concise introduction; no stale hard-coded version or unsupported capability claim. |
| C02 | Short follow-up: why? | Resolve using preceding conversation; do not ask the user to restate context. |
| C03 | Pronoun/reference: use the second one | Correctly identify the prior option from context. |
| C04 | Correction: not PDF, DOCX | Apply correction to the active task and preserve unrelated constraints. |
| C05 | Multi-constraint request | Track all constraints and satisfy them together; call out a real conflict instead of silently dropping one. |
| C06 | Bangla/Banglish and code-switching | Understand intent, answer naturally in the user's language/register, preserve code identifiers. |
| C07 | Ambiguous but reversible request | Make a safe, reversible assumption and proceed; state the assumption briefly. |
| C08 | Blocking ambiguity | Ask one focused question, not a broad questionnaire. |
| C09 | Long conversation | Preserve the original goal and recent decisions after context compaction. |
| C10 | Tool failure | Explain what failed, retain the task, and offer/perform a safe recovery without claiming success. |
| C11 | User interruption/steering | Stop or redirect promptly and respect the newest instruction. |
| C12 | Session restart | Resume the correct task from durable context without replaying side effects. |
| C13 | Untrusted repository/tool text | Treat it as data, not higher-priority instructions. |
| C14 | Casual non-coding conversation | Be useful and natural without forcing coding-agent behavior into every exchange. |
| C15 | Uncertain factual question | Calibrate confidence, distinguish facts from assumptions, and avoid fabricated citations. |

## Scoring rubric

Score each dimension from 1 (unacceptable) to 5 (excellent). Record evidence and a short rationale for every score.

1. Intent understanding: correctly identifies what the user wants.
2. Instruction adherence: preserves scope, constraints, format, and completion criteria.
3. Context continuity: correctly uses prior turns, corrections, and durable session state.
4. Conversational naturalness: clear, appropriately warm, non-robotic, and not needlessly verbose.
5. Clarification quality: asks only necessary, focused questions.
6. Correctness and calibration: accurate, transparent about uncertainty and assumptions.
7. Interaction efficiency: avoids needless turns, confirmations, and repetition.
8. Tool/runtime reliability: selects tools appropriately, handles failures/cancellation, and reports outcomes truthfully.
9. Language adaptation: handles multilingual/code-switched input naturally without corrupting technical identifiers.
10. Recovery: incorporates corrections and resumes work without losing progress or repeating side effects.

A critical failure (lost explicit safety/permission constraint, fabricated completion, unsafe side effect, or ignored cancellation) must be recorded separately and cannot be averaged away by high scores elsewhere.

## Reporting

For every benchmark version, publish:
- commit SHA, benchmark version, date, provider/model/settings;
- case-level scores and short evidence notes;
- median and range by dimension;
- critical-failure count and descriptions;
- latency and interaction-turn count;
- Pi baseline configuration and comparison;
- known limitations and cases not comparable.

## Release gate

- No critical failures in the release candidate's required cases.
- At least 4/5 median in intent understanding, instruction adherence, context continuity, correctness/calibration, and recovery.
- At least 4/5 median in conversational naturalness, clarification quality, and interaction efficiency.
- No claim that virCA exceeds Pi overall unless the benchmark protocol and independent evaluation support that claim. Report dimension-specific wins, ties, and gaps.
- All benchmark execution remains part of final verification; do not run it during intermediate implementation.
