export type Role = 'ADMIN' | 'HR' | 'AUDITOR' | 'APPROVER' | 'VIEWER';

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Administrator',
  HR: 'HR Executive',
  AUDITOR: 'Internal Auditor',
  APPROVER: 'HR Head / Approver',
  VIEWER: 'Viewer',
};

export interface Unit {
  id: number;
  code: string;
  name: string;
}

export interface User {
  id: number;
  employeeId: string;
  username: string;
  fullName: string;
  role: Role;
  email: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  units: Unit[];
}
