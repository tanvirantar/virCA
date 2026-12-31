import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachRpcPermissionBridge, type RpcPermissionRequest } from '../src/rpc-permissions.js';

describe('RPC permission bridge', () => {
  it('emits requests and resolves explicit allow/deny responses', () => {
    const notifiers: Array<((request: RpcPermissionRequest) => void) | null> = [];
    const resolved: Array<{ id: string; answer: 'allow' | 'deny' }> = [];
    const events: Array<Record<string, unknown>> = [];
    const core = {
      setPermissionNotifier(value: ((request: RpcPermissionRequest) => void) | null) { notifiers.push(value); },
      resolvePendingPermission(id: string, answer: 'allow' | 'deny') { resolved.push({ id, answer }); return true; },
    };
    const receive = attachRpcPermissionBridge(core, (event) => events.push(event));
    const request: RpcPermissionRequest = { id: 'perm-1', tool: 'run_command', path: 'package.json', command: 'npm test', reason: 'approval required', createdAt: 1 };

    const notifier = notifiers.at(-1);
    assert.ok(notifier);
    notifier(request);
    assert.deepEqual(events, [{ type: 'permission_request', ...request }]);
    assert.equal(receive({ type: 'permission_response', id: 'perm-1', answer: 'allow' }), true);
    assert.deepEqual(resolved, [{ id: 'perm-1', answer: 'allow' }]);
  });

  it('preserves optional path and command fields when Core omits them', () => {
    const notifiers: Array<((request: RpcPermissionRequest) => void) | null> = [];
    const events: Array<Record<string, unknown>> = [];
    const core = {
      setPermissionNotifier(value: ((request: RpcPermissionRequest) => void) | null) { notifiers.push(value); },
      resolvePendingPermission() { return false; },
    };
    attachRpcPermissionBridge(core, (event) => events.push(event));

    const notifier = notifiers.at(-1);
    assert.ok(notifier);
    notifier({ id: 'perm-optional', tool: 'read', reason: 'approval required', createdAt: 2 });
    assert.deepEqual(JSON.parse(JSON.stringify(events[0])), {
      type: 'permission_request',
      id: 'perm-optional',
      tool: 'read',
      reason: 'approval required',
      createdAt: 2,
    });
  });

  it('rejects malformed, unsupported, and unrelated messages', () => {
    const resolved: Array<{ id: string; answer: 'allow' | 'deny' }> = [];
    const core = {
      setPermissionNotifier() {},
      resolvePendingPermission(id: string, answer: 'allow' | 'deny') { resolved.push({ id, answer }); return true; },
    };
    const receive = attachRpcPermissionBridge(core, () => undefined);

    assert.equal(receive(null), false);
    assert.equal(receive({ type: 'prompt', id: 'perm-2', answer: 'allow' }), false);
    assert.equal(receive({ type: 'permission_response', id: 'perm-2', answer: 'always' }), false);
    assert.equal(receive({ type: 'permission_response', id: 2, answer: 'allow' }), false);
    assert.deepEqual(resolved, []);
  });
});
