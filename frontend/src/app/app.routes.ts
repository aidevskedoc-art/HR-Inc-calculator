import { Routes } from '@angular/router';
import { authGuard, fullWorkflowGuard, loginRedirectGuard, mustChangePasswordGuard, roleGuard } from './core/guards/auth.guard';
import { navItemFor } from './core/config/navigation';

/** Name on screen and in the browser tab (Excel files and docs still say "MediClaim Reimburse"). */
const APP = 'Yashoda Reimburse';

/** Role check + page title from the navigation list, so the rail, Ctrl+K and the guards never disagree. */
function screen(path: string, title?: string) {
  const nav = navItemFor(path)!;
  return { canActivate: [roleGuard], data: { roles: nav.roles }, title: `${title ?? nav.label} — ${APP}` };
}

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [loginRedirectGuard],
    title: `Sign in — ${APP}`,
    loadComponent: () => import('./features/auth/login/login.component').then((m) => m.LoginComponent),
  },
  {
    // Outside the shell: a forced password change can't be bypassed through the rail.
    path: 'change-password',
    canActivate: [authGuard],
    title: `Password — ${APP}`,
    loadComponent: () =>
      import('./features/auth/change-password/change-password.component').then((m) => m.ChangePasswordComponent),
  },
  {
    path: '',
    canActivate: [authGuard, mustChangePasswordGuard],
    loadComponent: () => import('./layout/shell/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
      {
        path: 'dashboard',
        ...screen('/dashboard'),
        loadComponent: () => import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
      },
      {
        path: 'claims',
        ...screen('/claims'),
        loadComponent: () => import('./features/claims/pipeline/pipeline.component').then((m) => m.PipelineComponent),
      },
      {
        path: 'claims/:id',
        ...screen('/claims', 'Claim'),
        loadComponent: () =>
          import('./features/claims/workspace/claim-workspace.component').then((m) => m.ClaimWorkspaceComponent),
      },
      {
        path: 'upload',
        ...screen('/upload'),
        loadComponent: () => import('./features/upload/upload.component').then((m) => m.UploadComponent),
      },
      {
        // Closed while the app is HR-only (WORKFLOW=HR_ONLY on the server).
        path: 'audit',
        ...screen('/audit'),
        canActivate: [roleGuard, fullWorkflowGuard],
        loadComponent: () => import('./features/audit/audit-review.component').then((m) => m.AuditReviewComponent),
      },
      {
        path: 'payouts',
        ...screen('/payouts'),
        loadComponent: () => import('./features/payouts/payouts.component').then((m) => m.PayoutsComponent),
      },
      {
        path: 'employees',
        ...screen('/employees'),
        loadComponent: () => import('./features/employees/employee-list.component').then((m) => m.EmployeeListComponent),
      },
      {
        path: 'employees/:id',
        ...screen('/employees', 'Employee'),
        loadComponent: () =>
          import('./features/employees/employee-detail.component').then((m) => m.EmployeeDetailComponent),
      },
      {
        path: 'reports',
        ...screen('/reports'),
        loadComponent: () => import('./features/reports/reports.component').then((m) => m.ReportsComponent),
      },
      {
        path: 'rules',
        ...screen('/rules'),
        loadComponent: () => import('./features/rules/rules.component').then((m) => m.RulesComponent),
      },
      {
        path: 'admin/users',
        ...screen('/admin/users'),
        loadComponent: () => import('./features/admin/users.component').then((m) => m.UsersComponent),
      },
      {
        // Design demo for the client's approval: Admin only, not in the menu.
        path: 'design',
        canActivate: [roleGuard],
        data: { roles: ['ADMIN'] },
        title: `Design — ${APP}`,
        loadComponent: () => import('./features/design/design.component').then((m) => m.DesignComponent),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
