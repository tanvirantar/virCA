export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const experienceDepartment: DepartmentDescriptor = {
  name: 'Experience',
  primaryResponsibility: 'User interaction and overall product experience.',
  leaderRole: 'DH',
};
