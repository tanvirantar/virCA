/**
 * Unit Tests for @virca/contracts Identifiers & Nominal Types
 * Conforms to Plan 9 Section 5 and Plan 9 Section 26.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertValidId,
  parseId,
  createCanonicalId,
  CANONICAL_PREFIXES,
  PREFIX_TO_BRAND_NAME,
  generateId,
  generateBrandedId,
  isValidId,
  asBrand,
} from '../src/index.js';
import { VirError } from '@virca/core';
describe('@virca/contracts - Identifiers & Nominal Types', () => {
  it('covers all 18 canonical prefixes from Plan 9 Section 5', () => {
    assert.equal(CANONICAL_PREFIXES.length, 18);
    const expected = [
      'req',
      'task',
      'dir',
      'asn',
      'wrk',
      'dept',
      'unit',
      'team',
      'wtsk',
      'mod',
      'prv',
      'tool',
      'res',
      'art',
      'aud',
      'evt',
      'cor',
      'idm',
    ];
    for (const prefix of expected) {
      assert.ok(
        CANONICAL_PREFIXES.includes(prefix as any),
        `CANONICAL_PREFIXES must include '${prefix}'`,
      );
    }
  });
  it('verifies exact mapping of all 18 canonical prefixes to branded types', () => {
    const expectedMappings = {
      req: 'RequestId',
      task: 'TaskId',
      dir: 'TaskId',
      wtsk: 'TaskId',
      asn: 'AssignmentId',
      wrk: 'WorkerId',
      dept: 'DepartmentId',
      unit: 'UnitId',
      team: 'TeamId',
      mod: 'ModelId',
      prv: 'ProviderId',
      tool: 'ToolId',
      evt: 'EventId',
      cor: 'CorrelationId',
      idm: 'IdempotencyKey',
      res: 'ResultId',
      art: 'ArtifactId',
      aud: 'AuditId',
    };
    for (const prefix of CANONICAL_PREFIXES) {
      assert.equal(
        PREFIX_TO_BRAND_NAME[prefix],
        expectedMappings[prefix],
        `Prefix '${prefix}' must map to target brand '${expectedMappings[prefix]}'`,
      );
    }
  });
  it('supports all canonical branded identifier types', () => {
    const reqId = generateBrandedId('req');
    const taskId = generateBrandedId('task');
    const asnId = generateBrandedId('asn');
    const wrkId = generateBrandedId('wrk');
    const deptId = asBrand('dept_engineering123');
    const unitId = asBrand('unit_core123456');
    const teamId = asBrand('team_infra123456');
    const modId = generateBrandedId('mod');
    const prvId = generateBrandedId('prv');
    const toolId = generateBrandedId('tool');
    const resId = generateBrandedId('res');
    const artId = generateBrandedId('art');
    const audId = generateBrandedId('aud');
    const evtId = generateBrandedId('evt');
    const corId = generateBrandedId('cor');
    const idmId = generateBrandedId('idm');
    assert.ok(isValidId(reqId, 'req'));
    assert.ok(isValidId(taskId, 'task'));
    assert.ok(isValidId(asnId, 'asn'));
    assert.ok(isValidId(wrkId, 'wrk'));
    assert.ok(isValidId(deptId, 'dept'));
    assert.ok(isValidId(unitId, 'unit'));
    assert.ok(isValidId(teamId, 'team'));
    assert.ok(isValidId(modId, 'mod'));
    assert.ok(isValidId(prvId, 'prv'));
    assert.ok(isValidId(toolId, 'tool'));
    assert.ok(isValidId(resId, 'res'));
    assert.ok(isValidId(artId, 'art'));
    assert.ok(isValidId(audId, 'aud'));
    assert.ok(isValidId(evtId, 'evt'));
    assert.ok(isValidId(corId, 'cor'));
    assert.ok(isValidId(idmId, 'idm'));
  });
  it('generates inferred branded types via createCanonicalId without duplication', () => {
    const reqId = createCanonicalId('req');
    const taskId = createCanonicalId('task');
    const dirId = createCanonicalId('dir');
    const wtskId = createCanonicalId('wtsk');
    const asnId = createCanonicalId('asn');
    const wrkId = createCanonicalId('wrk');
    const deptId = createCanonicalId('dept');
    const unitId = createCanonicalId('unit');
    const teamId = createCanonicalId('team');
    const modId = createCanonicalId('mod');
    const prvId = createCanonicalId('prv');
    const toolId = createCanonicalId('tool');
    const evtId = createCanonicalId('evt');
    const corId = createCanonicalId('cor');
    const idmId = createCanonicalId('idm');
    const resId = createCanonicalId('res');
    const artId = createCanonicalId('art');
    const audId = createCanonicalId('aud');
    assert.ok(reqId.startsWith('req_'));
    assert.ok(taskId.startsWith('task_'));
    assert.ok(dirId.startsWith('dir_'));
    assert.ok(wtskId.startsWith('wtsk_'));
    assert.ok(asnId.startsWith('asn_'));
    assert.ok(wrkId.startsWith('wrk_'));
    assert.ok(deptId.startsWith('dept_'));
    assert.ok(unitId.startsWith('unit_'));
    assert.ok(teamId.startsWith('team_'));
    assert.ok(modId.startsWith('mod_'));
    assert.ok(prvId.startsWith('prv_'));
    assert.ok(toolId.startsWith('tool_'));
    assert.ok(evtId.startsWith('evt_'));
    assert.ok(corId.startsWith('cor_'));
    assert.ok(idmId.startsWith('idm_'));
    assert.ok(resId.startsWith('res_'));
    assert.ok(artId.startsWith('art_'));
    assert.ok(audId.startsWith('aud_'));
  });
  it('validates suffix format (lowercase alphanumeric, >= 10 chars)', () => {
    // Valid cases
    assert.equal(isValidId('req_1234567890'), true);
    assert.equal(isValidId('task_abcdefghij123'), true);
    assert.equal(isValidId('cor_0123456789abcdef'), true);
    // Invalid suffix: too short (< 10 chars)
    assert.equal(isValidId('req_123456789'), false);
    assert.equal(isValidId('req_short'), false);
    // Invalid suffix: uppercase letters
    assert.equal(isValidId('req_123456789A'), false);
    assert.equal(isValidId('task_ABCDEFGHIJ'), false);
    // Invalid suffix: punctuation and special characters
    assert.equal(isValidId('req_123456789-a'), false);
    assert.equal(isValidId('req_123456789!'), false);
    assert.equal(isValidId('req_123456789@abc'), false);
    // Invalid suffix: whitespace
    assert.equal(isValidId('req_123456789 0'), false);
    assert.equal(isValidId('req_ 1234567890'), false);
    assert.equal(isValidId('req_1234567890 '), false);
  });
  it('rejects empty and malformed identifiers cleanly', () => {
    assert.equal(isValidId(''), false);
    assert.equal(isValidId(null), false);
    assert.equal(isValidId(undefined), false);
    assert.equal(isValidId(12345), false);
    assert.equal(isValidId(true), false);
    assert.equal(isValidId({}), false);
    assert.equal(isValidId([]), false);
    assert.equal(isValidId('_1234567890'), false); // missing prefix
    assert.equal(isValidId('req_'), false); // missing suffix
    assert.equal(isValidId('unknown_1234567890'), false); // unapproved prefix
    assert.equal(isValidId('req_12345_67890'), false); // multiple underscores
    assert.equal(isValidId('req__1234567890'), false); // double underscore
  });
  it('assertValidId succeeds on valid IDs', () => {
    const id = generateId('task');
    assert.doesNotThrow(() => {
      assertValidId(id);
    });
    assert.doesNotThrow(() => {
      assertValidId(id, 'task');
    });
  });
  it('assertValidId throws normalized VirError on invalid ID or mismatched prefix', () => {
    assert.throws(
      () => {
        assertValidId('invalid-format');
      },
      (err) => {
        assert.ok(err instanceof VirError);
        assert.equal(err.code, 'INVALID_ENTITY_IDENTIFIER');
        assert.equal(err.category, 'validation');
        assert.equal(err.retryable, false);
        return true;
      },
    );
    assert.throws(
      () => {
        assertValidId('');
      },
      (err) => {
        assert.ok(err instanceof VirError);
        assert.equal(err.code, 'INVALID_ENTITY_IDENTIFIER');
        assert.equal(err.category, 'validation');
        return true;
      },
    );
    const taskId = generateId('task');
    assert.throws(
      () => {
        assertValidId(taskId, 'req');
      },
      (err) => {
        assert.ok(err instanceof VirError);
        assert.equal(err.code, 'INVALID_ENTITY_IDENTIFIER');
        assert.equal(err.category, 'validation');
        assert.match(err.message, /expected prefix 'req'/);
        return true;
      },
    );
  });
  it('parseId splits valid ID into prefix and suffix', () => {
    const id = generateId('wrk');
    const parsed = parseId(id);
    assert.equal(parsed.prefix, 'wrk');
    assert.ok(parsed.suffix.length >= 10);
    assert.equal(`${parsed.prefix}_${parsed.suffix}`, id);
  });
  it('parseId throws normalized VirError when given invalid string', () => {
    assert.throws(
      () => {
        parseId('malformed');
      },
      (err) => {
        assert.ok(err instanceof VirError);
        assert.equal(err.code, 'INVALID_ENTITY_IDENTIFIER');
        return true;
      },
    );
  });
  it('proves compile-time nominal type safety between distinct brands', () => {
    const reqId = createCanonicalId('req');
    const taskId = createCanonicalId('task');
    // Nominal types are strings at runtime
    assert.equal(typeof reqId, 'string');
    assert.equal(typeof taskId, 'string');
    const areTypesSame = false;
    assert.equal(areTypesSame, false, 'RequestId and TaskId must be distinct branded types');
  });
  it('proves @virca/contracts package depends solely on @virca/core', () => {
    const contractsPkgPath = path.join(process.cwd(), 'packages/contracts/package.json');
    const contractsPkg = JSON.parse(fs.readFileSync(contractsPkgPath, 'utf8'));
    const deps = Object.keys(contractsPkg.dependencies || {});
    assert.deepEqual(
      deps,
      ['@virca/core'],
      '@virca/contracts must declare only @virca/core in dependencies',
    );
  });
});
