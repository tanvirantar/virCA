import { createFakeProvider } from '@virca/providers';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryStore, createFileStore, createTaskStore } from '@virca/persistence';
import { createAuditLog } from '@virca/audit';
import { VirError, generateId } from '@virca/core';
import { createContractMetadata } from '@virca/contracts';
import { createRuntime, seedOrganization, seedDemoCapability } from '@virca/runtime';
import { createRequestFlow } from '@virca/flow';
import {
  createModelRegistry,
  validateModelRecord,
  selectModel,
  fallback,
  filterCandidates,
  allocateContext,
  buildPrompt,
  renderTemplate,
  adaptPrompt,
  recordVariantOutcome,
  compareVariants,
  decomposeTask,
  assignRoles,
  reconcile,
  decideRecovery,
  createDurableOrchestration,
  readyDurableSubtasks,
  completeDurableOrchestration,
  reconcileDurableOrchestration,
  startDurableOrchestration,
  inspectDurableOrchestration,
  authorizeDurableSubtaskRetry,
  claimReadyDurableSubtasks,
  createDurableWorkerLeaseGuard,
  completeDurableSubtask,
  validateHandoff,
  runDurableOrchestration,
  resumeDurableOrchestration,
  createAgentLoopDurableWorker,
  createAgentLoopDurableCandidateWorker,
  createAgentLoopDurableVerifier,
  createAgentLoopDurableSynthesizer,
} from '../src/index.js';

function baseModel(id: string, pm = id, caps = ['tools'], sens = true, status: 'active' | 'retired' = 'active') {
  return {
    internalId: id, provider: 'p', providerModelId: pm, displayName: id,
    contextWindow: 1000, maxOutputTokens: 100, capabilities: caps, limitations: [],
    cost: { inputPerMTok: 1, outputPerMTok: 1 }, status, sensitivity: sens, metadata: {}, evidenceRefs: [],
  } as any;
}

