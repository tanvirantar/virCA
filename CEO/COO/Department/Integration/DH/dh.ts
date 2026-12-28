import { createDH as createBaseDH } from '../../../../shared/dh.js';

export type { LevelStatus, ChildLoad, AssignmentRecord, EscalationRecord, RollupResult, DH } from '../../../../shared/dh.js';

export function createDH(options: any): any {
  if (!options || typeof options !== 'object') {
    throw new Error('createDH requires an options object');
  }
  return createBaseDH(options);
}
