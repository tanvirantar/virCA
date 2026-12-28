import { VirError } from '@virca/core';

export type ModelStatus = 'active' | 'retired';

export interface ModelCost {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
}

export interface ModelRecord {
  readonly internalId: string;
  readonly provider: string;
  readonly providerModelId: string;
  readonly displayName: string;
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly capabilities: readonly string[];
  readonly limitations: readonly string[];
  readonly cost: ModelCost;
  readonly status: ModelStatus;
  readonly sensitivity: unknown;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly evidenceRefs: readonly string[];
}

export interface SelectionTask {
  readonly requiredCapabilities?: readonly string[];
  readonly minContextTokens?: number;
  readonly sensitivity?: unknown;
  readonly budget?: { readonly maxCostPerMTok?: number };
  readonly preferredProvider?: string;
  readonly excludedModels?: readonly string[];
  readonly models?: readonly ModelRecord[];
  readonly candidates?: readonly ModelRecord[];
}

export interface SelectionDecision {
  readonly modelId: string;
  readonly runnerUps: readonly string[];
  readonly reasons: readonly string[];
  readonly confidence: number;
}

export class ModelRegistryError extends VirError {}
export class ModelSelectionError extends VirError {}
