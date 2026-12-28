import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges } from '@virca/core';

export interface IntegrationTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  envKeys?: readonly string[];
  endpointUrl?: string;
  onProgress?: (step: string) => void;
}

export interface IntegrationTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
  endpointStatus?: number;
  missingEnv: string[];
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: inspect integration configuration, connectivity, and required files for "${objective}".`;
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

export async function runIntegrationTask(input: IntegrationTaskInput): Promise<IntegrationTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const envKeys = [...(input.envKeys ?? [])];
  const missingEnv: string[] = [];
  for (const key of envKeys) {
    if (!process.env[key]) missingEnv.push(key);
  }

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Environment check');
  roles.push('Environment check');

  let endpointStatus: number | undefined;
  let endpointError = '';
  let endpointOk = true;
  if (input.endpointUrl) {
    input.onProgress?.('Connectivity');
    roles.push('Connectivity');
    try {
      const res = await fetch(input.endpointUrl);
      endpointStatus = res.status;
      endpointOk = res.ok;
      if (!res.ok) endpointError = `HTTP ${res.status}`;
    } catch (err) {
      endpointOk = false;
      endpointError = err instanceof Error ? err.message : String(err);
    }
    if (!endpointOk) {
      throw new Error(`integration endpoint failed: ${endpointError || 'unknown error'}`);
    }
  }

  input.onProgress?.('Implementation');
  roles.push('Implementation');
  const prompt = `${objective}\n\n${notes}\n\nEnvironment keys requested: ${envKeys.join(', ') || '(none)'}\nMissing environment: ${missingEnv.join(', ') || '(none)'}\nEndpoint: ${input.endpointUrl ?? '(none)'}\nEndpoint status: ${endpointStatus ?? 'not tested'}\n\nRespond with JSON only: {"files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. Create or edit integration files.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;

  input.onProgress?.('Review');
  roles.push('Review');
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
  const result: IntegrationTaskResult = {
    text,
    summary,
    artifacts,
    commands,
    tests,
    output: { artifacts, commands, tests, cwd: input.cwd, rollback: { files: rollbackFiles } },
    cwd: input.cwd,
    rollback: { files: rollbackFiles },
    roles,
    missingEnv,
  };
  if (endpointStatus !== undefined) result.endpointStatus = endpointStatus;
  return result;
}
