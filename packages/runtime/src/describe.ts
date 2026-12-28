import type { Runtime } from './create-runtime.js';

export interface RuntimeDescription {
  readonly profile: string;
  readonly persistence: { driver: string; dir: string };
  readonly counts: {
    models: number;
    providers: number;
    workers: number;
    capabilities: number;
    departments: number;
    tasks: number;
  };
  readonly enabledDepartments: readonly string[];
}

export function describeRuntime(options: { runtime: Runtime }): RuntimeDescription {
  const r = options.runtime;
  return Object.freeze({
    profile: r.config.profile,
    persistence: Object.freeze({ driver: r.config.persistence.driver, dir: r.config.persistence.dir }),
    counts: Object.freeze({
      models: r.modelRegistry.list().length,
      providers: r.providerRegistry.list().length,
      workers: r.workerRegistry.list().length,
      capabilities: r.store.list('capabilities').length,
      departments: r.org.list().filter((n: any) => n.tier === 'DEPARTMENT').length,
      tasks: r.taskStore.list().length,
    }),
    enabledDepartments: Object.freeze([...(r.config.org.enabledDepartments ?? [])]),
  }) as RuntimeDescription;
}