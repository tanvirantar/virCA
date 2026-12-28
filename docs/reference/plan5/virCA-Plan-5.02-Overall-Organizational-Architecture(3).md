# 5.02 — Overall Organizational Architecture
## Reconciled Planning Draft

**Project:** virCA  
**Plan:** 5 — Overall Architecture Planning  
**Sub-Plan:** 5.02 — Overall Organizational Architecture  
**Document Status:** Reconciled Draft — pending user review and explicit approval  
**Scope:** Organizational structure, authority, delegation, reporting, coordination, governance, organizational growth, and mandatory organizational source-folder layout

---

## 1. Purpose

This document defines the complete organizational architecture of virCA. It establishes:

- The organizational hierarchy from the User to the terminal Worker.
- The authority, responsibility, and boundaries of every organizational level.
- The rules for downward task delegation and upward reporting.
- The responsibilities of the ten Departments.
- How the COO selects and coordinates Departments for a task.
- How Departments organize their internal Units, Teams, and Workers.
- How communication, decisions, conflicts, accountability, and organizational changes are handled.
- How the organizational model remains separate from the technical architecture.
- The mandatory source-folder structure that mirrors the hierarchy without forcing technical package boundaries.

This document is the reconciled planning draft for Plan 5.02. It preserves the existing organizational design and incorporates the later mandatory source-folder requirements. It becomes an approved baseline only after the user reviews and explicitly approves it. Later implementation work must translate these rules into suitable technical structures without changing the approved organizational authority model.

## 2. Core Organizational Design

virCA will use a hierarchical, responsibility-based organizational model.

The organization is designed to make complex work manageable by dividing responsibility into clear levels. Each level has a defined leader, authority boundary, communication path, and reporting responsibility.

The organization must follow these principles:

1. **Clear authority:** Every organizational entity has a defined leader and scope of authority.
2. **No skipped levels:** Delegation and reporting follow the immediate hierarchy.
3. **Single operational route:** CEO operational delegation passes through the COO.
4. **Department-level COO boundary:** The COO delegates only to Departments and receives reports only from Departments.
5. **Internal Department authority:** A Department Head manages the internal structure of that Department.
6. **Accountability:** Every task has an identifiable owner and reporting path.
7. **Task-based participation:** Only the Departments needed for a task are involved.
8. **Controlled coordination:** Cross-Department coordination is managed by the COO.
9. **Dynamic structure:** Units, Teams, and Workers can be added or adjusted when justified.
10. **No unnecessary complexity:** The organization must not create extra layers or entities without a clear operational need.
11. **Technical independence:** Organizational roles do not automatically become separate software packages, processes, or services.
12. **Extensibility:** The structure must allow future capabilities and organizational growth without redesigning the entire hierarchy.

The organization is a logical operating structure. It does not require every role or entity to run as a separate process, server, or independently deployed service.

## 3. Complete Organizational Hierarchy

The official virCA organizational hierarchy is:

**USER → CEO → COO → Department → DH → Unit → UL → Team → TL → Worker**

| Level | Organizational element | Meaning |
|---|---|---|
| 1 | USER | The person who gives virCA instructions and receives results |
| 2 | CEO | Chief Executive Officer; receives and owns the user's request |
| 3 | COO | Chief Operating Officer; coordinates and delegates work to Departments |
| 4 | Department | A major organizational responsibility area |
| 5 | DH | Department Head; leads one Department |
| 6 | Unit | An internal organizational division within a Department |
| 7 | UL | Unit Leader; leads one Unit |
| 8 | Team | An execution group within a Unit |
| 9 | TL | Team Leader; leads one Team |
| 10 | Worker | The terminal execution role that performs assigned work |

### 3.1 Entity and Leader Distinction

The organizational entity and the person/role leading it are distinct concepts:

- Department is the entity; DH is its head.
- Unit is the entity; UL is its head.
- Team is the entity; TL is its head.
- Worker is the terminal execution role.

A Department is not the same thing as its DH. A Unit is not the same thing as its UL. A Team is not the same thing as its TL.

### 3.2 Worker Terminology

Worker is the final execution role in the hierarchy. The architecture must not create a separate Agent role as a peer or alternative to Worker. The term Worker is used consistently for the terminal execution role.

## 4. Organizational Authority and Responsibility

### 4.1 USER

The User:

- Provides the task, goal, question, instruction, or request.
- Defines preferences, constraints, and approvals when needed.
- Receives the final response or deliverable from the CEO.
- May clarify, revise, pause, or cancel a request.

The User does not need to address Departments, DHs, Units, Teams, TLs, or Workers directly. The normal entry point for a request is the CEO.

### 4.2 CEO

The CEO is the primary organizational authority responsible for the User's request.

The CEO:

