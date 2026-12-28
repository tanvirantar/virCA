import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile } from '@virca/core';

export interface ResearchTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  contextFiles?: readonly string[];
  onProgress?: (step: string) => void;
}

export interface ResearchTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
  findings: { claim: string; source: string; confidence: number }[];
  subQuestions: string[];
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: decompose "${objective}" into sub-questions, gather evidence, and report findings with sources.`;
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

function readContext(cwd: string, files: readonly string[] | undefined): string {
  const chunks: string[] = [];
  for (const rel of files ?? []) {
    try {
      const full = path.resolve(cwd, rel);
      const content = fs.readFileSync(full, 'utf8');
      chunks.push(`FILE ${rel}:\n${content.slice(0, 4000)}`);
    } catch (err) {
      chunks.push(`FILE ${rel}: unreadable (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  return chunks.join('\n\n');
}

export async function runResearchTask(input: ResearchTaskInput): Promise<ResearchTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const context = readContext(input.cwd, input.contextFiles);

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Decomposition');
  roles.push('Decomposition');

  const prompt = `${objective}\n\n${notes}\n\nContext:\n${context || '(none)'}\n\nRespond with JSON only: {"subQuestions":["..."],"findings":[{"claim":"...","source":"file path or URL","confidence":0.0}],"summary":"..."}. Every finding must include a non-empty source. Do not invent sources.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  let subQuestions: string[] = [];
  let findings: { claim: string; source: string; confidence: number }[] = [];
  let summary = text;
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed.subQuestions)) subQuestions = parsed.subQuestions.map(String);
    if (Array.isArray(parsed.findings)) {
      findings = parsed.findings.map((f: any) => ({
        claim: String(f.claim ?? ''),
        source: String(f.source ?? ''),
        confidence: Number(f.confidence ?? 0),
      }));
    }
    if (typeof parsed.summary === 'string') summary = parsed.summary;
  } catch {
    // not JSON
  }

  input.onProgress?.('Evidence');
  roles.push('Evidence');
  input.onProgress?.('Review');
  roles.push('Review');
  if (findings.some((f) => !f.source.trim())) {
    throw new Error('review rejected: finding without source');
  }
  if (findings.some((f) => f.confidence < 0 || f.confidence > 1 || Number.isNaN(f.confidence))) {
    throw new Error('review rejected: invalid confidence');
  }

  const report = `# Research report\n\nQuestion: ${objective}\n\n## Sub-questions\n${subQuestions.map((q) => `- ${q}`).join('\n')}\n\n## Findings\n${findings.map((f) => `- ${f.claim} (source: ${f.source}, confidence: ${f.confidence})`).join('\n')}\n\n## Summary\n${summary}\n`;
  const files = [{ path: 'research-report.md', content: report }];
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
    findings,
    subQuestions,
  };
}
