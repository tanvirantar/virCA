export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const engineeringDepartment: DepartmentDescriptor = {
  name: 'Engineering',
  primaryResponsibility: 'Engineering and technical construction.',
  leaderRole: 'DH',
};
