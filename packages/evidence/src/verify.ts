import type { RecordStore } from '@virca/persistence';
import type { EvidenceRecord, EvidenceKind } from './evidence.js';
import { createEvidenceStore } from './evidence.js';

export interface VerifierCheckResult {
  readonly name: string;
  readonly status: 'passed' | 'failed' | 'inconclusive';
  readonly detail: string;
}

export interface VerificationResult {
  readonly taskId: string;
  readonly status: 'passed' | 'failed' | 'inconclusive';
  readonly checks: readonly VerifierCheckResult[];
}

export interface VerifierCheck {
  readonly name: string;
  run(records: readonly EvidenceRecord[]): VerifierCheckResult;
}

export interface CreateVerifierOptions {
  store: RecordStore;
  checks?: readonly VerifierCheck[];
}

function freezeResult(r: VerificationResult): VerificationResult {
  return Object.freeze({ ...r, checks: Object.freeze(r.checks.map((c) => Object.freeze({ ...c }))) }) as VerificationResult;
}

function hasFailingMarker(text: string): boolean {
  if (!text) return false;
  if (/\bFAIL\b/.test(text)) return true;
  if (/exit\s*code\D*[1-9]/i.test(text)) return true;
  if (/exitCode\D*[1-9]/i.test(text)) return true;
  return false;
}

export function createVerifier(options: CreateVerifierOptions) {
  const store = options.store;
  const evidenceStore = createEvidenceStore({ store });
  const customChecks = options.checks ?? [];

  (createVerifier as any).store = store;

  return {
    store,
    evidenceStore,
    verify(input: { taskId: string; requiredKinds?: readonly EvidenceKind[] }): VerificationResult {
      const taskId = input.taskId;
      const requiredKinds = input.requiredKinds ?? [];
      const records = evidenceStore.list({ taskId });
      const checks: VerifierCheckResult[] = [];

      if (records.length === 0) {
        checks.push({ name: 'evidence present', status: 'failed', detail: 'no evidence recorded: task produced no evidence' });
        return freezeResult({ taskId, status: 'failed', checks });
      }

      checks.push({ name: 'evidence present', status: 'passed', detail: `${records.length} evidence record(s) found` });

      // required kinds
      for (const kind of requiredKinds) {
        const present = records.some((r) => r.kind === kind);
        checks.push({
          name: `${kind} evidence`,
          status: present ? 'passed' : 'failed',
          detail: present ? `${kind} evidence present` : `missing evidence kind: ${kind}`,
        });
      }

      // failing markers in test/command evidence
      for (const rec of records) {
        if (rec.kind === 'test' || rec.kind === 'command') {
          const text = `${rec.summary} ${rec.reference}`;
          if (hasFailingMarker(text)) {
            checks.push({
              name: `${rec.kind} result`,
              status: 'failed',
              detail: `failing marker in ${rec.kind} evidence: ${rec.summary}`,
            });
          }
        }
      }

      // custom checks
      for (const c of customChecks) {
        try {
          const r = c.run(records);
          checks.push({ name: c.name, status: r.status, detail: r.detail });
        } catch (err) {
          checks.push({ name: c.name, status: 'failed', detail: err instanceof Error ? err.message : String(err) });
        }
      }

      let status: VerificationResult['status'] = 'passed';
      if (checks.some((c) => c.status === 'failed')) status = 'failed';
      else if (checks.some((c) => c.status === 'inconclusive')) status = 'inconclusive';
      // if no required kinds and no checks, inconclusive
      if (checks.length === 0) status = 'passed';

      return freezeResult({ taskId, status, checks });
    },
  };
}