- Receives the User's request directly.
- Understands the user's intent and expected outcome.
- Clarifies ambiguity when clarification is genuinely necessary.
- Determines the overall objective, scope, and expected deliverables.
- Plans the work at the organizational level.
- Delegates operational work to the COO.
- Receives organizational-level reports from the COO.
- Reviews whether the result satisfies the User's request.
- Requests correction or additional work through the COO when needed.
- Delivers the final response to the User.

**CEO delegation boundary:** The CEO's operational delegation goes through the COO. The CEO does not bypass the COO to assign operational tasks directly to Departments or lower organizational levels.

### 4.3 COO

The COO is responsible for operational coordination across Departments.

The COO:

- Receives operational work from the CEO.
- Breaks the work into Department-level responsibilities.
- Selects the Departments required for the task.
- Assigns work to one or more Departments.
- Defines Department-level objectives, expected outputs, dependencies, and coordination requirements.
- Coordinates parallel work and inter-Department dependencies.
- Monitors Department-level progress.
- Receives reports from Departments.
- Resolves or escalates Department-level conflicts.
- Consolidates Department reports.
- Reports operational status and results to the CEO.

**Strict COO boundary:**

- The COO delegates only to the Department layer.
- The COO receives reports only from the Department layer.
- The COO must not directly assign work to a DH, Unit, UL, Team, TL, or Worker.
- The COO must not bypass a Department's DH to control that Department's internal execution.
- The COO coordinates between Departments at the Department level.

### 4.4 Department

A Department is a major organizational responsibility area.

A Department:

- Receives its assignment from the COO.
- Is led by one DH.
- Owns the Department-level result and its assigned responsibilities.
- Organizes its internal Units, Teams, and Workers.
- Plans and manages its internal execution.
- Coordinates its internal work through its own hierarchy.
- Reports its Department-level status and result to the COO.
- Coordinates cross-Department dependencies through the COO rather than issuing operational commands to another Department's internal members.

### 4.5 DH — Department Head

Each Department has one DH.

The DH:

- Leads the Department.
- Receives Department-level assignments through the Department.
- Interprets the assignment and creates an internal execution plan.
- Assigns work to the appropriate Units.
- Coordinates Unit Leaders.
- Monitors Department progress, quality, and resource use.
- Resolves internal Unit-level issues.
- Consolidates Unit reports into a Department report.
- Reports to the COO through the Department-level reporting channel.

The DH controls the Department's internal organization and execution, within the Department's assigned scope and the organization's governance rules.

### 4.6 Unit

A Unit is an internal organizational division within a Department.

A Unit:

- Operates under one Department.
- Is led by one UL.
- Owns a defined part of the Department's responsibilities.
- Receives assignments through its DH and Unit structure.
- Organizes and coordinates its Teams.
- Reports Unit-level progress and results upward through its UL.

A Department may contain multiple Units when its responsibilities or workload justify them.

### 4.7 UL — Unit Leader

Each Unit has one UL.

The UL:

- Leads the Unit.
- Receives assignments through the Unit's Department hierarchy.
- Divides Unit work among its Teams.
- Coordinates Team Leaders.
- Monitors Unit-level execution.
- Resolves internal Team-level issues.
- Consolidates Team reports.
- Reports to the DH through the Unit.

### 4.8 Team

A Team is an execution group within a Unit.

A Team:

- Operates under one Unit.
- Is led by one TL.
- Performs a defined set of execution responsibilities.
- May contain one or more Workers.
- Receives work through its TL.
- Reports its execution status through its TL.

A Unit may contain multiple Teams when workload or specialization requires them.

### 4.9 TL — Team Leader

Each Team has one TL.

The TL:

- Leads the Team.
- Receives work through the Team's Unit hierarchy.
- Breaks assigned work into Worker-level tasks.
- Assigns tasks to Workers.
- Coordinates Worker execution.
- Monitors progress and execution quality.
- Handles routine Team-level issues.
- Reviews Worker outputs.
- Consolidates Worker reports.
- Reports to the UL through the Team.

### 4.10 Worker

Worker is the terminal execution role.

A Worker:

- Receives an assigned task through its TL.
- Executes the task within its assigned scope.
- Uses authorized models, tools, and resources.
- Produces the requested output or execution result.
- Reports progress, blockers, failures, and completion to its TL.
- Does not independently change organizational ownership or bypass the hierarchy.
- Requests clarification or escalation through its TL when needed.

A Worker may perform reasoning, research, creation, analysis, tool use, coding, testing, or other execution activities according to its assigned responsibility and available capabilities.

## 5. Ten Department Organizational Structure

virCA has ten Departments. Each Department has a distinct primary responsibility. These responsibilities define organizational ownership; they do not prescribe a one-to-one software package structure.

### 5.1 Models Department

