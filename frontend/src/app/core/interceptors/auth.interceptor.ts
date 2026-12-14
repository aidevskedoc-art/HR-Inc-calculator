import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { API_BASE_URL } from '../config/api.config';
import { AuthService } from '../services/auth.service';

/**
 * Adds the sign-in token to our own API calls only (never to third-party URLs),
 * and sends the user back to sign-in when the server says the session is over.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  const token = auth.token();
  const isOwnApi = req.url.startsWith(API_BASE_URL + '/');
  const authed = isOwnApi && token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

  return next(authed).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && isOwnApi) {
        if (err.status === 401 && token) {
          auth.clearSession();
          router.navigateByUrl('/login');
        } else if (err.status === 403 && err.error?.code === 'MUST_CHANGE_PASSWORD') {
          router.navigateByUrl('/change-password');
        }
      }
      return throwError(() => err);
    }),
  );
};
