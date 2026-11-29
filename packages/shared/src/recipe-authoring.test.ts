import { describe, expect, it } from 'vitest';
import {
  applyVariantOverrides,
  calculateRecipeTiming,
  emptyRecipeDraft,
  parseIngredientList,
  parseInstructions,
  parseRecipeJsonLd,
  recipeSimilarity,
  scaleAndCombineIngredients,
  validateRecipeDraft,
  valueHash,
  type RecipeDraft,
} from './recipe-authoring.js';

function ids() {
  let value = 0;
  return () => `local-${++value}`;
}

describe('recipe authoring domain', () => {
  it('parses grouped ingredients conservatively for mandatory review', () => {
    const sections = parseIngredientList(
      '[Sauce]\n1 1/2 cups tomatoes, crushed\n1/4 tsp salt (optional)\nPepper to taste',
      ids(),
    );
    expect(sections).toHaveLength(1);
    expect(sections[0]?.name).toBe('Sauce');
    expect(sections[0]?.ingredients[0]).toMatchObject({
      quantity: 1.5,
      unit: 'cup',
      name: 'tomatoes',
      preparation: 'crushed',
    });
    expect(sections[0]?.ingredients[1]).toMatchObject({ optional: true, quantity: 0.25 });
    expect(sections[0]?.ingredients[2]).toMatchObject({ toTaste: true, quantity: null });
  });

  it('detects instruction prefills and calculates fixed overlap comments', () => {
    const parsed = parseInstructions('Heat the oven to 350\u00b0F.\nBake for 30 minutes.', ids());
    expect(parsed[0]).toMatchObject({ temperatureValue: 350, temperatureUnit: 'F' });
    expect(parsed[1]?.durationSeconds).toBe(1800);

    const steps: RecipeDraft['steps'] = [
      { ...parsed[0]!, id: 'prep', durationSeconds: 300, activityType: 'active' },
      {
        ...parsed[1]!,
        id: 'bake',
        durationSeconds: 1800,
        activityType: 'hands_off',
        dependsOnStepIds: ['prep'],
      },
      {
        ...parsed[0]!,
        id: 'sauce',
        body: 'Make sauce.',
        durationSeconds: 600,
        activityType: 'active',
        dependsOnStepIds: ['prep'],
      },
    ];
    const timing = calculateRecipeTiming(steps, ids());
    expect(timing.totalSeconds).toBe(2100);
    expect(timing.activeSeconds).toBe(900);
    expect(timing.comments[0]?.comment).toContain('begin step 3');
  });

  it('validates review gaps while separating warnings from structural errors', () => {
    const draft = emptyRecipeDraft({ title: 'Soup' });
    expect(validateRecipeDraft(draft)).toEqual([
      expect.objectContaining({ path: 'sections', severity: 'error' }),
      expect.objectContaining({ path: 'steps', severity: 'error' }),
    ]);
    const parsed = {
      ...draft,
      sections: parseIngredientList('1 cup stock', ids()),
      steps: parseInstructions('Simmer for 10 minutes.', ids()),
    };
    expect(validateRecipeDraft(parsed)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          message: expect.stringContaining('library'),
        }),
        expect.objectContaining({
          severity: 'warning',
          message: expect.stringContaining('Classify'),
        }),
      ]),
    );
  });

  it('applies typed variant overrides and hashes base values deterministically', () => {
    const draft = emptyRecipeDraft({ title: 'Base', description: 'Original' });
    const resolved = applyVariantOverrides(draft, [
      { fieldPath: 'title', value: 'Spicy base' },
      { fieldPath: 'servings', value: 6 },
    ]);
    expect(resolved.title).toBe('Spicy base');
    expect(resolved.servings).toBe(6);
    expect(valueHash({ b: 2, a: 1 })).toBe(valueHash({ a: 1, b: 2 }));
  });

  it('scales pinned component ingredients without mutating either snapshot', () => {
    const parent = emptyRecipeDraft({ title: 'Dinner' });
    const component = {
      ...emptyRecipeDraft({ title: 'Sauce', yieldLabel: '2 cups' }),
      yieldAmount: 2,
      yieldUnit: 'cup',
      sections: parseIngredientList('2 cups tomatoes', ids()),
    };
    const combined = scaleAndCombineIngredients(parent, [
      {
        reference: {
          id: 'component',
          componentRecipeId: '00000000-0000-4000-8000-000000000001',
          componentRevisionId: '00000000-0000-4000-8000-000000000002',
          recipeTitle: 'Sauce',
          revisionNumber: 2,
          requiredYield: 1,
          requiredYieldUnit: 'cup',
        },
        snapshot: component,
      },
    ]);
    expect(combined.sections[0]?.ingredients[0]?.quantity).toBe(1);
    expect(component.sections[0]?.ingredients[0]?.quantity).toBe(2);
  });

  it('imports only Recipe JSON-LD and produces high-confidence duplicate signals', () => {
    const value = {
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: 'Tomato Soup',
      recipeYield: '4 servings',
      recipeIngredient: ['2 cups tomatoes', '1 tsp salt'],
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'Simmer for 20 minutes.' },
        { '@type': 'HowToStep', text: 'Blend until smooth.' },
      ],
    };
    const imported = parseRecipeJsonLd(value, 'https://recipes.example/soup', ids());
    expect(imported).toMatchObject({
      title: 'Tomato Soup',
      servings: 4,
      sourceName: 'recipes.example',
    });
    expect(imported?.steps).toHaveLength(2);
    expect(recipeSimilarity(imported!, structuredClone(imported!))).toBe(1);
    expect(parseRecipeJsonLd({ '@type': 'Article' }, 'https://example.com', ids())).toBeNull();
  });
});
