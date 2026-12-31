import { validateActor, type Actor } from './subject.js';

export interface PolicyRule {
  action: string;
  resource: string;
  allow: string[];
  requiresApproval?: boolean;
}

export interface PolicyCheckInput {
  actor: Actor | unknown;
  action: string;
  resource: string;
}

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
  requiresApproval: boolean;
}

export interface PolicyEngine {
  check(input: PolicyCheckInput): PolicyDecision;
}

function freezeDecision(d: PolicyDecision): PolicyDecision {
  return Object.freeze({ ...d });
}

export function createPolicyEngine(options: { rules: PolicyRule[] }): PolicyEngine {
  const rules = options.rules ?? [];
  return {
    check(input) {
      let actor: Actor;
      try {
        actor = validateActor(input.actor);
      } catch {
        return freezeDecision({ allowed: false, reason: 'invalid actor', requiresApproval: false });
      }
      const action = input.action;
      const resource = input.resource;
      if (typeof action !== 'string' || action.trim().length === 0) {
        return freezeDecision({ allowed: false, reason: 'unknown action', requiresApproval: false });
      }
      if (typeof resource !== 'string' || resource.trim().length === 0) {
        return freezeDecision({ allowed: false, reason: 'unknown resource', requiresApproval: false });
      }
      const rule = rules.find((r) => r.action === action && (r.resource === resource || r.resource === '*'));
      if (!rule) {
        return freezeDecision({ allowed: false, reason: 'no matching rule', requiresApproval: false });
      }
      const allow = rule.allow ?? [];
      const granted =
        actor.kind === 'department'
          ? allow.includes('department') && actor.capabilities.includes(resource)
          : actor.kind === 'worker'
            ? actor.capabilities.some((c) => allow.includes(c))
            : allow.includes(actor.kind) || actor.capabilities.some((c) => allow.includes(c));
      if (!granted) {
        return freezeDecision({ allowed: false, reason: 'not permitted', requiresApproval: !!rule.requiresApproval });
      }
      return freezeDecision({
        allowed: true,
        reason: 'allowed',
        requiresApproval: !!rule.requiresApproval,
      });
    },
  };
}