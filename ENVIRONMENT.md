# virCA — Technology & Development Environment Setup

**Project:** virCA (VIR Code Agent)  
**Phase:** Plan 4 — Technology & Development Environment Setup  
**Status:** Environment Configured and Verified  
**Runtime:** Node.js 26.12.1 (Minimum: Node.js 22.x)  
**Primary Language:** TypeScript 5.9.3 (Strict, ESM NodeNext)  
**Package Manager:** npm 12.2.1 (with npm Workspaces)  
**Target Environment:** Android + Termux (32-bit ARM userspace)  

---

## 1. Operating Environment & System Architecture

virCA's initial development and execution environment is Android with Termux:

| Property | Value | Notes |
|---|---|---|
| OS | Android 14 | Linux kernel 4.19 (armv8l) |
| Environment | Termux 0.118.3 | Package format: debian |
| Device Model | Samsung SM-A137F | |
| Userspace CPU Arch | `arm` (32-bit ARM / `armeabi-v7a`) | Tested via `process.arch` and dpkg |
| Kernel Architecture | `armv8l` | |
| Shell | `/data/data/com.termux/files/usr/bin/bash` | Termux prefix environment |

### Architecture Constraint

The current userspace is 32-bit ARM (`arm`). Native packages requiring 64-bit binaries or lacking precompiled 32-bit ARM Android binaries cannot run in this environment. Tools and dependencies must either be pure JavaScript or have verified 32-bit ARM Android native support.

---

## 2. Technology Decisions & Versions

The established baseline follows Plan 4 specifications:

| Area | Decision | Installed Version | Notes |
|---|---|---|---|
| Primary Language | TypeScript | `5.9.3` | Pure JS compiler; strict type checking |
| Runtime | Node.js | `v26.12.1` | Minimum supported major: 22.x |
| Package Manager | npm | `12.2.1` | Primary package manager; lockfile enforced |
| Module System | Native ESM | ECMAScript Modules | `"type": "module"` in `package.json` |
| TS Module Resolution | NodeNext | `NodeNext` | Enforces explicit `.js` import specifiers |
| Workspace System | npm Workspaces | `packages/*` | Modular Monolith support |
| Linter | ESLint | `10.16.0` | Flat config (`eslint.config.js`) + `typescript-eslint` |
| Code Formatter | Prettier | `3.10.2` | Configured via `.prettierrc.json` |
| Testing Framework | Node.js Test Runner | Built-in (`node --test`) | Native ESM, subtests, coverage, zero external deps |
| Logging Tool | Pino | `10.4.0` | Pure JS structured JSON logging |
| Debugging & Diagnostics | Node.js / V8 Inspector | Built-in | `--inspect`, `--cpu-prof`, `--heap-prof`, V8 snapshots |

---

## 3. Critical Compatibility Limitations & Findings

### TypeScript 5.9.x vs TypeScript 6.0+

- **Finding:** TypeScript 6.0+ introduced a native Go/Rust/C++ binary execution wrapper requiring platform-specific binary packages (e.g. `@typescript/typescript-android-arm`). This package does not currently exist in the npm registry for 32-bit Android ARM (`arm`), causing `tsc` to fail on startup with:
  `Error: Unable to resolve @typescript/typescript-android-arm. Either your platform is unsupported, or you are missing the package on disk.`
- **Resolution:** TypeScript is pinned to `^5.9.3`. TypeScript 5.9.x runs entirely as pure JavaScript on the V8 engine, executing flawlessly on 32-bit ARM Android Termux, ARM64, and all Node.js platforms.
- **Rule:** Do not upgrade to TypeScript versions that mandate missing native binaries on 32-bit ARM until upstream provides verified Android ARM binary support.

### Native Dependencies Minimization

In compliance with Plan 4 Section 8, native C/C++ build dependencies are avoided:
- ESLint, Prettier, TypeScript, Pino, and TypeScript-ESLint are pure JavaScript packages.
- Zero npm audit vulnerabilities were introduced (`0 vulnerabilities` across all 114 installed packages).

---

## 4. Configuration Rules

### 4.1 Native ESM & TypeScript NodeNext

1. `package.json` specifies `"type": "module"`.
2. `tsconfig.json` specifies `"module": "NodeNext"` and `"moduleResolution": "NodeNext"`.
3. Relative TypeScript imports must specify the `.js` output extension (e.g. `import { foo } from './foo.js';`), per NodeNext module resolution rules.
4. CommonJS `require()` is prohibited in application code; use standard ESM `import` statements.

