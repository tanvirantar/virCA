import {
  UserRequest,
  CEORequestDirective,
  validateCEODirective,
  type RequestId,
} from '@virca/contracts';
import { RequestHandler } from './request-handler.js';
import { ApprovalCoordinator } from './approval-coordinator.js';
import { DirectiveBuilder, type CEODirective } from './directive-builder.js';
import { COOChannel, type COOEndpoint, type COOResponse } from './coo-channel.js';
import { ProgressReviewer, type COOProgressReport } from './progress-reviewer.js';
import { ResultReviewer, type COOFinalReport } from './result-reviewer.js';
import { DecisionManager } from './decision-manager.js';
import { ResponseCoordinator, type UserResponse } from './response-coordinator.js';
import { type StrategicPlan } from './planning.js';

/**
 * createCEORequestDirective — Plan 5.03 Section 10.2 Main CEO Controller.
 *
 * Builds the CEORequestDirective from the UserRequest exactly as specified in
 * Plan 5.03 Section 10.2: requestId from request.id, the fixed objective string,
 * three fixed constraints, three fixed acceptance criteria, and priority 1,
 * then validates it fail-closed via validateCEODirective.
 */
export function createCEORequestDirective(request: UserRequest): CEORequestDirective {
  const directive: CEORequestDirective = {
    requestId: request.id,
    objective:
      'Complete the assigned strategic task using approved organizational hierarchy and all required evidence for verification.',
    constraints: [
      'Maintain strict compliance with Plan 5.03 delegation rules and no bypass of COO or lower layers.',
      'Preserve all user-provided scope, priority, and success criteria exactly as stated.',
      'Ensure every delegated action includes verifiable evidence and limitation disclosure.',
    ],
    acceptanceCriteria: [
      'Objective fully achieved with documented evidence.',
      'All constraints honored without exception.',
      'Success criteria verified and accepted by CEO.',
    ],
    priority: 1,
  };
  return validateCEODirective(directive);
}

/**
 * CEO Orchestrator
 * Plan 5.03 §10.2
 * Responsibility: Top-level coordination of the CEO-layer workflow.
 */
export class CEO {
  private requestHandler: RequestHandler;
  private approvalCoordinator: ApprovalCoordinator;
  private directiveBuilder: DirectiveBuilder;
  private cooChannel: COOChannel;
  private progressReviewer: ProgressReviewer;
  private resultReviewer: ResultReviewer;
  private decisionManager: DecisionManager;
  private responseCoordinator: ResponseCoordinator;

  // Active request state (Plan 5.03 §10.2 orchestrator context)
  private activePlan?: StrategicPlan | undefined;
  private activeDirective?: CEODirective | undefined;

  constructor() {
    this.requestHandler = new RequestHandler();
    this.approvalCoordinator = new ApprovalCoordinator();
    this.directiveBuilder = new DirectiveBuilder();
    this.cooChannel = new COOChannel();
    this.progressReviewer = new ProgressReviewer();
    this.resultReviewer = new ResultReviewer();
    this.decisionManager = new DecisionManager();
    this.responseCoordinator = new ResponseCoordinator();
  }

  /**
   * Orchestrates the primary request-to-delegation flow.
   * strictly follows CEO → COO hierarchy.
   */
  public processRequest(
    rawInput: unknown,
    cooEndpoint: COOEndpoint,
  ): {
    outcome: 'clarification' | 'delegated' | 'awaiting-approval' | 'error';
    response?: COOResponse | undefined;
    clarification?: string | undefined;
  } {
    // Each request gets its own lifecycle and active state (§12): never reuse stale state.
    this.requestHandler = new RequestHandler();
    this.activePlan = undefined;
    this.activeDirective = undefined;
    const handled = this.requestHandler.handleRequest(rawInput);
    const plan = handled.plan;
    const analysis = handled.analysis;
    const context = handled.context;
    const lifecycle = this.requestHandler.getLifecycle();

    this.activePlan = plan;

    if (lifecycle.state === 'Clarification Required') {
      const clarification =
        analysis?.clarificationRecommendation ||
        context?.clarificationRecommendation ||
        'Could you please clarify your request?';
      return { outcome: 'clarification', clarification };
    }

    if (lifecycle.state === 'Planned' && plan) {
      // 1. Build initial directive for assessment
      const assessmentDirective = this.directiveBuilder.buildDirective({
        plan,
        expectedOutcome: plan.objective,
        approvalState: 'pending',
      });

      this.activeDirective = assessmentDirective;

      // 2. Assess if User approval is required
      const approvalRequired = this.approvalCoordinator.assessApprovalRequired(
        assessmentDirective,
        analysis.riskLevel,
      );

      if (approvalRequired) {
        lifecycle.transition('Awaiting Approval', { approvalRequired: true });
        return { outcome: 'awaiting-approval' };
      }

      // 3. Approval not required: Proceed to delegation
      lifecycle.transition('Delegated to COO', { approvalRequired: false });

      const finalDirective = this.directiveBuilder.buildDirective({
        plan,
        expectedOutcome: plan.objective,
        approvalState: 'not-required',
      });

      this.activeDirective = finalDirective;

      // 4. Delegate to COO (Strict Hierarchy)
      const response = this.cooChannel.sendDirective(finalDirective, cooEndpoint);

      if (response.status === 'delivered') {
        lifecycle.transition('In Progress');
      }

      return { outcome: 'delegated', response };
    }

    return { outcome: 'error' };
  }

