import { VirError } from '@virca/core';
import { isSensitiveKey } from '@virca/contracts';
import type { AppConfig, PersistenceConfig, LoggingConfig, ProviderConfig, ProvidersConfig, SecurityConfig, AgentConfig } from './schema.js';
import { DEFAULT_CONFIG } from './defaults.js';

const ALLOWED_OPTIONS_KEYS = new Set(['env', 'file', 'overrides']);
const ALLOWED_TOP_KEYS = new Set([
  'profile',
  'persistence',
  'logging',
  'limits',
  'providers',
  'org',
  'projectRoot',
  'security',
  'agent',
]);
const ALLOWED_SECURITY_KEYS = new Set(['severityThreshold', 'exclusions']);
const ALLOWED_PERSISTENCE_KEYS = new Set(['driver', 'dir']);
const ALLOWED_LOGGING_KEYS = new Set(['level']);
const ALLOWED_LIMITS_KEYS = new Set(['maxTaskConcurrency', 'maxQueueDepth', 'defaultTimeoutMs']);
const ALLOWED_PROVIDERS_KEYS = new Set(['defaultProviderId', 'provider']);
const ALLOWED_PROVIDER_BLOCK_KEYS = new Set(['kind', 'baseUrl', 'model', 'apiKeyEnv']);
const ALLOWED_ORG_KEYS = new Set(['enabledDepartments']);
const ALLOWED_AGENT_KEYS = new Set(['maxToolCalls', 'contextBudgetTokens', 'contextKeepLast']);

const PROFILES = new Set(['development', 'test', 'production']);
const DRIVERS = new Set(['memory', 'file']);
const LEVELS = new Set(['debug', 'info', 'warn', 'error']);
const MAX_CONFIG_CONCURRENCY = 64;
const MAX_CONFIG_QUEUE_DEPTH = 100_000;
const MAX_CONFIG_TIMEOUT_MS = 600_000;
const MAX_CONFIG_DEPARTMENTS = 64;
const MAX_CONFIG_EXCLUSIONS = 256;
const MAX_AGENT_TOOL_CALLS = 1_000;
const MAX_AGENT_CONTEXT_TOKENS = 200_000;
const MAX_AGENT_CONTEXT_KEEP_LAST = 200;

function fail(message: string): never {
  throw new VirError(message, {
    code: 'INVALID_CONFIG',
    category: 'validation',
    retryable: false,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function rejectUnknownKeys(obj: Record<string, unknown>, allowed: Set<string>, ctx: string): void {
  for (const key of Object.keys(obj)) {
    if (isSensitiveKey(key)) {
      fail(`${ctx} contains a prohibited sensitive field`);
    }
    if (!allowed.has(key)) {
      fail(`${ctx} contains unknown field`);
    }
  }
}

function rejectUnknownProviderKeys(obj: Record<string, unknown>, ctx: string): void {
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_PROVIDER_BLOCK_KEYS.has(key)) {
      fail(`${ctx} contains unknown field`);
    }
  }
}

function validateString(value: unknown, ctx: string): string {
  if (typeof value !== 'string') fail(`${ctx} must be a string`);
  return value;
}

function validatePositiveInt(value: unknown, ctx: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    fail(`${ctx} must be a positive integer`);
  }
  return value;
}

function validateNonNegativeInt(value: unknown, ctx: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(`${ctx} must be a non-negative integer`);
  }
  return value;
}

function validateStringArray(value: unknown, ctx: string): string[] {
  if (!Array.isArray(value)) fail(`${ctx} must be an array of strings`);
  if (value.length > MAX_CONFIG_EXCLUSIONS) fail(`${ctx} exceeds the supported item limit`);
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length > 512) fail(`${ctx} must contain strings up to 512 characters`);
    out.push(item);
  }
  return out;
}

