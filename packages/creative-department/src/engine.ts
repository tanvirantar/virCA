import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges } from '@virca/core';

export interface CreativeTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  requiredSections?: readonly string[];
  onProgress?: (step: string) => void;
}

export interface CreativeTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: produce creative deliverables for "${objective}" and validate their format.`;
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

function isWellFormedXml(text: string): boolean {
  const cleaned = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<![^>]*>/g, '');
  const tagRegex = /<\/?([A-Za-z_][\w:.-]*)([^>]*?)\/?>/g;
  const stack: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(cleaned)) !== null) {
    const full = match[0];
    const name = match[1]!;
    if (full.startsWith('</')) {
      if (stack.pop() !== name) return false;
    } else if (!full.endsWith('/>')) {
      stack.push(name);
    }
  }
  return stack.length === 0;
}

function validateCreativeFile(file: { path: string; content: string }, requiredSections: readonly string[]): void {
  const content = String(file.content);
  if (content.trim() === '') throw new Error(`review rejected: empty file ${file.path}`);
  const lowerPath = file.path.toLowerCase();
  if (lowerPath.endsWith('.svg') || lowerPath.endsWith('.xml')) {
    if (!isWellFormedXml(content)) throw new Error(`review rejected: invalid XML in ${file.path}`);
    if (lowerPath.endsWith('.svg') && !content.includes('<svg')) throw new Error(`review rejected: missing svg root in ${file.path}`);
  }
  if (lowerPath.endsWith('.md') || lowerPath.endsWith('.markdown')) {
    for (const section of requiredSections) {
      if (!content.includes(section)) throw new Error(`review rejected: missing section ${section} in ${file.path}`);
    }
  }
}

export async function runCreativeTask(input: CreativeTaskInput): Promise<CreativeTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const requiredSections = [...(input.requiredSections ?? [])];

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Concept');
  roles.push('Concept');

  const prompt = `${objective}\n\n${notes}\n\nRequired sections: ${requiredSections.join(', ') || '(none)'}\n\nRespond with JSON only: {"files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. Create creative deliverables such as markdown docs, UI copy, SVG diagrams, or reports.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;

  input.onProgress?.('Validation');
  roles.push('Validation');
  for (const f of files) validateCreativeFile(f, requiredSections);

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
  };
}
