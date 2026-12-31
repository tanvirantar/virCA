import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import {
  DEFAULT_CONFIG,
  loadConfig,
  describeConfig,
  type AppConfig,
} from '../src/index.js';

describe('@virca/config - Configuration', () => {
  it('defaults are valid', () => {
    const cfg = loadConfig();
    assert.equal(cfg.profile, 'development');
    assert.equal(cfg.persistence.driver, 'memory');
    assert.equal(cfg.logging.level, 'info');
    assert.equal(cfg.limits.maxTaskConcurrency, 1);
    assert.equal(cfg.limits.maxQueueDepth, 100);
    assert.equal(cfg.limits.defaultTimeoutMs, 60000);
    assert.equal(cfg.agent.maxToolCalls, 40);
    assert.equal(cfg.agent.contextBudgetTokens, 8000);
    assert.equal(cfg.agent.contextKeepLast, 10);
    assert.equal(cfg.providers.defaultProviderId, undefined);
    assert.deepEqual(cfg.org.enabledDepartments, []);
  });

  it('returned config is frozen', () => {
    const cfg = loadConfig();
    assert.equal(Object.isFrozen(cfg), true);
    assert.equal(Object.isFrozen(cfg.persistence), true);
    assert.equal(Object.isFrozen(cfg.limits), true);
    assert.equal(Object.isFrozen(cfg.org.enabledDepartments), true);
  });

  it('DEFAULT_CONFIG equals loaded defaults', () => {
    const cfg = loadConfig();
    assert.deepEqual(cfg, DEFAULT_CONFIG);
  });

  it('file beats default', () => {
    const cfg = loadConfig({ file: { profile: 'production' } });
    assert.equal(cfg.profile, 'production');
  });

  it('env beats file', () => {
    const cfg = loadConfig({
      file: { profile: 'test' },
      env: { VIRCA_PROFILE: 'production' },
    });
    assert.equal(cfg.profile, 'production');
  });

  it('override beats env', () => {
    const cfg = loadConfig({
      env: { VIRCA_PROFILE: 'test' },
      overrides: { profile: 'production' },
    });
    assert.equal(cfg.profile, 'production');
  });

  it('env string parsing for numbers', () => {
    const cfg = loadConfig({
      env: { VIRCA_MAX_TASK_CONCURRENCY: '5', VIRCA_DEFAULT_TIMEOUT_MS: '120000' },
    });
    assert.equal(cfg.limits.maxTaskConcurrency, 5);
    assert.equal(cfg.limits.defaultTimeoutMs, 120000);
  });

  it('precedence order proven for persistence dir', () => {
    const cfg = loadConfig({
      file: { persistence: { driver: 'file', dir: '/file' } },
      env: { VIRCA_PERSISTENCE_DIR: '/env' },
      overrides: { persistence: { driver: 'memory', dir: '/override' } },
    });
    assert.equal(cfg.persistence.driver, 'memory');
    assert.equal(cfg.persistence.dir, '/override');
  });

  function expectValidationError(fn: () => void, expectedSubstring?: string): void {
    assert.throws(() => fn(), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal(err.category, 'validation');
      if (expectedSubstring) {
        assert(
          err.message.includes(expectedSubstring),
          `expected "${err.message}" to include "${expectedSubstring}"`,
        );
      }
      return true;
    });
  }

  it('allows zero tool-call limit as explicit unlimited mode', () => {
    const cfg = loadConfig({ file: { agent: { maxToolCalls: 0 } } });
    assert.equal(cfg.agent.maxToolCalls, 0);
  });

  it('accepts configured context budget and recent-turn retention', () => {
    const cfg = loadConfig({ file: { agent: { maxToolCalls: 40, contextBudgetTokens: 16000, contextKeepLast: 14 } } });
    assert.equal(cfg.agent.contextBudgetTokens, 16000);
    assert.equal(cfg.agent.contextKeepLast, 14);
  });

  it('rejects invalid context budget and retention limits', () => {
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: 40, contextBudgetTokens: 0, contextKeepLast: 10 } } }), 'positive integer');
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: 40, contextBudgetTokens: 8000, contextKeepLast: 1.5 } } }), 'positive integer');
  });

  it('rejects negative tool-call limit', () => {
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: -1 } } }), 'non-negative integer');
  });

  it('rejects fractional tool-call limit', () => {
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: 1.5 } } }), 'non-negative integer');
  });

  it('rejects invalid type', () => {
    expectValidationError(() => loadConfig({ file: { profile: 123 as unknown } }), 'must be a valid profile');
  });

  it('rejects unknown key', () => {
    expectValidationError(() => loadConfig({ file: { foo: 'bar' } as unknown }), 'unknown field');
  });

  it('rejects zero limit', () => {
    expectValidationError(
      () => loadConfig({ file: { limits: { maxTaskConcurrency: 0, maxQueueDepth: 1, defaultTimeoutMs: 1 } } }),
      'positive integer',
    );
  });

  it('rejects negative limit', () => {
    expectValidationError(
      () => loadConfig({ file: { limits: { maxTaskConcurrency: 1, maxQueueDepth: 1, defaultTimeoutMs: -5 } } }),
      'positive integer',
    );
  });

  it('rejects bad enum', () => {
    expectValidationError(() => loadConfig({ file: { profile: 'staging' } }), 'valid profile');
  });

  it('rejects unknown nested key', () => {
    expectValidationError(() => loadConfig({ file: { persistence: { driver: 'memory', dir: '', extra: 1 } } }), 'unknown field');
  });

  it('rejected message never echoes a secret value', () => {
    const secret = 'super-secret-value-12345';
    assert.throws(() => loadConfig({ file: { profile: secret } }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).message.includes(secret), false);
      return true;
    });
  });

  it('describeConfig preserves structure', () => {
    const cfg = loadConfig();
    const desc = describeConfig(cfg) as Record<string, unknown>;
    assert.equal(desc['profile'], cfg.profile);
  });

  it('describeConfig redacts keys matching the sensitive-key rule', () => {
    const fake = {
      profile: 'development',
      persistence: { driver: 'memory', dir: '' },
      logging: { level: 'info' },
      limits: { maxTaskConcurrency: 1, maxQueueDepth: 100, defaultTimeoutMs: 60000 },
      providers: { defaultProviderId: undefined, apiKey: 'secret-value' },
      org: { enabledDepartments: [] },
    } as unknown as AppConfig;
    const desc = describeConfig(fake) as Record<string, unknown>;
    const providers = desc['providers'] as Record<string, unknown>;
    assert.equal(providers['apiKey'], '[REDACTED]');
    assert.equal(providers['defaultProviderId'], undefined);
  });
});

