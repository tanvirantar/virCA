import { VirError } from '@virca/core';

export type ActorKind = 'user' | 'ceo' | 'coo' | 'department' | 'worker';

export interface Actor {
  kind: ActorKind;
  id: string;
  capabilities: string[];
}

const KINDS: ReadonlySet<string> = new Set(['user', 'ceo', 'coo', 'department', 'worker']);

export function validateActor(actor: unknown): Actor {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) {
    throw new VirError('Actor must be an object', { code: 'INVALID_ACTOR', category: 'validation', retryable: false });
  }
  const a = actor as Record<string, unknown>;
  if (typeof a.kind !== 'string' || !KINDS.has(a.kind)) {
    throw new VirError('Actor kind is invalid', { code: 'INVALID_ACTOR', category: 'validation', retryable: false });
  }
  if (typeof a.id !== 'string' || a.id.trim().length === 0) {
    throw new VirError('Actor id must be non-blank', { code: 'INVALID_ACTOR', category: 'validation', retryable: false });
  }
  if (!Array.isArray(a.capabilities)) {
    throw new VirError('Actor capabilities must be a list', { code: 'INVALID_ACTOR', category: 'validation', retryable: false });
  }
  const caps: string[] = [];
  const seen = new Set<string>();
  for (const c of a.capabilities) {
    if (typeof c !== 'string' || c.trim().length === 0) {
      throw new VirError('Actor capabilities must be non-blank strings', { code: 'INVALID_ACTOR', category: 'validation', retryable: false });
    }
    if (seen.has(c)) {
      throw new VirError('Actor capabilities must be unique', { code: 'INVALID_ACTOR', category: 'validation', retryable: false });
    }
    seen.add(c);
    caps.push(c);
  }
  return { kind: a.kind as ActorKind, id: a.id, capabilities: caps };
}