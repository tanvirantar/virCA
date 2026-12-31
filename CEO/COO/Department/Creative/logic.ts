export interface CreativeBrief {
  readonly id: string;
  readonly title: string;
  readonly objective: string;
  readonly audience: string;
  readonly deliverables: readonly string[];
  readonly constraints: readonly string[];
}

export function captureBrief(input: { readonly id: string; readonly title: string; readonly objective: string; readonly audience: string; readonly deliverables: readonly string[]; readonly constraints: readonly string[] }): CreativeBrief {
  if (input.id.trim().length === 0) throw new Error('id required');
  return { ...input };
}

export function normalizeBrief(brief: CreativeBrief): CreativeBrief {
  return {
    ...brief,
    title: brief.title.trim(),
    objective: brief.objective.trim(),
    audience: brief.audience.trim(),
    deliverables: brief.deliverables.map((d) => d.trim()).filter((d) => d.length > 0),
    constraints: brief.constraints.map((c) => c.trim()).filter((c) => c.length > 0),
  };
}

export interface BriefGap {
  readonly field: string;
  readonly severity: 'low' | 'medium' | 'high';
  readonly message: string;
}

export function detectBriefGaps(brief: CreativeBrief): BriefGap[] {
  const gaps: BriefGap[] = [];
  if (brief.objective.trim().length === 0) gaps.push({ field: 'objective', severity: 'high', message: 'missing objective' });
  if (brief.audience.trim().length === 0) gaps.push({ field: 'audience', severity: 'high', message: 'missing audience' });
  if (brief.deliverables.length === 0) gaps.push({ field: 'deliverables', severity: 'medium', message: 'no deliverables' });
  return gaps;
}

export interface AudienceProfile {
  readonly segment: string;
  readonly needs: string[];
  readonly channels: string[];
  readonly riskNotes: string[];
}

export function buildAudienceProfile(input: { readonly segment: string; readonly needs: readonly string[]; readonly channels: readonly string[]; readonly riskNotes?: readonly string[] }): AudienceProfile {
  return { segment: input.segment, needs: [...input.needs], channels: [...input.channels], riskNotes: [...(input.riskNotes ?? [])] };
}

export interface CreativeRequirement {
  readonly id: string;
  readonly text: string;
  readonly priority: 'must' | 'should' | 'could';
  readonly source: string;
}

export function extractRequirements(brief: CreativeBrief): CreativeRequirement[] {
  return brief.deliverables.map((d, i) => ({ id: `req-${i + 1}`, text: d, priority: 'must', source: brief.id }));
}

export function prioritizeRequirements(reqs: readonly CreativeRequirement[], priorityOrder: readonly CreativeRequirement['priority'][] = ['must', 'should', 'could']): CreativeRequirement[] {
  const rank = (p: CreativeRequirement['priority']) => priorityOrder.indexOf(p);
  return [...reqs].sort((a, b) => rank(a.priority) - rank(b.priority));
}

export interface RequirementConflict {
  readonly left: string;
  readonly right: string;
  readonly reason: string;
}

export function checkRequirementConflicts(reqs: readonly CreativeRequirement[]): RequirementConflict[] {
  const conflicts: RequirementConflict[] = [];
  const texts = reqs.map((r) => r.text.toLowerCase());
  for (let i = 0; i < texts.length; i += 1) {
    for (let j = i + 1; j < texts.length; j += 1) {
      if (texts[i]!.includes('no') && texts[j]!.includes(texts[i]!.replace('no ', ''))) {
        conflicts.push({ left: reqs[i]!.id, right: reqs[j]!.id, reason: 'contradiction' });
      }
    }
  }
  return conflicts;
}

export interface FeasibilityResult {
  readonly feasible: boolean;
  readonly blockers: string[];
  readonly warnings: string[];
}

export function feasibilityScreen(brief: CreativeBrief, availableResources: readonly string[]): FeasibilityResult {
  const blockers: string[] = [];
  const warnings: string[] = [];
  for (const c of brief.constraints) {
    if (!availableResources.includes(c)) warnings.push(`resource not confirmed: ${c}`);
  }
  if (brief.deliverables.length > 10) blockers.push('too many deliverables');
  return { feasible: blockers.length === 0, blockers, warnings };
}

export interface BriefVersion {
  readonly briefId: string;
  readonly version: string;
  readonly changes: string[];
  readonly approved: boolean;
}

