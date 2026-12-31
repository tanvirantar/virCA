# virCA Platform Security, Supply-Chain & Package Rules (Plan 10)

**Document Reference:** Task 10 / Plan 10 Sections 6, 32, 33 & 34  
**Status:** Approved Planning Baseline  
**Governing Sources:** `VirCA — Plan 10_ Security, Permission & Recovery Planning (1).md`, `virCA-Plan-8-Final-Technical-Architecture.md`  

---

## 1. Multi-Platform Security Posture (Plan 10 Section 33)

virCA explicitly documents the exact operating system privileges, filesystem access mechanisms, and security capabilities across each supported platform. Platform abstractions must **never** falsely imply identical OS-level security guarantees.

### Android Termux (Primary Tier-1 Target Platform)
1. **Unprivileged Userspace Process:** Termux executes as an unprivileged Android application UID (e.g. `u0_a...`). virCA has **no root access**, no Linux user namespaces (`unshare`), no `chroot` isolation, no kernel `cgroups`, and no custom kernel seccomp profiles.
2. **Application-Level Logical Mediation:** virCA does **not** claim OS-level kernel containerization on Termux. All sandboxing mechanisms (workspace boundary validation, tool allowlists, risk gates) are **application-level logical mediations** enforced in TypeScript before any system call or process spawn is executed.
3. **Android Storage Partitioning Realities:**
   - **Termux Private Data (`/data/data/com.termux/files/home/`):** Protected by Android Linux DAC and SELinux sandbox. Standard POSIX permissions (`chmod 0600` for files, `chmod 0700` for directories) are fully enforced by the Linux kernel. All API credentials, configuration files, and audit logs must reside exclusively here.
   - **Shared External Storage Warning (`/sdcard`, `/storage/emulated/0`):** Shared storage emulates FAT32/sdcardfs. The Linux kernel ignores POSIX permissions (`chmod` is an effective no-op). Files residing on shared storage are world-readable by any application holding Android storage permissions. **Secrets, private keys, and audit logs must NEVER be stored on shared external storage.**
4. **Memory Ceilings on 32-bit Termux:** On 32-bit ARM (ARMv7) devices, address space limits restrict Node.js to ~512MB RAM before kernel OOM occurs. virCA enforces a maximum RSS ceiling of **450MB**, throttling background workers and forcing garbage collection when reached.

### Linux (Tier-2 Platform)
- Standard POSIX DAC (`rwxrwxrwx`) permissions enforced.
- Execution operates strictly as the launching unprivileged user. No `sudo` or setuid privileges are requested or required.
- Filesystem path canonicalization handles symlinks and POSIX forward slashes natively.

### Windows (Tier-2 Platform)
- Filesystem paths canonicalize case-insensitively and handle backward slashes (`\`) and drive letters (`C:\`).
- Command execution uses argument vectors directly; cmd.exe shell string concatenations (`cmd /c`) are prohibited to eliminate command injection.
- Credential storage integrates with local DPAPI or user-restricted protected directory (`%USERPROFILE%\.virca`).

### macOS (Tier-2 Platform)
- Standard POSIX permissions and APFS filesystem behavior respected.
- Gatekeeper and SIP sandboxing constraints documented; credential storage leverages user-restricted configuration store.

### Platform Invariant Rules (Plan 10 Section 33)
- **No Fictitious Guarantees:** virCA must never claim kernel-level isolation or hardware TPM security where the underlying platform does not provide it.
- **Fail-Closed on Unknown Platforms:** If runtime capability detection identifies an unverified OS, operations proceed under the most restrictive baseline assumptions.

---

## 2. Dependency & Supply-Chain Security (Plan 10 Section 32)

virCA adopts an aggressive defense-in-depth posture against software supply-chain compromises.

### Supply-Chain Controls & Requirements
1. **Strict Lockfile Enforcement:** All builds, CI workflows, and local environments must use `package-lock.json` with strict cryptographic subresource integrity hashes (`sha512`). Loose `npm install` without a lockfile is prohibited.
2. **Automated Vulnerability Auditing:** `npm audit` is integrated into pre-commit and CI acceptance gates. Any high or critical vulnerability in production dependencies blocks the release gate.
3. **Zero Unnecessary Dependencies:** virCA rigorously minimizes third-party packages. Core runtime logic (path sanitization, ID generation, error taxonomy, correlation tracking) is implemented using zero-dependency Node.js standard libraries (`node:fs`, `node:path`, `node:crypto`, `node:test`).
4. **Lifecycle Script Review:** When installing new dependencies, lifecycle scripts (`preinstall`, `postinstall`) must be audited for malicious outbound network telemetry or unauthorized filesystem modifications.
5. **Provider SDK Isolation:** External provider client libraries (`@google/genai`, `@anthropic-ai/sdk`, `openai`) are confined exclusively to `packages/providers/*`. They must never be imported into core domain logic, contracts, or security policy engines.

---

## 3. Package API & Architecture Dependency Rules (Plan 10 Sections 6 & 34)

In accordance with Plan 8 Technical Architecture and Plan 10 Section 34, virCA is architected as a **Modular Monolith** with clear dependency boundaries.

### Canonical Package Dependency Graph

```text
                  ┌──────────────────────┐
                  │  packages/contracts  │
                  └──────────▲───────────┘
                             │
                  ┌──────────┴───────────┐
                  │    packages/core     │
                  └──────────▲───────────┘
                             │
                  ┌──────────┴───────────┐
                  │  packages/security   │ ◄── Sole Security Owner
                  └──────────▲───────────┘
         ┌───────────────────┼───────────────────┐
         │                   │                   │
┌────────┴────────┐ ┌────────┴────────┐ ┌────────┴────────┐
│ packages/models │ │ packages/tools  │ │packages/platform│
└────────▲────────┘ └────────▲────────┘ └────────▲────────┘
         │                   │                   │
┌────────┴────────┐          │                   │
│packages/providers│         │                   │
└─────────────────┘          │                   │
         │                   │                   │
         └───────────────────┼───────────────────┘
                             │
                  ┌──────────┴───────────┐
                  │ packages/application │
                  └──────────▲───────────┘
                             │
                  ┌──────────┴───────────┐
                  │       apps/cli       │
                  └──────────────────────┘
```

### Dependency Invariant Rules (Plan 10 Section 34)
1. **Sole Security Ownership:** Central security policies, principal resolution, capability checks, and authorization engines reside **exclusively** in `packages/security/`. Department-specific or competing authorization engines are strictly prohibited.
2. **Provider Neutrality:** `packages/contracts` and `packages/security` must remain 100% provider-neutral. They must never import vendor SDKs.
3. **No Circular Dependencies:** The dependency graph flows strictly unidirectionally downward toward core abstractions. Circular imports across packages trigger immediate build failure.
4. **Decoupled CLI Presentation:** CLI presentation logic and UI formatting (`apps/cli`) cannot be imported into security or execution packages. CLI is an untrusted consumer that must invoke `AuthorizationService`.
5. **Private Implementation Encapsulation:** Packages export public APIs exclusively through root `src/index.ts`. Direct deep imports into private internal modules of another package (e.g. `import from 'packages/security/src/policy/evaluator.js'`) are rejected.