function snapshotConfigInput(value: unknown, ctx: string): unknown {
  const seen = new WeakSet<object>();
  let nodes = 0;
  const visit = (item: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > 10_000 || depth > 16) fail(`${ctx} exceeds supported structural complexity`);
    if (item === null || item === undefined || typeof item === 'boolean') return item;
    if (typeof item === 'string') {
      if (item.length > 16_384) fail(`${ctx} contains an oversized string`);
      return item;
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail(`${ctx} contains a non-finite number`);
      return item;
    }
    if (typeof item !== 'object') fail(`${ctx} contains an unsupported value`);
    if (seen.has(item)) fail(`${ctx} must not contain circular references`);
    seen.add(item);
    if (Array.isArray(item)) {
      if (item.length > 1_000) fail(`${ctx} contains an oversized array`);
      const result: unknown[] = [];
      for (let i = 0; i < item.length; i += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(item, String(i));
        if (!descriptor || !('value' in descriptor)) fail(`${ctx} arrays must not contain holes or accessors`);
        result.push(visit(descriptor.value, depth + 1));
      }
      for (const key of Reflect.ownKeys(item)) {
        if (key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= item.length)) {
          fail(`${ctx} arrays must not contain extra properties`);
        }
      }
      seen.delete(item);
      return result;
    }
    const proto = Object.getPrototypeOf(item);
    if (proto !== Object.prototype && proto !== null) fail(`${ctx} must contain only plain objects`);
    const keys = Reflect.ownKeys(item);
    if (keys.length > 256 || keys.some((key) => typeof key !== 'string')) fail(`${ctx} contains unsupported object keys`);
    const result: Record<string, unknown> = {};
    for (const key of keys as string[]) {
      if (key.length > 512) fail(`${ctx} contains an oversized object key`);
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!descriptor || !('value' in descriptor)) fail(`${ctx} objects must not contain accessor properties`);
      result[key] = visit(descriptor.value, depth + 1);
    }
    seen.delete(item);
    return result;
  };
  try {
    return visit(value, 0);
  } catch (error) {
    if (error instanceof VirError) throw error;
    fail(`${ctx} could not be safely inspected`);
  }
}

