import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBootstrapPlan,
  checkProcessHealth,
  shouldRestart,
  admitWorker,
  trackWorker,
  validateLifecycleTransition,
  checkGracefulShutdown,
  checkIsolationPermission,
  buildGraph,
  checkToolchainCompatibility,
  resolveDependency,
  verifyLockfile,
  buildArtifactManifest,
  compareReproducibleBuilds,
  buildCacheKey,
  resolveEnvironmentProfile,
  validateConfig,
  normalizePlatformCapabilities,
  validateWorkspacePath,
  runPreflightChecks,
  checkResourceBudget,
  admitTask,
  enqueueTask,
  dequeueTask,
  checkConcurrency,
  applyBackpressure,
  allocateResource,
  cleanupTemp,
  scheduleByPriority,
  cancelTask,
  summarizeTelemetry,
  classifyAndRedactLog,
  evaluateHealth,
  isSystemReady,
  isSystemLive,
  detectAndRecover,
  checkCapacity,
  buildPlatformPackage,
  compareVersions,
  planUpgrade,
  orderMigrationSteps,
  checkRunbook,
  diffEnvironmentParity,
} from '../src/index.js';

describe('@virca/infrastructure-department', () => {
  it('builds bootstrap plan', () => {
    const result = buildBootstrapPlan([{ name: 'app', dependencies: ['db'] }, { name: 'db', dependencies: [] }]);
    assert.deepEqual(result.order, ['db', 'app']);
  });

  it('checks process health', () => {
    const result = checkProcessHealth(1, 100, 200);
    assert.equal(result.healthy, true);
  });

  it('decides restart', () => {
    const health = checkProcessHealth(1, 300, 200);
    assert.equal(shouldRestart(health, 0, 3), true);
  });

  it('admits worker', () => {
    assert.equal(admitWorker({ capacity: 2, running: 1 }), true);
  });

  it('tracks worker', () => {
    const result = trackWorker({ capacity: 2, running: 1 }, 1);
    assert.equal(result.running, 2);
  });

  it('validates lifecycle transition', () => {
    const result = validateLifecycleTransition('running', 'draining');
    assert.equal(result.valid, true);
  });

  it('checks graceful shutdown', () => {
    const result = checkGracefulShutdown(1000, 500);
    assert.equal(result.complete, true);
  });

  it('checks isolation permission', () => {
    assert.equal(checkIsolationPermission({ name: 'sandbox', allowedPermissions: ['read'] }, 'read'), true);
  });

  it('builds graph', () => {
    const result = buildGraph([{ id: 'a', dependencies: ['b'] }, { id: 'b', dependencies: [] }]);
    assert.deepEqual(result.topologicalOrder, ['b', 'a']);
  });

  it('checks toolchain compatibility', () => {
    const result = checkToolchainCompatibility('node', 'v20', 'v20');
    assert.equal(result.compatible, true);
  });

  it('resolves dependency', () => {
    const result = resolveDependency('pkg', '1.0.0', ['1.0.0', '2.0.0']);
    assert.equal(result.resolved, true);
  });

  it('verifies lockfile', () => {
    const result = verifyLockfile([{ name: 'pkg', version: '1.0.0' }], { pkg: '1.0.0' });
    assert.equal(result, true);
  });

  it('builds artifact manifest', () => {
    const result = buildArtifactManifest('app', '1.0.0', ['index.js']);
    assert.ok(result.provenanceHash.length > 0);
  });

  it('compares reproducible builds', () => {
    assert.equal(compareReproducibleBuilds('abc', 'abc'), true);
  });

  it('builds cache key', () => {
    const result = buildCacheKey(['input1', 'input2']);
    assert.ok(result.length > 0);
  });

  it('resolves environment profile', () => {
    const result = resolveEnvironmentProfile({ a: '1' }, { name: 'dev', overrides: { a: '2' } });
    assert.equal(result.a, '2');
  });

  it('validates config', () => {
    const result = validateConfig({ a: 1 }, ['a', 'b']);
    assert.equal(result.valid, false);
  });

  it('normalizes platform capabilities', () => {
    const result = normalizePlatformCapabilities([{ name: 'node', available: true, version: '20' }]);
    assert.equal(result[0]!.available, true);
  });

  it('validates workspace path', () => {
    assert.equal(validateWorkspacePath('src/index.ts'), true);
    assert.equal(validateWorkspacePath('../secret'), false);
  });

  it('runs preflight checks', () => {
    const result = runPreflightChecks([{ name: 'node', passed: true }, { name: 'db', passed: false }]);
    assert.equal(result.passed, false);
  });

  it('checks resource budget', () => {
    const result = checkResourceBudget({ cpu: 4, memory: 8, usedCpu: 2, usedMemory: 4 }, 1, 2);
    assert.equal(result, true);
  });

  it('admits task', () => {
    assert.equal(admitTask({ capacity: 2, queued: 1 }), true);
  });

  it('enqueues task', () => {
    const result = enqueueTask({ capacity: 2, queued: 1 });
    assert.equal(result.queued, 2);
  });

  it('dequeues task', () => {
    const result = dequeueTask({ capacity: 2, queued: 2 });
    assert.equal(result.queued, 1);
  });

  it('checks concurrency', () => {
    assert.equal(checkConcurrency({ max: 4, current: 2 }), true);
  });

  it('applies backpressure', () => {
    const result = applyBackpressure({ max: 4, current: 3 }, 5);
    assert.equal(result.admitted, 1);
  });

  it('allocates resource', () => {
    const ledger = { allocations: [], totalMemory: 0, totalDisk: 0, totalTemp: 0 };
    const result = allocateResource(ledger, 'm1', 100, 'memory');
    assert.equal(result.totalMemory, 100);
  });

  it('cleans up temp', () => {
    const ledger = { allocations: [{ id: 't1', size: 50, type: 'temp' as const }], totalMemory: 0, totalDisk: 0, totalTemp: 50 };
    const result = cleanupTemp(ledger);
    assert.equal(result.totalTemp, 0);
  });

  it('schedules by priority', () => {
    const tasks = [
      { id: 't1', priority: 1, cancelled: false },
      { id: 't2', priority: 5, cancelled: false },
    ];
    const result = scheduleByPriority(tasks);
    assert.equal(result[0]!.id, 't2');
  });

  it('cancels task', () => {
    const tasks = [{ id: 't1', priority: 1, cancelled: false }];
    const result = cancelTask(tasks, 't1');
    assert.equal(result[0]!.cancelled, true);
  });

  it('summarizes telemetry', () => {
    const result = summarizeTelemetry({ name: 'latency', values: [10, 20, 30] });
    assert.equal(result.count, 3);
  });

  it('classifies and redacts log', () => {
    const result = classifyAndRedactLog('error password=secret', ['password=secret']);
    assert.equal(result.redacted, true);
  });

  it('evaluates health', () => {
    const result = evaluateHealth([{ name: 'api', healthy: true, ready: true, live: true }]);
    assert.equal(isSystemReady(result), true);
  });

  it('checks system live', () => {
    const result = evaluateHealth([{ name: 'api', healthy: true, ready: true, live: true }]);
    assert.equal(isSystemLive(result), true);
  });

  it('detects and recovers', () => {
    const result = detectAndRecover('fault', () => true, () => true);
    assert.equal(result.recovered, true);
  });

  it('checks capacity', () => {
    const result = checkCapacity('cpu', 80, 100, 0.9);
    assert.equal(result.withinThreshold, true);
  });

  it('builds platform package', () => {
    const result = buildPlatformPackage('app', '1.0.0', ['index.js']);
    assert.ok(result.manifestHash.length > 0);
  });

  it('compares versions', () => {
    assert.equal(compareVersions('1.0.0', '2.0.0'), -1);
  });

  it('plans upgrade', () => {
    const result = planUpgrade('1.0.0', '2.0.0', ['1.0.0', '1.5.0', '2.0.0']);
    assert.equal(result.valid, true);
  });

  it('orders migration steps', () => {
    const result = orderMigrationSteps([{ id: 'm2', order: 2, rollbackSnapshot: 's2' }, { id: 'm1', order: 1, rollbackSnapshot: 's1' }]);
    assert.equal(result[0]!.id, 'm1');
  });

  it('checks runbook', () => {
    const result = checkRunbook([{ step: 'step1', completed: true }]);
    assert.equal(result.allComplete, true);
  });

  it('diffs environment parity', () => {
    const result = diffEnvironmentParity({ a: '1' }, { a: '2' });
    assert.equal(result.ready, false);
  });
});
