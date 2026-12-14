/**
 * Relative on purpose: the dev server proxies /api to the backend (proxy.conf.json),
 * and in production Nginx serves the app and the API from the same origin.
 * Same origin = no CORS preflight and no host baked into the bundle.
 */
export const API_BASE_URL = '/api';