function validateConfig(candidate: unknown): AppConfig {
  if (!isPlainObject(candidate)) fail('Config must be a plain object');
  rejectUnknownKeys(candidate, ALLOWED_TOP_KEYS, 'Config');

  // profile
  const profileRaw = candidate['profile'];
  if (profileRaw === undefined) fail('Config requires profile');
  if (typeof profileRaw !== 'string' || !PROFILES.has(profileRaw)) {
    fail('Config.profile must be a valid profile');
  }
  const profile = profileRaw as AppConfig['profile'];

  // persistence
  const persistenceRaw = candidate['persistence'];
  if (!isPlainObject(persistenceRaw)) fail('Config.persistence must be a plain object');
  rejectUnknownKeys(persistenceRaw, ALLOWED_PERSISTENCE_KEYS, 'Config.persistence');
  const driverRaw = persistenceRaw['driver'];
  if (typeof driverRaw !== 'string' || !DRIVERS.has(driverRaw)) {
    fail('Config.persistence.driver must be a valid driver');
  }
  const dirRaw = persistenceRaw['dir'];
  if (typeof dirRaw !== 'string' || dirRaw.length > 4096) fail('Config.persistence.dir must be a string up to 4096 characters');
  const persistence = Object.freeze({
    driver: driverRaw as PersistenceConfig['driver'],
    dir: dirRaw,
  });

  // logging
  const loggingRaw = candidate['logging'];
  if (!isPlainObject(loggingRaw)) fail('Config.logging must be a plain object');
  rejectUnknownKeys(loggingRaw, ALLOWED_LOGGING_KEYS, 'Config.logging');
  const levelRaw = loggingRaw['level'];
  if (typeof levelRaw !== 'string' || !LEVELS.has(levelRaw)) {
    fail('Config.logging.level must be a valid level');
  }
  const logging = Object.freeze({ level: levelRaw as LoggingConfig['level'] });

  // limits
  const limitsRaw = candidate['limits'];
  if (!isPlainObject(limitsRaw)) fail('Config.limits must be a plain object');
  rejectUnknownKeys(limitsRaw, ALLOWED_LIMITS_KEYS, 'Config.limits');
  const maxTaskConcurrency = validatePositiveInt(
    limitsRaw['maxTaskConcurrency'],
    'Config.limits.maxTaskConcurrency',
  );
  const maxQueueDepth = validatePositiveInt(limitsRaw['maxQueueDepth'], 'Config.limits.maxQueueDepth');
  const defaultTimeoutMs = validatePositiveInt(
    limitsRaw['defaultTimeoutMs'],
    'Config.limits.defaultTimeoutMs',
  );
  if (maxTaskConcurrency > MAX_CONFIG_CONCURRENCY || maxQueueDepth > MAX_CONFIG_QUEUE_DEPTH || defaultTimeoutMs > MAX_CONFIG_TIMEOUT_MS) {
    fail('Config.limits exceed supported resource bounds');
  }
  const limits = Object.freeze({ maxTaskConcurrency, maxQueueDepth, defaultTimeoutMs });

  // providers
  const providersRaw = candidate['providers'];
  if (!isPlainObject(providersRaw)) fail('Config.providers must be a plain object');
  rejectUnknownKeys(providersRaw, ALLOWED_PROVIDERS_KEYS, 'Config.providers');
  let defaultProviderId: string | undefined;
  if (providersRaw['defaultProviderId'] !== undefined) {
    defaultProviderId = validateString(
      providersRaw['defaultProviderId'],
      'Config.providers.defaultProviderId',
    );
    if (defaultProviderId.length > 128) fail('Config.providers.defaultProviderId is too long');
  }
  let provider: ProviderConfig | undefined;
  if (providersRaw['provider'] !== undefined) {
    const providerRaw = providersRaw['provider'];
    if (!isPlainObject(providerRaw)) fail('Config.providers.provider must be a plain object');
    rejectUnknownProviderKeys(providerRaw, 'Config.providers.provider');
    const kindRaw = providerRaw['kind'];
    if (kindRaw !== 'fake' && kindRaw !== 'openai-compatible') {
      fail('Config.providers.provider.kind must be fake or openai-compatible');
    }
    const kind = kindRaw as ProviderConfig['kind'];
    let baseUrl: string | undefined;
    if (providerRaw['baseUrl'] !== undefined) {
      baseUrl = validateString(providerRaw['baseUrl'], 'Config.providers.provider.baseUrl');
    }
    let model: string | undefined;
    if (providerRaw['model'] !== undefined) {
      model = validateString(providerRaw['model'], 'Config.providers.provider.model');
    }
    let apiKeyEnv: string | undefined;
    if (providerRaw['apiKeyEnv'] !== undefined) {
      apiKeyEnv = validateString(providerRaw['apiKeyEnv'], 'Config.providers.provider.apiKeyEnv');
    }
    if ((baseUrl?.length ?? 0) > 2048 || (model?.length ?? 0) > 256 || (apiKeyEnv?.length ?? 0) > 128) fail('Config provider fields exceed supported length limits');
    if (model !== undefined && !model.trim()) fail('Config.providers.provider.model must not be empty');
    if (kind === 'openai-compatible') {
      if (!baseUrl) fail('Config.providers.provider.baseUrl is required for openai-compatible');
      if (!apiKeyEnv) fail('Config.providers.provider.apiKeyEnv is required for openai-compatible');
      if (apiKeyEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) {
        fail('Config.providers.provider.apiKeyEnv must be a valid environment variable name');
      }
      try {
        const endpoint = new URL(baseUrl!);
        if ((endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') ||
            endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
          fail('Config.providers.provider.baseUrl must be an HTTP(S) URL without credentials, query, or fragment');
        }
      } catch (error) {
        if (error instanceof VirError) throw error;
        fail('Config.providers.provider.baseUrl must be a valid HTTP(S) URL');
      }
    }
    const providerObj: Record<string, unknown> = { kind };
    if (baseUrl !== undefined) providerObj['baseUrl'] = baseUrl;
    if (model !== undefined) providerObj['model'] = model;
    if (apiKeyEnv !== undefined) providerObj['apiKeyEnv'] = apiKeyEnv;
    provider = Object.freeze(providerObj) as unknown as ProviderConfig;
  }
  const providersObj: Record<string, unknown> = {};
  if (defaultProviderId !== undefined) providersObj['defaultProviderId'] = defaultProviderId;
  if (provider !== undefined) providersObj['provider'] = provider;
  const providers = Object.freeze(providersObj) as ProvidersConfig;

  // org
  const orgRaw = candidate['org'];
  if (!isPlainObject(orgRaw)) fail('Config.org must be a plain object');
  rejectUnknownKeys(orgRaw, ALLOWED_ORG_KEYS, 'Config.org');
  const enabledDepartments = validateStringArray(
    orgRaw['enabledDepartments'],
    'Config.org.enabledDepartments',
  );
  if (enabledDepartments.length > MAX_CONFIG_DEPARTMENTS || enabledDepartments.some((item) => !item.trim() || item.length > 128)) fail('Config.org.enabledDepartments exceeds supported bounds');
  const org = Object.freeze({ enabledDepartments: Object.freeze(enabledDepartments) });

  // agent execution settings
  const agentRaw = candidate['agent'];
  if (!isPlainObject(agentRaw)) fail('Config.agent must be a plain object');
  rejectUnknownKeys(agentRaw, ALLOWED_AGENT_KEYS, 'Config.agent');
  const maxToolCalls = validateNonNegativeInt(agentRaw['maxToolCalls'], 'Config.agent.maxToolCalls');
  const contextBudgetTokens = validatePositiveInt(agentRaw['contextBudgetTokens'], 'Config.agent.contextBudgetTokens');
  const contextKeepLast = validatePositiveInt(agentRaw['contextKeepLast'], 'Config.agent.contextKeepLast');
  if (maxToolCalls > MAX_AGENT_TOOL_CALLS || contextBudgetTokens > MAX_AGENT_CONTEXT_TOKENS ||
      contextKeepLast > MAX_AGENT_CONTEXT_KEEP_LAST) {
    fail('Config.agent exceeds supported execution and context resource bounds');
  }
  const agent: AgentConfig = Object.freeze({ maxToolCalls, contextBudgetTokens, contextKeepLast });

  let projectRoot: string | undefined;
  if (candidate['projectRoot'] !== undefined) {
    projectRoot = validateString(candidate['projectRoot'], 'Config.projectRoot');
    if (projectRoot.length > 4096) fail('Config.projectRoot exceeds the supported path length');
  }

  let security: SecurityConfig | undefined;
  if (candidate['security'] !== undefined) {
    if (!isPlainObject(candidate['security'])) fail('Config.security must be a plain object');
    rejectUnknownKeys(candidate['security'] as Record<string, unknown>, ALLOWED_SECURITY_KEYS, 'Config.security');
    const s = candidate['security'] as Record<string, unknown>;
    const obj: Record<string, unknown> = {};
    if (s['severityThreshold'] !== undefined) {
      const v = s['severityThreshold'];
      if (typeof v !== 'string' || !['low', 'medium', 'high', 'critical'].includes(v)) {
        fail('Config.security.severityThreshold must be a valid severity');
      }
      obj['severityThreshold'] = v;
    }
    if (s['exclusions'] !== undefined) {
      const exclusions = validateStringArray(s['exclusions'], 'Config.security.exclusions');
      if (exclusions.length > MAX_CONFIG_EXCLUSIONS || exclusions.some((item) => item.length > 512)) fail('Config.security.exclusions exceeds supported bounds');
      obj['exclusions'] = Object.freeze(exclusions);
    }
    security = Object.freeze(obj) as unknown as SecurityConfig;
  }

  const resultObj: Record<string, unknown> = {
    profile,
    persistence,
    logging,
    limits,
    providers,
    org,
    agent,
  };
  if (projectRoot !== undefined) resultObj['projectRoot'] = projectRoot;
  if (security !== undefined) resultObj['security'] = security;
  const result: AppConfig = Object.freeze(resultObj) as unknown as AppConfig;
  return result;
}

function deepMerge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key] as Record<string, unknown>, value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function applyEnv(base: Record<string, unknown>, env: Record<string, string | undefined>): Record<string, unknown> {
  const out = deepMerge(base, {});
  // persistence
  const p: Record<string, unknown> = isPlainObject(out['persistence']) ? { ...(out['persistence'] as Record<string, unknown>) } : {};
  if (env['VIRCA_PROFILE'] !== undefined && env['VIRCA_PROFILE'] !== '') {
    out['profile'] = env['VIRCA_PROFILE'];
  }
  if (env['VIRCA_PERSISTENCE_DRIVER'] !== undefined && env['VIRCA_PERSISTENCE_DRIVER'] !== '') {
    p['driver'] = env['VIRCA_PERSISTENCE_DRIVER'];
  }
  if (env['VIRCA_PERSISTENCE_DIR'] !== undefined) {
    p['dir'] = env['VIRCA_PERSISTENCE_DIR'];
  }
  if (Object.keys(p).length > 0) out['persistence'] = deepMerge(out['persistence'] as Record<string, unknown>, p);
  // logging
  if (env['VIRCA_LOGGING_LEVEL'] !== undefined && env['VIRCA_LOGGING_LEVEL'] !== '') {
    const l: Record<string, unknown> = isPlainObject(out['logging']) ? { ...(out['logging'] as Record<string, unknown>) } : {};
    l['level'] = env['VIRCA_LOGGING_LEVEL'];
    out['logging'] = deepMerge(out['logging'] as Record<string, unknown>, l);
  }
  // limits
  const lim: Record<string, unknown> = isPlainObject(out['limits']) ? { ...(out['limits'] as Record<string, unknown>) } : {};
  if (env['VIRCA_MAX_TASK_CONCURRENCY'] !== undefined && env['VIRCA_MAX_TASK_CONCURRENCY'] !== '') {
    const n = Number(env['VIRCA_MAX_TASK_CONCURRENCY']);
    lim['maxTaskConcurrency'] = n;
  }
  if (env['VIRCA_MAX_QUEUE_DEPTH'] !== undefined && env['VIRCA_MAX_QUEUE_DEPTH'] !== '') {
    const n = Number(env['VIRCA_MAX_QUEUE_DEPTH']);
    lim['maxQueueDepth'] = n;
  }
  if (env['VIRCA_DEFAULT_TIMEOUT_MS'] !== undefined && env['VIRCA_DEFAULT_TIMEOUT_MS'] !== '') {
    const n = Number(env['VIRCA_DEFAULT_TIMEOUT_MS']);
    lim['defaultTimeoutMs'] = n;
  }
  if (Object.keys(lim).length > 0) out['limits'] = deepMerge(out['limits'] as Record<string, unknown>, lim);
  // providers
  if (env['VIRCA_DEFAULT_PROVIDER_ID'] !== undefined) {
    const prov: Record<string, unknown> = isPlainObject(out['providers']) ? { ...(out['providers'] as Record<string, unknown>) } : {};
    prov['defaultProviderId'] = env['VIRCA_DEFAULT_PROVIDER_ID'];
    out['providers'] = deepMerge(out['providers'] as Record<string, unknown>, prov);
  }
  // org
  if (env['VIRCA_ENABLED_DEPARTMENTS'] !== undefined) {
    const org: Record<string, unknown> = isPlainObject(out['org']) ? { ...(out['org'] as Record<string, unknown>) } : {};
    org['enabledDepartments'] = env['VIRCA_ENABLED_DEPARTMENTS']
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    out['org'] = deepMerge(out['org'] as Record<string, unknown>, org);
  }
  return out;
}

