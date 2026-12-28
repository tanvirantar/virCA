# Termux Archive Recovery Audit — v0.3.5 and v0.3.6

Date: 2026-12-28
Input: user-uploaded `virca-termux-backup.zip`
Archive SHA-256: `19d1fbba8bb38540db5dafb655c26f8040b8c1ac4007b1bafddc10d28177c7be`
Repository: `tanvirantar/virCA`
Audit branch: `audit/termux-archive-recovery`

## Executive result

The Termux backup contains two application snapshots:

- Root `dist/` with root `package.json` version `0.3.5`.
- `virca-0.3.6/dist/` with nested `package.json` version `0.3.6`.

This is materially more useful than the previously inspected standalone 0.3.6 release ZIP: it preserves a second, older build alongside 0.3.6. Both trees contain source-like ESM JavaScript under `packages/*/src/`, plus tests and the separate CEO tree.

However, this is still not a reproducible development workspace. The archive has no TypeScript files, source maps, Git metadata, package/workspace manifests for the 34 internal packages, or `node_modules`. The root package manifests describe a packaged distribution and do not define build scripts or a workspace. The archive therefore supports code-level inspection and selective runtime experiments, but it is not sufficient to safely claim that the original source workspace has been recovered.

## Inventory

| Item | Root snapshot (0.3.5) | Nested snapshot (0.3.6) |
|---|---:|---:|
| Files under `dist/` | 516 | 517 |
| JavaScript files | 516 | 517 |
| Test files matching `.test.js` / `.spec.js` | 150 | 151 |
| Internal package directories under `packages/` | 34 | 34 |

Archive totals: 1,037 files across 1,442 ZIP entries. The archive contains two package manifests and two installer scripts (the root installer and the nested 0.3.6 installer). It contains no `node_modules`, `.git` metadata, `.ts` files, or `.map` source maps.

Both snapshots declare Node.js >=22 and npm >=10. Their package entry point is `dist/packages/cli/src/main.js`. Neither root package manifest declares build, test, lint, or workspace scripts.

## Snapshot comparison

There are 516 JavaScript paths common to both snapshots:

- 508 common JavaScript files are byte-identical.
- 8 common JavaScript files differ.
- The 0.3.6 snapshot has one additional JavaScript file.
- No JavaScript paths exist only in the 0.3.5 snapshot.

The eight changed common files are:

1. `ceo-runtime-bridge.js`
2. `packages/cli/src/main.js`
3. `packages/cli/src/session.js`
4. `packages/cli/src/web.js`
5. `packages/core/src/agent-loop.js`
6. `packages/core/src/agent-prompt.js`
7. `packages/core/src/mcp.js`
8. `virca-features.js`

Most differences update the reported version from 0.3.5 to 0.3.6. The 0.3.6 `packages/cli/src/web.js` also improves the client-side error event handling by appending string details to the displayed error and using an alert fallback. This is a source diff observation, not a claim that the behavior has been runtime-tested.

## Installer finding

Both installer scripts included in the uploaded archive still contain the old `virCA-install` helper with:

```bash
rm -rf "$HOME"/virca-*
```

That wildcard can remove unrelated directories in the Termux home directory whose names match `virca-*`. This is unsafe and is retained here as an archive finding.

The current repository `main` branch has already removed this broad deletion and uses a dedicated release directory for ZIP extraction. The archived installer copies should not be copied over the safer `main` installer. This also explains why the installer state in the Termux backup differs from the already-merged repository fix.

## Validation performed

- ZIP directory and file inventory completed.
- Package versions and entry points read from both package manifests.
- JavaScript paths compared by SHA-256 content hashes.
- Changed JavaScript files inspected with unified diffs.
- Both archived installer scripts inspected for the broad deletion pattern.
- No full application test suite was run from this backup: dependencies were deliberately excluded from the ZIP and the package/workspace scripts are absent.
- No claim is made that all 301 archived test files pass.

## Recommended next steps

