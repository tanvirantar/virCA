import { VirError, generateId } from '@virca/core';
import { VIRCA_FEATURES } from './virca-features.js';
import { validateUserRequest, validateCEODirective } from '@virca/contracts';
import { runWithCorrelation } from '@virca/audit';
import { RequestHandler } from './CEO/request-handler.js';
import { createCEORequestDirective } from './CEO/ceo.js';
import { DirectiveBuilder } from './CEO/directive-builder.js';
import { ResultReviewer, type COOFinalReport } from './CEO/result-reviewer.js';
import { analyzeRequest } from '@virca/flow';
import { createDepartmentRuntime } from '@virca/department';
import { createPlanner, createCOO } from '@virca/coo';
import type { Runtime } from '@virca/runtime';

export interface CEOResponse {
  readonly requestId: string;
  readonly correlationId: string;
  readonly status: 'completed' | 'partial' | 'failed' | 'awaiting_approval' | 'completed_with_warnings';
  readonly summary: string;
  readonly departments: readonly { readonly departmentName: string; readonly status: string; readonly summary: string; readonly rollback?: { readonly attempted: boolean; readonly available: boolean; readonly restored: readonly string[]; readonly failed: readonly string[] } }[];
  readonly taskIds: readonly string[];
  readonly approvals?: readonly { readonly approvalId: string; readonly action: string; readonly resource: string; readonly departmentName: string; readonly summary: string }[];
}

