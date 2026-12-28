export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const creativeDepartment: DepartmentDescriptor = {
  name: 'Creative',
  primaryResponsibility: 'Creative and digital-content production.',
  leaderRole: 'DH',
};
