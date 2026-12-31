# 5.03 — CEO Architecture

**Project:** virCA  
**Plan:** Plan 5 — Overall Architecture Planning  
**Part:** A — Foundation & Organization  
**Sub-Plan:** 5.03  
**Document Status:** Revised Detailed Planning Draft — pending User review and explicit approval
**Revision:** 5.03-R1 — reference reconciliation only; no other Sub-Plan modified  
**Depends On:** Plan 4 — Technology & Development Environment Setup; 5.01 — Product Architecture; 5.02 — Overall Organizational Architecture  
**Related Sub-Plans:** 5.04 — COO Architecture; 5.15 — Internal Hierarchy Architecture; 5.16 — Technical Architecture; 5.17 — Shared Core; 5.19 — Model & Provider; 5.20 — User Interaction; 5.21 — Data Flow & Communication; 5.22 — Security & Recoverability; 5.23 — Platform & Extensibility; 5.24 — Scalability & Maintainability; 5.25 — Overall Architecture Validation.
**Development-sequence dependencies:** Step 9 — Data Schema/API/Communication Contracts; Step 10 — Security/Permission/Recovery Planning; Step 11 — Testing & Acceptance Planning (as defined by `vir primary.md`; these are sequence steps, not Plan 5 Sub-Plan numbers).

---

## 1. Purpose

এই Sub-Plan virCA-এর CEO System-এর সম্পূর্ণ Organizational, Logical, Functional, Internal Component, Source File এবং Test Architecture নির্ধারণ করে।

CEO হলো User-এর সরাসরি যোগাযোগের কেন্দ্র এবং virCA-এর সর্বোচ্চ অভ্যন্তরীণ Organizational Leadership ও Strategic Decision-Making System। CEO User-এর Request বোঝে, প্রয়োজনীয় Context বিবেচনা করে, কাজের উদ্দেশ্য ও প্রত্যাশিত ফল নির্ধারণ করে, Strategic Plan তৈরি করে, COO-কে Operational Direction দেয়, COO-এর Department-level Report পর্যবেক্ষণ করে এবং Final Result যাচাই করে User-কে উত্তর দেয়।

CEO নিজে সব কাজ সম্পাদন করবে না। Operational Execution সম্পূর্ণভাবে নির্ধারিত Organizational Hierarchy অনুসরণ করবে।

এই ডকুমেন্ট Logical ও Responsibility Architecture নির্ধারণ করে। চূড়ান্ত TypeScript API, function signature, schema, package placement, runtime wiring এবং test framework সংশ্লিষ্ট পরবর্তী Technical Planning-এ নির্ধারিত হবে।

## 1.1 Reference Reconciliation Baseline

এই revision-এ 5.03-কে নিম্নলিখিত বিদ্যমান reference-এর সঙ্গে মিলিয়ে দেখা হয়েছে; কোনো reference document এই update-এ পরিবর্তন করা হয়নি:

- `vir primary.md`: Planning/Preparation Steps 1–11 সম্পন্ন ও অনুমোদিত না হলে Coding নয়; Step 9–11 হলো Contract, Security/Recovery এবং Testing/Acceptance planning।
- `plan 4.md`: TypeScript, Node.js, npm, ESM/NodeNext, npm Workspaces; Minimum Node.js 22.x, Development Node.js 26.12.1; Android/Termux এবং ARM64/ARMv7 বর্তমান পরিবেশ-লক্ষ্য।
- `virCA-technology-foundation-plan-updated.md`: standalone Code Agent; প্রথম User Interface অগ্রাধিকার CLI; Modular Monolith; Contract-based communication; Shared Core; provider independence; বাস্তব capability ও evidence-ভিত্তিক status।
- `virCA-Plan-5.01-Product-Architecture.md`: User-directed work, clear boundary, privacy/local-first ও permission-aware execution; future Personal AI Assistant আলাদা product।
- `virCA-Plan-5.02-Overall-Organizational-Architecture(3).md`: strict hierarchy, CEO→COO-only operational delegation, COO Department-only delegation/reporting, ten Departments এবং canonical nested organizational source-folder layout।
- `Plan 5 - Overall Architecture Planning - Updated.md`: 25 Sub-Plan sequence, no premature decisions, explicit approval and cross-document reconciliation.

**Reference priority:** product/authority decisions follow 5.01 and 5.02; development sequence follows `vir primary.md`; technology baseline follows Plan 4 and the Technology Foundation document; detailed technical contracts remain deferred to their assigned planning steps/Sub-Plans. Any unresolved conflict must be recorded and raised for User decision—not silently inferred.

## 2. Governing Development Order

`vir primary.md` অনুযায়ী Development Sequence:

1. Project Folder তৈরি
2. Git Repository ও Version Control Setup
3. Project Documentation তৈরি
4. Technology ও Development Environment Setup
5. Overall Architecture Planning
6. Implementation Roadmap তৈরি
7. প্রতিটি System-এর Detailed Planning
8. Technical Architecture ও Package Planning
9. Data Schema, API ও Communication Contract Design
10. Security, Permission ও Recovery Planning
11. Testing ও Acceptance Planning
12. Actual Coding শুরু
13. System-by-System Implementation ও Testing
14. System Integration
15. End-to-End Testing ও Bug Fixing
16. Release, Installation ও Final Documentation

**বাধ্যতামূলক নিয়ম:** ১–১১ হলো Preparation & Planning। ১২ নম্বর ধাপের আগে Actual Coding শুরু করা যাবে না। এই CEO Architecture হলো Detailed System Planning-এর অংশ; এটি একা Coding শুরু করার অনুমতি নয়।

## 3. Organizational Position

virCA-এর অনুমোদিত Hierarchy:

`USER → CEO → COO → Department → DH → Unit → UL → Team → TL → Worker`

CEO-এর অবস্থান:

- CEO সরাসরি User-এর অধীন।
- COO হলো CEO-এর একমাত্র সরাসরি Operational Organizational Subordinate।
- CEO Department-এর সরাসরি Operational Manager নয়।
- CEO সরাসরি DH, Unit, UL, Team, TL বা Worker-কে Operational Task দিতে পারবে না।
- CEO-এর সব Operational Delegation COO-এর মাধ্যমে হবে।
- CEO Operational Report কেবল COO-এর কাছ থেকে পাবে; COO Department-level Reports consolidate করে CEO-কে দেবে।
- CEO User-কে Progress ও Final Response দেবে।

Department, Unit ও Team হলো Organizational Entity। DH, UL ও TL হলো যথাক্রমে তাদের নেতৃত্বের দায়িত্বে থাকা Role। Worker হলো Terminal Execution Role। Worker-এর পাশাপাশি আলাদা Agent Role তৈরি করা হবে না।

## 4. Hierarchy, Delegation and Reporting Rules

### 4.1 Downward Delegation

`USER → CEO → COO → Department → DH → Unit → UL → Team → TL → Worker`

- User কাজ বা নির্দেশ CEO-কে দেয়।
- CEO উদ্দেশ্য, Scope, Expected Outcome, Constraint ও Strategic Priority নির্ধারণ করে COO-কে Directive দেয়।
- COO প্রয়োজনীয় Department নির্বাচন করে কেবল Department-কে Department-level Assignment দেয়।
- Department তার Assignment-এর অভ্যন্তরীণ দায়িত্ব DH-এর মাধ্যমে পরিচালনা করে; DH কেবল তার Department-এর Unit-কে কাজ অর্পণ করে।
- Unit তার UL-এর মাধ্যমে Team-কে কাজ দেয়; UL Team-level work distribution পরিচালনা করে।
- Team তার TL-এর মাধ্যমে Execution Task পায়; TL Team-এর Worker-দের কাজ ভাগ করে দেয়।
- Worker নির্ধারিত Scope ও Permission-এর মধ্যে Execution করে এবং TL-কে রিপোর্ট করে।
- প্রতিটি স্তর কেবল immediate subordinate-এ কাজ অর্পণ করবে: COO→Department; Department-এর অভ্যন্তরে DH→Unit; Unit-এর অভ্যন্তরে UL→Team; Team-এর অভ্যন্তরে TL→Worker। Department/Unit/Team তাদের সংশ্লিষ্ট Leader-এর মাধ্যমে পরিচালিত Entity; Entity ও Leader-কে এক Role হিসেবে গুলিয়ে ফেলা যাবে না। কোনো স্তর hierarchy skip করবে না।

### 4.2 Upward Reporting

`Worker → TL → Team → UL → Unit → DH → Department → COO → CEO → USER`

- CEO Worker, TL, UL, Unit বা DH-এর কাছ থেকে সরাসরি Formal Operational Report চাইবে/নেবে না।
- Formal Report reverse chain-এ যাবে: Worker → TL → Team → UL → Unit → DH → Department → COO → CEO → USER। Entity-level report সংশ্লিষ্ট Leader (TL/UL/DH)-এর মাধ্যমে তৈরি/সংকলিত হবে; Leader তার Entity-র report immediate parent-এ দেবে। Department-level consolidated report COO-তে যাবে, COO CEO-কে জানাবে, CEO User-কে উত্তর দেবে। এই notation Entity ও Leader-কে আলাদা করে; authority bypass অনুমোদন করে না।
- DH Unit Reports Department স্তরে consolidate করবে; Department COO-কে Department-level Report দেবে। COO Department-level Reports consolidate করে CEO-কে দেবে।
- CEO সামগ্রিক অগ্রগতি, Blocker, Risk, Milestone, Expected-versus-Actual Result ও Final Outcome পর্যালোচনা করবে।

