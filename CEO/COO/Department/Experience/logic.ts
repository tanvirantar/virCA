// Unit 01: Interaction Model & User Journey

export interface JourneyState {
  readonly id: string;
  readonly label: string;
  readonly friction?: number;
}

export interface JourneyMap {
  readonly states: JourneyState[];
  readonly entry: string;
  readonly exit: string;
  readonly frictionScore: number;
}

export function buildJourneyMap(states: readonly JourneyState[], entry: string, exit: string): JourneyMap {
  const total = states.reduce((sum, s) => sum + (s.friction ?? 0), 0);
  const frictionScore = states.length > 0 ? total / states.length : 0;
  return { states: states.map((s) => ({ ...s })), entry, exit, frictionScore };
}

export function scoreJourneyFriction(states: readonly JourneyState[]): number {
  if (states.length === 0) return 0;
  return states.reduce((sum, s) => sum + (s.friction ?? 0), 0) / states.length;
}

export interface InteractionContract {
  readonly name: string;
  readonly version: string;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly states: readonly string[];
}

export function defineInteractionContract(
  name: string,
  version: string,
  inputs: readonly string[],
  outputs: readonly string[],
  states: readonly string[],
): InteractionContract {
  return { name, version, inputs: [...inputs], outputs: [...outputs], states: [...states] };
}

export interface ContractCompatibility {
  readonly compatible: boolean;
  readonly breaks: string[];
}

export function checkContractCompatibility(a: InteractionContract, b: InteractionContract): ContractCompatibility {
  const breaks: string[] = [];
  if (a.name !== b.name) breaks.push('name');
  for (const input of a.inputs) if (!b.inputs.includes(input)) breaks.push(`input:${input}`);
  for (const output of a.outputs) if (!b.outputs.includes(output)) breaks.push(`output:${output}`);
  for (const state of a.states) if (!b.states.includes(state)) breaks.push(`state:${state}`);
  return { compatible: breaks.length === 0, breaks };
}

export type RequestLifecycleState = 'accepted' | 'clarifying' | 'in_progress' | 'completed' | 'cancelled';

export function transitionRequestLifecycle(current: RequestLifecycleState, event: 'clarify' | 'start' | 'complete' | 'cancel'): RequestLifecycleState {
  switch (current) {
    case 'accepted':
      if (event === 'clarify') return 'clarifying';
      if (event === 'start') return 'in_progress';
      if (event === 'cancel') return 'cancelled';
      return current;
    case 'clarifying':
      if (event === 'start') return 'in_progress';
      if (event === 'cancel') return 'cancelled';
      return current;
    case 'in_progress':
      if (event === 'complete') return 'completed';
      if (event === 'cancel') return 'cancelled';
      return current;
    default:
      return current;
  }
}

export interface LifecyclePresentation {
  readonly statusText: string;
  readonly showProgress: boolean;
}

export function mapLifecyclePresentation(state: RequestLifecycleState): LifecyclePresentation {
  switch (state) {
    case 'accepted':
      return { statusText: 'Accepted', showProgress: false };
    case 'clarifying':
      return { statusText: 'Needs clarification', showProgress: false };
    case 'in_progress':
      return { statusText: 'In progress', showProgress: true };
    case 'completed':
      return { statusText: 'Completed', showProgress: false };
    case 'cancelled':
      return { statusText: 'Cancelled', showProgress: false };
  }
}

export interface SessionContext {
  readonly userId: string;
  readonly sessionId: string;
  readonly tenant?: string;
}

export interface ContextSwitchResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function checkContextSwitch(current: SessionContext, next: SessionContext, allowedTenants: readonly string[]): ContextSwitchResult {
  if (current.userId !== next.userId) return { allowed: false, reason: 'user mismatch' };
  if (next.tenant && !allowedTenants.includes(next.tenant)) return { allowed: false, reason: 'tenant not allowed' };
  return { allowed: true };
}

export interface PatternDivergence {
  readonly divergent: boolean;
  readonly duplicates: string[];
}