describe('configuration resource bounds', () => {
  it('rejects excessive concurrency, queue depth and timeout values', () => {
    expectValidationError(() => loadConfig({ file: { limits: { maxTaskConcurrency: 65, maxQueueDepth: 1, defaultTimeoutMs: 1 } } }), 'resource bounds');
    expectValidationError(() => loadConfig({ file: { limits: { maxTaskConcurrency: 1, maxQueueDepth: 100_001, defaultTimeoutMs: 1 } } }), 'resource bounds');
    expectValidationError(() => loadConfig({ file: { limits: { maxTaskConcurrency: 1, maxQueueDepth: 1, defaultTimeoutMs: 600_001 } } }), 'resource bounds');
  });

  it('bounds provider identifiers, department lists and environment values', () => {
    expectValidationError(() => loadConfig({ file: { providers: { defaultProviderId: 'p'.repeat(129) } } }), 'too long');
    expectValidationError(() => loadConfig({ file: { org: { enabledDepartments: Array.from({ length: 65 }, (_, i) => 'd' + i) } } }), 'supported bounds');
    expectValidationError(() => loadConfig({ env: { VIRCA_PROFILE: 'x'.repeat(16_385) } }), '16384');
  });
});


describe('agent configuration resource bounds', () => {
  it('rejects excessive tool calls, context budgets and retained history', () => {
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: 1_001, contextBudgetTokens: 8_000, contextKeepLast: 10 } } }), 'resource bounds');
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: 40, contextBudgetTokens: 200_001, contextKeepLast: 10 } } }), 'resource bounds');
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: 40, contextBudgetTokens: 8_000, contextKeepLast: 201 } } }), 'resource bounds');
  });

  it('accepts the documented upper agent limits and unlimited tool-call mode', () => {
    const cfg = loadConfig({ file: { agent: { maxToolCalls: 0, contextBudgetTokens: 200_000, contextKeepLast: 200 } } });
    assert.equal(cfg.agent.maxToolCalls, 0);
    assert.equal(cfg.agent.contextBudgetTokens, 200_000);
    assert.equal(cfg.agent.contextKeepLast, 200);
  });

  it('rejects unsafe integer values rather than accepting rounded numbers', () => {
    expectValidationError(() => loadConfig({ file: { limits: { maxTaskConcurrency: Number.MAX_SAFE_INTEGER + 1, maxQueueDepth: 1, defaultTimeoutMs: 1 } } }), 'positive integer');
    expectValidationError(() => loadConfig({ file: { agent: { maxToolCalls: Number.MAX_SAFE_INTEGER + 1, contextBudgetTokens: 8_000, contextKeepLast: 10 } } }), 'non-negative integer');
  });

  it('bounds project root path length', () => {
    expectValidationError(() => loadConfig({ file: { projectRoot: 'x'.repeat(4_097) } }), 'path length');
  });
});


