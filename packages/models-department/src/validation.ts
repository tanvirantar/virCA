import { ModelRegistryError } from './types.js';

function fail(message: string): never {
  throw new ModelRegistryError(message, { code: 'INVALID_MODEL_RECORD', category: 'validation', retryable: false });
}

function isNonBlankString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isNonNegativeNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

export function validateModelRecord(record: unknown): void {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    fail('model record must be an object');
  }
  const r = record as Record<string, unknown>;

  if (!isNonBlankString(r.internalId)) fail('internalId is required');
  if (!isNonBlankString(r.provider)) fail('provider is required');
  if (!isNonBlankString(r.providerModelId)) fail('providerModelId is required');
  if (!isNonBlankString(r.displayName)) fail('displayName is required');

  if (!Number.isInteger(r.contextWindow) || (r.contextWindow as number) <= 0) {
    fail('contextWindow must be a positive integer');
  }
  if (!Number.isInteger(r.maxOutputTokens) || (r.maxOutputTokens as number) <= 0) {
    fail('maxOutputTokens must be a positive integer');
  }

  if (!Array.isArray(r.capabilities)) fail('capabilities must be an array');
  if (!Array.isArray(r.limitations)) fail('limitations must be an array');
  if (!Array.isArray(r.evidenceRefs)) fail('evidenceRefs must be an array');

  const cost = r.cost;
  if (!cost || typeof cost !== 'object' || Array.isArray(cost)) fail('cost is required');
  const c = cost as Record<string, unknown>;
  if (!isNonNegativeNumber(c.inputPerMTok)) fail('cost.inputPerMTok must be a non-negative number');
  if (!isNonNegativeNumber(c.outputPerMTok)) fail('cost.outputPerMTok must be a non-negative number');

  if (r.status !== 'active' && r.status !== 'retired') fail('status must be active or retired');

  if (r.sensitivity === undefined || r.sensitivity === null) fail('sensitivity is required');

  if (!r.metadata || typeof r.metadata !== 'object' || Array.isArray(r.metadata)) fail('metadata must be an object');

  for (const item of r.capabilities as unknown[]) {
    if (typeof item !== 'string') fail('capabilities must contain strings');
  }
  for (const item of r.limitations as unknown[]) {
    if (typeof item !== 'string') fail('limitations must contain strings');
  }
  for (const item of r.evidenceRefs as unknown[]) {
    if (typeof item !== 'string') fail('evidenceRefs must contain strings');
  }
}

export function validateModelRecordIssues(record: unknown): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  try {
    validateModelRecord(record);
  } catch (err) {
    issues.push(err instanceof Error ? err.message : String(err));
  }
  return { valid: issues.length === 0, issues };
}