### 4.3 No Bypass

কাজ দ্রুত করার অজুহাতেও কোনো Hierarchy Layer বাদ দেওয়া যাবে না। জরুরি সমস্যা হলে সংশ্লিষ্ট কাজ Pause করে যথাযথ Reporting Path দিয়ে Escalate করতে হবে। জরুরি অবস্থা নিজে থেকে অতিরিক্ত Authority সৃষ্টি করে না।

## 5. CEO Mission and Expected Outcomes

CEO-এর Mission হলো User-এর নির্দেশকে সুস্পষ্ট, যাচাইযোগ্য এবং অনুমোদিত Strategic Direction-এ রূপান্তর করা; তারপর COO-এর মাধ্যমে তা বাস্তবায়ন করানো এবং প্রমাণসহ ফলাফল User-এর কাছে উপস্থাপন করা।

CEO-এর Expected Outcomes:

1. User Request সঠিকভাবে গ্রহণ ও বোঝা।
2. Explicit Instruction, Constraint এবং Context অক্ষুণ্ণ রাখা।
3. প্রয়োজনীয় Clarification চাওয়া, অপ্রয়োজনীয় প্রশ্ন এড়িয়ে চলা।
4. Objective, Scope, Priority ও Success Criteria নির্ধারণ।
5. COO-এর জন্য পরিষ্কার Operational Directive তৈরি।
6. COO-এর Department-level Progress Report পর্যবেক্ষণ।
7. Approval প্রয়োজন হলে User-এর সিদ্ধান্ত নেওয়া।
8. Result ও Evidence যাচাই করা।
9. Incomplete, Blocked, Failed এবং Verified ফলাফল আলাদা করে দেখানো।
10. User-কে সৎ, সংক্ষিপ্ত এবং প্রয়োজনমতো বিস্তারিত উত্তর দেওয়া।

## 6. CEO Core Responsibilities

| # | Responsibility | CEO-এর কাজ |
|---|---|---|
| 1 | Request Management | User Request গ্রহণ, পরিচয় ও Lifecycle Coordination |
| 2 | Context Management | প্রাসঙ্গিক Conversation, Project ও Decision Context চিহ্নিত করা |
| 3 | Request Analysis | Intent, Type, Complexity, Requirement ও Risk বিশ্লেষণ |
| 4 | Clarification Management | প্রয়োজনীয় অনুপস্থিত তথ্য User-এর কাছে চাওয়া |
| 5 | Strategic Planning | Objective, Scope, Priority, Constraint ও Success Criteria নির্ধারণ |
| 6 | Directive Management | COO-এর জন্য Operational Direction তৈরি |
| 7 | COO Communication | অনুমোদিত Channel দিয়ে COO-এর সঙ্গে যোগাযোগ |
| 8 | Progress Management | Department-level Report ও Milestone পর্যবেক্ষণ |
| 9 | Decision Management | Strategic Decision, Escalation ও Replanning |
| 10 | Approval Management | User Approval প্রয়োজন কি না নির্ধারণ ও সিদ্ধান্ত সমন্বয় |
| 11 | Result Management | Final Deliverable, Evidence, Limitation ও Acceptance যাচাই |
| 12 | User Response Management | Progress Update ও Final Response প্রস্তুত |

এই ১২টি দায়িত্বের বাইরে নতুন দায়িত্ব যোগ করার আগে যাচাই করতে হবে সেটি বিদ্যমান দায়িত্বের অন্তর্ভুক্ত কি না অথবা Shared Core, COO, Department বা অন্য কোনো System-এর দায়িত্ব কি না।

## 7. CEO Authority Architecture

### 7.1 CEO-এর অনুমোদিত Authority

CEO পারবে:

- User Request ব্যাখ্যা করতে এবং User-এর উদ্দেশ্য নির্ধারণ করতে।
- Request-এর Objective, Scope, Requirement, Constraint ও Expected Outcome নির্ধারণ করতে।
- Strategic Priority এবং Success Criteria নির্ধারণ করতে।
- COO-কে Operational Directive দিতে।
- COO-এর কাছ থেকে Department-level Progress, Risk, Blocker ও Final Report চাইতে।
- User-এর নতুন নির্দেশ অনুযায়ী Strategic Plan সংশোধন করতে।
- প্রয়োজনীয় Clarification ও Approval User-এর কাছে চাইতে।
- COO-এর Report ও Evidence পর্যালোচনা করতে।
- Result গ্রহণ, সীমাবদ্ধতাসহ গ্রহণ, Revision-এর জন্য ফেরত পাঠানো, Partially Completed বা Rejected হিসেবে চিহ্নিত করতে।
- User-কে Final Response দিতে।

### 7.2 CEO-এর নিষিদ্ধ Authority

CEO পারবে না:

- COO-কে পাশ কাটিয়ে Department-এ Operational Task পাঠাতে।
- DH, Unit, UL, Team, TL বা Worker-কে সরাসরি Execution Instruction দিতে।
- Department-এর Internal Unit/Team/Worker Allocation পরিচালনা করতে।
- COO-এর Department Selection বা Department-level Coordination নিজে দখল করতে।
- Worker-এর ব্যক্তিগত Execution পদ্ধতি নিয়ন্ত্রণ করতে।
- User Approval ছাড়া অনুমোদন-প্রয়োজনীয় Restricted বা Irreversible Action অনুমোদিত ধরে নিতে।
- অসম্পূর্ণ বা Unverified কাজকে Completed/Verified ঘোষণা করতে।
- User-এর Explicit Constraint নিজে থেকে পরিবর্তন করতে।
- নিজের সিদ্ধান্তে Security Policy, Permission Policy বা Recovery Control অতিক্রম করতে।

### 7.3 Authority Does Not Equal Technical Permission

Organizational Authority কোনো Technical Permission নয়। CEO কোনো কাজের Strategic Direction দিতে পারলেও বাস্তব Action-এর Permission Security/Permission System এবং প্রযোজ্য Approval Rule দ্বারা নিয়ন্ত্রিত হবে।

## 8. CEO Internal Component Architecture

CEO-এর ১২টি Core Responsibility নিচের ১৩টি Source File-এর মাধ্যমে সংগঠিত হবে। File সংখ্যা পূরণের জন্য নতুন File তৈরি করা যাবে না।

| Component Area | Primary Owner |
|---|---|
| Public Entry | `index.ts` |
| Main Orchestration | `ceo.ts` |
| Request Intake and Lifecycle | `request-handler.ts` |
| Context Selection and Coordination | `context-coordinator.ts` |
| Intent and Requirement Analysis | `request-analyzer.ts` |
| Strategic Plan | `planning.ts` |
| COO Directive Construction | `directive-builder.ts` |
| CEO–COO Communication | `coo-channel.ts` |
| Department-level Progress Review | `progress-reviewer.ts` |
| Strategic Decision and Escalation | `decision-manager.ts` |
| User Approval Coordination | `approval-coordinator.ts` |
| Deliverable and Evidence Review | `result-reviewer.ts` |
| User-facing Response Preparation | `response-coordinator.ts` |

এগুলো CEO-এর Logical Components; এগুলো আলাদা Organizational Role, Department, Process, Server বা npm Package নয়।

## 9. CEO Source Folder Architecture

### 9.1 Mandatory Organizational Folder Placement

Plan 5.02-এর mandatory tree অনুসরণ করতে হবে। CEO-এর ১৩টি নিজস্ব file `CEO/`-এর root-এ থাকবে; `COO/` এবং Department organization সেই root-এর নিচে থাকবে।

```text
virCA/
└── CEO/
    ├── [CEO's 13 owned source files]
    └── COO/
        ├── [COO-owned files]
        └── Department/
            ├── [Department-layer owned files]
            ├── Models/
            │   ├── [Models Department files]
            │   └── DH/
            │       ├── [DH-owned files]
            │       └── Units/
            │           └── Unit-01/
            │               ├── [Unit-owned files]
            │               └── UL/
            │                   ├── [UL-owned files]
            │                   └── Team/
            │                       └── Team-01/
            │                           ├── [Team-owned files]
            │                           └── TL/
            │                               ├── [TL-owned files]
            │                               └── Worker/
            │                                   ├── worker-01.ts
            │                                   └── worker-02.ts
            ├── Engineering/ [same approved internal pattern]
            ├── Research/ [same approved internal pattern]
            ├── Data/ [same approved internal pattern]
            ├── Integration/ [same approved internal pattern]
            ├── Creative/ [same approved internal pattern]
            ├── Quality/ [same approved internal pattern]
            ├── Security/ [same approved internal pattern]
            ├── Infrastructure/ [same approved internal pattern]
            └── Experience/ [same approved internal pattern]
```

Models is an illustrative complete branch; its structure applies equivalently to each of the other nine Departments. Actual Unit, Team and Worker counts/names must be justified by approved responsibilities, not invented to populate folders.

### 9.2 Folder Rules