describe('provider endpoint configuration safety', () => {
  const validProvider = {
    kind: 'openai-compatible',
    baseUrl: 'https://api.example.com/v1',
    model: 'example-model',
    apiKeyEnv: 'VIRCA_PROVIDER_KEY',
  };

  it('accepts a valid HTTPS endpoint and environment variable name', () => {
    const cfg = loadConfig({ file: { providers: { provider: validProvider } } });
    assert.equal(cfg.providers.provider?.baseUrl, validProvider.baseUrl);
  });

  it('rejects non-HTTP protocols, embedded credentials and URL query or fragment', () => {
    for (const baseUrl of [
      'file:///tmp/provider',
      'javascript:alert(1)',
      'https://user:password@example.com/v1',
      'https://api.example.com/v1?token=secret',
      'https://api.example.com/v1#fragment',
    ]) {
      expectValidationError(() => loadConfig({ file: { providers: { provider: { ...validProvider, baseUrl } } } }), 'baseUrl');
    }
  });

  it('rejects malformed endpoint URLs and invalid environment variable names', () => {
    expectValidationError(() => loadConfig({ file: { providers: { provider: { ...validProvider, baseUrl: 'not a URL' } } } }), 'HTTP(S) URL');
    expectValidationError(() => loadConfig({ file: { providers: { provider: { ...validProvider, apiKeyEnv: 'KEY-NAME' } } } }), 'environment variable name');
  });

  it('rejects blank model identifiers', () => {
    expectValidationError(() => loadConfig({ file: { providers: { provider: { ...validProvider, model: '   ' } } } }), 'must not be empty');
  });
});


describe('configuration input isolation and diagnostic safety', () => {
  function expectConfigInputError(fn: () => void, phrase: string): void {
    assert.throws(fn, (error: unknown) => error instanceof VirError && error.message.includes(phrase));
  }
  it('rejects malformed options and option getters without invoking them', () => {
    expectConfigInputError(() => loadConfig(null as unknown as import('../src/index.js').LoadConfigOptions), 'options must be a plain object');
    let invoked = false;
    const options = Object.defineProperty({}, 'file', { enumerable: true, get: () => { invoked = true; return {}; } });
    expectConfigInputError(() => loadConfig(options as unknown as import('../src/index.js').LoadConfigOptions), 'accessor');
    assert.equal(invoked, false);
  });

  it('rejects accessor properties without invoking them', () => {
    let invoked = false;
    const file = Object.defineProperty({ profile: 'test' }, 'logging', {
      enumerable: true,
      get: () => { invoked = true; return { level: 'debug' }; },
    });
    expectConfigInputError(() => loadConfig({ file }), 'accessor');
    assert.equal(invoked, false);
  });

  it('rejects circular, non-plain and symbol-keyed configuration input', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expectConfigInputError(() => loadConfig({ file: circular }), 'circular');
    expectConfigInputError(() => loadConfig({ file: { profile: 'test', extra: new Date() } }), 'plain objects');
    const symbolConfig = { profile: 'test' } as Record<PropertyKey, unknown>;
    symbolConfig[Symbol('hidden')] = 'value';
    expectConfigInputError(() => loadConfig({ file: symbolConfig }), 'unsupported object keys');
  });

  it('snapshots input so later caller mutation cannot affect returned config', () => {
    const departments = ['engineering'];
    const file = { org: { enabledDepartments: departments } };
    const cfg = loadConfig({ file });
    departments[0] = 'mutated';
    assert.deepEqual(cfg.org.enabledDepartments, ['engineering']);
  });

  it('rejects oversized and sparse arrays before merging', () => {
    const sparse = new Array(2);
    expectConfigInputError(() => loadConfig({ file: { org: { enabledDepartments: sparse } } }), 'holes or accessors');
    expectConfigInputError(() => loadConfig({ file: { org: { enabledDepartments: new Array(1_001).fill('x') } } }), 'oversized array');
  });

  it('describeConfig redacts credential strings and handles cycles and bounds', () => {
    const secret = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghij';
    const fake = { profile: 'development', credentialText: secret } as unknown as AppConfig;
    const description = describeConfig(fake);
    assert.equal(description.credentialText, '[REDACTED]');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    assert.equal(describeConfig(cyclic as unknown as AppConfig).self, '[CIRCULAR]');
    const oversized = describeConfig({ items: new Array(101).fill('ok') } as unknown as AppConfig);
    assert.equal((oversized.items as unknown[])[100], '[TRUNCATED]');
  });
});

describe('configuration option typo and input size protection', () => {
  it('rejects unknown load options instead of silently ignoring likely typos', () => {
    assert.throws(
      () => loadConfig({ overides: { profile: 'production' } } as unknown as import('../src/index.js').LoadConfigOptions),
      (error: unknown) => error instanceof VirError && error.message.includes('unknown field'),
    );
  });

  it('rejects oversized strings and object keys before config merging', () => {
    const oversizedKey = { ['x'.repeat(513)]: 'value' };
    assert.throws(
      () => loadConfig({ file: oversizedKey }),
      (error: unknown) => error instanceof VirError && error.message.includes('oversized object key'),
    );
    assert.throws(
      () => loadConfig({ file: { profile: 'x'.repeat(16_385) } }),
      (error: unknown) => error instanceof VirError && error.message.includes('oversized string'),
    );
  });
});
