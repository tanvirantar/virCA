import { createTL as createBaseTL } from '../../../../../../../../../../shared/tl.js';

export type { LevelStatus, ChildLoad, AssignmentRecord, EscalationRecord, RollupResult, TL } from '../../../../../../../../../../shared/tl.js';

export function createTL(options: any): any {
  if (!options || typeof options !== 'object') {
    throw new Error('createTL requires an options object');
  }
  return createBaseTL(options);
}