**Primary responsibility:** Model and AI-provider capability management.

The Models Department is responsible for:

- Model/provider discovery and supported-provider information.
- Provider and model capability assessment.
- Model selection support and model suitability evaluation.
- Model availability and capability information.
- Model configuration requirements and provider-specific behavior.
- Model performance and reliability observations.
- Model routing and model-combination requirements in coordination with relevant Departments.
- Future provider extensibility.

The Models Department does not own every integration with external services. External service integration belongs to the Integration Department; model/provider capability ownership belongs to Models.

### 5.2 Engineering Department

**Primary responsibility:** Engineering and technical construction.

The Engineering Department is responsible for:

- Software and application engineering.
- System and feature implementation.
- Technical problem solving.
- Architecture implementation work assigned to it.
- Engineering of complex digital products and platforms.
- Technical construction and engineering-related execution.
- Maintaining engineering quality within its assigned work.

Engineering may use capabilities from other Departments but does not take over their organizational ownership.

### 5.3 Research Department

**Primary responsibility:** Research, investigation, discovery, and evidence gathering.

The Research Department is responsible for:

- Technical and non-technical research.
- Scientific and academic investigation.
- Comparative research.
- Feasibility investigation.
- Source discovery and evidence collection.
- Investigation of unfamiliar subjects or problems.
- Research findings, analysis inputs, and evidence-based recommendations.

Research findings may support any other Department. Research does not automatically own the implementation of the solution it investigates.

### 5.4 Data Department

**Primary responsibility:** Data and knowledge handling.

The Data Department is responsible for:

- Data collection and organization.
- Data processing and transformation.
- Data storage requirements and data access patterns.
- Structured and unstructured information handling.
- Knowledge organization and retrieval.
- Data quality and consistency.
- Data lifecycle and retention requirements.
- Data-related analysis support.

Security and privacy rules remain applicable to all Data Department work. Security ownership is not transferred to Data.

### 5.5 Integration Department

**Primary responsibility:** Integration with external and internal systems, services, and tools.

The Integration Department is responsible for:

- External API and service integration.
- Provider and platform connectivity implementation.
- Tool and connector integration.
- Integration workflows and adapters.
- Compatibility between connected systems.
- Integration error handling and interface coordination.
- Integration maintenance and extensibility.

The Integration Department implements connectivity. It does not own the underlying model capability strategy, which belongs to Models.

### 5.6 Creative Department

**Primary responsibility:** Creative and digital-content production.

The Creative Department is responsible for:

- Graphic and visual content creation.
- UI/UX design production when assigned.
- Animation and motion-content production.
- Video and 3D creative production.
- Digital art and visual storytelling.
- Story, script, and other creative text production.
- Creative concepts and design exploration.
- Other supported creative-production tasks.

The Experience Department owns the overall user experience architecture and product interaction quality. Creative owns creative production tasks assigned to it. The two may collaborate without merging their responsibilities.

### 5.7 Quality Department

**Primary responsibility:** Quality assurance and independent verification.

The Quality Department is responsible for:

- Quality planning and quality criteria.
- Testing strategy input and verification work.
- Functional and non-functional quality checks.
- Reviewing deliverables against requirements.
- Finding defects, inconsistencies, and unmet requirements.
- Regression and integration quality checks.
- Verification evidence and quality reports.
- Confirming whether acceptance criteria have been met.

The Quality Department must report actual verification results honestly. It must not claim that an unexecuted test passed.

### 5.8 Security Department

**Primary responsibility:** Security, trust boundaries, and risk control.

The Security Department is responsible for:

- Security requirements and risk assessment.
- Permission and authorization principles.
- Protection of credentials and sensitive information.
- Security review of workflows and integrations.
- Threat and vulnerability analysis.
- Security controls and policy requirements.
- Security incident analysis and escalation.
- Security guidance for safe execution and system operation.

Security requirements apply across all Departments. A Department remains responsible for following security controls within its own work.

### 5.9 Infrastructure Department

**Primary responsibility:** Runtime, development infrastructure, build, packaging, and operational foundations.

The Infrastructure Department is responsible for:

- Runtime and environment foundations.
- Build and development infrastructure.
- Project-level tooling and infrastructure.
- Packaging and distribution foundations.
- Supported platform infrastructure.
- Operational resource foundations.
- Infrastructure reliability and maintainability.
- Infrastructure-level performance and compatibility work.

Infrastructure owns shared build and runtime foundations. This does not mean every technical module must be owned by Infrastructure.

### 5.10 Experience Department

**Primary responsibility:** User interaction and overall product experience.

The Experience Department is responsible for:

- User interaction architecture.
- CLI/TUI and future interface experience requirements.
- Interaction flows and usability.
- User-facing behavior and feedback.
- Accessibility and interaction consistency.
- User experience evaluation.
- Product interaction standards.
- Future interface expansion requirements.