1. CEO's 13 owned source files are directly inside `CEO/`.
2. `COO/` is a child of `CEO/`; COO-owned files stay within that level.
3. `Department/` is a child of `COO/` and contains Department-layer files plus exactly these ten direct Department folders: `Models/`, `Engineering/`, `Research/`, `Data/`, `Integration/`, `Creative/`, `Quality/`, `Security/`, `Infrastructure/`, and `Experience/`.
4. Each Department folder contains its own files and `DH/`; `DH/` contains DH-owned files and `Units/`.
5. Each Unit folder contains Unit-owned files and `UL/`; `UL/` contains UL-owned files and `Team/`.
6. Each Team folder contains Team-owned files and `TL/`; `TL/` contains TL-owned files and `Worker/`.
7. All individual Worker files are directly inside `Worker/`; no nested folder is allowed inside `Worker/`.
8. `Worker/` is a file-storage folder, not an additional organizational hierarchy level. DH, UL and TL do not receive extra role folders beyond the specified `DH/`, `UL/`, and `TL/`.
9. Files must remain at their owning level. Do not place higher- or lower-level files in the wrong directory.
10. This organizational folder tree is not a one-folder/one-npm-package rule. Package/workspace boundaries are determined separately in Sub-Plan 5.16.
11. Do not create empty or speculative folders/files merely to make the tree appear complete.

This Sub-Plan does not redefine COO or Department file breakdown; those belong to 5.04 and the relevant Department Sub-Plans.

## 10. CEO-এর ১৩টি Source File — Detailed Responsibility

এই Section প্রতিটি File-এর Primary Responsibility, Input, Output, Collaboration এবং নিষিদ্ধ কাজ নির্ধারণ করে। এখানে নির্দিষ্ট Class Name, Function Signature বা Schema বাধ্যতামূলক করা হচ্ছে না; সেগুলো Development Sequence Step 8–9 এবং Sub-Plan 5.16-এর technical planning-এ নির্ধারিত হবে।

### 10.1 `index.ts` — Public Entry and Export

**মূল কাজ**
- CEO Module-এর অনুমোদিত Public Entry/Interface প্রকাশ।
- বাইরের System-এর জন্য কোন CEO Capability ব্যবহারযোগ্য তা সীমাবদ্ধভাবে প্রকাশ।
- Internal Implementation Details অপ্রয়োজনীয়ভাবে বাইরে প্রকাশ না করা।

**Input**
- Module-এর Internal Component/Type/Contract।

**Output**
- অনুমোদিত Public Export।

**সহযোগিতা**
- `ceo.ts`-এর Public Controller/Interface প্রকাশ করতে পারে।
- Technical Module Boundary Plan 5.16-এর সঙ্গে সামঞ্জস্য রাখবে।

**যা করবে না**
- Request Analysis করবে না।
- Business Logic চালাবে না।
- COO-কে Directive পাঠাবে না।
- Storage, Provider বা Permission Engine বাস্তবায়ন করবে না।

### 10.2 `ceo.ts` — Main CEO Controller

**মূল কাজ**
- CEO-এর কেন্দ্রীয় Orchestrator হিসেবে কাজ করা।
- নির্ধারিত Workflow অনুযায়ী CEO-এর অন্য Component-গুলো সমন্বয় করা।
- কোন পর্যায়ে কোন Component কাজ করবে তা পরিচালনা করা।
- Clarification, Approval, Delegation, Progress Review এবং Final Review-এর মধ্যে সঠিক Flow বজায় রাখা।
- প্রতিটি Request-এর Scope, Authority এবং Lifecycle Rules অক্ষুণ্ণ রাখা।

**Input**
- Interface/Shared Core থেকে আসা User Request বা Request Reference।
- `request-handler.ts` থেকে Request State/Update।
- `context-coordinator.ts` থেকে প্রয়োজনীয় Context।
- `request-analyzer.ts` থেকে Analysis।
- `planning.ts` থেকে Strategic Plan।
- `coo-channel.ts` দিয়ে আসা COO Communication/Report।
- `approval-coordinator.ts` থেকে Approval State।
- `result-reviewer.ts` থেকে Review Outcome।

**Output**
- সংশ্লিষ্ট CEO Component-এ Workflow Dispatch।
- প্রয়োজন হলে User Clarification/Approval-এর জন্য Response Coordination।
- অনুমোদিত Directive পাঠানোর Workflow।
- Progress/Decision Review Workflow।
- Final Result গ্রহণ বা Revision-এর সিদ্ধান্ত এবং User Response Workflow।

**সহযোগিতা**
- ১৩টি CEO File-এর Orchestration Point।
- COO-এর সঙ্গে সরাসরি যোগাযোগের একমাত্র CEO Component হবে না; Communication `coo-channel.ts`-এর মাধ্যমে হবে।

**যা করবে না**
- নিজে সব Analysis, Planning বা Review Logic লিখবে না।
- Department বা নিম্নস্তরে Direct Task পাঠাবে না।
- Worker Execute করবে না।
- Model/Provider Runtime পরিচালনা করবে না।
- Database/Storage নিজে পরিচালনা করবে না।
- Permission Engine বা UI Rendering তৈরি করবে না।
- এক বিশাল All-in-One File হয়ে উঠবে না।

### 10.3 `request-handler.ts` — Request Intake and Lifecycle Coordination

**মূল কাজ**
- CEO-তে পৌঁছানো User Request গ্রহণের Workflow পরিচালনা।
- Request-এর Identity/Reference ও Lifecycle Coordination।
- নতুন Request, User Update, Priority Change এবং Cancellation-এর প্রক্রিয়া সমন্বয়।
- Request-এর বর্তমান অবস্থা CEO Workflow-তে সঠিকভাবে উপস্থাপন।

**Input**
- User Request/Request Reference।
- User-এর Follow-up Instruction।
- Cancellation বা Priority Change Instruction।
- Shared Core থেকে পাওয়া Lifecycle/Identity Information।

**Output**
- CEO Workflow-এর জন্য Normalized Request Reference/Information।
- Lifecycle Update-এর অনুরোধ বা ফলাফল।
- Cancellation/Update Coordination Result।

**সহযোগিতা**
- `ceo.ts`, `context-coordinator.ts`, `request-analyzer.ts`, `decision-manager.ts`।
- Request Persistence ও Lifecycle Contract Shared Core এবং Development Sequence Step 9-এর contract planning-এর দায়িত্বে থাকবে।

**যা করবে না**
- নিজে Strategic Plan তৈরি করবে না।
- Department নির্বাচন বা Work Distribution করবে না।
- Persistence Engine পুনরায় তৈরি করবে না।
- COO-কে সরাসরি যোগাযোগ করবে না; Directive/Communication নির্ধারিত Component দিয়ে হবে।

### 10.4 `context-coordinator.ts` — Context Selection and Coordination

**মূল কাজ**
- বর্তমান Request বোঝার জন্য কোন Context প্রয়োজন তা নির্ধারণ ও সংগ্রহের অনুরোধ সমন্বয়।
- বর্তমান Conversation, Project Context, Approved Architecture, User Constraint, পূর্বের Decision ও Task Status-এর প্রাসঙ্গিকতা বিবেচনা।
- পুরোনো ও নতুন নির্দেশের সংঘর্ষ শনাক্ত করার জন্য প্রয়োজনীয় Context Analysis-এ সহায়তা।

**Input**
- Request Reference।
- Context Requirement।
- Project/Conversation/Decision Reference।
- Shared Core/Data-এর অনুমোদিত Context Retrieval Result।

**Output**
- Source/Reference-সহ প্রাসঙ্গিক Context Bundle।
- Missing Context বা Conflict Indicator।
- Context-এর Reliability/Uncertainty সম্পর্কিত তথ্য, যদি পাওয়া যায়।

**সহযোগিতা**
- `request-handler.ts`, `request-analyzer.ts`, `planning.ts`।
- Data-এর Storage/Query Service এবং Shared Core-এর Context Access।
- Security-এর Data Access Policy।

**যা করবে না**
- নিজে Database বা Memory Storage পরিচালনা করবে না।
- অনুমতি ছাড়া Sensitive Data সংগ্রহ বা প্রকাশ করবে না।
- পুরোনো Context-কে নতুন Explicit User Instruction-এর ওপর বসাবে না।
- Context না পেলে তথ্য বানিয়ে দেবে না।

### 10.5 `request-analyzer.ts` — Intent and Requirement Analysis

**মূল কাজ**
- User-এর Intent ও Expected Outcome বিশ্লেষণ।
- Request Type, Complexity, Requirement, Dependency, Capability Need ও সম্ভাব্য Risk শনাক্ত।
- Clarification প্রয়োজন কি না নির্ধারণে Recommendation দেওয়া।
- Analysis এবং Strategic Plan-কে আলাদা রাখা।

**Request Classification**
- Information
- Research
- Creation
- Engineering
- Project
- Maintenance
- Mixed

এই Classification Planning-এর জন্য; এটি Department বা Organizational Role নয়।

**Input**
- User Request।
- `context-coordinator.ts`-এর Context Bundle।
- User-এর Explicit Constraint ও Requirement।

**Output**
- Intent/Request Type।
- Requirement ও Scope Candidate।
- Complexity/Dependency/Capability Assessment।
- Risk/Uncertainty Indicator।
- Clarification Recommendation।

**সহযোগিতা**
- `planning.ts`, `approval-coordinator.ts`, `decision-manager.ts`।

