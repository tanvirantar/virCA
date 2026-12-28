# virCA Capability Review (audit only)

Scope: read-only audit of the repository at version 0.1.0. No release, no version bump, no zip.

## 1. Reading tools

### 1.1 File read (web UI)
- Where: `packages/cli/src/web.ts`, route `/api/file` GET.
- What it does: reads one file with `fs.readFileSync(full, 'utf8')` and returns JSON `{ path, content }`.
- Limits: UTF-8 text only; binary files may throw or be corrupted. No byte range, offset, or limit. Path is confined with `full.startsWith(dir)` where `dir` is the server root. No directory listing endpoint.

### 1.2 File snapshot for diffs (web run)
- Where: `packages/cli/src/web.ts` inside `/api/run`, function `snapDir`.
- What it does: walks the project folder recursively, skips `node_modules` and `.git`, reads each file as UTF-8 into a `Map`.
- Limits: files that fail to read are stored as `null`. Binary files may be misread. No size cap in code.

### 1.3 Security scan file read
- Where: `packages/security-department/src/engine.ts`, `scanFiles`.
- What it does: walks the project folder, skips `node_modules`, `.git`, `dist`, `coverage`, `.next`. Reads text extensions only. Skips files over 200,000 bytes. Skips files containing a NUL byte.
- Limits: extension allow-list. UTF-8 read. Regex patterns only. Scan root is the project/task-provided directory, not the repository root; thresholds and exclusions are configurable.

### 1.4 Experience (UX) scan file read
- Where: `packages/experience-department/src/engine.ts`, `collectUiFiles` and `scanUi`.
- What it does: walks the project folder and reads UI extensions (`.html`, `.htm`, `.css`, `.tsx`, `.jsx`, `.vue`, `.svelte`) as UTF-8.
- Limits: same skip dirs. No binary handling beyond UTF-8.

### 1.5 Data engine file read
- Where: `packages/data-department/src/engine.ts`, `findDataFile` and `parseData`.
- What it does: reads one JSON or CSV file as UTF-8. Parses records and columns. Preview is limited to 5 records or 1000 chars.
- Limits: only JSON or CSV. No range read. No other formats.

### 1.6 Research context file read
- Where: `packages/research-department/src/engine.ts`, `readContext`.
- What it does: reads each file in `contextFiles` as UTF-8 and slices content to 4000 characters.
- Limits: 4000 char cap per file. No binary handling. Files passed by caller; no discovery.

### 1.7 Command output read
- Where: `packages/quality-department/src/engine.ts` `runCommand`; `packages/infrastructure-department/src/engine.ts` `runCommand`; `packages/experience-department/src/engine.ts`; `packages/security-department/src/engine.ts` `auditDependencies`.
- What it does: runs a command with `execSync`, captures stdout and stderr, slices output to 4000 chars. Quality and infra timeout 120 seconds. Security `npm audit` timeout 60 seconds.
- Limits: no streaming, no interactive input. Output cap 4000 chars. Shell is the system shell. No allow-list of commands.

### 1.8 Provider response read
- Where: `packages/providers/src/openai-compatible.ts`.
- What it does: POSTs to `/chat/completions`, parses JSON, reads `choices[0].message.content`. Streaming reads SSE deltas.
- Limits: assumes OpenAI-compatible API. No tool calls. No retry except rate limit once in provider runtime. Timeout default 30 seconds.

### 1.9 Directory listing
- Where: internal use in scans and web snapshot. `fs.readdirSync`.
- What it does: lists directory entries for internal walks.
- Limits: no public API or user tool to list a folder.

### 1.10 Other read paths
- Config read: `packages/cli/src/io.ts` `readConfig` reads `virCA.config.json` or `virca.config.json`.
- Auth read: `packages/cli/src/web.ts` and `session.ts` read `~/.virCA/auth.json`.
- Registry/state files: `packages/persistence/src/store.ts` file store reads JSON files on load.

### 1.11 Missing read capabilities
- No glob, no grep or code search, no range read, no binary handling, no URL fetch except provider endpoints and one integration endpoint check, no web browsing, no log file reader.

### 1.12 Real read-only inspection (item 3)
- Where: `packages/core/src/inspect.ts` (`readFileRange`, `listDirectory`, `globFiles`, `grepFiles`), exposed via `packages/cli/src/web.ts` (`/api/inspect/*`) and `packages/cli/src/main.ts` (`virCA inspect`).
- What it does: confined range reads with line counts, directory listing with depth/entry caps, glob, and regex grep that skips binary and heavy folders, with result caps.
- Tool loop: `packages/core/src/tool-loop.ts` (`runToolLoop`) and provider tool-call support in `packages/providers/src/openai-compatible.ts`.
- Limits: still UTF-8 text only; result caps apply; symlink escapes are rejected by the same confinement layer.