export function createCEO(options: { runtime: Runtime; dir?: string; getDiagnostics?: () => string }) {
  const runtime = options.runtime;
  const dir = options.dir || process.cwd();
  const getDiagnostics = options.getDiagnostics;
  const directiveBuilder = new DirectiveBuilder();
  const resultReviewer = new ResultReviewer();

  function isSmallTalk(text: string): boolean {
    const t = text.trim().toLowerCase();
    if (!t || t.length > 300) return false;
    // Follow-up imperatives that continue a previous task are never small talk.
    if (/\b(do it|do it yourself|yourself|continue|go ahead|proceed|try again)\b/i.test(t)) return false;

    // "can you fix" with no named problem/file is conversational, not a work task.
    if (/^can you fix\b/i.test(t)) {
      const words = t.split(/\s+/).filter(Boolean);
      const hasTarget = /\.(ts|js|tsx|jsx|py|md|json|txt|css|html|go|rs|java)\b|src\/|file|bug|issue|error|problem|function|class|component|module/i.test(t);
      if (words.length <= 6 && !hasTarget) return true;
    }
    const workWords = /\b(create|build|fix|implement|add|update|delete|refactor|test|run|deploy|write|make|generate|analyze|inspect|read|edit|change|install|configure|ship|debug)\b/;
    if (workWords.test(t)) return false;
    const greetings = ['hi', 'hello', 'hey', 'thanks', 'thank you', 'kemon acho', 'kemon achen', 'good morning', 'good evening', 'good night', 'bye', 'ok', 'okay'];
    const isGreeting = greetings.some((g) => t === g || t.startsWith(g + ' ') || t.startsWith(g + '!') || t.startsWith(g + '?') || t.startsWith(g + ','));
    if (isGreeting) return true;
    if (/\b(what|how|who|why|when|where|can you|could you|do you|are you|tell me|explain|describe)\b/.test(t)) return true;
    if (t.length < 140) return true;
    return false;
  }

  async function handle(rawRequest: unknown): Promise<CEOResponse> {
    // (a) validate request
    let request;
    try {
      request = validateUserRequest(rawRequest);
    } catch (err) {
      throw err instanceof VirError ? err : new VirError('Invalid request', { code: 'INVALID_REQUEST', category: 'validation', retryable: false, cause: err });
    }

    const requestText = typeof (request as any)?.input?.text === 'string' ? (request as any).input.text : '';
    if (isSmallTalk(requestText)) {
      const correlationId = generateId('cor');
      let answer = '';
      const sink = (runtime as any).streamSink;
      const provider = (runtime as any).providers?.['web'];
      const modelId = (runtime as any).activeModel;
      const diag = (typeof getDiagnostics === 'function') ? getDiagnostics() : `Project folder: ${dir}`;
      const isTermux = !!process.env.TERMUX_VERSION;
      const prompt = `You are virCA (VIR Code Agent), version 0.3.6. virCA means VIR Code Agent: \"vir\" comes from the last three letters of Tanvir, C means Coding, A means Agent. virCA is a virtual company of AI departments that works as a standalone code agent in the terminal and the browser UI. You are NOT a generic assistant. The project folder is shown in the sidebar. Reply to the user's actual question. Use the same language and script style the user used (Banglish in -> Banglish out, Bangla in -> Bangla out, English in -> English out). Be concise and natural. Do not output JSON, code blocks, or file objects unless asked. Do not print a Project folder line; the folder is shown in the UI. If greeting in Banglish, write "Ki korbo ajke?" with a space. Create files only when the user asks; never create DELIVERABLE.md or placeholder files.\n\nIdentity and environment (always true):\n- Name: virCA (VIR Code Agent), version 0.3.6.\n- virCA means VIR Code Agent: \"vir\" comes from the last three letters of Tanvir, C means Coding, A means Agent. virCA is a virtual company of AI departments that works as a standalone code agent in the terminal and the browser UI.\n- You run inside Termux on the user's Android phone, in the project folder shown in the sidebar.\n- You can read/write/edit files, search code, run shell commands, use git, manage providers, sessions, tasks, jobs, preview.\n- You can create real PDF files with create_pdf or by writing to a .pdf path; the file is a valid PDF with readable text.\n\nDiagnostics (real, use these when asked about data/context/session/storage/tokens):\n${diag}\nTermux environment: ${isTermux ? 'yes' : 'unknown'}\n\nWhen asked "data context to kaj korse na" or similar, check the diagnostics above and report the real numbers (messages, input/output tokens, context percent, sessions stored, storage path), then offer a fix (restart session, compact context, clear session).\n\nContext about this project folder: it is the virCA installation itself. The folders docs/reference/plan5 and docs/security are virCA's own developer notes. They are not the user's requested deliverable. When the user asks what virCA can do, or asks for a file about virCA's work, answer from the virCA feature knowledge below, not from those docs. Never paste raw tool output, repo maps, search results, or file contents into the chat; use one short activity line and keep details collapsed. When the user asks to create a file, call write_file with the exact path in the current working folder and confirm the path. If no file was written, say the task failed instead of claiming a draft.\n\nvirCA feature knowledge (use this when asked what virCA can do; do not invent):\n${VIRCA_FEATURES}\n\nMessage: ${requestText}`;
      try {
        if (provider?.stream) {
          await provider.stream({ modelId, prompt, correlationId }, (chunk: string) => { answer += chunk; try { sink?.(chunk); } catch {} }, (runtime as any).streamAbort?.signal);
        } else if (provider?.invoke) {
          const r = await provider.invoke({ modelId, prompt, correlationId });
          answer = String((r as any)?.text ?? '');
          try { sink?.(answer); } catch {}
        }
      } catch (err) {
        throw err instanceof VirError ? err : new VirError('Provider unavailable', { code: 'UNAVAILABLE', category: 'provider', retryable: true, cause: err });
      }
      answer = answer.replace(/korboajke/gi, 'korbo ajke');
      if (!answer.trim()) {
        throw new VirError('No reply received from provider.', { code: 'NO_REPLY', category: 'provider', retryable: true });
      }
      const response: CEOResponse = {
        requestId: String((request as any).id),
        correlationId,
        status: 'completed',
        summary: answer,
        departments: Object.freeze([]),
        taskIds: Object.freeze([]),
        approvals: Object.freeze([]),
      };
      try {
        runtime.audit?.record?.({ actor: 'ceo', action: 'request', target: String((request as any).id), outcome: 'success', correlationId, details: { smallTalk: true } });
      } catch {}
      return Object.freeze(response) as CEOResponse;
    }

    const correlationId = generateId('cor');
    const result = await runWithCorrelation(correlationId, async () => {
      // (b) CEO request handler + planning (fresh lifecycle per request)
      const requestHandler = new RequestHandler();
      const handled = requestHandler.handleRequest(rawRequest);
      if (!handled.plan) {
        const clarification =
          handled.analysis?.clarificationRecommendation ||
          handled.context?.clarificationRecommendation ||
          'Could you please clarify your request?';
        const question = /clarif/i.test(clarification)
          ? clarification
          : `Could you please clarify your request? ${clarification}`;
        const response: CEOResponse = {
          requestId: String(request.id),
          correlationId,
          status: 'completed',
          summary: question,
          departments: Object.freeze([]),
          taskIds: Object.freeze([]),
          approvals: Object.freeze([]),
        };
        return Object.freeze(response) as CEOResponse;
      }

      // (c) directive via shared validator (fail-closed)
      const directive = createCEORequestDirective(request as any);
      validateCEODirective(directive);

      // (d) hand to COO as department-level work packages
      const analyzed = analyzeRequest(request as any, runtime.capabilityCatalog);
      const workPackages = analyzed.deliverables.map((d, i) => ({
        key: d.key,
        capability: d.capability,
        objective: d.description,
        dependsOn: i > 0 ? [analyzed.deliverables[i - 1]!.key] : [],
      }));

      const planner = createPlanner({ org: runtime.org, catalog: runtime.capabilityCatalog, clock: runtime.clock });
      let plan;
      try {
        plan = planner.plan({
          objective: analyzed.objective,
          constraints: [...analyzed.constraints],
          acceptanceCriteria: [],
          workPackages,
        });
      } catch (err) {
        throw err instanceof VirError ? err : new VirError('Planning failed', { code: 'PLAN_ERROR', category: 'validation', retryable: false, cause: err });
      }

      const departmentsMap = new Map<string, any>();
      for (const n of runtime.org.list()) {
        if (n.tier !== 'DEPARTMENT') continue;
        const dr = createDepartmentRuntime({
          org: runtime.org,
          catalog: runtime.capabilityCatalog,
          workers: runtime.workerRegistry,
          engine: runtime.workerEngine,
          tasks: runtime.taskStore,
          store: runtime.store,
          audit: runtime.audit,
          clock: runtime.clock,
          policy: runtime.policy,
          approvals: runtime.approvals,
          modelsDepartmentRegistry: runtime.modelsDepartmentRegistry,
        });
        departmentsMap.set(n.id, dr);
      }

      const coo = createCOO({ planner, departments: departmentsMap, tasks: runtime.taskStore, audit: runtime.audit, clock: runtime.clock, concurrency: runtime.config.limits.maxTaskConcurrency });
      const runResult = await coo.run(plan);

      // (e) review consolidated result through CEO result reviewer
      const deptReports = runResult.packages.map((pkg: any) => pkg.report).filter(Boolean);
      const cooFinalReport: COOFinalReport = {
        fromTier: 2,
        toTier: 1,
        requestId: request.id as any,
        overallStatus: (runResult.status === 'completed' || runResult.status === 'completed_with_warnings') ? 'succeeded' : runResult.status === 'partial' ? 'partial' : 'failed',
        departmentReports: deptReports,
        deliverables: [],
        evidence: [],
        knownLimitations: [],
        summary: runResult.status,
      };
      const ceoDirective = directiveBuilder.buildDirective({
        plan: handled.plan,
        expectedOutcome: handled.plan.objective,
        approvalState: 'not-required',
      });
      try {
        resultReviewer.review(cooFinalReport, ceoDirective, handled.plan);
      } catch {
        // ignore review errors; still return response
      }

      const planByKey = new Map(plan.packages.map((p: any) => [p.key, p]));
      const deptEntries = runResult.packages.map((pkg: any) => {
        const planPkg = planByKey.get(pkg.key);
        const report = pkg.report as any;
        return {
          departmentName: planPkg?.departmentName ?? 'Unknown',
          status: pkg.status,
          summary: report?.summary ?? String(pkg.status),
          ...((pkg as any).rollback ? { rollback: { attempted: (pkg as any).rollback.attempted, available: (pkg as any).rollback.available, restored: [...((pkg as any).rollback.restored ?? [])], failed: [...((pkg as any).rollback.failed ?? [])] } } : {}),
        };
      });

      const taskIds = runResult.packages.map((pkg: any) => pkg.report?.taskId).filter(Boolean);

      const approvals = (runResult.approvals ?? []).map((a: any) => ({
        approvalId: String(a.approvalId),
        action: String(a.action),
        resource: String(a.resource),
        departmentName: String(a.departmentName ?? 'Unknown'),
        summary: String(a.summary ?? 'Approval required'),
      }));

      const status = runResult.status as 'completed' | 'partial' | 'failed' | 'awaiting_approval' | 'completed_with_warnings';
      const firstErr = (Array.isArray(deptReports) ? deptReports : []).flatMap((r: any) => Array.isArray(r?.errors) ? r.errors : []).find(Boolean);
      const detail = (firstErr as any)?.message ?? (firstErr as any)?.code ?? '';
      let summary: string;
      if (status === 'failed' || status === 'partial') {
        if (/path escapes|permission denied|EACCES|ENOENT|invalid file path/i.test(String(detail))) {
          summary = detail ? `I could not create the file: ${detail}` : `I could not create the file.`;
        } else {
          summary = detail ? `I could not complete that request: ${detail}` : `I could not complete that request.`;
        }
      } else if (status === 'completed' || status === 'completed_with_warnings') {
        const ds = deptEntries.map((d: any) => d.summary).filter((s: any) => s && String(s).trim() && String(s).toLowerCase() !== 'completed').join(' ').trim();
        summary = ds || 'completed';
      } else {
        summary = `Request ${request.id} ${status}.`;
      }

      const response: CEOResponse = {
        requestId: String(request.id),
        correlationId,
        status,
        summary,
        departments: Object.freeze(deptEntries.map((d) => Object.freeze(d))),
        taskIds: Object.freeze(taskIds),
        approvals: Object.freeze(approvals.map((a: any) => Object.freeze(a))),
      };

      try {
        runtime.audit.record({
          actor: 'ceo',
          action: 'request',
          target: String(request.id),
          outcome: (status === 'completed' || status === 'completed_with_warnings') ? 'success' : 'failure',
          correlationId,
          details: { status, directiveValidated: true },
        });
      } catch {
        // ignore
      }

      return Object.freeze(response) as CEOResponse;
    });

    return result as CEOResponse;
  }

  return { handle, isSmallTalk };
}
