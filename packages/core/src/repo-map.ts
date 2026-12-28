/**
 * Aider-style repository map for virCA.
 *
 * Builds a compact, token-budgeted map of the repository: file paths,
 * top-level symbols (functions, classes, exported types, routes) and
 * import edges. Files are ranked by git churn (change frequency and
 * recency). Respects .gitignore, skips node_modules/dist/build and
 * binary files. Cached on disk and rebuilt only when files change.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

export interface RepoMapOptions {
  root?: string;
  tokens?: number;
  maxFiles?: number;
}

export interface RepoMapFile {
  path: string;
  symbols: string[];
  imports: string[];
  score: number;
}

export interface RepoMap {
  root: string;
  tokens: number;
  generatedAt: string;
  files: RepoMapFile[];
  text: string;
}

const DEFAULT_TOKENS = 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.virca']);
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt', '.cs', '.rb', '.php', '.vue', '.svelte']);
const DOC_EXTS = new Set(['.md', '.mdx', '.rst', '.adoc', '.txt']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar', '.gz', '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.mov', '.avi', '.exe', '.dll', '.so', '.dylib', '.bin']);

function isBinary(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (BINARY_EXT.has(ext)) return true;
  try {
    const buf = fs.readFileSync(filePath);
    const sample = buf.slice(0, 1024);
    for (let i = 0; i < sample.length; i++) {
      if (sample[i] === 0) return true;
    }
  } catch { return true; }
  return false;
}

function loadGitignore(root: string): string[] {
  const p = path.join(root, '.gitignore');
  try {
    return fs.readFileSync(p, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  } catch { return []; }
}

function ignoredByGitignore(rel: string, patterns: string[]): boolean {
  for (const pat of patterns) {
    const clean = pat.replace(/^!/, '').replace(/\/$/, '');
    if (pat.startsWith('!')) continue;
    if (clean.includes('*')) {
      const re = new RegExp('^' + clean.replace(/\*/g, '.*') + '$');
      if (re.test(path.basename(rel)) || re.test(rel)) return true;
    } else {
      if (rel === clean || rel.startsWith(clean + '/') || path.basename(rel) === clean) return true;
    }
  }
  return false;
}

function walkFiles(root: string, gitignore: string[]): string[] {
  const out: string[] = [];
  function walk(dir: string) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        if (ignoredByGitignore(rel + '/', gitignore)) continue;
        walk(full);
      } else if (e.isFile()) {
        if (ignoredByGitignore(rel, gitignore)) continue;
        if (isBinary(full)) continue;
        out.push(rel);
      }
    }
  }
  walk(root);
  return out;
}

function gitChurn(root: string): Map<string, { count: number; recency: number }> {
  const map = new Map<string, { count: number; recency: number }>();
  try {
    const out = execSync('git log --name-only --pretty=format:COMMIT%x09%ct', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 });
    let currentTs = Date.now() / 1000;
    for (const line of out.split(/\r?\n/)) {
      if (line.startsWith('COMMIT\t')) { currentTs = Number(line.split('\t')[1]) || currentTs; continue; }
      const f = line.trim();
      if (!f) continue;
      const existing = map.get(f) ?? { count: 0, recency: 0 };
      existing.count += 1;
      if (currentTs > existing.recency) existing.recency = currentTs;
      map.set(f, existing);
    }
  } catch { /* not a git repo or git missing */ }
  return map;
}