Experience owns the overall interaction experience. It may collaborate with Creative for visual assets and with Engineering for implementation.

## 6. Delegation Architecture

Delegation follows the hierarchy without skipping levels.

### 6.1 Downward Delegation Flow

The official delegation path is:

**USER → CEO → COO → Department → DH → Unit → UL → Team → TL → Worker**

The path means:

1. The User submits a request to the CEO.
2. The CEO defines the expected outcome and delegates operational work to the COO.
3. The COO assigns Department-level responsibilities to the selected Departments.
4. Each Department's DH organizes the Department's internal work.
5. The DH assigns responsibilities to the appropriate Units.
6. Each UL organizes the Unit's work among its Teams.
7. Each TL assigns execution tasks to Workers.
8. Workers execute and report through their TL.

No level may be skipped in normal organizational delegation.

### 6.2 Delegation Requirements

Every delegation should identify, as applicable:

- Task objective.
- Expected output or result.
- Scope and boundaries.
- Priority and urgency.
- Dependencies.
- Relevant constraints.
- Required resources or capabilities.
- Completion conditions.
- Reporting expectations.
- Escalation conditions.

The level issuing a task must provide enough context for the receiving level to execute it responsibly.

### 6.3 CEO-to-COO Delegation

The CEO delegates the operational objective to the COO. The CEO may describe desired Department outcomes, dependencies, priorities, and constraints, but the COO remains responsible for assigning work to Departments.

### 6.4 COO-to-Department Delegation

The COO assigns work to Departments only. Department assignments must describe Department-level ownership and expected results. The COO must not convert this into direct instructions to internal Department members.

### 6.5 Department Internal Delegation

Within a Department, the DH controls the internal delegation path through Units, ULs, Teams, TLs, and Workers. Internal delegation must preserve the same no-skipping rule.

## 7. Reporting Architecture

Reporting follows the reverse hierarchy.

### 7.1 Upward Reporting Flow

The official reporting path is:

**Worker → TL → Team → UL → Unit → DH → Department → COO → CEO → USER**

### 7.2 Reporting Responsibilities

- Worker reports execution status and results to TL.
- TL consolidates Worker reports and reports Team status to UL.
- UL consolidates Team reports and reports Unit status to DH.
- DH consolidates Unit reports into the Department report.
- Department submits its Department-level report to COO.
- COO consolidates Department reports and reports operational status to CEO.
- CEO reviews the result and communicates the final response to User.

### 7.3 COO Reporting Boundary

The COO receives reports from Departments only. The COO must not create a parallel reporting channel that bypasses the Department or DH to obtain routine reports directly from Units, Teams, TLs, or Workers.

### 7.4 Report Content

Reports should include, where relevant:

- Assigned objective.
- Current status.
- Completed work.
- Remaining work.
- Result or output location/reference.
- Verification performed and evidence.
- Blockers and failures.
- Risks and unresolved issues.
- Dependencies.
- Resource or capability limitations.
- Next required action.
- Whether the assignment is complete.

Reports must distinguish completed work from planned, attempted, or unverified work.

## 8. Department Selection and Work Distribution

Not every task requires all ten Departments.

The COO selects Departments according to the task's actual requirements.

Selection must consider:

- The task objective and deliverables.
- Which Department owns the required responsibility.
- Required specialist capabilities.
- Dependencies between responsibilities.
- Security, quality, data, and infrastructure needs.
- Whether a responsibility can be handled within an existing Department.
- Whether parallel execution provides a real benefit.

### 8.1 Minimum Necessary Participation

Only the Departments needed for the task should be assigned. Unnecessary Department participation increases coordination overhead and must be avoided.

### 8.2 Primary Ownership

Each Department assignment must have clear ownership. When several Departments contribute, the COO must distinguish the primary owner of each deliverable from supporting contributors.

### 8.3 Cross-Cutting Responsibilities

Some responsibilities, such as security, quality, data handling, and research, may be relevant to work performed by several Departments. This does not mean every task must always activate every relevant Department as a separate workstream. The COO determines the appropriate participation based on risk, complexity, and required independence.

## 9. Multi-Department Coordination

A task may require multiple Departments to work together.

The COO is responsible for Department-level coordination.

The COO must:

- Identify the Departments involved.
- Define each Department's ownership.
- Identify dependencies and handoff points.
- Determine which work can run in parallel.
- Establish sequencing where one Department depends on another.
- Coordinate shared constraints and resources.
- Resolve Department-level conflicts.
- Consolidate Department reports for the CEO.

### 9.1 Parallel Execution

Parallel execution is permitted when:

