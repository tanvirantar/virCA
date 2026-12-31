import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export interface VirCommand {
  name: string;
  description: string;
  argumentHint?: string;
  mode?: 'plan' | 'build';
  body: string;
  location: 'project' | 'global';
  path: string;
}

const BUILTIN_COMMANDS = new Set([
  'help', 'clear', 'undo', 'redo', 'plan', 'build', 'commands', 'skills',
  'quit', 'exit', 'map', 'status', 'doctor',
]);

function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m || !m[1] || !m[2]) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      meta[key] = val;
    }
  }
  return { meta, body: m[2] };
}

function readDir(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
  } catch {
    return [];
  }
}

export function discoverCommands(root: string): VirCommand[] {
  const globalDir = path.join(os.homedir(), '.virca', 'commands');
  const projectDir = path.join(root, '.virca', 'commands');
  const result: VirCommand[] = [];
  const seen = new Set<string>();
  // global first, then project overrides
  const sources: { dir: string; loc: 'global' | 'project' }[] = [
    { dir: globalDir, loc: 'global' },
    { dir: projectDir, loc: 'project' },
  ];
  for (const src of sources) {
    for (const file of readDir(src.dir)) {
      const name = String(file).replace(/\.md$/, '');
      if (BUILTIN_COMMANDS.has(name)) {
        // never override built-in
        console.warn(`[virCA] custom command "${name}" conflicts with a built-in; skipping`);
        continue;
      }
      const full = path.join(src.dir, file);
      let raw = '';
      try { raw = fs.readFileSync(full, 'utf8'); } catch { continue; }
      const parsed = parseFrontmatter(raw);
      const meta = parsed.meta;
      const body = parsed.body;
      const cmd: VirCommand = {
        name,
        description: meta.description || '(no description)',
        body: (body || '').trim(),
        location: src.loc,
        path: full,
      };
      const ah = meta['argument-hint'] || meta.argumentHint;
      if (ah) cmd.argumentHint = ah;
      if (meta.mode === 'plan') cmd.mode = 'plan';
      else if (meta.mode === 'build') cmd.mode = 'build';
      // project overrides global on name clash
      const existingIdx = result.findIndex((c) => c.name === name);
      if (existingIdx >= 0) {
        result[existingIdx] = cmd;
      } else {
        result.push(cmd);
      }
      seen.add(name);
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export function listCommands(root: string): VirCommand[] {
  return discoverCommands(root);
}

export function getCommands(root: string): VirCommand[] {
  return discoverCommands(root);
}

export function findCommand(root: string, name: string): VirCommand | undefined {
  return discoverCommands(root).find((c) => c.name === name);
}

export function expandCommand(cmd: VirCommand, args: string): string {
  let prompt = cmd.body;
  const argv = args.trim().split(/\s+/).filter(Boolean);
  prompt = prompt.replace(/\$ARGUMENTS/g, args.trim());
  prompt = prompt.replace(/\$\{ARGUMENTS\}/g, args.trim());
  for (let i = 0; i < argv.length; i++) {
    prompt = prompt.replace(new RegExp('\\$' + (i + 1) + '\\b', 'g'), argv[i] ?? '');
  }
  return prompt;
}

export function isBuiltinCommand(name: string): boolean {
  return BUILTIN_COMMANDS.has(name);
}
