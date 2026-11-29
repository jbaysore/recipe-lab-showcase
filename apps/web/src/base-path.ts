import { normalizeBasePath, stripBasePath, withBasePath } from '@recipe-lab/shared';

/** Vite `BASE_URL` is `/` or `/recipe/` (trailing slash). */
export function getBasePath(): string {
  return normalizeBasePath(import.meta.env.BASE_URL);
}

export function appPath(path: string): string {
  return withBasePath(getBasePath(), path);
}

export function routePath(pathname = window.location.pathname): string {
  return stripBasePath(getBasePath(), pathname);
}

/** Prefix root-relative API/media paths for fetch and <img src>. */
export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getBasePath();
  if (base && (path === base || path.startsWith(`${base}/`))) return path;
  return appPath(path.startsWith('/') ? path : `/${path}`);
}

export function go(path: string, replace = false) {
  const full = appPath(path);
  if (window.location.pathname === full) return;
  window.history[replace ? 'replaceState' : 'pushState']({}, '', full);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0 });
}
