export const MODEL_CAPABILITIES = Object.freeze([
  'vision',
  'tools',
  'json-mode',
  'long-context',
  'reasoning',
  'streaming',
  'embeddings',
] as const);

export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

export function hasCapability(model: { capabilities?: readonly string[] }, capability: string): boolean {
  return Array.isArray(model.capabilities) && model.capabilities.includes(capability);
}

export function hasCapabilities(model: { capabilities?: readonly string[] }, capabilities: readonly string[]): boolean {
  return hasAllCapabilities(model, capabilities);
}

export function matchesCapabilities(modelCapabilities: readonly string[], required: readonly string[]): boolean {
  return capabilityMatch(modelCapabilities, required);
}

export function hasAllCapabilities(model: { capabilities?: readonly string[] }, required: readonly string[]): boolean {
  if (!Array.isArray(model.capabilities)) return false;
  return required.every((c) => model.capabilities!.includes(c));
}

export function capabilityMatch(modelCapabilities: readonly string[], required: readonly string[]): boolean {
  return required.every((c) => modelCapabilities.includes(c));
}
