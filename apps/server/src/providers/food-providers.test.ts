import { describe, expect, it } from 'vitest';
import { OpenFoodFactsProvider, UsdaFoodDataProvider } from './food-providers.js';

describe('food providers', () => {
  it('maps Open Food Facts per-100g nutrients into a review record', async () => {
    const provider = new OpenFoodFactsProvider(
      'RecipeLab/Test',
      mockFetch({
        status: 1,
        product: {
          code: '0123456789012',
          product_name: 'Plain Yogurt',
          brands: 'Kitchen Dairy',
          nutriments: {
            'energy-kcal_100g': 61,
            proteins_100g: 3.5,
            carbohydrates_100g: 4.7,
            fat_100g: 3.3,
          },
        },
      }),
    );
    await expect(provider.lookupBarcode('0123456789012')).resolves.toMatchObject({
      source: 'open_food_facts',
      name: 'Plain Yogurt',
      servingValue: 100,
      servingUnit: 'g',
      nutrition: { calories: 61, proteinGrams: 3.5, carbohydrateGrams: 4.7, fatGrams: 3.3 },
      missingNutritionFields: [],
    });
  });

  it('flags provider nutrition gaps for mandatory review', async () => {
    const provider = new OpenFoodFactsProvider(
      'RecipeLab/Test',
      mockFetch({
        status: 1,
        product: {
          code: '0123456789012',
          product_name: 'Incomplete Product',
          nutriments: { 'energy-kcal_100g': 50 },
        },
      }),
    );
    const result = await provider.lookupBarcode('0123456789012');
    expect(result?.missingNutritionFields).toEqual([
      'proteinGrams',
      'carbohydrateGrams',
      'fatGrams',
    ]);
  });

  it('maps USDA nutrient numbers into generic-food records', async () => {
    const provider = new UsdaFoodDataProvider(
      'test-key',
      'RecipeLab/Test',
      mockFetch({
        foods: [
          {
            fdcId: 123,
            description: 'CARROTS, RAW',
            foodNutrients: [
              { nutrientNumber: '208', value: 41 },
              { nutrientNumber: '203', value: 0.93 },
              { nutrientNumber: '205', value: 9.58 },
              { nutrientNumber: '204', value: 0.24 },
            ],
          },
        ],
      }),
    );
    const results = await provider.search('carrots');
    expect(results[0]).toMatchObject({
      source: 'usda',
      sourceId: '123',
      name: 'CARROTS, RAW',
      nutrition: { calories: 41, proteinGrams: 0.93, carbohydrateGrams: 9.58, fatGrams: 0.24 },
    });
  });
});

function mockFetch(body: unknown): typeof fetch {
  return async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
}
