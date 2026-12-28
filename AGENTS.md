# virCA Agent Working Rules

This file is the mandatory execution guide for AI agents and contributors working in this repository.

## 1. Read the project plan before acting

At the start of every task or fresh session:

1. Read this file completely.
2. Read the relevant phase and acceptance criteria in `docs/roadmap/v0.4.0-stabilization-plan.md`.
3. Read the relevant verification rules in `docs/testing/README.md` and `docs/testing/ci-and-execution-profiles.md`.
4. Inspect the current branch, open PR, recent commits, working-tree state, and relevant tests before editing.
5. State the exact task, scope, likely files, and smallest verification command. Do not begin unrelated work.

Do not assume the user or previous agent has supplied all context. Do not invent requirements. If the plan conflicts with the current task, stop and ask for clarification.

## 2. Work in small, reviewable steps

- Investigate the specific reported failure before changing code.
- Read only the relevant job/step log, source, and tests first.
- Identify a concrete root cause; do not patch symptoms speculatively.
- Make one small, focused change per commit where practical.
- Add or update a regression test for the defect.
- Run the narrowest relevant test immediately after the change.
- If it fails, inspect that failure and fix only that issue.
- Avoid unrelated refactors, formatting churn, dependency upgrades, and scope expansion.
- Preserve existing user data, source files, and unrelated changes.

## 3. Verification profiles and time discipline

Use the repository's documented profiles in `docs/testing/ci-and-execution-profiles.md`:

- **Fast:** preferred during the edit loop; run the smallest targeted test and relevant static check.
- **Standard:** run once after a coherent batch of related fixes, before requesting review.
- **Full:** reserve for the appropriate integration, main-branch, or release verification stage.
- **Live:** run only when explicitly required and approved.

Additional execution rules:

- Never run the full suite after every tiny edit.
- Do not start overlapping or duplicate test/CI runs.
- Do not repeatedly poll a long-running command. Check once at a reasonable interval; if it is still running, report the exact state and stop polling until there is a meaningful reason to check again.
- Do not ask the user to wait without giving a verified result.
- If a test command is unavailable or its duration is unknown, inspect package scripts first and choose the narrowest supported command.
- Do not claim a check passed unless its actual output or authoritative CI result confirms it.

## 4. CI failure protocol

When CI fails:

1. Identify the failed workflow run, job, and exact step.
2. Retrieve only that failed job/step's logs.
3. Separate the first actionable error from cascading errors.
4. Trace it to the relevant source and test.
5. Make one minimal fix and run the corresponding targeted test.
6. Accumulate related fixes, then run Standard verification once.
7. Start a new CI run only when a new commit or meaningful verification change requires it.

Do not rerun an unchanged failing workflow just to see whether it turns green. Do not modify passing areas to work around a failure. Do not hide failures with retries, skipped tests, weakened assertions, or broad timeouts.

If logs are unavailable, report that limitation. Do not guess the cause or claim the job passed.

## 5. Git and pull-request safety

- Never commit directly to `main`; use a focused feature branch and PR.
- Never force-push, rewrite shared history, or overwrite another person's work.
- Inspect the diff before committing and keep the PR scoped.
- Do not merge, close, or retarget a PR unless the user explicitly authorizes that action.
- Do not merge any pull request until its required checks pass and the user explicitly authorizes the merge.
- A green targeted test is not equivalent to a green CI run.
- A green CI run is not, by itself, proof of release readiness or security certification.

## 6. Security and repository integrity

Follow the guardrails in the roadmap. Never commit credentials, tokens, local databases, user data, caches, `node_modules`, or machine-specific configuration. Do not weaken permission checks, path confinement, secret redaction, or security tests to make a test pass. Prefer argument arrays over shell command strings and validate filesystem/process boundaries.

## 7. Reporting and stopping

After each small task, report only:

- **Changed:** exact files and concise description.
- **Cause:** evidence-based root cause, if fixing a defect.
- **Verified:** exact commands/checks and actual outcomes.
- **Not verified:** anything still pending or unavailable.
- **Next:** one smallest next action, or state that no action is being taken.

If work is blocked, stop and report the blocker. Never imply that work continues in the background unless a real process is confirmed running. Never make the user wait for an unverified result.

## 8. Definition of done

A task is complete only when its acceptance criteria are met, relevant regression tests pass, the diff is reviewed, and the report distinguishes verified results from pending checks. Release or merge decisions must follow the repository's plan and the user's explicit authorization.
