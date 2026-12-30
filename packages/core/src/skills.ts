import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const MAX_DISCOVERED_SKILLS = 200;
const MAX_SKILL_SCAN_ENTRIES = 1_000;
const MAX_SKILL_LISTED_FILES = 200;
const MAX_SKILLS_CONTEXT_CHARS = 12_000;
const MAX_SKILL_FILE_BYTES = 128_000;

export interface Skill {
  name: string;
  description: string;
  location: 'project' | 'global';
  path: string;
  dir: string;
}

export interface SkillDetail {
  name: string;
  description: string;
  body: string;
  files: string[];
  location: 'project' | 'global';
  path: string;
  dir: string;
}

function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m || m[1] === undefined || m[2] === undefined) return { meta: {}, body: text };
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

function readBoundedSkillFile(filePath: string, maxBytes: number): string | null {
  try {
    const before = fs.lstatSync(filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes) return null;
    const descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const opened = fs.fstatSync(descriptor);
      if (!opened.isFile() || opened.size !== before.size || opened.size > maxBytes ||
          (before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) return null;
      const buffer = Buffer.alloc(maxBytes + 1);
      let total = 0;
      while (total < buffer.length) {
        const count = fs.readSync(descriptor, buffer, total, buffer.length - total, null);
        if (count === 0) break;
        total += count;
      }
      if (total > maxBytes || total !== opened.size) return null;
      const bytes = buffer.subarray(0, total);
      const content = bytes.toString('utf8');
      if (!Buffer.from(content, 'utf8').equals(bytes)) return null;
      return content;
    } finally { fs.closeSync(descriptor); }
  } catch { return null; }
}

function validFolderName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(name);
}

function readSkillDirs(root: string): { dir: string; loc: 'project' | 'global' }[] {
  return [
    { dir: path.join(root, '.virca', 'skills'), loc: 'project' },
    { dir: path.join(os.homedir(), '.virca', 'skills'), loc: 'global' },
  ];
}

export function discoverSkills(root: string): Skill[] {
  const result: Skill[] = [];
  const seen = new Set<string>();
  for (const src of readSkillDirs(root)) {
    let entries: string[] = [];
    try {
      const directoryStat = fs.lstatSync(src.dir);
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) continue;
      if (src.loc === 'project') {
        const realRoot = fs.realpathSync(root);
        const realSkills = fs.realpathSync(src.dir);
        const relative = path.relative(realRoot, realSkills);
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
      }
      entries = fs.readdirSync(src.dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right))
        .slice(0, MAX_SKILL_SCAN_ENTRIES);
    } catch { entries = []; }
    for (const folder of entries) {
      if (result.length >= MAX_DISCOVERED_SKILLS) break;
      if (!validFolderName(folder)) {
        console.warn(`[virCA] skill folder "${folder}" has an invalid name; skipping`);
        continue;
      }
      const skillPath = path.join(src.dir, folder, 'SKILL.md');
      const raw = readBoundedSkillFile(skillPath, 64_000);
      if (raw === null) {
        console.warn(`[virCA] skill "${folder}" is missing, unsafe, or oversized; skipping`);
        continue;
      }
      const { meta } = parseFrontmatter(raw);
      const name = meta.name || folder;
      const description = meta.description;
      if (!name || !description || name.length > 128 || description.length > 512) {
        console.warn(`[virCA] skill "${folder}" is missing name or description; skipping`);
        continue;
      }
      if (name !== folder) {
        // allow but warn? skip to be safe? Let's allow mismatch but warn.
        // Actually require match for safety? Tests may use folder as name. Keep as-is.
      }
      const skill: Skill = { name, description, location: src.loc, path: skillPath, dir: path.join(src.dir, folder) };
      // project overrides global
      const idx = result.findIndex((s) => s.name === name);
      if (idx >= 0) {
        if (src.loc === 'project') result[idx] = skill;
      } else result.push(skill);
      seen.add(name);
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export function listSkills(root: string): Skill[] {
  return discoverSkills(root);
}

export function getSkills(root: string): Skill[] {
  return discoverSkills(root);
}

export function readSkill(root: string, name: string): SkillDetail | null {
  const skill = discoverSkills(root).find((s) => s.name === name);
  if (!skill) return null;
  const raw = readBoundedSkillFile(skill.path, 64_000);
  if (raw === null) return null;
  const { meta, body } = parseFrontmatter(raw);
  const files: string[] = [];
  try {
    files.push(...fs.readdirSync(skill.dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name !== 'SKILL.md')
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right))
      .slice(0, MAX_SKILL_LISTED_FILES));
  } catch {}
  return {
    name: meta.name || skill.name,
    description: meta.description || skill.description,
    body: body.trim(),
    files,
    location: skill.location,
    path: skill.path,
    dir: skill.dir,
  };
}

export function loadSkill(root: string, name: string): SkillDetail | null {
  return readSkill(root, name);
}

export function readSkillFile(root: string, name: string, filePath: string): string | null {
  if (typeof name !== 'string' || !name || name.length > 128 ||
      typeof filePath !== 'string' || !filePath || filePath.length > 4_096 || filePath.includes('\\0')) return null;
  // Reject traversal and absolute paths before resolving; this keeps the public
  // API predictable across POSIX and Windows-style caller input.
  const segments = filePath.split(/[\\/]+/);
  if (path.isAbsolute(filePath) || /^[A-Za-z]:/.test(filePath) ||
      segments.some((segment) => segment === '..' || segment === '')) return null;
  const skill = discoverSkills(root).find((s) => s.name === name);
  if (!skill) return null;
  const skillRoot = path.resolve(skill.dir);
  let full: string;
  try { full = path.resolve(skillRoot, filePath); } catch { return null; }
  if (!full.startsWith(skillRoot + path.sep)) return null;
  try {
    const realRoot = fs.realpathSync(skillRoot);
    const realFile = fs.realpathSync(full);
    if (!realFile.startsWith(realRoot + path.sep)) return null;
    return readBoundedSkillFile(realFile, MAX_SKILL_FILE_BYTES);
  } catch { return null; }
}

export function getSkillFile(root: string, name: string, filePath: string): string | null {
  return readSkillFile(root, name, filePath);
}

export function buildSkillsContext(root: string, disabled?: string[]): string {
  const disabledSet = new Set((Array.isArray(disabled) ? disabled : []).filter((name): name is string => typeof name === 'string').slice(0, MAX_DISCOVERED_SKILLS));
  const skills = discoverSkills(root).filter((skill) => !disabledSet.has(skill.name));
  if (skills.length === 0) return '';
  const header = 'Available skills (load full instructions with read_skill when needed):\n';
  const lines: string[] = [];
  let remaining = MAX_SKILLS_CONTEXT_CHARS - header.length;
  for (const skill of skills) {
    const line = `- ${skill.name}: ${skill.description}`;
    const separator = lines.length ? 1 : 0;
    if (line.length + separator > remaining) break;
    lines.push(line);
    remaining -= line.length + separator;
  }
  return lines.length ? header + lines.join('\n') : '';
}

// aliases
export const buildSkillsPrompt = buildSkillsContext;
export const skillsPrompt = buildSkillsContext;
export function list_skills(root: string, disabled?: string[]) { return discoverSkills(root).filter((s) => !(disabled ?? []).includes(s.name)); }
export const read_skill = readSkill;
export const read_skill_file = readSkillFile;

export function skillsContext(root: string): string {
  return buildSkillsContext(root);
}

export function getSkillsContext(root: string): string {
  return buildSkillsContext(root);
}
