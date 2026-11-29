import { describe, expect, it } from 'vitest';
import { passwordSchema, recipeCreateSchema, recipePatchSchema } from './index.js';

describe('shared input contracts', () => {
  it('requires a reasonably strong owner password', () => {
    expect(passwordSchema.safeParse('too-short').success).toBe(false);
    expect(passwordSchema.safeParse('0123456789').success).toBe(true);
    expect(passwordSchema.safeParse('a useful long password').success).toBe(true);
  });

  it('normalizes a minimal recipe draft with safe defaults', () => {
    expect(recipeCreateSchema.parse({ title: '  Tomato soup  ' })).toEqual({
      title: 'Tomato soup',
      description: '',
      yieldLabel: '1 batch',
      servings: null,
      totalMinutes: null,
      ready: false,
    });
  });

  it('rejects an empty recipe patch', () => {
    expect(recipePatchSchema.safeParse({}).success).toBe(false);
  });
});