**যা করবে না**
- Final Strategic Plan তৈরি করবে না।
- বাস্তব Department নির্বাচন করবে না; সেটি COO-এর দায়িত্ব।
- Model/Provider নিজে নির্বাচন বা চালাবে না।
- User-এর অনুপস্থিত Requirement নিজের ইচ্ছায় স্থির ধরে নেবে না।

### 10.6 `planning.ts` — Strategic Planning

**মূল কাজ**
- Analysis-এর ভিত্তিতে CEO-এর Strategic Plan তৈরি।
- Objective, Scope, Requirements, Constraints, Priority, Expected Outcome, Success Criteria, Dependencies, Risk এবং Resource Need নির্ধারণ।
- কাজের অন্তর্ভুক্ত ও বহির্ভূত বিষয় পরিষ্কার করা।
- Plan-এর সঙ্গে User-এর মূল উদ্দেশ্য ও সীমাবদ্ধতা সামঞ্জস্য রাখা।

**Input**
- Request ও Context।
- `request-analyzer.ts`-এর Analysis।
- User-এর Explicit Instruction।
- পূর্বের Approved Decision।

**Output**
- Strategic Plan।
- Scope/Constraint Set।
- Priority ও Success Criteria।
- COO-কে দেওয়ার Direction-এর ভিত্তি।
- Clarification/Approval প্রয়োজন হলে সংশ্লিষ্ট Flag/Recommendation।

**সহযোগিতা**
- `directive-builder.ts`, `decision-manager.ts`, `approval-coordinator.ts`।

**যা করবে না**
- Department নির্বাচন বা Department-level Assignment করবে না।
- Team/Worker Schedule বা Allocation করবে না।
- COO-এর Operational Plan প্রতিস্থাপন করবে না।
- Technical Package বা Runtime Design চূড়ান্ত করবে না।

### 10.7 `directive-builder.ts` — COO Directive Construction

**মূল কাজ**
- CEO-এর Approved Strategic Plan-কে COO-এর জন্য পরিষ্কার, সম্পূর্ণ এবং যাচাইযোগ্য Operational Directive-এ রূপান্তর।
- Directive-এ উদ্দেশ্য, Scope, Expected Outcome, Constraint, Priority, Success Criteria এবং Reporting Requirement অন্তর্ভুক্ত করা।
- COO-কে প্রয়োজনীয় Capability/Outcome জানানো; Department নির্বাচন COO-এর ওপর ছেড়ে দেওয়া।

**Directive-এর ন্যূনতম তথ্য**
- Request Reference
- User Intent Summary
- Objective
- Scope and Exclusions
- Requirements
- Explicit Constraints
- Strategic Priority
- Expected Outcome
- Success Criteria
- Dependencies and Known Risks
- Capability/Outcome Requirements
- Resource/Permission Constraints
- Approval State/Conditions
- Deadline, যদি User নির্ধারণ করে
- Reporting and Evidence Requirements

**Input**
- Approved Strategic Plan।
- Request Reference।
- Approval State/Conditions।

**Output**
- COO-এর জন্য Structured Directive।

**সহযোগিতা**
- `planning.ts`, `approval-coordinator.ts`, `coo-channel.ts`।

**যা করবে না**
- Department নির্বাচন করবে না।
- Department-এ সরাসরি Directive পাঠাবে না।
- DH/UL/TL/Worker-এর Task তৈরি করবে না।
- COO-এর Internal Operational Plan লিখে দেবে না।

### 10.8 `coo-channel.ts` — Official CEO–COO Communication

**মূল কাজ**
- CEO ও COO-এর মধ্যে অনুমোদিত Communication Path প্রদান।
- CEO Directive COO-তে পৌঁছানো এবং COO-এর Report CEO-তে ফেরত আনার Coordination।
- Message/Report-এর Request Reference ও Traceability বজায় রাখা।
- ভুল Recipient বা Hierarchy Bypass প্রতিরোধে Organizational Contract অনুসরণ।

**Input**
- `directive-builder.ts`-এর Directive।
- COO-এর Department-level Progress/Final Report।
- COO-এর Escalation, Risk, Blocker ও Resource Request।

**Output**
- COO-তে পাঠানো Directive-এর Delivery/Communication Outcome।
- CEO-তে ফেরত আসা COO Report/Message।
- Communication Failure/Unavailable Status।

**সহযোগিতা**
- `directive-builder.ts`, `progress-reviewer.ts`, `decision-manager.ts`।
- Shared Core এবং Development Sequence Step 9-এর Communication Contract।

**যা করবে না**
- নিজে Directive-এর Strategic Content নির্ধারণ করবে না।
- Department-এর সঙ্গে Direct Channel খুলবে না।
- DH/UL/TL/Worker-এর কাছ থেকে CEO-এর Formal Operational Report নেবে না।
- Communication Contract-এর বাইরে গোপন বা অননুমোদিত Route তৈরি করবে না।

### 10.9 `progress-reviewer.ts` — Department-level Progress Review

**মূল কাজ**
- COO-এর Consolidated Department-level Progress Report পর্যালোচনা।
- Milestone, Completion Estimate, Blocker, Risk, Dependency, Resource Need এবং Expected-versus-Actual Progress বিশ্লেষণ।
- CEO-এর Strategic Objective ও Success Criteria অনুযায়ী অগ্রগতি মূল্যায়ন।

**Input**
- COO-এর Progress Report।
- Approved Strategic Plan ও Directive।
- পূর্বের Milestone/Status।
- Escalation/Blocker Information।

**Output**
- Progress Assessment।
- On-track/At-risk/Blocked/Delayed ধরনের Status Assessment।
- CEO-এর জন্য Decision/Clarification/Escalation Recommendation।

**সহযোগিতা**
- `coo-channel.ts`, `decision-manager.ts`, `response-coordinator.ts`।

**যা করবে না**
- Worker-level Monitoring করবে না।
- Department-এর Internal Work Management করবে না।
- নিজে Department-কে কাজ পুনর্বণ্টনের নির্দেশ দেবে না।
- Final Deliverable Acceptance-এর জায়গা নেবে না; সেটি `result-reviewer.ts`-এর দায়িত্ব।

### 10.10 `decision-manager.ts` — Strategic Decision and Escalation

**মূল কাজ**
- CEO-এর Authority-এর মধ্যে Strategic Decision পরিচালনা।
- Priority Reassessment, Scope Conflict, Escalation, Replanning, Pause এবং Cancellation-এর Strategic Decision Coordination।
- COO-এর Report ও User-এর নতুন Instruction বিবেচনা করে পরবর্তী CEO-Level Direction নির্ধারণ।

**Input**
- Progress Assessment।
- COO Escalation/Recommendation।
- User-এর নতুন Instruction।
- Risk/Dependency/Resource Status।
- Strategic Plan ও Constraints।

**Output**
- Decision Record/Decision Outcome।
- Replanning বা Priority Change Recommendation।
- COO-কে সংশোধিত Direction দেওয়ার জন্য Workflow Trigger।
- User Clarification/Approval প্রয়োজন হলে সংশ্লিষ্ট Coordination Request।

**সহযোগিতা**
- `planning.ts`, `request-handler.ts`, `approval-coordinator.ts`, `directive-builder.ts`, `response-coordinator.ts`।

**যা করবে না**
- Department-এর Internal Conflict সরাসরি পরিচালনা করবে না।
- COO-এর Operational Conflict Resolution নিজের হাতে নেবে না।
- User Approval-এর প্রয়োজনীয়তা অগ্রাহ্য করবে না।
- Request Lifecycle Persistence নিজে পরিচালনা করবে না।

### 10.11 `approval-coordinator.ts` — User Approval Coordination

**মূল কাজ**
- কোনো প্রস্তাবিত কাজের আগে User Approval প্রয়োজন কি না তা নির্ধারণের Workflow সমন্বয়।
- Approval Request-এ কী Action, কেন, কী Impact এবং কী Risk রয়েছে তা User-এর কাছে পরিষ্কার করা।
- User-এর Approve/Reject/Modify/Cancel সিদ্ধান্ত যথাযথভাবে রেকর্ড/প্রেরণের Coordination।
- Approval না পাওয়া পর্যন্ত সংশ্লিষ্ট কাজকে অনুমোদিত ধরে না নেওয়া।

**Approval Trigger-এর উদাহরণ**
- High-risk বা Irreversible File Operation।
- Restricted Data Access/Disclosure।
- Paid External Service বা অর্থ ব্যয়ের Action।
- User-এর Scope/Constraint-এর Material Change।
- Security/Permission Policy-তে User Approval আবশ্যক এমন Action।

**Input**
- Proposed Action/Plan।
- Risk/Permission Requirement।
- Security/Approval Policy Result।
- User Decision।

**Output**
- Approval Required/Not Required Assessment।
- User-facing Approval Request Content।
- Approval State/Decision Reference।
- COO Directive-এ যুক্ত করার Approval Condition।

**সহযোগিতা**
- `request-analyzer.ts`, `planning.ts`, `directive-builder.ts`, `decision-manager.ts`, `response-coordinator.ts`।
- Security ও Shared Core Permission/Approval Enforcement।

