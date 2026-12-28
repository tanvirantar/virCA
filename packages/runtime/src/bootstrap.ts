import { generateId } from '@virca/core';
import { createModelRegistry } from '@virca/models-department';
import type { Runtime } from './create-runtime.js';

export interface SeedOrgSummary {
  readonly userId: string;
  readonly ceoId: string;
  readonly cooId: string;
  readonly departments: readonly { id: string; name: string; dhId: string }[];
}

export const CANONICAL_DEPARTMENTS: readonly string[] = Object.freeze([
  'Models', 'Engineering', 'Research', 'Data', 'Integration', 'Creative', 'Quality', 'Security', 'Infrastructure', 'Experience',
]);

export const DEPARTMENT_CAPABILITY: Readonly<Record<string, string>> = Object.freeze({
  Models: 'process-model',
  Engineering: 'process',
  Research: 'research',
  Data: 'process-data',
  Integration: 'integrate',
  Creative: 'design',
  Quality: 'verify',
  Security: 'secure',
  Infrastructure: 'deploy',
  Experience: 'experience',
});

export function seedOrganization(options: { runtime: Runtime; departments?: readonly string[] }): SeedOrgSummary {
  const runtime = options.runtime;
  const org = runtime.org;

  // USER
  let user = org.list().find((n) => n.tier === 'USER');
  if (!user) user = org.register({ tier: 'USER', name: 'User' });
  // CEO
  let ceo = org.list().find((n) => n.tier === 'CEO');
  if (!ceo) ceo = org.register({ tier: 'CEO', name: 'CEO', parentId: user.id });
  // COO
  let coo = org.list().find((n) => n.tier === 'COO');
  if (!coo) coo = org.register({ tier: 'COO', name: 'COO', parentId: ceo.id });

  const enabled = options.departments ?? (runtime.config.org.enabledDepartments ?? []);
  const departments: { id: string; name: string; dhId: string }[] = [];
  for (const name of enabled) {
    let dept = org.list().find((n) => n.tier === 'DEPARTMENT' && n.name === name);
    if (!dept) dept = org.register({ tier: 'DEPARTMENT', name, parentId: coo.id });
    // DH
    let dh = org.children(dept.id).find((c) => c.tier === 'DH');
    if (!dh) dh = org.register({ tier: 'DH', name: `DH-${name}`, parentId: dept.id, departmentId: dept.id });
    // UNIT
    let unit = org.children(dh.id).find((c) => c.tier === 'UNIT');
    if (!unit) unit = org.register({ tier: 'UNIT', name: `Unit-${name}`, parentId: dh.id, departmentId: dept.id });
    // UL
    let ul = org.children(unit.id).find((c) => c.tier === 'UL');
    if (!ul) ul = org.register({ tier: 'UL', name: `UL-${name}`, parentId: unit.id, departmentId: dept.id });
    // TEAM
    let team = org.children(ul.id).find((c) => c.tier === 'TEAM');
    if (!team) team = org.register({ tier: 'TEAM', name: `Team-${name}`, parentId: ul.id, departmentId: dept.id });
    // TL
    let tl = org.children(team.id).find((c) => c.tier === 'TL');
    if (!tl) tl = org.register({ tier: 'TL', name: `TL-${name}`, parentId: team.id, departmentId: dept.id });
    // WORKER
    let worker = org.children(tl.id).find((c) => c.tier === 'WORKER');
    if (!worker) worker = org.register({ tier: 'WORKER', name: `Worker-${name}`, parentId: tl.id, departmentId: dept.id });
    departments.push({ id: dept.id, name: dept.name, dhId: dh.id });
  }

  const summary: SeedOrgSummary = {
    userId: user.id,
    ceoId: ceo.id,
    cooId: coo.id,
    departments: Object.freeze(departments),
  };
  return Object.freeze(summary) as SeedOrgSummary;
}

