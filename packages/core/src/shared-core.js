import { generateId, isValidId } from './id.js';
export function coreOk(value) {
    return { ok: true, value };
}
export function coreErr(error) {
    return { ok: false, error };
}
export function wrapCoreError(err, context) {
    if (typeof err === 'object' && err !== null && 'code' in err && 'category' in err && 'message' in err) {
        return err;
    }
    if (err instanceof Error) {
        return {
            code: 'INTERNAL_UNHANDLED_ERROR',
            category: 'internal',
            message: context ? `${context}: ${err.message}` : err.message,
            retryable: false,
        };
    }
    return {
        code: 'UNKNOWN_ERROR',
        category: 'internal',
        message: context ? `${context}: ${String(err)}` : String(err),
        retryable: false,
    };
}
export function serializeCoreError(err) {
    return {
        code: err.code,
        category: err.category,
        message: err.message,
        retryable: err.retryable,
        correlationId: err.correlationId,
        details: err.details,
    };
}
// Identity / context / correlation
export function generateCorrelationId() {
    return generateId('cor');
}
export function validateCorrelationId(id) {
    return isValidId(id, 'cor');
}
export function createCoreContext(overrides) {
    const correlationId = overrides?.correlationId ?? generateCorrelationId();
    const ctx = {
        correlationId,
        ...(overrides?.parentCorrelationId !== undefined ? { parentCorrelationId: overrides.parentCorrelationId } : {}),
        ...(overrides?.actorId !== undefined ? { actorId: overrides.actorId } : {}),
        ...(overrides?.traceId !== undefined ? { traceId: overrides.traceId } : {}),
    };
    return ctx;
}
export function deriveChildContext(parent, overrides) {
    const base = { parentCorrelationId: parent.correlationId };
    if (parent.actorId !== undefined)
        base.actorId = parent.actorId;
    if (parent.traceId !== undefined)
        base.traceId = parent.traceId;
    return createCoreContext({ ...base, ...overrides });
}
export function resolveConfig(defaultValue, override) {
    if (override !== undefined)
        return { value: override, source: 'override' };
    return { value: defaultValue, source: 'default' };
}
export function evaluateFlag(flag, context) {
    if (!flag.enabled)
        return false;
    if (flag.rolloutPercentage === undefined)
        return true;
    // deterministic-ish: hash userId or tenant
    const seed = context.userId ?? context.tenant ?? '';
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1)
        hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    return (hash % 100) < flag.rolloutPercentage;
}
export function createEventEnvelope(type, correlationId, payload) {
    return { id: generateId('evt'), type, correlationId, payload, timestamp: new Date().toISOString() };
}
export class HookRegistry {
    handlers = new Map();
    register(type, handler) {
        const list = this.handlers.get(type) ?? [];
        list.push(handler);
        this.handlers.set(type, list);
    }
    async dispatch(event) {
        const handlers = this.handlers.get(event.type) ?? [];
        for (const h of handlers) {
            await h(event);
        }
    }
    listTypes() {
        return [...this.handlers.keys()];
    }
}
export async function runLifecycle(hooks, phase) {
    if (phase === 'start')
        await hooks.onStart?.();
    else
        await hooks.onStop?.();
}
const SENSITIVE_KEYS = ['password', 'token', 'secret', 'key', 'authorization'];
function redactFields(fields) {
    if (!fields)
        return undefined;
    const result = {};
    for (const [k, v] of Object.entries(fields)) {
        if (SENSITIVE_KEYS.some((s) => k.toLowerCase().includes(s))) {
            result[k] = '[redacted]';
        }
        else {
            result[k] = v;
        }
    }
    return result;
}
export function buildLogRecord(level, message, correlationId, fields) {
    const rec = {
        level,
        message,
        ...(correlationId !== undefined ? { correlationId } : {}),
        ...(fields !== undefined && redactFields(fields) !== undefined ? { fields: redactFields(fields) } : {}),
        timestamp: new Date().toISOString(),
    };
    return rec;
}
export function buildSpan(name, traceId, spanId, parentSpanId) {
    return {
        name,
        traceId,
        spanId,
        ...(parentSpanId !== undefined ? { parentSpanId } : {}),
        startedAt: new Date().toISOString(),
    };
}
export function buildMetric(name, value, unit, tags) {
    return {
        name,
        value,
        ...(unit !== undefined ? { unit } : {}),
        ...(tags !== undefined ? { tags } : {}),
        timestamp: new Date().toISOString(),
    };
}
export function tagTrust(value, trust) {
    return { value, trust };
}
export function checkTrustBoundary(inputTrust, requiredTrust) {
    if (requiredTrust === 'trusted')
        return inputTrust === 'trusted';
    return true;
}
export function propagateTrust(tagged, transform) {
    return { value: transform(tagged.value), trust: tagged.trust };
}
export function validateInitOrder(modules) {
    const errors = [];
    const names = new Set(modules.map((m) => m.name));
    for (const m of modules) {
        for (const dep of m.dependencies) {
            if (!names.has(dep))
                errors.push(`unknown dependency ${dep} for ${m.name}`);
            if (dep === m.name)
                errors.push(`self dependency ${m.name}`);
        }
    }
    // cycle detection
    const adj = new Map(modules.map((m) => [m.name, m.dependencies]));
    const visited = new Set();
    const stack = new Set();
    const path = [];
    const cycles = [];
    function dfs(node) {
        if (stack.has(node)) {
            const idx = path.indexOf(node);
            cycles.push(path.slice(idx));
            return;
        }
        if (visited.has(node))
            return;
        visited.add(node);
        stack.add(node);
        path.push(node);
        for (const next of adj.get(node) ?? [])
            dfs(next);
        path.pop();
        stack.delete(node);
    }
    for (const m of modules)
        dfs(m.name);
    for (const c of cycles)
        errors.push(`cycle: ${c.join(' -> ')}`);
    // forbidden: core depends on departments? check names
    for (const m of modules) {
        if (m.name === 'core' || m.name === 'shared-core') {
            for (const dep of m.dependencies) {
                if (dep.includes('department') || dep === 'CEO' || dep === 'COO') {
                    errors.push(`forbidden dependency ${dep} for ${m.name}`);
                }
            }
        }
    }
    return { valid: errors.length === 0, errors };
}
//# sourceMappingURL=shared-core.js.map