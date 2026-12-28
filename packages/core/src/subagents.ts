import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export interface SubagentDef {
  name: string;
  description: string;
  tools: string[] | null; // null = all
  mode: 'plan' | 'build';
  instructions: string;
  source: string;
}

const BUILTIN: SubagentDef[] = [
  {
    name: 'explore',
    description: 'Read-only explorer: search, read files, map the repo, report findings. Cannot write or run destructive commands.',
    tools: ['read_file', 'list_dir', 'glob', 'grep', 'git_status', 'git_diff', 'git_log', 'list_skills', 'read_skill', 'read_skill_file'],
    mode: 'build',
    instructions: 'You are the explore subagent. Investigate the repository and report concise findings. You cannot write or run destructive commands. Return a compact report.',
    source: 'builtin',
  },
  {
    name: 'general',
    description: 'General-purpose subagent with the full tool set and the same permission rules as the main agent.',
    tools: null,
    mode: 'build',
    instructions: 'You are the general subagent. Complete the assigned task using the available tools and return a compact report.',
    source: 'builtin',
  },
];

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of (m[1] ?? '').split('\n')) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      meta[k] = v;
    }
  }
  return { meta, body: m[2] ?? '' };
}

function loadFromDir(dir: string): SubagentDef[] {
  const out: SubagentDef[] = [];
  let entries: string[] = [];
  try { entries = fs.readdirSync(dir); } catch { return out; }
  for (const f of entries) {
    if (!f.endsWith('.md')) continue;
    const full = path.join(dir, f);
    let raw = '';
    try { raw = fs.readFileSync(full, 'utf8'); } catch { continue; }
    const { meta, body } = parseFrontmatter(raw);
    const name = meta.name || f.replace(/\.md$/, '');
    const description = meta.description || '';
    const toolsStr = meta.tools || '';
    const tools = toolsStr ? toolsStr.split(',').map((s) => s.trim()).filter(Boolean) : null;
    const mode = (meta.mode === 'plan' ? 'plan' : 'build') as 'plan' | 'build';
    out.push({ name, description, tools, mode, instructions: body.trim(), source: full });
  }
  return out;
}

export function discoverSubagents(root: string): SubagentDef[] {
  const globalDir = path.join(os.homedir(), '.virca', 'agents');
  const projectDir = path.join(root, '.virca', 'agents');
  const global = loadFromDir(globalDir);
  const project = loadFromDir(projectDir);
  // project overrides global on name clash
  const map = new Map<string, SubagentDef>();
  for (const a of global) map.set(a.name, a);
  for (const a of project) map.set(a.name, a);
  const result = [...BUILTIN];
  for (const a of map.values()) {
    const idx = result.findIndex((b) => b.name === a.name);
    if (idx >= 0) result[idx] = a;
    else result.push(a);
  }
  return result;
}

export function getSubagent(root: string, name: string): SubagentDef | undefined {
  return discoverSubagents(root).find((a) => a.name === name);
}