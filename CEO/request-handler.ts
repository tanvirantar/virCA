import { UserRequest, validateUserRequest } from '@virca/contracts';
import { RequestAnalyzer } from './request-analyzer.js';
import { ContextCoordinator } from './context-coordinator.js';
import { ContextBundle } from './context-coordinator.js';
import { type ApprovalState } from './directive-builder.js';
import { type AcceptanceRecommendation } from './result-reviewer.js';
import { Planning, StrategicPlan } from './planning.js';

/**
 * Request Intake and Lifecycle Coordination
 * Plan 5.03 §10.3
 * Responsibility: Managing request intake, identity, and state lifecycle.
 */
export class RequestHandler {
  private analyzer: RequestAnalyzer;
  private contextCoordinator: ContextCoordinator;
  private planning: Planning;
  private lifecycle: RequestLifecycle;

  constructor() {
    this.analyzer = new RequestAnalyzer();
    this.contextCoordinator = new ContextCoordinator();
    this.planning = new Planning();
    this.lifecycle = new RequestLifecycle();
  }

  /** Read-only access to this handler's request lifecycle (§12, owned per §10.3). */
  public getLifecycle(): RequestLifecycle {
    return this.lifecycle;
  }

  /**
   * Handles a raw UserRequest: validates it, analyzes it, and coordinates context.
   * Plan 5.03 §10.3: Request Intake and Lifecycle Coordination.
   */
  public handleRequest(rawInput: unknown): {
    validated: UserRequest;
    analysis: ReturnType<RequestAnalyzer['analyze']>;
    context: ContextBundle;
    plan?: StrategicPlan | undefined;
  } {
    let validated: UserRequest;
    try {
      validated = validateUserRequest(rawInput);
    } catch (error) {
      throw new Error(`Request validation failed: ${(error as Error).message}`, { cause: error });
    }

    // Rule 1: Analysis follows literal receipt (Received → Analyzing).
    this.lifecycle.transition('Analyzing');

    const analysis = this.analyzer.analyze(validated);

    // Rule 2: If important information is missing, request clarification.
    if (analysis.clarificationNeeded) {
      this.lifecycle.transition('Clarification Required', { clarificationNeeded: true });
      const context = this.contextCoordinator.determineContext(validated);
      return { validated, analysis, context };
    }

    // Rule 2: Analyzing → Planned (if clarification not needed).
    this.lifecycle.transition('Planned', { clarificationNeeded: false });

    const plan = this.planning.createPlan(validated, analysis);
    const context = this.contextCoordinator.determineContext(validated);

    return {
      validated,
      analysis,
      context,
      plan,
    };
  }
}

/**
 * CEO User Request Lifecycle State Model
 * Plan 5.03 §12 (User Request Lifecycle) — encoded literally, no invented rules.
 */
export type LifecycleState =
  | 'Received'
  | 'Analyzing'
  | 'Clarification Required'
  | 'Planned'
  | 'Awaiting Approval'
  | 'Delegated to COO'
  | 'In Progress'
  | 'Under Review'
  | 'Completed'
  | 'Completed with Limitations'
  | 'Partially Completed'
  | 'Blocked'
  | 'Failed'
  | 'Cancelled'
  | 'Revision Required';

export const TERMINAL_STATES: ReadonlySet<LifecycleState> = new Set([
  'Completed',
  'Completed with Limitations',
  'Partially Completed',
  'Blocked',
  'Failed',
  'Cancelled',
]);

export interface TransitionContext {
  readonly approvalState?: ApprovalState | undefined;
  readonly clarificationNeeded?: boolean | undefined;
  readonly approvalRequired?: boolean | undefined;
  readonly resultRecommendation?: AcceptanceRecommendation | undefined;
  readonly blockers?: readonly string[] | undefined;
  readonly cooConfirmed?: boolean | undefined;
}

export interface TransitionRecord {
  readonly from: LifecycleState;
  readonly to: LifecycleState;
}

type Guard = (ctx: TransitionContext) => boolean;

const always: Guard = () => true;
const approved: Guard = (ctx) => ctx.approvalState === 'approved';
const hasBlockers: Guard = (ctx) => (ctx.blockers?.length ?? 0) > 0;
const viaCOO: Guard = (ctx) => ctx.cooConfirmed === true;
const isAccept: Guard = (ctx) => ctx.resultRecommendation === 'accept';
const isRevision: Guard = (ctx) => ctx.resultRecommendation === 'revision-required';

const TRANSITIONS: Readonly<
  Record<LifecycleState, Readonly<Partial<Record<LifecycleState, Guard>>>>
> = {
  Received: { Analyzing: always },
  Analyzing: {
    'Clarification Required': (ctx) => ctx.clarificationNeeded === true,
    Planned: (ctx) => ctx.clarificationNeeded !== true,
  },
  'Clarification Required': { Planned: always },
  Planned: {
    'Awaiting Approval': (ctx) => ctx.approvalRequired === true,
    'Delegated to COO': (ctx) => ctx.approvalRequired !== true,
  },
  'Awaiting Approval': { 'Delegated to COO': approved },
  'Delegated to COO': { 'In Progress': always },
  'In Progress': { 'Under Review': always },
  'Under Review': {
    Completed: isAccept,
    'Completed with Limitations': always,
    'Partially Completed': always,
    Blocked: hasBlockers,
    Failed: always,
    Cancelled: viaCOO,
    'Revision Required': isRevision,
  },
  'Revision Required': { 'Delegated to COO': always },
  Completed: {},
  'Completed with Limitations': {},
  'Partially Completed': {},
  Blocked: {},
  Failed: {},
  Cancelled: {},
};

export class RequestLifecycle {
  private current: LifecycleState;
  private readonly records: TransitionRecord[] = [];

  public constructor(initial: LifecycleState = 'Received') {
    this.current = initial;
  }

  public get state(): LifecycleState {
    return this.current;
  }

  public get history(): readonly TransitionRecord[] {
    return Object.freeze([...this.records]);
  }

  public canTransition(to: LifecycleState, ctx: TransitionContext = {}): boolean {
    if (TERMINAL_STATES.has(this.current)) return false;
    const guard = TRANSITIONS[this.current]?.[to];
    return guard !== undefined && guard(ctx);
  }

  public transition(to: LifecycleState, ctx: TransitionContext = {}): LifecycleState {
    if (!this.canTransition(to, ctx)) {
      throw new Error(
        `Illegal lifecycle transition: ${this.current} → ${to}. ` +
          'Permitted transitions are defined by Plan 5.03 §12 only.',
      );
    }
    const from = this.current;
    this.current = to;
    this.records.push(Object.freeze({ from, to }));
    return this.current;
  }
}