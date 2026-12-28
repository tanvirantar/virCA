export interface DepartmentDescriptor {
  readonly name: string;
  readonly primaryResponsibility: string;
  readonly leaderRole: 'DH';
}

export * from '@virca/models-department';

export const modelsDepartment: DepartmentDescriptor = {
  name: 'Models',
  primaryResponsibility: 'Model and AI-provider capability management.',
  leaderRole: 'DH',
};
