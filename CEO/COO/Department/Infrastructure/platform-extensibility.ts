// Platform and Extensibility Architecture (Plan 5.23)

// 1. Platform matrix
export interface PlatformDescriptor {
  readonly os: string;
  readonly arch: string;
  readonly runtime: string;
  readonly terminal: string;
}

export type SupportLevel = 'supported' | 'best-effort' | 'unsupported';

export const PLATFORM_MATRIX: readonly { platform: PlatformDescriptor; level: SupportLevel }[] = [
  { platform: { os: 'linux', arch: 'x64', runtime: 'node', terminal: 'bash' }, level: 'supported' },
  { platform: { os: 'linux', arch: 'arm64', runtime: 'node', terminal: 'bash' }, level: 'supported' },
  { platform: { os: 'android', arch: 'arm64', runtime: 'termux', terminal: 'termux' }, level: 'best-effort' },
  { platform: { os: 'darwin', arch: 'arm64', runtime: 'node', terminal: 'zsh' }, level: 'supported' },
  { platform: { os: 'win32', arch: 'x64', runtime: 'node', terminal: 'powershell' }, level: 'best-effort' },
];

export function lookupSupport(desc: PlatformDescriptor): SupportLevel {
  const found = PLATFORM_MATRIX.find(
    (e) =>
      e.platform.os === desc.os &&
      e.platform.arch === desc.arch &&
      e.platform.runtime === desc.runtime &&
      e.platform.terminal === desc.terminal,
  );
  return found ? found.level : 'unsupported';
}

export function validatePlatform(desc: PlatformDescriptor): boolean {
  return typeof desc.os === 'string' && desc.os.length > 0 && typeof desc.arch === 'string' && desc.arch.length > 0;
}

// 2. Portability layers
export interface CapabilityDetection {
  readonly capability: string;
  readonly available: boolean;
  readonly fallback?: string;
}

export function selectPortabilityAdapter(capabilities: readonly CapabilityDetection[], required: string): { available: boolean; fallback?: string } {
  const found = capabilities.find((c) => c.capability === required);
  if (!found || !found.available) {
    if (found?.fallback !== undefined) return { available: false, fallback: found.fallback };
    return { available: false };
  }
  return { available: true };
}

export function reportUnsupported(capability: string, fallback?: string): string {
  return fallback ? `${capability} unsupported; fallback ${fallback}` : `${capability} unsupported`;
}

// 3. Capability registry
export interface CapabilityEntry {
  readonly name: string;
  readonly provider: string;
  readonly constraints: readonly string[];
}

export class CapabilityRegistry {
  private readonly entries = new Map<string, CapabilityEntry>();
  register(entry: CapabilityEntry): void {
    this.entries.set(entry.name, entry);
  }
  query(name: string): CapabilityEntry | undefined {
    return this.entries.get(name);
  }
  has(name: string): boolean {
    return this.entries.has(name);
  }
  checkRequired(required: readonly string[]): { ok: boolean; missing: string[] } {
    const missing = required.filter((r) => !this.entries.has(r));
    return { ok: missing.length === 0, missing };
  }
}

// 4. Plugin/extension boundary
export interface PluginManifest {
  readonly id: string;
  readonly version: string;
  readonly permissions: readonly string[];
  readonly entry: string;
  readonly capabilities: readonly string[];
}

export function validatePluginManifest(manifest: PluginManifest, declaredCapabilities: readonly string[]): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!manifest.id || manifest.id.trim() === '') errors.push('missing id');
  if (!manifest.version) errors.push('missing version');
  if (!manifest.entry) errors.push('missing entry');
  for (const cap of manifest.capabilities) {
    if (!declaredCapabilities.includes(cap)) errors.push(`undeclared capability ${cap}`);
  }
  return { valid: errors.length === 0, errors };
}

export function checkPluginPermissionScope(requested: readonly string[], granted: readonly string[]): boolean {
  return requested.every((r) => granted.includes(r));
}

// 5. Install/update/uninstall
export interface InstallPlan {
  readonly version: string;
  readonly layout: readonly string[];
  readonly dataDir: string;
}

export function buildInstallPlan(version: string, layout: readonly string[], dataDir: string): InstallPlan {
  return { version, layout, dataDir };
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

export function isCompatible(current: string, target: string): boolean {
  const c = current.split('.')[0];
  const t = target.split('.')[0];
  return c === t;
}

export interface UpdateCheck {
  readonly available: boolean;
  readonly latest: string;
  readonly current: string;
}

export function checkUpdate(current: string, latest: string): UpdateCheck {
  return { available: compareSemver(latest, current) > 0, latest, current };
}

export function selectPinnedVersion(available: readonly string[], pinned: string): string | null {
  if (available.includes(pinned)) return pinned;
  return null;
}

export function rollbackVersion(history: readonly string[], current: string): string | null {
  const idx = history.indexOf(current);
  if (idx > 0) return history[idx - 1]!;
  return null;
}

export interface UninstallPlan {
  readonly removeBinaries: boolean;
  readonly keepUserData: boolean;
  readonly cleanupPaths: readonly string[];
}

export function buildUninstallPlan(keepUserData: boolean, cleanupPaths: readonly string[]): UninstallPlan {
  return { removeBinaries: true, keepUserData, cleanupPaths };
}

// 6. Dependency strategy
export interface DependencyPolicy {
  readonly allowedRuntimes: readonly string[];
  readonly allowNative: boolean;
  readonly allowHeavy: boolean;
}

export function checkDependencyPolicy(dep: { name: string; native: boolean; heavy: boolean; runtime: string }, policy: DependencyPolicy): boolean {
  if (!policy.allowedRuntimes.includes(dep.runtime)) return false;
  if (dep.native && !policy.allowNative) return false;
  if (dep.heavy && !policy.allowHeavy) return false;
  return true;
}

// 7. CI compatibility
export interface CITarget {
  readonly os: string;
  readonly arch: string;
}

export function checkCIMatrix(targets: readonly CITarget[], supported: readonly { os: string; arch: string }[]): { ok: boolean; unsupported: CITarget[] } {
  const unsupported = targets.filter((t) => !supported.some((s) => s.os === t.os && s.arch === t.arch));
  return { ok: unsupported.length === 0, unsupported };
}