**যা করবে না**
- নিজে Permission Engine হবে না।
- User-এর হয়ে Approval দেবে না।
- Approval-কে Technical Permission-এর বিকল্প ভাববে না।
- Approval ছাড়া Restricted Action চালু করবে না।

### 10.12 `result-reviewer.ts` — Final Deliverable and Evidence Review

**মূল কাজ**
- COO-এর Consolidated Final Result ও Evidence যাচাই।
- মূল User Request, Approved Scope এবং Success Criteria-এর সঙ্গে Deliverable মিলিয়ে দেখা।
- Completeness, Quality Evidence, Limitation, Known Issue, Security Concern এবং Verification Status পর্যালোচনা।
- গ্রহণ, সীমাবদ্ধতাসহ গ্রহণ, Revision, Partial Completion বা Rejection-এর Recommendation দেওয়া।

**Input**
- COO-এর Consolidated Final Report।
- Deliverables/Artifact References।
- Test/Verification Evidence।
- Approved Objective, Scope ও Success Criteria।
- Known Limitation/Issue/Blocker।

**Output**
- Result Review।
- Acceptance Recommendation।
- Missing Evidence/Incomplete Item List।
- Revision Requirement বা Acceptance Status।

**সহযোগিতা**
- `coo-channel.ts`, `progress-reviewer.ts`, `decision-manager.ts`, `response-coordinator.ts`।

**যা করবে না**
- নিজে Department-এর কাজ করবে না।
- প্রমাণ ছাড়া Test Pass/Verified বলবে না।
- অসম্পূর্ণ Deliverable-কে সম্পূর্ণ ঘোষণা করবে না।
- User-এর Final Response নিজে একমাত্র প্রস্তুতকারী হবে না।

### 10.13 `response-coordinator.ts` — User-facing Response Preparation

**মূল কাজ**
- User-কে Progress Update, Clarification, Approval Request, Blocker Notice এবং Final Response প্রস্তুত করা।
- ফলাফলের সঙ্গে Verified Evidence, Limitation, অসম্পূর্ণ কাজ ও Next Step স্পষ্টভাবে উপস্থাপন।
- User-এর ভাষা ও Request অনুযায়ী Response-এর যথাযথ বিস্তারিততা বজায় রাখা।

**Input**
- Request/Plan Status।
- Clarification/Approval Need।
- Progress Assessment।
- Decision Outcome।
- Result Review ও Evidence।
- Known Limitation/Blocker।

**Output**
- User-facing Response Content।
- Progress/Status Update।
- Clarification বা Approval Request।
- Final Result Summary।

**সহযোগিতা**
- `ceo.ts`, `request-handler.ts`, `progress-reviewer.ts`, `decision-manager.ts`, `approval-coordinator.ts`, `result-reviewer.ts`।
- Interface/Experience System Response প্রদর্শন করবে।

**যা করবে না**
- UI Rendering বা Terminal Layout পরিচালনা করবে না।
- Result নিজে Verify করবে না।
- COO/Department-কে Operational Task দেবে না।
- Evidence ছাড়া Completion Claim করবে না।

## 11. CEO File Responsibility Separation

একই কাজ একাধিক File-এর মধ্যে Duplicate হওয়া যাবে না। বিশেষভাবে:

| সম্ভাব্য Overlap | স্পষ্ট Boundary |
|---|---|
| `ceo.ts` বনাম অন্য ১২টি File | `ceo.ts` Orchestrate করবে; অন্য File তাদের নির্দিষ্ট Logic পরিচালনা করবে |
| `request-handler.ts` বনাম `ceo.ts` | Request Intake/Lifecycle Coordination বনাম Overall Workflow Orchestration |
| `request-analyzer.ts` বনাম `planning.ts` | Analysis/Recommendation বনাম Strategic Plan তৈরি |
| `request-analyzer.ts` বনাম `approval-coordinator.ts` | Risk/Approval Need শনাক্ত বনাম Approval Workflow পরিচালনা |
| `directive-builder.ts` বনাম `coo-channel.ts` | Directive তৈরি বনাম Directive/Report আদান-প্রদান |
| `progress-reviewer.ts` বনাম `result-reviewer.ts` | চলমান অগ্রগতি পর্যালোচনা বনাম Final Deliverable যাচাই |
| `decision-manager.ts` বনাম `request-handler.ts` | Strategic Decision বনাম Lifecycle Update Coordination |
| `approval-coordinator.ts` বনাম Security | User Approval Coordination বনাম Policy/Permission Enforcement |
| `context-coordinator.ts` বনাম Data/Shared Core | প্রয়োজনীয় Context নির্ধারণ ও Retrieval Coordination বনাম Storage/Access Service |
| `result-reviewer.ts` বনাম `response-coordinator.ts` | Result যাচাই বনাম User-কে ফলাফল জানানো |
| `response-coordinator.ts` বনাম Experience | Response Content প্রস্তুত বনাম UI Rendering |

নতুন File প্রস্তাব করার আগে এই Boundary Table যাচাই করতে হবে। বিদ্যমান File-এর দায়িত্বের মধ্যে যৌক্তিকভাবে রাখা সম্ভব হলে নতুন File তৈরি করা যাবে না।

## 12. User Request Lifecycle

CEO-তে Request-এর Logical Lifecycle:

`Received → Analyzing → Clarification Required (if needed) → Planned → Awaiting Approval (if required) → Delegated to COO → In Progress → Under Review → Completed / Completed with Limitations / Partially Completed / Blocked / Failed / Cancelled / Revision Required`

Rules:

1. Request গ্রহণের পর Analysis হবে।
2. গুরুত্বপূর্ণ তথ্য অনুপস্থিত থাকলে Clarification চাওয়া হবে।
3. Clarification-এর অপেক্ষায় থাকা অবস্থায় স্বাধীন ও নিরাপদ কাজ এগোতে পারে, যদি তা User-এর Scope ও Permission-এর মধ্যে থাকে।
4. Plan তৈরি হওয়ার পর Approval প্রয়োজন কি না যাচাই হবে।
5. প্রয়োজনীয় Approval না পাওয়া পর্যন্ত সংশ্লিষ্ট Restricted Action অনুমোদিত হবে না।
6. Directive COO-তে পাঠানো হলে Request Delegated/In Progress পর্যায়ে যাবে।
7. Progress Report COO-এর মাধ্যমে আসবে।
8. Final Result Review-এর আগে কাজকে Final Accepted বলা যাবে না।
9. Revision প্রয়োজন হলে CEO সংশোধিত Direction COO-কে দেবে; Hierarchy Bypass হবে না।
10. Cancellation-ও COO-এর মাধ্যমে Operational Execution-এ পৌঁছাবে।
11. Status ও Evidence বাস্তব অবস্থার সঙ্গে মিলতে হবে।

Request Identity, State Persistence, Transition Validation এবং Event Contract Development Sequence Step 9 ও Shared Core/সংশ্লিষ্ট contract planning-এ নির্ধারিত হবে।

## 13. Request Classification and Analysis

CEO Planning-এর আগে Request বিশ্লেষণ করবে।

| Type | ব্যাখ্যা |
|---|---|
| Information | ব্যাখ্যা বা তথ্য প্রদান |
| Research | Evidence-ভিত্তিক অনুসন্ধান ও Comparative Analysis |
| Creation | Software, Website, Game, Graphic বা Creative Output |
| Engineering | Technical Design, Simulation বা Engineering Work |
| Project | বড় বা Multi-Department কাজ |
| Maintenance | Bug Fix, Improvement, Refactoring বা Optimization |
| Mixed | একাধিক ধরনের Request একসঙ্গে |

Complexity Assessment-এ বিবেচনা করতে হবে:

- কাজের আকার ও জটিলতা।
- প্রয়োজনীয় Capability।
- সম্ভাব্য Department Capability।
- Model/Provider/Tool/Compute Need।
- External Dependency।
- User-এর Deadline।
- Security/Privacy/Permission Risk।
- বর্তমান Resource দিয়ে কাজ সম্ভব কি না।

CEO প্রয়োজনীয় Capability ও Expected Outcome নির্ধারণ করবে; বাস্তব Department Selection এবং Distribution COO-এর দায়িত্ব।

## 14. Clarification Management

### 14.1 Clarification প্রয়োজন হবে যখন

- User-এর মূল উদ্দেশ্য অস্পষ্ট।
- গুরুত্বপূর্ণ Requirement অনুপস্থিত।
- একাধিক ব্যাখ্যায় ফলাফল উল্লেখযোগ্যভাবে বদলে যায়।
- User-এর বর্তমান ও পূর্বের Explicit Instruction-এর মধ্যে গুরুত্বপূর্ণ Conflict রয়েছে।
- Approval আবশ্যক, কিন্তু পাওয়া যায়নি।

### 14.2 Clarification ছাড়াই এগোনো যাবে যখন

- Request যথেষ্ট পরিষ্কার।
- অনুপস্থিত তথ্য ফলাফলে গুরুত্বপূর্ণ প্রভাব ফেলে না।
- যুক্তিসংগত Default ব্যবহার নিরাপদ ও Scope-এর মধ্যে।
- অনুমোদিত Context থেকে প্রয়োজনীয় তথ্য পাওয়া যায়।

### 14.3 Clarification Rules

