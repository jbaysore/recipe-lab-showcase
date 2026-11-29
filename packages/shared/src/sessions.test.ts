import { describe, expect, it } from 'vitest';
import { emptyRecipeDraft } from './recipe-authoring.js';
import {
  applySessionStateToDraft,
  buildCompletionSnapshot,
  emptySessionState,
  projectPreparationView,
  scaleDraftQuantities,
  timerRemainingSeconds,
} from './sessions.js';

describe('cooking session helpers', () => {
  it('scales quantities and servings without mutating the authored draft', () => {
    const draft = emptyRecipeDraft({ title: 'Soup', servings: 4 });
    draft.sections = [
      {
        id: 's1',
        name: 'Main',
        ingredients: [
          {
            id: 'i1',
            rawText: '1 cup stock',
            name: 'stock',
            ingredientId: null,
            quantity: 1,
            unit: 'cup',
            preparation: null,
            optional: false,
            toTaste: false,
            defaultProductId: null,
          },
        ],
      },
    ];
    const scaled = scaleDraftQuantities(draft, 0.5);
    expect(scaled.servings).toBe(2);
    expect(scaled.sections[0]?.ingredients[0]?.quantity).toBe(0.5);
    expect(draft.sections[0]?.ingredients[0]?.quantity).toBe(1);
  });

  it('toggles optional ingredients and accepts practical amounts for session nutrition', () => {
    const draft = emptyRecipeDraft({ title: 'Salad', servings: 2 });
    draft.sections = [
      {
        id: 's1',
        name: '',
        ingredients: [
          {
            id: 'base',
            rawText: '100 g lettuce',
            name: 'lettuce',
            ingredientId: '11111111-1111-4111-8111-111111111111',
            quantity: 100,
            unit: 'g',
            preparation: null,
            optional: false,
            toTaste: false,
            defaultProductId: null,
          },
          {
            id: 'opt',
            rawText: '0.31 cup dressing',
            name: 'dressing',
            ingredientId: '22222222-2222-4222-8222-222222222222',
            quantity: 0.31,
            unit: 'cup',
            preparation: null,
            optional: true,
            toTaste: false,
            defaultProductId: null,
          },
        ],
      },
    ];
    const lookup = new Map([
      [
        'base',
        {
          genericPer100g: {
            calories: 15,
            proteinGrams: 1,
            carbohydrateGrams: 3,
            fatGrams: 0,
          },
        },
      ],
      [
        'opt',
        {
          genericPer100g: {
            calories: 400,
            proteinGrams: 0,
            carbohydrateGrams: 10,
            fatGrams: 40,
          },
          conversionFactor: 240,
        },
      ],
    ]);

    const excluded = projectPreparationView({
      draft,
      scale: 1,
      state: emptySessionState(),
      nutritionLookup: lookup,
    });
    expect(excluded.ingredients.find((line) => line.id === 'opt')?.included).toBe(false);
    expect(excluded.nutritionBatch.calories).toBe(15);
    expect(excluded.ingredients.find((line) => line.id === 'opt')?.practicalSuggestion).toEqual({
      quantity: 0.25,
      unit: 'cup',
      display: '1/4 cup',
    });

    const included = projectPreparationView({
      draft,
      scale: 1,
      state: {
        ...emptySessionState(),
        optionalIncluded: { opt: true },
        practicalAccepted: { opt: { quantity: 0.25, unit: 'cup' } },
      },
      nutritionLookup: lookup,
    });
    expect(included.ingredients.find((line) => line.id === 'opt')?.quantity).toBe(0.25);
    expect(included.nutritionBatch.calories).toBeGreaterThan(15);
  });

  it('applies manual ingredient replacements only inside the session draft', () => {
    const draft = emptyRecipeDraft({ title: 'Pasta' });
    draft.sections = [
      {
        id: 's1',
        name: '',
        ingredients: [
          {
            id: 'i1',
            rawText: '100 g spaghetti',
            name: 'spaghetti',
            ingredientId: null,
            quantity: 100,
            unit: 'g',
            preparation: null,
            optional: false,
            toTaste: false,
            defaultProductId: null,
          },
        ],
      },
    ];
    const replaced = applySessionStateToDraft(draft, {
      ...emptySessionState(),
      ingredientReplacements: {
        i1: {
          name: 'bucatini',
          ingredientId: null,
          productId: null,
          quantity: 120,
          unit: 'g',
          preparation: null,
        },
      },
    });
    expect(replaced.sections[0]?.ingredients[0]?.name).toBe('bucatini');
    expect(draft.sections[0]?.ingredients[0]?.name).toBe('spaghetti');
  });

  it('computes remaining timer seconds from persisted end timestamps', () => {
    const now = new Date('2026-08-02T18:00:00.000Z');
    expect(
      timerRemainingSeconds(
        {
          state: 'running',
          endsAt: '2026-08-02T18:01:30.000Z',
          durationSeconds: 120,
          startedAt: '2026-08-02T17:59:30.000Z',
        },
        now,
      ),
    ).toBe(90);
    expect(
      timerRemainingSeconds(
        {
          state: 'paused',
          endsAt: null,
          durationSeconds: 45,
          startedAt: null,
        },
        now,
      ),
    ).toBe(45);
  });

  it('builds an immutable completion snapshot from the projected session', () => {
    const draft = emptyRecipeDraft({ title: 'Eggs', servings: 1, yieldLabel: '1 plate' });
    draft.sections = [
      {
        id: 's1',
        name: '',
        ingredients: [
          {
            id: 'egg',
            rawText: '2 count eggs',
            name: 'eggs',
            ingredientId: null,
            quantity: 2,
            unit: 'count',
            preparation: null,
            optional: false,
            toTaste: false,
            defaultProductId: null,
          },
        ],
      },
    ];
    const projection = projectPreparationView({
      draft,
      scale: 2,
      state: emptySessionState(),
      nutritionLookup: new Map(),
    });
    const snapshot = buildCompletionSnapshot({
      sessionId: '33333333-3333-4333-8333-333333333333',
      recipeId: '44444444-4444-4444-8444-444444444444',
      recipeTitle: 'Eggs',
      revisionId: '55555555-5555-4555-8555-555555555555',
      revisionNumber: 2,
      variantId: null,
      variantName: null,
      scale: 2,
      state: emptySessionState(),
      draft,
      projection,
      notes: 'Soft yolks',
      photoMediaIds: [],
      promotePhotoMediaIds: [],
    });
    expect(snapshot.scale).toBe(2);
    expect(snapshot.servings).toBe(2);
    expect(snapshot.ingredients[0]?.quantity).toBe(4);
    expect(snapshot.notes).toBe('Soft yolks');
  });
});