export function versionBrief(brief: CreativeBrief, version: string, changes: readonly string[], approved: boolean): BriefVersion {
  return { briefId: brief.id, version, changes: [...changes], approved };
}

export function briefChangeImpact(oldBrief: CreativeBrief, newBrief: CreativeBrief): string[] {
  const impacts: string[] = [];
  if (oldBrief.objective !== newBrief.objective) impacts.push('objective changed');
  if (oldBrief.audience !== newBrief.audience) impacts.push('audience changed');
  const oldD = new Set(oldBrief.deliverables);
  const newD = new Set(newBrief.deliverables);
  if ([...newD].some((d) => !oldD.has(d))) impacts.push('deliverables added');
  if ([...oldD].some((d) => !newD.has(d))) impacts.push('deliverables removed');
  return impacts;
}

// Unit 02: Concept & Ideation

export interface Idea {
  readonly id: string;
  readonly text: string;
  readonly tags: readonly string[];
}

export function clusterIdeas(ideas: readonly Idea[]): Map<string, Idea[]> {
  const clusters = new Map<string, Idea[]>();
  for (const idea of ideas) {
    const key = idea.tags[0] ?? 'general';
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key)!.push(idea);
  }
  return clusters;
}

export interface NoveltyScore {
  readonly ideaId: string;
  readonly score: number;
  readonly rationale: string;
}

export function scoreNovelty(idea: Idea, existingIdeas: readonly Idea[]): NoveltyScore {
  const overlap = existingIdeas.filter((e) => e.text.toLowerCase() === idea.text.toLowerCase()).length;
  const score = overlap === 0 ? 1 : 1 / (overlap + 1);
  return { ideaId: idea.id, score, rationale: overlap === 0 ? 'unique' : 'overlaps existing' };
}

export interface DifferentiationScore {
  readonly ideaId: string;
  readonly score: number;
}

export function scoreDifferentiation(idea: Idea, competitors: readonly string[]): DifferentiationScore {
  const lower = idea.text.toLowerCase();
  const overlapCount = competitors.filter((c) => lower.includes(c.toLowerCase())).length;
  const score = competitors.length > 0 ? 1 - overlapCount / competitors.length : 1;
  return { ideaId: idea.id, score };
}

export interface ConceptScore {
  readonly conceptId: string;
  readonly total: number;
  readonly breakdown: Record<string, number>;
}

export function scoreConcept(conceptId: string, criteria: readonly { readonly name: string; readonly weight: number; readonly score: number }[]): ConceptScore {
  const breakdown: Record<string, number> = {};
  let total = 0;
  let weightSum = 0;
  for (const c of criteria) {
    breakdown[c.name] = c.score * c.weight;
    total += c.score * c.weight;
    weightSum += c.weight;
  }
  const normalized = weightSum > 0 ? total / weightSum : 0;
  return { conceptId, total: normalized, breakdown };
}

export interface Tradeoff {
  readonly optionA: string;
  readonly optionB: string;
  readonly dimension: string;
  readonly winner: string;
  readonly note: string;
}

export function analyzeTradeoffs(options: readonly { readonly id: string; readonly scores: Record<string, number> }[], dimension: string): Tradeoff[] {
  const result: Tradeoff[] = [];
  for (let i = 0; i < options.length; i += 1) {
    for (let j = i + 1; j < options.length; j += 1) {
      const a = options[i]!;
      const b = options[j]!;
      const sa = a.scores[dimension] ?? 0;
      const sb = b.scores[dimension] ?? 0;
      result.push({ optionA: a.id, optionB: b.id, dimension, winner: sa >= sb ? a.id : b.id, note: `${sa} vs ${sb}` });
    }
  }
  return result;
}

export interface ToneHeadlineCheck {
  readonly consistent: boolean;
  readonly issues: string[];
}

export function checkToneHeadlineConsistency(tone: string, headlines: readonly string[]): ToneHeadlineCheck {
  const issues: string[] = [];
  const t = tone.toLowerCase();
  for (const h of headlines) {
    if (t.includes('formal') && h.includes('!')) issues.push(`headline "${h}" too casual for formal tone`);
  }
  return { consistent: issues.length === 0, issues };
}

export interface SelectionRecord {
  readonly selectedConceptId: string;
  readonly rationale: string;
  readonly alternatives: string[];
  readonly approvedBy: string;
  readonly date: string;
}

