export interface ResearchQuestion {
  readonly text: string;
  readonly context?: string;
}

export function normalizeQuestion(question: ResearchQuestion): { question: string; normalized: boolean } {
  if (question.text.trim().length === 0) {
    throw new Error('question required');
  }
  return { question: question.text.trim(), normalized: true };
}

export function detectAmbiguity(question: string): { ambiguous: boolean; issues: string[] } {
  const issues: string[] = [];
  if (question.trim().length === 0) issues.push('empty question');
  if (!question.includes('?') && question.trim().length > 0) issues.push('no question mark');
  return { ambiguous: issues.length > 0, issues };
}

export function defineScope(input: { included: readonly string[]; excluded: readonly string[] }): { included: string[]; excluded: string[] } {
  return { included: [...input.included], excluded: [...input.excluded] };
}

export function formulateHypothesis(statement: string): { hypothesis: string } {
  if (statement.trim().length === 0) {
    throw new Error('statement required');
  }
  return { hypothesis: statement.trim() };
}

export function planMethod(method: string, evidenceTypes: readonly string[]): { method: string; evidenceTypes: string[] } {
  if (method.trim().length === 0) {
    throw new Error('method required');
  }
  if (evidenceTypes.length === 0) {
    throw new Error('evidence types required');
  }
  return { method: method.trim(), evidenceTypes: [...evidenceTypes] };
}

export function breakdownResearchTasks(tasks: readonly string[]): { tasks: string[] } {
  const clean = tasks.map((t) => t.trim()).filter((t) => t.length > 0);
  if (clean.length === 0) {
    throw new Error('tasks required');
  }
  return { tasks: clean };
}

export interface SourceCandidate {
  readonly id: string;
  readonly title: string;
  readonly locator: string;
  readonly verified: boolean;
}

export function verifySource(candidate: SourceCandidate): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (candidate.id.trim().length === 0) issues.push('missing id');
  if (candidate.title.trim().length === 0) issues.push('missing title');
  if (candidate.locator.trim().length === 0) issues.push('missing locator');
  if (!candidate.verified) issues.push('unverified source');
  return { valid: issues.length === 0, issues };
}

export function screenSourceAuthority(source: { readonly authority: number; readonly relevance: number }): { accepted: boolean } {
  return { accepted: source.authority >= 0.5 && source.relevance >= 0.5 };
}

export function trackProvenance(claim: string, sourceId: string): { claim: string; sourceId: string } {
  if (claim.trim().length === 0 || sourceId.trim().length === 0) {
    throw new Error('claim and source required');
  }
  return { claim: claim.trim(), sourceId: sourceId.trim() };
}

export function trackAccess(status: 'accessible' | 'inaccessible' | 'unknown'): { status: string; escalate: boolean } {
  return { status, escalate: status === 'inaccessible' };
}

export function requireEvidence(evidence: readonly string[]): void {
  if (evidence.length === 0) {
    throw new Error('evidence required');
  }
}

export function assertNoFabricatedSource(sources: readonly SourceCandidate[]): void {
  for (const source of sources) {
    if (!source.verified) {
      throw new Error(`unverified source: ${source.id}`);
    }
  }
}

export function assertResearchNotImplementation(owner: string): void {
  if (owner !== 'Research') {
    throw new Error('research does not take over implementation ownership');
  }
}

export interface SourceRecord {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly authority: number;
  readonly publishedAt?: string;
}

export interface ClaimRecord {
  readonly id: string;
  readonly text: string;
  readonly sourceId: string;
  readonly locator: string;
  readonly confidence: number;
}

export function extractClaims(source: SourceRecord): ClaimRecord[] {
  const sentences = source.text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return sentences.map((sentence, index) => ({
    id: `${source.id}-claim-${index + 1}`,
    text: sentence,
    sourceId: source.id,
    locator: `sentence ${index + 1}`,
    confidence: Math.min(1, Math.max(0, source.authority)),
  }));
}

export function buildProvenanceChain(claims: readonly ClaimRecord[]): { complete: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const claim of claims) {
    if (claim.sourceId.trim().length === 0) missing.push(`${claim.id}:source`);
    if (claim.locator.trim().length === 0) missing.push(`${claim.id}:locator`);
  }
  return { complete: missing.length === 0, missing };
}

export function detectContradictions(claims: readonly ClaimRecord[]): { pairs: [string, string][] } {
  const pairs: [string, string][] = [];
  for (let i = 0; i < claims.length; i += 1) {
    for (let j = i + 1; j < claims.length; j += 1) {
      const a = claims[i]!.text.toLowerCase();
      const b = claims[j]!.text.toLowerCase();
      const aNeg = /\b(not|no|never|none)\b/.test(a);
      const bNeg = /\b(not|no|never|none)\b/.test(b);
      if (aNeg !== bNeg && shareSignificantTokens(a, b)) {
        pairs.push([claims[i]!.id, claims[j]!.id]);
      }
    }
  }
  return { pairs };
}