export function detectPatternDivergence(patterns: readonly string[]): PatternDivergence {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const p of patterns) {
    if (seen.has(p)) duplicates.push(p);
    else seen.add(p);
  }
  return { divergent: duplicates.length > 0, duplicates };
}

// Unit 02: CLI Command & Input Experience

export type CommandCategory = 'read' | 'write' | 'admin' | 'help' | 'unknown';

export function classifyCommand(name: string): CommandCategory {
  const lower = name.toLowerCase();
  if (lower.startsWith('get') || lower.startsWith('list') || lower === 'status') return 'read';
  if (lower.startsWith('set') || lower.startsWith('create') || lower.startsWith('update') || lower.startsWith('delete')) return 'write';
  if (lower.startsWith('admin') || lower === 'config') return 'admin';
  if (lower === 'help') return 'help';
  return 'unknown';
}

export interface ParsedCommand {
  readonly command: string;
  readonly args: string[];
  readonly options: Record<string, string | boolean>;
  readonly errors: string[];
}

export function parseCommandGrammar(input: string): ParsedCommand {
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  const errors: string[] = [];
  if (tokens.length === 0) return { command: '', args: [], options: {}, errors: ['empty command'] };
  const command = tokens[0]!;
  const args: string[] = [];
  const options: Record<string, string | boolean> = {};
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = tokens[i + 1];
      if (next && !next.startsWith('-')) {
        options[key] = next;
        i += 1;
      } else {
        options[key] = true;
      }
    } else if (token.startsWith('-') && token.length === 2) {
      const key = token.slice(1);
      const next = tokens[i + 1];
      if (next && !next.startsWith('-')) {
        options[key] = next;
        i += 1;
      } else {
        options[key] = true;
      }
    } else {
      args.push(token);
    }
  }
  return { command, args, options, errors };
}

export interface ValidationIssue {
  readonly field: string;
  readonly message: string;
  readonly suggestion?: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly issues: ValidationIssue[];
}

export function validateInput(input: Record<string, unknown>, required: readonly string[]): ValidationResult {
  const issues: ValidationIssue[] = [];
  for (const field of required) {
    if (!(field in input) || input[field] === undefined || input[field] === '') {
      issues.push({ field, message: `${field} is required`, suggestion: `Provide a value for ${field}` });
    }
  }
  return { valid: issues.length === 0, issues };
}

export interface ConfirmationPrompt {
  readonly message: string;
  readonly requiresApproval: boolean;
  readonly approved: boolean;
}

export function buildConfirmationPrompt(action: string, userAuthority: number, requiredAuthority: number): ConfirmationPrompt {
  const requiresApproval = requiredAuthority > 0;
  const approved = userAuthority >= requiredAuthority;
  const message = requiresApproval ? `Confirm ${action}? (requires authority ${requiredAuthority})` : `Proceed with ${action}?`;
  return { message, requiresApproval, approved };
}

export function generateCompletions(prefix: string, commands: readonly string[]): string[] {
  const lower = prefix.toLowerCase();
  return commands.filter((c) => c.toLowerCase().startsWith(lower)).sort();
}

export function generateHelp(command: string, description?: string): string {
  return description ? `${command}: ${description}` : `${command}: no description available`;
}

// Unit 03: TUI & Presentation Components

export interface LayoutRegion {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function computeLayoutRegions(width: number, height: number, columns: number, rows: number): LayoutRegion[] {
  const cellWidth = Math.floor(width / columns);
  const cellHeight = Math.floor(height / rows);
  const regions: LayoutRegion[] = [];
  let i = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < columns; c += 1) {
      regions.push({ id: `region-${i}`, x: c * cellWidth, y: r * cellHeight, width: cellWidth, height: cellHeight });
      i += 1;
    }
  }
  return regions;
}

export interface FocusState {
  readonly index: number;
  readonly total: number;
}

