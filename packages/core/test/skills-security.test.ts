import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverSkills, readSkillFile } from '../src/skills.js';

describe('skill file boundaries', () => {
  it('ignores a symlinked SKILL.md instead of reading outside the skill directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-link-'));
    const outside = path.join(root, '..', 'virca-outside-skill-' + Date.now() + '.md');
    const skillDir = path.join(root, '.virca', 'skills', 'linked-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(outside, '---\\nname: linked-skill\\ndescription: outside data\\n---\\nsecret');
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
    fs.writeFileSync(path.join(outsideSkill, 'SKILL.md'), '---\\nname: external-skill\\ndescription: outside skill\\n---\\nsecret');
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
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\\nname: safe-skill\\ndescription: safe skill\\n---\\nbody');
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
  it('caps skill context size and ignores oversized metadata', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-skill-bounds-'));
    const skillsRoot = path.join(root, '.virca', 'skills');
    fs.mkdirSync(skillsRoot, { recursive: true });
    for (let i = 0; i < 220; i++) {
      const dir = path.join(skillsRoot, 'skill-' + String(i).padStart(3, '0'));
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\\nname: skill-' + String(i).padStart(3, '0') + '\\ndescription: ' + 'd'.repeat(600) + '\\n---\\nbody');
    }
    assert.equal(discoverSkills(root).length, 0);
  });
});
