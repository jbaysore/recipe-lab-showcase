/** Empty or `/` means no prefix. Otherwise a single segment like `/recipe` (no trailing slash). */
export function normalizeBasePath(value: string | undefined | null): string {
  if (value == null) return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed === '/') return '';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '');
}

export function withBasePath(basePath: string, path: string): string {
  const normalized = normalizeBasePath(basePath);
  if (!normalized) return path.startsWith('/') ? path : `/${path}`;
  if (path === '/' || path === '') return `${normalized}/`;
  return `${normalized}${path.startsWith('/') ? path : `/${path}`}`;
}

export function stripBasePath(basePath: string, pathname: string): string {
  const normalized = normalizeBasePath(basePath);
  if (!normalized) return pathname || '/';
  if (pathname === normalized || pathname === `${normalized}/`) return '/';
  if (pathname.startsWith(`${normalized}/`)) {
    const rest = pathname.slice(normalized.length);
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  return pathname || '/';
}
