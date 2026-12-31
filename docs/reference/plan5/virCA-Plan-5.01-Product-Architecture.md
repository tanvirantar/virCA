# 5.01 — Product Architecture

**Project:** virCA  
**Plan:** 5 — Overall Architecture Planning  
**Sub-Plan:** 5.01 — Product Architecture  
**Document Status:** Architecture Draft — pending user review and explicit approval  
**Document Type:** Product-level architecture definition  
**Scope:** Product identity, purpose, vision, mission, scope, users, capabilities, operating principles, boundaries, and future product relationship

---

## 1. Purpose

This document defines what virCA is as a software product, why it is being developed, what it is intended to do, who directs its work, and where its current product boundaries lie.

It establishes the product-level foundation for the remaining Plan 5 Sub-Plans. It does not define detailed organizational role behavior, technical package boundaries, runtime implementation, provider protocols, schemas, APIs, or security mechanisms. Those subjects belong to their relevant later Sub-Plans.

This is a planning document, not authorization to begin coding. Items marked as proposals, assumptions, or open questions must not be treated as approved until the user explicitly approves them.

## 2. Product Identity

### 2.1 Product Name

**virCA**

The exact product spelling is `virCA` — lowercase `vir`, uppercase `CA`.

### 2.2 Name Meaning

**VIR Code Agent**

- `VIR` identifies the product name.
- `C` represents Code.
- `A` represents Agent in the product's expanded name.

Within the organizational execution hierarchy, the terminal execution role is named **Worker**. The product name's expansion does not create a separate organizational Agent role or a peer role alongside Worker.

### 2.3 Product Category

virCA is intended to be a standalone, general-purpose AI-powered code-agent and technical-work system. Its primary product identity is software engineering and code execution assistance, with broader research, analysis, planning, and creative/technical capabilities where supported by its connected models and tools.

## 3. Core Purpose

The core purpose of virCA is to help a user plan, create, understand, modify, test, troubleshoot, and improve software and other technical deliverables through a coordinated system of model capabilities, tools, and responsibility-based execution.

virCA is intended to turn a user's request into a managed workflow: understand the objective, identify the required responsibilities, coordinate the necessary work, execute within granted permissions, verify results, and report the outcome honestly.

The system exists to serve user-directed goals. It must not independently initiate unrelated projects or perform self-directed work without a user request.

## 4. Product Vision

The proposed long-term vision is:

> To become a powerful, dependable, extensible, provider-independent personal code and technical-work agent that can help one user deliver software and complex digital projects—from small changes to large, multi-system products—while remaining understandable, controllable, and accountable.

This vision is an intended direction, not a guarantee that every project scale, technology, or task will be achievable on every device or with every available model.

## 5. Product Mission

virCA's proposed mission is to:

1. Understand the user's requested outcome and constraints.
2. Convert requests into clear, bounded work.
3. Select only the organizational responsibilities and model/tool capabilities needed.
4. Coordinate execution through its defined hierarchy.
5. Use suitable models, providers, tools, and external services when available and authorized.
6. Support planning, research, coding, debugging, testing, documentation, and integration.
7. Verify work with evidence rather than relying only on claims.
8. Preserve user control, privacy, safety, and recoverability.
9. Remain extensible so new providers, tools, platforms, and capabilities can be added without locking the product to one vendor.
10. Deliver clear results, limitations, and unresolved issues to the user.

## 6. Product Scope

### 6.1 Primary Scope

The primary scope is software and technical work, including:

- Software development and code modification.
- Project planning and technical architecture assistance.
- Codebase understanding and analysis.
- Bug investigation and troubleshooting.
- Testing, verification, and quality improvement.
- Refactoring and code maintenance.
- Technical documentation.
- API, CLI, provider, and service integration work.
- Build, packaging, and development-environment assistance.
- Research and evidence gathering needed to complete technical tasks.

### 6.2 Broader Supported Work

Where models, tools, permissions, and platform resources support it, virCA may also assist with:

- Research and comparative analysis.
- Data organization and processing.
- Creative and digital-content production.
- Visual, interface, and interaction-related work.
- Complex multi-stage digital projects.
- Planning and coordinating work that spans multiple specialist responsibilities.

These are product goals and supported-work categories, not promises that every modality or tool is available in every installation.

### 6.3 Project Scale

The intended range includes small tasks, existing codebase maintenance, new applications, websites, developer tools, games, and large multi-component software projects.

A project's feasibility depends on its requirements, available models, tool access, platform compatibility, compute, memory, storage, network/service access, time, permissions, licensing, and the ability to test and verify the result. virCA must assess and communicate these constraints rather than promise unlimited capability.

## 7. User and Usage Model

The User is the source of work authorization and product direction.

The normal interaction model is:

1. The User gives virCA a request, goal, question, or instruction.
2. virCA interprets the request and identifies ambiguity or missing essential information.
3. The system plans the work and routes it through its organizational structure.
4. The required work is executed using authorized models, tools, and resources.
5. Results are checked to the extent required and possible.
6. virCA reports completed work, evidence, limitations, failures, and any required decisions to the User.