function extractSymbols(content: string, filePath: string): string[] {
  const symbols: string[] = [];
  const ext = path.extname(filePath).toLowerCase();
  const codeExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt', '.cs', '.rb', '.php']);
  if (!codeExts.has(ext)) return symbols;
  const lines = content.split(/\r?\n/);
  const patterns: RegExp[] = [
    /^\s*export\s+(?:default\s+)?(?:async\s+)?function\s+(\w+)/,
    /^\s*export\s+(?:default\s+)?class\s+(\w+)/,
    /^\s*export\s+(?:type|interface|enum|const)\s+(\w+)/,
    /^\s*(?:async\s+)?function\s+(\w+)/,
    /^\s*class\s+(\w+)/,
    /^\s*def\s+(\w+)/,
    /^\s*func\s+(\w+)/,
    /^\s*route\s*\(\s*['"`]([^'"`]+)['"`]/i,
    /^\s*app\.(get|post|put|delete|patch)\s*\(\s*['"`]([^'"`]+)['"`]/i,
  ];
  for (const line of lines) {
    for (const p of patterns) {
      const m = line.match(p);
      if (m) {
        const name = (m[m.length - 1] || m[1]) as string;
        if (name && !symbols.includes(name)) symbols.push(name);
      }
    }
    if (symbols.length >= 20) break;
  }
  return symbols;
}

function extractImports(content: string): string[] {
  const imports: string[] = [];
  const re = /(?:import|require)\s*\(?['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const imp = m[1] as string;
    if (!imports.includes(imp)) imports.push(imp);
    if (imports.length >= 15) break;
  }
  return imports;
}

function cachePath(root: string): string {
  return path.join(root, '.virca', 'repo-map.json');
}

function readCache(root: string): { mtimes: Record<string, number>; map: RepoMap } | null {
  try {
    const raw = fs.readFileSync(cachePath(root), 'utf8');
    return JSON.parse(raw);
  } catch { return null; }
}

function writeCache(root: string, data: { mtimes: Record<string, number>; map: RepoMap }): void {
  try {
    fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
    fs.writeFileSync(cachePath(root), JSON.stringify(data));
  } catch { /* ignore */ }
}

function collectMtimes(root: string, files: string[]): Record<string, number> {
  const mtimes: Record<string, number> = {};
  for (const f of files) {
    try { mtimes[f] = fs.statSync(path.join(root, f)).mtimeMs; } catch { mtimes[f] = 0; }
  }
  return mtimes;
}

function mtimesEqual(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a); const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (a[k] !== b[k]) return false;
  return true;
}

export function buildRepoMap(options: RepoMapOptions = {}): RepoMap {
  const root = path.resolve(options.root ?? process.cwd());
  const tokens = Math.max(64, options.tokens ?? DEFAULT_TOKENS);
  const gitignore = loadGitignore(root);
  const files = walkFiles(root, gitignore);
  const churn = gitChurn(root);

  const codeFiles = files.filter((f) => {
    const ext = path.extname(f).toLowerCase();
    const parts = f.split(path.sep);
    if (DOC_EXTS.has(ext)) return false;
    if (parts.includes('docs') || parts.includes('doc')) return false;
    return true;
  });
  const docFiles = files.filter((f) => {
    const ext = path.extname(f).toLowerCase();
    const parts = f.split(path.sep);
    return DOC_EXTS.has(ext) || parts.includes('docs') || parts.includes('doc');
  });

  const maxFiles = options.maxFiles ?? Math.min(codeFiles.length || files.length, 80);
  const scored: Array<{ path: string; score: number }> = codeFiles.map((f) => {
    const c = churn.get(f) ?? { count: 0, recency: 0 };
    const now = Date.now() / 1000;
    const recencyScore = c.recency > 0 ? Math.max(0, 1 - (now - c.recency) / (90 * 24 * 3600)) : 0;
    const ext = path.extname(f).toLowerCase();
    const codeBonus = CODE_EXTS.has(ext) ? 8 : 0;
    const score = c.count * 2 + recencyScore * 5 + (f.includes('index') ? 1 : 0) + codeBonus;
    return { path: f, score };
  });
  scored.sort((a, b) => b.score - a.score);

  const selected = scored.slice(0, maxFiles);
  const docScored = docFiles.map((f) => {
    const c = churn.get(f) ?? { count: 0, recency: 0 };
    const now = Date.now() / 1000;
    const recencyScore = c.recency > 0 ? Math.max(0, 1 - (now - c.recency) / (90 * 24 * 3600)) : 0;
    return { path: f, score: c.count * 2 + recencyScore * 5 };
  }).sort((a, b) => b.score - a.score).slice(0, 10);

  const repoFiles: RepoMapFile[] = [];
  let charBudget = tokens * 4;
  let text = '# Repo Map\n\n';
  charBudget -= text.length;

  for (const s of selected) {
    let content = '';
    try { content = fs.readFileSync(path.join(root, s.path), 'utf8'); } catch { continue; }
    if (content.length > 200000) continue;
    const symbols = extractSymbols(content, s.path);
    const imports = extractImports(content);
    const line = `- ${s.path}${symbols.length ? ' :: ' + symbols.join(', ') : ''}${imports.length ? ' [imports: ' + imports.slice(0, 5).join(', ') + ']' : ''}\n`;
    if (line.length > charBudget && repoFiles.length > 0) break;
    charBudget -= line.length;
    if (charBudget < 0) break;
    repoFiles.push({ path: s.path, symbols, imports, score: s.score });
    text += line;
  }

  // Mark documentation separately so it does not dominate the code map.
  if (docScored.length > 0) {
    const header = '\nDocs (not code, no symbols):\n';
    if (charBudget > header.length + 4) {
      text += header;
      charBudget -= header.length;
      for (const d of docScored) {
        const line = `- ${d.path}\n`;
        if (line.length > charBudget && text.endsWith('\n')) break;
        if (charBudget < line.length) break;
        charBudget -= line.length;
        text += line;
      }
    }
  }

  const map: RepoMap = {
    root,
    tokens,
    generatedAt: new Date().toISOString(),
    files: repoFiles,
    text,
  };

  const mtimes = collectMtimes(root, files);
  writeCache(root, { mtimes, map });
  return map;
}

export function getRepoMap(options: RepoMapOptions = {}): RepoMap {
  const root = path.resolve(options.root ?? process.cwd());
  const tokens = Math.max(64, options.tokens ?? DEFAULT_TOKENS);
  const gitignore = loadGitignore(root);
  const files = walkFiles(root, gitignore);
  const mtimes = collectMtimes(root, files);
  const cached = readCache(root);
  if (cached && cached.map.tokens === tokens && mtimesEqual(cached.mtimes, mtimes)) {
    return cached.map;
  }
  return buildRepoMap({ root, tokens, ...options });
}

export function formatRepoMap(map: RepoMap): string {
  return map.text;
}

export const DEFAULT_REPO_MAP_TOKENS = DEFAULT_TOKENS;