- Workstreams are sufficiently independent.
- Ownership is clear.
- Dependencies are known.
- Shared resources are coordinated.
- Results can be combined and reviewed.

Parallel work must not create conflicting ownership or duplicate work without justification.

### 9.2 Department-to-Department Boundary

Departments may exchange information and coordinate through the authorized organizational process, but one Department must not directly operationally command another Department's DH, Unit, UL, Team, TL, or Worker.

When a change in another Department's work is required, the issue is routed through the COO so the COO can coordinate at Department level.

### 9.3 Handoffs

A handoff must provide the receiving Department with the required output, relevant context, known limitations, dependencies, and completion status. A handoff is not complete merely because a message was sent; the receiving responsibility must be clear.

## 10. Department Internal Organization

Every Department is led by one DH.

A Department may contain one or more Units. Each Unit is led by one UL. A Unit may contain one or more Teams. Each Team is led by one TL. A Team may contain one or more Workers.

The standard internal structure is:

**Department → DH → Unit → UL → Team → TL → Worker**

### 10.1 Variable Structure

Departments do not need identical internal structures. The number and specialization of Units, Teams, and Workers depend on:

- The Department's responsibilities.
- Workload and task volume.
- Required specialization.
- Execution complexity.
- Coordination cost.
- Available capabilities and resources.

### 10.2 Avoiding Empty Layers

An organizational layer should exist only when it provides a real management, coordination, or accountability function. Do not create unnecessary Units or Teams merely to make every Department look structurally identical.

### 10.3 Internal Ownership

The DH is accountable for the Department's internal structure. The UL is accountable for the Unit's structure and work. The TL is accountable for the Team's work and Worker coordination.

## 11. Dynamic Organization Management

The organizational structure must be extensible.

It must be possible to:

- Add a Unit to a Department.
- Add a Team to a Unit.
- Add or reassign Workers.
- Adjust internal specialization.
- Change internal capacity according to workload.
- Retire or merge unnecessary internal entities through an authorized change process.

Structural changes must preserve the official hierarchy and reporting paths.

### 11.1 Creating a New Department

A new Department must not be created merely because a new task or tool appears.

Before proposing a new Department, determine whether:

1. The responsibility already belongs to an existing Department.
2. An existing Unit can own the responsibility.
3. A new Unit within an existing Department is sufficient.
4. The responsibility is distinct, long-term, and important enough to justify Department-level ownership.

A new Department should be proposed only when it has a clearly distinct, sustained responsibility that cannot be appropriately owned by an existing Department.

### 11.2 Structural Change Control

Organizational changes must document:

- The reason for the change.
- The responsibility affected.
- The current and proposed ownership.
- The impact on delegation and reporting.
- Dependencies and migration requirements.
- The authority approving the change.

No structural change may silently bypass or weaken the hierarchy.

## 12. Organizational Scaling and Capacity Management

The organization must scale according to actual work demand and available resources.

Capacity decisions should consider:

- Number and complexity of active tasks.
- Required specialist skills.
- Model and tool availability.
- Execution time and resource limits.
- Coordination overhead.
- Quality and verification needs.
- Risk and security requirements.

Scaling may involve adding Workers, Teams, or Units before considering a new Department.

The organization must not assume that adding more Workers always improves performance. Excessive parallelism can increase coordination costs, resource consumption, duplicate work, and integration risk.

Capacity allocation and prioritization are coordinated through the hierarchy. The COO coordinates Department-level capacity and dependencies; each DH manages the internal capacity of its Department.

## 13. Organizational Communication Architecture

Organizational communication must respect authority and reporting boundaries.

### 13.1 Communication Rules

1. Each role communicates through its immediate organizational level for task delegation and formal reporting.
2. Workers report to TL, not directly to UL, DH, COO, CEO, or User.
3. TL reports to UL.
4. UL reports to DH.
5. DH reports at Department level to COO.
6. Departments report to COO.
7. COO reports to CEO.
8. CEO communicates the final result to User.
9. CEO operational delegation passes through COO.
10. COO operational delegation and reporting remain at Department level.

### 13.2 Information Sharing

Information may be shared where necessary for collaboration, context, or technical execution. Information sharing does not grant authority to assign work or change another level's ownership.

### 13.3 Communication Records

Important assignments, decisions, handoffs, progress reports, escalations, and completion reports should be traceable. The implementation must provide suitable records without requiring every informal internal interaction to become a heavyweight process.

## 14. Decision-Making Architecture

Decision authority follows organizational responsibility.

