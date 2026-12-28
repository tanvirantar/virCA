/**
 * virCA Canonical Identity & ID Generation
 */
import { randomUUID } from 'node:crypto';
/**
 * 18 Canonical Entity Identifier Prefixes across virCA.
 */
export const CANONICAL_PREFIXES = [
    'req', // User Request submitted via CLI/API (RequestId)
    'task', // General Task lifecycle unit (TaskId)
    'dir', // CEO Strategic Directive to COO (TaskId)
    'asn', // COO Operational Assignment to Department (AssignmentId)
    'wrk', // Logical Worker identity (WorkerId)
    'dept', // Organizational Department identity (DepartmentId)
    'unit', // Organizational Unit identity within Department (UnitId)
    'team', // Organizational Team identity within Unit (TeamId)
    'wtsk', // Terminal Worker Task Execution (TaskId)
    'mod', // Provider-neutral Model capability descriptor (ModelId)
    'prv', // Concrete Provider adapter identity (ProviderId)
    'tool', // Registered Tool definition identity (ToolId)
    'res', // Execution Result record in storage (ResultId)
    'art', // Generated Deliverable / Evidence Artifact (ArtifactId)
    'aud', // Immutable Audit Trail Record (AuditId)
    'evt', // Immutable Domain Event Envelope (EventId)
    'cor', // Traceability Correlation Span Context (CorrelationId)
    'idm', // Replay Guard / Idempotency Key (IdempotencyKey)
];
const VALID_PREFIXES = new Set(CANONICAL_PREFIXES);
/**
 * Runtime mapping from canonical prefix to its primary brand name.
 */
export const PREFIX_TO_BRAND_NAME = {
    req: 'RequestId',
    task: 'TaskId',
    dir: 'TaskId',
    wtsk: 'TaskId',
    asn: 'AssignmentId',
    wrk: 'WorkerId',
    dept: 'DepartmentId',
    unit: 'UnitId',
    team: 'TeamId',
    mod: 'ModelId',
    prv: 'ProviderId',
    tool: 'ToolId',
    res: 'ResultId',
    art: 'ArtifactId',
    aud: 'AuditId',
    evt: 'EventId',
    cor: 'CorrelationId',
    idm: 'IdempotencyKey',
};
const SUFFIX_REGEX = /^[0-9a-z]{10,}$/;
/**
 * Generates a canonical, time-traceable entity identifier.
 */
export function generateId(prefix) {
    if (!VALID_PREFIXES.has(prefix)) {
        throw new Error(`Invalid entity ID prefix: ${prefix}`);
    }
    const timestamp = Date.now().toString(36);
    const randomPart = randomUUID().replace(/-/g, '').slice(0, 16);
    return `${prefix}_${timestamp}${randomPart}`;
}
export function generateBrandedId(prefix) {
    return generateId(prefix);
}
/**
 * Validates whether an ID matches the canonical virCA identifier format.
 * Suffix must be lowercase alphanumeric and at least 10 characters.
 */
export function isValidId(id, expectedPrefix) {
    if (typeof id !== 'string')
        return false;
    const parts = id.split('_');
    if (parts.length !== 2)
        return false;
    const [prefix, suffix] = parts;
    if (!prefix || !suffix)
        return false;
    if (expectedPrefix && prefix !== expectedPrefix) {
        return false;
    }
    return VALID_PREFIXES.has(prefix) && SUFFIX_REGEX.test(suffix);
}
//# sourceMappingURL=id.js.map