function shareSignificantTokens(a: string, b: string): boolean {
  const tokensA = new Set(a.split(/\W+/).filter((t) => t.length > 3));
  const tokensB = new Set(b.split(/\W+/).filter((t) => t.length > 3));
  let shared = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) shared += 1;
  }
  return shared >= 2;
}

export function assessEvidenceQuality(claim: ClaimRecord, source: SourceRecord): { score: number; factors: string[] } {
  const factors: string[] = [];
  let score = source.authority;
  if (source.publishedAt) {
    factors.push('dated');
    score += 0.1;
  }
  if (claim.confidence >= 0.7) {
    factors.push('high-confidence');
  } else {
    factors.push('low-confidence');
    score -= 0.1;
  }
  if (claim.locator.length > 0) factors.push('located');
  return { score: Math.max(0, Math.min(1, score)), factors };
}

export function findEvidenceGaps(requiredTopics: readonly string[], claims: readonly ClaimRecord[]): string[] {
  const text = claims.map((c) => c.text.toLowerCase()).join(' ');
  return requiredTopics.filter((topic) => !text.includes(topic.toLowerCase()));
}

export interface ThemeGroup {
  readonly theme: string;
  readonly claimIds: string[];
}

export function clusterThemes(claims: readonly ClaimRecord[]): ThemeGroup[] {
  const groups = new Map<string, string[]>();
  for (const claim of claims) {
    const words = claim.text.toLowerCase().split(/\W+/).filter((w) => w.length > 4);
    const theme = words[0] ?? 'general';
    const list = groups.get(theme) ?? [];
    list.push(claim.id);
    groups.set(theme, list);
  }
  return [...groups.entries()].map(([theme, claimIds]) => ({ theme, claimIds }));
}

export function triangulate(sources: readonly SourceRecord[]): { convergence: number; divergence: number; dependent: boolean } {
  if (sources.length === 0) {
    return { convergence: 0, divergence: 0, dependent: false };
  }
  const titles = sources.map((s) => s.title.toLowerCase());
  const unique = new Set(titles);
  const convergence = 1 - (unique.size - 1) / Math.max(1, sources.length - 1);
  const divergence = unique.size / sources.length;
  const dependent = sources.length > 1 && sources.some((s, i) => i > 0 && s.title === sources[0]!.title);
  return { convergence, divergence, dependent };
}

export function interpretQuantitative(values: readonly number[]): { count: number; min: number; max: number; mean: number } {
  if (values.length === 0) {
    throw new Error('values required');
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { count: values.length, min, max, mean };
}

export interface SynthesisResult {
  readonly answer: string;
  readonly supportingClaimIds: string[];
  readonly gaps: string[];
  readonly confidence: number;
}

export function synthesize(question: string, claims: readonly ClaimRecord[], gaps: readonly string[]): SynthesisResult {
  if (question.trim().length === 0) {
    throw new Error('question required');
  }
  const supportingClaimIds = claims.map((c) => c.id);
  const confidence = claims.length === 0 ? 0 : Math.min(1, claims.reduce((a, c) => a + c.confidence, 0) / claims.length);
  const answer = claims.length === 0
    ? `No evidence found for: ${question}`
    : `Based on ${claims.length} claim(s), ${question} is supported.`;
  return { answer, supportingClaimIds, gaps: [...gaps], confidence };
}

export function assessUncertainty(claims: readonly ClaimRecord[], contradictions: number): { level: 'low' | 'medium' | 'high'; score: number } {
  const base = claims.length === 0 ? 1 : 1 - Math.min(1, claims.reduce((a, c) => a + c.confidence, 0) / claims.length);
  const score = Math.min(1, base + contradictions * 0.2);
  const level = score < 0.34 ? 'low' : score < 0.67 ? 'medium' : 'high';
  return { level, score };
}

export interface OptionScore {
  readonly optionId: string;
  readonly criteriaScores: Record<string, number>;
}

export function scoreOption(option: OptionScore, weights: Record<string, number>): { optionId: string; score: number } {
  let totalWeight = 0;
  let weighted = 0;
  for (const [criterion, score] of Object.entries(option.criteriaScores)) {
    const weight = weights[criterion] ?? 0;
    weighted += score * weight;
    totalWeight += weight;
  }
  const score = totalWeight > 0 ? weighted / totalWeight : 0;
  return { optionId: option.optionId, score };
}

export interface ComparisonMatrix {
  readonly criteria: string[];
  readonly rows: { optionId: string; scores: number[]; total: number }[];
  readonly ranking: string[];
}

export function buildComparisonMatrix(options: readonly OptionScore[], weights: Record<string, number>): ComparisonMatrix {
  const criteria = [...new Set(options.flatMap((o) => Object.keys(o.criteriaScores)))];
  const rows = options.map((option) => {
    const scores = criteria.map((c) => option.criteriaScores[c] ?? 0);
    const total = scoreOption(option, weights).score;
    return { optionId: option.optionId, scores, total };
  });
  const ranking = [...rows].sort((a, b) => b.total - a.total).map((r) => r.optionId);
  return { criteria, rows, ranking };
}

export interface FeasibilityInput {
  readonly constraints: { readonly name: string; readonly required: boolean }[];
  readonly resources: { readonly name: string; readonly available: boolean }[];
  readonly dependencies: readonly string[];
}

export function checkFeasibility(input: FeasibilityInput): { feasible: boolean; blockers: string[] } {
  const blockers: string[] = [];
  for (const constraint of input.constraints) {
    if (constraint.required) {
      const resource = input.resources.find((r) => r.name === constraint.name);
      if (!resource || !resource.available) {
        blockers.push(`missing-resource:${constraint.name}`);
      }
    }
  }
  for (const dependency of input.dependencies) {
    if (!input.resources.some((r) => r.name === dependency && r.available)) {
      blockers.push(`unresolved-dependency:${dependency}`);
    }
  }
  return { feasible: blockers.length === 0, blockers };
}

export interface Tradeoff {
  readonly optionId: string;
  readonly benefit: string;
  readonly cost: string;
}

export interface Recommendation {
  readonly recommendedOptionId: string | null;
  readonly rationale: string;
  readonly conditions: string[];
  readonly tradeoffs: Tradeoff[];
}

export function recommendOption(
  ranking: readonly string[],
  tradeoffs: readonly Tradeoff[],
  conditions: readonly string[],
): Recommendation {
  const recommendedOptionId = ranking.length > 0 ? ranking[0]! : null;
  const rationale = recommendedOptionId
    ? `Top-ranked option is ${recommendedOptionId}.`
    : 'No options available.';
  return { recommendedOptionId, rationale, conditions: [...conditions], tradeoffs: [...tradeoffs] };
}

export function sensitivityAnalysis(baseWeights: Record<string, number>, variation: number): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(baseWeights)) {
    result[key] = Math.max(0, value + variation);
  }
  return result;
}