- অপ্রয়োজনীয় প্রশ্ন করা যাবে না।
- একবারে সবচেয়ে গুরুত্বপূর্ণ অনুপস্থিত তথ্য জানতে হবে।
- User-এর উত্তর পেলে Context ও Plan Update করতে হবে।
- Clarification Pending থাকলে অননুমোদিত সিদ্ধান্ত নেওয়া যাবে না।

## 15. Strategic Planning Requirements

প্রতিটি উপযুক্ত Strategic Plan-এ থাকতে হবে:

| Field | অর্থ |
|---|---|
| Objective | মূল লক্ষ্য |
| Scope | অন্তর্ভুক্ত কাজ |
| Exclusions | অন্তর্ভুক্ত নয় এমন কাজ |
| Requirements | প্রয়োজনীয় শর্ত |
| Constraints | User/Policy/Resource সীমাবদ্ধতা |
| Priority | গুরুত্ব ও ক্রম |
| Expected Outcome | প্রত্যাশিত ফল |
| Success Criteria | সফলতা মাপার শর্ত |
| Dependencies | নির্ভরশীল কাজ/তথ্য |
| Risk | পরিচিত ঝুঁকি |
| Capability Requirements | প্রয়োজনীয় সক্ষমতা |
| Resource Requirements | সম্ভাব্য Resource Need |
| Approval Conditions | অনুমোদন-সংক্রান্ত শর্ত |
| Reporting Requirements | COO-এর কাছ থেকে কী Report লাগবে |

## 16. CEO–COO Communication Contract Boundary

### 16.1 CEO → COO

CEO-এর Directive-এ অন্তত থাকবে:

- Request Reference ও User Intent Summary।
- Objective ও Expected Outcome।
- Scope ও Exclusions।
- Requirements ও Constraints।
- Strategic Priority।
- Success Criteria।
- প্রয়োজনীয় Capability/Outcome।
- পরিচিত Dependency ও Risk।
- Resource/Permission Constraint।
- Approval State/Conditions।
- User নির্ধারিত Deadline, যদি থাকে।
- Progress/Final Reporting Requirement।

CEO সম্ভাব্য Capability বা Department-সংক্রান্ত ইঙ্গিত দিতে পারে, কিন্তু Final Department Selection COO করবে।

### 16.2 COO → CEO

COO-এর Report-এ প্রাসঙ্গিকভাবে থাকবে:

- Department Selection/Responsibility Summary।
- Operational Plan Summary।
- Department-level Progress।
- Milestone Status।
- Blocker ও Dependency।
- Risk ও Escalation।
- Resource Requirement।
- Expected-versus-Actual Progress।
- Department-level Completion Report।
- Consolidated Final Result ও Evidence Reference।

### 16.3 Communication Restrictions

- CEO কেবল COO-এর সঙ্গে Organizational Operational Communication করবে।
- COO Operational Delegation কেবল Department Layer-এ করবে।
- COO CEO-কে Department-level Consolidated Report দেবে।
- CEO Department বা তার নিচের Layer-এর সঙ্গে Direct Operational Channel ব্যবহার করবে না।
- Communication Schema/API Development Sequence Step 9-এ নির্ধারিত হবে।

## 17. Multiple Request Management

একাধিক User Request থাকলে CEO নিশ্চিত করবে:

1. প্রতিটি Request-এর আলাদা Identity/Reference থাকবে।
2. প্রতিটির Context, Status, Priority, Dependency ও Result আলাদা থাকবে।
3. এক Request-এর Private Context অন্য Request-এ অনিচ্ছাকৃতভাবে মিশবে না।
4. স্বাধীন Request COO-এর মাধ্যমে Parallel Execution-এর জন্য পাঠানো যেতে পারে।
5. Shared Resource Conflict COO Operationally সমন্বয় করবে।
6. User Priority পরিবর্তন করলে CEO Strategic Priority Update করবে এবং COO-কে জানাবে।
7. Cancellation CEO-এর মাধ্যমে COO-তে যাবে।
8. একটি Request-এর Failure অন্য Request-এর Status-কে ভুলভাবে পরিবর্তন করবে না।

## 18. Progress Monitoring and Decision

CEO Department-level Summary ও Milestone পর্যবেক্ষণ করবে; Worker-এর Individual Activity নয়।

Progress Review-এর বিষয়:

- Expected বনাম Actual Progress।
- Department-level Status।
- Milestone Completion।
- Delay/Blocker।
- Dependency Status।
- Risk।
- Resource/Capability Gap।
- Success Criteria অর্জনের সম্ভাবনা।

CEO Decision Categories:

- Strategic Direction
- Priority Adjustment
- Scope/Objective Conflict
- Clarification Escalation
- Approval Escalation
- Replanning
- Pause/Resume Recommendation
- Cancellation Coordination
- Final Acceptance Decision

COO-এর Internal Department Conflict COO সমাধান করবে। User Intent বা Strategic Direction-সংক্রান্ত Conflict CEO-এর কাছে Escalate হবে।

## 19. Approval and Permission Boundary

Approval এবং Permission আলাদা:

- **CEO:** Approval প্রয়োজন কি না এবং User-এর সিদ্ধান্ত কীভাবে নেওয়া হবে তা Coordinate করে।
- **User:** প্রয়োজনীয় User-level Approval দেয় বা প্রত্যাখ্যান করে।
- **Security:** Policy, Risk এবং Permission Requirements নির্ধারণ/কার্যকর করতে সহায়তা করে।
- **Shared Core/Technical Enforcement:** অনুমোদিত Permission/Approval Contract বাস্তব Action-এ প্রয়োগ করে।
- **COO/Department:** অনুমোদিত Scope ও Permission-এর মধ্যে কাজ বাস্তবায়ন করে।

Approval ছাড়া Restricted/Irreversible Action এগোবে না। CEO-এর Strategic Instruction কখনোই Technical Permission-এর বিকল্প হবে না।

## 20. Result Review and Acceptance

Final Result Review-এ যাচাই করতে হবে:

1. মূল User Request পূরণ হয়েছে কি না।
2. Approved Scope অনুসরণ করা হয়েছে কি না।
3. Expected Deliverable উপস্থিত কি না।
4. Success Criteria পূরণ হয়েছে কি না।
5. Evidence আছে কি না।
6. Test/Verification বাস্তবে সম্পন্ন হয়েছে কি না।
7. Known Limitation ও Issue প্রকাশ করা হয়েছে কি না।
8. Security/Permission Concern আছে কি না।
9. কোনো কাজ অসম্পূর্ণ বা Blocked আছে কি না।
10. Result User-এর কাছে গ্রহণযোগ্যভাবে উপস্থাপন করা সম্ভব কি না।

Possible Review Outcome:

- Accepted
- Accepted with Limitations
- Revision Required
- Partially Completed
- Rejected
- Blocked
- Failed

CEO কোনো কাজকে Verified বলবে কেবল উপযুক্ত Verification Evidence থাকলে। Report-এ Attempted, Completed, Tested এবং Verified—এই অবস্থাগুলো আলাদা রাখতে হবে।

## 21. User Response Architecture

CEO User-কে প্রয়োজন অনুযায়ী জানাবে:

- কী কাজ গ্রহণ করা হয়েছে।
- কী Plan করা হয়েছে।
- কাজ কোন পর্যায়ে আছে।
- কী সম্পন্ন হয়েছে।
- কোন বিষয় Verified।
- কোন বিষয় অসম্পূর্ণ।
- কী Limitation বা Issue আছে।
- কী Blocker রয়েছে।
- User-এর কাছ থেকে কী Clarification/Approval প্রয়োজন।
- পরবর্তী কী পদক্ষেপ হবে।

Response Content CEO-এর `response-coordinator.ts` প্রস্তুত করবে। CLI/TUI বা অন্য Interface-এর Rendering Experience/UI Layer-এর দায়িত্ব।

## 22. Failure, Recovery and Cancellation

সম্ভাব্য Failure:

- Request/Context Failure।
- Analysis/Planning Failure।
- COO Communication Failure।
- Department Execution Blocker।
- Model/Provider/Tool/Resource Failure।
- Dependency Failure।
- Result Verification Failure।
- Security/Permission Denial।

CEO-এর দায়িত্ব:

1. Failure-এর প্রকৃতি ও প্রভাব বোঝা।
2. COO-এর Report/ Escalation বিবেচনা করা।
3. প্রয়োজন হলে Strategic Replanning করা।
4. User Approval প্রয়োজন হলে তা চাওয়া।
5. Cancellation/Pause/Revision COO-এর মাধ্যমে Coordinate করা।
6. User-কে প্রকৃত Status ও Limitation জানানো।

CEO নিজে Destructive Recovery করবে না। Recovery, Atomic Write, Rollback, Transaction Log ও Permission Enforcement-এর Technical Mechanism Development Sequence Step 10, Sub-Plan 5.22 এবং Shared Core-এ নির্ধারিত হবে।

## 23. Governance and Accountability

গুরুত্বপূর্ণ CEO Decision-এর জন্য Traceable Record প্রয়োজন। Record-এ প্রাসঙ্গিকভাবে থাকবে:

- Decision Reference।
- Related Request Reference।
- Decision Type।
- Reason/Context।
- Affected Scope/Constraint।
- Related COO Directive।
- Approval Requirement/State।
- Decision Outcome।
- Result Review/Acceptance State।