export function reduceFocus(state: FocusState, action: 'next' | 'prev' | 'first' | 'last'): FocusState {
  if (state.total <= 0) return { index: 0, total: state.total };
  switch (action) {
    case 'next':
      return { index: (state.index + 1) % state.total, total: state.total };
    case 'prev':
      return { index: (state.index - 1 + state.total) % state.total, total: state.total };
    case 'first':
      return { index: 0, total: state.total };
    case 'last':
      return { index: state.total - 1, total: state.total };
  }
}

export interface ComponentCatalogueEntry {
  readonly name: string;
  readonly states: string[];
  readonly props: Record<string, string>;
}

export function createCatalogueEntry(name: string, states: readonly string[], props: Record<string, string>): ComponentCatalogueEntry {
  return { name, states: [...states], props: { ...props } };
}

export function adaptTerminal(width: number): 'narrow' | 'wide' {
  return width < 80 ? 'narrow' : 'wide';
}

export function selectFallback(primary: string, fallback: string, supported: boolean): string {
  return supported ? primary : fallback;
}

export function renderText(text: string, maxWidth: number): string {
  if (text.length <= maxWidth) return text;
  if (maxWidth <= 3) return text.slice(0, Math.max(0, maxWidth));
  return text.slice(0, maxWidth - 3) + '...';
}

// Unit 04: Feedback, Help & Accessibility

export interface ProgressState {
  readonly current: number;
  readonly total: number | null;
  readonly uncertain: boolean;
}

export function createProgressState(current: number, total: number | null): ProgressState {
  return { current, total, uncertain: total === null };
}

export function isProgressHonest(state: ProgressState): boolean {
  if (state.uncertain) return true;
  if (state.total === null) return true;
  return state.current <= state.total;
}

export interface ErrorMessage {
  readonly cause: string;
  readonly impact: string;
  readonly action: string;
}

export function translateError(code: string, knownCauses: Record<string, string>): ErrorMessage {
  const cause = knownCauses[code] ?? 'Unknown cause';
  return { cause, impact: `Operation failed: ${code}`, action: 'Retry or contact support' };
}

export interface HelpArticle {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly keywords: string[];
}

export function lookupHelp(articles: readonly HelpArticle[], query: string): HelpArticle | null {
  const lower = query.toLowerCase();
  return articles.find((a) => a.title.toLowerCase().includes(lower) || a.keywords.some((k) => k.toLowerCase().includes(lower))) ?? null;
}

export interface AccessibilityCheck {
  readonly hasPlainText: boolean;
  readonly keyboardAccessible: boolean;
  readonly localizedKeys: boolean;
  readonly passed: boolean;
}

export function checkAccessibility(hasPlainText: boolean, keyboardAccessible: boolean, localizedKeys: boolean): AccessibilityCheck {
  return { hasPlainText, keyboardAccessible, localizedKeys, passed: hasPlainText && keyboardAccessible && localizedKeys };
}

export function redactForPrivacy(text: string, sensitive: readonly string[]): string {
  let result = text;
  for (const s of sensitive) {
    result = result.split(s).join('[redacted]');
  }
  return result;
}

// Unit 05: Interaction Quality & Usability

export interface UsabilityCriterion {
  readonly id: string;
  readonly description: string;
  readonly weight: number;
}

export interface UsabilityEvaluation {
  readonly criterionId: string;
  readonly passed: boolean;
  readonly score: number;
}

export function defineUsabilityCriterion(id: string, description: string, weight: number): UsabilityCriterion {
  return { id, description, weight };
}

export function evaluateUsability(criteria: readonly UsabilityCriterion[], results: readonly UsabilityEvaluation[]): { passed: boolean; score: number } {
  let totalWeight = 0;
  let weighted = 0;
  for (const c of criteria) {
    const r = results.find((x) => x.criterionId === c.id);
    if (!r) continue;
    totalWeight += c.weight;
    weighted += c.weight * r.score;
  }
  const score = totalWeight > 0 ? weighted / totalWeight : 0;
  const passed = results.every((r) => r.passed);
  return { passed, score };
}

