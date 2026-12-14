import { Role } from '../models/user.model';
import { Todo } from '../services/todo.service';

export type NavGroup = 'Work' | 'Data' | 'Insights' | 'Settings';

export interface NavItem {
  path: string;
  label: string;
  /** Lucide icon name (shared/ui/icons.ts), e.g. 'layout-grid'. */
  icon: string;
  /** Roles that may open this screen. The server enforces the same rules on its APIs. */
  roles: Role[];
  /** Sidebar section. */
  group: NavGroup;
  /** One line shown under the page title and in search. */
  hint: string;
  /** A few words under the name in the sidebar. */
  short: string;
  /** Extra words the Ctrl+K search should match. */
  keywords?: string;
  /** Count shown as a badge in the sidebar (what is waiting for this user here). */
  badge?: (t: Todo) => number;
  /** Only in the full workflow (HR → Audit → Approver); hidden while the app is HR-only. */
  fullWorkflowOnly?: boolean;
}

const ALL: Role[] = ['ADMIN', 'HR', 'AUDITOR', 'APPROVER', 'VIEWER'];

export const NAV_GROUPS: NavGroup[] = ['Work', 'Data', 'Insights', 'Settings'];

/** One list drives the sidebar, the Ctrl+K search and the route guards. */
export const NAV_ITEMS: NavItem[] = [
  {
    path: '/dashboard', label: 'Dashboard', icon: 'house', roles: ALL, group: 'Work',
    short: 'Today at a glance', hint: 'Today at a glance: totals, charts and your next step', keywords: 'home overview charts insights start',
  },
  {
    path: '/claims', label: 'Claims', icon: 'layout-grid', roles: ALL, group: 'Work',
    short: 'Upload to payout', hint: 'Every claim from upload to payout', keywords: 'board pipeline kanban verify check confirm',
    badge: (t) => (t.toCheck ?? 0) + (t.ready ?? 0),
  },
  {
    path: '/upload', label: 'Upload & import', icon: 'cloud-upload', roles: ['ADMIN', 'HR'], group: 'Work',
    short: 'Policies & Darwinbox', hint: 'Employee master, Darwinbox claims and policy files', keywords: 'pdf policy darwinbox import documents files',
    badge: (t) => t.unlinkedFiles ?? 0,
  },
  {
    path: '/audit', label: 'Audit', icon: 'badge-check', roles: ['ADMIN', 'AUDITOR', 'APPROVER'], group: 'Work',
    short: 'Internal Audit', hint: 'Claims waiting for Internal Audit', keywords: 'pre-audit excess approve',
    badge: (t) => t.withAudit ?? 0,
    fullWorkflowOnly: true,
  },
  {
    path: '/payouts', label: 'Payouts', icon: 'wallet', roles: ['ADMIN', 'HR', 'APPROVER'], group: 'Work',
    short: 'Quarterly batches', hint: 'Quarterly payout batches and payroll file', keywords: 'quarter payroll batch',
    badge: (t) => (t.batchesToApprove ?? 0) + (t.batchesToMarkPaid ?? 0),
  },
  {
    path: '/employees', label: 'Employees', icon: 'users', roles: ['ADMIN', 'HR', 'AUDITOR'], group: 'Data',
    short: 'Master, EMIs, exits', hint: 'Employee master, policies, EMIs and exits', keywords: 'master 360 emi',
  },
  {
    path: '/reports', label: 'Reports', icon: 'chart-column', roles: ALL, group: 'Insights',
    short: 'Excel exports', hint: 'HR sheet (client format), tracker and EMI exports', keywords: 'excel tracker export pre-audit hr sheet',
  },
  {
    path: '/rules', label: 'Rule sets', icon: 'sliders-horizontal', roles: ['ADMIN', 'HR', 'AUDITOR'], group: 'Settings',
    short: 'Slabs & limits', hint: 'Contribution slabs and policy rules', keywords: 'slab policy cap',
  },
  {
    path: '/admin/users', label: 'Users & access', icon: 'shield', roles: ['ADMIN'], group: 'Settings',
    short: 'Roles & activity', hint: 'Accounts, roles, units and activity log', keywords: 'roles units admin',
  },
];

export function navItemFor(path: string): NavItem | undefined {
  return NAV_ITEMS.find((i) => i.path === path);
}
