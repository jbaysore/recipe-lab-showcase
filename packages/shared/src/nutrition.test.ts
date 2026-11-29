import { describe, expect, it } from 'vitest';
import { estimateNutrition, roundMacros } from './nutrition.js';

describe('nutrition estimates', () => {
  it('combines generic and exact-product records and scales per serving', () => {
    const estimate = estimateNutrition(
      [
        {
          id: 'flour',
          name: 'Flour',
          quantity: 2,
          unit: 'cup',
          densityGramsPerMl: 0.5,
          genericPer100g: {
            calories: 364,
            proteinGrams: 10,
            carbohydrateGrams: 76,
            fatGrams: 1,
          },
        },
        {
          id: 'milk',
          name: 'Milk',
          quantity: 2,
          unit: 'cup',
          densityGramsPerMl: 1.03,
          product: {
            servingAmount: 244,
            servingUnit: 'g',
            macrosPerServing: {
              calories: 149,
              proteinGrams: 8,
              carbohydrateGrams: 12,
              fatGrams: 8,
            },
          },
        },
        {
          id: 'oil',
          name: 'Oil',
          quantity: 1,
          unit: 'tbsp',
          optional: true,
          included: false,
          genericPer100g: {
            calories: 884,
            proteinGrams: 0,
            carbohydrateGrams: 0,
            fatGrams: 100,
          },
        },
      ],
      4,
    );
    expect(estimate.warnings).toEqual([]);
    expect(estimate.includedLineIds).toEqual(['flour', 'milk']);
    expect(roundMacros(estimate.batch)).toEqual({
      calories: 1159,
      proteinGrams: 40,
      carbohydrateGrams: 204,
      fatGrams: 18,
    });
    expect(roundMacros(estimate.perServing!)).toEqual({
      calories: 290,
      proteinGrams: 10,
      carbohydrateGrams: 51,
      fatGrams: 5,
    });
  });

  it('does not invent values when nutrition or density is missing', () => {
    const estimate = estimateNutrition(
      [
        { id: 'salt', name: 'Salt', quantity: null, unit: null, toTaste: true },
        {
          id: 'honey',
          name: 'Honey',
          quantity: 1,
          unit: 'cup',
          genericPer100g: {
            calories: 304,
            proteinGrams: 0,
            carbohydrateGrams: 82,
            fatGrams: 0,
          },
        },
        { id: 'mystery', name: 'Mystery', quantity: 1, unit: 'oz' },
      ],
      null,
    );
    expect(estimate.batch).toEqual({
      calories: 0,
      proteinGrams: 0,
      carbohydrateGrams: 0,
      fatGrams: 0,
    });
    expect(estimate.perServing).toBeNull();
    expect(estimate.warnings).toHaveLength(2);
    expect(estimate.warnings[0]).toContain('density');
    expect(estimate.warnings[1]).toContain('no nutrition record');
  });
});
