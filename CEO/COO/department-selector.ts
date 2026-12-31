import { VirError } from '@virca/core';
import type { OrgRegistry } from '@virca/org';
import type { CapabilityCatalog } from '@virca/org';

export function selectDepartmentForCapability(
  org: OrgRegistry,
  catalog: CapabilityCatalog,
  capability: string,
): { capRec: ReturnType<CapabilityCatalog['assign']>; deptNode: ReturnType<OrgRegistry['list']>[number] } {
  let capRec: ReturnType<CapabilityCatalog['assign']>;
  try {
    capRec = catalog.assign(capability);
  } catch {
    throw new VirError(`Unknown capability: ${capability}`, { code: 'UNKNOWN_CAPABILITY', category: 'validation', retryable: false });
  }
  const deptNode = org.list().find((n) => n.tier === 'DEPARTMENT' && n.name === capRec.departmentId);
  if (!deptNode) {
    throw new VirError(`Department not in org tree: ${capRec.departmentId}`, { code: 'UNKNOWN_DEPARTMENT', category: 'validation', retryable: false });
  }
  return { capRec, deptNode };
}