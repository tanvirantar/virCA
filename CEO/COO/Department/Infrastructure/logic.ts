export interface RuntimeService {
  readonly name: string;
  readonly dependencies: string[];
}

export interface BootstrapPlan {
  readonly order: string[];
  readonly valid: boolean;
}

export function buildBootstrapPlan(services: readonly RuntimeService[]): BootstrapPlan {
  const byName = new Map(services.map((s) => [s.name, s]));
  const visited = new Set<string>();
  const temp = new Set<string>();
  const order: string[] = [];
  let valid = true;
  function visit(name: string): void {
    if (visited.has(name)) return;
    if (temp.has(name)) { valid = false; return; }
    temp.add(name);
    const svc = byName.get(name);
    if (svc) for (const dep of svc.dependencies) visit(dep);
    temp.delete(name);
    visited.add(name);
    order.push(name);
  }
  for (const s of services) visit(s.name);
  return { order, valid };
}

export interface ProcessHealth {
  readonly pid: number;
  readonly heartbeatAgeMs: number;
  readonly healthy: boolean;
}

export function checkProcessHealth(pid: number, heartbeatAgeMs: number, thresholdMs: number): ProcessHealth {
  return { pid, heartbeatAgeMs, healthy: heartbeatAgeMs <= thresholdMs };
}

export function shouldRestart(health: ProcessHealth, restartCount: number, maxRestarts: number): boolean {
  return !health.healthy && restartCount < maxRestarts;
}

export interface WorkerHost {
  readonly capacity: number;
  readonly running: number;
}

export function admitWorker(host: WorkerHost): boolean {
  return host.running < host.capacity;
}

export function trackWorker(host: WorkerHost, delta: number): WorkerHost {
  return { capacity: host.capacity, running: Math.max(0, host.running + delta) };
}

export type LifecycleState = 'starting' | 'running' | 'draining' | 'stopped';

export interface LifecycleTransition {
  readonly from: LifecycleState;
  readonly to: LifecycleState;
  readonly valid: boolean;
}

export function validateLifecycleTransition(from: LifecycleState, to: LifecycleState): LifecycleTransition {
  const allowed: Record<LifecycleState, LifecycleState[]> = {
    starting: ['running', 'stopped'],
    running: ['draining', 'stopped'],
    draining: ['stopped'],
    stopped: [],
  };
  return { from, to, valid: allowed[from].includes(to) };
}

export interface GracefulShutdown {
  readonly budgetMs: number;
  readonly elapsedMs: number;
  readonly complete: boolean;
}

export function checkGracefulShutdown(budgetMs: number, elapsedMs: number): GracefulShutdown {
  return { budgetMs, elapsedMs, complete: elapsedMs <= budgetMs };
}

export interface IsolationBoundary {
  readonly name: string;
  readonly allowedPermissions: string[];
}

export function checkIsolationPermission(boundary: IsolationBoundary, permission: string): boolean {
  return boundary.allowedPermissions.includes(permission) || boundary.allowedPermissions.includes('*');
}

// Unit 02: Build, Toolchain & Artifact Engineering

export interface BuildNode {
  readonly id: string;
  readonly dependencies: string[];
}

export interface BuildGraph {
  readonly nodes: BuildNode[];
  readonly topologicalOrder: string[];
  readonly hasCycle: boolean;
}

export function buildGraph(nodes: readonly BuildNode[]): BuildGraph {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  const temp = new Set<string>();
  const order: string[] = [];
  let hasCycle = false;
  function visit(id: string): void {
    if (visited.has(id)) return;
    if (temp.has(id)) { hasCycle = true; return; }
    temp.add(id);
    const node = byId.get(id);
    if (node) for (const dep of node.dependencies) visit(dep);
    temp.delete(id);
    visited.add(id);
    order.push(id);
  }
  for (const n of nodes) visit(n.id);
  return { nodes: [...nodes], topologicalOrder: hasCycle ? [] : order, hasCycle };
}

