import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, tap } from 'rxjs';
import { API_BASE_URL } from '../config/api.config';
import { Role, User } from '../models/user.model';

// sessionStorage, not localStorage: the session ends when the tab closes.
// Keys are named for this app so another app on the same host can't read them.
const TOKEN_KEY = 'mcr-token';
const USER_KEY = 'mcr-user';

export interface LoginResult {
  ok: boolean;
  error?: string;
  mustChangePassword?: boolean;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  private readonly _token = signal<string | null>(sessionStorage.getItem(TOKEN_KEY));
  private readonly _user = signal<User | null>(readUser());

  readonly token = this._token.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isAuthenticated = computed(() => !!this._token() && !!this._user());
  readonly role = computed<Role | null>(() => this._user()?.role ?? null);
  readonly mustChangePassword = computed(() => !!this._user()?.mustChangePassword);
  readonly initials = computed(() => initialsOf(this._user()?.fullName ?? ''));

  hasRole(...roles: Role[]): boolean {
    const r = this.role();
    return !!r && roles.includes(r);
  }

  login(username: string, password: string): Observable<LoginResult> {
    return this.http.post<{ token: string; user: User }>(`${API_BASE_URL}/auth/login`, { username, password }).pipe(
      map(({ token, user }) => {
        this.setSession(token, user);
        return { ok: true, mustChangePassword: user.mustChangePassword };
      }),
      catchError((err: HttpErrorResponse) => {
        const message =
          err.status === 0
            ? 'Cannot reach the server. Check your network connection.'
            : (err.error?.error ?? 'Sign-in failed. Please try again.');
        return of({ ok: false, error: message });
      }),
    );
  }

  /** Re-reads the profile from the server, so role and unit changes apply without signing out. */
  refreshProfile(): void {
    if (!this._token()) return;
    this.http.get<User>(`${API_BASE_URL}/auth/me`).subscribe({
      next: (user) => this.setSession(this._token()!, user),
      error: () => undefined, // a 401 already signs out through the interceptor
    });
  }

  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.http
      .put<{ ok: true; token: string }>(`${API_BASE_URL}/auth/change-password`, { currentPassword, newPassword })
      .pipe(
        tap(({ token }) => {
          const user = this._user();
          if (user) this.setSession(token, { ...user, mustChangePassword: false });
        }),
        map(() => undefined),
      );
  }

  /** Tells the server to invalidate this user's tokens, then clears the session locally either way. */
  logout(): void {
    if (this._token()) {
      this.http.post(`${API_BASE_URL}/auth/logout`, {}).subscribe({ error: () => undefined });
    }
    this.clearSession();
  }

  /** Local-only sign-out, used when the server has already rejected the token. */
  clearSession(): void {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    this._token.set(null);
    this._user.set(null);
  }

  private setSession(token: string, user: User): void {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    this._token.set(token);
    this._user.set(user);
  }
}

function readUser(): User | null {
  try {
    const raw = sessionStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
