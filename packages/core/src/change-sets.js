/**
 * Change sets for virCA: snapshot before an agent run, undo/redo.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
function csDir(root) {
    return path.join(root, '.virca', 'changesets');
}
function csFile(root) {
    return path.join(csDir(root), 'index.json');
}
function loadAll(root) {
    try {
        return JSON.parse(fs.readFileSync(csFile(root), 'utf8'));
    }
    catch {
        return [];
    }
}
function saveAll(root, list) {
    fs.mkdirSync(csDir(root), { recursive: true });
    fs.writeFileSync(csFile(root), JSON.stringify(list, null, 2));
}
export function recordChangeSet(root, files) {
    const cs = { id: 'cs_' + Date.now(), ts: Date.now(), files, undone: false };
    const list = loadAll(root);
    list.push(cs);
    while (list.length > 20)
        list.shift();
    saveAll(root, list);
    return cs;
}
export function getLastChangeSet(root) {
    const list = loadAll(root);
    for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i];
        if (c && !c.undone)
            return c;
    }
    return null;
}
export function getLastUndoneChangeSet(root) {
    const list = loadAll(root);
    for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i];
        if (c && c.undone)
            return c;
    }
    return null;
}
export function markUndone(root, id) {
    const list = loadAll(root);
    for (const c of list)
        if (c.id === id)
            c.undone = true;
    saveAll(root, list);
}
export function markRedone(root, id) {
    const list = loadAll(root);
    for (const c of list)
        if (c.id === id)
            c.undone = false;
    saveAll(root, list);
}
function isGitRepo(root) {
    try {
        execSync('git rev-parse --is-inside-work-tree', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
        return true;
    }
    catch {
        return false;
    }
}
export function hasForeignChanges(root, csFiles) {
    if (!isGitRepo(root))
        return false;
    try {
        const out1 = execSync('git diff --name-only HEAD', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const out2 = execSync('git diff --cached --name-only', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const changed = [...out1.split(/\r?\n/), ...out2.split(/\r?\n/)].map((s) => s.trim()).filter(Boolean);
        const set = new Set(csFiles);
        for (const f of changed) {
            if (!set.has(f))
                return true;
        }
        return false;
    }
    catch {
        return false;
    }
}
export function applyUndo(root, cs) {
    const restored = [];
    for (const f of cs.files) {
        const full = path.resolve(root, f.path);
        if (f.before === null) {
            try {
                if (fs.existsSync(full))
                    fs.unlinkSync(full);
            }
            catch { }
        }
        else {
            fs.mkdirSync(path.dirname(full), { recursive: true });
            fs.writeFileSync(full, f.before, 'utf8');
        }
        restored.push(f.path);
    }
    return restored;
}
export function applyRedo(root, cs) {
    const restored = [];
    for (const f of cs.files) {
        const full = path.resolve(root, f.path);
        if (f.after === null) {
            try {
                if (fs.existsSync(full))
                    fs.unlinkSync(full);
            }
            catch { }
        }
        else {
            fs.mkdirSync(path.dirname(full), { recursive: true });
            fs.writeFileSync(full, f.after, 'utf8');
        }
        restored.push(f.path);
    }
    return restored;
}
export function autoCommit(root, message, files) {
    if (!isGitRepo(root))
        return false;
    try {
        for (const f of files) {
            execSync('git add ' + JSON.stringify(f), { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
        }
        execSync('git commit -m ' + JSON.stringify(message), { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
        return true;
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=change-sets.js.map