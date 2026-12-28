export function detectFormat(input) {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
        return { format: 'unknown', confidence: 0, evidence: ['empty input'] };
    }
    // JSON
    try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed) || (typeof parsed === 'object' && parsed !== null)) {
            return { format: 'json', confidence: 0.95, evidence: ['valid JSON'] };
        }
    }
    catch {
        // not JSON
    }
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const first = lines[0] ?? '';
    const tabCount = (first.match(/\t/g) ?? []).length;
    const commaCount = (first.match(/,/g) ?? []).length;
    if (tabCount > 0 && tabCount >= commaCount) {
        const consistent = lines.every((l) => (l.match(/\t/g) ?? []).length === tabCount);
        return { format: 'tsv', confidence: consistent ? 0.9 : 0.6, evidence: [`tabs=${tabCount}`, `consistent=${consistent}`] };
    }
    if (commaCount > 0) {
        const consistent = lines.every((l) => (l.match(/,/g) ?? []).length === commaCount);
        return { format: 'csv', confidence: consistent ? 0.9 : 0.6, evidence: [`commas=${commaCount}`, `consistent=${consistent}`] };
    }
    return { format: 'unknown', confidence: 0.2, evidence: ['no delimiters found'] };
}
export function inferSchema(records) {
    if (records.length === 0)
        return [];
    const fieldNames = [...new Set(records.flatMap((r) => Object.keys(r)))];
    return fieldNames.map((name) => {
        const values = records.map((r) => r[name]);
        const types = new Set(values.filter((v) => v !== null && v !== undefined).map((v) => typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string'));
        const type = types.size === 0 ? 'null' : types.size === 1 ? [...types][0] : 'mixed';
        const required = values.every((v) => v !== null && v !== undefined && v !== '');
        return { name, type, required, sampleValues: values.slice(0, 5) };
    });
}
const SENSITIVE_FIELDS = new Set(['email', 'ssn', 'phone', 'address', 'password', 'token', 'secret', 'creditcard', 'dob']);
export function classifyData(input) {
    const fields = input.fields.map((f) => f.toLowerCase());
    const reasons = [];
    let sensitivity = 'public';
    for (const field of fields) {
        if (SENSITIVE_FIELDS.has(field) || [...SENSITIVE_FIELDS].some((s) => field.includes(s))) {
            sensitivity = 'restricted';
            reasons.push(`sensitive field: ${field}`);
        }
    }
    const text = `${fields.join(' ')} ${input.sample ?? ''}`.toLowerCase();
    let category = 'general';
    let confidence = 0.5;
    if (text.includes('revenue') || text.includes('price') || text.includes('cost')) {
        category = 'financial';
        confidence = 0.8;
        reasons.push('financial keywords');
    }
    else if (text.includes('user') || text.includes('customer') || text.includes('email')) {
        category = 'personal';
        confidence = 0.75;
        reasons.push('personal keywords');
    }
    else if (text.includes('log') || text.includes('event') || text.includes('metric')) {
        category = 'operational';
        confidence = 0.7;
        reasons.push('operational keywords');
    }
    if (sensitivity === 'restricted' && confidence < 0.7)
        confidence += 0.1;
    return { category, confidence: Math.min(1, confidence), sensitivity, reasons };
}
export function normalizeRecord(record, rules) {
    const result = { ...record };
    const changes = [];
    for (const rule of rules) {
        const value = result[rule.field];
        if (value === undefined)
            continue;
        if (rule.operation === 'trim' && typeof value === 'string') {
            const trimmed = value.trim();
            if (trimmed !== value) {
                result[rule.field] = trimmed;
                changes.push(`trimmed:${rule.field}`);
            }
        }
        else if (rule.operation === 'lowercase' && typeof value === 'string') {
            const lower = value.toLowerCase();
            if (lower !== value) {
                result[rule.field] = lower;
                changes.push(`lowercased:${rule.field}`);
            }
        }
        else if (rule.operation === 'uppercase' && typeof value === 'string') {
            const upper = value.toUpperCase();
            if (upper !== value) {
                result[rule.field] = upper;
                changes.push(`uppercased:${rule.field}`);
            }
        }
        else if (rule.operation === 'number') {
            const num = Number(value);
            if (!Number.isNaN(num)) {
                result[rule.field] = num;
                changes.push(`numbered:${rule.field}`);
            }
        }
    }
    return { record: result, changes };
}
export function intakeGate(input) {
    const reasons = [];
    if (input.format === 'unknown')
        reasons.push('unknown format');
    if (input.recordCount <= 0)
        reasons.push('no records');
    const required = input.requiredFields ?? [];
    for (const field of required) {
        if (!input.schema.some((s) => s.name === field)) {
            reasons.push(`missing required field: ${field}`);
        }
    }
    if (input.classification.sensitivity === 'restricted' && input.classification.confidence < 0.6) {
        reasons.push('unclassified sensitive data');
    }
    const quarantined = reasons.length > 0;
    return { accepted: !quarantined, quarantined, reasons };
}
export function buildConceptualModel(entities, relationships) {
    const entityNames = new Set(entities.map((e) => e.name));
    const validRels = relationships.filter((r) => entityNames.has(r.from) && entityNames.has(r.to));
    return { entities: [...entities], relationships: validRels };
}
export function buildEntityModel(entity, keyFields) {
    return {
        name: entity.name,
        fields: entity.attributes.map((a) => ({ name: a, type: 'string' })),
        keys: [...keyFields],
    };
}
export function mapRelationships(relationships) {
    const validCardinalities = new Set(['1:1', '1:N', 'N:1', 'N:M']);
    const valid = [];
    const invalid = [];
    for (const rel of relationships) {
        if (validCardinalities.has(rel.cardinality)) {
            valid.push(rel);
        }
        else {
            invalid.push(rel);
        }
    }
    return { valid, invalid };
}
export function buildSchema(name, version, fields) {
    if (name.trim().length === 0)
        throw new Error('name required');
    if (version.trim().length === 0)
        throw new Error('version required');
    return { name, version, fields: [...fields] };
}
export function checkSchemaCompatibility(oldSchema, newSchema) {
    const breaking = [];
    const additions = [];
    const removals = [];
    const oldMap = new Map(oldSchema.fields.map((f) => [f.name, f]));
    const newMap = new Map(newSchema.fields.map((f) => [f.name, f]));
    for (const [name, field] of oldMap) {
        const next = newMap.get(name);
        if (!next) {
            removals.push(name);
            breaking.push(`removed:${name}`);
        }
        else if (next.type !== field.type) {
            breaking.push(`type-changed:${name}`);
        }
        else if (!field.nullable && next.nullable === false) {
            // ok
        }
        else if (field.nullable && !next.nullable && next.default === undefined) {
            breaking.push(`required-added:${name}`);
        }
    }
    for (const name of newMap.keys()) {
        if (!oldMap.has(name))
            additions.push(name);
    }
    return { compatible: breaking.length === 0, breaking, additions, removals };
}
export function buildContract(name, producer, consumer, schema) {
    return { name, producer, consumer, schema };
}
export function checkSemanticDuplicates(entities) {
    const groups = new Map();
    for (const entity of entities) {
        const key = entity.toLowerCase().replace(/[^a-z0-9]/g, '');
        const list = groups.get(key) ?? [];
        list.push(entity);
        groups.set(key, list);
    }
    const duplicates = [...groups.values()].filter((g) => g.length > 1);
    return { duplicates };
}
const ALLOWED_TRANSITIONS = {
    draft: ['active', 'deleted'],
    active: ['archived', 'deleted'],
    archived: ['active', 'deleted'],
    deleted: [],
};
export function transitionState(from, to, guardOk = true) {
    if (!guardOk) {
        return { allowed: false, from, to, reason: 'guard failed' };
    }
    if (from === to) {
        return { allowed: false, from, to, reason: 'no-op transition' };
    }
    const allowed = ALLOWED_TRANSITIONS[from].includes(to);
    return { allowed, from, to, reason: allowed ? 'allowed' : 'transition not permitted' };
}
export function retentionDecision(input) {
    const created = new Date(input.createdAt).getTime();
    const now = new Date(input.now).getTime();
    const expiry = created + input.retentionDays * 24 * 60 * 60 * 1000;
    const expired = now >= expiry;
    return { expired, deleteAfter: new Date(expiry).toISOString(), retain: !expired };
}
export function archivePlan(input) {
    const steps = [];
    if (input.state !== 'active') {
        return { shouldArchive: false, reason: 'only active data can be archived', steps };
    }
    if (input.lastAccessedDaysAgo < 30) {
        return { shouldArchive: false, reason: 'recently accessed', steps };
    }
    if (input.sizeBytes > input.thresholdBytes) {
        steps.push('compress');
    }
    steps.push('move-to-cold-storage');
    steps.push('update-index');
    return { shouldArchive: true, reason: 'eligible for archive', steps };
}
export function recoveryPlan(input) {
    if (input.corruptionDetected && !input.backupAvailable) {
        return { recoverable: false, steps: ['escalate'], estimatedMinutes: 0 };
    }
    const steps = [];
    if (input.corruptionDetected)
        steps.push('restore-from-backup');
    if (input.archived)
        steps.push('retrieve-from-archive');
    steps.push('validate-checksum');
    steps.push('reindex');
    return { recoverable: true, steps, estimatedMinutes: steps.length * 5 };
}
export function persistenceProfile(input) {
    const reasons = [];
    let score = 0;
    if (input.readsPerDay > 1000) {
        score += 0.5;
        reasons.push('high read volume');
    }
    if (input.writesPerDay > 100) {
        score += 0.3;
        reasons.push('high write volume');
    }
    if (input.durabilityRequired) {
        score += 0.2;
        reasons.push('durability required');
    }
    const tier = score >= 0.7 ? 'hot' : score >= 0.4 ? 'warm' : 'cold';
    return { score: Math.min(1, score), tier, reasons };
}
export function buildLinkGraph(items, edges) {
    const graph = new Map();
    for (const item of items)
        graph.set(item.id, []);
    for (const edge of edges) {
        const list = graph.get(edge.from);
        if (list)
            list.push(edge.to);
    }
    return graph;
}
export function deriveIndexSpec(fields) {
    const excluded = new Set(['password', 'secret', 'token', 'ssn']);
    const indexed = [];
    const excludedOut = [];
    for (const field of fields) {
        if (excluded.has(field.toLowerCase()))
            excludedOut.push(field);
        else
            indexed.push(field);
    }
    return { indexed, excluded: excludedOut };
}
export function buildTopicMap(items) {
    const map = new Map();
    for (const item of items) {
        for (const tag of item.tags) {
            const list = map.get(tag) ?? [];
            list.push(item.id);
            map.set(tag, list);
        }
    }
    return map;
}
export function scoreRelevance(query, item) {
    const q = query.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
    const text = `${item.title} ${item.content} ${item.tags.join(' ')}`.toLowerCase();
    let score = 0;
    for (const term of q) {
        if (text.includes(term))
            score += 1;
    }
    return q.length > 0 ? score / q.length : 0;
}
export function rankKnowledge(items, query) {
    return [...items].sort((a, b) => scoreRelevance(query, b) - scoreRelevance(query, a));
}
export function checkRetrievalReadiness(item) {
    const missing = [];
    if (item.title.trim().length === 0)
        missing.push('title');
    if (item.content.trim().length === 0)
        missing.push('content');
    if (item.tags.length === 0)
        missing.push('tags');
    return { ready: missing.length === 0, missing };
}
export function evaluateQualityRules(record, rules) {
    const findings = [];
    let passed = 0;
    for (const rule of rules) {
        const value = record[rule.field];
        let ok = true;
        let message = 'ok';
        if (rule.type === 'required') {
            ok = value !== null && value !== undefined && value !== '';
            if (!ok)
                message = 'required field missing';
        }
        else if (rule.type === 'range') {
            const min = Number(rule.params?.min ?? -Infinity);
            const max = Number(rule.params?.max ?? Infinity);
            const num = Number(value);
            ok = !Number.isNaN(num) && num >= min && num <= max;
            if (!ok)
                message = 'out of range';
        }
        else if (rule.type === 'enum') {
            const allowed = rule.params?.values ?? [];
            ok = allowed.includes(value);
            if (!ok)
                message = 'not in allowed set';
        }
        else if (rule.type === 'pattern') {
            const pattern = new RegExp(String(rule.params?.regex ?? '.*'));
            ok = typeof value === 'string' && pattern.test(value);
            if (!ok)
                message = 'pattern mismatch';
        }
        if (ok)
            passed += 1;
        findings.push({ ruleId: rule.id, field: rule.field, passed: ok, message });
    }
    const score = rules.length > 0 ? passed / rules.length : 1;
    return { score, findings };
}
export function buildLineageChain(nodes) {
    const chain = nodes.map((n) => n.id);
    const complete = nodes.every((n) => n.source !== undefined || n.transform !== undefined);
    return { chain, complete };
}
export function traceLineage(nodes, targetId) {
    const result = [];
    const visited = new Set();
    const find = (id) => {
        if (visited.has(id))
            return;
        visited.add(id);
        const node = nodes.find((n) => n.id === id);
        if (!node)
            return;
        result.push(node);
    };
    find(targetId);
    return result;
}
export function findDuplicates(candidates) {
    const groups = new Map();
    for (const c of candidates) {
        const list = groups.get(c.key) ?? [];
        list.push(c.id);
        groups.set(c.key, list);
    }
    return [...groups.values()].filter((g) => g.length > 1);
}
export function reconcileDuplicates(candidates) {
    const groups = new Map();
    for (const c of candidates) {
        const list = groups.get(c.key) ?? [];
        list.push(c.id);
        groups.set(c.key, list);
    }
    const decisions = [];
    for (const [key, ids] of groups) {
        if (ids.length <= 1)
            continue;
        decisions.push({ winnerId: ids[0], losers: ids.slice(1), reason: `key ${key}` });
    }
    return decisions;
}
export function summarizeUncertainty(input) {
    const drivers = [];
    let score = 0;
    if (input.totalRecords > 0) {
        score += input.missingFields / input.totalRecords;
        if (input.missingFields > 0)
            drivers.push('missing fields');
        score += input.conflictingRecords / input.totalRecords;
        if (input.conflictingRecords > 0)
            drivers.push('conflicting records');
    }
    score = Math.min(1, score);
    const level = score < 0.34 ? 'low' : score < 0.67 ? 'medium' : 'high';
    return { score, level, drivers };
}
export function buildOwnershipRegistry(records) {
    const map = new Map();
    for (const r of records)
        map.set(r.datasetId, r);
    return map;
}
export function mapPolicies(mappings) {
    const map = new Map();
    for (const m of mappings) {
        const list = map.get(m.datasetId) ?? [];
        list.push(m);
        map.set(m.datasetId, list);
    }
    return map;
}
export function auditAccessMetadata(entries) {
    const issues = [];
    for (const e of entries) {
        if (!e.leastPrivilege)
            issues.push(`least-privilege-violation:${e.datasetId}:${e.role}`);
        if (e.purpose.trim().length === 0)
            issues.push(`missing-purpose:${e.datasetId}`);
    }
    return { compliant: issues.length === 0, issues };
}
export function assembleComplianceEvidence(evidence) {
    const complete = [];
    const incomplete = [];
    for (const e of evidence) {
        if (e.items.length > 0)
            complete.push(e.datasetId);
        else
            incomplete.push(e.datasetId);
    }
    return { complete, incomplete };
}
export function trackGovernanceChanges(changes) {
    const approved = [];
    const pending = [];
    for (const c of changes) {
        if (c.approvedBy && c.approvedBy.trim().length > 0)
            approved.push(c);
        else
            pending.push(c);
    }
    return { approved, pending };
}
//# sourceMappingURL=logic.js.map