## 2. Writing tools

### 2.1 File write (department engines)
- Where: `packages/*-department/src/engine.ts` in each `run*Task`.
- What it does: writes files from LLM JSON output using `fs.writeFileSync(path.resolve(cwd, f.path), content, 'utf8')` with `mkdirSync` recursive.
- Safety: review rejects empty files. Writes go through core `safeWriteFile`/`resolveConfinedPath`, so `..`, absolute paths outside root, and symlink escapes are rejected. Replacing an existing file requires an explicit allow flag or approval.
- Limits: only text files. Overwrites without backup. No atomic write.

### 2.2 Config write
- Where: `packages/cli/src/io.ts` `writeConfigIfAbsent`.
- What it does: writes `virCA.config.json` only if absent.
- Safety: does not overwrite existing config.

### 2.3 Auth write
- Where: `packages/cli/src/web.ts` `saveAuth`, `clearAuth`.
- What it does: writes or deletes `~/.virCA/auth.json`. Sets mode 0600.
- Safety: token-based API guard. No encryption beyond file mode.

### 2.4 Shell command execution
- Where: quality, infrastructure, experience, security engines.
- What it does: runs arbitrary commands with `execSync`, timeout 120s (60s for npm audit), captures output.
- Safety: no command allow-list. Runs in `cwd`. No sandbox. No approval inside engine.
- Limits: no background or long-running build beyond timeout. No streaming output.

### 2.5 Git operations
- Where: none in product code.
- What it does: nothing.
- Limits: no commit, branch, or diff apply support. Diff is computed only, not applied.

### 2.6 Package install
- Where: none in product code.
- What it does: nothing.
- Limits: no dependency install or upgrade by the agent.

### 2.7 Rollback
- Where: `packages/core/src/rollback.ts` (`saveRollbackSnapshot`, `rollbackTask`), `packages/department/src/runtime.ts`, `packages/cli/src/main.ts` (`virCA rollback`), `packages/cli/src/web.ts`, `packages/cli/src/tui.ts`.
- What it does: before a task changes project files, saves previous content and new-file markers under `.virCA/rollback/<taskId>.json`. `virCA rollback <taskId>` (or `--last`) restores edited files and removes newly created files, then removes the snapshot. Web UI and TUI call the same core function. Task state stores `rollbackSnapshotPath`/`rollbackSnapshot`/`snapshotPath` and `rollbackAvailable`.
- Safety: uses the same path confinement as writes. Refuses clearly when no snapshot exists.
- Limits: shell commands that modify tracked files are not snapshotted automatically unless they return rollback data; binary files are not handled.

### 2.8 Safety summary
- Confinement: web file read confined; file writes not confined.
- Approvals: policy engine exists but does not gate file writes or shell commands because actions do not match sensitive action names.
- Undo: none beyond rollback that is not populated.

## 3. Inspection tools

### 3.1 Build
- `npm run build` runs `tsc` for all packages. Real. Required before tests.

### 3.2 Typecheck
- `npm run typecheck` runs `tsc --noEmit`. Real.

### 3.3 Lint
- `npm run lint` runs `eslint .`. Real.

### 3.4 Format
- `prettier --check .` / `--write .`. Real.

### 3.5 Tests
- `npm test` runs `node --test 'dist/**/*.test.js'`. Real. 1142 tests, 3 expected environment failures.

### 3.6 Doctor
- `virCA doctor` checks store dir writable, runtime bootstrap, org validates, capabilities map. Real. File: `packages/cli/src/main.ts` `cmdDoctor`.

### 3.7 Verify
- `virCA verify <taskId>` runs evidence verifier. Real. File: `packages/cli/src/main.ts` `cmdVerify`, `packages/evidence/src/verify.ts`.
- Limits: checks evidence presence and markers; does not run commands.

### 3.8 Diff
- `computeFileDiff` in `packages/core/src/diff.ts`. Real LCS diff. Used by web and TUI.
- Limits: no patch apply. TUI compact view truncates to 20 lines.

### 3.9 Browser / preview
- None. Web UI is a server. No browser automation, screenshots, or DOM checks.

### 3.10 Running server
- `virCA` starts web server on 127.0.0.1. Real. File: `packages/cli/src/web.ts`.

### 3.11 Logs
- Audit log and pino logger exist. No tool to read logs. Security scan and UX scan are real but scan `process.cwd()`.

### 3.12 Dependency audit
- `npm audit --json` in security engine. Real. Fails on parse errors silently.