1. Preserve both snapshots as audit evidence; do not replace one with the other.
2. Recover the actual development workspace or the missing package/workspace metadata from its original location or Git history.
3. Keep the safe installer implementation already present on `main`; add dynamic installer tests before considering that work complete.
4. Restore dependencies and workspace metadata from authoritative source before attempting full test/build/CI claims.
5. Review runtime execution, Git command construction, authentication, and persistence boundaries from the recovered JavaScript, then add focused regression tests.

## Handling policy

Do not commit authentication files, API keys, provider tokens, session data, local databases, `node_modules`, or the complete packaged ZIP into the repository. This report records only non-secret inventory and code observations.


## Initial runtime-boundary review (static inspection only)

A first pass over the 0.3.6 JavaScript snapshot identified the following high-priority review targets. These are code-level observations, not confirmed exploitable vulnerabilities; route authentication, caller trust, platform behavior, and runtime tests still need to be evaluated.

### 1. Storage helpers do not consistently use the safe-file confinement layer

In `packages/core/src/storage.js`, `storageRead`, `storageEdit`, `storageMkdir`, `storageRemove`, `storageRename`, and `storageCopy` resolve user paths with `path.resolve` and perform direct filesystem operations. In contrast, `storageWrite` delegates to `safeWriteFile`. The direct helpers do not visibly enforce the project-root confinement used by `safe-file.js`; absolute paths and parent traversal therefore require immediate caller/permission review. The exported `storageBash` also invokes `spawnSync(command, { shell: true })` directly.

Recommended fix direction: route every storage path through a shared confined-path resolver, apply permission checks consistently to read/write/edit/delete/move/copy, and replace shell-string execution with an argument-array API where feasible. Add tests for absolute paths, `..`, symlink escapes, and paths with spaces before changing runtime behavior.

### 2. Background jobs execute shell strings

In `packages/core/src/jobs.js`, `startJob` classifies command risk and then uses `spawn(command, { shell: true })`. Risky commands require an already-approved approval record, but the exposed CLI and web call sites shown in this snapshot call `startJob` without passing an approvals store. Non-risky commands still execute through a shell. The risk classifier is pattern-based, so its coverage and bypass resistance need testing.

Recommended fix direction: define a structured command contract (executable plus argument array), enforce permissions and approvals at the actual execution boundary, and retain a separate explicitly trusted shell mode only if necessary. Add tests for metacharacters, quoting, environment inheritance, timeout, cancellation, and approval state.

### 3. Shell permission handling needs a fail-closed review

In `packages/core/src/safe-shell.js`, `runShellCommand` checks permission rules. A `deny` decision throws, but an `ask` decision is only described in a comment as being handled by approvals; the code continues to command-risk classification. For a command classified as non-risky, execution proceeds without checking an approval record. This appears inconsistent with a fail-closed permission model and should be fixed only after confirming intended policy semantics and all call sites.

Recommended fix direction: make `ask` fail closed unless a matching, current approval is explicitly supplied and consumed. Add tests covering `allow`, `deny`, `ask`, plan mode, and both risky and non-risky commands.

### 4. Preview command execution is derived from project scripts

In `packages/core/src/preview.js`, preview detection reads package scripts and starts the selected `npm run <script>` using `shell: true`. The web route invokes preview startup without a separate approval argument. This may be intentional for a user-requested local preview, but it is still execution of project-controlled code and needs an explicit trust/approval contract, process lifecycle tests, and port validation.

### Scope and next validation

- Findings above are from static inspection of the packaged 0.3.6 JavaScript only.
- No live server was started and no untrusted command was executed.
- No exploitability claim is made.
- Before patching, trace every exported helper to its tool/API caller and inspect authentication/authorization middleware.
- Build regression tests against the intended policy, then implement each fix in a separate reviewable PR.


### API authentication and source-history checks

The 0.3.6 web server checks the generated virCA token for every `/api/*` route before dispatching to handlers. The preview and job endpoints inspected above are therefore behind that local token check in this build. This is an important mitigating control; the static findings above must not be interpreted as unauthenticated remote access. Token transport through query parameters and the trust boundary around local browser access still deserve a separate review.

The repository's initial commit tree was also inspected. It contains only `README.md`; the currently visible commit history therefore does not provide the missing original source workspace. This supports the conclusion that source recovery must come from the Termux development directory or another original backup, not from the current repository history.
