import { VirError } from '@virca/core';
import type { RecordStore } from '@virca/persistence';
import { createEvidenceStore } from './evidence.js';
import type { VerificationResult } from './verify.js';

export interface QualityGateOptions {
  verifier: any;
  audit?: { record: (input: any) => any };
  store?: RecordStore;
  evidenceStore?: { record: (input: any) => any };
}

export interface QualityGateResult extends VerificationResult {
  readonly producerDepartment: string;
  readonly verifierDepartment: string;
}

export function createQualityGate(options: QualityGateOptions) {
  const verifier = options.verifier;
  const audit = options.audit;
  const resolvedEvidenceStore =
    options.evidenceStore ??
    verifier?.evidenceStore ??
    (options.store ? createEvidenceStore({ store: options.store }) : undefined);

  return {
    gate(input: { taskId: string; requiredKinds?: any; producerDepartment: string; verifierDepartment: string }): QualityGateResult {
      if (input.producerDepartment === input.verifierDepartment) {
        throw new VirError('Self-verification is not allowed', { code: 'SELF_VERIFY', category: 'policy' as never, retryable: false });
      }
      const result = verifier.verify({ taskId: input.taskId, requiredKinds: input.requiredKinds }) as VerificationResult;
      // record review evidence
      const storeEvidence = resolvedEvidenceStore ?? verifier?.evidenceStore;
      if (storeEvidence && typeof storeEvidence.record === 'function') {
        try {
          storeEvidence.record({
            taskId: input.taskId,
            kind: 'review',
            summary: `verification ${result.status}`,
            reference: `review:${input.verifierDepartment}`,
            producedBy: input.verifierDepartment,
          });
        } catch {
          // ignore
        }
      }
      // audit
      if (audit) {
        try {
          audit.record({
            actor: input.verifierDepartment,
            action: 'verify',
            target: input.taskId,
            outcome: result.status,
            correlationId: (globalThis as any).crypto?.randomUUID?.() ?? String(Date.now()),
            details: { producerDepartment: input.producerDepartment, verifierDepartment: input.verifierDepartment, status: result.status },
          });
        } catch {
          // ignore
        }
      }
      return Object.freeze({ ...result, producerDepartment: input.producerDepartment, verifierDepartment: input.verifierDepartment }) as QualityGateResult;
    },
  };
}