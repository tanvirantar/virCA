import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  captureBrief,
  normalizeBrief,
  detectBriefGaps,
  buildAudienceProfile,
  extractRequirements,
  prioritizeRequirements,
  checkRequirementConflicts,
  feasibilityScreen,
  versionBrief,
  briefChangeImpact,
  clusterIdeas,
  scoreNovelty,
  scoreDifferentiation,
  scoreConcept,
  analyzeTradeoffs,
  checkToneHeadlineConsistency,
  buildSelectionRecord,
  checkCopy,
  buildAssetSpec,
  computeLayoutGrid,
  buildMotionAudioSpec,
  buildVariantPlan,
  buildVariantManifest,
  adaptFormat,
  applyBrandPrinciples,
  defineDesignToken,
  resolveDesignToken,
  buildComponentSpec,
  typeScale,
  contrastRatio,
  checkInclusiveLanguage,
  systemChangeImpact,
  governanceDecision,
  buildReviewPlan,
  clusterFeedback,
  prioritizeFeedback,
  checkConsistency,
  buildRevisionDiff,
  trackRevision,
  buildReadinessChecklist,
  buildAssetCatalogEntry,
  searchAssetCatalog,
  checkDuplicateAssets,
  checkPackageIntegrity,
  buildDeliveryBundle,
  buildRightsSummary,
  buildChannelSpec,
  adaptToChannel,
  buildReleaseHandoffChecklist,
} from '../src/index.js';