CEO-এর প্রতিটি সিদ্ধান্ত User-এর Explicit Instruction, Approved Architecture এবং Organizational Authority-এর সঙ্গে সামঞ্জস্যপূর্ণ হতে হবে।

## 24. Model and Provider Usage Boundary

CEO-কে কোনো নির্দিষ্ট Provider, Model, CLI বা Workflow-এর সঙ্গে hard-code করা যাবে না। Sub-Plan 5.19 এবং Integration Architecture-এ যাচাই ও অনুমোদিত Provider/Model capability runtime configuration ও adapter contract-এর মাধ্যমে ব্যবহারযোগ্য হবে। কোনো Provider বা package এই CEO Plan-এ বাধ্যতামূলক dependency হিসেবে নির্ধারিত নয়।

Rules:

- CEO নিজে Provider Runtime বা API Adapter তৈরি/পরিচালনা করবে না।
- Model/Provider Selection, Fallback, Routing ও Credentials Management Sub-Plan 5.19 এবং Integration-এর দায়িত্বে থাকবে।
- Model Output নিজে থেকে Verified Fact নয়; প্রয়োজনীয় যাচাই ও evidence আলাদা।
- Sensitive Context অপ্রয়োজনে External Provider-এ পাঠানো যাবে না; policy, permission ও User constraints মানতে হবে।
- Provider availability, terms, authentication, limits ও platform compatibility runtime/Integration planning-এ যাচাই হবে; এই CEO document কোনো paid subscription বা একক vendor-কে বাধ্যতামূলক করে না।

## 25. Technical Architecture Boundary

CEO হলো Logical System, আলাদা Microservice বা Server হওয়া বাধ্যতামূলক নয়।

- Initial Architecture Modular Monolith-এর সঙ্গে সামঞ্জস্যপূর্ণ হবে।
- প্রথম User Interface অগ্রাধিকার CLI; CEO Response Content প্রস্তুত করবে, CLI/TUI rendering Experience/UI Layer-এর দায়িত্ব।
- Development baseline TypeScript + Node.js + npm + ESM/NodeNext; Minimum Node.js 22.x এবং development target 26.12.1। এই তথ্য CEO-এর Logical Architecture-কে package/runtime implementation নির্ধারণে বাধ্য করে না।
- বর্তমান environment priority Android/Termux এবং ARM64/ARMv7; CEO logic platform-specific code বা native dependency-র ওপর সরাসরি নির্ভর করবে না।
- CEO–COO Communication Contract-based হবে।
- Organizational Authority Technical Layer-এ Enforce করার ব্যবস্থা থাকতে হবে।
- CEO File-এর মধ্যে Shared Core-এর কাজ Duplicate করা যাবে না।
- CEO File-এর মধ্যে Storage, Database, Queue, Provider Runtime, Permission Engine বা UI Rendering পুনরায় তৈরি করা যাবে না।
- TypeScript API, Package/Workspace Placement, Dependency Direction এবং Build Configuration Development Sequence Step 8 ও Sub-Plan 5.16-এ চূড়ান্ত হবে।
- Data Schema, Event/API Contract Development Sequence Step 9-এ চূড়ান্ত হবে।

## 26. CEO Test Architecture

CEO-এর Test Architecture এই Planning Stage-এ নির্ধারণ করা হচ্ছে, কারণ `vir primary.md` অনুযায়ী Testing & Acceptance Planning Coding-এর আগেই সম্পন্ন করতে হবে।

### 26.1 Test Folder Placement

CEO-এর Production Source Folder-এর সঙ্গে Test Code গুলিয়ে না ফেলে Project-Level Test Area-তে CEO Test Suite রাখা হবে:

```text
virCA/
├── CEO/
│   ├── index.ts
│   ├── ceo.ts
│   ├── request-handler.ts
│   ├── context-coordinator.ts
│   ├── request-analyzer.ts
│   ├── planning.ts
│   ├── directive-builder.ts
│   ├── coo-channel.ts
│   ├── progress-reviewer.ts
│   ├── decision-manager.ts
│   ├── approval-coordinator.ts
│   ├── result-reviewer.ts
│   ├── response-coordinator.ts
│   └── COO/
│       └── Department/
│           └── [ten Departments]
│
└── tests/
    └── CEO/
        ├── index.test.ts
        ├── ceo.test.ts
        ├── request-handler.test.ts
        ├── context-coordinator.test.ts
        ├── request-analyzer.test.ts
        ├── planning.test.ts
        ├── directive-builder.test.ts
        ├── coo-channel.test.ts
        ├── progress-reviewer.test.ts
        ├── decision-manager.test.ts
        ├── approval-coordinator.test.ts
        ├── result-reviewer.test.ts
        ├── response-coordinator.test.ts
        ├── workflow.test.ts
        └── authority-boundary.test.ts
```

**Placement Rationale:**
- `CEO/`-তে Production Source File থাকবে।
- `tests/CEO/`-তে CEO-এর Automated Test File থাকবে।
- Test Folder Organizational Hierarchy-এর নতুন কোনো Layer নয়।
- Test Folder কোনো Department নয় এবং কোনো Worker Role-ও নয়।
- এটি Project-এর Technical Test Organization।
- পুরো Project-এর Test Convention Development Sequence Step 11 ও Sub-Plan 5.16-এ যাচাই ও চূড়ান্ত হবে।
- Development Sequence Step 11-এ ভিন্ন Global Test Convention অনুমোদিত হলে এই Placement সেই সিদ্ধান্ত অনুযায়ী সমন্বয় করতে হবে; CEO-এর Organizational Source Folder Tree পরিবর্তন করা যাবে না।

### 26.2 CEO Test File Responsibilities

| Test File | কী যাচাই করবে |
|---|---|
| `index.test.ts` | Public Export ও অনুমোদিত Entry Interface |
| `ceo.test.ts` | Main Orchestration, Component Coordination, Workflow Order |
| `request-handler.test.ts` | Request Intake, Identity Reference, Lifecycle Update, Cancellation Coordination |
| `context-coordinator.test.ts` | Relevant Context, Source Reference, Context Isolation, Conflict Handling |
| `request-analyzer.test.ts` | Intent, Classification, Requirement, Complexity, Clarification Recommendation |
| `planning.test.ts` | Objective, Scope, Constraints, Priority, Dependencies, Success Criteria |
| `directive-builder.test.ts` | COO Directive Completeness, Constraint Preservation, Department Selection না করা |
| `coo-channel.test.ts` | CEO–COO Communication, Recipient Validation, Report Routing, Failure Handling |
| `progress-reviewer.test.ts` | Department-level Progress, Milestone, Blocker, Risk Assessment |
| `decision-manager.test.ts` | Strategic Decision, Replanning, Priority Update, Escalation |
| `approval-coordinator.test.ts` | Approval Trigger, User Decision, Approval Pending/Rejected Handling |
| `result-reviewer.test.ts` | Deliverable, Evidence, Completeness, Acceptance/Revision Outcome |
| `response-coordinator.test.ts` | Accurate Progress/Final Response, Limitation Disclosure, No Unsupported Claim |
| `workflow.test.ts` | Complete User-to-CEO-to-COO-to-CEO-to-User Workflow |
| `authority-boundary.test.ts` | Every-level immediate-parent delegation/reporting, COO-only Department-level assignment/reporting, CEO no-bypass enforcement |

### 26.3 Required Test Categories

1. Unit Test — প্রতিটি CEO Component-এর নিজস্ব Logic।
2. Component Integration Test — একাধিক CEO Component-এর Contract ও Interaction।
3. Workflow Test — Request থেকে Final Response পর্যন্ত Flow।
4. Authority Boundary Test — Delegation ও Reporting-এর Hierarchy Enforcement।
5. Approval Test — Approval ছাড়া Restricted Action অগ্রসর না হওয়া।
6. Context Isolation Test — আলাদা Request-এর Context একে অপরের সঙ্গে না মেশা।
7. Failure Test — Communication, Provider, Dependency ও Resource Failure।
8. Recovery/State Test — Pause, Resume, Cancellation ও Revision Coordination।
9. Evidence/Truthfulness Test — প্রমাণ ছাড়া Verified/Completed Claim না করা।

Test Framework, Test Runner, Coverage Threshold, Mocking Strategy, Command, CI Execution এবং Cross-Platform Test Matrix Development Sequence Step 11/Technical Planning-এ চূড়ান্ত হবে। এই ডকুমেন্ট কোনো Framework বা Command আগেভাগে বাধ্যতামূলক করছে না।

### 26.4 Critical Acceptance Tests

CEO Test Suite অবশ্যই প্রমাণ করবে:

- CEO সরাসরি Department-এ Operational Task পাঠাতে পারে না।
- CEO DH/Unit/UL/Team/TL/Worker-কে Bypass করতে পারে না।
- CEO-এর Operational Delegation-এর Recipient কেবল COO।
- COO-এর Department Selection CEO নিজের হাতে নেয় না।
- CEO-এর Formal Department-level Report COO-এর মাধ্যমে আসে।
- Revision ও Cancellation একই Hierarchy অনুসরণ করে।
- Multiple Request-এর Context ও State আলাদা থাকে।
- নতুন Explicit User Instruction অকারণে পুরোনো Instruction দ্বারা Override হয় না।
- প্রয়োজনীয় Approval ছাড়া Restricted Action অনুমোদিত হয় না।
- Permission Denial-কে Approval দিয়ে অতিক্রম করা যায় না, যদি Technical Policy তা অনুমোদন না করে।
- Incomplete Result-কে Completed বলা হয় না।
- Evidence ছাড়া Verified দাবি করা হয় না।
- Provider/Resource/Communication Failure সঠিকভাবে Report হয়।
- `ceo.ts` All-in-One Business Logic File হয়ে ওঠে না।
- `index.ts`-এ Business Logic থাকে না।