- **User:** Defines the requested outcome and provides user-level approvals or constraints.
- **CEO:** Owns interpretation of the request, overall objectives, organizational direction for the task, and final acceptance before responding to the User.
- **COO:** Decides Department selection, Department-level task distribution, coordination, sequencing, and operational conflict resolution within the CEO's direction.
- **Department:** Owns its assigned Department-level execution result.
- **DH:** Makes internal Department planning and Unit allocation decisions.
- **UL:** Makes internal Unit planning and Team allocation decisions.
- **TL:** Makes Team execution and Worker assignment decisions.
- **Worker:** Makes bounded execution decisions necessary to complete its assigned task, within its permissions and constraints.

A lower level may recommend a change or escalate a concern, but it must not silently take over a decision reserved for a higher level.

Decisions that affect another Department's ownership or priorities must be coordinated through the COO. Decisions that materially change the User's requested outcome or require User approval must be returned through the CEO.

## 15. Conflict and Escalation Management

Conflicts should be resolved at the lowest appropriate level without bypassing the hierarchy.

### 15.1 Internal Conflicts

- Worker-level issue: Worker raises it to TL.
- Team-level issue: TL handles it or escalates to UL.
- Unit-level issue: UL handles it or escalates to DH.
- Department-level issue: DH handles it within the Department or reports it to COO.
- Cross-Department conflict: COO coordinates resolution between the involved Departments.
- Organizational direction or User-intent conflict: COO escalates to CEO.
- User-level ambiguity or approval requirement: CEO returns to User for clarification or approval.

### 15.2 Escalation Triggers

Escalation is required when:

- The task exceeds the current level's authority.
- A dependency cannot be resolved internally.
- Two responsibilities conflict.
- A required resource or capability is unavailable.
- A deadline or completion condition is at risk.
- A security, privacy, safety, or integrity concern appears.
- The requested action exceeds assigned permissions.
- The expected result cannot be achieved as specified.

### 15.3 No Silent Override

No role may silently override another level's legitimate authority. Urgent situations may require pausing affected work and escalating promptly, but urgency does not create permission to bypass the hierarchy.

## 16. Organizational Governance

Organizational governance defines how the structure is controlled and kept consistent.

Governance must ensure:

- The official hierarchy remains consistent.
- Every organizational entity has a clear owner or leader.
- Department boundaries remain distinct.
- Delegation and reporting rules are enforced.
- Structural changes are documented.
- Cross-Department work has clear ownership.
- Decisions and escalations are traceable.
- Accountability is preserved.
- Unnecessary organizational complexity is avoided.

The organization must be user-driven. It must not independently start unrelated projects or create new work without a User request. Work required to complete an active User request may be planned and coordinated within the approved scope.

## 17. Organizational Identity and Registry Requirements

The implementation will need a way to identify organizational entities and their relationships.

The organizational registry or equivalent representation must be able to describe:

- Organizational entity identity.
- Entity type and hierarchy level.
- Parent entity.
- Assigned leader.
- Department ownership.
- Internal membership or child entities.
- Responsibility and scope.
- Current lifecycle status.
- Relevant authority and reporting relationships.

The registry must distinguish entities from their leaders. For example, a Department record and its DH role/assignment must not be treated as the same concept.

The registry must represent the official hierarchy and must not permit an invalid parent-child relationship that skips a level.

Exact data schemas, identifiers, API shapes, and communication contracts are deferred to the relevant later planning stages. This document defines the organizational information that those designs must support; it does not prescribe their final technical schema.

## 18. Organizational Status and Lifecycle

Organizational entities and role assignments need lifecycle states suitable for management.

At minimum, the design must be able to distinguish:

- **Planned:** Defined but not yet active.
- **Active:** Currently authorized and available for assigned work.
- **Paused:** Temporarily not accepting new work.
- **Retiring:** Being phased out through a controlled process.
- **Archived:** Retained for historical traceability but not active.

The exact status names and transition rules may be refined during detailed system planning, but lifecycle management must preserve task history, ownership traceability, and reporting integrity.

A paused, retiring, or archived entity must not silently receive new assignments as though it were active.

## 19. Organizational Safety and Accountability

Every level is responsible for operating within its authority and assigned scope.

The organization must enforce these principles:

1. No role may claim authority it does not have.
2. No level may bypass its immediate hierarchy for normal delegation or reporting.
3. No Worker may exceed its assigned permissions.
4. Risky or permission-sensitive work must follow the applicable approval and security rules.
5. Security concerns must be escalated through the hierarchy and handled under Security Department requirements.
6. Quality claims must be supported by actual verification evidence.
7. Reports must distinguish facts, assumptions, attempted actions, and verified results.
8. Failed or incomplete work must be reported honestly.
9. Task ownership must remain identifiable throughout execution.
10. Organizational records must support accountability and review.

Organizational authority does not automatically grant technical permission. A role may be responsible for a task while still being restricted from performing a particular operation without the required technical authorization or approval.

## 20. Organizational Architecture and Technical Architecture Separation

Organizational architecture and technical architecture are related but separate design dimensions.