export function buildSelectionRecord(input: { readonly selectedConceptId: string; readonly rationale: string; readonly alternatives: readonly string[]; readonly approvedBy: string; readonly date: string }): SelectionRecord {
  if (input.selectedConceptId.trim().length === 0) throw new Error('selectedConceptId required');
  return { ...input, alternatives: [...input.alternatives] };
}

// Unit 03: Creative Production & Asset Craft

export interface CopyCheckResult {
  readonly structureScore: number;
  readonly clarityScore: number;
  readonly toneMatch: boolean;
  readonly issues: string[];
}

export function checkCopy(input: { readonly text: string; readonly requiredSections: readonly string[]; readonly targetTone: string }): CopyCheckResult {
  const issues: string[] = [];
  const lower = input.text.toLowerCase();
  const structureScore = input.requiredSections.filter((s) => lower.includes(s.toLowerCase())).length / Math.max(1, input.requiredSections.length);
  const clarityScore = input.text.split(/\s+/).length > 5 ? 0.8 : 0.4;
  const toneMatch = lower.includes(input.targetTone.toLowerCase());
  if (!toneMatch) issues.push('tone mismatch');
  return { structureScore, clarityScore, toneMatch, issues };
}

export interface AssetSpec {
  readonly id: string;
  readonly type: string;
  readonly width: number;
  readonly height: number;
  readonly format: string;
  readonly notes: string;
}

export function buildAssetSpec(input: { readonly id: string; readonly type: string; readonly width: number; readonly height: number; readonly format: string; readonly notes?: string }): AssetSpec {
  if (input.id.trim().length === 0) throw new Error('id required');
  return { ...input, notes: input.notes ?? '' };
}

export interface LayoutGrid {
  readonly columns: number;
  readonly gutter: number;
  readonly margin: number;
  readonly spacing: number;
}

export function computeLayoutGrid(columns: number, gutter: number, margin: number): LayoutGrid {
  return { columns: Math.max(1, columns), gutter: Math.max(0, gutter), margin: Math.max(0, margin), spacing: gutter + margin };
}

export interface MotionAudioSpec {
  readonly durationMs: number;
  readonly beats: number[];
  readonly audioCues: string[];
}

export function buildMotionAudioSpec(durationMs: number, beats: readonly number[], audioCues: readonly string[]): MotionAudioSpec {
  return { durationMs: Math.max(0, durationMs), beats: [...beats], audioCues: [...audioCues] };
}

export interface VariantPlan {
  readonly baseAssetId: string;
  readonly variants: { readonly name: string; readonly format: string; readonly dimensions: string }[];
}

export function buildVariantPlan(baseAssetId: string, variants: readonly { readonly name: string; readonly format: string; readonly dimensions: string }[]): VariantPlan {
  return { baseAssetId, variants: variants.map((v) => ({ ...v })) };
}

export interface VariantManifest {
  readonly plan: VariantPlan;
  readonly entries: string[];
}

export function buildVariantManifest(plan: VariantPlan): VariantManifest {
  const entries = plan.variants.map((v) => `${plan.baseAssetId}:${v.name}:${v.format}`);
  return { plan, entries };
}

export function adaptFormat(asset: AssetSpec, targetFormat: string): AssetSpec {
  return { ...asset, format: targetFormat };
}

// Unit 04: Brand & Design Systems

export interface BrandPrincipleCheck {
  readonly compliant: boolean;
  readonly deviations: string[];
}

export function applyBrandPrinciples(content: string, principles: readonly string[]): BrandPrincipleCheck {
  const deviations: string[] = [];
  const lower = content.toLowerCase();
  for (const p of principles) {
    if (!lower.includes(p.toLowerCase())) deviations.push(`missing principle: ${p}`);
  }
  return { compliant: deviations.length === 0, deviations };
}

export interface DesignToken {
  readonly name: string;
  readonly value: string;
  readonly type: 'color' | 'size' | 'font' | 'space';
}

export function defineDesignToken(name: string, value: string, type: DesignToken['type']): DesignToken {
  if (name.trim().length === 0) throw new Error('name required');
  return { name, value, type };
}

export function resolveDesignToken(tokens: readonly DesignToken[], name: string): string | undefined {
  return tokens.find((t) => t.name === name)?.value;
}

export interface ComponentSpec {
  readonly name: string;
  readonly states: string[];
  readonly props: string[];
}

