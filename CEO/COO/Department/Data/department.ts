export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const dataDepartment: DepartmentDescriptor = {
  name: 'Data',
  primaryResponsibility: 'Data and knowledge handling.',
  leaderRole: 'DH',
};
