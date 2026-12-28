import type { AppConfig } from './schema.js';

export const DEFAULT_CONFIG: AppConfig = Object.freeze({
  profile: 'development',
  persistence: Object.freeze({ driver: 'memory', dir: '' }),
  logging: Object.freeze({ level: 'info' }),
  limits: Object.freeze({
    maxTaskConcurrency: 1,
    maxQueueDepth: 100,
    defaultTimeoutMs: 60000,
  }),
  providers: Object.freeze({}),
  org: Object.freeze({ enabledDepartments: Object.freeze([]) }),
  agent: Object.freeze({ maxToolCalls: 40, contextBudgetTokens: 8000, contextKeepLast: 10 }),
});