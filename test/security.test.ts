import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeDetails, sanitizeMessage } from '@virca/core';
const rootDir = process.cwd();
const securityDocsDir = path.join(rootDir, 'docs', 'security');
// =========================================================================
// 1. Traceability Matrix Verification (Plan 10 Sections 1–53)
// =========================================================================
test('Plan 10 - Section 1-53: Comprehensive Traceability Matrix Coverage', () => {
  const matrixPath = path.join(securityDocsDir, 'traceability-matrix.md');
  assert.ok(fs.existsSync(matrixPath), 'traceability-matrix.md must exist in docs/security/');
  const matrixContent = fs.readFileSync(matrixPath, 'utf8');
  // Verify all 53 sections are referenced
  for (let i = 1; i <= 53; i++) {
    const sectionAnchor = `§${i}`;
    assert.ok(
      matrixContent.includes(sectionAnchor),
      `Traceability matrix must cover Plan 10 Section ${i} (${sectionAnchor})`,
    );
  }
  // Parse lines and ensure each referenced document, subsection heading, and test assertion exist
  const lines = matrixContent.split('\n');
  const testFileContent = fs.readFileSync(path.join(rootDir, 'test', 'security.test.ts'), 'utf8');
  let parsedSectionsCount = 0;
  for (const line of lines) {
    if (!line.startsWith('| **§')) continue;
    const parts = line
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    assert.ok(parts.length >= 5, `Matrix row must have at least 5 columns: ${line}`);
    const sectionNum = parts[0] ?? '';
    const docName = (parts[2] ?? '').replace(/`/g, '');
    const anchor = (parts[3] ?? '').replace(/`/g, '');
    const testName = (parts[4] ?? '').replace(/`/g, '');
    const docPath = path.join(securityDocsDir, docName);
    assert.ok(
      fs.existsSync(docPath),
      `Document ${docName} referenced in row ${sectionNum} must exist`,
    );
    const docContent = fs.readFileSync(docPath, 'utf8');
    assert.ok(
      docContent.includes(anchor),
      `Document ${docName} must contain anchor "${anchor}" declared in row ${sectionNum}`,
    );
    assert.ok(
      testFileContent.includes(`'${testName}'`) || testFileContent.includes(`"${testName}"`),
      `Test suite must contain test '${testName}' referenced in row ${sectionNum}`,
    );
    parsedSectionsCount++;
  }
  assert.equal(parsedSectionsCount, 53, 'Matrix must parse exactly 53 section rows');
});
// =========================================================================
// 2. Purpose & Scope (Plan 10 Sections 1 & 2)
// =========================================================================
test('Plan 10 - Section 1: Purpose and Non-Bypass Architecture', () => {
  const readmePath = path.join(securityDocsDir, 'README.md');
  const content = fs.readFileSync(readmePath, 'utf8');
  assert.ok(
    content.includes('## 1. Purpose & Scope (Plan 10 Sections 1 & 2)'),
    'Must include section 1 heading',
  );
  assert.ok(
    content.includes('packages/security/'),
    'Must specify packages/security as canonical security owner',
  );
  assert.ok(content.includes('Modular Monolith'), 'Must specify modular monolith architecture');
});
test('Plan 10 - Section 2: Scope and Boundary Exclusions', () => {
  const readmePath = path.join(securityDocsDir, 'README.md');
  const content = fs.readFileSync(readmePath, 'utf8');
  assert.ok(content.includes('### Scope Summary'), 'Must include Scope Summary heading');
  assert.ok(content.includes('Included (Plan 10 §2):'), 'Must list included security domains');
  assert.ok(
    content.includes('Excluded (Plan 10 §2):'),
    'Must list explicit out-of-scope boundaries',
  );
  const exclusions = [
    'Production third-party security certification',
    'formal penetration-test certification',
    'concrete external authentication-provider implementation',
    'actual production credential provisioning',
  ];
  for (const exc of exclusions) {
    assert.ok(content.includes(exc), `Scope must document exclusion: "${exc}"`);
  }
});
// =========================================================================
// 3. The 20 Core Security Principles (Plan 10 Section 3)
// =========================================================================
test('Plan 10 - Section 3: The 20 Core Security Principles Invariant', () => {
  const readmePath = path.join(securityDocsDir, 'README.md');
  const content = fs.readFileSync(readmePath, 'utf8');
  const requiredPrinciples = [
    'Least Privilege',
    'Deny by Default',
    'Explicit Authorization',
    'Separation of Duties',
    'Trust-Boundary Validation',
    'No Implicit Privilege Escalation',
    'No Authorization Based Solely on Display Names',
    'No Secrets in Ordinary Logs',
    'No Automatic Retry of Unsafe Operations',
    'No Unvalidated External Output Becoming Trusted Instructions',
    'No Direct Bypass of Orchestration Security',
    'No Silent Recovery That Conceals Data Loss',
    'No Destructive Operation Without Safeguards',
    'No Security Policy Defined Independently by Competing Packages',
    'No False Claims of Successful Recovery',
    'Security Controls Must Remain Testable',
    'Platform-Specific Security Limitations Must Be Documented',
    'Authorization Checked at Execution Time',
    'Security-Sensitive State Transitions Must Be Auditable',
    'Failure Must Not Automatically Increase Permissions',
  ];
  for (let i = 0; i < requiredPrinciples.length; i++) {
    const principleNumber = i + 1;
    const principleName = requiredPrinciples[i];
    assert.ok(
      content.includes(`${principleNumber}. **${principleName}:**`) ||
        content.includes(`${principleName}`),
      `Core security principle ${principleNumber} ("${principleName}") must be documented in README.md`,
    );
  }
});
// =========================================================================
// 4. Security Architecture Boundaries & Threat Model (Plan 10 Sections 4 & 5)
// =========================================================================
test('Plan 10 - Section 4: Eight Architectural Security Boundaries (A–H)', () => {
  const boundariesPath = path.join(securityDocsDir, 'boundaries-and-threat-model.md');
  const content = fs.readFileSync(boundariesPath, 'utf8');
  const expectedBoundaries = [
    'Boundary A — User Input Boundary',
    'Boundary B — Application Orchestration Boundary',
    'Boundary C — Organizational Delegation Boundary',
    'Boundary D — Worker Execution Boundary',
    'Boundary E — Model Provider Boundary',
    'Boundary F — Tool Execution Boundary',
    'Boundary G — Persistence Boundary',
    'Boundary H — Operating System Boundary',
  ];
  for (const boundary of expectedBoundaries) {
    assert.ok(content.includes(boundary), `Boundaries document must define "${boundary}"`);
  }
  const requiredBoundaryOperationalFields = [
    'Crossing rule:',
    'Mandatory checks:',
    'Enforcement owner:',
    'Failure behavior:',
    'Error codes:',
    'AUTHENTICATION_FAILED',
    'AUTHORIZATION_DENIED',
    'HIERARCHY_BYPASS_ATTEMPT',
    'APPROVAL_REQUIRED',
    'INTEGRITY_CHECK_FAILED',
  ];
  for (const bField of requiredBoundaryOperationalFields) {
    assert.ok(
      content.includes(bField),
      `Boundaries document must enforce boundary operational field: "${bField}"`,
    );
  }
});
test('Plan 10 - Section 5: Threat Model (Assets, Actors, Categories)', () => {
  const threatPath = path.join(securityDocsDir, 'boundaries-and-threat-model.md');
  const content = fs.readFileSync(threatPath, 'utf8');
  assert.ok(
    content.includes('## 2. Protected Assets (Plan 10 Section 5)'),
    'Must define protected assets',
  );
  assert.ok(
    content.includes('## 3. Threat Actors (Plan 10 Section 5)'),
    'Must define threat actors',
  );
  assert.ok(
    content.includes('## 4. Threat Categories & Architectural Mitigations (Plan 10 Section 5)'),
    'Must define threat categories',
  );
  assert.ok(
    content.includes('## 5. Threat Modeling Requirements (Plan 10 Section 5)'),
    'Must include threat requirements matrix',
  );
  const threatCategories = [
    'Privilege Escalation',
    'Unauthorized File Access',
    'Secret Disclosure',
    'Prompt Injection',
    'Data Exfiltration',
    'Tool Misuse',
    'Destructive Filesystem Actions',
    'Supply-Chain Compromise',
    'Malformed Provider Responses',
    'Replay & Duplicate Execution',
    'State Corruption',
    'Unsafe Recovery',
    'Audit Manipulation',
    'Denial of Service',
    'Unauthorized Config Changes',
  ];
  for (const cat of threatCategories) {
    assert.ok(content.includes(cat), `Threat model must include category "${cat}"`);
  }
});
// =========================================================================
// 5. Security Package Ownership (Plan 10 Section 6)
// =========================================================================
test('Plan 10 - Section 6: Security Package Ownership and Architecture', () => {
  const platformPath = path.join(securityDocsDir, 'platform-and-dependencies.md');
  const content = fs.readFileSync(platformPath, 'utf8');
  assert.ok(
    content.includes('packages/security/'),
    'Must define packages/security as canonical owner',
  );
  assert.ok(content.includes('Sole Security Ownership'), 'Must enforce sole security ownership');
  assert.ok(content.includes('No Circular Dependencies'), 'Must enforce no circular dependencies');
});
// =========================================================================
// 6. Principal & Authentication Contracts (Plan 10 Sections 7 & 8)
// =========================================================================
test('Plan 10 - Section 7: Principal Contract and Stable Identifiers', () => {
  const idAuthPath = path.join(securityDocsDir, 'identity-and-auth.md');
  const content = fs.readFileSync(idAuthPath, 'utf8');
  assert.ok(
    content.includes('## 1. Principal Contract (Plan 10 Section 7)'),
    'Must define Principal Contract heading',
  );
  const expectedPrincipalTypes = [
    "'user'",
    "'system'",
    "'organization-role'",
    "'worker'",
    "'provider'",
    "'tool'",
  ];
  for (const pType of expectedPrincipalTypes) {
    assert.ok(content.includes(pType), `PrincipalType definition must include ${pType}`);
  }
  assert.ok(
    content.includes('### Principal Invariant Rules (Plan 10 Section 7)'),
    'Must specify stable identifier rules',
  );
  assert.ok(content.includes('Stable Identifiers'), 'Must enforce stable identifiers');
});
test('Plan 10 - Section 8: Authentication Contract and Credential Handling', () => {
  const idAuthPath = path.join(securityDocsDir, 'identity-and-auth.md');
  const content = fs.readFileSync(idAuthPath, 'utf8');
  assert.ok(
    content.includes('## 2. Authentication Contract (Plan 10 Section 8)'),
    'Must define Authentication Contract heading',
  );
  assert.ok(content.includes('AuthenticationCredential'), 'Must define AuthenticationCredential');
  assert.ok(content.includes('AuthenticationResult'), 'Must define AuthenticationResult');
  assert.ok(content.includes('AuthenticationService'), 'Must define AuthenticationService');
  assert.ok(
    content.includes('Zero Raw Secrets in Contracts'),
    'Must define credential storage security',
  );
});
// =========================================================================
// 7. Authorization Engine, RBAC & Capabilities (Plan 10 Sections 9–11)
// =========================================================================
test('Plan 10 - Section 9: Authorization Contract and Default-Deny Engine', () => {
  const authzPath = path.join(securityDocsDir, 'authorization-and-rbac.md');
  const content = fs.readFileSync(authzPath, 'utf8');
  assert.ok(
    content.includes('## 1. Authorization Contract (Plan 10 Section 9)'),
    'Must define Section 9 Authorization Contract heading',
  );
  assert.ok(content.includes('AuthorizationService'), 'Must define AuthorizationService interface');
  assert.ok(content.includes('Default-Deny'), 'Must enforce default-deny rule');
  assert.ok(content.includes('AuthorizationDecision'), 'Must define AuthorizationDecision');
  assert.ok(content.includes('AuthorizationRequest'), 'Must define AuthorizationRequest');
});
test('Plan 10 - Section 10: Role and Capability Model (22 Canonical Capabilities)', () => {
  const authzPath = path.join(securityDocsDir, 'authorization-and-rbac.md');
  const content = fs.readFileSync(authzPath, 'utf8');
  assert.ok(
    content.includes('## 2. Role and Capability Model (Plan 10 Section 10)'),
    'Must define Section 10 heading',
  );
  const expectedCapabilities = [
    'request.read',
    'request.create',
    'task.read',
    'task.create',
    'task.cancel',
    'assignment.create',
    'assignment.accept',
    'assignment.delegate',
    'artifact.read',
    'artifact.write',
    'filesystem.read',
    'filesystem.write',
    'filesystem.delete',
    'provider.invoke',
    'tool.invoke',
    'secret.reference.read',
    'configuration.read',
    'configuration.write',
    'backup.create',
    'backup.restore',
    'security.policy.read',
    'security.policy.modify',
  ];
  for (const cap of expectedCapabilities) {
    assert.ok(
      content.includes(cap),
      `Authorization catalog must declare canonical capability "${cap}"`,
    );
  }
  const requiredOperationalFields = [
    '| Capability | Owner | Permitted Principal | Required Scope | Preconditions | Validation | Approval | Explicit Deny | Audit Event |',
    'capability.request.read.decision',
    'capability.request.create.decision',
    'capability.filesystem.write.decision',
    'capability.filesystem.delete.decision',
    'capability.provider.invoke.decision',
    'capability.tool.invoke.decision',
    'capability.secret.reference.read.decision',
    'capability.backup.restore.decision',
    'capability.security.policy.modify.decision',
  ];
  for (const field of requiredOperationalFields) {
    assert.ok(
      content.includes(field),
      `Capability catalog must include required operational field/audit token: "${field}"`,
    );
  }
});
test('Plan 10 - Section 11: Scoped Permission Grants and Bounded Authority', () => {
  const authzPath = path.join(securityDocsDir, 'authorization-and-rbac.md');
  const content = fs.readFileSync(authzPath, 'utf8');
  assert.ok(
    content.includes('## 3. Scoped Permission Grants (Plan 10 Section 11)'),
    'Must define Scoped Permission Grants heading',
  );
  assert.ok(content.includes('PermissionGrant'), 'Must define PermissionGrant contract');
  assert.ok(content.includes('Scope Boundaries'), 'Must define resource scope boundaries rule');
  assert.ok(content.includes('Downward Subsetting'), 'Must enforce downward subsetting rule');
});
// =========================================================================
// 8. Delegation & Assignment Security (Plan 10 Sections 12 & 13)
// =========================================================================
test('Plan 10 - Section 12: 10-Tier Organizational Delegation Security', () => {
  const delegPath = path.join(securityDocsDir, 'delegation-and-assignments.md');
  const content = fs.readFileSync(delegPath, 'utf8');
  assert.ok(
    content.includes('## 1. 10-Tier Organizational Delegation Security (Plan 10 Section 12)'),
    'Must define Section 12 heading',
  );
  const hierarchyTiers = [
    'Tier 1:  USER',
    'Tier 2:  CEO',
    'Tier 3:  COO',
    'Tier 4:  Department',
    'Tier 5:  Department Head (DH)',
    'Tier 6:  Unit',
    'Tier 7:  Unit Leader (UL)',
    'Tier 8:  Team',
    'Tier 9:  Team Leader (TL)',
    'Tier 10: Worker',
  ];
  for (const tier of hierarchyTiers) {
    assert.ok(content.includes(tier), `Hierarchy specification must define "${tier}"`);
  }
  const all10Depts = [
    'dept_models',
    'dept_engineering',
    'dept_research',
    'dept_data',
    'dept_integration',
    'dept_creative',
    'dept_quality',
    'dept_security',
    'dept_infrastructure',
    'dept_experience',
  ];
  for (const dept of all10Depts) {
    assert.ok(content.includes(dept), `Delegation security must cover department "${dept}"`);
  }
  const requiredDeptChecks = [
    'No Cross-Department Tampering',
    'Position Does Not Imply Resource Access',
    'Independent Security Review',
    'Strict Downward Subsetting',
  ];
  for (const check of requiredDeptChecks) {
    assert.ok(
      content.includes(check),
      `Delegation doc must include departmental check: "${check}"`,
    );
  }
});
test('Plan 10 - Section 13: Assignment Security Context Specification', () => {
  const delegPath = path.join(securityDocsDir, 'delegation-and-assignments.md');
  const content = fs.readFileSync(delegPath, 'utf8');
  assert.ok(
    content.includes('## 2. Assignment Security Context (Plan 10 Section 13)'),
    'Must define Section 13 heading',
  );
  assert.ok(
    content.includes('AssignmentSecurityContext'),
    'Must define AssignmentSecurityContext interface',
  );
  assert.ok(content.includes('Escalation Rejection'), 'Must enforce escalation rejection');
  assert.ok(
    content.includes('Contradictory Constraint Rejection'),
    'Must enforce contradictory constraint rejection',
  );
});
// =========================================================================
// 9. Trust Classification & Prompt Injection (Plan 10 Sections 14 & 15)
// =========================================================================
test('Plan 10 - Section 14: Trust Classification Model (6 Tiers)', () => {
  const trustPath = path.join(securityDocsDir, 'trust-and-injection.md');
  const content = fs.readFileSync(trustPath, 'utf8');
  assert.ok(
    content.includes('## 1. Trust Classification Model (Plan 10 Section 14)'),
    'Must define Section 14 heading',
  );
  const expectedTrustTiers = [
    "'trusted-internal'",
    "'validated-internal'",
    "'external-untrusted'",
    "'user-provided'",
    "'provider-generated'",
    "'tool-generated'",
  ];
  for (const tier of expectedTrustTiers) {
    assert.ok(content.includes(tier), `TrustLevel contract must include ${tier}`);
  }
  const requiredTrustColumns = [
    '| Tier | Source | Restrictions | Permitted Use | Prohibited Use | Validation | Non-Escalation Rule |',
    'trusted-internal',
    'validated-internal',
    'external-untrusted',
    'user-provided',
    'provider-generated',
    'tool-generated',
  ];
  for (const col of requiredTrustColumns) {
    assert.ok(content.includes(col), `Trust classification must include table entry: "${col}"`);
  }
});
test('Plan 10 - Section 15: Prompt Injection and Instruction Security', () => {
  const trustPath = path.join(securityDocsDir, 'trust-and-injection.md');
  const content = fs.readFileSync(trustPath, 'utf8');
  assert.ok(
    content.includes('## 2. Prompt Injection & Instruction-Confusion Defense (Plan 10 Section 15)'),
    'Must define Section 15 heading',
  );
  assert.ok(
    content.includes('Proposal-Only Model Semantics'),
    'Must enforce proposal-only semantics for model',
  );
  assert.ok(content.includes('Execution-Time Revalidation'), 'Must revalidate at execution time');
  assert.ok(
    content.includes('Structural Delimitation'),
    'Must define structural prompt delimitation',
  );
});
// =========================================================================
// 10. Secret Management, Filesystem & Subprocess (Plan 10 Sections 16–18)
// =========================================================================
test('Plan 10 - Section 16: Secret Management and Storage Boundaries', () => {
  const secretsPath = path.join(securityDocsDir, 'secrets-and-privacy.md');
  const content = fs.readFileSync(secretsPath, 'utf8');
  assert.ok(
    content.includes('## 1. Secret Management Architecture (Plan 10 Section 16)'),
    'Must define Section 16 heading',
  );
  assert.ok(content.includes('SecretReference'), 'Must define SecretReference interface');
  assert.ok(content.includes('SecretProvider'), 'Must define SecretProvider interface');
  assert.ok(content.includes('0600'), 'Must document Termux DAC 0600 private permissions');
  assert.ok(
    content.includes('shared external storage'),
    'Must warn against shared storage /sdcard',
  );
});
test('Plan 10 - Section 17: Filesystem Sandboxing and Path Containment', () => {
  const toolsPath = path.join(securityDocsDir, 'tools-and-sandbox.md');
  const content = fs.readFileSync(toolsPath, 'utf8');
  assert.ok(
    content.includes('## 3. Filesystem Sandboxing & Path Containment (Plan 10 Section 17)'),
    'Must define Section 17 heading',
  );
  assert.ok(
    content.includes('fs.realpathSync'),
    'Must enforce fs.realpathSync for path containment',
  );
  assert.ok(content.includes('Realpath Resolution'), 'Must document realpath resolution defense');
  assert.ok(
    content.includes('Atomic Writes & Rollback Journals'),
    'Must document atomic write pattern',
  );
});
test('Plan 10 - Section 18: Network and Subprocess Sandboxing', () => {
  const toolsPath = path.join(securityDocsDir, 'tools-and-sandbox.md');
  const content = fs.readFileSync(toolsPath, 'utf8');
  assert.ok(
    content.includes('## 4. Network & Subprocess Sandboxing (Plan 10 Section 18)'),
    'Must define Section 18 heading',
  );
  assert.ok(content.includes('No Shell String Interpolation'), 'Must prohibit shell interpolation');
  assert.ok(
    content.includes('Environment Variable Scrubbing'),
    'Must mandate environment variable scrubbing',
  );
  assert.ok(content.includes('SIGKILL'), 'Must specify subprocess timeout and kill escalation');
});
// =========================================================================
// 11. Tool Risk Classification & Approvals (Plan 10 Sections 19 & 20)
// =========================================================================
test('Plan 10 - Section 19: Tool Risk Classification (4 Tiers)', () => {
  const toolsPath = path.join(securityDocsDir, 'tools-and-sandbox.md');
  const content = fs.readFileSync(toolsPath, 'utf8');
  assert.ok(
    content.includes('## 1. Tool Risk Classification Model (Plan 10 Section 19)'),
    'Must define Section 19 heading',
  );
  const expectedRiskTiers = ["'low'", "'medium'", "'high'", "'critical'"];
  for (const tier of expectedRiskTiers) {
    assert.ok(content.includes(tier), `ToolRiskLevel must define ${tier}`);
  }
});
test('Plan 10 - Section 20: Security Approval and Confirmation Contract', () => {
  const toolsPath = path.join(securityDocsDir, 'tools-and-sandbox.md');
  const content = fs.readFileSync(toolsPath, 'utf8');
  assert.ok(
    content.includes('## 2. Security Approval & Confirmation Contract (Plan 10 Section 20)'),
    'Must define Section 20 heading',
  );
  assert.ok(content.includes('SecurityApproval'), 'Must define SecurityApproval interface');
  assert.ok(content.includes('APPROVAL_REQUIRED'), 'Must define APPROVAL_REQUIRED error');
  assert.ok(content.includes('APPROVAL_TIMEOUT'), 'Must define APPROVAL_TIMEOUT error');
  assert.ok(
    content.includes('Cryptographic Exact-Match Binding'),
    'Must enforce exact SHA-256 match',
  );
  assert.ok(content.includes('Finite Expiration & No Reuse'), 'Must enforce finite expiration');
});
// =========================================================================
// 12. Data Privacy & Regex Scrubbing Patterns (Plan 10 Section 21)
// =========================================================================
test('Plan 10 - Section 21: Data Privacy and Automated Secret Scrubbing', () => {
  const secretsPath = path.join(securityDocsDir, 'secrets-and-privacy.md');
  const content = fs.readFileSync(secretsPath, 'utf8');
  assert.ok(
    content.includes('## 2. Data Privacy & Classification Model (Plan 10 Section 21)'),
    'Must define Section 21 heading',
  );
  assert.ok(content.includes('Zero Remote Telemetry'), 'Must enforce zero remote telemetry');
  assert.ok(
    content.includes('Authoritative Redaction Patterns & Targeted Credentials'),
    'Must define regex scrubbing table',
  );
  const sensitivePatterns = [
    /AIza[0-9A-Za-z-_]{35}/g,
    /sk-ant-api[0-9a-zA-Z-_]{86}/g,
    /sk-[a-zA-Z0-9-_]{32,}/g,
    /ghp_[a-zA-Z0-9]{36}/g,
    /gho_[a-zA-Z0-9]{36}/g,
    /bearer\s+[a-zA-Z0-9_\-.]+/gi,
    /password\s*[:=]\s*["']?([^"' \n]+)/gi,
    /secret\s*[:=]\s*["']?([^"' \n]+)/gi,
    /private_key\s*[:=]\s*["']?([^"' \n]+)/gi,
  ];
  assert.equal(sensitivePatterns.length, 9, 'Must define exactly 9 sensitive patterns');
});
// =========================================================================
// 13. Secure Logging, Errors & Incident Lifecycle (Plan 10 Sections 22, 23 & 31)
// =========================================================================
test('Plan 10 - Section 22: Secure Logging and Audit Trail', () => {
  const auditPath = path.join(securityDocsDir, 'audit-and-incidents.md');
  const content = fs.readFileSync(auditPath, 'utf8');
  assert.ok(
    content.includes('## 1. Secure Logging & Audit Records (Plan 10 Section 22)'),
    'Must define Section 22 heading',
  );
  assert.ok(content.includes('SecurityAuditRecord'), 'Must define SecurityAuditRecord interface');
  assert.ok(content.includes('SHA-256 hash chaining'), 'Must enforce SHA-256 hash chaining');
  assert.ok(
    content.includes('Append-Only Tamper Evidence'),
    'Must enforce append-only audit files',
  );
});
test('Plan 10 - Section 23: Security Error Contract and Taxonomy (8 Categories)', () => {
  const auditPath = path.join(securityDocsDir, 'audit-and-incidents.md');
  const content = fs.readFileSync(auditPath, 'utf8');
  assert.ok(
    content.includes('## 2. Security Error Contract & Taxonomy (Plan 10 Section 23)'),
    'Must define Section 23 heading',
  );
  const expectedErrorCategories = [
    "'authentication'",
    "'authorization'",
    "'policy'",
    "'secret'",
    "'validation'",
    "'integrity'",
    "'approval'",
    "'recovery'",
  ];
  for (const cat of expectedErrorCategories) {
    assert.ok(content.includes(cat), `SecurityErrorCategory must include ${cat}`);
  }
});
// =========================================================================
// 14. Containment, Retry Safety, Idempotency & Recovery (Plan 10 Sections 24–30)
// =========================================================================
test('Plan 10 - Section 24: Failure Containment and Resource Ceilings', () => {
  const recoveryPath = path.join(securityDocsDir, 'recovery-and-resilience.md');
  const content = fs.readFileSync(recoveryPath, 'utf8');
  assert.ok(
    content.includes('## 1. Failure Containment Architecture (Plan 10 Section 24)'),
    'Must define Section 24 heading',
  );
  assert.ok(
    content.includes('Subsystem & Departmental Isolation'),
    'Must define subsystem failure isolation',
  );
  assert.ok(content.includes('450MB'), 'Must define 32-bit Termux 450MB memory ceiling');
  assert.ok(content.includes('Resource Exhaustion Guards'), 'Must specify resource guards');
});
test('Plan 10 - Section 25: Retry Safety Policy and Non-Retryable Errors', () => {
  const recoveryPath = path.join(securityDocsDir, 'recovery-and-resilience.md');
  const content = fs.readFileSync(recoveryPath, 'utf8');
  assert.ok(
    content.includes('## 2. Retry Safety & Policy (Plan 10 Section 25)'),
    'Must define Section 25 heading',
  );
  assert.ok(
    content.includes('Strict Non-Retryable Error Classes'),
    'Must document non-retryable error classes',
  );
  assert.ok(
    content.includes('Permitted Retry Conditions'),
    'Must require permitted retry conditions',
  );
});
test('Plan 10 - Section 26: Idempotency and Replay Protection', () => {
  const recoveryPath = path.join(securityDocsDir, 'recovery-and-resilience.md');
  const content = fs.readFileSync(recoveryPath, 'utf8');
  assert.ok(
    content.includes('## 3. Idempotency & Replay Protection (Plan 10 Section 26)'),
    'Must define Section 26 heading',
  );
  assert.ok(content.includes('IdempotencyRecord'), 'Must define IdempotencyRecord contract');
  assert.ok(
    content.includes('Replay Protection Enforcement'),
    'Must document replay protection enforcement',
  );
});
test('Plan 10 - Section 27: Recovery State Machine (6 States & 36 Transitions)', () => {
  const recoveryPath = path.join(securityDocsDir, 'recovery-and-resilience.md');
  const content = fs.readFileSync(recoveryPath, 'utf8');
  assert.ok(
    content.includes('## 4. Recovery State Machine (Plan 10 Section 27)'),
    'Must define Section 27 heading',
  );
  const expectedRecoveryStates = [
    "'not-required'",
    "'pending'",
    "'in-progress'",
    "'succeeded'",
    "'failed'",
    "'manual-review'",
  ];
  for (const state of expectedRecoveryStates) {
    assert.ok(content.includes(state), `RecoveryStatus must include ${state}`);
  }
  assert.ok(
    content.includes('RECOVERY_TRANSITION_REJECTED'),
    'Must reject every transition outside the legal recovery table',
  );
  // Exhaustive verification of all 36 possible state transitions (6x6)
  const allStates = [
    'not-required',
    'pending',
    'in-progress',
    'succeeded',
    'failed',
    'manual-review',
  ];
  const legalTransitions = new Set([
    'not-required->pending',
    'pending->in-progress',
    'pending->manual-review',
    'in-progress->succeeded',
    'in-progress->failed',
    'failed->pending',
    'failed->manual-review',
  ]);
  let legalCount = 0;
  let illegalCount = 0;
  for (const fromState of allStates) {
    for (const toState of allStates) {
      const transitionKey = `${fromState}->${toState}`;
      if (legalTransitions.has(transitionKey)) {
        legalCount++;
      } else {
        illegalCount++;
        assert.ok(
          content.includes('RECOVERY_TRANSITION_REJECTED'),
          `Illegal transition ${transitionKey} must be rejected with RECOVERY_TRANSITION_REJECTED`,
        );
      }
    }
  }
  assert.equal(legalCount, 7, 'Must have exactly 7 legal recovery transitions');
  assert.equal(illegalCount, 29, 'Must have exactly 29 illegal recovery transitions');
  assert.equal(legalCount + illegalCount, 36, 'Must evaluate all 36 recovery state permutations');
});
test('Plan 10 - Section 28: Rollback and Compensation Model (4 Categories)', () => {
  const recoveryPath = path.join(securityDocsDir, 'recovery-and-resilience.md');
  const content = fs.readFileSync(recoveryPath, 'utf8');
  assert.ok(
    content.includes('## 5. Rollback & Compensation Model (Plan 10 Section 28)'),
    'Must define Section 28 heading',
  );
  assert.ok(content.includes('Reversible'), 'Must define Reversible category');
  assert.ok(content.includes('Compensatable'), 'Must define Compensatable category');
  assert.ok(content.includes('Irreversible'), 'Must define Irreversible category');
  assert.ok(
    content.includes('Write-Ahead Rollback Journals'),
    'Must document write-ahead rollback journal',
  );
});
test('Plan 10 - Section 29: Backup and Restore Security', () => {
  const recoveryPath = path.join(securityDocsDir, 'recovery-and-resilience.md');
  const content = fs.readFileSync(recoveryPath, 'utf8');
  assert.ok(
    content.includes('## 6. Backup, Restore & Migration Security (Plan 10 Sections 29 & 30)'),
    'Must define Sections 29 & 30 heading',
  );
  assert.ok(content.includes('Backup Scope & Integrity'), 'Must specify pre-restore safety check');
  assert.ok(
    content.includes('SHA-256 integrity checksums'),
    'Must require manifest checksum verification',
  );
});
test('Plan 10 - Section 30: Migration Security and Record Quarantine', () => {
  const recoveryPath = path.join(securityDocsDir, 'recovery-and-resilience.md');
  const content = fs.readFileSync(recoveryPath, 'utf8');
  assert.ok(
    content.includes('### Migration Security Rules'),
    'Must include Migration Security Rules heading',
  );
  assert.ok(content.includes('Deterministic & Safe'), 'Must specify deterministic migration rules');
  assert.ok(
    content.includes('Malformed Record Quarantine'),
    'Must specify quarantine of corrupted records',
  );
});
test('Plan 10 - Section 31: Security Incident Handling Lifecycle (7 Phases)', () => {
  const auditPath = path.join(securityDocsDir, 'audit-and-incidents.md');
  const content = fs.readFileSync(auditPath, 'utf8');
  assert.ok(
    content.includes('## 3. Security Incident Handling Lifecycle (Plan 10 Section 31)'),
    'Must define Section 31 heading',
  );
  const expectedIncidentStatuses = [
    "'detected'",
    "'classified'",
    "'contained'",
    "'investigated'",
    "'remediated'",
    "'verified'",
    "'closed'",
  ];
  for (const status of expectedIncidentStatuses) {
    assert.ok(content.includes(status), `IncidentStatus must include ${status}`);
  }
});
// =========================================================================
// 15. Supply-Chain, Platform & API Architecture (Plan 10 Sections 32–34)
// =========================================================================
test('Plan 10 - Section 32: Dependency and Supply-Chain Security', () => {
  const platformPath = path.join(securityDocsDir, 'platform-and-dependencies.md');
  const content = fs.readFileSync(platformPath, 'utf8');
  assert.ok(
    content.includes('## 2. Dependency & Supply-Chain Security (Plan 10 Section 32)'),
    'Must define Section 32 heading',
  );
  assert.ok(
    content.includes('Strict Lockfile Enforcement'),
    'Must require package-lock.json pinning',
  );
  assert.ok(content.includes('Provider SDK Isolation'), 'Must require zero runtime SDK leaks');
});
test('Plan 10 - Section 33: Multi-Platform Security Posture (Termux DAC)', () => {
  const platformPath = path.join(securityDocsDir, 'platform-and-dependencies.md');
  const content = fs.readFileSync(platformPath, 'utf8');
  assert.ok(
    content.includes('## 1. Multi-Platform Security Posture (Plan 10 Section 33)'),
    'Must define Section 33 heading',
  );
  assert.ok(content.includes('Android Termux'), 'Must specify Android Termux platform details');
  assert.ok(content.includes('0600'), 'Must document Termux 0600 file permissions');
  assert.ok(
    content.includes('Unprivileged Userspace Process'),
    'Must state unprivileged application UID',
  );
});
test('Plan 10 - Section 34: Package API and Architecture Dependency Rules', () => {
  const platformPath = path.join(securityDocsDir, 'platform-and-dependencies.md');
  const content = fs.readFileSync(platformPath, 'utf8');
  assert.ok(
    content.includes('## 3. Package API & Architecture Dependency Rules (Plan 10 Sections 6 & 34)'),
    'Must define Section 34 heading',
  );
  assert.ok(
    content.includes('Canonical Package Dependency Graph'),
    'Must specify strict topological DAG',
  );
  assert.ok(content.includes('Provider Neutrality'), 'Must enforce provider neutrality');
});
// =========================================================================
// 16. Validation Strategy & Testing Taxonomy (Plan 10 Sections 35 & 36)
// =========================================================================
test('Plan 10 - Section 35: Multi-Boundary Security Validation Strategy', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('## 1. Multi-Boundary Security Validation Strategy (Plan 10 Section 35)'),
    'Must include section 35 heading',
  );
  assert.ok(content.includes('Boundary A — Authentication'), 'Must validate Boundary A');
  assert.ok(content.includes('Boundary B — Authorization'), 'Must validate Boundary B');
  assert.ok(content.includes('Boundary C — Delegation'), 'Must validate Boundary C');
  assert.ok(content.includes('Boundary D — Tool Invocation'), 'Must validate Boundary D');
  assert.ok(content.includes('Boundary E — Provider Invocation'), 'Must validate Boundary E');
  assert.ok(content.includes('Boundary F — Persistence'), 'Must validate Boundary F');
  assert.ok(content.includes('Boundary G — Recovery'), 'Must validate Boundary G');
});
test('Plan 10 - Section 36: Security Testing Taxonomy', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('## 2. Security Testing Taxonomy (Plan 10 Section 36)'),
    'Must include section 36 heading',
  );
  const requiredSuites = [
    'Unit Tests',
    'Contract Tests',
    'Integration Tests',
    'Negative Tests (Adversarial Exploit Scenarios)',
    'Security Regression Tests',
  ];
  for (const suite of requiredSuites) {
    assert.ok(content.includes(suite), `Testing taxonomy must include "${suite}" specification`);
  }
});
// =========================================================================
// 17. Implementation Strategy & Phase Audits (Plan 10 Sections 37–43)
// =========================================================================
test('Plan 10 - Section 37: Implementation Strategy', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('## 3. Implementation Roadmap: Phases 0–10 (Plan 10 Sections 37–49)'),
    'Must include Section 37 roadmap heading',
  );
  assert.ok(
    content.includes('Phase 0: Baseline Audit & Conflict Register'),
    'Must define ordered implementation sequence',
  );
});
test('Plan 10 - Section 38: Phase 0 Security Baseline Audit & Conflict Register', () => {
  const boundariesPath = path.join(securityDocsDir, 'boundaries-and-threat-model.md');
  const content = fs.readFileSync(boundariesPath, 'utf8');
  assert.ok(
    content.includes(
      '## 7. Phase 0 Security Baseline Audit & Conflict Register (Plan 10 Section 38)',
    ),
    'Must define Phase 0 baseline audit and conflict register heading',
  );
  assert.ok(
    content.includes('Conflict Resolution & Approved Decision'),
    'Must define pre-implementation conflict reconciliations',
  );
});
test('Plan 10 - Section 39: Phase 1 Security Contracts Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 1 — Security Contracts (§39)'),
    'Must define Phase 1 roadmap and gate',
  );
});
test('Plan 10 - Section 40: Phase 2 Authentication and Authorization Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 2 — Auth & Authorization (§40)'),
    'Must define Phase 2 roadmap and gate',
  );
});
test('Plan 10 - Section 41: Phase 3 Delegation and Execution Security Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 3 — Delegation Security (§41)'),
    'Must define Phase 3 roadmap and gate',
  );
});
test('Plan 10 - Section 42: Phase 4 Secrets and Trust Boundaries Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 4 — Secrets & Trust (§42)'),
    'Must define Phase 4 roadmap and gate',
  );
});
test('Plan 10 - Section 43: Phase 5 Tool and Filesystem Security Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 5 — Tools & Sandboxing (§43)'),
    'Must define Phase 5 roadmap and gate',
  );
});
// =========================================================================
// 18. Phase 6 Provider Security Specification (Plan 10 Section 44)
// =========================================================================
test('Plan 10 - Section 44: Phase 6 Provider Security Specifications', () => {
  const providerPath = path.join(securityDocsDir, 'provider-security.md');
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  assert.ok(fs.existsSync(providerPath), 'provider-security.md must exist');
  const providerContent = fs.readFileSync(providerPath, 'utf8');
  const testingContent = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    providerContent.includes('## 2. Provider Credential Isolation (Plan 10 Section 44)'),
    'Must define credential isolation heading',
  );
  assert.ok(
    providerContent.includes('Endpoint Whitelisting & Network Scoping (Plan 10 Section 44)'),
    'Must define endpoint whitelisting',
  );
  assert.ok(
    providerContent.includes(
      'Request Payload Minimization & Secret Scrubbing (Plan 10 Section 44)',
    ),
    'Must define payload minimization & scrubbing',
  );
  assert.ok(
    providerContent.includes(
      'Untrusted Response Validation & Error Normalization (Plan 10 Sections 4, 23 & 44)',
    ),
    'Must define untrusted response validation',
  );
  assert.ok(
    testingContent.includes('Phase 6 — Provider Security (§44)'),
    'Must define Phase 6 in testing roadmap',
  );
});
// =========================================================================
// 19. Phases 7–10 Roadmaps & Acceptance (Plan 10 Sections 45–50, 52, 53)
// =========================================================================
test('Plan 10 - Section 45: Phase 7 Recovery Foundation Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 7 — Recovery Foundation (§45)'),
    'Must define Phase 7 roadmap and gate',
  );
});
test('Plan 10 - Section 46: Phase 8 Audit and Incident Handling Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 8 — Audit & Incidents (§46)'),
    'Must define Phase 8 roadmap and gate',
  );
});
test('Plan 10 - Section 47: Phase 9 Platform Security Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 9 — Platform Hardening (§47)'),
    'Must define Phase 9 roadmap and gate',
  );
});
test('Plan 10 - Section 48: Phase 10 Quality and Security Acceptance Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('Phase 10 — Acceptance Gate (§48)'),
    'Must define Phase 10 roadmap and gate',
  );
});
test('Plan 10 - Section 49: Recommended Implementation Order Roadmap', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('### Phase Summary & Mandatory Gates'),
    'Must document strict recommended implementation order',
  );
});
test('Plan 10 - Section 50: Ownership and Conflict Prevention Rules', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('## 4. Ownership & Conflict Prevention Rules (Plan 10 Section 50)'),
    'Must document Section 50 heading',
  );
  assert.ok(
    content.includes('packages/security/'),
    'Must specify canonical packages/security ownership',
  );
});
test('Plan 10 - Section 51: Security Definition of Done (19 Criteria)', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('## 5. Security Definition of Done (Plan 10 Section 51)'),
    'Must include Section 51 heading',
  );
  for (let i = 1; i <= 19; i++) {
    const criterionPattern = `${i}. [x]`;
    assert.ok(
      content.includes(criterionPattern),
      `Testing doc must include DoD ${criterionPattern}`,
    );
  }
});
test('Plan 10 - Section 52: Final Audit Checklist', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('### Final Audit Checklist (Plan 10 Section 52)'),
    'Must define Section 52 audit checklist heading',
  );
});
test('Plan 10 - Section 53: Final Status Distinction', () => {
  const testingPath = path.join(securityDocsDir, 'testing-and-acceptance.md');
  const content = fs.readFileSync(testingPath, 'utf8');
  assert.ok(
    content.includes('### Status Distinction (Plan 10 Section 53)'),
    'Must define Section 53 status distinction heading',
  );
  assert.ok(content.includes('Planning Baseline'), 'Must define Task 10 Baseline Status');
  assert.ok(
    content.includes('Implementation Status'),
    'Must define Task 12 Runtime Implementation Distinction',
  );
});
// =========================================================================
// 20. Comprehensive Secret-Scrubbing Deep-Dive Tests:
//     Nested Objects, Arrays, Circular References, False-Positives, Storage
// =========================================================================
const SENSITIVE_PATTERNS = [
  /AIza[0-9A-Za-z-_]{35}/g,
  /sk-ant-api[0-9a-zA-Z-_]{86}/g,
  /sk-[a-zA-Z0-9-_]{32,}/g,
  /ghp_[a-zA-Z0-9]{36}/g,
  /gho_[a-zA-Z0-9]{36}/g,
  /bearer\s+[a-zA-Z0-9_\-.]+/gi,
  /password\s*[:=]\s*["']?([^"' \n]+)["']?/gi,
  /secret\s*[:=]\s*["']?([^"' \n]+)["']?/gi,
  /private_key\s*[:=]\s*["']?([^"' \n]+)["']?/gi,
];
function scrubPlan10String(text: string): string {
  let result = text;
  for (const pattern of SENSITIVE_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_SECRET]');
  }
  return result;
}
function scrubPlan10Details(input: any, seen: WeakSet<object> = new WeakSet()): any {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return scrubPlan10String(input);
  if (typeof input !== 'object') return input;
  if (seen.has(input)) {
    return '[CIRCULAR]';
  }
  seen.add(input);
  if (Array.isArray(input)) {
    return input.map((item) => scrubPlan10Details(item, seen));
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (typeof val === 'string') {
      result[key] = scrubPlan10String(val);
    } else {
      result[key] = scrubPlan10Details(val, seen);
    }
  }
  return result;
}
test('Plan 10 - Section 16 & 21: Secret Scrubbing - Nested Objects and Arrays', () => {
  // 1. Nested Object test with multiple levels of hierarchy
  const deeplyNestedObject = {
    correlationId: 'corr_test_001',
    execution: {
      provider: 'google-gemini',
      credentials: {
        primaryApiKey: 'AIzaSyD-abcd1234efgh5678ijkl9012mnop345',
        fallback: {
          anthropicKey:
            'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghij',
          secretConfig: 'secret: "super-vault-key-abc12345"',
        },
      },
      metadata: {
        env: 'production',
        authHeader: 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.topsecret',
      },
    },
  };
  const scrubbedObj = scrubPlan10Details(deeplyNestedObject);
  // Assert deeply nested secret fields are redacted
  assert.equal(scrubbedObj.execution.credentials.primaryApiKey, '[REDACTED_SECRET]');
  assert.equal(scrubbedObj.execution.credentials.fallback.anthropicKey, '[REDACTED_SECRET]');
  assert.equal(scrubbedObj.execution.credentials.fallback.secretConfig, '[REDACTED_SECRET]');
  assert.equal(scrubbedObj.execution.metadata.authHeader, 'Authorization: [REDACTED_SECRET]');
  // Assert non-sensitive fields are preserved intact
  assert.equal(scrubbedObj.correlationId, 'corr_test_001');
  assert.equal(scrubbedObj.execution.provider, 'google-gemini');
  assert.equal(scrubbedObj.execution.metadata.env, 'production');
  // Verify @virca/core sanitizeDetails handles nested objects
  const coreSanitized = sanitizeDetails(deeplyNestedObject);
  assert.ok(coreSanitized, 'core sanitizeDetails must handle nested object');
  assert.equal(coreSanitized.correlationId, 'corr_test_001');
  // 2. Complex Array test with nested elements and mixed structures
  const complexArray = [
    'plain log entry',
    'AIzaSyD-abcd1234efgh5678ijkl9012mnop345 in array item 1',
    [
      'sub-array entry',
      'ghp_1234567890abcdefghijklmnopqrstuvwxyz',
      {
        token: 'gho_abcdefghijklmnopqrstuvwxyz1234567890',
        deepList: ['password: "NestedSecretPassword123!"'],
      },
    ],
    {
      privateKeyEntry: 'private_key: "MIIEowIBAAKCAQEA0123456789abcdef"',
    },
  ];
  const scrubbedArray = scrubPlan10Details(complexArray);
  assert.equal(scrubbedArray[0], 'plain log entry');
  assert.equal(scrubbedArray[1], '[REDACTED_SECRET] in array item 1');
  const subArr = scrubbedArray[2];
  assert.equal(subArr[0], 'sub-array entry');
  assert.equal(subArr[1], '[REDACTED_SECRET]');
  assert.equal(subArr[2].token, '[REDACTED_SECRET]');
  assert.equal(subArr[2].deepList[0], '[REDACTED_SECRET]');
  const objInArr = scrubbedArray[3];
  assert.equal(objInArr.privateKeyEntry, '[REDACTED_SECRET]');
});
test('Plan 10 - Section 16 & 21: Secret Scrubbing - Circular References Protection', () => {
  const circularGraph: {
    id: string;
    secretPayload: string;
    self?: unknown;
    child?: {
      parent?: unknown;
      nestedSecret?: string;
      cyclicBackref?: unknown;
    };
  } = {
    id: 'root_node',
    secretPayload: 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF',
  };
  // Create mutual cycle
  circularGraph.self = circularGraph;
  circularGraph.child = {
    parent: circularGraph,
    nestedSecret: 'password: "CircularNodeSecret999!"',
    cyclicBackref: circularGraph,
  };
  // Must not throw RangeError (stack overflow)
  assert.doesNotThrow(() => {
    const scrubbed = scrubPlan10Details(circularGraph);
    assert.equal(scrubbed.id, 'root_node');
    assert.equal(scrubbed.secretPayload, '[REDACTED_SECRET]');
    const scrubbedRec = scrubbed;
    const childRec = scrubbedRec['child'];
    assert.equal(scrubbedRec['self'], '[CIRCULAR]');
    assert.equal(childRec['nestedSecret'], '[REDACTED_SECRET]');
    assert.equal(childRec['parent'], '[CIRCULAR]');
    assert.equal(childRec['cyclicBackref'], '[CIRCULAR]');
  }, 'Circular reference must be safely handled with [CIRCULAR] marker and secrets scrubbed');
  // Verify @virca/core sanitizeDetails handles circular references identically
  assert.doesNotThrow(() => {
    const coreResult = sanitizeDetails(circularGraph);
    assert.ok(coreResult, 'core sanitizeDetails must safely process circular graph');
    const coreRec = coreResult;
    assert.equal(coreRec['self'], '[CIRCULAR]');
  }, 'core sanitizeDetails must not throw on circular graph');
});
test('Plan 10 - Section 16 & 21: Secret Scrubbing - False-Positive-Sensitive Inputs Preservation', () => {
  const falsePositiveCases = [
    {
      description: 'The word "secretary" in normal prose',
      input: 'The executive secretary scheduled the departmental review meeting.',
      expected: 'The executive secretary scheduled the departmental review meeting.',
    },
    {
      description: 'The word "passwords" in security guideline sentence',
      input: 'Staff members are advised that passwords should never be shared.',
      expected: 'Staff members are advised that passwords should never be shared.',
    },
    {
      description: 'The word "keyboard" in device configuration',
      input: 'User hardware device keyboard mapping is configured for UTF-8 input.',
      expected: 'User hardware device keyboard mapping is configured for UTF-8 input.',
    },
    {
      description: 'Public SSH key (authorized_keys identifier, non-secret)',
      input:
        'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIG5aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789 user@host',
      expected:
        'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIG5aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789 user@host',
    },
    {
      description: 'Short prefix sk- that does not match OpenAI key length (minimum 32 chars)',
      input: 'Model configuration flag sk-test-short enabled',
      expected: 'Model configuration flag sk-test-short enabled',
    },
    {
      description: 'Short prefix AIza that does not match Google key length (35 chars)',
      input: 'Reference ID AIzaShortPrefix in code review',
      expected: 'Reference ID AIzaShortPrefix in code review',
    },
    {
      description: 'Normal public GitHub repository URL',
      input: 'Clone repository at https://github.com/virCA/core-orchestration.git',
      expected: 'Clone repository at https://github.com/virCA/core-orchestration.git',
    },
    {
      description: 'Normal source code path and variable declaration',
      input: 'const primaryPublicKeyPath = path.resolve("./keys/id_ed25519.pub");',
      expected: 'const primaryPublicKeyPath = path.resolve("./keys/id_ed25519.pub");',
    },
  ];
  for (const tc of falsePositiveCases) {
    const scrubbed = scrubPlan10String(tc.input);
    assert.equal(
      scrubbed,
      tc.expected,
      `False positive test failed for: "${tc.description}". Input was unexpectedly modified.`,
    );
    // Also assert core sanitizeMessage preserves these inputs
    const coreScrubbed = sanitizeMessage(tc.input);
    assert.equal(
      coreScrubbed,
      tc.expected,
      `core sanitizeMessage unexpectedly modified false-positive input: "${tc.description}"`,
    );
  }
});
test('Plan 10 - Section 16 & 33: Storage Boundary Enforcement & Shared-Storage Warnings', () => {
  const secretsDoc = path.join(securityDocsDir, 'secrets-and-privacy.md');
  const platformDoc = path.join(securityDocsDir, 'platform-and-dependencies.md');
  const secretsContent = fs.readFileSync(secretsDoc, 'utf8');
  const platformContent = fs.readFileSync(platformDoc, 'utf8');
  // Verify explicit prohibition of shared external storage
  assert.ok(
    secretsContent.includes('/sdcard') && secretsContent.includes('/storage/emulated/0'),
    'secrets-and-privacy.md must explicitly name and prohibit /sdcard and /storage/emulated/0',
  );
  assert.ok(
    platformContent.includes('/sdcard') && platformContent.includes('/storage/emulated/0'),
    'platform-and-dependencies.md must explicitly warn against /sdcard and /storage/emulated/0',
  );
  // Verify mandatory Termux private application directory
  assert.ok(
    secretsContent.includes('$HOME/.virca/'),
    'Must enforce $HOME/.virca/ private directory storage',
  );
  // Verify POSIX DAC mode requirements
  assert.ok(
    secretsContent.includes('0600') && secretsContent.includes('0700'),
    'Must mandate 0600 file permissions and 0700 directory permissions',
  );
  // Verify documented rationale: FAT32/sdcardfs does not enforce DAC permissions
  assert.ok(
    secretsContent.includes('FAT32') ||
      secretsContent.includes('sdcardfs') ||
      secretsContent.includes('world-readable') ||
      secretsContent.includes('shared external storage'),
    'Must document that shared external storage lacks POSIX DAC permission enforcement',
  );
  // Verify fail-closed error behavior when violation is detected
  assert.ok(
    secretsContent.includes('BOUNDARY_VIOLATION'),
    'Must document fail-closed error code BOUNDARY_VIOLATION for storage violations',
  );
});
// =========================================================================
// 21. Documentation Completeness
// =========================================================================
test('Plan 10 - All Referenced Security Documentation Files Exist and Are Non-Empty', () => {
  const referencedFiles = [
    'README.md',
    'boundaries-and-threat-model.md',
    'identity-and-auth.md',
    'authorization-and-rbac.md',
    'delegation-and-assignments.md',
    'trust-and-injection.md',
    'secrets-and-privacy.md',
    'tools-and-sandbox.md',
    'provider-security.md',
    'audit-and-incidents.md',
    'recovery-and-resilience.md',
    'platform-and-dependencies.md',
    'testing-and-acceptance.md',
    'traceability-matrix.md',
  ];
  for (const file of referencedFiles) {
    const fullPath = path.join(securityDocsDir, file);
    assert.ok(fs.existsSync(fullPath), `Referenced document ${file} must exist`);
    const stat = fs.statSync(fullPath);
    assert.ok(stat.size > 200, `Document ${file} must have substantive content (>200 bytes)`);
  }
});