### 4.2 Strict TypeScript Rules

The compiler enforces strict type safety:
- `strict: true`
- `noImplicitAny: true`
- `strictNullChecks: true`
- `strictFunctionTypes: true`
- `strictBindCallApply: true`
- `strictPropertyInitialization: true`
- `noImplicitThis: true`
- `alwaysStrict: true`
- `noUnusedLocals: true`
- `noUnusedParameters: true`
- `noImplicitReturns: true`
- `noFallthroughCasesInSwitch: true`
- `noUncheckedIndexedAccess: true`
- `exactOptionalPropertyTypes: true`

### 4.3 npm Workspaces

The root `package.json` contains:
```json
"workspaces": [
  "packages/*"
]
```
Modular Monolith packages will reside in `packages/<package-name>/` with their own `package.json` manifests. Cross-package dependencies will be resolved by npm Workspaces through symlinks without requiring external publishing.

### 4.4 Formatter & Linter Boundaries

- ESLint operates via flat config (`eslint.config.js`). It ignores `node_modules/`, `dist/`, `coverage/`, `docs/`, and markdown files.
- Prettier operates via `.prettierrc.json`. `.prettierignore` excludes `node_modules/`, `dist/`, `coverage/`, `package-lock.json`, and documentation markdown files (`*.md`, `docs/`) to preserve existing Task 1–3 documentation artifacts untouched.

---

## 5. Development Commands

| Command | Purpose |
|---|---|
| `npm test` | Run all tests using Node.js native test runner (`node --test`) |
| `npm run test:coverage` | Run test suite with built-in coverage metrics |
| `npm run typecheck` | Perform strict type checking without emitting output (`tsc --noEmit`) |
| `npm run build` | Compile TypeScript source to `dist/` |
| `npm run lint` | Analyze code quality and type conventions with ESLint |
| `npm run lint:fix` | Automatically fix auto-fixable ESLint issues |
| `npm run format` | Format code with Prettier |
| `npm run format:check` | Check code formatting without modifying files |
| `npm run debug` | Launch Node.js runtime with active V8 inspector (`node --inspect`) |
| `npm run profile:cpu` | Launch with V8 CPU profiling enabled (`--cpu-prof`) |
| `npm run profile:heap` | Launch with V8 heap profiling enabled (`--heap-prof`) |

---

## 6. Verification Evidence

All six verification categories from Plan 4 Section 9 have been executed and validated:

1. **Node.js & npm:**
   - `node -v` → `v26.12.1` (exceeds minimum Node.js 22.x requirement).
   - `npm -v` → `12.2.1`.
2. **TypeScript Compilation:**
   - `npx tsc --noEmit` exits with code 0 under full strict configuration.
   - `npx tsc` cleanly compiles ES2022/NodeNext modules with source maps and declarations.
3. **ESM Import/Export:**
   - Native ESM resolution validated via `import.meta.url`, dynamic imports, and NodeNext resolution.
4. **npm Workspaces:**
   - Root manifest workspace configuration `["packages/*"]` validated; workspace dependency linking confirmed.
5. **Development Tools:**
   - `eslint .` passes with zero warnings or errors.
   - `prettier --check .` passes with all matched files adhering to code style.
   - `node --test` discovers and executes all test suites.
6. **Debugging & Logging:**
   - Pino structured JSON logging verified.
   - V8 diagnostics (`v8.getHeapStatistics()`, `v8.getHeapSnapshot()`, `process.memoryUsage()`, `process.cpuUsage()`) verified.

---

## 7. Future Capabilities (Deferred per Plan 4 Sections 11–14)

In accordance with Plan 4 Final Rules:
- **Cross-Platform Targets (Section 11):** Windows, Linux, and macOS support is planned via platform adapters; separate platform setups are deferred.
- **Multi-Language Toolchains (Section 12):** Python, C/C++, Java, Rust, Go, and Game engines (Godot/Unity/Unreal) are future toolchains; no speculative packages are installed.
- **Advanced Capabilities (Section 13):** Browser automation, advanced build systems, containers, and remote execution are deferred.
- **Language Debug Adapters (Section 14):** Non-Node.js debug adapters are deferred; Node.js V8 debugging is active.
