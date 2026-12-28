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
const DEFAULT_TOKENS = 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.virca']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar', '.gz', '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.mov', '.avi', '.exe', '.dll', '.so', '.dylib', '.bin']);
function isBinary(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (BINARY_EXT.has(ext))
        return true;
    try {
        const buf = fs.readFileSync(filePath);
        const sample = buf.slice(0, 1024);
        for (let i = 0; i < sample.length; i++) {
            if (sample[i] === 0)
                return true;
        }
    }
    catch {
        return true;
    }
    return false;
}
function loadGitignore(root) {
    const p = path.join(root, '.gitignore');
    try {
        return fs.readFileSync(p, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    }
    catch {
        return [];
    }
}
function ignoredByGitignore(rel, patterns) {
    for (const pat of patterns) {
        const clean = pat.replace(/^!/, '').replace(/\/$/, '');
        if (pat.startsWith('!'))
            continue;
        if (clean.includes('*')) {
            const re = new RegExp('^' + clean.replace(/\*/g, '.*') + '$');
            if (re.test(path.basename(rel)) || re.test(rel))
                return true;
        }
        else {
            if (rel === clean || rel.startsWith(clean + '/') || path.basename(rel) === clean)
                return true;
        }
    }
    return false;
}
function walkFiles(root, gitignore) {
    const out = [];
    function walk(dir) {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of entries) {
            const full = path.join(dir, e.name);
            const rel = path.relative(root, full);
            if (e.isDirectory()) {
                if (SKIP_DIRS.has(e.name))
                    continue;
                if (ignoredByGitignore(rel + '/', gitignore))
                    continue;
                walk(full);
            }
            else if (e.isFile()) {
                if (ignoredByGitignore(rel, gitignore))
                    continue;
                if (isBinary(full))
                    continue;
                out.push(rel);
            }
        }
    }
    walk(root);
    return out;
}
function gitChurn(root) {
    const map = new Map();
    try {
        const out = execSync('git log --name-only --pretty=format:COMMIT%x09%ct', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 });
        let currentTs = Date.now() / 1000;
        for (const line of out.split(/\r?\n/)) {
            if (line.startsWith('COMMIT\t')) {
                currentTs = Number(line.split('\t')[1]) || currentTs;
                continue;
            }
            const f = line.trim();
            if (!f)
                continue;
            const existing = map.get(f) ?? { count: 0, recency: 0 };
            existing.count += 1;
            if (currentTs > existing.recency)
                existing.recency = currentTs;
            map.set(f, existing);
        }
    }
    catch { /* not a git repo or git missing */ }
    return map;
}
function extractSymbols(content, filePath) {
    const symbols = [];
    const ext = path.extname(filePath).toLowerCase();
    const codeExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt', '.cs', '.rb', '.php']);
    if (!codeExts.has(ext))
        return symbols;
    const lines = content.split(/\r?\n/);
    const patterns = [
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
                const name = (m[m.length - 1] || m[1]);
                if (name && !symbols.includes(name))
                    symbols.push(name);
            }
        }
        if (symbols.length >= 20)
            break;
    }
    return symbols;
}
function extractImports(content) {
    const imports = [];
    const re = /(?:import|require)\s*\(?['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(content)) !== null) {
        const imp = m[1];
        if (!imports.includes(imp))
            imports.push(imp);
        if (imports.length >= 15)
            break;
    }
    return imports;
}
function cachePath(root) {
    return path.join(root, '.virca', 'repo-map.json');
}
function readCache(root) {
    try {
        const raw = fs.readFileSync(cachePath(root), 'utf8');
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
function writeCache(root, data) {
    try {
        fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
        fs.writeFileSync(cachePath(root), JSON.stringify(data));
    }
    catch { /* ignore */ }
}
function collectMtimes(root, files) {
    const mtimes = {};
    for (const f of files) {
        try {
            mtimes[f] = fs.statSync(path.join(root, f)).mtimeMs;
        }
        catch {
            mtimes[f] = 0;
        }
    }
    return mtimes;
}
function mtimesEqual(a, b) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length)
        return false;
    for (const k of ka)
        if (a[k] !== b[k])
            return false;
    return true;
}
export function buildRepoMap(options = {}) {
    const root = path.resolve(options.root ?? process.cwd());
    const tokens = Math.max(64, options.tokens ?? DEFAULT_TOKENS);
    const gitignore = loadGitignore(root);
    const files = walkFiles(root, gitignore);
    const churn = gitChurn(root);
    const maxFiles = options.maxFiles ?? Math.min(files.length, 200);
    const scored = files.map((f) => {
        const c = churn.get(f) ?? { count: 0, recency: 0 };
        const now = Date.now() / 1000;
        const recencyScore = c.recency > 0 ? Math.max(0, 1 - (now - c.recency) / (90 * 24 * 3600)) : 0;
        const score = c.count * 2 + recencyScore * 5 + (f.includes('index') ? 1 : 0);
        return { path: f, score };
    });
    scored.sort((a, b) => b.score - a.score);
    const selected = scored.slice(0, maxFiles);
    const repoFiles = [];
    let charBudget = tokens * 4;
    let text = '# Repo Map\n\n';
    charBudget -= text.length;
    for (const s of selected) {
        let content = '';
        try {
            content = fs.readFileSync(path.join(root, s.path), 'utf8');
        }
        catch {
            continue;
        }
        if (content.length > 200000)
            continue;
        const symbols = extractSymbols(content, s.path);
        const imports = extractImports(content);
        const line = `- ${s.path}${symbols.length ? ' :: ' + symbols.join(', ') : ''}${imports.length ? ' [imports: ' + imports.slice(0, 5).join(', ') + ']' : ''}\n`;
        if (line.length > charBudget && repoFiles.length > 0)
            break;
        charBudget -= line.length;
        if (charBudget < 0)
            break;
        repoFiles.push({ path: s.path, symbols, imports, score: s.score });
        text += line;
    }
    const map = {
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
export function getRepoMap(options = {}) {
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
export function formatRepoMap(map) {
    return map.text;
}
export const DEFAULT_REPO_MAP_TOKENS = DEFAULT_TOKENS;
//# sourceMappingURL=repo-map.js.map