describe('@virca/creative-department', () => {
  const brief = captureBrief({ id: 'b1', title: 't', objective: 'obj', audience: 'a', deliverables: ['d1'], constraints: ['c1'] });

  it('captures brief', () => {
    assert.equal(brief.id, 'b1');
  });

  it('normalizes brief', () => {
    const n = normalizeBrief({ ...brief, title: '  t  ' });
    assert.equal(n.title, 't');
  });

  it('detects brief gaps', () => {
    const gaps = detectBriefGaps({ ...brief, objective: '' });
    assert.equal(gaps.length, 1);
  });

  it('builds audience profile', () => {
    const profile = buildAudienceProfile({ segment: 's', needs: ['n'], channels: ['c'] });
    assert.equal(profile.segment, 's');
  });

  it('extracts requirements', () => {
    const reqs = extractRequirements(brief);
    assert.equal(reqs.length, 1);
  });

  it('prioritizes requirements', () => {
    const reqs = extractRequirements(brief);
    const sorted = prioritizeRequirements(reqs);
    assert.equal(sorted.length, 1);
  });

  it('checks requirement conflicts', () => {
    const reqs = [{ id: 'r1', text: 'no red', priority: 'must' as const, source: 'b1' }, { id: 'r2', text: 'red logo', priority: 'must' as const, source: 'b1' }];
    const conflicts = checkRequirementConflicts(reqs);
    assert.equal(conflicts.length, 1);
  });

  it('feasibility screen', () => {
    const result = feasibilityScreen(brief, []);
    assert.equal(result.warnings.length, 1);
  });

  it('versions brief', () => {
    const v = versionBrief(brief, '1.0', ['change'], true);
    assert.equal(v.approved, true);
  });

  it('brief change impact', () => {
    const impacts = briefChangeImpact(brief, { ...brief, objective: 'new' });
    assert.deepEqual(impacts, ['objective changed']);
  });

  it('clusters ideas', () => {
    const clusters = clusterIdeas([{ id: 'i1', text: 't', tags: ['tag1'] }]);
    assert.equal(clusters.get('tag1')!.length, 1);
  });

  it('scores novelty', () => {
    const score = scoreNovelty({ id: 'i1', text: 't', tags: [] }, []);
    assert.equal(score.score, 1);
  });

  it('scores differentiation', () => {
    const score = scoreDifferentiation({ id: 'i1', text: 'unique idea', tags: [] }, ['competitor']);
    assert.equal(score.score, 1);
  });

  it('scores concept', () => {
    const score = scoreConcept('c1', [{ name: 'a', weight: 1, score: 0.8 }]);
    assert.equal(score.total, 0.8);
  });

  it('analyzes tradeoffs', () => {
    const tradeoffs = analyzeTradeoffs([{ id: 'a', scores: { x: 1 } }, { id: 'b', scores: { x: 2 } }], 'x');
    assert.equal(tradeoffs.length, 1);
  });

  it('checks tone headline consistency', () => {
    const result = checkToneHeadlineConsistency('formal', ['Hello!']);
    assert.equal(result.consistent, false);
  });

  it('builds selection record', () => {
    const record = buildSelectionRecord({ selectedConceptId: 'c1', rationale: 'r', alternatives: ['a'], approvedBy: 'u', date: '2026-01-01' });
    assert.equal(record.selectedConceptId, 'c1');
  });

  it('checks copy', () => {
    const result = checkCopy({ text: 'intro body conclusion formal', requiredSections: ['intro', 'conclusion'], targetTone: 'formal' });
    assert.equal(result.toneMatch, true);
  });

  it('builds asset spec', () => {
    const spec = buildAssetSpec({ id: 'a1', type: 'image', width: 100, height: 100, format: 'png' });
    assert.equal(spec.id, 'a1');
  });

  it('computes layout grid', () => {
    const grid = computeLayoutGrid(12, 8, 16);
    assert.equal(grid.spacing, 24);
  });

  it('builds motion audio spec', () => {
    const spec = buildMotionAudioSpec(1000, [0, 500], ['cue']);
    assert.equal(spec.durationMs, 1000);
  });

  it('builds variant plan', () => {
    const plan = buildVariantPlan('a1', [{ name: 'thumb', format: 'png', dimensions: '100x100' }]);
    assert.equal(plan.variants.length, 1);
  });

  it('builds variant manifest', () => {
    const plan = buildVariantPlan('a1', [{ name: 'thumb', format: 'png', dimensions: '100x100' }]);
    const manifest = buildVariantManifest(plan);
    assert.equal(manifest.entries.length, 1);
  });

  it('adapts format', () => {
    const spec = buildAssetSpec({ id: 'a1', type: 'image', width: 100, height: 100, format: 'png' });
    const adapted = adaptFormat(spec, 'jpg');
    assert.equal(adapted.format, 'jpg');
  });

  it('applies brand principles', () => {
    const result = applyBrandPrinciples('content with principle', ['principle']);
    assert.equal(result.compliant, true);
  });

  it('defines and resolves design token', () => {
    const token = defineDesignToken('color-primary', '#ff0000', 'color');
    assert.equal(resolveDesignToken([token], 'color-primary'), '#ff0000');
  });

  it('builds component spec', () => {
    const spec = buildComponentSpec('Button', ['default', 'hover'], ['label']);
    assert.equal(spec.name, 'Button');
  });

  it('computes type scale', () => {
    const scale = typeScale(16, 1.25, 3);
    assert.equal(scale.length, 3);
  });

  it('computes contrast ratio', () => {
    const ratio = contrastRatio('#ffffff', '#000000');
    assert.ok(ratio > 1);
  });

  it('checks inclusive language', () => {
    const result = checkInclusiveLanguage('Hello guys');
    assert.equal(result.readable, false);
  });

  it('system change impact', () => {
    const impact = systemChangeImpact('Button', ['Card'], false);
    assert.equal(impact.compatible, true);
  });

  it('governance decision', () => {
    assert.equal(governanceDecision({ riskLevel: 'low', hasEvidence: false, hasOwner: true }), 'approve');
  });

  it('builds review plan', () => {
    const plan = buildReviewPlan({ criteria: ['c1'], reviewers: ['r1'], scope: 's', dueDate: '2026-01-01' });
    assert.equal(plan.scope, 's');
  });

  it('clusters feedback', () => {
    const clusters = clusterFeedback([{ id: 'f1', text: 'color issue' }, { id: 'f2', text: 'color contrast' }]);
    assert.equal(clusters.length, 1);
  });

  it('prioritizes feedback', () => {
    const clusters = clusterFeedback([{ id: 'f1', text: 'color issue' }]);
    const sorted = prioritizeFeedback(clusters);
    assert.equal(sorted.length, 1);
  });

  it('checks consistency', () => {
    const result = checkConsistency({ content: 'brand principle objective', brandTerms: ['brand'], briefObjectives: ['objective'] });
    assert.equal(result.brandConsistent, true);
  });

  it('builds revision diff', () => {
    const diff = buildRevisionDiff('1.0', '1.1', ['change']);
    assert.equal(diff.changes.length, 1);
  });

  it('tracks revision', () => {
    const tracker = trackRevision('r1', 'open', ['item']);
    assert.equal(tracker.status, 'open');
  });

  it('builds readiness checklist', () => {
    const checklist = buildReadinessChecklist([{ name: 'n', done: true }]);
    assert.equal(checklist.ready, true);
  });

  it('builds asset catalog entry', () => {
    const entry = buildAssetCatalogEntry({ id: 'a1', name: 'logo', tags: ['brand'] });
    assert.equal(entry.searchable, true);
  });

  it('searches asset catalog', () => {
    const entry = buildAssetCatalogEntry({ id: 'a1', name: 'logo', tags: ['brand'] });
    const results = searchAssetCatalog([entry], 'logo');
    assert.equal(results.length, 1);
  });

  it('checks duplicate assets', () => {
    const duplicates = checkDuplicateAssets([{ id: 'a1', hash: 'h1' }, { id: 'a2', hash: 'h1' }]);
    assert.deepEqual(duplicates, ['a2']);
  });

  it('checks package integrity', () => {
    const result = checkPackageIntegrity(['a.txt'], ['a.txt'], true);
    assert.equal(result.valid, true);
  });

  it('builds delivery bundle', () => {
    const bundle = buildDeliveryBundle(['a.txt'], [10]);
    assert.equal(bundle.totalSize, 10);
  });

  it('builds rights summary', () => {
    const summary = buildRightsSummary({ assetId: 'a1', license: 'MIT', attribution: 'author' });
    assert.equal(summary.license, 'MIT');
  });

  it('builds channel spec', () => {
    const spec = buildChannelSpec('web', 1920, 1080, { top: 0, right: 0, bottom: 0, left: 0 });
    assert.equal(spec.channel, 'web');
  });

  it('adapts to channel', () => {
    const spec = buildChannelSpec('web', 1920, 1080, { top: 0, right: 0, bottom: 0, left: 0 });
    const result = adaptToChannel({ width: 100, height: 100 }, spec);
    assert.equal(result.fits, true);
  });

  it('builds release handoff checklist', () => {
    const checklist = buildReleaseHandoffChecklist([{ name: 'n', done: true }]);
    assert.equal(checklist.complete, true);
  });
});
