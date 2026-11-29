import { describe, expect, it } from 'vitest';
import {
  convertAmount,
  convertTemperature,
  formatQuantity,
  normalizeUnit,
  parseQuantity,
  practicalQuantity,
} from './units.js';

describe('recipe quantities and units', () => {
  it('parses decimals, mixed fractions, and familiar Unicode fractions', () => {
    expect(parseQuantity('1 1/2')).toBe(1.5);
    expect(parseQuantity('2½')).toBe(2.5);
    expect(parseQuantity('¾')).toBe(0.75);
    expect(parseQuantity('1/0')).toBeNull();
    expect(formatQuantity(1.625)).toBe('1 5/8');
  });

  it('normalizes common aliases while preserving an explicit unit model', () => {
    expect(normalizeUnit('Tablespoons')).toBe('tbsp');
    expect(normalizeUnit('fluid ounces')).toBe('fl oz');
    expect(normalizeUnit('handful')).toBeNull();
  });

  it('converts within dimensions and requires density across weight and volume', () => {
    expect(convertAmount(1, 'lb', 'oz').amount).toBeCloseTo(16);
    const missingDensity = convertAmount(1, 'cup', 'g');
    expect(missingDensity.amount).toBeNull();
    expect(missingDensity.warning).toContain('density');
    expect(convertAmount(1, 'cup', 'g', { densityGramsPerMl: 0.5 }).amount).toBeCloseTo(118.294, 3);
  });

  it('provides separate practical suggestions and temperature conversion', () => {
    expect(practicalQuantity(0.31, 'cup')).toEqual({ amount: 0.25, display: '1/4 cup' });
    expect(convertTemperature(350, 'F', 'C')).toBeCloseTo(176.667, 3);
  });
});
