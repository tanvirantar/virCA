import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile } from '@virca/core';
import type { ModelRecord } from './types.js';

export interface ModelsTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  availableModels?: readonly ModelRecord[] | readonly any[];
  onProgress?: (step: string) => void;
}

export interface ModelsTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
  selectedModelId?: string;
  reason?: string;
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: choose a model for "${objective}" using capability fit, cost, context, and availability.`;
}

export function review(files: { path: string; content: string }[]): void {
  if (!Array.isArray(files)) throw new Error('review rejected: invalid file changes');
  for (const f of files) {
    if (!f.path || f.content === undefined) throw new Error('review rejected: invalid file change');
    if (String(f.content).trim() === '') throw new Error(`review rejected: empty file ${f.path}`);
  }
}

export function runChecks(files: { path: string; content: string }[], cwd: string): { name: string; status: string }[] {
  const results: { name: string; status: string }[] = [];
  for (const f of files) {
    const full = path.resolve(cwd, f.path);
    const ok = fs.existsSync(full) && fs.statSync(full).size > 0;
    results.push({ name: `file exists: ${f.path}`, status: ok ? 'passed' : 'failed' });
    if (!ok) throw new Error(`check failed: ${f.path}`);
  }
  if (files.length === 0) results.push({ name: 'no files to check', status: 'passed' });
  return results;
}

export async function runModelsTask(input: ModelsTaskInput): Promise<ModelsTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const available = Array.isArray(input.availableModels) ? [...input.availableModels] : [];
  if (available.length === 0) throw new Error('no configured models');

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Selection');
  roles.push('Selection');

  const modelList = available.map((m: any) => ({
    id: m.internalId ?? m.id ?? m.modelId,
    capabilities: m.capabilities ?? [],
    contextWindow: m.contextWindow ?? 0,
    cost: m.cost ?? {},
    provider: m.provider ?? '',
  }));
  const prompt = `${objective}\n\n${notes}\n\nAvailable models:\n${JSON.stringify(modelList, null, 2)}\n\nRespond with JSON only: {"selectedModelId":"<id from available models>","reason":"<clear reason>","summary":"<short summary>"}. Choose the best configured model.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  let selectedModelId = '';
  let reason = '';
  let summary = text;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.selectedModelId === 'string') selectedModelId = parsed.selectedModelId;
    if (typeof parsed.reason === 'string') reason = parsed.reason;
    if (typeof parsed.summary === 'string') summary = parsed.summary;
  } catch {
    // not JSON
  }

  input.onProgress?.('Validation');
  roles.push('Validation');
  const chosen = available.find((m: any) => (m.internalId ?? m.id ?? m.modelId) === selectedModelId);
  if (!chosen) throw new Error(`model not configured: ${selectedModelId || 'none'}`);

  input.onProgress?.('Review');
  roles.push('Review');
  const report = `# Model recommendation\n\nTask: ${objective}\n\nSelected model: ${selectedModelId}\n\nReason: ${reason || 'not provided'}\n`;
  const files = [{ path: 'model-recommendation.md', content: report }];
  review(files);

  input.onProgress?.('Writing files');
  const artifacts: string[] = [];
  const rollbackFiles: { path: string; existed: boolean; before: string | null }[] = [];
  for (const f of files) {
    const target = path.resolve(input.cwd, f.path);
    let existed = false;
    let before: string | null = null;
    try {
      if (fs.existsSync(target)) {
        existed = true;
        before = fs.readFileSync(target, 'utf8');
      }
    } catch {
      // ignore read errors
    }
    safeWriteFile(input.cwd, f.path, f.content, { encoding: 'utf8', allowOverwrite: (input as any).allowOverwrite });
    artifacts.push(f.path);
    rollbackFiles.push({ path: f.path, existed, before });
  }

  input.onProgress?.('Checks');
  roles.push('Checks');
  const tests = runChecks(files, input.cwd);
  roles.push('Docs');

  const commands = files.length > 0 ? [{ command: 'write files', exitCode: 0 }, { command: 'check files', exitCode: 0 }] : [];
  return {
    text,
    summary,
    artifacts,
    commands,
    tests,
    cwd: input.cwd,
    rollback: { files: rollbackFiles },
    output: { artifacts, commands, tests, cwd: input.cwd, rollback: { files: rollbackFiles } },
    roles,
    selectedModelId,
    reason,
  };
}
