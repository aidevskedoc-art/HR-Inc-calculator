import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { SystemService } from '../services/system.service';
import { Role } from '../models/user.model';

/** Where every signed-in session lands. Open to all roles, so a denied screen can't loop. */
export const LANDING_PATH = '/dashboard';

export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.isAuthenticated() ? true : inject(Router).parseUrl('/login');
};

export const loginRedirectGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.isAuthenticated() ? inject(Router).parseUrl(LANDING_PATH) : true;
};

/** A fresh or reset account must change its password first (the server enforces this too). */
export const mustChangePasswordGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.mustChangePassword() ? inject(Router).parseUrl('/change-password') : true;
};

/**
 * Screen-level role check from route data: { roles: Role[] }.
 * This only hides screens. The real protection is requireRole() on every API.
 */
export const roleGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const roles = (route.data['roles'] as Role[] | undefined) ?? [];
  return roles.length === 0 || auth.hasRole(...roles) ? true : inject(Router).parseUrl(LANDING_PATH);
};

/** Screens of the Internal Audit step stay closed while the app is HR-only (the server refuses their actions too). */
export const fullWorkflowGuard: CanActivateFn = () => {
  const router = inject(Router);
  return inject(SystemService).ready().pipe(
    map((s) => (s.workflow === 'FULL' ? true : router.parseUrl(LANDING_PATH))),
    catchError(() => of(router.parseUrl(LANDING_PATH))),
  );
};
