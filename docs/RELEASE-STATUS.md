# Release status for virCA 0.2.4

## What was built

- Virtual company of AI departments.
- CEO, COO, and 10 departments.
- CLI with init, run, status, doctor, approvals, approve, deny, verify, version, help.
- Rollback on failed runs.
- Evidence recording and verify.
- Release tarball and install smoke test.

## How it was checked

- Last commit: e37da01.
- Tests: 1120 total, 1118 pass, 2 fail (expected Plan 4 environment failures).
- Typecheck: pass.
- Build: pass.
- Lint: pass (warnings only).
- Architecture validation: 5/5 pass.
- Install smoke test: pass (`virCA --version` returns 0.2.4).

## Known limits

- Not published to a public registry yet.
- Rollback restores only worker-declared file changes.
- Lint reports warnings only.