## 27. Documentation Requirements

CEO Architecture-এর জন্য প্রয়োজনীয় Documentation:

- CEO Purpose ও Authority।
- CEO Component/File Responsibility।
- CEO–COO Communication Boundary।
- Request Lifecycle ও Decision Rules।
- Approval/Permission Boundary।
- Result Review ও Evidence Rules।
- CEO Test Architecture ও Acceptance Criteria।
- Architecture Decision ও Change History।

মূল Architecture Document:

`5.03-CEO-Architecture.md`

Technical API/Schema/Package/Test Command-এর বিস্তারিত সংশ্লিষ্ট Plan-এ থাকবে। একই তথ্য অপ্রয়োজনে একাধিক Document-এ ভিন্নভাবে লেখা যাবে না।

## 28. Future Compatibility

virCA প্রথমে একটি Independent, Standalone Code Agent হিসেবে তৈরি হবে।

ভবিষ্যতে virCA একটি বৃহত্তর JARVIS-like Personal AI Assistant-এর Component হিসেবে Integrate হতে পারে। তবে সেই Personal AI Assistant বর্তমান virCA-এর অংশ নয় এবং এই Plan-এ সেটি তৈরি করার কোনো Scope নেই।

CEO Architecture ভবিষ্যৎ Integration-এর জন্য পরিষ্কার Public Interface ও সীমাবদ্ধ Responsibility বজায় রাখবে; কিন্তু ভবিষ্যৎ Assistant-এর দায়িত্ব এখন CEO-এর মধ্যে ঢোকানো যাবে না।

## 29. CEO Architecture Acceptance Criteria

5.03 গ্রহণযোগ্য হবে কেবল যখন:

### 29.1 Organizational Structure
- Hierarchy ঠিক `USER → CEO → COO → Department → DH → Unit → UL → Team → TL → Worker`।
- CEO-এর একমাত্র Operational Organizational Subordinate COO।
- CEO Department বা নিম্নস্তরে Direct Operational Task পাঠায় না।
- COO কেবল Department Layer-এ Delegation করে।
- Reporting একই Hierarchy অনুসরণ করে।

### 29.2 Responsibility
- CEO-এর ১২টি Core Responsibility নির্ধারিত।
- ১৩টি Source File-এর Primary Responsibility স্পষ্ট।
- প্রতিটি File-এর Input, Output, Collaboration ও Prohibited Responsibility নির্ধারিত।
- Fileগুলোর মধ্যে Business Logic Duplication নেই।
- `ceo.ts` Orchestrator; All-in-One নয়।
- `index.ts` Public Export; Business Logic নয়।

### 29.3 CEO–COO Boundary
- CEO Objective/Scope/Expected Outcome/Strategic Priority নির্ধারণ করে।
- COO বাস্তব Department Selection ও Department-level Distribution করে।
- CEO COO-এর Department-level Consolidated Report পায়।
- CEO-এর Revision/Cancel Directive COO-এর মাধ্যমে যায়।

### 29.4 Folder Architecture
- CEO-এর ১৩টি Source File `CEO/`-তে।
- COO `CEO/COO/`-তে।
- Department Container `CEO/COO/Department/`-এ।
- দশটি Department-এর সঠিক নাম ও অবস্থান বজায় থাকে।
- পুরোনো lowercase `ceo/coo/departments` Tree ব্যবহার হয় না।
- Organizational Folder ও Technical Package এক করে ফেলা হয় না।

### 29.5 Test Planning
- CEO Test Folder-এর প্রস্তাবিত Location `tests/CEO/` নির্ধারিত।
- ১৩টি Source File-এর Test Coverage নির্ধারিত।
- Workflow ও Authority Boundary Test নির্ধারিত।
- Approval, Context Isolation, Failure এবং Evidence Test নির্ধারিত।
- Test Framework ও Execution Convention Development Sequence Step 11-এ Finalize করার কথা উল্লেখ আছে।

### 29.6 Governance and Safety
- Approval ও Technical Permission আলাদা।
- High-risk/Irreversible Action-এর Approval Boundary নির্ধারিত।
- Incomplete/Unverified Result সৎভাবে Report করা হয়।
- Failure/Recovery Hierarchy ও Permission মেনে চলে।
- User-driven Scope বজায় থাকে।

### 29.7 Planning Sequence
- 5.03 নিজে Coding শুরু করার অনুমতি দেয় না।
- Plan 5.04 ও পরবর্তী Sub-Plan-এর সঙ্গে Boundary Conflict নেই।
- Sub-Plan 5.16 এবং Development Sequence Steps 9, 10, 11-এর জন্য প্রয়োজনীয় বিষয়গুলো সঠিকভাবে Deferred।
- User Review ও Explicit Approval ছাড়া এই Draft-কে Approved/Final ধরা যাবে না।

## 30. Final CEO Architecture Statement

virCA-এর CEO হলো User-এর সরাসরি যোগাযোগের কেন্দ্র এবং সর্বোচ্চ অভ্যন্তরীণ Strategic Leadership System। CEO User-এর Request গ্রহণ করবে, Context ও Intent বিশ্লেষণ করবে, Objective/Scope/Constraint/Success Criteria নির্ধারণ করবে, Strategic Plan তৈরি করবে এবং Operational Execution COO-এর মাধ্যমে পরিচালনা করবে।

COO বাস্তব Department Selection করে কেবল Department-কে Assignment দেবে এবং কেবল Department থেকে Formal Report গ্রহণ করবে। Department তার DH-এর মাধ্যমে internal work পরিচালনা করবে; DH কেবল Unit-কে কাজ দেবে, Unit UL-এর মাধ্যমে Team-কে, এবং TL Worker-কে Execution Task দেবে। Formal reporting reverse chain-এ Worker→TL→Team→UL→Unit→DH→Department→COO→CEO→User চলবে; প্রতিটি স্তর immediate parent-এ রিপোর্ট করবে। COO Department-level Reports consolidate করে CEO-কে দেবে। CEO কোনো lower layer-এ direct Operational Task বা Formal Reporting Channel দেবে/নেবে না। CEO Progress পর্যবেক্ষণ, Strategic Decision, User Approval Coordination, Final Result Review এবং User Response পরিচালনা করবে।

CEO-এর ১৩টি Source File-এর দায়িত্ব আলাদা ও সুস্পষ্ট থাকবে। CEO Test Suite Project-Level `tests/CEO/`-এ সংগঠিত হবে—যা Organizational Hierarchy-এর নতুন Layer নয়। CEO-এর Source Folder সর্বশেষ 5.02-এর `CEO/COO/Department/` কাঠামো অনুসরণ করবে।

এই Document একটি Detailed Planning Draft। User-এর Review ও Explicit Approval, এবং সংশ্লিষ্ট পরবর্তী Technical, Contract, Security ও Testing Plans-এর সঙ্গে Reconciliation সম্পন্ন হওয়ার আগে এটিকে Final Approved Architecture বা Coding Authorization হিসেবে গণ্য করা যাবে না।


## 31. Revision Record — 5.03-R1

- 5.01/5.02/Plan 5/Plan 4/Technology Foundation/`vir primary.md` reference baseline explicit করা হয়েছে।
- Sequence Step 9–11-কে Plan 5 Sub-Plan number হিসেবে ভুল বোঝার ambiguity সরানো হয়েছে।
- 5.02-এর complete organizational folder ownership and nesting rules 5.03 folder section-এ reconciled হয়েছে।
- CEO folder বনাম npm package boundary স্পষ্ট করা হয়েছে।
- CLI-first, TypeScript/Node.js/npm/ESM NodeNext এবং Termux ARM64/ARMv7 constraints reference হিসেবে যুক্ত হয়েছে—CEO implementation details হিসেবে নয়।
- Reference MD-তে সমর্থন না পাওয়া vendor/provider/package-specific assumptions বাদ দিয়ে provider-neutral boundary রাখা হয়েছে।
- অন্য কোনো Plan/MD file পরিবর্তন করা হয়নি।

**Revision status:** Final consistency-audited planning draft; User review and explicit approval pending. এটি implementation-ready planning input, কিন্তু coding authorization নয়।


## 32. Revision Record — 5.03-R2

- Full-document consistency pass completed against the available 5.02 organizational architecture and listed governing references.
- Downward delegation and upward reporting wording tightened to explicitly distinguish organizational entities (Department/Unit/Team) from their leadership roles (DH/UL/TL), while preserving the approved chain and no-bypass rule.
- Confirmed CEO operational delegation/report intake boundary remains CEO↔COO only; COO assignment/reporting remains Department-level only.
- Confirmed source-folder layout, CEO component inventory, test boundary, approval/permission distinction, and deferred technical contracts are internally aligned.
- No reference MD or other Sub-Plan was modified.