### 3.13 Missing inspection
- No test runner invocation by the agent, no lint invocation by the agent, no browser preview, no screenshot, no performance test, no coverage gate, no typecheck invocation by the agent. Quality engine can run configured commands, but nothing is configured by default.

## 4. Game capability (PUBG-like 3D game)

What virCA can do now:
- Generate text files, including source code for a game, via the Engineering engine.
- Run configured shell commands with timeout.
- Write HTML, SVG, markdown, JSON, and other text artifacts.

What it lacks:
- No asset creation (3D models, textures, audio, animations).
- No image or audio generation tools.
- No game engine knowledge or templates (Unity, Unreal, Godot).
- No GPU or graphics preview; no browser rendering of 3D.
- No playtesting or input simulation.
- No networking or multiplayer setup beyond text code.
- No long-running build support beyond 120 second timeout.
- No binary file handling.

Why: virCA is a text-file and command runner driven by an LLM. It has no media tools and no preview surface.

## 5. One-command large project capability

What exists:
- CEO request handling and lifecycle states.
- Request analysis by keyword to department mapping.
- Strategic plan with scope, priority, constraints, risks.
- COO planner and dependency graph validation.
- Scheduler with concurrency default 4.
- Department execution with evidence and verification.
- Backup provider fallback.
- Streaming assistant text and diff summaries.

What is missing:
- Planning is shallow: one deliverable per department, linear dependencies only.
- No task breakdown into files or functions.
- No retries beyond one retry in engines.
- No resume across sessions; state is files but no resume flow.
- No verification that done work meets requirements beyond file existence.
- No context management across long tasks; prompt context is limited by provider.
- No parallel work beyond departments; no background jobs.
- No escalation or human-in-the-loop beyond approvals.
- No long-running build support.

Where it stands: basic orchestration that can produce small sets of files. Not comparable to a full autonomous agent for large projects.

## 6. Concrete upgrade list

High priority:
1. (Done 0.2.0) Path confinement and shell approvals. Shared safe file-write layer in `packages/core/src/safe-file.ts`; department engines route writes through it. Shell execution in `packages/core/src/safe-shell.ts` runs in project root and routes risky commands through `packages/policy` approvals.
2. Add rollback data production in engines. Store `before` content before write. Files: engines + `packages/department/src/runtime.ts`.
3. Add real verification commands. Quality engine should run `npm test`, `npm run build`, `npm run typecheck` when configured. Files: `packages/quality-department/src/engine.ts`, `packages/cli/src/web.ts` to pass commands.
4. Add file read tool for the agent. Expose `/api/file` read to LLM prompt context. Files: `packages/cli/src/web.ts`, engines.
5. Add glob and grep utilities. New package or core helpers. Files: `packages/core/src`.

Medium priority:
6. Add range reads and binary handling to file read. Files: `packages/cli/src/web.ts`.
7. Add browser preview and screenshots. New module using Playwright. Files: new `packages/preview` or scripts.
8. Add asset generation (images). Integrate image generation API. Files: new creative tool.
9. Add longer-running build support with streaming output. Files: quality/infra engines.
10. Add context management: chunking and summarization for long tasks. Files: `packages/flow/src/analyze.ts`, CEO.

Low priority:
11. Add git operations (status, diff, commit). Files: new module.
12. Add dependency install. Files: infrastructure engine.
13. Add resume across sessions. Files: `packages/taskstore`, `packages/persistence`.
14. Add better planning: task graph with file-level tasks. Files: `packages/coo`, `packages/flow`.
15. Add game-specific templates and preview. Files: new package.

## Strongest points
- Real department engines with validation and reports.
- Multi-provider auth with masking and backup fallback.
- Streaming UI and diff summaries.
- Evidence and verification framework.
- One-command installer.

## Weakest points
- Path confinement and shell approvals are implemented (0.2.0).
- No binary or media support.
- No browser preview.
- Shallow planning.
- No rollback data.

### 1.13 Real verification commands and evidence (item 4)
- Where: `packages/core/src/verification.ts` (`detectVerificationCommands`, `runVerification`), wired in `packages/department/src/runtime.ts`.
- What it does: detects project check scripts (test, build, lint, typecheck), runs them through the safe shell, records command, exit code, duration, timestamps, and trimmed output. Missing commands are marked unknown instead of assumed pass.
- Evidence: stored in task state (`verification`, `verificationStatus`, `checks`) and the evidence store as `command` records.
- Gate: a task cannot be reported completed when a required check failed; the report lists `failedChecks`.
- Limits: checks run only when a project root is available; commands are subject to the safe-shell allow/risk rules.