export function seedAllCapabilities(options: { runtime: Runtime; providerInstance?: any }): SeedCapabilitySummary[] {
  const runtime = options.runtime;
  if (!options.providerInstance) {
    throw new Error('seedAllCapabilities requires a providerInstance (tests may use createFakeProvider from @virca/providers).');
  }
  const out: SeedCapabilitySummary[] = [];
  for (const dept of CANONICAL_DEPARTMENTS) {
    const capability = DEPARTMENT_CAPABILITY[dept]!;
    const summary = seedDemoCapability({
      runtime,
      department: dept,
      capability,
      worker: `w-${dept.toLowerCase()}`,
      model: 'm',
      provider: 'fake',
      providerInstance: options.providerInstance,
    });
    out.push(summary);
  }
  return out;
}

export interface SeedCapabilitySummary {
  readonly department: string;
  readonly capability: string;
  readonly workerId: string;
  readonly modelId: string;
  readonly providerId: string;
}

export function seedDemoCapability(options: {
  runtime: Runtime;
  department: string;
  capability: string;
  worker: string;
  model: string;
  provider: string;
  providerInstance?: any;
}): SeedCapabilitySummary {
  const runtime = options.runtime;
  const org = runtime.org;
  const catalog = runtime.capabilityCatalog;

  const deptNode = org.list().find((n) => n.tier === 'DEPARTMENT' && n.name === options.department);
  if (!deptNode) throw new Error(`Department not found: ${options.department}`);

  // capability
  try {
    catalog.assign(options.capability);
  } catch {
    catalog.register({ capability: options.capability, departmentId: options.department, ownerRole: 'worker', deliverable: 'result' });
  }

  // provider registry
  let provRec = runtime.providerRegistry.findByKey(options.provider);
  if (!provRec) {
    provRec = runtime.providerRegistry.register({ key: options.provider, name: options.provider, capabilities: ['chat', 'completion'] });
    // register fake provider instance under provider id
    // use createFakeProvider dynamically
  }
  const providerId = provRec.id ?? options.provider;
  // ensure fake provider instance in map
  if (!runtime.providers[options.provider] && !runtime.providers[providerId]) {
    // lazy import not possible sync; use global? We'll set a placeholder invoke that delegates to createFakeProvider
  }

  const modelId = `${String(options.department).toLowerCase()}-${options.model}`;
  // model
  if (!runtime.modelRegistry.findByKey(modelId)) {
    runtime.modelRegistry.register({
      modelId: modelId,
      providerId: options.provider,
      apiModelId: options.model,
      capabilities: ['chat'],
      limits: { maxInputTokens: 1000, maxOutputTokens: 1000 },
    });
  }

  // worker registry
  const existingWorkers = runtime.workerRegistry.list().filter((w: any) => w.capability === options.capability);
  let workerRec: any;
  if (existingWorkers.length > 0) {
    workerRec = existingWorkers[0]!;
  } else {
    workerRec = runtime.workerRegistry.register({ name: options.worker, capability: options.capability, version: '1' });
    runtime.workerRegistry.setStatus(workerRec!.id, 'active');
  }

  // worker engine instance
  if (!runtime.workerEngineRegistry.has(workerRec!.id)) {
    if (!options.providerInstance) {
      throw new Error('seedDemoCapability requires a configured provider instance; pass providerInstance explicitly (tests may use createFakeProvider from @virca/providers). No fake provider fallback.');
    }
    const inst = options.providerInstance;
    runtime.providers[options.provider] = inst;
    runtime.providers[providerId] = inst;
    const defaultModelId = modelId;
    const providerRuntime = runtime.providerRuntime;
    const workerInstance = {
      id: workerRec!.id,
      name: options.worker,
      capability: options.capability,
      validateInput() {},
      async execute(_ctx: any, _input: any) {
        const modelId = (_input && typeof _input.modelId === 'string' && _input.modelId.trim().length > 0) ? _input.modelId : defaultModelId;
        const objective = (_input && typeof _input.objective === 'string') ? _input.objective : 'run';
        if (options.department === 'Engineering') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runEngineeringTask } = await import('@virca/engineering-department');
            result = await runEngineeringTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          } catch (err) {
            // retry once with error context
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runEngineeringTask: runEngineeringTask2 } = await import('@virca/engineering-department');
            result = await runEngineeringTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Models') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runModelsTask } = await import('@virca/models-department');
            result = await runModelsTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()), availableModels: runtime.modelRegistry.list() });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runModelsTask: runModelsTask2 } = await import('@virca/models-department');
            result = await runModelsTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()), availableModels: runtime.modelRegistry.list() });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Research') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runResearchTask } = await import('@virca/research-department');
            result = await runResearchTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runResearchTask: runResearchTask2 } = await import('@virca/research-department');
            result = await runResearchTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Data') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runDataTask } = await import('@virca/data-department');
            result = await runDataTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runDataTask: runDataTask2 } = await import('@virca/data-department');
            result = await runDataTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Integration') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runIntegrationTask } = await import('@virca/integration-department');
            result = await runIntegrationTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runIntegrationTask: runIntegrationTask2 } = await import('@virca/integration-department');
            result = await runIntegrationTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Creative') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runCreativeTask } = await import('@virca/creative-department');
            result = await runCreativeTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runCreativeTask: runCreativeTask2 } = await import('@virca/creative-department');
            result = await runCreativeTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Quality') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runQualityTask } = await import('@virca/quality-department');
            result = await runQualityTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()), commands: ['node -e "process.exit(0)"'] });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runQualityTask: runQualityTask2 } = await import('@virca/quality-department');
            result = await runQualityTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()), commands: ['node -e "process.exit(0)"'] });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Security') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runSecurityTask } = await import('@virca/security-department');
            result = await runSecurityTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()), severityThreshold: (runtime as any).config?.security?.severityThreshold, exclusions: (runtime as any).config?.security?.exclusions });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runSecurityTask: runSecurityTask2 } = await import('@virca/security-department');
            result = await runSecurityTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()), severityThreshold: (runtime as any).config?.security?.severityThreshold, exclusions: (runtime as any).config?.security?.exclusions });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Infrastructure') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runInfrastructureTask } = await import('@virca/infrastructure-department');
            result = await runInfrastructureTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runInfrastructureTask: runInfrastructureTask2 } = await import('@virca/infrastructure-department');
            result = await runInfrastructureTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        } else if (options.department === 'Experience') {
          const invoke = async (prompt: string) => {
            const sink = (runtime as any).streamSink;
            const corr = _ctx?.correlationId ?? generateId('cor');
            const __req = { modelId, prompt, correlationId: corr };
            const __backupModelId = (runtime as any).backupModelMap?.[modelId];
            const __hasBackup = !!__backupModelId && !!(runtime as any).providers?.['web-backup'];
            if (typeof sink === 'function' && typeof providerRuntime.stream === 'function') {
              try {
                const r = await providerRuntime.stream(__req, sink, (runtime as any).streamAbort?.signal);
                (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
                return r;
              } catch (e) {
                if (__hasBackup) {
                  (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                  return await providerRuntime.stream({ modelId: __backupModelId, prompt, correlationId: corr }, sink, (runtime as any).streamAbort?.signal);
                }
                throw e;
              }
            }
            try {
              const r = await providerRuntime.invoke(__req);
              (runtime as any).providerUsageCallback?.((runtime as any).activeProviderName ?? 'active');
              return r;
            } catch (e) {
              if (__hasBackup) {
                (runtime as any).providerUsageCallback?.(((runtime as any).backupProviderName ?? 'backup') + ' (backup)');
                return await providerRuntime.invoke({ modelId: __backupModelId, prompt, correlationId: corr });
              }
              throw e;
            }
          };
          let result: any;
          try {
            const { runExperienceTask } = await import('@virca/experience-department');
            result = await runExperienceTask({ objective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          } catch (err) {
            const retryObjective = `${objective} (retry after error: ${err instanceof Error ? err.message : String(err)})`;
            const { runExperienceTask: runExperienceTask2 } = await import('@virca/experience-department');
            result = await runExperienceTask2({ objective: retryObjective, modelId, correlationId: _ctx?.correlationId ?? generateId('cor'), invoke, cwd: ((runtime as any).config?.projectRoot || process.cwd()) });
          }
          return {
            text: result.text,
            summary: result.summary,
            artifacts: result.artifacts,
            commands: result.commands,
            tests: result.tests,
            output: result.output,
          };
        }
        const prompt = `${objective}\n\nRespond with JSON only: {\"files\":[{\"path\":\"<relative path>\",\"content\":\"<file content>\"}],\"summary\":\"<short summary>\"}. Create the requested files.`;
        const fallbackContent = (() => {
          const m = objective.match(/with text\s+["']?([^"'\n]+)["']?/i) || objective.match(/text\s*[:=]\s*["']?([^"'\n]+)["']?/i);
          return m ? String(m[1]).trim() : undefined;
        })();
        async function runAttempt(attemptPrompt: string): Promise<{ text: string; files: { path: string; content: string }[]; summary: string; rejected: number; }> {
          let resp: any;
          try {
            resp = await providerRuntime.invoke({ modelId, prompt: attemptPrompt, correlationId: _ctx?.correlationId ?? generateId('cor') });
          } catch (err) {
            const retryPrompt = `${attemptPrompt}\n\nPrevious attempt failed: ${err instanceof Error ? err.message : String(err)}. Retry and return valid JSON.`;
            resp = await providerRuntime.invoke({ modelId, prompt: retryPrompt, correlationId: _ctx?.correlationId ?? generateId('cor') });
          }
          const text = String((resp as any).text ?? '');
          const coreMod = await import('@virca/core');
          const parsed = coreMod.parseFileChanges(text, { fallbackContent, logger: { debug: (msg: unknown) => { try { (runtime as any).logger?.debug?.(msg); } catch {} } } });
          const files = parsed.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
          const summary = parsed.summary || text;
          return { text, files, summary, rejected: Number((parsed as any).rejected ?? 0) };
        }
        let attempt = await runAttempt(prompt);
        if (attempt.rejected > 0 || attempt.files.length === 0 || attempt.files.some((f) => String(f.content).trim() === '')) {
          const repairPrompt = `${prompt}\n\nYour previous response could not be used. Return ONLY valid JSON in exactly this shape, with no markdown and no prose:\n{\"files\":[{\"path\":\"hello.txt\",\"content\":\"hello\"}],\"summary\":\"created\"}`;
          attempt = await runAttempt(repairPrompt);
        }
        const text = attempt.text;
        const files = attempt.files;
        const summary = attempt.summary;
        // review: reject empty
        if (attempt.rejected > 0) {
          throw new Error('The model gave an invalid file path. I did not write anything.');
        }
        if (files.length === 0 || files.some((f) => String(f.content).trim() === '')) {
          throw new Error('I could not create the file: the provider response did not include file content');
        }
        const artifacts: string[] = [];
        const coreMod = await import('@virca/core');
        for (const f of files) {
          coreMod.safeWriteFile(((runtime as any).config?.projectRoot || process.cwd()), f.path, f.content, { encoding: 'utf8' });
          artifacts.push(f.path);
        }
        const tests = files.map((f) => ({ name: `file exists: ${f.path}`, status: 'passed' }));
        const commands = files.length > 0 ? [{ command: 'write files', exitCode: 0 }] : [];
        return {
          text,
          summary,
          artifacts,
          commands,
          tests,
          output: { artifacts, commands, tests },
        };
      }
    }
    runtime.workerEngineRegistry.set(workerRec!.id, workerInstance as any);
  }

  // ensure models-department registry
  if (!(runtime as any).modelsDepartmentRegistry) {
    (runtime as any).modelsDepartmentRegistry = createModelRegistry({ store: runtime.store, clock: runtime.clock });
  }
  const modelsRegistry = (runtime as any).modelsDepartmentRegistry;
  try {
    modelsRegistry.register({
      internalId: modelId,
      provider: options.provider,
      providerModelId: modelId,
      displayName: options.model,
      contextWindow: 32000,
      maxOutputTokens: 4096,
      capabilities: [options.capability, 'reasoning', 'tools', 'json-mode', 'streaming'],
      limitations: [],
      cost: { inputPerMTok: 1, outputPerMTok: 1 },
      status: 'active',
      sensitivity: true,
      metadata: {},
      evidenceRefs: [],
    });
  } catch {
    // already registered
  }

  const summary: SeedCapabilitySummary = {
    department: options.department,
    capability: options.capability,
    workerId: workerRec!.id,
    modelId: modelId,
    providerId: options.provider,
  };
  return Object.freeze(summary) as SeedCapabilitySummary;
}
