import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSkillsContext, discoverSkills, readSkill, readSkillFile } from '../src/skills.js';

describe('skill file boundaries', () => {
  it('ignores a symlinked SKILL.md instead of reading outside the skill directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-link-'));
    const outside = path.join(root, '..', 'virca-outside-skill-' + Date.now() + '.md');
    const skillDir = path.join(root, '.virca', 'skills', 'linked-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(outside, '---\nname: linked-skill\ndescription: outside data\n---\nsecret');
    fs.symlinkSync(outside, path.join(skillDir, 'SKILL.md'));
    try {
      assert.deepEqual(discoverSkills(root), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(outside, { force: true });
    }
  });

  it('does not discover project skills through a symlinked skills directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-root-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-outside-'));
    const outsideSkill = path.join(outside, 'external-skill');
    fs.mkdirSync(outsideSkill);
    fs.writeFileSync(path.join(outsideSkill, 'SKILL.md'), '---\nname: external-skill\ndescription: outside skill\n---\nsecret');
    fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
    try {
      fs.symlinkSync(outside, path.join(root, '.virca', 'skills'), 'dir');
      assert.equal(discoverSkills(root).some((skill) => skill.name === 'external-skill'), false);
    } catch (error: any) {
      if (error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error;
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
  it('refuses skill file symlinks that resolve outside the skill directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-file-link-'));
    const outside = path.join(root, '..', 'virca-outside-file-' + Date.now() + '.txt');
    const skillDir = path.join(root, '.virca', 'skills', 'safe-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(outside, 'outside content');
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: safe-skill\ndescription: safe skill\n---\nbody');
    fs.symlinkSync(outside, path.join(skillDir, 'external.txt'));
    try {
      assert.equal(readSkillFile(root, 'safe-skill', 'external.txt'), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(outside, { force: true });
    }
  });
});


describe('skill resource bounds', () => {
  it('caps discovery and aggregate prompt context and skips oversized metadata', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-bounds-'));
    const skillsRoot = path.join(root, '.virca', 'skills');
    fs.mkdirSync(skillsRoot, { recursive: true });
    for (let i = 0; i < 220; i++) {
      const name = 'skill-' + String(i).padStart(3, '0');
      const dir = path.join(skillsRoot, name);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ' + name + '\ndescription: ' + 'd'.repeat(80) + '\n---\nbody');
    }
    const discovered = discoverSkills(root);
    assert.equal(discovered.length, 200);
    assert.ok(buildSkillsContext(root).length <= 12_000);

    const invalidDir = path.join(skillsRoot, 'aaa-oversized-description');
    fs.mkdirSync(invalidDir);
    fs.writeFileSync(path.join(invalidDir, 'SKILL.md'), '---\nname: aaa-oversized-description\ndescription: ' + 'x'.repeat(600) + '\n---\nbody');
    assert.equal(discoverSkills(root).some((skill) => skill.name === 'aaa-oversized-description'), false);
  });
});


describe('skill metadata and prompt context limits', () => {
  it('parses a valid skill whose frontmatter has an empty body', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-empty-'));
    const dir = path.join(root, '.virca', 'skills', 'empty-body');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: empty-body\ndescription: valid empty body\n---\n');
    try {
      const found = discoverSkills(root);
      assert.equal(found.length, 1);
      assert.equal(found[0]?.name, 'empty-body');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps skill context within its documented character budget', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-context-'));
    const skillsRoot = path.join(root, '.virca', 'skills');
    fs.mkdirSync(skillsRoot, { recursive: true });
    for (let i = 0; i < 200; i++) {
      const name = 'large-skill-' + String(i).padStart(3, '0');
      const dir = path.join(skillsRoot, name);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ' + name + '\ndescription: ' + 'd'.repeat(512) + '\n---\nbody');
    }
    try {
      assert.ok(buildSkillsContext(root).length <= 12_000);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});


describe('skill bounded reader integrity', () => {
  it('rejects invalid UTF-8 and oversized files without returning partial content', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-read-integrity-'));
    const dir = path.join(root, '.virca', 'skills', 'integrity-skill');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: integrity-skill\ndescription: reader integrity\n---\nbody');
    fs.writeFileSync(path.join(dir, 'invalid.txt'), Buffer.from([0xff, 0xfe, 0xfd]));
    fs.writeFileSync(path.join(dir, 'oversized.txt'), Buffer.alloc(128_001, 0x61));
    try {
      assert.equal(readSkillFile(root, 'integrity-skill', 'invalid.txt'), null);
      assert.equal(readSkillFile(root, 'integrity-skill', 'oversized.txt'), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});


describe('skill file lookup ergonomics and path validation', () => {
  it('returns null for malformed, absolute, and traversal paths without throwing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-path-validation-'));
    const dir = path.join(root, '.virca', 'skills', 'path-skill');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\\nname: path-skill\\ndescription: path validation\\n---\\nbody');
    fs.writeFileSync(path.join(dir, 'guide.md'), 'safe guide');
    try {
      assert.equal(readSkillFile(root, 'path-skill', '../outside.txt'), null);
      assert.equal(readSkillFile(root, 'path-skill', '..\\\\outside.txt'), null);
      assert.equal(readSkillFile(root, 'path-skill', '/etc/passwd'), null);
      assert.equal(readSkillFile(root, 'path-skill', 'C:\\\\Windows\\\\win.ini'), null);
      assert.equal(readSkillFile(root, 'path-skill', 'nested/../../outside.txt'), null);
      assert.equal(readSkillFile(root, 'path-skill', 'bad\\0path'), null);
      assert.equal(readSkillFile(root, 'path-skill', ''), null);
      assert.equal(readSkillFile(root, 'path-skill', 'guide.md'), 'safe guide');
      assert.equal(readSkillFile(root, 'missing-skill', 'guide.md'), null);
      assert.equal(readSkillFile(root, 'path-skill', 42 as any), null);
      assert.equal(readSkillFile(root, 'path-skill', null as any), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('lists only regular skill files in deterministic order', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-listing-'));
    const dir = path.join(root, '.virca', 'skills', 'listing-skill');
    fs.mkdirSync(path.join(dir, 'nested-directory'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\\nname: listing-skill\\ndescription: listing\\n---\\nbody');
    fs.writeFileSync(path.join(dir, 'z-guide.md'), 'z');
    fs.writeFileSync(path.join(dir, 'a-guide.md'), 'a');
    try {
      const detail = readSkill(root, 'listing-skill');
      assert.deepEqual(detail?.files, ['a-guide.md', 'z-guide.md']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
