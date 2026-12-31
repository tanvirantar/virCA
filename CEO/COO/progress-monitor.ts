export function trackDepartmentStatus(statuses: Record<string, string>): Record<string, string> {
  if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses)) {
    throw new Error('Department statuses must be an object');
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(statuses)) {
    if (typeof key !== 'string' || key.trim().length === 0) throw new Error('Department status key must be non-blank');
    if (typeof value !== 'string') throw new Error(`Department status for ${key} must be a string`);
    out[key] = value;
  }
  return out;
}