  /**
   * handleCOOUpdate — Workflow Operationalization Step 3.
   * Processes a progress report from the COO boundary.
   */
  public handleCOOUpdate(report: COOProgressReport): UserResponse {
    if (!this.activePlan) {
      throw new Error('No active request to update.');
    }
    // Traceability: report must match the active request.
    if (report.requestId !== this.activePlan.requestId) {
      throw new Error(
        `Report request mismatch. Expected: ${this.activePlan.requestId}, Received: ${report.requestId}`,
      );
    }

    // 1. Verify via ProgressReviewer (COO boundary enforced there)
    const progress = this.progressReviewer.review(report);
    const lifecycle = this.requestHandler.getLifecycle();

    // 2. Strategic Decision
    const decision = this.decisionManager.decide({
      plan: this.activePlan,
      progress,
    });

    // 3. Lifecycle Transition if Blocked
    if (progress.status === 'Blocked') {
      if (lifecycle.state === 'In Progress') {
        lifecycle.transition('Under Review');
      }
      if (lifecycle.canTransition('Blocked', { blockers: progress.blockers })) {
        lifecycle.transition('Blocked', { blockers: progress.blockers });
      }
    }

    // 4. Prepare User-facing update (Tier 1 -> 0)
    return this.responseCoordinator.prepareProgressUpdate({
      requestId: this.activePlan.requestId as RequestId,
      kind: 'progress-update',
      progress,
      decision,
    });
  }

  /**
   * handleCOOResult — Workflow Operationalization Step 3.
   * Processes a final report from the COO boundary.
   */
  public handleCOOResult(report: COOFinalReport, cooEndpoint?: COOEndpoint): UserResponse {
    if (!this.activePlan || !this.activeDirective) {
      throw new Error('No active request to complete.');
    }
    // Traceability: report must match the active request.
    if (report.requestId !== this.activePlan.requestId) {
      throw new Error(
        `Report request mismatch. Expected: ${this.activePlan.requestId}, Received: ${report.requestId}`,
      );
    }

    const lifecycle = this.requestHandler.getLifecycle();

    // §12: In Progress -> Under Review
    if (lifecycle.state === 'In Progress') {
      lifecycle.transition('Under Review');
    }

    // 1. Verify via ResultReviewer (COO boundary enforced there)
    const resultReview = this.resultReviewer.review(report, this.activeDirective, this.activePlan);

    // 2. Lifecycle Transition based on recommendation
    switch (resultReview.recommendation) {
      case 'accept':
        lifecycle.transition('Completed', { resultRecommendation: 'accept' });
        break;
      case 'accept-with-limitations':
        lifecycle.transition('Completed with Limitations');
        break;
      case 'reject':
        lifecycle.transition('Failed');
        break;
      case 'revision-required':
        lifecycle.transition('Revision Required', { resultRecommendation: 'revision-required' });
        // Rule 9: Revision Required -> Delegated to COO
        if (cooEndpoint) {
          lifecycle.transition('Delegated to COO');
          this.cooChannel.sendDirective(this.activeDirective, cooEndpoint);
          lifecycle.transition('In Progress');
        }
        break;
    }

    // 3. Prepare Final Response (Tier 1 -> 0)
    return this.responseCoordinator.prepareFinalResponse({
      requestId: this.activePlan.requestId as RequestId,
      kind: 'final-response',
      result: resultReview,
    });
  }
}
