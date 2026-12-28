export function captureBrief(input) {
    if (input.id.trim().length === 0)
        throw new Error('id required');
    return { ...input };
}
export function normalizeBrief(brief) {
    return {
        ...brief,
        title: brief.title.trim(),
        objective: brief.objective.trim(),
        audience: brief.audience.trim(),
        deliverables: brief.deliverables.map((d) => d.trim()).filter((d) => d.length > 0),
        constraints: brief.constraints.map((c) => c.trim()).filter((c) => c.length > 0),
    };
}
export function detectBriefGaps(brief) {
    const gaps = [];
    if (brief.objective.trim().length === 0)
        gaps.push({ field: 'objective', severity: 'high', message: 'missing objective' });
    if (brief.audience.trim().length === 0)
        gaps.push({ field: 'audience', severity: 'high', message: 'missing audience' });
    if (brief.deliverables.length === 0)
        gaps.push({ field: 'deliverables', severity: 'medium', message: 'no deliverables' });
    return gaps;
}
export function buildAudienceProfile(input) {
    return { segment: input.segment, needs: [...input.needs], channels: [...input.channels], riskNotes: [...(input.riskNotes ?? [])] };
}
export function extractRequirements(brief) {
    return brief.deliverables.map((d, i) => ({ id: `req-${i + 1}`, text: d, priority: 'must', source: brief.id }));
}
export function prioritizeRequirements(reqs, priorityOrder = ['must', 'should', 'could']) {
    const rank = (p) => priorityOrder.indexOf(p);
    return [...reqs].sort((a, b) => rank(a.priority) - rank(b.priority));
}
export function checkRequirementConflicts(reqs) {
    const conflicts = [];
    const texts = reqs.map((r) => r.text.toLowerCase());
    for (let i = 0; i < texts.length; i += 1) {
        for (let j = i + 1; j < texts.length; j += 1) {
            if (texts[i].includes('no') && texts[j].includes(texts[i].replace('no ', ''))) {
                conflicts.push({ left: reqs[i].id, right: reqs[j].id, reason: 'contradiction' });
            }
        }
    }
    return conflicts;
}
export function feasibilityScreen(brief, availableResources) {
    const blockers = [];
    const warnings = [];
    for (const c of brief.constraints) {
        if (!availableResources.includes(c))
            warnings.push(`resource not confirmed: ${c}`);
    }
    if (brief.deliverables.length > 10)
        blockers.push('too many deliverables');
    return { feasible: blockers.length === 0, blockers, warnings };
}
export function versionBrief(brief, version, changes, approved) {
    return { briefId: brief.id, version, changes: [...changes], approved };
}
export function briefChangeImpact(oldBrief, newBrief) {
    const impacts = [];
    if (oldBrief.objective !== newBrief.objective)
        impacts.push('objective changed');
    if (oldBrief.audience !== newBrief.audience)
        impacts.push('audience changed');
    const oldD = new Set(oldBrief.deliverables);
    const newD = new Set(newBrief.deliverables);
    if ([...newD].some((d) => !oldD.has(d)))
        impacts.push('deliverables added');
    if ([...oldD].some((d) => !newD.has(d)))
        impacts.push('deliverables removed');
    return impacts;
}
export function clusterIdeas(ideas) {
    const clusters = new Map();
    for (const idea of ideas) {
        const key = idea.tags[0] ?? 'general';
        if (!clusters.has(key))
            clusters.set(key, []);
        clusters.get(key).push(idea);
    }
    return clusters;
}
export function scoreNovelty(idea, existingIdeas) {
    const overlap = existingIdeas.filter((e) => e.text.toLowerCase() === idea.text.toLowerCase()).length;
    const score = overlap === 0 ? 1 : 1 / (overlap + 1);
    return { ideaId: idea.id, score, rationale: overlap === 0 ? 'unique' : 'overlaps existing' };
}
export function scoreDifferentiation(idea, competitors) {
    const lower = idea.text.toLowerCase();
    const overlapCount = competitors.filter((c) => lower.includes(c.toLowerCase())).length;
    const score = competitors.length > 0 ? 1 - overlapCount / competitors.length : 1;
    return { ideaId: idea.id, score };
}
export function scoreConcept(conceptId, criteria) {
    const breakdown = {};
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
export function analyzeTradeoffs(options, dimension) {
    const result = [];
    for (let i = 0; i < options.length; i += 1) {
        for (let j = i + 1; j < options.length; j += 1) {
            const a = options[i];
            const b = options[j];
            const sa = a.scores[dimension] ?? 0;
            const sb = b.scores[dimension] ?? 0;
            result.push({ optionA: a.id, optionB: b.id, dimension, winner: sa >= sb ? a.id : b.id, note: `${sa} vs ${sb}` });
        }
    }
    return result;
}
export function checkToneHeadlineConsistency(tone, headlines) {
    const issues = [];
    const t = tone.toLowerCase();
    for (const h of headlines) {
        if (t.includes('formal') && h.includes('!'))
            issues.push(`headline "${h}" too casual for formal tone`);
    }
    return { consistent: issues.length === 0, issues };
}
export function buildSelectionRecord(input) {
    if (input.selectedConceptId.trim().length === 0)
        throw new Error('selectedConceptId required');
    return { ...input, alternatives: [...input.alternatives] };
}
export function checkCopy(input) {
    const issues = [];
    const lower = input.text.toLowerCase();
    const structureScore = input.requiredSections.filter((s) => lower.includes(s.toLowerCase())).length / Math.max(1, input.requiredSections.length);
    const clarityScore = input.text.split(/\s+/).length > 5 ? 0.8 : 0.4;
    const toneMatch = lower.includes(input.targetTone.toLowerCase());
    if (!toneMatch)
        issues.push('tone mismatch');
    return { structureScore, clarityScore, toneMatch, issues };
}
export function buildAssetSpec(input) {
    if (input.id.trim().length === 0)
        throw new Error('id required');
    return { ...input, notes: input.notes ?? '' };
}
export function computeLayoutGrid(columns, gutter, margin) {
    return { columns: Math.max(1, columns), gutter: Math.max(0, gutter), margin: Math.max(0, margin), spacing: gutter + margin };
}
export function buildMotionAudioSpec(durationMs, beats, audioCues) {
    return { durationMs: Math.max(0, durationMs), beats: [...beats], audioCues: [...audioCues] };
}
export function buildVariantPlan(baseAssetId, variants) {
    return { baseAssetId, variants: variants.map((v) => ({ ...v })) };
}
export function buildVariantManifest(plan) {
    const entries = plan.variants.map((v) => `${plan.baseAssetId}:${v.name}:${v.format}`);
    return { plan, entries };
}
export function adaptFormat(asset, targetFormat) {
    return { ...asset, format: targetFormat };
}
export function applyBrandPrinciples(content, principles) {
    const deviations = [];
    const lower = content.toLowerCase();
    for (const p of principles) {
        if (!lower.includes(p.toLowerCase()))
            deviations.push(`missing principle: ${p}`);
    }
    return { compliant: deviations.length === 0, deviations };
}
export function defineDesignToken(name, value, type) {
    if (name.trim().length === 0)
        throw new Error('name required');
    return { name, value, type };
}
export function resolveDesignToken(tokens, name) {
    return tokens.find((t) => t.name === name)?.value;
}
export function buildComponentSpec(name, states, props) {
    if (name.trim().length === 0)
        throw new Error('name required');
    return { name, states: [...states], props: [...props] };
}
export function typeScale(baseSize, ratio, steps) {
    const sizes = [];
    for (let i = 0; i < steps; i += 1)
        sizes.push(Math.round(baseSize * Math.pow(ratio, i)));
    return sizes;
}
export function contrastRatio(foreground, background) {
    // simplified: assume hex colors; compute luminance ratio
    const lum = (hex) => {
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
export function checkInclusiveLanguage(text) {
    const issues = [];
    const lower = text.toLowerCase();
    if (lower.includes('guys'))
        issues.push('non-inclusive term: guys');
    const words = text.split(/\s+/).filter((w) => w.length > 0);
    const avgWordLen = words.reduce((s, w) => s + w.length, 0) / Math.max(1, words.length);
    const readingLevel = Math.round(avgWordLen * 2);
    return { readable: issues.length === 0, issues, readingLevel };
}
export function systemChangeImpact(changedComponent, dependents, breaking) {
    return { changedComponent, affected: [...dependents], compatible: !breaking };
}
export function governanceDecision(input) {
    if (!input.hasOwner)
        return 'reject';
    if (input.riskLevel === 'high' && !input.hasEvidence)
        return 'needs-review';
    if (input.riskLevel === 'low')
        return 'approve';
    return input.hasEvidence ? 'approve' : 'needs-review';
}
export function buildReviewPlan(input) {
    return { criteria: [...input.criteria], reviewers: [...input.reviewers], scope: input.scope, dueDate: input.dueDate };
}
export function clusterFeedback(feedback) {
    const clusters = [];
    const map = new Map();
    for (const f of feedback) {
        const key = f.text.split(' ')[0]?.toLowerCase() ?? 'general';
        if (!map.has(key))
            map.set(key, []);
        map.get(key).push(f.id);
    }
    for (const [theme, items] of map.entries()) {
        clusters.push({ theme, items, priority: items.length > 2 ? 'high' : 'medium' });
    }
    return clusters;
}
export function prioritizeFeedback(clusters) {
    const rank = (p) => (p === 'high' ? 0 : p === 'medium' ? 1 : 2);
    return [...clusters].sort((a, b) => rank(a.priority) - rank(b.priority));
}
export function checkConsistency(input) {
    const issues = [];
    const lower = input.content.toLowerCase();
    const brandConsistent = input.brandTerms.every((t) => lower.includes(t.toLowerCase()));
    if (!brandConsistent)
        issues.push('brand terms missing');
    const briefAligned = input.briefObjectives.some((o) => lower.includes(o.toLowerCase()));
    if (!briefAligned)
        issues.push('brief objective not reflected');
    return { brandConsistent, briefAligned, issues };
}
export function buildRevisionDiff(fromVersion, toVersion, changes) {
    return { fromVersion, toVersion, changes: [...changes] };
}
export function trackRevision(revisionId, status, items) {
    return { revisionId, status, items: [...items] };
}
export function buildReadinessChecklist(items) {
    return { items: items.map((i) => ({ ...i })), ready: items.every((i) => i.done) };
}
export function buildAssetCatalogEntry(input) {
    return { id: input.id, name: input.name, tags: [...input.tags], searchable: input.tags.length > 0 };
}
export function searchAssetCatalog(entries, query) {
    const q = query.toLowerCase();
    return entries.filter((e) => e.name.toLowerCase().includes(q) || e.tags.some((t) => t.toLowerCase().includes(q)));
}
export function checkDuplicateAssets(assets) {
    const seen = new Map();
    const duplicates = [];
    for (const a of assets) {
        if (seen.has(a.hash))
            duplicates.push(a.id);
        else
            seen.set(a.hash, a.id);
    }
    return duplicates;
}
export function checkPackageIntegrity(files, required, checksumMatch) {
    const missingFiles = required.filter((r) => !files.includes(r));
    return { valid: missingFiles.length === 0 && checksumMatch, missingFiles, checksumMatch };
}
export function buildDeliveryBundle(files, sizes) {
    const totalSize = sizes.reduce((s, n) => s + n, 0);
    return { files: [...files], totalSize };
}
export function buildRightsSummary(input) {
    return { assetId: input.assetId, license: input.license, attribution: input.attribution, restrictions: [...(input.restrictions ?? [])] };
}
export function buildChannelSpec(channel, width, height, safeArea) {
    return { channel, width, height, safeArea: { ...safeArea } };
}
export function adaptToChannel(asset, spec) {
    const fits = asset.width <= spec.width && asset.height <= spec.height;
    const scale = Math.min(spec.width / asset.width, spec.height / asset.height, 1);
    return { fits, scaledWidth: Math.round(asset.width * scale), scaledHeight: Math.round(asset.height * scale) };
}
export function buildReleaseHandoffChecklist(items) {
    return { items: items.map((i) => ({ ...i })), complete: items.every((i) => i.done) };
}
//# sourceMappingURL=logic.js.map