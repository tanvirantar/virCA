export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const securityDepartment: DepartmentDescriptor = {
  name: 'Security',
  primaryResponsibility: 'Security, trust boundaries, and risk control.',
  leaderRole: 'DH',
};
