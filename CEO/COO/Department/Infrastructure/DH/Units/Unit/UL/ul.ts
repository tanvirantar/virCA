import { createUL as createBaseUL } from '../../../../../../../shared/ul.js';

export type { LevelStatus, ChildLoad, AssignmentRecord, EscalationRecord, RollupResult, UL } from '../../../../../../../shared/ul.js';

export function createUL(options: any): any {
  if (!options || typeof options !== 'object') {
    throw new Error('createUL requires an options object');
  }
  return createBaseUL(options);
}
