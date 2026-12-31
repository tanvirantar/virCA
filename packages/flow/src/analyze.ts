import { VirError } from '@virca/core';
import type { UserRequest } from '@virca/contracts';
import type { CapabilityCatalog } from '@virca/org';

const KEYWORD_TO_DEPARTMENT: Record<string, string> = {
  test: 'Quality', tests: 'Quality', testing: 'Quality', verify: 'Quality', verification: 'Quality', qa: 'Quality', quality: 'Quality',
  design: 'Creative', creative: 'Creative', ui: 'Creative', ux: 'Creative', visual: 'Creative', brand: 'Creative',
  security: 'Security', secure: 'Security', auth: 'Security', authentication: 'Security', authorization: 'Security', vulnerability: 'Security',
  data: 'Data', dataset: 'Data', database: 'Data', sql: 'Data', etl: 'Data',
  model: 'Models', models: 'Models', ml: 'Models', ai: 'Models', llm: 'Models', training: 'Models',
  integration: 'Integration', integrate: 'Integration', api: 'Integration', webhook: 'Integration', connector: 'Integration',
  research: 'Research', investigate: 'Research', analysis: 'Research',
  build: 'Engineering', code: 'Engineering', implement: 'Engineering', engineering: 'Engineering', dev: 'Engineering', develop: 'Engineering', feature: 'Engineering', tool: 'Engineering', fix: 'Engineering', bug: 'Engineering', issue: 'Engineering', error: 'Engineering', problem: 'Engineering',
  infra: 'Infrastructure', infrastructure: 'Infrastructure', deploy: 'Infrastructure', deployment: 'Infrastructure', devops: 'Infrastructure', cloud: 'Infrastructure', kubernetes: 'Infrastructure',
  experience: 'Experience', usability: 'Experience', accessibility: 'Experience',
};

const DEFAULT_CAPABILITY: Record<string, string> = {
  Quality: 'verify',
  Creative: 'design',
  Security: 'secure',
  Data: 'process-data',
  Models: 'process-model',
  Integration: 'integrate',
  Research: 'research',
  Engineering: 'process',
  Infrastructure: 'deploy',
  Experience: 'experience',
};

export interface AnalyzedDeliverable {
  readonly key: string;
  readonly capability: string;
  readonly description: string;
}

export interface AnalyzedRequest {
  readonly objective: string;
  readonly deliverables: readonly AnalyzedDeliverable[];
  readonly constraints: readonly string[];
  readonly requiresApproval: boolean;
}

export function analyzeRequest(request: UserRequest, catalog?: CapabilityCatalog): AnalyzedRequest {
  const text = request?.input?.text;
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new VirError('Request text must be non-blank', { code: 'BLANK_TEXT', category: 'validation', retryable: false });
  }

  const lower = text.toLowerCase();
  const words = lower.split(/[^a-z0-9]+/).filter(Boolean);
  const departments = new Set<string>();
  for (const w of words) {
    const dept = KEYWORD_TO_DEPARTMENT[w];
    if (dept) departments.add(dept);
  }

  // resolve capabilities
  const deliverables: AnalyzedDeliverable[] = [];
  let index = 0;
  const used = new Set<string>();
  for (const dept of departments) {
    let capability: string | undefined;
    if (catalog) {
      try {
        // find a capability owned by this department
        const list = catalog.byDepartment(dept);
        if (list.length > 0) capability = list[0]!.capability;
      } catch {
        // ignore
      }
    }
    if (!capability) capability = DEFAULT_CAPABILITY[dept] ?? 'process';
    if (used.has(capability)) continue;
    used.add(capability);
    index++;
    deliverables.push({ key: `d${index}`, capability, description: `${dept} task` });
  }

  if (deliverables.length === 0) {
    // default Engineering capability
    let capability = 'process';
    if (catalog) {
      const list = catalog.byDepartment('Engineering');
      if (list.length > 0) capability = list[0]!.capability;
    }
    deliverables.push({ key: 'd1', capability, description: 'Engineering task' });
  }

  const requiresApproval = /\b(approve|approval|production|deploy)\b/.test(lower);

  const result: AnalyzedRequest = {
    objective: text.trim(),
    deliverables: Object.freeze(deliverables.map((d) => Object.freeze(d))),
    constraints: Object.freeze([]),
    requiresApproval,
  };
  return Object.freeze(result) as AnalyzedRequest;
}