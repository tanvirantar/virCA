import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  lookupSupport,
  validatePlatform,
  selectPortabilityAdapter,
  CapabilityRegistry,
  validatePluginManifest,
  checkPluginPermissionScope,
  buildInstallPlan,
  compareSemver,
  isCompatible,
  checkUpdate,
  selectPinnedVersion,
  rollbackVersion,
  buildUninstallPlan,
  checkDependencyPolicy,
  checkCIMatrix,
} from '../src/index.js';

describe('platform extensibility', () => {
  it('looks up support', () => {
    assert.equal(lookupSupport({ os: 'linux', arch: 'x64', runtime: 'node', terminal: 'bash' }), 'supported');
    assert.equal(lookupSupport({ os: 'foo', arch: 'x64', runtime: 'node', terminal: 'bash' }), 'unsupported');
    assert.equal(validatePlatform({ os: 'linux', arch: 'x64', runtime: 'node', terminal: 'bash' }), true);
  });

  it('portability adapter', () => {
    const res = selectPortabilityAdapter([{ capability: 'fs', available: false, fallback: 'mem' }], 'fs');
    assert.equal(res.available, false);
    assert.equal(res.fallback, 'mem');
  });

  it('capability registry', () => {
    const reg = new CapabilityRegistry();
    reg.register({ name: 'cap', provider: 'p', constraints: [] });
    assert.equal(reg.has('cap'), true);
    assert.deepEqual(reg.checkRequired(['cap', 'missing']).missing, ['missing']);
  });

  it('plugin manifest', () => {
    const m = { id: 'p', version: '1.0.0', permissions: ['read'], entry: 'index.js', capabilities: ['cap'] };
    assert.equal(validatePluginManifest(m, ['cap']).valid, true);
    assert.equal(checkPluginPermissionScope(['read'], ['read', 'write']), true);
  });

  it('install update uninstall', () => {
    const plan = buildInstallPlan('1.0.0', ['bin'], '/data');
    assert.equal(plan.version, '1.0.0');
    assert.equal(compareSemver('1.2.0', '1.1.0'), 1);
    assert.equal(isCompatible('1.2.0', '1.9.0'), true);
    const upd = checkUpdate('1.0.0', '1.1.0');
    assert.equal(upd.available, true);
    assert.equal(selectPinnedVersion(['1.0.0', '1.1.0'], '1.0.0'), '1.0.0');
    assert.equal(rollbackVersion(['1.0.0', '1.1.0'], '1.1.0'), '1.0.0');
    const un = buildUninstallPlan(true, ['/tmp']);
    assert.equal(un.keepUserData, true);
  });

  it('dependency policy', () => {
    assert.equal(checkDependencyPolicy({ name: 'dep', native: false, heavy: false, runtime: 'node' }, { allowedRuntimes: ['node'], allowNative: false, allowHeavy: false }), true);
  });

  it('ci matrix', () => {
    const res = checkCIMatrix([{ os: 'linux', arch: 'x64' }], [{ os: 'linux', arch: 'x64' }]);
    assert.equal(res.ok, true);
  });
});
