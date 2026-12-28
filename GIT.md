# virCA Git Usage

**Project:** virCA (VIR Code Agent)  
**Scope:** Plan 2 — local Git repository and version control  
**Repository type:** Local only. No GitHub, GitLab, cloud remote, or separate backup is used.

## Git Setup

- Environment: Android + Termux.
- Git is used only on this device, inside the virCA project folder.
- No remote server, automatic cloud sync, or separate backup system is part of this setup.
- Observed Git version during setup: Git 2.56.0.
- Repository initialization uses `main` as the initial branch.
- Global Git identity and other repositories are not changed.

## Repository Location

- Project and work tree: `~/virCA/` (`/data/data/com.termux/files/home/virCA`)
- Git history and local configuration: `~/virCA/.git/`
- There is no separate repository server and no configured remote.

## Git Identity

Local repository identity only:

- **Name:** Tanvir
- **Email:** tanvir.antar@gmail.com

This identity is commit metadata. It is not a GitHub account and does not require any GitHub or other remote service. It is stored in this repository's local Git configuration and applies only to virCA.

## .gitignore Rules

`.gitignore` excludes only unneeded or sensitive files:

- `node_modules/`
- Temporary files (`*.tmp`, `*.temp`, editor swap/backup files)
- Generated build output that does not need version control (`dist/`, `build/`, `*.tsbuildinfo`)
- Cache files (`.cache/`, `.npm/`, `.eslintcache`, `*.cache`)
- Debug logs (`*.log` and package-manager debug logs)
- Local environment files (`.env`, `.env.*`)
- Secret, API-key, and credential files (`*.pem`, `*.key`, `credentials.json`)
- Operating-system metadata (`.DS_Store`, `Thumbs.db`, `ehthumbs.db`, `Desktop.ini`)

These are not ignored:

- Source code
- Project documentation
- Configuration templates (`.env.example`, `.env.sample`, `.env.template`)
- Manifests such as `package.json`
- Lockfiles such as `package-lock.json`

API keys, passwords, and secret-containing files must never be committed.

## Branch Strategy

- **main:** the stable branch for approved work. Incomplete changes are not added directly to `main` without verification.
- **development:** the branch for new feature and system work. Approved changes are merged into `main` only after testing and review.
- Feature branches may be used later when a change needs isolation.
- No extra branches are created during this initial setup. Creating the `development` branch waits until development work actually starts.
- At setup, `main` is the only local branch.

## Commit Rules

Create a commit after a meaningful, coherent unit of work:

- A planning phase is complete.
- A system's work is complete.
- A feature is complete.
- An important bug is fixed.
- Tests and verification succeed.
- An approved architecture change is made.

Commit messages are short, clear, and describe the purpose of the change. Examples:

- `docs: add architecture documentation`
- `feat: implement task management`
- `fix: resolve task validation issue`
- `test: add workflow tests`

An incomplete or broken state must not be committed as if it were stable. If an incomplete snapshot must be committed, the message must say that it is incomplete.

The initial snapshot message for this repository is:

`chore: initialize virCA repository`

## Recovery Rules

If a change causes a problem, use Git history to return to an earlier committed state only through a safe, reviewed procedure.

Rules:

1. Check `git status` before any recovery.
2. If uncommitted work exists, assess the risk of losing it before doing anything else.
3. Choose a recovery method that does not destroy needed work.
4. Prefer a safe method even though this repository has no shared remote history.
5. Do not run `git reset --hard` without explicit permission.
6. Do not rewrite Git history without explicit permission.
7. Do not delete a branch or commit without explicit permission.
8. Do not run a forced destructive Git command without explicit permission.

Git records only committed history. It is not a backup for uncommitted changes, and it does not protect against loss of the phone or its storage.

## Security Rules

1. Never commit an API key, password, or other secret.
2. Keep secret-containing files out of tracking.
3. Ask before deleting any important change.
4. Do not damage Git history without explicit permission.
5. Inspect an existing repository and its commit history before changing it.
6. Preserve existing work.
7. Do not report a verification as successful unless it actually succeeded.

## Verification Results

Results below were checked during Plan 2 setup. The initial commit is the final setup action and uses the message `chore: initialize virCA repository`.

| Check | Result |
|---|---|
| 1. Git version | Passed. `git --version` returned `git version 2.56.0`; `git --help` exited 0. |
| 2. Repository location | Passed. Work tree is `/data/data/com.termux/files/home/virCA`; Git directory is `.git`. |
| 3. Local Git configuration | Passed. Local-only identity is set; `core.bare=false`; no remote is configured. Global identity remains unchanged. |
| 4. Name and email | Passed. Local name is `Tanvir`; local email is `tanvir.antar@gmail.com`. |
| 5. `.gitignore` behavior | Passed. Dependencies, temporary files, build output, caches, logs, `.env` files, keys, credentials, and OS metadata are ignored. Source, documentation, manifests, lockfiles, and `.env.example`/`.env.sample`/`.env.template` are not ignored. |
| 6. Initial commit | Completed by the setup commit `chore: initialize virCA repository`, which includes this verified result. |
| 7. Main branch | Passed. Current branch is `main`. |
| 8. Development-branch rule | Passed. The strategy is documented; `development` is not created until development work starts, so no extra branch exists at setup. |
| 9. Git status | Passed before commit: only untracked `.gitignore` and `GIT.md`, with no ignored or unrelated files staged. |
| 10. Recovery rules | Passed. Safe recovery rules are documented above, including the prohibition on unauthorized destructive Git commands. |
