export interface PlanStep {
  id: string;
  title: string;
  status: 'pending' | 'active' | 'done' | 'failed';
  files?: string[];
  checks?: string[];
  risks?: string[];
}

export interface Plan {
  id: string;
  goal: string;
  steps: PlanStep[];
  createdAt: string;
  source: 'provider' | 'fallback';
  replanCount: number;
  maxReplans: number;
}

export interface CreatePlanOptions {
  goal: string;
  context?: string;
  provider?: { invoke?: (req: any) => Promise<any> };
  maxReplans?: number;
}

function fallbackPlan(goal: string): PlanStep[] {
  const steps: PlanStep[] = [];
  const lower = goal.toLowerCase();
  steps.push({ id: 'inspect', title: 'Inspect project files and gather context', status: 'pending', checks: ['read files'] });
  if (/test|build|fix|implement|add/.test(lower)) {
    steps.push({ id: 'change', title: 'Make the requested code changes', status: 'pending', checks: ['edit files'] });
  }
  steps.push({ id: 'verify', title: 'Run verification checks', status: 'pending', checks: ['tests'] });
  steps.push({ id: 'report', title: 'Report results and evidence', status: 'pending' });
  return steps;
}

export async function createPlan(options: CreatePlanOptions): Promise<Plan> {
  const goal = options.goal;
  const maxReplans = options.maxReplans ?? 3;
  let source: 'provider' | 'fallback' = 'fallback';
  let steps = fallbackPlan(goal);

  if (options.provider?.invoke) {
    try {
      const res = await options.provider.invoke({
        modelId: 'planner',
        prompt: `Create a JSON plan for: ${goal}\nContext: ${options.context ?? ''}\nReturn {"steps":[{"title":"...","files":[],"checks":[],"risks":[]}]}`,
        messages: [{ role: 'user', content: goal }],
        tools: [],
        correlationId: 'plan',
      });
      const text = String(res?.text ?? '');
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (Array.isArray(parsed?.steps) && parsed.steps.length > 0) {
          steps = parsed.steps.map((s: any, i: number) => ({
            id: `step-${i + 1}`,
            title: String(s.title ?? s.name ?? `Step ${i + 1}`),
            status: 'pending',
            files: Array.isArray(s.files) ? s.files : undefined,
            checks: Array.isArray(s.checks) ? s.checks : undefined,
            risks: Array.isArray(s.risks) ? s.risks : undefined,
          }));
          source = 'provider';
        }
      }
    } catch {
      source = 'fallback';
    }
  }

  return {
    id: `plan_${Date.now()}`,
    goal,
    steps,
    createdAt: new Date().toISOString(),
    source,
    replanCount: 0,
    maxReplans,
  };
}

export function updatePlanStep(plan: Plan, stepId: string, status: PlanStep['status']): Plan {
  const steps = plan.steps.map((s) => (s.id === stepId ? { ...s, status } : { ...s }));
  return { ...plan, steps };
}

export function replan(plan: Plan, reason: string): Plan {
  if (plan.replanCount >= plan.maxReplans) {
    return { ...plan, steps: plan.steps.map((s) => ({ ...s })) };
  }
  const newSteps = plan.steps.map((s) => (s.status === 'failed' ? { ...s, status: 'pending' as const } : { ...s }));
  // append a re-plan marker step
  newSteps.push({ id: `replan-${plan.replanCount + 1}`, title: `Re-plan: ${reason}`, status: 'pending' });
  return { ...plan, steps: newSteps, replanCount: plan.replanCount + 1 };
}

// Alias
export const planTask = createPlan;
export const createTaskPlan = createPlan;
export const updateStep = updatePlanStep;
export const replanTask = replan;
