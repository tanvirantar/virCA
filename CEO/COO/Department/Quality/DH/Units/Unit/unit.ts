import { createUnit as createBaseUnit } from '../../../../../../shared/unit.js';

export type { LevelStatus, ChildLoad, AssignmentRecord, EscalationRecord, RollupResult, Unit } from '../../../../../../shared/unit.js';

export function createUnit(options: any): any {
  if (!options || typeof options !== 'object') {
    throw new Error('createUnit requires an options object');
  }
  return createBaseUnit(options);
}
