// User Interaction Architecture (Plan 5.20)

// Channels and lifecycle
export interface InteractionChannel {
  readonly channelId: string;
  readonly type: string;
  readonly supportsText: boolean;
  readonly supportsKeyboard: boolean;
}

export function validateChannel(channel: InteractionChannel): boolean {
  return typeof channel.channelId === 'string' && channel.channelId.length > 0 && typeof channel.type === 'string' && channel.type.length > 0;
}

export type UserInteractionState =
  | 'received'
  | 'intent_resolved'
  | 'confirmation_pending'
  | 'executing'
  | 'completed'
  | 'cancelled'
  | 'failed';

export const TERMINAL_INTERACTION_STATES: readonly UserInteractionState[] = ['completed', 'cancelled', 'failed'];

export const ALLOWED_INTERACTION_TRANSITIONS: Record<UserInteractionState, readonly UserInteractionState[]> = {
  received: ['intent_resolved', 'cancelled', 'failed'],
  intent_resolved: ['confirmation_pending', 'executing', 'cancelled', 'failed'],
  confirmation_pending: ['executing', 'cancelled', 'failed'],
  executing: ['completed', 'cancelled', 'failed'],
  completed: [],
  cancelled: [],
  failed: [],
};

export interface InteractionTransitionResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function validateInteractionTransition(from: UserInteractionState, to: UserInteractionState): InteractionTransitionResult {
  if (TERMINAL_INTERACTION_STATES.includes(from)) {
    return { allowed: false, reason: `terminal state ${from}` };
  }
  const allowed = ALLOWED_INTERACTION_TRANSITIONS[from].includes(to);
  return allowed ? { allowed: true } : { allowed: false, reason: `${from}->${to} not allowed` };
}

// Intent handling
export interface CapturedIntent {
  readonly rawText: string;
  readonly normalized: string;
  readonly confidence: number;
  readonly ambiguous: boolean;
}

export function captureIntent(rawText: string): CapturedIntent {
  const normalized = rawText.trim().toLowerCase().replace(/\s+/g, ' ');
  const ambiguous = normalized.length === 0 || normalized.includes('maybe') || normalized.includes('or');
  const confidence = ambiguous ? 0.4 : 0.9;
  return { rawText, normalized, confidence, ambiguous };
}

export interface ClarificationRequest {
  readonly question: string;
  readonly options?: string[];
}

export function buildClarification(intent: CapturedIntent): ClarificationRequest | null {
  if (!intent.ambiguous) return null;
  return { question: 'Please clarify your request.', options: [] };
}

// Confirmation
export interface ConfirmationRequest {
  readonly action: string;
  readonly target: string;
  readonly reason: string;
  readonly expiresAt: string;
}

export function buildConfirmation(action: string, target: string, reason: string, expiresAt: string): ConfirmationRequest {
  return { action, target, reason, expiresAt };
}

export function bindApproval(approval: { action: string; target: string }, request: ConfirmationRequest): boolean {
  return approval.action === request.action && approval.target === request.target;
}

export function isExpired(request: ConfirmationRequest, now: string): boolean {
  return Date.parse(now) > Date.parse(request.expiresAt);
}

// Session
export interface SessionState {
  readonly sessionId: string;
  readonly contextId: string;
  readonly active: boolean;
  readonly expiresAt: string;
  readonly lastActivityAt: string;
}

export function createSession(sessionId: string, contextId: string, expiresAt: string): SessionState {
  return { sessionId, contextId, active: true, expiresAt, lastActivityAt: new Date().toISOString() };
}

export function switchSessionSafe(current: SessionState, nextSessionId: string, now: string): boolean {
  if (!current.active) return false;
  if (Date.parse(now) > Date.parse(current.expiresAt)) return false;
  return nextSessionId !== current.sessionId;
}

export function isSessionExpired(session: SessionState, now: string): boolean {
  return Date.parse(now) > Date.parse(session.expiresAt);
}

// Progress and response
export interface InteractionProgressState {
  readonly state: UserInteractionState;
  readonly percent?: number;
  readonly message: string;
  readonly uncertain: boolean;
}

export function buildProgress(state: UserInteractionState, message: string, percent?: number, uncertain = false): InteractionProgressState {
  const p: InteractionProgressState = { state, message, uncertain };
  if (percent !== undefined) (p as { percent?: number }).percent = percent;
  return p;
}

export interface ResponseStructure {
  readonly summary: string;
  readonly detail?: string;
  readonly artifactRefs: string[];
  readonly status: 'success' | 'partial' | 'failure' | 'cancelled';
}

export function buildResponse(summary: string, status: ResponseStructure['status'], detail?: string, artifactRefs: string[] = []): ResponseStructure {
  const r: ResponseStructure = { summary, artifactRefs, status, ...(detail !== undefined ? { detail } : {}) };
  return r;
}

// Errors
export interface UserErrorEnvelope {
  readonly code: string;
  readonly userMessage: string;
  readonly nextStep?: string;
  readonly retryable: boolean;
}

export function mapErrorToUser(code: string, message: string, retryable: boolean, nextStep?: string): UserErrorEnvelope {
  const env: UserErrorEnvelope = { code, userMessage: message, retryable, ...(nextStep !== undefined ? { nextStep } : {}) };
  return env;
}

// Cancel
export interface CancelRequest {
  readonly interactionId: string;
  readonly requestedAt: string;
  readonly reason: string;
}

export interface CancelAck {
  readonly interactionId: string;
  readonly acknowledged: boolean;
  readonly finalState: UserInteractionState;
}

export function buildCancelRequest(interactionId: string, reason: string): CancelRequest {
  return { interactionId, requestedAt: new Date().toISOString(), reason };
}

// Accessibility and privacy
export interface AccessibilityFlags {
  readonly textFirst: boolean;
  readonly keyboardNavigable: boolean;
}

export function checkInteractionAccessibility(flags: AccessibilityFlags): boolean {
  return flags.textFirst && flags.keyboardNavigable;
}

const SENSITIVE = ['password', 'token', 'secret', 'key', 'authorization'];

export function redactUserMessage(message: string): string {
  let out = message;
  for (const word of SENSITIVE) {
    const re = new RegExp(word, 'gi');
    out = out.replace(re, '[redacted]');
  }
  return out;
}

// Contract validation
export interface UserInteractionContract {
  readonly channelTypes: string[];
  readonly requiredFields: string[];
  readonly supportsConfirmation: boolean;
  readonly supportsCancellation: boolean;
  readonly accessibilityRequired: boolean;
}

export interface ChannelAdapter {
  readonly channelId: string;
  readonly type: string;
  readonly fields: string[];
  readonly supportsConfirmation: boolean;
  readonly supportsCancellation: boolean;
  readonly accessibility: AccessibilityFlags;
}

export function validateInteractionContract(adapter: ChannelAdapter, contract: UserInteractionContract): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!contract.channelTypes.includes(adapter.type)) errors.push('unsupported channel type');
  for (const field of contract.requiredFields) {
    if (!adapter.fields.includes(field)) errors.push(`missing field ${field}`);
  }
  if (contract.supportsConfirmation && !adapter.supportsConfirmation) errors.push('confirmation not supported');
  if (contract.supportsCancellation && !adapter.supportsCancellation) errors.push('cancellation not supported');
  if (contract.accessibilityRequired && !checkInteractionAccessibility(adapter.accessibility)) errors.push('accessibility not satisfied');
  return { valid: errors.length === 0, errors };
}