export interface FlowConsistency {
  readonly flowA: string;
  readonly flowB: string;
  readonly consistent: boolean;
  readonly differences: string[];
}

export function compareFlowConsistency(flowA: string, flowB: string, patternsA: readonly string[], patternsB: readonly string[]): FlowConsistency {
  const differences: string[] = [];
  const setA = new Set(patternsA);
  const setB = new Set(patternsB);
  for (const p of setA) if (!setB.has(p)) differences.push(`missing in B: ${p}`);
  for (const p of setB) if (!setA.has(p)) differences.push(`missing in A: ${p}`);
  return { flowA, flowB, consistent: differences.length === 0, differences };
}

export interface ScenarioCatalogueEntry {
  readonly id: string;
  readonly title: string;
  readonly steps: string[];
  readonly edgeCases: string[];
}

export function createScenarioEntry(id: string, title: string, steps: readonly string[], edgeCases: readonly string[]): ScenarioCatalogueEntry {
  return { id, title, steps: [...steps], edgeCases: [...edgeCases] };
}

export interface ExperienceEvidence {
  readonly id: string;
  readonly source: string;
  readonly confidence: number;
  readonly notes: string;
}

export function recordExperienceEvidence(id: string, source: string, confidence: number, notes: string): ExperienceEvidence {
  return { id, source, confidence: Math.max(0, Math.min(1, confidence)), notes };
}

export interface ImprovementItem {
  readonly id: string;
  readonly impact: number;
  readonly risk: number;
  readonly evidence: number;
}

export function prioritizeImprovements(items: readonly ImprovementItem[]): ImprovementItem[] {
  return [...items].sort((a, b) => (b.impact + b.evidence - b.risk) - (a.impact + a.evidence - a.risk));
}

// Unit 06: Conversation & Response Experience

export interface ResponseLayout {
  readonly detailLevel: 'brief' | 'standard' | 'detailed';
  readonly sections: string[];
}

export function buildResponseLayout(detailLevel: ResponseLayout['detailLevel'], baseSections: readonly string[]): ResponseLayout {
  const sections = [...baseSections];
  if (detailLevel === 'brief') return { detailLevel, sections: sections.slice(0, 1) };
  if (detailLevel === 'detailed') return { detailLevel, sections: [...sections, 'details', 'examples'] };
  return { detailLevel, sections };
}

export interface ClarificationPrompt {
  readonly question: string;
  readonly context: string;
  readonly options: string[];
}

export function buildClarificationPrompt(question: string, context: string, options: readonly string[]): ClarificationPrompt {
  return { question, context, options: [...options] };
}

export interface ContinuityCue {
  readonly previousTopic: string;
  readonly currentTopic: string;
  readonly cue: string;
}

export function generateContinuityCue(previousTopic: string, currentTopic: string): ContinuityCue {
  const cue = previousTopic === currentTopic ? `Continuing ${currentTopic}` : `Moving from ${previousTopic} to ${currentTopic}`;
  return { previousTopic, currentTopic, cue };
}

export interface ArtifactPresentation {
  readonly artifactId: string;
  readonly status: 'ready' | 'pending' | 'failed';
  readonly message: string;
}

export function presentArtifact(artifactId: string, status: ArtifactPresentation['status']): ArtifactPresentation {
  const message = status === 'ready' ? 'Artifact is ready' : status === 'pending' ? 'Artifact is being prepared' : 'Artifact failed';
  return { artifactId, status, message };
}

export interface ToneCheck {
  readonly consistent: boolean;
  readonly issues: string[];
}

export function checkToneConsistency(messages: readonly string[], requiredTone: 'formal' | 'casual'): ToneCheck {
  const issues: string[] = [];
  for (const m of messages) {
    if (requiredTone === 'formal' && /hey|hiya|yo\b/i.test(m)) issues.push(`casual tone in: ${m}`);
    if (requiredTone === 'casual' && /hereby|therefore|furthermore/i.test(m)) issues.push(`formal tone in: ${m}`);
  }
  return { consistent: issues.length === 0, issues };
}