### 1.14 Real browser preview and screenshots (item 5)
- Where: `packages/core/src/preview.ts` (`detectPreviewCommand`, `startPreview`, `stopPreview`, `captureScreenshot`), CLI `virCA preview`/`virCA screenshot`, web `/api/preview/*`.
- What works now: detects npm dev/start/preview/serve scripts or static index.html, starts a local-only server confined to the project root, waits for the port to answer, returns URL and pid, stops cleanly. Screenshots work only when Playwright or Puppeteer is installed; otherwise the code returns a clear message with the exact install command.
- Depends on installing a browser: screenshot capture requires Playwright or Puppeteer plus a browser binary. No browser is installed in this environment, so only the unavailable path was tested.
- Limits: preview assumes common ports for npm scripts; screenshot output is confined to `.virCA/preview`.

### 1.15 Real binary/file asset support and asset generation (item 6)
- Where: `packages/core/src/binary.ts` (`writeBinaryFile`, `readBinaryFile`, `writeAsset`) and `packages/core/src/assets.ts` (`generateImage`, `generateSpeech`), with CLI `virCA asset` and web `/api/assets/*`.
- What it does: binary-safe confined reads/writes with size caps and mime detection; agent `write_asset` tool saves base64 assets and reports path and byte size. Image generation calls an OpenAI-compatible `/images/generations` endpoint and speech calls `/audio/speech`, using the configured provider baseUrl, key, and models. Providers without support return an honest error.
- Needs a real provider key to run: both image and speech generation require a provider baseUrl and API key (or configured auth). Without them, the functions fail with a clear message.
- Limits: only base64 JSON image responses and binary audio responses are supported; no fake placeholder assets.

### 1.16 Long builds, background commands and context management (item 7)
- Where: `packages/core/src/jobs.ts` (`startJob`, `getJob`, `jobLogs`, `stopJob`, `listJobs`) and `packages/core/src/context.ts` (`trimToolOutputs`, `compactHistory`, `manageContext`), wired into `packages/core/src/tool-loop.ts` and web `/api/jobs/*`.
- Jobs: commands run through the safe shell confined to the project root, return a job id immediately, append output to `.virCA/jobs/<id>/output.log`, persist metadata, poll real exit codes, and kill leftovers on timeout. Risky commands still require approvals.
- Context: trims old tool output with a `[trimmed]` marker, compacts old history into a deterministic summary that keeps goal, decisions, files, errors, and next steps, and never drops the current goal or verification evidence. The tool loop calls it before each model invoke.
- Limits: job exit codes are only known after the process exits; context compaction is deterministic and does not call the model.

### 1.17 Resume and better planning (item 8)
- Where: `packages/core/src/planning.ts` (`createPlan`, `updatePlanStep`, `replan`) and `packages/core/src/resume.ts` (`buildResumeState`, `resumeTask`), wired into `packages/department/src/runtime.ts` and CLI `virCA resume`.
- Planning: before edits, the runtime creates a structured plan with ordered steps, files, checks, and risks, persists it in task state, and marks it fallback when no provider is reachable. Step status updates as work proceeds; re-planning on failure is capped.
- Resume: task state persists goal, plan, completed steps, files changed, pending approvals, verification status, last error, and snapshot id. `virCA resume <taskId>` re-executes remaining steps through the real department path, stops at pending approval or real failure, and reports completed/missing tasks. `virCA resume` with no id lists resumable tasks; `--status`/`--dry-run` only shows saved state.
- Limits: resume requires a persisted task and re-runs undone steps; it does not fabricate missing state.

### 1.18 Real git operations and package install (item 9)
- Where: `packages/core/src/git.ts` (`gitStatus`, `gitDiff`, `gitLog`, `gitAdd`, `gitCommit`, `gitCreateBranch`, `gitSwitchBranch`, `gitRevertLast`) and `packages/core/src/install.ts` (`detectPackageManager`, `installPackages`), with CLI `virCA git` / `virCA install` and web `/api/git/*`, `/api/install`.
- Git: real git commands confined to the repo root; honest output for non-repo, clean/dirty, no changes, and conflicts. Commits require a message and go through approvals.
- Install: detects npm/pnpm/yarn/bun from lockfiles, runs through the safe shell, captures real exit code and output, and is marked risky through approvals.
- Limits: requires the git and package manager binaries installed; tests do not use the network.

## Status

All 9 strengthening items are implemented. Tool-dependent caveats: screenshot capture needs an installed browser; git and package install need their binaries. Resume now continues saved work.

## Hierarchy
DH, Unit, UL, Team, and TL now have real packages and the full org chain is seeded by runtime bootstrap.

Hierarchy source now lives in `CEO/shared/{dh,unit,ul,team,tl}.ts`; department tree files wrap these shared factories; packages re-export the shared source through `packages/*/src/index.ts`.
