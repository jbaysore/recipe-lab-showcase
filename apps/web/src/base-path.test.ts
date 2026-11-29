import { describe, expect, it } from 'vitest';
import { normalizeBasePath, stripBasePath, withBasePath } from '@recipe-lab/shared';

describe('web route base path matching', () => {
  it('strips /recipe before comparing app routes', () => {
    const base = normalizeBasePath('/recipe');
    expect(stripBasePath(base, '/recipe/login')).toBe('/login');
    expect(stripBasePath(base, '/recipe/recipes/11111111-1111-4111-8111-111111111111')).toBe(
      '/recipes/11111111-1111-4111-8111-111111111111',
    );
    expect(withBasePath(base, '/api/health')).toBe('/recipe/api/health');
    expect(withBasePath('', '/api/health')).toBe('/api/health');
  });
});
