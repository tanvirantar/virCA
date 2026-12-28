const PATH_KEYS = ['path', 'filePath', 'file', 'filename', 'fileName', 'name', 'target'];
const CONTENT_KEYS = ['content', 'fileContent', 'text', 'body', 'contents', 'data', 'value'];
const FILES_KEYS = ['files', 'changes', 'fileChanges', 'artifacts', 'outputs', 'results'];
function debugLog(options, message) {
    try {
        if (options?.logger?.debug)
            options.logger.debug(message);
        else
            console.debug(message);
    }
    catch {
        // ignore logging failures
    }
}
function repairName(input) {
    return input.replace(/```[a-zA-Z0-9_-]*\n?/g, '').replace(/```/g, '');
}
function extractBalancedJson(text) {
    const start = text.search(/[\[{]/);
    if (start < 0)
        return undefined;
    const open = text[start];
    const close = open === '[' ? ']' : '}';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped)
                escaped = false;
            else if (ch === '\\')
                escaped = true;
            else if (ch === '"')
                inString = false;
            continue;
        }
        if (ch === '"')
            inString = true;
        else if (ch === open)
            depth++;
        else if (ch === close) {
            depth--;
            if (depth === 0)
                return text.slice(start, i + 1);
        }
        else if ((open === '{' && ch === '}') || (open === '[' && ch === ']')) {
            // handled above
        }
    }
    return undefined;
}
function tryParseJson(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        // Remove trailing commas before closing brackets/braces.
        const repaired = text.replace(/,\s*([}\]])/g, '$1');
        try {
            return JSON.parse(repaired);
        }
        catch {
            return undefined;
        }
    }
}
function stringValue(value) {
    if (typeof value === 'string')
        return value;
    if (Array.isArray(value))
        return value.map((item) => (typeof item === 'string' ? item : String(item ?? ''))).join('\n');
    if (value === null || value === undefined)
        return undefined;
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        }
        catch {
            return String(value);
        }
    }
    return String(value);
}
function pickString(record, keys) {
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(record, key)) {
            const value = stringValue(record[key]);
            if (value !== undefined)
                return value;
        }
    }
    return undefined;
}
export function isValidFileChange(filePath, content) {
    if (typeof filePath !== 'string' || filePath.trim() === '')
        return false;
    const p = filePath.trim();
    if (/[<>]/.test(p))
        return false;
    if (/relative path/i.test(p))
        return false;
    if (!p.includes('.'))
        return false;
    if (typeof content !== 'string')
        return false;
    const c = content;
    if (c.trim() === '')
        return false;
    if (/relative path/i.test(c))
        return false;
    if (/<\s*(relative path|file content|path|content)\s*>/i.test(c))
        return false;
    return true;
}
function normalizeOne(raw, fallbackContent, repairs) {
    if (typeof raw === 'string') {
        // A bare string is not enough to identify a path.
        return undefined;
    }
    if (!raw || typeof raw !== 'object')
        return undefined;
    const record = raw;
    const directPath = pickString(record, PATH_KEYS);
    let directContent = pickString(record, CONTENT_KEYS);
    if (directPath) {
        if (directContent === undefined)
            directContent = fallbackContent;
        if (directContent !== undefined && directContent.trim() === '' && fallbackContent) {
            directContent = fallbackContent;
            repairs.push('used fallback content for empty file content');
        }
        const finalContent = directContent ?? '';
        if (!isValidFileChange(directPath, finalContent)) {
            repairs.push('rejected invalid file change');
            return undefined;
        }
        return { path: directPath.trim(), content: finalContent };
    }
    return undefined;
}
function collectFileCandidates(parsed) {
    if (Array.isArray(parsed))
        return parsed;
    if (!parsed || typeof parsed !== 'object')
        return [];
    const record = parsed;
    for (const key of FILES_KEYS) {
        if (Array.isArray(record[key]))
            return record[key];
    }
    // Some providers wrap a single file in a named property.
    for (const key of ['file', 'result', 'output']) {
        const nested = record[key];
        if (nested && typeof nested === 'object') {
            if (Array.isArray(nested))
                return nested;
            if (pickString(nested, PATH_KEYS))
                return [nested];
        }
    }
    // A top-level object that itself describes one file.
    if (pickString(record, PATH_KEYS))
        return [record];
    return [];
}
export function parseFileChanges(text, options) {
    const fallbackContent = options?.fallbackContent;
    const repairs = [];
    const cleaned = repairName(text ?? '');
    let jsonText = cleaned.trim();
    const extracted = extractBalancedJson(jsonText);
    if (extracted && extracted !== jsonText) {
        jsonText = extracted;
        repairs.push('extracted balanced JSON from surrounding text');
    }
    const parsed = tryParseJson(jsonText);
    if (parsed === undefined) {
        debugLog(options, `parseFileChanges: no JSON found; repairs=${repairs.join(', ') || 'none'}`);
        return { files: [], summary: '', repairs, rejected: 0 };
    }
    const candidates = collectFileCandidates(parsed);
    const files = [];
    let rejected = 0;
    for (const candidate of candidates) {
        const file = normalizeOne(candidate, fallbackContent, repairs);
        if (file && file.path)
            files.push(file);
        else if (repairs[repairs.length - 1] === 'rejected invalid file change')
            rejected++;
    }
    const record = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : undefined;
    let summary = '';
    if (record) {
        const summaryValue = pickString(record, ['summary', 'message', 'description', 'title']);
        if (summaryValue !== undefined)
            summary = summaryValue;
    }
    // Accept content supplied as a top-level string when there is exactly one file and no content.
    if (files.length === 1 && files[0].content.trim() === '' && fallbackContent) {
        files[0] = { path: files[0].path, content: fallbackContent };
        repairs.push('used fallback content for empty file content');
    }
    debugLog(options, `parseFileChanges: files=${files.length} rejected=${rejected} repairs=${repairs.join(', ') || 'none'}`);
    return { files, summary, repairs, rejected };
}
//# sourceMappingURL=file-changes.js.map