describe('@virca/models-department', () => {
  it('registry rejects duplicate internalId', () => {
    const store = createMemoryStore();
    const reg = createModelRegistry({ store });
    reg.register(baseModel('m1', 'pm1'));
    assert.throws(() => reg.register(baseModel('m1', 'pm2')), (e: unknown) => e instanceof VirError);
  });

  it('registry rejects duplicate provider pair', () => {
    const store = createMemoryStore();
    const reg = createModelRegistry({ store });
    reg.register(baseModel('m1', 'pm1'));
    assert.throws(() => reg.register(baseModel('m2', 'pm1')), (e: unknown) => e instanceof VirError);
  });

  it('registry rejects invalid record', () => {
    assert.throws(() => validateModelRecord({}), (e: unknown) => e instanceof VirError);
  });

  it('retire hides from selection but keeps record', () => {
    const store = createMemoryStore();
    const reg = createModelRegistry({ store });
    reg.register(baseModel('m1', 'pm1'));
    reg.retire('m1');
    assert.equal(reg.get('m1')?.status, 'retired');
    assert.equal(reg.list({ status: 'active' }).length, 0);
  });

  it('registry writes audit event on state change', () => {
    const store = createMemoryStore();
    const audit = createAuditLog();
    const reg = createModelRegistry({ store, audit });
    reg.register(baseModel('m1', 'pm1'));
    assert.equal(audit.list().length, 1);
  });

  it('registry survives restart with file store', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-models-'));
    const s1 = createFileStore({ dir });
    const r1 = createModelRegistry({ store: s1 });
    r1.register(baseModel('m1', 'pm1'));
    const s2 = createFileStore({ dir });
    const r2 = createModelRegistry({ store: s2 });
    assert.equal(r2.get('m1')?.internalId, 'm1');
  });

  it('selection filters by capability, context and sensitivity', () => {
    const store = createMemoryStore();
    const reg = createModelRegistry({ store });
    reg.register(baseModel('m1', 'pm1', ['tools'], true));
    reg.register(baseModel('m2', 'pm2', ['vision'], true));
    reg.register(baseModel('m3', 'pm3', ['tools'], false));
    const task = { requiredCapabilities: ['tools'], minContextTokens: 500, sensitivity: true };
    const { eligible, rejections } = filterCandidates(reg, task as any);
    assert.equal(eligible.length, 1);
    assert.equal(eligible[0]!.internalId, 'm1');
    assert.ok(rejections.some((r: any) => r.id === 'm2' && r.reasons.some((x: string) => x.includes('missing capabilities'))));
    assert.ok(rejections.some((r: any) => r.id === 'm3' && r.reasons.some((x: string) => x.includes('not approved'))));
  });

  it('selection ranks deterministically', () => {
    const store = createMemoryStore();
    const reg = createModelRegistry({ store });
    reg.register({ ...baseModel('cheap', 'pcheap', ['tools'], true), cost: { inputPerMTok: 1, outputPerMTok: 1 }, contextWindow: 2000 } as any);
    reg.register({ ...baseModel('costly', 'pcostly', ['tools'], true), cost: { inputPerMTok: 5, outputPerMTok: 5 }, contextWindow: 1000 } as any);
    const task = { requiredCapabilities: ['tools'], minContextTokens: 100, sensitivity: false };
    const d1 = selectModel({ task, registry: reg });
    const d2 = selectModel({ task, registry: reg });
    assert.equal(d1.modelId, d2.modelId);
    assert.equal(d1.modelId, 'cheap');
  });

  it('selection reasons name rejections and rankings', () => {
    const store = createMemoryStore();
    const reg = createModelRegistry({ store });
    reg.register(baseModel('m1', 'pm1', ['tools'], true));
    reg.register(baseModel('m2', 'pm2', ['vision'], true));
    const task = { requiredCapabilities: ['tools'], minContextTokens: 100, sensitivity: false };
    const d = selectModel({ task, registry: reg });
    assert.ok(d.reasons.some((r: string) => r.includes('rejected m2')));
    assert.ok(d.reasons.some((r: string) => r.includes('ranked m1')));
  });

  it('fallback proposes next candidate and refuses when empty', () => {
    const store = createMemoryStore();
    const reg = createModelRegistry({ store });
    reg.register(baseModel('m1', 'pm1', ['tools'], true));
    reg.register(baseModel('m2', 'pm2', ['tools'], true));
    const task = { requiredCapabilities: ['tools'], minContextTokens: 100, sensitivity: false };
    const first = selectModel({ task, registry: reg });
    const second = fallback(first.modelId, task as any, reg);
    assert.notEqual(second.modelId, first.modelId);
    assert.throws(() => fallback(second.modelId, { ...task, excludedModels: [first.modelId, second.modelId] } as any, reg), (e: unknown) => e instanceof VirError);
  });

  it('selection evidence is recorded on a department run', async () => {
    const runtime = createRuntime({ config: { profile: 'test', persistence: { driver: 'memory', dir: '' }, logging: { level: 'info' }, limits: { maxTaskConcurrency: 4, maxQueueDepth: 10, defaultTimeoutMs: 30000 }, providers: {}, org: { enabledDepartments: ['Engineering'] } } as any });
    seedOrganization({ runtime, departments: ['Engineering'] });
    seedDemoCapability({ runtime, department: 'Engineering', capability: 'process', worker: 'w', model: 'm', provider: 'fake', providerInstance: createFakeProvider() });
    const flow = createRequestFlow({ runtime });
    const raw = { id: generateId('req'), metadata: createContractMetadata({ correlationId: generateId('cor') as any, createdAt: new Date().toISOString() }), input: { text: 'build a feature' } };
    await flow.submit(raw);
    const evidence = runtime.store.list('evidence') as any[];
    assert.ok(evidence.some((e: any) => e.kind === 'check'));
  });

  it('prompt budget refuses text that cannot fit', () => {
    assert.throws(() => allocateContext({ contextWindow: 20, maxOutputTokens: 5, systemText: 'a'.repeat(100), taskText: 'b' } as any), (e: unknown) => e instanceof VirError);
  });

  it('prompt drops lowest relevance first and keeps system/task', () => {
    const r = buildPrompt({ task: 'task', model: { contextWindow: 40, maxOutputTokens: 10 }, contextItems: [
      { id: 'low', text: 'x'.repeat(80), relevance: 0.1 },
      { id: 'high', text: 'y'.repeat(10), relevance: 0.9 },
    ], store: createMemoryStore() } as any);
    assert.ok(r.includedContextIds.includes('high'));
    assert.ok(r.droppedContextIds.includes('low'));
  });

  it('prompt rejects unknown template and missing var', () => {
    assert.throws(() => renderTemplate('nope', {}), (e: unknown) => e instanceof VirError);
    assert.throws(() => renderTemplate('default', {}), (e: unknown) => e instanceof VirError);
  });

  it('adaptPrompt notes differ per family', () => {
    const openai = adaptPrompt('hello', 'openai');
    const generic = adaptPrompt('hello', 'generic');
    assert.notEqual(openai.notes.join(','), generic.notes.join(','));
  });

  it('prompt returns insufficient evidence verdict', () => {
    const store = createMemoryStore();
    recordVariantOutcome({ variantId: 'v1', modelId: 'm', taskKind: 't', passed: true } as any, store);
    recordVariantOutcome({ variantId: 'v2', modelId: 'm', taskKind: 't', passed: false } as any, store);
    const cmp = compareVariants('v1', 'v2', store);
    assert.equal(cmp.verdict, 'insufficient_evidence');
  });

  it('orchestration rejects duplicate, unknown, self and cycle', () => {
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a' }, { id: 'a' }] } as any), (e: unknown) => e instanceof VirError);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a', dependsOn: ['x'] }] } as any), (e: unknown) => e instanceof VirError);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a', dependsOn: ['a'] }] } as any), (e: unknown) => e instanceof VirError);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }] } as any), (e: unknown) => e instanceof VirError);
  });

  it('rejects oversized or malformed orchestration input before graph construction', () => {
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [] } as any), /between 1 and 512/i);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: Array.from({ length: 513 }, (_, index) => ({ id: 's' + index })) } as any), /between 1 and 512/i);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a', dependsOn: [1] }] } as any), /non-empty strings/i);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a', dependsOn: ['b', 'b'] }, { id: 'b' }] } as any), /duplicate entry/i);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a', role: 'unknown' }] } as any), /unsupported role/i);
    assert.throws(() => decomposeTask({ taskId: 't', subtasks: [{ id: 'a', title: ' ' }] } as any), /title must be/i);
  });

  it('orchestration produces correct topological order', () => {
    const plan = decomposeTask({ taskId: 't', subtasks: [{ id: 'a', dependsOn: [] }, { id: 'b', dependsOn: ['a'] }] } as any);
    assert.deepEqual(plan.order, ['a', 'b']);
  });

  it('orchestration enforces verifier independence', () => {
    const plan = decomposeTask({ taskId: 't', subtasks: [{ id: 'a', requiredCapabilities: ['tools'], role: 'specialist' }] } as any);
    const models = [baseModel('m1', 'pm1', ['tools'], false)];
    assert.throws(() => assignRoles(plan, models), (e: unknown) => e instanceof VirError);
  });

  it('assigns distinct specialist, reviewer and verifier models', () => {
    const plan = decomposeTask({ taskId: 't', subtasks: [{ id: 'a', requiredCapabilities: ['tools'], role: 'specialist' }] } as any);
    const models = [
      baseModel('m1', 'pm1', ['tools'], false),
      baseModel('m2', 'pm2', ['tools'], false),
      baseModel('m3', 'pm3', ['tools'], false),
    ];
    const roles = assignRoles(plan, models).a;
    assert.notEqual(roles.specialist, roles.reviewer);
    assert.notEqual(roles.specialist, roles.verifier);
    assert.notEqual(roles.reviewer, roles.verifier);
    assert.equal(roles.synthesizer, undefined);
  });

  it('assigns a fourth independent model to the synthesizer when available', () => {
    const plan = decomposeTask({ taskId: 't', subtasks: [{ id: 'a', requiredCapabilities: ['tools'] }] } as any);
    const models = [
      baseModel('m1', 'pm1', ['tools'], false),
      baseModel('m2', 'pm2', ['tools'], false),
      baseModel('m3', 'pm3', ['tools'], false),
      baseModel('m4', 'pm4', ['tools'], false),
    ];
    const roles = assignRoles(plan, models).a;
    assert.ok(roles.synthesizer);
    assert.equal(new Set([roles.specialist, roles.reviewer, roles.verifier, roles.synthesizer]).size, 4);
  });

  it('orchestration reconcile skips failed and asks for synthesis on tie', () => {
    const skipped = reconcile({ subtaskId: 'a', candidates: [
      { modelId: 'm1', output: 1, verification: 'failed', confidence: 0.9 },
      { modelId: 'm2', output: 2, verification: 'passed', confidence: 0.8 },
    ] } as any);
    assert.equal(skipped.selected?.modelId, 'm2');
    assert.deepEqual(skipped.rejectedCandidates.map((candidate) => candidate.modelId), ['m1']);
    const tied = reconcile({ subtaskId: 'a', candidates: [
      { modelId: 'm1', output: 1, verification: 'passed', confidence: 0.9 },
      { modelId: 'm2', output: 2, verification: 'passed', confidence: 0.9 },
    ] } as any);
    assert.equal(tied.synthesisRequired, true);
    assert.deepEqual(tied.synthesisCandidates?.map((candidate) => candidate.modelId), ['m1', 'm2']);
    assert.throws(() => reconcile({ subtaskId: 'a', candidates: [
      { modelId: 'm1', output: 'x', verification: 'passed', confidence: 1.1 },
    ] } as any), (error: unknown) => error instanceof VirError);
    assert.throws(() => reconcile({ subtaskId: 'a', candidates: [
      { modelId: 'm1', output: 'x', verification: 'passed', confidence: 0.5 },
      { modelId: 'm1', output: 'y', verification: 'passed', confidence: 0.4 },
    ] } as any), (error: unknown) => error instanceof VirError);
    assert.throws(() => reconcile({ subtaskId: 'a', candidates: [
      { modelId: 'm1', output: 'x', verification: 'passed', confidence: Number.NaN },
    ] } as any), (error: unknown) => error instanceof VirError);
    assert.throws(() => reconcile({ subtaskId: 'a', candidates: [
      { modelId: 'm1', output: 'x', verification: 'failed', confidence: 0.5 },
    ] } as any), (error: unknown) => error instanceof VirError);
  });


  it('persists orchestration parent and dependencies, then restores ready work from durable state', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore(), now: (() => { let n = 1000; return () => n++; })() });
    const plan = decomposeTask({ taskId: 'persisted-plan', subtasks: [
      { id: 'research', title: 'Research', role: 'specialist' },
      { id: 'implement', title: 'Implement', dependsOn: ['research'], role: 'specialist' },
      { id: 'review', title: 'Review', dependsOn: ['implement'], role: 'reviewer' },
    ] });
    const created = createDurableOrchestration({ plan, store: durable, sessionId: 'session-1' });
    assert.equal(durable.children(created.parent.id).length, 3);
    assert.equal(startDurableOrchestration(durable, created.parent.id).status, 'running');
    assert.deepEqual(readyDurableSubtasks(durable, created.parent.id).map((task) => task.metadata?.subtaskId), ['research']);

    const researchId = created.subtaskTaskIds.research!;
    durable.transition(researchId, { status: 'running' });
    durable.transition(researchId, { status: 'completed', result: { notes: 'done' } });
    assert.deepEqual(readyDurableSubtasks(durable, created.parent.id).map((task) => task.metadata?.subtaskId), ['implement']);

    const implementId = created.subtaskTaskIds.implement!;
    durable.transition(implementId, { status: 'running' });
    durable.transition(implementId, { status: 'completed', result: { code: 'done' } });
    assert.deepEqual(readyDurableSubtasks(durable, created.parent.id).map((task) => task.metadata?.subtaskId), ['review']);
    const reviewId = created.subtaskTaskIds.review!;
    durable.transition(reviewId, { status: 'running' });
    durable.transition(reviewId, { status: 'completed', result: { approved: true } });
    const finished = completeDurableOrchestration(durable, created.parent.id, { ok: true });
    assert.equal(finished.status, 'completed');
  });





  it('interrupts in-flight work and resumes only after explicit parent and child review', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'coordinator-resume', subtasks: [
      { id: 'stage-one' }, { id: 'stage-two', dependsOn: ['stage-one'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    const controller = new AbortController();
    const first = await runDurableOrchestration(durable, created.parent.id, async ({ task }) => {
      controller.abort();
      return { subtaskId: String(task.metadata?.subtaskId), output: 'late result', evidenceRefs: [] };
    }, { signal: controller.signal });
    assert.equal(first.reason, 'cancelled');
    assert.equal(first.parent.status, 'interrupted');
    const firstId = created.subtaskTaskIds['stage-one']!;
    assert.equal(durable.get(firstId)?.status, 'interrupted');
    assert.equal(durable.get(created.subtaskTaskIds['stage-two']!)?.status, 'queued');

    durable.authorizeRetry(created.parent.id);
    startDurableOrchestration(durable, created.parent.id);
    authorizeDurableSubtaskRetry(durable, created.parent.id, firstId);
    const resumed = await runDurableOrchestration(durable, created.parent.id, async ({ task }) => ({
      subtaskId: String(task.metadata?.subtaskId), output: 'reviewed retry result', evidenceRefs: [],
    }));
    assert.equal(resumed.reason, 'completed');
    assert.equal(resumed.parent.status, 'completed');
    assert.equal(resumed.completed.length, 2);
  });

  it('persists tool execution evidence and returns its durable references in worker handoff', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const { createEvidenceStore } = await import('@virca/evidence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const evidence = createEvidenceStore({ store: createMemoryStore() });
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('evidence-model', 'evidence-provider', ['tools'], false));
    let calls = 0;
    const provider = {
      invoke: async (request: any) => {
        calls++;
        if (calls === 1) return { modelId: request.modelId, text: '', toolCalls: [{ id: 'inspect-1', name: 'inspect_workspace', arguments: '{}' }] };
        return { modelId: request.modelId, text: 'Workspace inspection completed.' };
      },
    };
    const tools = [{
      name: 'inspect_workspace', description: 'Read-only workspace inspection', parameters: { type: 'object', properties: {} },
      readOnly: true, handler: async () => ({ inspected: true, files: 3 }),
    }];
    const plan = decomposeTask({ taskId: 'worker-evidence', subtasks: [{ id: 'inspect', title: 'Inspect workspace' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const worker = createAgentLoopDurableWorker({ provider, registry, tools, evidenceStore: evidence, maxToolCalls: 2 });
    const result = await runDurableOrchestration(durable, created.parent.id, worker);
    const child = result.completed[0]!;
    const refs = (child.result as any).evidenceRefs as string[];
    const records = evidence.list({ taskId: child.id });
    assert.equal(result.reason, 'completed');
    assert.equal(records.length, 1);
    assert.equal(records[0]!.kind, 'check');
    assert.deepEqual(refs, [records[0]!.id]);
    assert.equal(records[0]!.producedBy, 'agent:evidence-model');
  });


  it('requires an independent verifier before accepting a durable handoff', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'independent-verification', subtasks: [{ id: 'build', title: 'Build feature' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const worker = async ({ task }: any) => ({
      subtaskId: task.metadata.subtaskId,
      output: { modelId: 'producer-model', text: 'Feature built' },
      evidenceRefs: ['artifact-1'],
    });
    const result = await runDurableOrchestration(durable, created.parent.id, worker, {
      requireVerification: true,
      verifier: async () => ({ status: 'passed', verifierId: 'reviewer-model', summary: 'Evidence independently reviewed', evidenceRefs: ['review-1'] }),
    });
    assert.equal(result.reason, 'completed');
    const verification = (result.completed[0]!.result as any).verification;
    assert.equal(verification.verifierId, 'reviewer-model');
    assert.deepEqual(verification.evidenceRefs, ['review-1']);
  });

  it('rejects failed, inconclusive, or self-verification and preserves the failed task state', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'verification-failure', subtasks: [{ id: 'change', title: 'Make change' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const worker = async ({ task }: any) => ({
      subtaskId: task.metadata.subtaskId,
      output: { modelId: 'same-model', text: 'Done' },
      evidenceRefs: [],
    });
    const sameModel = await runDurableOrchestration(durable, created.parent.id, worker, {
      verifier: async () => ({ status: 'passed', verifierId: 'same-model', summary: 'self review' }),
    });
    assert.equal(sameModel.reason, 'failed');
    assert.match(sameModel.failed[0]!.error!.message, /independent verifier/);
    assert.equal(sameModel.parent.status, 'failed');

    const otherStore = createTaskStore({ store: createMemoryStore() });
    const second = createDurableOrchestration({ plan, store: otherStore });
    const inconclusive = await runDurableOrchestration(otherStore, second.parent.id, worker, {
      requireVerification: true,
      verifier: async () => ({ status: 'inconclusive', verifierId: 'other-model', summary: 'insufficient evidence' }),
    });
    assert.equal(inconclusive.reason, 'failed');
    assert.match(inconclusive.failed[0]!.error!.message, /did not pass/);
  });

  it('fails closed when independent verification is required but no verifier is configured', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'missing-verifier', subtasks: [{ id: 'task' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    await assert.rejects(
      runDurableOrchestration(durable, created.parent.id, async () => ({ subtaskId: 'task', output: 'done', evidenceRefs: [] }), { requireVerification: true }),
      /required independent verification/,
    );
    assert.equal(durable.get(created.parent.id)!.status, 'queued');
  });


  it('runs an independent model verifier with a read-only tool surface', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('producer', 'provider-producer', ['tools'], false));
    registry.register(baseModel('reviewer', 'provider-reviewer', ['tools'], false));
    const plan = decomposeTask({ taskId: 'model-verifier', subtasks: [{ id: 'inspect', title: 'Inspect implementation' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const task = claimReadyDurableSubtasks(durable, created.parent.id, 1)[0]!;
    let invokedModel = '';
    let requestTools: any[] = [];
    let reviewerPrompt = '';
    const evidenceBackingStore = createMemoryStore();
    const { createEvidenceStore } = await import('@virca/evidence');
    createEvidenceStore({ store: evidenceBackingStore }).record({ taskId: task.id, kind: 'check', summary: 'Inspected expected workspace files', reference: 'tool:read_workspace', producedBy: 'agent:producer' });
    const provider = {
      invoke: async (request: any) => {
        invokedModel = request.modelId;
        requestTools = request.tools ?? [];
        reviewerPrompt = JSON.stringify(request.messages ?? request.prompt);
        return { modelId: request.modelId, text: JSON.stringify({ status: 'passed', summary: 'Evidence supports the implementation result.' }) };
      },
    };
    const verifier = createAgentLoopDurableVerifier({
      provider,
      registry,
      roleAssignments: { inspect: { specialist: 'producer', reviewer: 'reviewer', verifier: 'reviewer', synthesizer: 'producer' } },
      tools: [
        { name: 'read_workspace', description: 'Read workspace', parameters: {}, readOnly: true, handler: async () => 'read' },
        { name: 'write_workspace', description: 'Write workspace', parameters: {}, needsPermission: true, handler: async () => 'write' },
      ] as any,
      evidenceRecordStore: evidenceBackingStore,
    });
    const result = await verifier({
      parentTaskId: created.parent.id,
      task,
      handoff: { subtaskId: 'inspect', output: { modelId: 'producer', text: 'Completed' }, evidenceRefs: ['evidence-1'] },
    });
    assert.equal(invokedModel, 'reviewer');
    assert.equal(result.status, 'passed');
    assert.equal(result.verifierId, 'reviewer');
    assert.equal(result.evidenceRefs?.length, 1);
    const reviewEvidence = createEvidenceStore({ store: evidenceBackingStore }).list({ taskId: task.id });
    assert.equal(reviewEvidence.filter((record) => record.kind === 'review').length, 1);
    assert.deepEqual(requestTools.map((tool) => tool.name), ['read_workspace']);
    assert.match(reviewerPrompt, /Inspected expected workspace files/);
  });

  it('synthesizes tied candidates with a distinct read-only model and never self-certifies', async () => {
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('candidate-a', 'provider-a', ['tools'], false));
    registry.register(baseModel('candidate-b', 'provider-b', ['tools'], false));
    registry.register(baseModel('synthesizer', 'provider-synth', ['tools'], false));
    let invokedModel = '';
    let invokedTools: any[] = [];
    const provider = {
      invoke: async (request: any) => {
        invokedModel = request.modelId;
        invokedTools = request.tools ?? [];
        return { modelId: request.modelId, text: JSON.stringify({
          output: { decision: 'combined', reasons: ['reason-a', 'reason-b'] },
          confidence: 0.82,
          rationale: 'Both candidates agree on the underlying evidence.',
        }) };
      },
    };
    const synthesize = createAgentLoopDurableSynthesizer({ provider, registry });
    const result = await synthesize({
      subtaskId: 'resolve-conflict',
      objective: 'Combine the two independently reviewed findings',
      candidates: [
        { modelId: 'candidate-a', output: { finding: 'A' }, verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-b', output: { finding: 'B' }, verification: 'passed', confidence: 0.9 },
      ],
    });
    assert.equal(invokedModel, 'synthesizer');
    assert.deepEqual(invokedTools, []);
    assert.equal(result.modelId, 'synthesizer');
    assert.deepEqual(result.sourceModelIds, ['candidate-a', 'candidate-b']);
    assert.equal(result.verification, 'inconclusive');
    assert.equal(result.confidence, 0.82);
    assert.deepEqual(result.output, { decision: 'combined', reasons: ['reason-a', 'reason-b'] });
  });

  it('rejects synthesis without a tie or with a candidate model assigned as synthesizer', async () => {
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('candidate-a', 'provider-a', ['tools'], false));
    registry.register(baseModel('candidate-b', 'provider-b', ['tools'], false));
    const provider = { invoke: async () => ({ text: '{"output":"x","confidence":0.5,"rationale":"ok"}' }) };
    const synthesize = createAgentLoopDurableSynthesizer({ provider, registry });
    await assert.rejects(synthesize({
      subtaskId: 'no-tie', objective: 'Resolve', candidates: [
        { modelId: 'candidate-a', output: 'A', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-b', output: 'B', verification: 'passed', confidence: 0.8 },
      ],
    }), /only valid when top-ranked candidates are tied/);
    const assigned = createAgentLoopDurableSynthesizer({
      provider, registry,
      roleAssignments: { conflict: { specialist: 'candidate-a', reviewer: 'candidate-b', verifier: 'candidate-b', synthesizer: 'candidate-a' } },
    });
    await assert.rejects(assigned({
      subtaskId: 'conflict', objective: 'Resolve', candidates: [
        { modelId: 'candidate-a', output: 'A', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-b', output: 'B', verification: 'passed', confidence: 0.9 },
      ],
    }), /must be independent/);
  });

  it('adapts the core agent loop into a model-selected durable worker', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('worker-model', 'provider-worker', ['tools'], false));
    let invokedModel = '';
    const provider = {
      invoke: async (request: any) => {
        invokedModel = request.modelId;
        return { modelId: request.modelId, text: 'Subtask completed successfully.' };
      },
    };
    const plan = decomposeTask({ taskId: 'agent-loop-worker', subtasks: [
      { id: 'implement', title: 'Implement the requested feature', requiredCapabilities: ['tools'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    const worker = createAgentLoopDurableWorker({ provider, registry, maxToolCalls: 4, contextBudgetTokens: 640, contextKeepLast: 3 });
    assert.throws(() => createAgentLoopDurableWorker({ provider, registry, maxToolCalls: 1.5 }), /maxToolCalls/);
    assert.throws(() => createAgentLoopDurableWorker({ provider, registry, contextBudgetTokens: 10.5 }), /contextBudgetTokens/);
    assert.throws(() => createAgentLoopDurableWorker({ provider, registry, contextKeepLast: 0 }), /contextKeepLast/);
    const result = await runDurableOrchestration(durable, created.parent.id, worker);
    assert.equal(invokedModel, 'worker-model');
    assert.equal(result.reason, 'completed');
    assert.equal(result.parent.status, 'completed');
    assert.equal((result.completed[0]!.result as any).output.modelId, 'worker-model');
    assert.match((result.completed[0]!.result as any).output.text, /Subtask completed successfully/);
  });

  it('runs durable workers, persists outputs, and completes the parent automatically', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'coordinator-success', subtasks: [
      { id: 'gather', title: 'Gather' },
      { id: 'write', title: 'Write', dependsOn: ['gather'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    const seen: string[] = [];
    const result = await runDurableOrchestration(durable, created.parent.id, async ({ task }) => {
      const subtaskId = String(task.metadata?.subtaskId);
      seen.push(subtaskId);
      return { subtaskId, output: { finished: subtaskId }, evidenceRefs: [] };
    });
    assert.deepEqual(seen, ['gather', 'write']);
    assert.equal(result.reason, 'completed');
    assert.equal(result.parent.status, 'completed');
    assert.equal(result.completed.length, 2);
  });

  it('integrates candidate reconciliation, tied synthesis and mandatory independent verification', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'candidate-pipeline', subtasks: [{ id: 'resolve', title: 'Resolve competing findings' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    let synthesized = false;
    let verifiedOutput: any;
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async ({ task }) => ({
        candidates: [
          { modelId: 'candidate-a', output: { answer: 'A' }, verification: 'passed', confidence: 0.9 },
          { modelId: 'candidate-b', output: { answer: 'B' }, verification: 'passed', confidence: 0.9 },
        ],
        evidenceRefs: ['candidate-evidence'],
      }),
      synthesizer: async ({ subtaskId, candidates }) => {
        synthesized = true;
        assert.equal(subtaskId, 'resolve');
        assert.equal(candidates.length, 2);
        return {
          subtaskId, modelId: 'independent-synthesizer',
          output: { answer: 'combined' }, sourceModelIds: ['candidate-a', 'candidate-b'],
          confidence: 0.88, verification: 'inconclusive', evidenceRefs: ['synthesis-evidence'],
        };
      },
      requireVerification: true,
      verifier: async ({ handoff }) => {
        verifiedOutput = handoff.output;
        return { status: 'passed', verifierId: 'independent-verifier', summary: 'Synthesized output independently verified' };
      },
    });
    assert.equal(synthesized, true);
    assert.equal(result.reason, 'completed');
    assert.equal(result.parent.status, 'completed');
    assert.deepEqual((result.completed[0]!.result as any).evidenceRefs, ['candidate-evidence', 'synthesis-evidence']);
    assert.deepEqual(verifiedOutput.synthesis.sourceModelIds, ['candidate-a', 'candidate-b']);
    assert.equal((result.completed[0]!.result as any).verification.verifierId, 'independent-verifier');
  });

  it('does not synthesize when reconciliation has a unique top candidate', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'candidate-no-tie', subtasks: [{ id: 'select' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    let synthesized = false;
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async () => ({ candidates: [
        { modelId: 'candidate-a', output: 'best', verification: 'passed', confidence: 0.95 },
        { modelId: 'candidate-b', output: 'other', verification: 'passed', confidence: 0.7 },
      ] }),
      synthesizer: async () => { synthesized = true; throw new Error('must not synthesize'); },
      verifier: async () => ({ status: 'passed', verifierId: 'reviewer', summary: 'Selected candidate verified' }),
    });
    assert.equal(synthesized, false);
    assert.equal(result.reason, 'completed');
    assert.equal((result.completed[0]!.result as any).output.modelId, 'candidate-a');
  });

  it('records worker failure and cancels undispatched dependents without retrying', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'coordinator-failure', subtasks: [
      { id: 'first', title: 'First' },
      { id: 'second', title: 'Second', dependsOn: ['first'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    let calls = 0;
    const result = await runDurableOrchestration(durable, created.parent.id, async () => {
      calls++;
      throw new Error('worker unavailable');
    });
    assert.equal(calls, 1);
    assert.equal(result.reason, 'failed');
    assert.equal(result.parent.status, 'failed');
    assert.equal(result.failed.length, 1);
    assert.equal(result.cancelled.length, 0);
    assert.equal(durable.get(created.subtaskTaskIds.second!)?.status, 'queued');
  });

  it('leaves the parent running when the coordinator dispatch limit is reached', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'coordinator-limit', subtasks: [
      { id: 'one' }, { id: 'two' },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, async ({ task }) => ({
      subtaskId: String(task.metadata?.subtaskId), output: 'ok', evidenceRefs: [],
    }), { maxSubtasks: 1 });
    assert.equal(result.reason, 'limit');
    assert.equal(result.parent.status, 'running');
    assert.equal(result.completed.length, 1);
  });

  it('claims ready workers and persists validated result handoffs before unlocking dependents', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore(), now: (() => { let n = 5000; return () => n++; })() });
    const plan = decomposeTask({ taskId: 'worker-handoff', subtasks: [
      { id: 'alpha', title: 'Alpha' },
      { id: 'beta', title: 'Beta' },
      { id: 'final', title: 'Final synthesis', dependsOn: ['alpha', 'beta'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const claimed = claimReadyDurableSubtasks(durable, created.parent.id, 1);
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0]!.status, 'running');
    assert.equal(readyDurableSubtasks(durable, created.parent.id).length, 1);
    const alphaId = created.subtaskTaskIds.alpha!;
    assert.throws(() => completeDurableSubtask(durable, created.parent.id, alphaId, {
      subtaskId: 'wrong-task', output: { summary: 'bad' }, evidenceRefs: [],
    }), (err: unknown) => err instanceof VirError);
    const alpha = completeDurableSubtask(durable, created.parent.id, alphaId, {
      subtaskId: 'alpha', output: { summary: 'alpha complete' }, evidenceRefs: ['evidence-alpha'],
    });
    assert.equal(alpha.status, 'completed');
    assert.deepEqual(alpha.result, {
      output: { summary: 'alpha complete' }, evidenceRefs: ['evidence-alpha'], subtaskId: 'alpha',
    });
    const nextClaim = claimReadyDurableSubtasks(durable, created.parent.id, 5);
    assert.equal(nextClaim.length, 1);
    assert.equal(nextClaim[0]!.metadata?.subtaskId, 'beta');
    completeDurableSubtask(durable, created.parent.id, nextClaim[0]!.id, {
      subtaskId: 'beta', output: { summary: 'beta complete' }, evidenceRefs: [],
    });
    assert.deepEqual(readyDurableSubtasks(durable, created.parent.id).map((task) => task.metadata?.subtaskId), ['final']);
  });

  it('inspects durable orchestration recovery and requires reviewed retry before redispatch', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore(), now: (() => { let n = 3000; return () => n++; })() });
    const plan = decomposeTask({ taskId: 'recovery-plan', subtasks: [
      { id: 'prepare', title: 'Prepare' },
      { id: 'build', title: 'Build', dependsOn: ['prepare'] },
      { id: 'verify', title: 'Verify', dependsOn: ['build'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    assert.equal(readyDurableSubtasks(durable, created.parent.id).length, 0);
    startDurableOrchestration(durable, created.parent.id);
    const prepareId = created.subtaskTaskIds.prepare!;
    durable.transition(prepareId, { status: 'running' });
    durable.transition(prepareId, { status: 'completed', result: { ok: true } });
    const buildId = created.subtaskTaskIds.build!;
    durable.transition(buildId, { status: 'running' });
    durable.transition(buildId, { status: 'failed', error: { message: 'worker crashed', retryable: true } });

    let status = inspectDurableOrchestration(durable, created.parent.id);
    assert.equal(status.failed.length, 1);
    assert.equal(status.blocked.length, 1);
    assert.equal(status.ready.length, 0);
    assert.equal(status.canComplete, false);
    assert.throws(() => durable.transition(buildId, { status: 'running' }),
      (err: unknown) => err instanceof VirError && err.code === 'INVALID_TRANSITION');

    const requeued = authorizeDurableSubtaskRetry(durable, created.parent.id, buildId);
    assert.equal(requeued.status, 'queued');
    status = inspectDurableOrchestration(durable, created.parent.id);
    assert.deepEqual(status.ready.map((task) => task.metadata?.subtaskId), ['build']);
    assert.throws(() => authorizeDurableSubtaskRetry(durable, created.parent.id, created.subtaskTaskIds.verify!),
      (err: unknown) => err instanceof VirError);
    durable.transition(buildId, { status: 'running' });
    durable.transition(buildId, { status: 'completed', result: { code: 'done' } });
    assert.deepEqual(readyDurableSubtasks(durable, created.parent.id).map((task) => task.metadata?.subtaskId), ['verify']);
  });

  it('does not authorize retry for a subtask whose prerequisites are incomplete', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'blocked-retry', subtasks: [
      { id: 'first' },
      { id: 'second', dependsOn: ['first'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const secondId = created.subtaskTaskIds.second!;
    durable.transition(secondId, { status: 'running' });
    durable.transition(secondId, { status: 'interrupted' });
    assert.throws(() => authorizeDurableSubtaskRetry(durable, created.parent.id, secondId),
      (err: unknown) => err instanceof VirError);
  });

  it('orchestration applies recovery rules', () => {
    assert.equal(decideRecovery({ failureKind: 'provider', attempts: 0, alternativesAvailable: true } as any).action, 'retry_same');
    assert.equal(decideRecovery({ failureKind: 'provider', attempts: 1, alternativesAvailable: true } as any).action, 'replace_model');
    assert.equal(decideRecovery({ failureKind: 'provider', attempts: 2, alternativesAvailable: false } as any).action, 'abort');
    assert.equal(decideRecovery({ failureKind: 'validation', attempts: 0, alternativesAvailable: false } as any).action, 'replan');
    assert.equal(decideRecovery({ failureKind: 'unknown', attempts: 0, alternativesAvailable: false } as any).action, 'abort');
  });

  it('keeps every equally ranked top candidate for independent synthesis', () => {
    const result = reconcile({
      subtaskId: 'three-way-tie',
      candidates: [
        { modelId: 'candidate-a', output: 'A', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-b', output: 'B', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-c', output: 'C', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-d', output: 'D', verification: 'passed', confidence: 0.8 },
      ],
    });
    assert.equal(result.synthesisRequired, true);
    assert.deepEqual(result.synthesisCandidates?.map((candidate) => candidate.modelId), [
      'candidate-a', 'candidate-b', 'candidate-c',
    ]);
  });


  it('rejects a final verifier that participated as any candidate, including an unselected one', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'candidate-verifier-independence', subtasks: [{ id: 'select' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async () => ({ candidates: [
        { modelId: 'candidate-a', output: 'best', verification: 'passed', confidence: 0.95 },
        { modelId: 'candidate-b', output: 'other', verification: 'passed', confidence: 0.7 },
      ] }),
      verifier: async () => ({ status: 'passed', verifierId: 'candidate-b', summary: 'Incorrectly reused candidate model' }),
    });
    assert.equal(result.reason, 'failed');
    assert.equal(result.parent.status, 'failed');
    assert.match(result.failed[0]?.error?.message ?? '', /every candidate model/);
  });


  it('rejects a synthesizer that matches a non-winning candidate model', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'candidate-synthesizer-independence', subtasks: [{ id: 'resolve' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async () => ({ candidates: [
        { modelId: 'candidate-a', output: 'A', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-b', output: 'B', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-c', output: 'C', verification: 'passed', confidence: 0.7 },
      ] }),
      synthesizer: async ({ subtaskId }) => ({
        subtaskId, modelId: 'candidate-c', output: 'combined',
        sourceModelIds: ['candidate-a', 'candidate-b'], confidence: 0.8,
        verification: 'inconclusive', evidenceRefs: [],
      }),
      verifier: async () => ({ status: 'passed', verifierId: 'independent-verifier', summary: 'Verified' }),
    });
    assert.equal(result.reason, 'failed');
    assert.match(result.failed[0]?.error?.message ?? '', /invalid identity, provenance/);
  });


  it('rejects malformed evidence references from candidate collection', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'candidate-evidence-validation', subtasks: [{ id: 'collect' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async () => ({
        candidates: [{ modelId: 'candidate-a', output: 'A', verification: 'passed', confidence: 0.9 }],
        evidenceRefs: [{ id: 'not-a-reference-string' }] as any,
      }),
      verifier: async () => ({ status: 'passed', verifierId: 'independent-verifier', summary: 'Verified' }),
    });
    assert.equal(result.reason, 'failed');
    assert.match(result.failed[0]?.error?.message ?? '', /evidenceRefs must contain only non-blank strings/);
  });


  it('prevents the model-backed verifier from selecting any candidate model', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'candidate-verifier-selection', subtasks: [{ id: 'select', title: 'Select candidate' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('candidate-a', 'provider-a', ['tools'], false));
    registry.register(baseModel('candidate-b', 'provider-b', ['tools'], false));
    let providerCalls = 0;
    const verifier = createAgentLoopDurableVerifier({
      provider: { invoke: async () => { providerCalls++; return { text: '{"status":"passed","summary":"verified"}' }; } },
      registry,
      roleAssignments: { select: { specialist: 'candidate-a', reviewer: 'candidate-b', verifier: 'candidate-b' } },
    });
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async () => ({ candidates: [
        { modelId: 'candidate-a', output: 'best', verification: 'passed', confidence: 0.95 },
        { modelId: 'candidate-b', output: 'other', verification: 'passed', confidence: 0.7 },
      ] }),
      verifier,
    });
    assert.equal(result.reason, 'failed');
    assert.equal(providerCalls, 0);
    assert.match(result.failed[0]?.error?.message ?? '', /differ from every excluded producer or candidate model/);
  });


  it('rejects non-canonical synthesizer IDs before role-separation checks', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'candidate-canonical-synth-id', subtasks: [{ id: 'resolve', title: 'Resolve' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async () => ({ candidates: [
        { modelId: 'candidate-a', output: 'A', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-b', output: 'B', verification: 'passed', confidence: 0.9 },
        { modelId: 'candidate-c', output: 'C', verification: 'passed', confidence: 0.7 },
      ] }),
      synthesizer: async ({ subtaskId }) => ({
        subtaskId, modelId: ' candidate-c ', output: 'combined',
        sourceModelIds: ['candidate-a', 'candidate-b'], confidence: 0.8,
        verification: 'inconclusive', evidenceRefs: [],
      }),
      verifier: async () => ({ status: 'passed', verifierId: 'independent-verifier', summary: 'Verified' }),
    });
    assert.equal(result.reason, 'failed');
    assert.match(result.failed[0]?.error?.message ?? '', /invalid identity, provenance/);
  });


  it('rejects non-string and blank handoff evidence references', () => {
    assert.throws(() => validateHandoff({
      subtaskId: 'strict-evidence', output: 'result', evidenceRefs: [{ id: 'fake' }],
    }), /evidenceRefs must be an array of non-blank strings/);
    assert.throws(() => validateHandoff({
      subtaskId: 'strict-evidence', output: 'result', evidenceRefs: ['   '],
    }), /evidenceRefs must be an array of non-blank strings/);
    assert.throws(() => validateHandoff({
      subtaskId: 'strict-evidence', output: 'result', evidenceRefs: [],
      verification: { status: 'passed', verifierId: 'reviewer', summary: 'ok', evidenceRefs: [null] },
    }), /verification evidenceRefs must be an array of non-blank strings/);
  });


  it('collects independent read-only candidates and marks every result inconclusive', async () => {
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('candidate-one', 'provider-one', ['tools'], false));
    registry.register(baseModel('candidate-two', 'provider-two', ['tools'], false));
    const invoked: string[] = [];
    const toolNamesByModel: Record<string, string[]> = {};
    const provider = {
      invoke: async (request: any) => {
        invoked.push(request.modelId);
        toolNamesByModel[request.modelId] = (request.tools ?? []).map((tool: any) => tool.name);
        return { modelId: request.modelId, text: 'Finding from ' + request.modelId };
      },
    };
    const collect = createAgentLoopDurableCandidateWorker({
      provider, registry, modelIds: ['candidate-one', 'candidate-two'],
      tools: [
        { name: 'inspect', description: 'Read-only inspect', parameters: {}, readOnly: true, handler: async () => 'ok' },
        { name: 'modify', description: 'Mutating tool', parameters: {}, needsPermission: true, handler: async () => 'changed' },
      ] as any,
    });
    const batch = await collect({
      parentTaskId: 'candidate-parent',
      task: { id: 'candidate-task', title: 'Compare findings', input: '', metadata: { subtaskId: 'compare' } } as any,
    });
    assert.deepEqual(invoked.sort(), ['candidate-one', 'candidate-two']);
    assert.deepEqual(toolNamesByModel['candidate-one'], ['inspect']);
    assert.deepEqual(toolNamesByModel['candidate-two'], ['inspect']);
    assert.equal(batch.candidates.length, 2);
    assert.ok(batch.candidates.every((candidate) => candidate.verification === 'inconclusive'));
    assert.ok(batch.candidates.every((candidate) => candidate.confidence === 0.5));
    assert.deepEqual(batch.candidates.map((candidate) => candidate.output).sort(), [
      'Finding from candidate-one', 'Finding from candidate-two',
    ]);
  });

  it('rejects duplicate or unavailable candidate model assignments', () => {
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('candidate-one', 'provider-one', ['tools'], false));
    assert.throws(() => createAgentLoopDurableCandidateWorker({
      provider: { invoke: async () => ({ text: 'ok' }) }, registry, modelIds: ['candidate-one', ' candidate-one '],
    }), /at least two distinct/);
    assert.throws(() => createAgentLoopDurableCandidateWorker({
      provider: { invoke: async () => ({ text: 'ok' }) }, registry, modelIds: ['candidate-one', 'missing'],
    }), /unavailable or inactive/);
    assert.throws(() => createAgentLoopDurableCandidateWorker({
      provider: { invoke: async () => ({ text: 'ok' }) }, registry, modelIds: ['candidate-one', 'candidate-two'], contextBudgetTokens: 4.5,
    }), /contextBudgetTokens/);
  });


  it('cancels sibling candidate agents when one candidate fails', async () => {
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('candidate-fails', 'provider-fails', ['tools'], false));
    registry.register(baseModel('candidate-waits', 'provider-waits', ['tools'], false));
    let siblingAborted = false;
    const provider = {
      invoke: async (request: any, signal?: AbortSignal) => {
        if (request.modelId === 'candidate-fails') throw new Error('provider unavailable');
        return await new Promise((_resolve, reject) => {
          if (signal?.aborted) {
            siblingAborted = true;
            reject(new Error('aborted'));
            return;
          }
          signal?.addEventListener('abort', () => {
            siblingAborted = true;
            reject(new Error('aborted'));
          }, { once: true });
        });
      },
    };
    const collect = createAgentLoopDurableCandidateWorker({
      provider, registry, modelIds: ['candidate-fails', 'candidate-waits'],
    });
    await assert.rejects(() => collect({
      parentTaskId: 'parent', task: { id: 'task', title: 'Test cancellation', input: '' } as any,
    }), /did not complete/);
    assert.equal(siblingAborted, true);
  });

  it('enforces candidate batch limits for injected candidate workers', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'injected-candidate-limit', subtasks: [{ id: 'collect' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const candidates = Array.from({ length: 5 }, (_, index) => ({
      modelId: 'candidate-' + index, output: 'result-' + index,
      verification: 'passed' as const, confidence: 0.5,
    }));
    const result = await runDurableOrchestration(durable, created.parent.id, undefined, {
      candidateWorker: async () => ({ candidates }),
      verifier: async () => ({ status: 'passed', verifierId: 'independent', summary: 'Verified' }),
    });
    assert.equal(result.reason, 'failed');
    assert.match(result.failed[0]?.error?.message ?? '', /candidate count exceeds maxCandidates \(4\)/);
  });

  it('validates candidate fan-out limits before provider calls', () => {
    const registry = createModelRegistry({ store: createMemoryStore() });
    for (let i = 1; i <= 5; i++) registry.register(baseModel('candidate-' + i, 'provider-' + i, ['tools'], false));
    const provider = { invoke: async () => ({ text: 'ok' }) };
    assert.throws(() => createAgentLoopDurableCandidateWorker({
      provider, registry,
      modelIds: ['candidate-1', 'candidate-2', 'candidate-3', 'candidate-4', 'candidate-5'],
    }), /exceeds maxCandidates \(4\)/);
    assert.throws(() => createAgentLoopDurableCandidateWorker({
      provider, registry, modelIds: ['candidate-1', 'candidate-2'], maxCandidates: 1,
    }), /maxCandidates must be a safe integer of at least 2/);
    assert.throws(() => createAgentLoopDurableCandidateWorker({
      provider, registry, modelIds: ['candidate-1', 'candidate-2'], maxCandidates: 1.5,
    }), /maxCandidates must be a safe integer of at least 2/);
  });

  it('validates candidate tool-call limits', () => {
    const registry = createModelRegistry({ store: createMemoryStore() });
    registry.register(baseModel('candidate-one', 'provider-one', ['tools'], false));
    registry.register(baseModel('candidate-two', 'provider-two', ['tools'], false));
    assert.throws(() => createAgentLoopDurableCandidateWorker({
      provider: { invoke: async () => ({ text: 'ok' }) },
      registry, modelIds: ['candidate-one', 'candidate-two'], maxToolCalls: -1,
    }), /maxToolCalls must be a non-negative safe integer/);
  });

  it('executes independent durable subtasks concurrently and unlocks dependents in later waves', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'parallel-worker-pool', subtasks: [
      { id: 'parallel-a' }, { id: 'parallel-b' }, { id: 'after-a', dependsOn: ['parallel-a'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    let active = 0;
    let peak = 0;
    const started: string[] = [];
    const result = await runDurableOrchestration(durable, created.parent.id, async ({ task, signal }) => {
      active++;
      peak = Math.max(peak, active);
      started.push(String(task.metadata?.subtaskId));
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(signal.aborted, false);
      active--;
      return { subtaskId: String(task.metadata?.subtaskId), output: 'parallel result', evidenceRefs: [] };
    }, { concurrency: 2, workerId: 'pool-test', leaseTtlMs: 5000 });
    assert.equal(peak, 2);
    assert.deepEqual(new Set(started), new Set(['parallel-a', 'parallel-b', 'after-a']));
    assert.equal(result.reason, 'completed');
    assert.equal(result.completed.length, 3);
    assert.equal(result.parent.status, 'completed');
  });


  it('resumes an interrupted orchestration only with an explicit child retry allow-list', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({
      taskId: 'reviewed-parent-resume',
      subtasks: [{ id: 'base' }, { id: 'dependent', dependsOn: ['base'] }],
    });
    const created = createDurableOrchestration({ plan, store: durable });
    const running = startDurableOrchestration(durable, created.parent.id);
    const claimed = claimReadyDurableSubtasks(durable, running.id, 1)[0]!;
    durable.transition(claimed.id, { status: 'interrupted', expectedRevision: claimed.revision, reason: 'simulated process crash' });
    const currentParent = durable.get(running.id)!;
    durable.transition(currentParent.id, { status: 'interrupted', expectedRevision: currentParent.revision, reason: 'simulated process crash' });

    const resumed = resumeDurableOrchestration(durable, running.id, [claimed.id]);
    assert.equal(resumed.parent.status, 'running');
    assert.equal(resumed.requeuedChildren.length, 1);
    assert.equal(resumed.requeuedChildren[0]?.status, 'queued');
    assert.equal(readyDurableSubtasks(durable, running.id)[0]?.id, claimed.id);
  });

  it('refuses downstream child retry until its prerequisite is completed', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({
      taskId: 'dependency-review-gate',
      subtasks: [{ id: 'base' }, { id: 'dependent', dependsOn: ['base'] }],
    });
    const created = createDurableOrchestration({ plan, store: durable });
    const running = startDurableOrchestration(durable, created.parent.id);
    const dependent = durable.children(running.id).find((task) => task.metadata?.subtaskId === 'dependent')!;
    durable.transition(dependent.id, { status: 'running' });
    const currentDependent = durable.get(dependent.id)!;
    durable.transition(dependent.id, { status: 'failed', expectedRevision: currentDependent.revision, error: { message: 'worker failed' } });
    const parent = durable.get(running.id)!;
    durable.transition(parent.id, { status: 'failed', expectedRevision: parent.revision, error: { message: 'child failed' } });

    assert.throws(() => resumeDurableOrchestration(durable, running.id, [dependent.id]), /prerequisite is completed/);
    assert.equal(durable.get(running.id)?.status, 'failed');
    assert.equal(durable.get(dependent.id)?.status, 'failed');
  });

  it('runs durable subtasks under an exclusive renewable worker lease', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const backing = createMemoryStore();
    const durable = createTaskStore({ store: backing });
    const competing = createTaskStore({ store: backing });
    const plan = decomposeTask({ taskId: 'leased-orchestration', subtasks: [{ id: 'exclusive' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    let observedWorker = '';
    let observedToken = '';
    const result = await runDurableOrchestration(durable, created.parent.id, async ({ task, signal }) => {
      assert.equal(signal.aborted, false);
      assert.equal(task.status, 'running');
      assert.ok(task.executionLease);
      observedWorker = task.executionLease!.workerId;
      observedToken = task.executionLease!.token;
      assert.throws(() => competing.claimExecutionLease(task.id, 'competing-worker', 1000),
        (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_HELD');
      return { subtaskId: String(task.metadata?.subtaskId), output: 'lease-fenced result', evidenceRefs: [] };
    }, { workerId: 'integration-worker', leaseTtlMs: 3000 });
    assert.equal(observedWorker, 'integration-worker');
    assert.ok(observedToken);
    assert.equal(result.reason, 'completed');
    assert.equal(result.completed[0]!.status, 'completed');
    assert.equal(result.completed[0]!.executionLease, undefined);
  });

  it('does not let a stale worker interrupt a reassigned task', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    let time = 100;
    const backing = createMemoryStore();
    const durable = createTaskStore({ store: backing, now: () => time });
    const recovery = createTaskStore({ store: backing, now: () => time });
    const plan = decomposeTask({ taskId: 'lease-takeover', subtasks: [{ id: 'reassign' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, async ({ task }) => {
      time = 1200;
      assert.equal(recovery.reapExpiredExecutionLeases().length, 1);
      const queued = recovery.authorizeRetry(task.id);
      const reassigned = recovery.startWithExecutionLease(task.id, 'replacement-worker', 5000, queued.revision);
      assert.equal(reassigned.status, 'running');
      return { subtaskId: String(task.metadata?.subtaskId), output: 'stale result', evidenceRefs: [] };
    }, { workerId: 'original-worker', leaseTtlMs: 1000 });
    const current = durable.get(created.subtaskTaskIds['reassign']!)!;
    assert.equal(result.reason, 'interrupted');
    assert.equal(current.status, 'running');
    assert.equal(current.executionLease?.workerId, 'replacement-worker');
  });

  it('renews a running worker lease before a long task reaches expiry', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    let time = 100;
    const durable = createTaskStore({ store: createMemoryStore(), now: () => time });
    const plan = decomposeTask({ taskId: 'heartbeat-renewal', subtasks: [{ id: 'slow-worker' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, async ({ task }) => {
      assert.ok(task.executionLease);
      time = 900;
      await new Promise((resolve) => setTimeout(resolve, 320));
      time = 1200; // beyond the original expiry, but within the renewed lease
      return { subtaskId: String(task.metadata?.subtaskId), output: 'heartbeat kept ownership', evidenceRefs: [] };
    }, { workerId: 'heartbeat-worker', leaseTtlMs: 1000 });
    assert.equal(result.reason, 'completed');
    assert.equal(result.completed[0]!.status, 'completed');
  });

  it('refuses parent completion until every child has completed successfully', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'parent-completion-guard', subtasks: [{ id: 'first' }, { id: 'second' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const firstId = created.subtaskTaskIds.first!;
    durable.transition(firstId, { status: 'running' });
    durable.transition(firstId, { status: 'completed', result: { ok: true } });
    const status = inspectDurableOrchestration(durable, created.parent.id);
    assert.equal(status.canComplete, false);
    assert.throws(() => completeDurableOrchestration(durable, created.parent.id, { ok: true }),
      (error: unknown) => error instanceof VirError);
    assert.equal(durable.get(created.parent.id)?.status, 'running');
    const secondId = created.subtaskTaskIds.second!;
    durable.transition(secondId, { status: 'running' });
    durable.transition(secondId, { status: 'completed', result: { ok: true } });
    assert.equal(inspectDurableOrchestration(durable, created.parent.id).canComplete, true);
    assert.equal(completeDurableOrchestration(durable, created.parent.id, { ok: true }).status, 'completed');
  });

  it('waits for externally owned workers, then reconciles the parent after their durable handoff', async () => {
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'external-worker-reconcile', subtasks: [{ id: 'external' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const childId = created.subtaskTaskIds.external!;
    const child = durable.startWithExecutionLease(childId, 'external-owner', 5000);
    const waiting = reconcileDurableOrchestration(durable, created.parent.id);
    assert.equal(waiting.finalized, false);
    assert.equal(waiting.reason, 'waiting_for_workers');
    assert.equal(waiting.parent.status, 'running');

    completeDurableSubtask(durable, created.parent.id, childId, {
      subtaskId: 'external', output: { ok: true }, evidenceRefs: [],
    }, { workerId: 'external-owner', leaseToken: child.executionLease!.token });
    const reconciled = reconcileDurableOrchestration(durable, created.parent.id);
    assert.equal(reconciled.finalized, true);
    assert.equal(reconciled.reason, 'completed');
    assert.equal(reconciled.parent.status, 'completed');
  });

  it('finalizes a stopped parent only after all failed workers have settled', async () => {
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'failed-worker-reconcile', subtasks: [{ id: 'failed' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const childId = created.subtaskTaskIds.failed!;
    const child = durable.transition(childId, { status: 'running' });
    durable.transition(childId, {
      status: 'failed', expectedRevision: child.revision,
      error: { message: 'worker failed' },
    });
    const reconciled = reconcileDurableOrchestration(durable, created.parent.id);
    assert.equal(reconciled.finalized, true);
    assert.equal(reconciled.reason, 'failed');
    assert.equal(reconciled.parent.status, 'failed');
  });

  it('does not finalize a parent while queued work still needs dispatch or review', async () => {
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'pending-worker-reconcile', subtasks: [{ id: 'pending' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const reconciled = reconcileDurableOrchestration(durable, created.parent.id);
    assert.equal(reconciled.finalized, false);
    assert.equal(reconciled.reason, 'pending_review');
    assert.equal(reconciled.parent.status, 'running');
  });

  it('keeps the parent stopped if a reviewed child retry races with parent recovery', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'recovery-ordering', subtasks: [{ id: 'retry-me' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    startDurableOrchestration(durable, created.parent.id);
    const childId = created.subtaskTaskIds['retry-me']!;
    durable.transition(childId, { status: 'running' });
    durable.transition(childId, { status: 'failed', error: { message: 'worker failed' } });
    const parent = durable.get(created.parent.id)!;
    durable.transition(parent.id, { status: 'failed', error: { message: 'child failed' } });
    const failingStore = {
      ...durable,
      authorizeRetry(id: string, expectedRevision?: number) {
        if (id === parent.id) throw new VirError('simulated parent revision race');
        return durable.authorizeRetry(id, expectedRevision);
      },
    };
    assert.throws(() => resumeDurableOrchestration(failingStore, parent.id, [childId]), VirError);
    assert.equal(durable.get(parent.id)?.status, 'failed');
    assert.equal(durable.get(childId)?.status, 'queued');
    const resumed = resumeDurableOrchestration(durable, parent.id);
    assert.equal(resumed.parent.status, 'running');
    assert.equal(durable.get(childId)?.status, 'queued');
  });

  it('adapts a durable task lease to the worker engine heartbeat contract', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    let time = 1000;
    const durable = createTaskStore({ store: createMemoryStore(), now: () => time });
    const parent = durable.create({ id: 'adapter-parent', title: 'Parent' });
    const child = durable.create({ id: 'adapter-child', title: 'Child', parentTaskId: parent.id });
    durable.transition(parent.id, { status: 'running' });
    const leased = durable.startWithExecutionLease(child.id, 'worker-adapter', 3000);
    const guard = createDurableWorkerLeaseGuard(durable, leased, 'worker-adapter', 3000);
    assert.equal(guard.intervalMs, 1000);
    time += 1000;
    guard.renew();
    assert.ok(durable.get(child.id)!.executionLease!.expiresAt > time);
    assert.throws(() => createDurableWorkerLeaseGuard(durable, leased, 'other-worker', 3000), VirError);
  });


  it('claims independent ready subtasks exclusively across competing schedulers', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const backing = createMemoryStore();
    const schedulerA = createTaskStore({ store: backing });
    const schedulerB = createTaskStore({ store: backing });
    const plan = decomposeTask({ taskId: 'parallel-exclusive-claims', subtasks: [
      { id: 'independent-a' }, { id: 'independent-b' }, { id: 'dependent', dependsOn: ['independent-a'] },
    ] });
    const created = createDurableOrchestration({ plan, store: schedulerA });
    startDurableOrchestration(schedulerA, created.parent.id);
    const first = claimReadyDurableSubtasks(schedulerA, created.parent.id, 1, 'scheduler-a', 5000);
    const second = claimReadyDurableSubtasks(schedulerB, created.parent.id, 2, 'scheduler-b', 5000);
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.notEqual(first[0]!.id, second[0]!.id);
    assert.ok(first[0]!.executionLease?.token);
    assert.ok(second[0]!.executionLease?.token);
    assert.equal(readyDurableSubtasks(schedulerA, created.parent.id).length, 0);
    assert.equal(schedulerA.get(created.subtaskTaskIds.dependent!)?.status, 'queued');
  });

  it('does not steal an active lease during competing scheduler claims', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const backing = createMemoryStore();
    const schedulerA = createTaskStore({ store: backing });
    const schedulerB = createTaskStore({ store: backing });
    const plan = decomposeTask({ taskId: 'lease-contention-retry', subtasks: [{ id: 'exclusive' }] });
    const created = createDurableOrchestration({ plan, store: schedulerA });
    startDurableOrchestration(schedulerA, created.parent.id);
    const claim = claimReadyDurableSubtasks(schedulerA, created.parent.id, 1, 'owner-a', 5000)[0]!;
    assert.throws(() => schedulerB.claimExecutionLease(claim.id, 'owner-b', 5000),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_HELD');
    assert.equal(schedulerB.get(claim.id)?.executionLease?.workerId, 'owner-a');
    assert.equal(schedulerB.get(claim.id)?.status, 'running');
  });

  it('fails the parent when a parallel wave contains a failed child', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'parallel-worker-failure', subtasks: [
      { id: 'good-child' }, { id: 'bad-child' }, { id: 'blocked-child', dependsOn: ['bad-child'] },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    const result = await runDurableOrchestration(durable, created.parent.id, async ({ task }) => {
      if (task.metadata?.subtaskId === 'bad-child') throw new Error('intentional worker failure');
      return { subtaskId: String(task.metadata?.subtaskId), output: 'ok', evidenceRefs: [] };
    }, { concurrency: 2, leaseTtlMs: 5000 });
    assert.equal(result.reason, 'failed');
    assert.equal(result.parent.status, 'failed');
    assert.equal(result.failed.length, 1);
    assert.equal(durable.get(created.subtaskTaskIds['blocked-child']!)?.status, 'queued');
  });

  it('rejects invalid durable worker-pool concurrency limits', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'parallel-invalid-limit', subtasks: [{ id: 'one' }] });
    const created = createDurableOrchestration({ plan, store: durable });
    await assert.rejects(
      runDurableOrchestration(durable, created.parent.id, async () => ({
        subtaskId: 'one', output: 'unused', evidenceRefs: [],
      }), { concurrency: 65 }),
      /concurrency must be a safe integer between 1 and 64/,
    );
  });


  it('waits for every parallel runner to settle when one runner rejects unexpectedly', async () => {
    const { createTaskStore } = await import('@virca/persistence');
    const durable = createTaskStore({ store: createMemoryStore() });
    const plan = decomposeTask({ taskId: 'parallel-settlement', subtasks: [
      { id: 'unexpected-error' }, { id: 'peer-worker' },
    ] });
    const created = createDurableOrchestration({ plan, store: durable });
    let peerSettled = false;
    let injected = false;
    const rejectingStore = new Proxy(durable, {
      get(target, property, receiver) {
        if (property === 'transition') return (...args: Parameters<typeof durable.transition>) => {
          const [taskId, input] = args;
          const saved = target.transition(taskId, input);
          if (!injected && taskId !== created.parent.id && input.status === 'failed') {
            injected = true;
            throw new Error('unexpected persistence-layer rejection after durable failure');
          }
          return saved;
        };
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const result = await runDurableOrchestration(rejectingStore, created.parent.id, async ({ task }) => {
      if (task.metadata?.subtaskId === 'unexpected-error') throw new Error('intentional worker failure');
      await new Promise((resolve) => setTimeout(resolve, 50));
      peerSettled = true;
      return { subtaskId: 'peer-worker', output: 'peer done', evidenceRefs: [] };
    }, { concurrency: 2, leaseTtlMs: 5000 });
    assert.equal(injected, true);
    assert.equal(peerSettled, true);
    assert.equal(result.reason, 'failed');
    assert.equal(result.parent.status, 'failed');
  });

  it('interrupts a leased child when its ancestor stops before lease release', async () => {
    let time = 1000;
    const store = createTaskStore({ store: createMemoryStore(), now: () => time++ });
    const root = store.create({ id: 'lease-stop-root', title: 'Root' });
    const child = store.create({ id: 'lease-stop-child', title: 'Child', parentTaskId: root.id });
    store.transition(root.id, { status: 'running' });
    const leased = store.startWithExecutionLease(child.id, 'child-worker', 5000);
    store.transition(root.id, { status: 'interrupted' });
    const released = store.releaseExecutionLease(child.id, 'child-worker', leased.executionLease!.token);
    assert.equal(released.status, 'interrupted');
    assert.equal(released.executionLease, undefined);
    assert.match(released.events.at(-1)?.reason ?? '', /ancestor orchestration stopped/);
  });

  it('interrupts a child when its ancestor stops between lease release checks', async () => {
    let time = 1000;
    let store: any;
    let interruptDuringRelease = false;
    store = createTaskStore({ store: createMemoryStore(), now: () => {
      if (interruptDuringRelease) {
        interruptDuringRelease = false;
        const root = store.get('lease-race-root')!;
        store.transition(root.id, { status: 'interrupted', expectedRevision: root.revision });
      }
      return time++;
    } });
    const root = store.create({ id: 'lease-race-root', title: 'Root' });
    const child = store.create({ id: 'lease-race-child', title: 'Child', parentTaskId: root.id });
    store.transition(root.id, { status: 'running' });
    const leased = store.startWithExecutionLease(child.id, 'race-worker', 5000);
    interruptDuringRelease = true;
    const released = store.releaseExecutionLease(child.id, 'race-worker', leased.executionLease!.token);
    assert.equal(released.status, 'interrupted');
    assert.equal(released.executionLease, undefined);
    assert.match(released.events.at(-1)?.reason ?? '', /ancestor orchestration stopped during worker lease release/);
  });

  it('recovers nested unleased tasks deepest-first during startup', async () => {
    let now = 1000;
    const store = createTaskStore({ store: createMemoryStore(), now: () => now++ });
    const root = store.create({ id: 'startup-root', title: 'Root' });
    const child = store.create({ id: 'startup-child', title: 'Child', parentTaskId: root.id });
    const leaf = store.create({ id: 'startup-leaf', title: 'Leaf', parentTaskId: child.id });
    store.transition(root.id, { status: 'running' });
    store.transition(child.id, { status: 'running' });
    store.transition(leaf.id, { status: 'running' });
    const recovered = store.recoverOnStartup();
    assert.deepEqual(recovered.map((task) => task.id), [leaf.id, child.id, root.id]);
    assert.equal(store.get(leaf.id)?.status, 'interrupted');
    assert.equal(store.get(child.id)?.status, 'interrupted');
    assert.equal(store.get(root.id)?.status, 'interrupted');
  });

});
