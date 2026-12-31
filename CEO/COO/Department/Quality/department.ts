export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const qualityDepartment: DepartmentDescriptor = {
  name: 'Quality',
  primaryResponsibility: 'Quality assurance and independent verification.',
  leaderRole: 'DH',
};