export interface ToolchainCompatibility {
  readonly tool: string;
  readonly required: string;
  readonly actual: string;
  readonly compatible: boolean;
}

export function checkToolchainCompatibility(tool: string, required: string, actual: string): ToolchainCompatibility {
  return { tool, required, actual, compatible: required === actual };
}

export interface DependencyResolution {
  readonly name: string;
  readonly version: string;
  readonly resolved: boolean;
}

export function resolveDependency(name: string, version: string, available: readonly string[]): DependencyResolution {
  return { name, version, resolved: available.includes(version) };
}

export function verifyLockfile(entries: readonly { readonly name: string; readonly version: string }[], lockfile: Record<string, string>): boolean {
  return entries.every((e) => lockfile[e.name] === e.version);
}

export interface ArtifactManifest {
  readonly name: string;
  readonly version: string;
  readonly files: string[];
  readonly provenanceHash: string;
}

export function buildArtifactManifest(name: string, version: string, files: readonly string[]): ArtifactManifest {
  let hash = 0;
  for (const f of files) for (let i = 0; i < f.length; i += 1) hash = (hash * 31 + f.charCodeAt(i)) >>> 0;
  return { name, version, files: [...files], provenanceHash: hash.toString(16) };
}

export interface ReproducibleBuild {
  readonly buildId: string;
  readonly hash: string;
  readonly cacheKey: string;
  readonly reproducible: boolean;
}

export function compareReproducibleBuilds(a: string, b: string): boolean {
  return a === b;
}

export function buildCacheKey(inputs: readonly string[]): string {
  let hash = 0;
  for (const input of inputs) for (let i = 0; i < input.length; i += 1) hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  return hash.toString(16);
}

// Unit 03: Environment, Configuration & Bootstrap

export interface EnvironmentProfile {
  readonly name: string;
  readonly overrides: Record<string, string>;
}

export function resolveEnvironmentProfile(base: Record<string, string>, profile: EnvironmentProfile): Record<string, string> {
  return { ...base, ...profile.overrides };
}

export interface ConfigValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function validateConfig(config: Record<string, unknown>, required: readonly string[]): ConfigValidationResult {
  const errors: string[] = [];
  for (const key of required) {
    if (!(key in config)) errors.push(`missing: ${key}`);
  }
  return { valid: errors.length === 0, errors };
}

export interface PlatformCapability {
  readonly name: string;
  readonly available: boolean;
  readonly version?: string;
}

export function normalizePlatformCapabilities(capabilities: readonly { readonly name: string; readonly available: boolean; readonly version?: string }[]): PlatformCapability[] {
  return capabilities.map((c) => c.version !== undefined ? { name: c.name, available: c.available, version: c.version } : { name: c.name, available: c.available });
}

export function validateWorkspacePath(path: string): boolean {
  if (path.includes('..')) return false;
  if (path.startsWith('/')) return false;
  if (path.includes('\\')) return false;
  return true;
}

export interface PreflightCheck {
  readonly checks: { readonly name: string; readonly passed: boolean }[];
  readonly passed: boolean;
  readonly recoveryPlan: string[];
}

export function runPreflightChecks(checks: readonly { readonly name: string; readonly passed: boolean }[]): PreflightCheck {
  const failed = checks.filter((c) => !c.passed).map((c) => c.name);
  const recoveryPlan = failed.map((f) => `fix ${f}`);
  return { checks: checks.map((c) => ({ ...c })), passed: failed.length === 0, recoveryPlan };
}

// Unit 04: Resource Management & Scheduling

export interface ResourceBudget {
  readonly cpu: number;
  readonly memory: number;
  readonly usedCpu: number;
  readonly usedMemory: number;
}

export function checkResourceBudget(budget: ResourceBudget, requestCpu: number, requestMemory: number): boolean {
  return budget.usedCpu + requestCpu <= budget.cpu && budget.usedMemory + requestMemory <= budget.memory;
}

export interface TaskQueue {
  readonly capacity: number;
  readonly queued: number;
}