### 20.1 Organizational Architecture Defines

- Who is responsible.
- Who leads each organizational entity.
- Who may delegate work.
- Who receives reports.
- How Departments coordinate.
- Where authority begins and ends.
- How accountability is maintained.

### 20.2 Technical Architecture Defines

- Software modules and packages.
- Runtime components.
- Internal interfaces.
- Data structures and schemas.
- APIs and communication contracts.
- Execution mechanisms.
- Storage and persistence.
- Tool and model adapters.
- Deployment and distribution.

### 20.3 Separation Rules

- Ten Departments do not require ten npm packages.
- A technical package may support several Departments.
- A Department may use several technical packages.
- Organizational roles do not automatically require separate processes or servers.
- CEO, COO, Departments, and Workers may initially be logical systems within one runtime.
- Shared Core is a technical foundation, not an additional Department.
- Core does not replace the COO or become an alternative organizational authority.
- Technical communication must enforce, not bypass, organizational delegation and reporting rules.
- User Input is an external entry interface, not a Department, organizational role, or mandatory package.

### 20.4 Mandatory Organizational Source-Folder Architecture

The source-code folder layout must visibly follow the organizational hierarchy. This is a source-organization requirement; it does not mean that every role or folder must become a separate npm package, process, service, or deployable module. Technical package and module boundaries remain a separate architecture decision, to be finalized in Sub-Plan 5.16.

The required organizational folder structure is:

```text
virCA/
└── CEO/
    ├── [CEO's own files]
    └── COO/
        ├── [COO's own files]
        └── Department/
            ├── [Department-level files]
            ├── Models/
            │   ├── [Models Department's own files]
            │   └── DH/
            │       ├── [DH's own files]
            │       └── Units/
            │           └── Unit-01/
            │               ├── [Unit's own files]
            │               └── UL/
            │                   ├── [UL's own files]
            │                   └── Team/
            │                       └── Team-01/
            │                           ├── [Team's own files]
            │                           └── TL/
            │                               ├── [TL's own files]
            │                               └── Worker/
            │                                   ├── worker-01.ts
            │                                   ├── worker-02.ts
            │                                   └── worker-03.ts
            ├── Engineering/
            ├── Research/
            ├── Data/
            ├── Integration/
            ├── Creative/
            ├── Quality/
            ├── Security/
            ├── Infrastructure/
            └── Experience/
```

The Models branch illustrates the required internal pattern. The same pattern applies to each of the ten Department folders. Actual Unit, Team, and Worker counts and names must be derived from approved responsibilities; this diagram does not prescribe arbitrary counts.

**Mandatory placement rules:**

1. `CEO/` contains the CEO's own files and the `COO/` folder.
2. `COO/` contains the COO's own files and the `Department/` folder.
3. `Department/` contains its own Department-level files and exactly ten Department folders: `Models/`, `Engineering/`, `Research/`, `Data/`, `Integration/`, `Creative/`, `Quality/`, `Security/`, `Infrastructure/`, and `Experience/`.
4. Each Department folder contains that Department's own files and a `DH/` folder.
5. Each `DH/` folder contains the DH's own files and a `Units/` folder.
6. Each Unit folder contains the Unit's own files and a `UL/` folder.
7. Each `UL/` folder contains the UL's own files and a `Team/` folder.
8. Each Team folder contains the Team's own files and a `TL/` folder.
9. Each `TL/` folder contains the TL's own files and a `Worker/` folder.
10. Each `Worker/` folder contains all individual Worker files directly. No additional folder is permitted inside `Worker/`.
11. Workers remain directly under the TL in the organizational hierarchy. `Worker/` is their file-storage location; it is not an additional organizational layer.
12. DH, UL, and TL do not receive any additional role folder beyond the explicitly named `DH/`, `UL/`, and `TL/` folders. Their own files stay inside those folders.
13. Each level's own files stay at that level, alongside its specified subordinate folder. Do not place a higher or lower level's files in the wrong folder.
14. The folder tree must not be interpreted as a one-folder/one-package rule. Package/module ownership is determined independently in 5.16.
15. Do not create empty folders, speculative files, or arbitrary organizational entities solely to make the tree look populated. Create them when the relevant responsibility and implementation stage justify them.

The `Department/` directory is the container for the ten Departments and may also contain files owned by the Department layer itself. The ten Department directories are its direct children.

## 21. Organizational Growth and Future Expansion

The organizational model must support future growth in capabilities, workloads, interfaces, and operating environments.

Future expansion may include:

- More specialized Units and Teams.
- Additional Workers with different capabilities.
- New model and provider capabilities.
- New research, engineering, creative, and data workflows.
- Additional external integrations.
- More advanced quality and security responsibilities.
- New user interfaces beyond the initial CLI/TUI.
- Future integration of virCA as a component of a larger Personal AI Assistant.

