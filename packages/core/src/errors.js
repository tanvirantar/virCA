/**
 * virCA Normalized Error Taxonomy & Sanitization
 * Conforms to Plan 9 Section 14 and Plan 10 Section 16.
 */
const SECRET_PATTERNS = [
    /AIza[0-9A-Za-z-_]{30,40}/g,
    /sk-ant-api[0-9a-zA-Z-_]{80,100}/g,
    /sk-[a-zA-Z0-9]{40,60}/g,
    /bearer\s+[a-zA-Z0-9_\-.]+/gi,
];
const SENSITIVE_KEY_PATTERN = /^(?:api[_-]?key|secret|password|token|authorization|auth|credential)/i;
/**
 * Scrubs known secret patterns from arbitrary input safely.
 */
export function sanitizeMessage(text) {
    if (typeof text !== 'string') {
        if (text === null || text === undefined)
            return '';
        try {
            text = String(text);
        }
        catch {
            return '';
        }
    }
    let sanitized = text;
    for (const pattern of SECRET_PATTERNS) {
        sanitized = sanitized.replace(pattern, '[REDACTED_SECRET]');
    }
    return sanitized;
}
/**
 * Recursively scrubs secret strings and sensitive keys from complex details objects.
 * Handles circular references safely using a WeakSet.
 */
export function sanitizeDetails(input, seen = new WeakSet()) {
    if (input === null || input === undefined) {
        return input;
    }
    if (typeof input === 'string') {
        return sanitizeMessage(input);
    }
    if (typeof input !== 'object') {
        return input;
    }
    if (seen.has(input)) {
        return '[CIRCULAR]';
    }
    seen.add(input);
    if (Array.isArray(input)) {
        return input.map((item) => sanitizeDetails(item, seen));
    }
    const sanitizedObj = {};
    for (const [key, val] of Object.entries(input)) {
        if (SENSITIVE_KEY_PATTERN.test(key) && (typeof val === 'string' || typeof val === 'number')) {
            sanitizedObj[key] = '[REDACTED_SECRET]';
        }
        else {
            sanitizedObj[key] = sanitizeDetails(val, seen);
        }
    }
    return sanitizedObj;
}
/**
 * Base custom error class for all virCA subsystems.
 */
export class VirError extends Error {
    code;
    category;
    retryable;
    correlationId;
    details;
    remediationAdvice;
    constructor(message, options) {
        super(sanitizeMessage(message));
        this.name = 'VirError';
        this.code = options.code;
        this.category = options.category;
        this.retryable = options.retryable ?? false;
        this.correlationId = options.correlationId;
        this.details = options.details
            ? sanitizeDetails(options.details)
            : undefined;
        this.remediationAdvice = options.remediationAdvice
            ? sanitizeMessage(options.remediationAdvice)
            : undefined;
        if (options.cause) {
            this.cause = options.cause;
        }
        Object.setPrototypeOf(this, new.target.prototype);
    }
    toJSON() {
        return {
            name: this.name,
            code: this.code,
            category: this.category,
            message: this.message,
            retryable: this.retryable,
            correlationId: this.correlationId,
            details: this.details,
            remediationAdvice: this.remediationAdvice,
        };
    }
}
/**
 * Classifies an unknown error into a normalized VirError.
 */
export function classifyError(err, defaultCorrelationId) {
    if (err instanceof VirError) {
        return err;
    }
    if (err instanceof Error) {
        return new VirError(err.message, {
            code: 'INTERNAL_UNHANDLED_ERROR',
            category: 'internal',
            retryable: false,
            correlationId: defaultCorrelationId,
            cause: err,
        });
    }
    return new VirError(String(err), {
        code: 'UNKNOWN_ERROR',
        category: 'internal',
        retryable: false,
        correlationId: defaultCorrelationId,
    });
}
//# sourceMappingURL=errors.js.map