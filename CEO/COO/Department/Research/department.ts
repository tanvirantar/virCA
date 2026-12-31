export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const researchDepartment: DepartmentDescriptor = {
  name: 'Research',
  primaryResponsibility: 'Research, investigation, discovery, and evidence gathering.',
  leaderRole: 'DH',
};
