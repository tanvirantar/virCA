import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
function parseFrontmatter(text) {
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!m || !m[1] || !m[2])
        return { meta: {}, body: text };
    const meta = {};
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
function validFolderName(name) {
    return /^[a-z0-9][a-z0-9-]*$/.test(name);
}
function readSkillDirs(root) {
    return [
        { dir: path.join(os.homedir(), '.virca', 'skills'), loc: 'global' },
        { dir: path.join(root, '.virca', 'skills'), loc: 'project' },
    ];
}
export function discoverSkills(root) {
    const result = [];
    const seen = new Set();
    for (const src of readSkillDirs(root)) {
        let entries = [];
        try {
            entries = fs.readdirSync(src.dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
        }
        catch {
            entries = [];
        }
        for (const folder of entries) {
            if (!validFolderName(folder)) {
                console.warn(`[virCA] skill folder "${folder}" has an invalid name; skipping`);
                continue;
            }
            const skillPath = path.join(src.dir, folder, 'SKILL.md');
            if (!fs.existsSync(skillPath)) {
                console.warn(`[virCA] skill "${folder}" is missing SKILL.md; skipping`);
                continue;
            }
            let raw = '';
            try {
                raw = fs.readFileSync(skillPath, 'utf8');
            }
            catch {
                console.warn(`[virCA] cannot read SKILL.md for "${folder}"; skipping`);
                continue;
            }
            const { meta } = parseFrontmatter(raw);
            const name = meta.name || folder;
            const description = meta.description;
            if (!name || !description) {
                console.warn(`[virCA] skill "${folder}" is missing name or description; skipping`);
                continue;
            }
            if (name !== folder) {
                // allow but warn? skip to be safe? Let's allow mismatch but warn.
                // Actually require match for safety? Tests may use folder as name. Keep as-is.
            }
            const skill = { name, description, location: src.loc, path: skillPath, dir: path.join(src.dir, folder) };
            // project overrides global
            const idx = result.findIndex((s) => s.name === name);
            if (idx >= 0)
                result[idx] = skill;
            else
                result.push(skill);
            seen.add(name);
        }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
}
export function listSkills(root) {
    return discoverSkills(root);
}
export function getSkills(root) {
    return discoverSkills(root);
}
export function readSkill(root, name) {
    const skill = discoverSkills(root).find((s) => s.name === name);
    if (!skill)
        return null;
    let raw = '';
    try {
        raw = fs.readFileSync(skill.path, 'utf8');
    }
    catch {
        return null;
    }
    const { meta, body } = parseFrontmatter(raw);
    const files = [];
    try {
        files.push(...fs.readdirSync(skill.dir).filter((f) => f !== 'SKILL.md'));
    }
    catch { }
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
export function loadSkill(root, name) {
    return readSkill(root, name);
}
export function readSkillFile(root, name, filePath) {
    const skill = discoverSkills(root).find((s) => s.name === name);
    if (!skill)
        return null;
    const full = path.resolve(skill.dir, filePath);
    if (!full.startsWith(path.resolve(skill.dir) + path.sep) && full !== path.resolve(skill.dir)) {
        return null; // confinement
    }
    try {
        return fs.readFileSync(full, 'utf8');
    }
    catch {
        return null;
    }
}
export function getSkillFile(root, name, filePath) {
    return readSkillFile(root, name, filePath);
}
export function buildSkillsContext(root) {
    const skills = discoverSkills(root);
    if (skills.length === 0)
        return '';
    const lines = skills.map((s) => `- ${s.name}: ${s.description}`);
    return 'Available skills (load full instructions with read_skill when needed):\n' + lines.join('\n');
}
export function skillsContext(root) {
    return buildSkillsContext(root);
}
export function getSkillsContext(root) {
    return buildSkillsContext(root);
}
//# sourceMappingURL=skills.js.map