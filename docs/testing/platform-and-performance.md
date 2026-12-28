# virCA — Platform Compatibility & Performance Testing (Plan 11)

- **Plan 11 Sections:** 24 (Performance & Resource Testing), 25 (Platform Compatibility Testing)
- **Status:** Approved Planning Baseline
- **Governing Source:** `VirCA — Plan 11_ Testing, Verification & Acceptance Planning.md`

---

## 1. Platform Compatibility Testing (Plan 11 Section 25)

virCA is designed from the ground up for developer autonomy on edge hardware. Its primary production environment is Android Termux, with progressive expansion to desktop and server environments.

### 1.1 Platform Support Matrix (§25.1)

| Platform | Architecture | Tier | Verification Priority & Status |
| :--- | :--- | :--- | :--- |
| **Android Termux** | `aarch64` (ARM64) | **Tier 1** | Primary target; full automated local test verification |
| **Android Termux** | `armv7l` (32-bit ARM) | **Tier 1** | Fully supported; subject to 450MB memory ceiling |
| **Linux** | `x86_64` (x64) | **Tier 2** | Secondary target; verified via standard CI |
| **Linux** | `aarch64` (ARM64) | **Tier 2** | Secondary target; verified via CI / local build |
| **macOS** | `arm64` (Apple Silicon) | **Tier 3** | Future target; cross-platform compatibility roadmap |
| **macOS** | `x86_64` (Intel) | **Tier 3** | Future target |
| **Windows** | `x86_64` (WSL / Native) | **Tier 3** | Future target |

### 1.2 Platform-Specific Verification Concerns (§25.2)
Tests validate low-level environment characteristics:
- **Node.js Compatibility:** Verification on Node.js 22.0.0+ across all supported CPU architectures.
- **Path Semantics:** Path resolution, case sensitivity, and POSIX slash handling across environments.
- **Process Spawning:** Signal trapping (`SIGINT`, `SIGTERM`), standard stream plumbing, and exit code propagation.
- **Filesystem Permissions & DAC:** Enforcing private app directory storage (`$HOME/.virca/`, mode `0600`/`0700`) and explicitly rejecting FAT32/sdcardfs shared storage (`/sdcard`).
- **Native Addon Independence:** Zero dependency on compiled C++ native addons (`node-gyp`), ensuring seamless installation on Termux without complex toolchains.

### 1.3 Empirical Evidence Standard (§25.3)
A platform cannot be declared "supported" merely because TypeScript compiles without syntax errors. Support claims require documented test suite execution evidence on real or simulated instances of that target platform.

---

## 2. Performance & Resource Testing (Plan 11 Section 24)

### 2.1 Performance Metrics (§24.1)
Where relevant, performance verification measures:
1. **Startup Latency:** CLI boot and configuration load time (must complete in `< 500ms` on ARM64).
2. **Request Processing Throughput:** Intake, validation, and task assignment rates.
3. **Identifier Generation Latency:** Generating 10,000 canonical branded IDs in `< 50ms`.
4. **Secret Scrubbing Overhead:** Sanitizing a 100KB log buffer in `< 10ms`.
5. **Audit Chaining Throughput:** Chaining 1,000 SHA-256 audit records in `< 100ms`.
6. **Persistence & Migration Latency:** Checkpoint persistence and journal write speeds.
7. **Resource Cleanup & GC:** Assuring process memory returns to idle baseline without leaks or dangling handles.

### 2.2 Baselines & Latency Decoupling (§24.2)
- Performance thresholds must be based on empirical measurements of target hardware and actual workloads.
- Universal performance guarantees must not be invented prior to measurement.
- Tests and telemetry must strictly decouple internal application overhead from external third-party provider network latency.

### 2.3 Resource-Constrained Mobile Platforms (§24.3)
Android Termux (especially 32-bit ARMv7) operates under tight kernel and memory ceilings:
- **Max Heap Allocation:** Process memory ceiling capped at `< 450MB` RSS.
- **Memory Watchdog:** High-memory warning triggered at 350MB to invoke proactive cache eviction and queue throttling.
- **Process & Storage Constraints:** Controlled child process counts and conservative storage buffer limits.