export function admitTask(queue: TaskQueue): boolean {
  return queue.queued < queue.capacity;
}

export function enqueueTask(queue: TaskQueue): TaskQueue {
  return { capacity: queue.capacity, queued: queue.queued + 1 };
}

export function dequeueTask(queue: TaskQueue): TaskQueue {
  return { capacity: queue.capacity, queued: Math.max(0, queue.queued - 1) };
}

export interface ConcurrencyLimit {
  readonly max: number;
  readonly current: number;
}

export function checkConcurrency(limit: ConcurrencyLimit): boolean {
  return limit.current < limit.max;
}

export function applyBackpressure(limit: ConcurrencyLimit, incoming: number): { admitted: number; rejected: number } {
  const available = Math.max(0, limit.max - limit.current);
  const admitted = Math.min(incoming, available);
  return { admitted, rejected: incoming - admitted };
}

export interface AllocationLedger {
  readonly allocations: { readonly id: string; readonly size: number; readonly type: 'memory' | 'disk' | 'temp' }[];
  readonly totalMemory: number;
  readonly totalDisk: number;
  readonly totalTemp: number;
}

export function allocateResource(ledger: AllocationLedger, id: string, size: number, type: AllocationLedger['allocations'][number]['type']): AllocationLedger {
  const allocations = [...ledger.allocations, { id, size, type }];
  let totalMemory = ledger.totalMemory;
  let totalDisk = ledger.totalDisk;
  let totalTemp = ledger.totalTemp;
  if (type === 'memory') totalMemory += size;
  if (type === 'disk') totalDisk += size;
  if (type === 'temp') totalTemp += size;
  return { allocations, totalMemory, totalDisk, totalTemp };
}

export function cleanupTemp(ledger: AllocationLedger): AllocationLedger {
  const allocations = ledger.allocations.filter((a) => a.type !== 'temp');
  return { ...ledger, allocations, totalTemp: 0 };
}

export interface ScheduledTask {
  readonly id: string;
  readonly priority: number;
  readonly cancelled: boolean;
}

export function scheduleByPriority(tasks: readonly ScheduledTask[]): ScheduledTask[] {
  return [...tasks].filter((t) => !t.cancelled).sort((a, b) => b.priority - a.priority);
}

export function cancelTask(tasks: readonly ScheduledTask[], id: string): ScheduledTask[] {
  return tasks.map((t) => (t.id === id ? { ...t, cancelled: true } : t));
}

// Unit 05: Observability, Reliability & Recovery

export interface TelemetryMetric {
  readonly name: string;
  readonly values: number[];
}

export interface TelemetrySummary {
  readonly name: string;
  readonly count: number;
  readonly min: number;
  readonly max: number;
  readonly avg: number;
  readonly p95: number;
}

export function summarizeTelemetry(metric: TelemetryMetric): TelemetrySummary {
  const sorted = [...metric.values].sort((a, b) => a - b);
  const count = sorted.length;
  const min = count > 0 ? sorted[0]! : 0;
  const max = count > 0 ? sorted[count - 1]! : 0;
  const avg = count > 0 ? sorted.reduce((s, v) => s + v, 0) / count : 0;
  const p95Index = count > 0 ? Math.ceil(count * 0.95) - 1 : 0;
  const p95 = count > 0 ? sorted[Math.min(p95Index, count - 1)]! : 0;
  return { name: metric.name, count, min, max, avg, p95 };
}

export interface LogEvent {
  readonly level: 'debug' | 'info' | 'warn' | 'error';
  readonly message: string;
  readonly redacted: boolean;
}

export function classifyAndRedactLog(message: string, sensitivePatterns: readonly string[]): LogEvent {
  let redacted = false;
  let result = message;
  for (const pattern of sensitivePatterns) {
    if (result.includes(pattern)) {
      result = result.replace(new RegExp(pattern, 'g'), '***');
      redacted = true;
    }
  }
  const level: LogEvent['level'] = /error|fail/i.test(result) ? 'error' : /warn/i.test(result) ? 'warn' : 'info';
  return { level, message: result, redacted };
}