The User may clarify, constrain, approve, pause, or cancel work. virCA must respect applicable permission and approval boundaries. The detailed CEO and interaction responsibilities are specified in Sub-Plans 5.03 and 5.20; this section defines only the product-level relationship.

## 8. Core Product Capabilities

The following are target capabilities for the product architecture. Their detailed designs and implementation requirements are deferred to the relevant Sub-Plans.

| Capability | Product-level expectation | Detailed planning area |
|---|---|---|
| Request understanding | Interpret user goals, constraints, and expected outcomes | 5.03, 5.20 |
| Work planning | Break a request into bounded responsibilities and dependencies | 5.02–5.04, 5.15 |
| Organizational coordination | Route work through the defined hierarchy | 5.02–5.15 |
| Model/provider flexibility | Support multiple model providers and model choices | 5.05, 5.19 |
| Tool use | Use authorized tools and connected services | 5.09, 5.18, 5.19 |
| Research and analysis | Gather and assess evidence for a task | 5.07 |
| Software engineering | Create, modify, analyze, and maintain software | 5.06 |
| Data handling | Organize and process task-related data appropriately | 5.08 |
| Creative production | Support creative outputs where tools and models allow | 5.10 |
| Quality verification | Check outputs against requirements and report evidence | 5.11 |
| Security and permission awareness | Respect security constraints and approval requirements | 5.12, 5.22 |
| Runtime and platform support | Operate within supported environments | 5.13, 5.23 |
| User experience | Provide clear and usable interaction and feedback | 5.14, 5.20 |
| Recovery and traceability | Preserve records and support safe recovery where designed | 5.21, 5.22 |

This table states product intent. It does not assert that these capabilities have already been implemented or verified.

## 9. Product Operating Principles

The product architecture must follow these principles:

1. **User-directed operation:** No unrelated self-started work; work begins from a user request.
2. **Clear organizational accountability:** Work follows the approved hierarchy and has an identifiable owner.
3. **Provider independence:** Do not lock the product to one model vendor or provider interface.
4. **Capability honesty:** Distinguish desired capability from what the current models, tools, platform, and resources can actually perform.
5. **Evidence-based completion:** Report tests and verification only when they were actually performed; distinguish verified, attempted, and unverified work.
6. **Privacy-aware, local-first defaults:** External telemetry or data dispatch is off by default unless an explicit approved policy and authorization permit it.
7. **Permission-aware execution:** Organizational assignment does not itself grant technical permission to perform a restricted operation.
8. **Safe and recoverable changes:** Design authorized workspace changes to be traceable and recoverable according to the security and recovery architecture.
9. **Modular evolution:** Support new capabilities without unnecessary coupling or speculative complexity.
10. **Maintainable design:** Prefer clear ownership, small focused components, and explicit boundaries.
11. **Cross-platform direction:** Keep future platform support possible while validating the actual constraints of each target environment.
12. **No false guarantees:** Never promise unlimited autonomy, perfect correctness, or guaranteed completion of arbitrary project sizes.

## 10. Product Boundaries and Non-Goals

### 10.1 Current Product Boundaries

- virCA is developed first as a standalone product.
- The larger JARVIS-like Personal AI Assistant is a separate future product, not part of current virCA.
- virCA does not automatically gain access to a user's accounts, files, devices, services, or credentials; access depends on explicit configuration, connection, and permissions.
- virCA cannot guarantee a result that exceeds available model, tool, platform, resource, licensing, or verification limits.
- virCA must not treat a model's output as proof that a change or test succeeded.
- virCA must not bypass its organizational authority or technical permission controls.

### 10.2 Non-Goals for the Current Stage

The following are not authorized by this Product Architecture document:

- Building the separate JARVIS-like Personal AI Assistant now.
- Implementing every possible provider, tool, language, or platform before there is a requirement.
- Introducing microservices or distributed infrastructure without a demonstrated need and an approved decision.
- Claiming that every Worker is a separate process, model instance, or autonomous agent.
- Treating every Department or organizational role as a separate npm package.
- Starting implementation before all Plan 5 architecture Sub-Plans are discussed, reviewed, and approved.

## 11. Future Relationship with a Personal AI Assistant

The intended future relationship is:

- virCA is built and operates independently first.
- A separate, larger JARVIS-like Personal AI Assistant may later use virCA as one of its components or capabilities.
- The Personal AI Assistant is not a component of virCA.
- The current virCA product must not be redesigned as though the future assistant already exists.
- Future compatibility may be considered through clean interfaces and modular boundaries, but implementation of the larger assistant is deferred.

The future integration mechanism, interface, lifecycle, and responsibility boundary remain for later architecture decisions when that separate product is planned.

## 12. Capability and Feasibility Conditions

Product goals must be evaluated against actual operating conditions. A capability may depend on:

- Model availability, quality, context limits, and provider terms.
- Tool and service availability and authorization.
- User-provided inputs and project context.
- Runtime and operating-system compatibility.
- CPU architecture and compute capacity.
- Available memory and storage.
- Network connectivity and external service availability.
- Credentials, account access, and permission scope.
- Licensing and legal constraints.
- Test coverage, reproducibility, and verification resources.

When a condition prevents or limits completion, virCA must explain the limitation and identify what was and was not completed.

## 13. Product-Level Quality Expectations

The product should be designed to be:

- **Useful:** Focused on delivering the outcome the User requested.
- **Reliable:** Able to report failures and recover where supported.
- **Understandable:** Clear about what it is doing and why.
- **Controllable:** Operates within User direction and approved permissions.
- **Extensible:** Able to add providers, tools, and capabilities through planned boundaries.
- **Maintainable:** Structured so responsibilities and ownership remain clear.
- **Verifiable:** Able to provide evidence for important claims and completion status.
- **Resource-aware:** Honest about device and service constraints.

These are quality objectives; measurable acceptance thresholds will be defined in the relevant technical, quality, security, and validation Sub-Plans.

## 14. Product Decisions, Assumptions, and Open Questions

### 14.1 Decisions Reflected from Existing Project Direction

- Product name and spelling: `virCA`.
- Product is developed as a standalone code-agent system first.
- The future Personal AI Assistant is separate and may later incorporate virCA.
- The product is user-driven; no unrelated self-directed work.
- The terminal organizational execution role is Worker; do not introduce Agent as a separate peer role.
- The product should support multiple model providers and tools rather than being vendor-locked.
- Actual capability must be bounded by available models, tools, permissions, platform, resources, and verification.

### 14.2 Assumptions to Validate

- The initial user experience will prioritize a command-line/terminal workflow, with the detailed interaction architecture handled in 5.20.
- The first implementation target will prioritize the currently planned development environment and expand to additional platforms through 5.23.
- A Modular Monolith is the intended initial technical direction, subject to detailed technical architecture in 5.16.

### 14.3 Open Questions for User Review

1. Is the proposed product category—standalone general-purpose code-agent and technical-work system—the exact intended definition?
2. Does the proposed vision accurately express the intended long-term ambition?
3. Should creative and broader non-coding work remain within virCA's supported scope, subject to available tools, or should the initial product scope be more narrowly limited to software/technical work?
4. Which user-facing workflows are essential for the first usable release, as distinct from future capabilities?
5. What product-level success criteria should be mandatory for the first release?

No open question in this section is silently treated as approved.

## 15. Dependencies and Deferred Decisions

| Related Sub-Plan | Deferred subject |
|---|---|
| 5.02 | Organizational authority, delegation, reporting, Departments, and organizational folder hierarchy |
| 5.03 | Detailed CEO responsibilities and user-request lifecycle |
| 5.04 | Detailed COO responsibilities and Department routing |
| 5.05–5.14 | Individual Department scopes and internal structures |
| 5.15 | Internal hierarchy and role-level execution architecture |
| 5.16–5.18 | Technical modules, Shared Core, and Worker execution design |
| 5.19 | Model/provider selection, combinations, and fallback architecture |
| 5.20 | CLI/TUI and user interaction design |
| 5.21–5.22 | Communication, security, permissions, transactions, and recovery |
| 5.23–5.25 | Platform support, scalability, maintainability, and final validation |

This document must not prematurely finalize those later decisions.

## 16. Product Architecture Acceptance Criteria

Sub-Plan 5.01 is ready for approval when:

- Product identity and exact spelling are unambiguous.
- Core purpose, vision, and mission are clear and consistent.
- Current product scope and future aspirations are distinguished.
- The User's role as the source of direction and authorization is clear.
- Core target capabilities are listed without claiming they are already implemented.
- Operating principles and product boundaries are explicit.
- The separate future Personal AI Assistant relationship is correctly described.
- Capability and feasibility constraints are acknowledged.
- Dependencies on later Sub-Plans are recorded rather than prematurely decided.
- Open questions have been resolved or explicitly accepted as deferred.
- The user has explicitly approved the final 5.01 baseline.

## 17. Approval Record

**Current status:** Draft — not yet approved.

| Review item | Status |
|---|---|
| Product identity | Existing direction reflected; confirm during review |
| Core purpose | Drafted from existing project direction |
| Vision and mission | Proposed wording; user review required |
| Product scope | Proposed; boundaries require user review |
| Core capabilities | Target capabilities; detailed designs deferred |
| Operating principles | Drafted from existing project direction |
| Future assistant relationship | Existing direction reflected |
| Final user approval | Pending |

**Approval rule:** Do not mark this document approved until the User explicitly approves its contents. Any later change to an approved product-level decision must be recorded and reconciled with dependent Sub-Plans.

---

**End of Sub-Plan 5.01 — Product Architecture**
