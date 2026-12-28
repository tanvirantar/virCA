import { createTeam as createBaseTeam } from '../../../../../../../../../shared/team.js';

export type { LevelStatus, ChildLoad, AssignmentRecord, EscalationRecord, RollupResult, Team } from '../../../../../../../../../shared/team.js';

export function createTeam(options: any): any {
  if (!options || typeof options !== 'object') {
    throw new Error('createTeam requires an options object');
  }
  return createBaseTeam(options);
}
