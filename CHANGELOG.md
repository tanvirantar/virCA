## 0.2.7
- Persist sessions on disk under .virCA/sessions; restore last used session on open.
- Session memory with goal, files, decisions; compact near 80% context.
- Footer line with input/output tokens, context percent, model name, color thresholds.
- Show project folder and changed files in chat turn.

# Changelog

## 0.2.6

Released 2026-12-23.

- Stopped the Gemini crash and memory growth (crash fix plus streaming hardening).
- New Logs page and API: recent lines, errors filter, pause, copy, download, clear.
- Clean header: hamburger, session title, chat menu, model pill in composer.
- Beginner by default: chat shows a short summary line; Advanced switch reveals full detail.
- Settings simplified: Appearance, Chat, Security, About. Provider and model control moved to Providers.
- OmniRoute-style provider add: search 541 providers, tap, paste key, Connected.
- Sessions page: list, resume, delete; sessions saved on the server and survive a restart.
- File diff cards: compact file card with counts, tap to expand.
- 541 providers in the catalog.

## 0.2.5

Released 2026-12-23.

- Fixed illegal lifecycle transition when sending a new message after a previous request in the same server session.
- Each new user message now starts a fresh RequestLifecycle from Received.
- Vague input such as "hi" now returns a clarification question instead of dispatching to COO or departments.
- Terminal state from one request no longer blocks the next request.

## 0.2.4

Released 2026-12-23.

- Provider setup wizard: pick a provider, paste the key, tap Set up. Base URL and default model fill in.
- Presets for Gemini, Groq, DeepSeek, OpenRouter, OpenAI, Anthropic, and OmniRoute with checked base URLs.
- Choosing a preset in the Providers form fills base URL and model; fields stay editable.
- Model list is fetched automatically after a provider is saved.
- Plain error messages for bad keys, no credit, rate limits, missing models, and unreachable providers.
- One-tap Use OmniRoute button for the local gateway.
- jsdom click tests cover the new controls and the console-error assertion.

## 0.2.3

Released 2026-12-23.

- Redesigned web UI with a clean chat screen and a hamburger drawer for all other screens.
- Removed the old sidebar and bottom tab bar from the served UI.
- Fixed the packaged build so the zip ships the current UI; added a release guard and a test.
- Working initial load state and Send flow verified in tests.

## 0.2.1

Released 2026-12-23.

- Mobile-first web UI redesign with dark and light themes, responsive layout, and 44px touch targets.
- Chat improvements: conversation bubbles, markdown and code blocks with copy, readable diff cards, collapsible activity, streaming, auto-scroll, stop and retry.
- Working buttons and endpoints across setup, providers, models, combos, tasks, approvals, jobs, git, preview, settings, and inspect screens.
- Provider management: multiple providers, presets and custom OpenAI-compatible URLs, masked keys, test connection, edit, delete, active and backup.
- Model management: fetch from `/models`, manual add, enable and disable per provider.
- Combo management: named provider+model combos, activation from UI or chat header, active combo shown in replies.
- HTTP tests for the new and existing web endpoints, including bad input and failure cases.

## 0.2.0

Released 2026-12-23.

- `virCA` opens the web UI by default; TUI is secondary.
- Real department engines for Engineering, Models, Research, Data, Integration, Creative, Quality, Security, Infrastructure, and Experience.
- CEO and COO orchestration with multi-department plans.
- Multi-provider management with active and backup providers, key masking, and honest fallback messages.
- Streaming assistant text and changed-file diff summaries in the TUI and web UI.
- `install.sh` for Termux, Linux, and macOS.
- Documented environment test failures (Plan 4 items 1-2, full-org security scan).
- Safe file and shell helpers with path confinement and approvals.
- Rollback snapshots with real restore.
- Read-only inspection helpers and agent tool loop.
- Real verification commands and evidence.
- Preview server start/stop and screenshot availability.
- Binary asset support and image/speech generation.
- Background jobs and context management.
- Planning and resume support.
- CEO hierarchy level source moved into `CEO/shared/*`; department tree files and packages reuse it.
- Git operations and package install.

## 0.1.0

First release of virCA.

- Plan 5 architecture: CEO, COO, and 10 departments.
- Department runtime with workers, tasks, and progress.
- CLI commands: init, run, status, doctor, approvals, approve, deny, verify, version, help.
- Rollback: best-effort restore of worker-declared file changes on failed runs.
- Evidence and verify: automatic evidence recording; verify returns a clear pass or fail.
- End-to-end tests for the full flow, rollback, and verify.
- Release tarball and install smoke test.

## 0.1.0 - Hierarchy levels

- Added real packages for DH, Unit, UL, Team, and TL with typed contracts, delegation, escalation, and rollup logic.
- Seeded the full org chain USER -> CEO -> COO -> DEPARTMENT -> DH -> UNIT -> UL -> TEAM -> TL -> WORKER.
- Fixed department runtime chain resolution to use real org nodes.

## 0.1.0 - Review fixes before 0.2.0

- Security scan now scans the project/task-provided directory, supports configurable thresholds and exclusions, and no longer aborts tasks on unrelated repository files.
- Added mock-HTTP tests for the OpenAI-compatible provider (request shape, normal response, streaming/tool calls, HTTP errors, malformed response, timeout).
- Department file writes are confined with core `resolveConfinedPath`/`safeWriteFile`; overwrite requires an explicit allow flag or approval.
- Removed the silent fake-provider fallback in runtime bootstrap; a configured provider is now required.
- Resume now re-executes remaining steps through the real path and reports completed/missing tasks.
- Hierarchy exercise failures are logged instead of silently ignored.
- Environment-only Plan 4 checks skip on non-matching hosts.
