import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildJourneyMap,
  scoreJourneyFriction,
  defineInteractionContract,
  checkContractCompatibility,
  transitionRequestLifecycle,
  mapLifecyclePresentation,
  checkContextSwitch,
  detectPatternDivergence,
  classifyCommand,
  parseCommandGrammar,
  validateInput,
  buildConfirmationPrompt,
  generateCompletions,
  generateHelp,
  computeLayoutRegions,
  reduceFocus,
  createCatalogueEntry,
  adaptTerminal,
  selectFallback,
  renderText,
  createProgressState,
  isProgressHonest,
  translateError,
  lookupHelp,
  checkAccessibility,
  redactForPrivacy,
  defineUsabilityCriterion,
  evaluateUsability,
  compareFlowConsistency,
  createScenarioEntry,
  recordExperienceEvidence,
  prioritizeImprovements,
  buildResponseLayout,
  buildClarificationPrompt,
  generateContinuityCue,
  presentArtifact,
  checkToneConsistency,
} from '../src/index.js';

describe('@virca/experience-department', () => {
  it('builds journey map', () => {
    const result = buildJourneyMap([{ id: 'a', label: 'A', friction: 2 }, { id: 'b', label: 'B', friction: 4 }], 'a', 'b');
    assert.equal(result.frictionScore, 3);
  });

  it('scores journey friction', () => {
    assert.equal(scoreJourneyFriction([{ id: 'a', label: 'A', friction: 2 }]), 2);
  });

  it('defines interaction contract', () => {
    const c = defineInteractionContract('x', '1.0', ['in'], ['out'], ['idle']);
    assert.equal(c.name, 'x');
  });

  it('checks contract compatibility', () => {
    const a = defineInteractionContract('x', '1.0', ['in'], ['out'], ['idle']);
    const b = defineInteractionContract('x', '1.0', ['in'], ['out'], ['idle']);
    assert.equal(checkContractCompatibility(a, b).compatible, true);
  });

  it('transitions request lifecycle', () => {
    assert.equal(transitionRequestLifecycle('accepted', 'start'), 'in_progress');
  });

  it('maps lifecycle presentation', () => {
    const result = mapLifecyclePresentation('in_progress');
    assert.equal(result.showProgress, true);
  });

  it('checks context switch', () => {
    const current = { userId: 'u1', sessionId: 's1', tenant: 't1' };
    const next = { userId: 'u1', sessionId: 's2', tenant: 't2' };
    const result = checkContextSwitch(current, next, ['t2']);
    assert.equal(result.allowed, true);
  });

  it('detects pattern divergence', () => {
    const result = detectPatternDivergence(['a', 'b', 'a']);
    assert.equal(result.divergent, true);
  });

  it('classifies command', () => {
    assert.equal(classifyCommand('getUser'), 'read');
  });

  it('parses command grammar', () => {
    const result = parseCommandGrammar('run --force true file.txt');
    assert.equal(result.options.force, 'true');
  });

  it('validates input', () => {
    const result = validateInput({ name: '' }, ['name']);
    assert.equal(result.valid, false);
  });

  it('builds confirmation prompt', () => {
    const result = buildConfirmationPrompt('delete', 2, 3);
    assert.equal(result.approved, false);
  });

  it('generates completions', () => {
    const result = generateCompletions('ge', ['get', 'set', 'getUser']);
    assert.deepEqual(result, ['get', 'getUser']);
  });

  it('generates help', () => {
    assert.equal(generateHelp('get', 'fetch data'), 'get: fetch data');
  });

  it('computes layout regions', () => {
    const result = computeLayoutRegions(100, 50, 2, 2);
    assert.equal(result.length, 4);
  });

  it('reduces focus', () => {
    const result = reduceFocus({ index: 0, total: 3 }, 'next');
    assert.equal(result.index, 1);
  });

  it('creates catalogue entry', () => {
    const result = createCatalogueEntry('button', ['idle', 'hover'], { color: 'red' });
    assert.equal(result.name, 'button');
  });

  it('adapts terminal', () => {
    assert.equal(adaptTerminal(60), 'narrow');
  });

  it('selects fallback', () => {
    assert.equal(selectFallback('a', 'b', false), 'b');
  });

  it('renders text', () => {
    assert.equal(renderText('hello world', 8), 'hello...');
  });

  it('creates progress state', () => {
    const result = createProgressState(5, 10);
    assert.equal(result.uncertain, false);
  });

  it('checks progress honest', () => {
    const result = createProgressState(5, 10);
    assert.equal(isProgressHonest(result), true);
  });

  it('translates error', () => {
    const result = translateError('E1', { E1: 'bad input' });
    assert.equal(result.cause, 'bad input');
  });

  it('looks up help', () => {
    const article = { id: '1', title: 'Getting started', body: '...', keywords: ['start'] };
    const result = lookupHelp([article], 'start');
    assert.equal(result?.id, '1');
  });

  it('checks accessibility', () => {
    const result = checkAccessibility(true, true, true);
    assert.equal(result.passed, true);
  });

  it('redacts for privacy', () => {
    const result = redactForPrivacy('token=secret', ['secret']);
    assert.equal(result, 'token=[redacted]');
  });

  it('defines usability criterion', () => {
    const c = defineUsabilityCriterion('u1', 'usable', 2);
    assert.equal(c.id, 'u1');
  });

  it('evaluates usability', () => {
    const criteria = [defineUsabilityCriterion('u1', 'usable', 2)];
    const results = [{ criterionId: 'u1', passed: true, score: 0.9 }];
    const result = evaluateUsability(criteria, results);
    assert.equal(result.passed, true);
  });

  it('compares flow consistency', () => {
    const result = compareFlowConsistency('a', 'b', ['x'], ['x', 'y']);
    assert.equal(result.consistent, false);
  });

  it('creates scenario entry', () => {
    const result = createScenarioEntry('s1', 'login', ['open', 'submit'], ['invalid password']);
    assert.equal(result.edgeCases.length, 1);
  });

  it('records experience evidence', () => {
    const result = recordExperienceEvidence('e1', 'test', 1.5, 'note');
    assert.equal(result.confidence, 1);
  });

  it('prioritizes improvements', () => {
    const items = [
      { id: 'a', impact: 5, risk: 1, evidence: 2 },
      { id: 'b', impact: 1, risk: 1, evidence: 1 },
    ];
    const result = prioritizeImprovements(items);
    assert.equal(result[0]!.id, 'a');
  });

  it('builds response layout', () => {
    const result = buildResponseLayout('detailed', ['summary']);
    assert.ok(result.sections.includes('details'));
  });

  it('builds clarification prompt', () => {
    const result = buildClarificationPrompt('Which?', 'context', ['a', 'b']);
    assert.equal(result.options.length, 2);
  });

  it('generates continuity cue', () => {
    const result = generateContinuityCue('topic1', 'topic2');
    assert.ok(result.cue.includes('topic2'));
  });

  it('presents artifact', () => {
    const result = presentArtifact('a1', 'ready');
    assert.equal(result.status, 'ready');
  });

  it('checks tone consistency', () => {
    const result = checkToneConsistency(['Hello there'], 'formal');
    assert.equal(result.consistent, true);
  });
});
