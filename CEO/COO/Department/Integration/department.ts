export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export const integrationDepartment: DepartmentDescriptor = {
  name: 'Integration',
  primaryResponsibility: 'Integration with external and internal systems, services, and tools.',
  leaderRole: 'DH',
};
