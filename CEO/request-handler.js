import { validateUserRequest } from '@virca/contracts';
import { RequestAnalyzer } from './request-analyzer.js';
import { ContextCoordinator } from './context-coordinator.js';
import { Planning } from './planning.js';
/**
 * Request Intake and Lifecycle Coordination
 * Plan 5.03 §10.3
 * Responsibility: Managing request intake, identity, and state lifecycle.
 */
export class RequestHandler {
    analyzer;
    contextCoordinator;
    planning;
    lifecycle;
    constructor() {
        this.analyzer = new RequestAnalyzer();
        this.contextCoordinator = new ContextCoordinator();
        this.planning = new Planning();
        this.lifecycle = new RequestLifecycle();
    }
    /** Read-only access to this handler's request lifecycle (§12, owned per §10.3). */
    getLifecycle() {
        return this.lifecycle;
    }
    /**
     * Handles a raw UserRequest: validates it, analyzes it, and coordinates context.
     * Plan 5.03 §10.3: Request Intake and Lifecycle Coordination.
     */
    handleRequest(rawInput) {
        let validated;
        try {
            validated = validateUserRequest(rawInput);
        }
        catch (error) {
            throw new Error(`Request validation failed: ${error.message}`, { cause: error });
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
export const TERMINAL_STATES = new Set([
    'Completed',
    'Completed with Limitations',
    'Partially Completed',
    'Blocked',
    'Failed',
    'Cancelled',
]);
const always = () => true;
const approved = (ctx) => ctx.approvalState === 'approved';
const hasBlockers = (ctx) => (ctx.blockers?.length ?? 0) > 0;
const viaCOO = (ctx) => ctx.cooConfirmed === true;
const isAccept = (ctx) => ctx.resultRecommendation === 'accept';
const isRevision = (ctx) => ctx.resultRecommendation === 'revision-required';
const TRANSITIONS = {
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
    current;
    records = [];
    constructor(initial = 'Received') {
        this.current = initial;
    }
    get state() {
        return this.current;
    }
    get history() {
        return Object.freeze([...this.records]);
    }
    canTransition(to, ctx = {}) {
        if (TERMINAL_STATES.has(this.current))
            return false;
        const guard = TRANSITIONS[this.current]?.[to];
        return guard !== undefined && guard(ctx);
    }
    transition(to, ctx = {}) {
        if (!this.canTransition(to, ctx)) {
            throw new Error(`Illegal lifecycle transition: ${this.current} → ${to}. ` +
                'Permitted transitions are defined by Plan 5.03 §12 only.');
        }
        const from = this.current;
        this.current = to;
        this.records.push(Object.freeze({ from, to }));
        return this.current;
    }
}
//# sourceMappingURL=request-handler.js.map