Future growth must preserve the core hierarchy and authority boundaries unless an explicitly approved architecture revision changes them.

The future Personal AI Assistant is not part of the current virCA implementation scope. The current organizational model should remain compatible with future integration without building that larger Assistant now.

## 22. Organizational Architecture Acceptance Criteria

The Overall Organizational Architecture is acceptable only when all of the following conditions are satisfied:

### 22.1 Hierarchy

- The official hierarchy is exactly `USER → CEO → COO → Department → DH → Unit → UL → Team → TL → Worker`.
- Department, Unit, and Team are distinguished from their respective leaders.
- Worker is the terminal execution role.
- No separate Agent role is introduced as a peer to Worker.

### 22.2 Authority

- User requests enter through CEO.
- CEO operational delegation passes through COO.
- COO delegates only to Departments.
- COO receives reports only from Departments.
- DH controls its Department's internal execution.
- UL controls its Unit's internal execution.
- TL controls its Team's Worker-level execution.
- No normal delegation or reporting path skips an organizational level.

### 22.3 Department Structure

- All ten Departments are defined.
- Each Department has a distinct primary responsibility.
- Department boundaries and collaboration rules are clear.
- A task uses only the Departments it needs.
- Cross-Department coordination is handled by COO.

### 22.4 Reporting and Coordination

- Downward delegation and upward reporting paths are explicitly defined.
- Department reports are consolidated by COO for CEO.
- Parallel execution is supported with clear ownership and dependencies.
- Departments cannot directly operationally command another Department's internal members.
- Escalation paths are defined.

### 22.5 Extensibility and Maintainability

- Units, Teams, and Workers can be added when justified.
- New Departments require a distinct, sustained responsibility.
- Unnecessary organizational layers are prohibited.
- Structural changes preserve hierarchy and traceability.
- Organizational entities are not forced into one-to-one technical package mappings.

### 22.6 Technical Separation and Governance

- Organizational and technical architectures are clearly separated.
- Shared Core is not an 11th Department.
- User Input is an entry interface only.
- Technical communication cannot bypass organizational authority.
- Safety, accountability, lifecycle, and governance requirements are defined.

If any criterion is not met, the organizational architecture must be corrected before it is treated as implementation-ready.

## 23. Final Deliverables

Plan 5.02 must provide the following organizational design outputs:

1. Official virCA organizational hierarchy.
2. Authority and responsibility definitions for every hierarchy level.
3. CEO authority and delegation boundary.
4. COO Department-only delegation and reporting boundary.
5. Ten Department responsibility definitions.
6. Department internal hierarchy and leadership model.
7. Downward delegation architecture.
8. Upward reporting architecture.
9. Department selection and work distribution rules.
10. Multi-Department coordination model.
11. Organizational communication rules.
12. Decision-making authority model.
13. Conflict resolution and escalation model.
14. Dynamic organization and structural change rules.
15. Organizational scaling and capacity principles.
16. Organizational identity and registry requirements.
17. Organizational lifecycle requirements.
18. Safety, governance, and accountability rules.
19. Organizational/technical architecture separation rules.
20. Organizational acceptance criteria.

These deliverables define the organizational architecture. Detailed implementation order, per-system implementation plans, package design, exact schemas, APIs, permission mechanisms, and test suites belong to their respective later plans.

## 24. Final Organizational Architecture Statement

virCA shall use a hierarchical, responsibility-based organizational architecture:

**USER → CEO → COO → Department → DH → Unit → UL → Team → TL → Worker**

The User communicates directly with the CEO. The CEO owns the User's request and delegates operational work through the COO. The COO coordinates work exclusively at the Department level: it assigns work only to Departments and receives reports only from Departments. Each Department is led by one DH, who manages the Department's internal Units. Each Unit is led by one UL, who manages its Teams. Each Team is led by one TL, who coordinates its Workers. Workers are the terminal execution roles.

The ten Departments—Models, Engineering, Research, Data, Integration, Creative, Quality, Security, Infrastructure, and Experience—have distinct primary responsibilities. The COO selects only the Departments required for each task and coordinates dependencies, parallel execution, and cross-Department conflicts. Reports flow upward through the same hierarchy in reverse.

The organization must remain dynamic and extensible while avoiding unnecessary layers. Organizational entities and authority must remain separate from technical packages, modules, and runtime processes. The technical architecture must support the organizational model without bypassing its authority and reporting rules.

This document establishes the complete organizational planning baseline for **Plan 5.02 — Overall Organizational Architecture**. Later plans may specify implementation details, schemas, interfaces, permissions, and tests, but must preserve the organizational decisions and boundaries defined here unless an explicit architecture revision is approved.
