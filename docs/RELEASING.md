# Releasing virCA

## Version policy

Versions go from 0.1.0 to 0.9.0, then 1.0.0, then 1.1.0 to 1.9.0, then 2.0.0.

Each update is published as its own version. A user can pick a version and roll back to an earlier one.

## Release steps

1. Update the version in `package.json` and `packages/*/package.json`.
2. Run `npm run build`.
3. Run `npm run typecheck`.
4. Run `npm test`.
5. Run `npm run release`.
6. Run `npm run smoke:install`.
7. Tag the commit with the version.

## Install a specific version

```
npm install -g virCA-<version>.tgz --prefix <dir>
```