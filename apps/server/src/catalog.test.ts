import { describe, expect, it } from 'vitest';
import { catalogQuerySchema } from '@recipe-lab/shared';
import { filterAndSortCatalog, type CatalogEntry } from './catalog.js';

describe('catalog filtering', () => {
  it('combines ranges, all/any terms, exclusions, source, and nutrition basis', () => {
    const entries = [
      entry('Garlic pasta', {
        tags: ['Italian', 'Weeknight'],
        ingredientNames: ['Garlic', 'Pasta'],
        sourceName: 'Test Kitchen',
        calories: 420,
      }),
      entry('Tomato toast', {
        tags: ['Vegetarian'],
        ingredientNames: ['Tomato', 'Bread'],
        sourceName: 'Home Notes',
        calories: 280,
      }),
    ];
    const query = catalogQuerySchema.parse({
      filters: {
        includeTags: ['Italian', 'Weeknight'],
        tagMode: 'all',
        includeIngredients: ['garlic'],
        excludeIngredients: ['tomato'],
        calories: { min: 400, max: 450 },
        source: 'test',
      },
    });
    expect(filterAndSortCatalog(entries, query).map((item) => item.title)).toEqual([
      'Garlic pasta',
    ]);
  });

  it('keeps filtering and sorting responsive for a large seeded catalog', () => {
    const entries = Array.from({ length: 5_000 }, (_, index) =>
      entry(`Recipe ${String(index).padStart(4, '0')}`, {
        tags: index % 2 ? ['Weeknight'] : ['Weekend'],
        ingredientNames: index % 3 ? ['Garlic'] : ['Tomato'],
        calories: 100 + (index % 600),
      }),
    );
    const query = catalogQuerySchema.parse({
      search: 'recipe',
      sort: 'calories',
      filters: {
        includeTags: ['Weeknight'],
        includeIngredients: ['Garlic'],
        calories: { min: 200, max: 450 },
      },
    });
    const started = performance.now();
    const result = filterAndSortCatalog(entries, query);
    expect(result.length).toBeGreaterThan(500);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

function entry(
  title: string,
  overrides: {
    tags?: string[];
    ingredientNames?: string[];
    sourceName?: string;
    calories?: number;
  },
): CatalogEntry {
  const calories = overrides.calories ?? 300;
  return {
    id: '00000000-0000-4000-8000-000000000001',
    entityType: 'recipe',
    entityId: '00000000-0000-4000-8000-000000000001',
    title,
    description: '',
    yieldLabel: '4 servings',
    servings: 4,
    totalMinutes: 30,
    favorite: false,
    makeAgain: null,
    rating: null,
    ready: true,
    archived: false,
    coverThumbnailUrl: null,
    tags: overrides.tags ?? [],
    nutritionPerServing: {
      calories,
      proteinGrams: 20,
      carbohydrateGrams: 40,
      fatGrams: 10,
    },
    nutritionWholeRecipe: {
      calories: calories * 4,
      proteinGrams: 80,
      carbohydrateGrams: 160,
      fatGrams: 40,
    },
    selectedVariantId: null,
    selectedVariantName: null,
    matchingVariantNames: [],
    sourceName: overrides.sourceName ?? null,
    ingredientNames: overrides.ingredientNames ?? [],
    completionCount: 0,
    lastCookedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    searchText:
      `${title} ${(overrides.tags ?? []).join(' ')} ${(overrides.ingredientNames ?? []).join(' ')}`.toLocaleLowerCase(),
  };
}
