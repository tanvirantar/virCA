import type { PolicyRule } from './policy.js';

export const SENSITIVE_ACTIONS: readonly string[] = Object.freeze([
  'filesystem.write',
  'filesystem.delete',
  'shell.exec',
  'network.request',
  'deployment.release',
  'secrets.read',
  'git.push',
]);

export const defaultPolicyRules: readonly PolicyRule[] = Object.freeze(
  SENSITIVE_ACTIONS.map((action) => ({
    action,
    resource: '*',
    allow: ['department'],
    requiresApproval: true,
  })),
);

export const defaultRules = defaultPolicyRules;
export const DEFAULT_POLICY_RULES = defaultPolicyRules;
export const builtinPolicyRules = defaultPolicyRules;