export interface ResearchReport {
  readonly question: string;
  readonly method: string;
  readonly findings: string[];
  readonly citations: string[];
  readonly limitations: string[];
  readonly confidence: number;
  readonly sections: { readonly name: string; readonly content: string }[];
}

export function buildResearchReport(input: {
  readonly question: string;
  readonly method: string;
  readonly findings: readonly string[];
  readonly citations: readonly string[];
  readonly limitations: readonly string[];
  readonly confidence: number;
}): ResearchReport {
  if (input.question.trim().length === 0) throw new Error('question required');
  const sections = [
    { name: 'Question', content: input.question },
    { name: 'Method', content: input.method },
    { name: 'Findings', content: input.findings.join('; ') },
    { name: 'Evidence', content: input.citations.join('; ') },
    { name: 'Limitations', content: input.limitations.join('; ') },
    { name: 'Conclusion', content: `Confidence ${input.confidence.toFixed(2)}.` },
  ];
  return {
    question: input.question,
    method: input.method,
    findings: [...input.findings],
    citations: [...input.citations],
    limitations: [...input.limitations],
    confidence: input.confidence,
    sections,
  };
}

export function buildExecutiveSummary(findings: readonly string[], confidence: number): string {
  if (findings.length === 0) return 'No findings available.';
  const top = findings.slice(0, 3).join(' ');
  return `Summary: ${top} (confidence ${confidence.toFixed(2)}).`;
}

export interface HandoffPackage {
  readonly recipient: string;
  readonly findings: string[];
  readonly openQuestions: string[];
  readonly confidence: number;
  readonly caveats: string[];
  readonly nextSteps: string[];
}

export function buildHandoffPackage(input: {
  readonly recipient: string;
  readonly findings: readonly string[];
  readonly openQuestions: readonly string[];
  readonly confidence: number;
  readonly caveats: readonly string[];
  readonly nextSteps: readonly string[];
}): HandoffPackage {
  if (input.recipient.trim().length === 0) throw new Error('recipient required');
  return {
    recipient: input.recipient,
    findings: [...input.findings],
    openQuestions: [...input.openQuestions],
    confidence: input.confidence,
    caveats: [...input.caveats],
    nextSteps: [...input.nextSteps],
  };
}

export function checkCitationIntegrity(citations: readonly string[], claims: readonly string[]): { missing: string[]; unused: string[] } {
  const missing: string[] = [];
  const unused: string[] = [];
  for (const claim of claims) {
    if (!citations.some((c) => claim.includes(c))) {
      missing.push(claim);
    }
  }
  for (const citation of citations) {
    if (!claims.some((cl) => cl.includes(citation))) {
      unused.push(citation);
    }
  }
  return { missing, unused };
}
