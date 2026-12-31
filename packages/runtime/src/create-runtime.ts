import { VirError } from '@virca/core';
import { createMemoryStore, createFileStore } from '@virca/persistence';
import type { RecordStore } from '@virca/persistence';
import { createLogger } from '@virca/audit';
import { createAuditLog } from '@virca/audit';
import type { AuditLog } from '@virca/audit';
import { providerRegistry } from '@virca/registry';
import { createModelRegistry as createProviderModelRegistry, createOpenAIChatProvider } from '@virca/providers';
import { createModelRegistry as createModelsDepartmentRegistry } from '@virca/models-department';
import { createProviderRuntime } from '@virca/providers';
import type { ProviderAdapter, ProviderRuntime } from '@virca/providers';
import { createWorkerRegistry } from '@virca/worker';
import { createWorkerEngine } from '@virca/worker';
import type { Worker } from '@virca/worker';
import { createOrgRegistry } from '@virca/org';
import { createCapabilityCatalog } from '@virca/org';
import { createPolicyEngine, createApprovalStore, defaultPolicyRules } from '@virca/policy';
import { createTaskStore } from '@virca/taskstore';
import type { TaskStore } from '@virca/taskstore';
import type { AppConfig } from '@virca/config';

export interface RuntimeSinks {
  logger?: { debug?: (...a: unknown[]) => void; info?: (...a: unknown[]) => void; warn?: (...a: unknown[]) => void; error?: (...a: unknown[]) => void };
  audit?: { record: (input: any) => any };
}

export interface Runtime {
  config: AppConfig;
  store: RecordStore;
  logger: any;
  audit: AuditLog;
  modelRegistry: ReturnType<typeof createProviderModelRegistry>;
  modelsDepartmentRegistry: ReturnType<typeof createModelsDepartmentRegistry>;
  providerRegistry: ReturnType<typeof providerRegistry>;
  workerRegistry: ReturnType<typeof createWorkerRegistry>;
  capabilityCatalog: ReturnType<typeof createCapabilityCatalog>;
  org: ReturnType<typeof createOrgRegistry>;
  policy: ReturnType<typeof createPolicyEngine>;
  approvals: ReturnType<typeof createApprovalStore>;
  providerRuntime: ProviderRuntime;
  providers: Record<string, ProviderAdapter>;
  workerEngineRegistry: Map<string, Worker>;
  workerEngine: ReturnType<typeof createWorkerEngine>;
  taskStore: TaskStore;
  clock: () => number;
  ceo?: { handle: (rawRequest: unknown) => Promise<any> };
}

export function createRuntime(options: { config: AppConfig; clock?: () => number; sinks?: RuntimeSinks }) {
  const config = options.config;
  const clock = options.clock ?? (() => Date.now());
  const sinks = options.sinks ?? {};

  // store
  const store = config.persistence.driver === 'file'
    ? createFileStore({ dir: config.persistence.dir })
    : createMemoryStore();

  // logger
  const silent = config.profile === 'test';
  const logger = (sinks.logger ?? (silent
    ? { debug() {}, info() {}, warn() {}, error() {} }
    : createLogger())) as any;

  // audit
  const audit = sinks.audit
    ? (sinks.audit as unknown as AuditLog)
    : createAuditLog(silent ? {} : {});

  // registries
  const modelReg = createProviderModelRegistry({ store });
  const modelsDepartmentRegistry = createModelsDepartmentRegistry({ store, clock });
  const provReg = providerRegistry(store);
  const workReg = createWorkerRegistry({ store });

  // org + catalog
  const org = createOrgRegistry({ store });
  const catalog = createCapabilityCatalog({ store });

  // policy
  const policy = createPolicyEngine({ rules: [...defaultPolicyRules] });
  const approvals = createApprovalStore({ store, clock, audit });

  // providers map (mutable for bootstrap)
  const providers: Record<string, ProviderAdapter> = {};

  const providerCfg = config.providers.provider;
  if (providerCfg?.kind === 'openai-compatible') {
    if (!providerCfg.baseUrl) {
      throw new VirError(
        'Config.providers.provider.baseUrl is required for openai-compatible',
        { code: 'INVALID_CONFIG', category: 'validation', retryable: false },
      );
    }
    if (!providerCfg.apiKeyEnv) {
      throw new VirError(
        'Config.providers.provider.apiKeyEnv is required for openai-compatible',
        { code: 'INVALID_CONFIG', category: 'validation', retryable: false },
      );
    }
    providers['openai-compatible'] = createOpenAIChatProvider({
      id: 'openai-compatible',
      name: 'OpenAI-compatible',
      baseUrl: providerCfg.baseUrl,
      apiKeyEnv: providerCfg.apiKeyEnv,
      modelDefaults: providerCfg.model ? { model: providerCfg.model } : {},
    });
  }

  // worker engine registry
  const workerEngineRegistry = new Map<string, Worker>();

  const workerEngine = createWorkerEngine({ registry: workerEngineRegistry, clock });

  const taskStore = createTaskStore({ store, clock });

  const providerRuntime = createProviderRuntime({
    models: modelReg,
    providers,
    logger,
    audit,
    defaultTimeoutMs: config.limits.defaultTimeoutMs,
  });

  const runtime: Runtime = {
    config,
    store,
    logger,
    audit: audit as AuditLog,
    modelRegistry: modelReg,
    modelsDepartmentRegistry: modelsDepartmentRegistry,
    providerRegistry: provReg,
    workerRegistry: workReg,
    capabilityCatalog: catalog,
    org,
    policy,
    approvals,
    providerRuntime,
    providers,
    workerEngineRegistry,
    workerEngine,
    taskStore,
    clock,
  };

  return runtime;
}