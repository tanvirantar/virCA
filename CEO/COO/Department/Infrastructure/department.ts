export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const infrastructureDepartment: DepartmentDescriptor = {
  name: 'Infrastructure',
  primaryResponsibility: 'Runtime, development infrastructure, build, packaging, and operational foundations.',
  leaderRole: 'DH',
};
