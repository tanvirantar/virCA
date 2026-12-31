# Releasing virCA

## Active release target

The active development and next major release target is **v1.0.0**. The former v0.4.0–v0.9.0 proposals are consolidated into the [v1.0.0 master roadmap](roadmap/v1.0.0-master-plan.md). They are workstreams toward one release, not a sequence of required intermediate releases.

Historical tags, changelog entries, and release-status records must remain accurate. Do not rewrite historical versions to 1.0.0.

## Version policy

- Use semantic versioning for actual releases.
- Keep root package, workspace package manifests, lockfile metadata, release script, generated package metadata, and release artifacts consistent with the repository's documented workspace versioning policy.
- Before the v1.0.0 version bump, audit whether workspace packages are independently versioned or intentionally share the root version. Do not mass-replace version strings.
- A version becomes a release only after its validation, artifact checks, and release approval are complete.

## Release readiness

Before tagging v1.0.0:

1. Complete the acceptance criteria in the v1.0.0 master roadmap.
2. Audit and align root/workspace package versions, lockfile metadata, and `scripts/release.mjs`.
3. Run `npm ci --no-audit --no-fund` from a clean checkout.
4. Run `npm run build`.
5. Run `npm run typecheck`.
6. Run `npm run lint` and the documented Standard and Full test profiles.
7. Run `npm run release` and inspect the generated artifact contents.
8. Run `npm run smoke:install` and verify the installed CLI version.
9. Record platform-specific verification and clearly label any unsupported or unverified platform.
10. Tag `v1.0.0` only after release sign-off.

Do not claim a check passed unless its output was observed and recorded.

## Install a specific artifact

Install the generated tarball using the package manager and prefix documented by the release instructions for that version. Do not assume a historical artifact or package name represents the v1.0.0 release.
