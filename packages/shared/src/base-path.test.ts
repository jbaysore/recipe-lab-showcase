import { describe, expect, it } from 'vitest';
import { normalizeBasePath, stripBasePath, withBasePath } from './base-path.js';

describe('base path helpers', () => {
  it('normalizes empty and root to no prefix', () => {
    expect(normalizeBasePath('')).toBe('');
    expect(normalizeBasePath('/')).toBe('');
    expect(normalizeBasePath('  ')).toBe('');
    expect(normalizeBasePath('/recipe')).toBe('/recipe');
    expect(normalizeBasePath('/recipe/')).toBe('/recipe');
    expect(normalizeBasePath('recipe')).toBe('/recipe');
  });

  it('prefixes and strips application paths', () => {
    expect(withBasePath('/recipe', '/api/health')).toBe('/recipe/api/health');
    expect(withBasePath('/recipe', '/login')).toBe('/recipe/login');
    expect(withBasePath('', '/api/health')).toBe('/api/health');
    expect(stripBasePath('/recipe', '/recipe/login')).toBe('/login');
    expect(stripBasePath('/recipe', '/recipe')).toBe('/');
    expect(stripBasePath('/recipe', '/recipe/')).toBe('/');
    expect(stripBasePath('', '/login')).toBe('/login');
  });
});