export function buildComponentSpec(name: string, states: readonly string[], props: readonly string[]): ComponentSpec {
  if (name.trim().length === 0) throw new Error('name required');
  return { name, states: [...states], props: [...props] };
}

export function typeScale(baseSize: number, ratio: number, steps: number): number[] {
  const sizes: number[] = [];
  for (let i = 0; i < steps; i += 1) sizes.push(Math.round(baseSize * Math.pow(ratio, i)));
  return sizes;
}

export function contrastRatio(foreground: string, background: string): number {
  // simplified: assume hex colors; compute luminance ratio
  const lum = (hex: string) => {
    const c = hex.replace('#', '');
    const r = parseInt(c.slice(0, 2), 16) / 255;
    const g = parseInt(c.slice(2, 4), 16) / 255;
    const b = parseInt(c.slice(4, 6), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(foreground);
  const l2 = lum(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface InclusiveLanguageCheck {
  readonly readable: boolean;
  readonly issues: string[];
  readonly readingLevel: number;
}

export function checkInclusiveLanguage(text: string): InclusiveLanguageCheck {
  const issues: string[] = [];
  const lower = text.toLowerCase();
  if (lower.includes('guys')) issues.push('non-inclusive term: guys');
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const avgWordLen = words.reduce((s, w) => s + w.length, 0) / Math.max(1, words.length);
  const readingLevel = Math.round(avgWordLen * 2);
  return { readable: issues.length === 0, issues, readingLevel };
}

export interface SystemChangeImpact {
  readonly changedComponent: string;
  readonly affected: string[];
  readonly compatible: boolean;
}

export function systemChangeImpact(changedComponent: string, dependents: readonly string[], breaking: boolean): SystemChangeImpact {
  return { changedComponent, affected: [...dependents], compatible: !breaking };
}

export type GovernanceDecision = 'approve' | 'reject' | 'needs-review';

export function governanceDecision(input: { readonly riskLevel: 'low' | 'medium' | 'high'; readonly hasEvidence: boolean; readonly hasOwner: boolean }): GovernanceDecision {
  if (!input.hasOwner) return 'reject';
  if (input.riskLevel === 'high' && !input.hasEvidence) return 'needs-review';
  if (input.riskLevel === 'low') return 'approve';
  return input.hasEvidence ? 'approve' : 'needs-review';
}

// Unit 05: Creative Review & Refinement

export interface ReviewPlan {
  readonly criteria: string[];
  readonly reviewers: string[];
  readonly scope: string;
  readonly dueDate: string;
}

export function buildReviewPlan(input: { readonly criteria: readonly string[]; readonly reviewers: readonly string[]; readonly scope: string; readonly dueDate: string }): ReviewPlan {
  return { criteria: [...input.criteria], reviewers: [...input.reviewers], scope: input.scope, dueDate: input.dueDate };
}

export interface FeedbackCluster {
  readonly theme: string;
  readonly items: string[];
  readonly priority: 'low' | 'medium' | 'high';
}

export function clusterFeedback(feedback: readonly { readonly id: string; readonly text: string }[]): FeedbackCluster[] {
  const clusters: FeedbackCluster[] = [];
  const map = new Map<string, string[]>();
  for (const f of feedback) {
    const key = f.text.split(' ')[0]?.toLowerCase() ?? 'general';
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(f.id);
  }
  for (const [theme, items] of map.entries()) {
    clusters.push({ theme, items, priority: items.length > 2 ? 'high' : 'medium' });
  }
  return clusters;
}

export function prioritizeFeedback(clusters: readonly FeedbackCluster[]): FeedbackCluster[] {
  const rank = (p: FeedbackCluster['priority']) => (p === 'high' ? 0 : p === 'medium' ? 1 : 2);
  return [...clusters].sort((a, b) => rank(a.priority) - rank(b.priority));
}

export interface ConsistencyCheck {
  readonly brandConsistent: boolean;
  readonly briefAligned: boolean;
  readonly issues: string[];
}

export function checkConsistency(input: { readonly content: string; readonly brandTerms: readonly string[]; readonly briefObjectives: readonly string[] }): ConsistencyCheck {
  const issues: string[] = [];
  const lower = input.content.toLowerCase();
  const brandConsistent = input.brandTerms.every((t) => lower.includes(t.toLowerCase()));
  if (!brandConsistent) issues.push('brand terms missing');
  const briefAligned = input.briefObjectives.some((o) => lower.includes(o.toLowerCase()));
  if (!briefAligned) issues.push('brief objective not reflected');
  return { brandConsistent, briefAligned, issues };
}

export interface RevisionDiff {
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly changes: string[];
}

export function buildRevisionDiff(fromVersion: string, toVersion: string, changes: readonly string[]): RevisionDiff {
  return { fromVersion, toVersion, changes: [...changes] };
}

export interface RevisionTracker {
  readonly revisionId: string;
  readonly status: 'open' | 'in-progress' | 'closed';
  readonly items: string[];
}

export function trackRevision(revisionId: string, status: RevisionTracker['status'], items: readonly string[]): RevisionTracker {
  return { revisionId, status, items: [...items] };
}

export interface ReadinessChecklist {
  readonly items: { readonly name: string; readonly done: boolean }[];
  readonly ready: boolean;
}

export function buildReadinessChecklist(items: readonly { readonly name: string; readonly done: boolean }[]): ReadinessChecklist {
  return { items: items.map((i) => ({ ...i })), ready: items.every((i) => i.done) };
}

// Unit 06: Creative Packaging & Handoff

export interface AssetCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly tags: string[];
  readonly searchable: boolean;
}

export function buildAssetCatalogEntry(input: { readonly id: string; readonly name: string; readonly tags: readonly string[] }): AssetCatalogEntry {
  return { id: input.id, name: input.name, tags: [...input.tags], searchable: input.tags.length > 0 };
}

export function searchAssetCatalog(entries: readonly AssetCatalogEntry[], query: string): AssetCatalogEntry[] {
  const q = query.toLowerCase();
  return entries.filter((e) => e.name.toLowerCase().includes(q) || e.tags.some((t) => t.toLowerCase().includes(q)));
}

export function checkDuplicateAssets(assets: readonly { readonly id: string; readonly hash: string }[]): string[] {
  const seen = new Map<string, string>();
  const duplicates: string[] = [];
  for (const a of assets) {
    if (seen.has(a.hash)) duplicates.push(a.id);
    else seen.set(a.hash, a.id);
  }
  return duplicates;
}

export interface PackageIntegrity {
  readonly valid: boolean;
  readonly missingFiles: string[];
  readonly checksumMatch: boolean;
}

export function checkPackageIntegrity(files: readonly string[], required: readonly string[], checksumMatch: boolean): PackageIntegrity {
  const missingFiles = required.filter((r) => !files.includes(r));
  return { valid: missingFiles.length === 0 && checksumMatch, missingFiles, checksumMatch };
}

export interface DeliveryBundle {
  readonly files: string[];
  readonly totalSize: number;
}

export function buildDeliveryBundle(files: readonly string[], sizes: readonly number[]): DeliveryBundle {
  const totalSize = sizes.reduce((s, n) => s + n, 0);
  return { files: [...files], totalSize };
}

export interface RightsSummary {
  readonly assetId: string;
  readonly license: string;
  readonly attribution: string;
  readonly restrictions: string[];
}

export function buildRightsSummary(input: { readonly assetId: string; readonly license: string; readonly attribution: string; readonly restrictions?: readonly string[] }): RightsSummary {
  return { assetId: input.assetId, license: input.license, attribution: input.attribution, restrictions: [...(input.restrictions ?? [])] };
}

export interface ChannelSpec {
  readonly channel: string;
  readonly width: number;
  readonly height: number;
  readonly safeArea: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
}

export function buildChannelSpec(channel: string, width: number, height: number, safeArea: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number }): ChannelSpec {
  return { channel, width, height, safeArea: { ...safeArea } };
}

export function adaptToChannel(asset: { readonly width: number; readonly height: number }, spec: ChannelSpec): { readonly fits: boolean; readonly scaledWidth: number; readonly scaledHeight: number } {
  const fits = asset.width <= spec.width && asset.height <= spec.height;
  const scale = Math.min(spec.width / asset.width, spec.height / asset.height, 1);
  return { fits, scaledWidth: Math.round(asset.width * scale), scaledHeight: Math.round(asset.height * scale) };
}

export interface ReleaseHandoffChecklist {
  readonly items: { readonly name: string; readonly done: boolean }[];
  readonly complete: boolean;
}

export function buildReleaseHandoffChecklist(items: readonly { readonly name: string; readonly done: boolean }[]): ReleaseHandoffChecklist {
  return { items: items.map((i) => ({ ...i })), complete: items.every((i) => i.done) };
}