export interface LoadConfigOptions {
  env?: Record<string, string | undefined>;
  file?: unknown;
  overrides?: Partial<AppConfig>;
}

export function loadConfig(options: LoadConfigOptions = {}): AppConfig {
  const rawValue = snapshotConfigInput(options, 'options');
  if (!isPlainObject(rawValue)) fail('options must be a plain object');
  const raw = rawValue as LoadConfigOptions;
  rejectUnknownKeys(raw as Record<string, unknown>, ALLOWED_OPTIONS_KEYS, 'options');
  const env = raw.env === undefined ? undefined : snapshotConfigInput(raw.env, 'env') as Record<string, string | undefined>;
  const file = raw.file === undefined ? undefined : snapshotConfigInput(raw.file, 'file config');
  const overrides = raw.overrides === undefined ? undefined : snapshotConfigInput(raw.overrides, 'overrides') as Partial<AppConfig>;

  // Validate env shape
  if (env !== undefined) {
    if (!isPlainObject(env)) fail('env must be a plain object');
    if (Object.keys(env).length > 256) fail('env contains too many entries');
    for (const v of Object.values(env)) {
      if (v !== undefined && (typeof v !== 'string' || v.length > 16_384)) fail('env values must be strings up to 16384 characters or undefined');
    }
  }
  // Validate file shape + unknown keys
  if (file !== undefined) {
    if (!isPlainObject(file)) fail('file config must be a plain object');
    rejectUnknownKeys(file, ALLOWED_TOP_KEYS, 'file config');
    if (isPlainObject(file['persistence'])) {
      rejectUnknownKeys(file['persistence'] as Record<string, unknown>, ALLOWED_PERSISTENCE_KEYS, 'file config.persistence');
    }
    if (isPlainObject(file['logging'])) {
      rejectUnknownKeys(file['logging'] as Record<string, unknown>, ALLOWED_LOGGING_KEYS, 'file config.logging');
    }
    if (isPlainObject(file['limits'])) {
      rejectUnknownKeys(file['limits'] as Record<string, unknown>, ALLOWED_LIMITS_KEYS, 'file config.limits');
    }
    if (isPlainObject(file['providers'])) {
      rejectUnknownKeys(file['providers'] as Record<string, unknown>, ALLOWED_PROVIDERS_KEYS, 'file config.providers');
      const prov = (file['providers'] as Record<string, unknown>)['provider'];
      if (prov !== undefined) {
        if (!isPlainObject(prov)) fail('file config.providers.provider must be a plain object');
        rejectUnknownProviderKeys(prov as Record<string, unknown>, 'file config.providers.provider');
      }
    }
    if (isPlainObject(file['org'])) {
      rejectUnknownKeys(file['org'] as Record<string, unknown>, ALLOWED_ORG_KEYS, 'file config.org');
    }
    if (isPlainObject(file['agent'])) {
      rejectUnknownKeys(file['agent'] as Record<string, unknown>, ALLOWED_AGENT_KEYS, 'file config.agent');
    }
  }
  // Validate overrides shape + unknown keys
  if (overrides !== undefined) {
    if (!isPlainObject(overrides)) fail('overrides must be a plain object');
    rejectUnknownKeys(overrides as Record<string, unknown>, ALLOWED_TOP_KEYS, 'overrides');
    const o = overrides as Record<string, unknown>;
    if (isPlainObject(o['persistence'])) {
      rejectUnknownKeys(o['persistence'] as Record<string, unknown>, ALLOWED_PERSISTENCE_KEYS, 'overrides.persistence');
    }
    if (isPlainObject(o['logging'])) {
      rejectUnknownKeys(o['logging'] as Record<string, unknown>, ALLOWED_LOGGING_KEYS, 'overrides.logging');
    }
    if (isPlainObject(o['limits'])) {
      rejectUnknownKeys(o['limits'] as Record<string, unknown>, ALLOWED_LIMITS_KEYS, 'overrides.limits');
    }
    if (isPlainObject(o['providers'])) {
      rejectUnknownKeys(o['providers'] as Record<string, unknown>, ALLOWED_PROVIDERS_KEYS, 'overrides.providers');
      const prov = (o['providers'] as Record<string, unknown>)['provider'];
      if (prov !== undefined) {
        if (!isPlainObject(prov)) fail('overrides.providers.provider must be a plain object');
        rejectUnknownProviderKeys(prov as Record<string, unknown>, 'overrides.providers.provider');
      }
    }
    if (isPlainObject(o['org'])) {
      rejectUnknownKeys(o['org'] as Record<string, unknown>, ALLOWED_ORG_KEYS, 'overrides.org');
    }
    if (isPlainObject(overrides['agent'])) {
      rejectUnknownKeys(overrides['agent'] as Record<string, unknown>, ALLOWED_AGENT_KEYS, 'overrides config.agent');
    }
  }

  // Merge: defaults < file < env < overrides
  let candidate: Record<string, unknown> = deepMerge(
    DEFAULT_CONFIG as unknown as Record<string, unknown>,
    {},
  );
  if (file && isPlainObject(file)) {
    candidate = deepMerge(candidate, file as Record<string, unknown>);
  }
  if (env) {
    candidate = applyEnv(candidate, env as Record<string, string | undefined>);
  }
  if (overrides && isPlainObject(overrides)) {
    candidate = deepMerge(candidate, overrides as Record<string, unknown>);
  }

  return validateConfig(candidate);
}

// re-export type for convenience
export type { PersistenceConfig, LoggingConfig, LimitsConfig, ProvidersConfig, OrgConfig, AgentConfig } from './schema.js';