import type { AppConfig } from '../config.js';
import type { ProviderFood } from '@recipe-lab/shared';

type FetchImplementation = typeof fetch;
type MacroField = keyof ProviderFood['nutrition'];

export class ProviderError extends Error {
  readonly statusCode = 502;

  constructor(message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}

export class OpenFoodFactsProvider {
  constructor(
    private readonly userAgent: string,
    private readonly fetchImplementation: FetchImplementation = fetch,
  ) {}

  async lookupBarcode(barcode: string): Promise<ProviderFood | null> {
    const fields = [
      'code',
      'product_name',
      'brands',
      'nutriments',
      'serving_quantity',
      'serving_quantity_unit',
    ].join(',');
    let response: Response;
    try {
      response = await this.fetchImplementation(
        `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${fields}`,
        {
          headers: { 'user-agent': this.userAgent, accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        },
      );
    } catch {
      throw new ProviderError('Open Food Facts could not be reached. Enter the product manually.');
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new ProviderError('Open Food Facts is temporarily unavailable.');
    const body = (await response.json()) as {
      status?: number;
      product?: Record<string, unknown>;
    };
    if (body.status !== 1 || !body.product) return null;
    const product = body.product;
    const name = textValue(product.product_name);
    if (!name) return null;
    const nutriments = isRecord(product.nutriments) ? product.nutriments : {};
    const nutrition = readMacros(nutriments, {
      calories: 'energy-kcal_100g',
      proteinGrams: 'proteins_100g',
      carbohydrateGrams: 'carbohydrates_100g',
      fatGrams: 'fat_100g',
    });
    return {
      source: 'open_food_facts',
      sourceId: textValue(product.code) ?? barcode,
      name,
      brand: textValue(product.brands),
      barcode,
      servingValue: 100,
      servingUnit: 'g',
      nutrition: nutrition.values,
      missingNutritionFields: nutrition.missing,
    };
  }
}

export class UsdaFoodDataProvider {
  constructor(
    private readonly apiKey: string,
    private readonly userAgent: string,
    private readonly fetchImplementation: FetchImplementation = fetch,
  ) {}

  async search(query: string): Promise<ProviderFood[]> {
    let response: Response;
    try {
      response = await this.fetchImplementation(
        `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(this.apiKey)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            'user-agent': this.userAgent,
          },
          body: JSON.stringify({ query, pageSize: 10 }),
          signal: AbortSignal.timeout(8_000),
        },
      );
    } catch {
      throw new ProviderError(
        'USDA FoodData Central could not be reached. Create the ingredient manually.',
      );
    }
    if (!response.ok) throw new ProviderError('USDA FoodData Central is temporarily unavailable.');
    const body = (await response.json()) as { foods?: unknown[] };
    return (body.foods ?? []).flatMap((unknownFood) => {
      if (!isRecord(unknownFood)) return [];
      const sourceId = numberValue(unknownFood.fdcId)?.toString();
      const name = textValue(unknownFood.description);
      if (!sourceId || !name) return [];
      const nutrientRows = Array.isArray(unknownFood.foodNutrients)
        ? unknownFood.foodNutrients.filter(isRecord)
        : [];
      const nutrientsByNumber = new Map(
        nutrientRows.map((nutrient) => [String(nutrient.nutrientNumber), nutrient.value]),
      );
      const nutrition = readMacros(Object.fromEntries(nutrientsByNumber), {
        calories: '208',
        proteinGrams: '203',
        carbohydrateGrams: '205',
        fatGrams: '204',
      });
      return [
        {
          source: 'usda' as const,
          sourceId,
          name,
          brand: textValue(unknownFood.brandOwner) ?? textValue(unknownFood.brandName),
          barcode: textValue(unknownFood.gtinUpc),
          servingValue: 100,
          servingUnit: 'g',
          nutrition: nutrition.values,
          missingNutritionFields: nutrition.missing,
        },
      ];
    });
  }
}

/** Canned Open Food Facts responses — no outbound network in demo mode. */
export class DemoOpenFoodFactsProvider {
  async lookupBarcode(barcode: string): Promise<ProviderFood | null> {
    const canned = DEMO_BARCODES[barcode];
    if (canned) return { ...canned, barcode, sourceId: barcode };
    // Any other scan still returns a synthetic product so the UI stays usable offline.
    return {
      source: 'open_food_facts',
      sourceId: barcode,
      name: 'Sandbox Pantry Staple',
      brand: 'Demo Kitchen Co.',
      barcode,
      servingValue: 100,
      servingUnit: 'g',
      nutrition: {
        calories: 120,
        proteinGrams: 4,
        carbohydrateGrams: 18,
        fatGrams: 3,
      },
      missingNutritionFields: [],
    };
  }
}

/** Canned USDA search — no API key / outbound call in demo mode. */
export class DemoUsdaFoodDataProvider {
  async search(query: string): Promise<ProviderFood[]> {
    const needle = query.trim().toLocaleLowerCase();
    return DEMO_USDA_FOODS.filter((food) => food.name.toLocaleLowerCase().includes(needle)).slice(
      0,
      10,
    );
  }
}

const DEMO_BARCODES: Record<string, Omit<ProviderFood, 'barcode' | 'sourceId'> & { sourceId?: string }> =
  {
    '0000000000001': {
      source: 'open_food_facts',
      name: 'Demo Kitchen Olive Oil',
      brand: 'Demo Kitchen Co.',
      servingValue: 15,
      servingUnit: 'ml',
      nutrition: {
        calories: 120,
        proteinGrams: 0,
        carbohydrateGrams: 0,
        fatGrams: 14,
      },
      missingNutritionFields: [],
    },
    '0000000000002': {
      source: 'open_food_facts',
      name: 'Sandbox Rolled Oats',
      brand: 'Sandbox Mills',
      servingValue: 40,
      servingUnit: 'g',
      nutrition: {
        calories: 150,
        proteinGrams: 5,
        carbohydrateGrams: 27,
        fatGrams: 3,
      },
      missingNutritionFields: [],
    },
  };

const DEMO_USDA_FOODS: ProviderFood[] = [
  {
    source: 'usda',
    sourceId: 'demo-1001',
    name: 'Demo Kitchen Chicken Breast, raw',
    brand: null,
    barcode: null,
    servingValue: 100,
    servingUnit: 'g',
    nutrition: {
      calories: 120,
      proteinGrams: 22.5,
      carbohydrateGrams: 0,
      fatGrams: 2.6,
    },
    missingNutritionFields: [],
  },
  {
    source: 'usda',
    sourceId: 'demo-1002',
    name: 'Sandbox Sourdough Flour',
    brand: null,
    barcode: null,
    servingValue: 100,
    servingUnit: 'g',
    nutrition: {
      calories: 364,
      proteinGrams: 10,
      carbohydrateGrams: 76,
      fatGrams: 1,
    },
    missingNutritionFields: [],
  },
  {
    source: 'usda',
    sourceId: 'demo-1003',
    name: 'Demo Garden Tomato, raw',
    brand: null,
    barcode: null,
    servingValue: 100,
    servingUnit: 'g',
    nutrition: {
      calories: 18,
      proteinGrams: 0.9,
      carbohydrateGrams: 3.9,
      fatGrams: 0.2,
    },
    missingNutritionFields: [],
  },
];

export function createFoodProviders(config: AppConfig) {
  if (config.demoMode) {
    return {
      openFoodFacts: new DemoOpenFoodFactsProvider(),
      usda: new DemoUsdaFoodDataProvider(),
    };
  }
  return {
    openFoodFacts: new OpenFoodFactsProvider(config.providerUserAgent),
    usda: config.usdaApiKey
      ? new UsdaFoodDataProvider(config.usdaApiKey, config.providerUserAgent)
      : null,
  };
}

function readMacros(record: Record<string, unknown>, fields: Record<MacroField, string>) {
  const missing: MacroField[] = [];
  const values = {} as ProviderFood['nutrition'];
  for (const [macro, providerField] of Object.entries(fields) as Array<[MacroField, string]>) {
    const value = numberValue(record[providerField]);
    if (value == null || value < 0) {
      values[macro] = 0;
      missing.push(macro);
    } else {
      values[macro] = value;
    }
  }
  return { values, missing };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function textValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))
    return Number(value);
  return null;
}