export interface HealthStatus {
  readonly component: string;
  readonly healthy: boolean;
  readonly ready: boolean;
  readonly live: boolean;
}

export function evaluateHealth(components: readonly { readonly name: string; readonly healthy: boolean; readonly ready: boolean; readonly live: boolean }[]): HealthStatus[] {
  return components.map((c) => ({ component: c.name, healthy: c.healthy, ready: c.ready, live: c.live }));
}

export function isSystemReady(statuses: readonly HealthStatus[]): boolean {
  return statuses.every((s) => s.ready);
}

export function isSystemLive(statuses: readonly HealthStatus[]): boolean {
  return statuses.every((s) => s.live);
}

export interface FaultRecovery {
  readonly fault: string;
  readonly detected: boolean;
  readonly recoveryAction: string;
  readonly recovered: boolean;
}

export function detectAndRecover(fault: string, detector: (f: string) => boolean, recover: (f: string) => boolean): FaultRecovery {
  const detected = detector(fault);
  const recoveryAction = detected ? `recover ${fault}` : 'none';
  const recovered = detected ? recover(fault) : true;
  return { fault, detected, recoveryAction, recovered };
}

export interface CapacityCheck {
  readonly resource: string;
  readonly used: number;
  readonly capacity: number;
  readonly saturated: boolean;
  readonly withinThreshold: boolean;
}

export function checkCapacity(resource: string, used: number, capacity: number, threshold: number): CapacityCheck {
  const saturated = used >= capacity;
  const withinThreshold = capacity > 0 ? used / capacity <= threshold : true;
  return { resource, used, capacity, saturated, withinThreshold };
}

// Unit 06: Deployment, Upgrade & Operations

export interface PlatformPackage {
  readonly name: string;
  readonly version: string;
  readonly files: string[];
  readonly manifestHash: string;
}

export function buildPlatformPackage(name: string, version: string, files: readonly string[]): PlatformPackage {
  let hash = 0;
  for (const f of files) for (let i = 0; i < f.length; i += 1) hash = (hash * 31 + f.charCodeAt(i)) >>> 0;
  return { name, version, files: [...files], manifestHash: hash.toString(16) };
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

export interface UpgradePlan {
  readonly from: string;
  readonly to: string;
  readonly steps: string[];
  readonly valid: boolean;
}

export function planUpgrade(from: string, to: string, availableVersions: readonly string[]): UpgradePlan {
  const fromIdx = availableVersions.indexOf(from);
  const toIdx = availableVersions.indexOf(to);
  const valid = fromIdx !== -1 && toIdx !== -1 && toIdx > fromIdx;
  const steps = valid ? availableVersions.slice(fromIdx + 1, toIdx + 1) : [];
  return { from, to, steps, valid };
}

export interface MigrationStep {
  readonly id: string;
  readonly order: number;
  readonly rollbackSnapshot: string;
}

export function orderMigrationSteps(steps: readonly MigrationStep[]): MigrationStep[] {
  return [...steps].sort((a, b) => a.order - b.order);
}

export interface RunbookChecklist {
  readonly steps: { readonly step: string; readonly completed: boolean }[];
  readonly allComplete: boolean;
}

export function checkRunbook(steps: readonly { readonly step: string; readonly completed: boolean }[]): RunbookChecklist {
  return { steps: steps.map((s) => ({ ...s })), allComplete: steps.every((s) => s.completed) };
}

export interface EnvironmentParity {
  readonly differences: string[];
  readonly ready: boolean;
}

export function diffEnvironmentParity(source: Record<string, string>, target: Record<string, string>): EnvironmentParity {
  const differences: string[] = [];
  const keys = new Set([...Object.keys(source), ...Object.keys(target)]);
  for (const key of keys) {
    if (source[key] !== target[key]) differences.push(key);
  }
  return { differences, ready: differences.length === 0 };
}
