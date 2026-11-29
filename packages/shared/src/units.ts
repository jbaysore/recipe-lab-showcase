export type UnitDimension = 'mass' | 'volume' | 'count';

export interface ConversionResult {
  amount: number | null;
  warning: string | null;
}

const unicodeFractions: Record<string, string> = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅐': '1/7',
  '⅑': '1/9',
  '⅒': '1/10',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅕': '1/5',
  '⅖': '2/5',
  '⅗': '3/5',
  '⅘': '4/5',
  '⅙': '1/6',
  '⅚': '5/6',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
};

const unitDefinitions = {
  g: { dimension: 'mass', toBase: 1 },
  kg: { dimension: 'mass', toBase: 1_000 },
  oz: { dimension: 'mass', toBase: 28.349523125 },
  lb: { dimension: 'mass', toBase: 453.59237 },
  ml: { dimension: 'volume', toBase: 1 },
  l: { dimension: 'volume', toBase: 1_000 },
  tsp: { dimension: 'volume', toBase: 4.92892159375 },
  tbsp: { dimension: 'volume', toBase: 14.78676478125 },
  'fl oz': { dimension: 'volume', toBase: 29.5735295625 },
  cup: { dimension: 'volume', toBase: 236.5882365 },
  pint: { dimension: 'volume', toBase: 473.176473 },
  quart: { dimension: 'volume', toBase: 946.352946 },
  gallon: { dimension: 'volume', toBase: 3_785.411784 },
  count: { dimension: 'count', toBase: 1 },
} as const satisfies Record<string, { dimension: UnitDimension; toBase: number }>;

export type SupportedUnit = keyof typeof unitDefinitions;

const unitAliases: Record<string, SupportedUnit> = {
  gram: 'g',
  grams: 'g',
  kilogram: 'kg',
  kilograms: 'kg',
  ounce: 'oz',
  ounces: 'oz',
  pound: 'lb',
  pounds: 'lb',
  milliliter: 'ml',
  milliliters: 'ml',
  litre: 'l',
  liter: 'l',
  litres: 'l',
  liters: 'l',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  'fluid ounce': 'fl oz',
  'fluid ounces': 'fl oz',
  cups: 'cup',
  pints: 'pint',
  quarts: 'quart',
  gallons: 'gallon',
  each: 'count',
  item: 'count',
  items: 'count',
};

export const supportedUnits = Object.keys(unitDefinitions) as SupportedUnit[];

export function parseQuantity(value: string): number | null {
  let normalized = value.trim();
  for (const [symbol, fraction] of Object.entries(unicodeFractions)) {
    normalized = normalized.replaceAll(symbol, ` ${fraction}`);
  }
  const parts = normalized.trim().split(/\s+/);
  if (parts.length === 0 || parts.length > 2) return null;
  let total = 0;
  for (const part of parts) {
    if (part.includes('/')) {
      const fractionParts = part.split('/');
      if (fractionParts.length !== 2) return null;
      const numerator = Number(fractionParts[0]);
      const denominator = Number(fractionParts[1]);
      if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0)
        return null;
      total += numerator / denominator;
    } else {
      const number = Number(part);
      if (!Number.isFinite(number)) return null;
      total += number;
    }
  }
  return total >= 0 ? total : null;
}

export function formatQuantity(value: number, denominator = 16) {
  if (!Number.isFinite(value)) return '—';
  const whole = Math.floor(value);
  const remainder = value - whole;
  let numerator = Math.round(remainder * denominator);
  if (numerator === denominator) return String(whole + 1);
  if (numerator === 0) return String(whole);
  const divisor = greatestCommonDivisor(numerator, denominator);
  numerator /= divisor;
  const reducedDenominator = denominator / divisor;
  return whole > 0
    ? `${whole} ${numerator}/${reducedDenominator}`
    : `${numerator}/${reducedDenominator}`;
}

export function normalizeUnit(value: string): SupportedUnit | null {
  const normalized = value.trim().toLocaleLowerCase().replace(/\.$/, '');
  if (normalized in unitDefinitions) return normalized as SupportedUnit;
  return unitAliases[normalized] ?? null;
}

export function unitDimension(unit: string): UnitDimension | null {
  const normalized = normalizeUnit(unit);
  return normalized ? unitDefinitions[normalized].dimension : null;
}

export function convertAmount(
  amount: number,
  fromUnit: string,
  toUnit: string,
  options: {
    densityGramsPerMl?: number | null | undefined;
    customFactor?: number | null | undefined;
  } = {},
): ConversionResult {
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (!from || !to)
    return { amount: null, warning: `Unsupported conversion: ${fromUnit} to ${toUnit}.` };
  if (options.customFactor && options.customFactor > 0) {
    return { amount: amount * options.customFactor, warning: null };
  }
  const fromDefinition = unitDefinitions[from];
  const toDefinition = unitDefinitions[to];
  if (fromDefinition.dimension === toDefinition.dimension) {
    return {
      amount: (amount * fromDefinition.toBase) / toDefinition.toBase,
      warning: null,
    };
  }

  const density = options.densityGramsPerMl;
  if (!density || density <= 0) {
    return {
      amount: null,
      warning: `A reliable ingredient-specific density is required to convert ${fromUnit} to ${toUnit}.`,
    };
  }
  if (fromDefinition.dimension === 'volume' && toDefinition.dimension === 'mass') {
    const milliliters = amount * fromDefinition.toBase;
    return { amount: (milliliters * density) / toDefinition.toBase, warning: null };
  }
  if (fromDefinition.dimension === 'mass' && toDefinition.dimension === 'volume') {
    const grams = amount * fromDefinition.toBase;
    return { amount: grams / density / toDefinition.toBase, warning: null };
  }
  return { amount: null, warning: `Cannot convert ${fromUnit} to ${toUnit}.` };
}

export function convertTemperature(value: number, from: 'F' | 'C', to: 'F' | 'C') {
  if (from === to) return value;
  return from === 'F' ? ((value - 32) * 5) / 9 : (value * 9) / 5 + 32;
}

export function practicalQuantity(value: number, unit: string) {
  const normalized = normalizeUnit(unit);
  if (!normalized) return null;
  const denominator = ['tsp', 'tbsp', 'cup', 'fl oz'].includes(normalized) ? 8 : 16;
  const rounded = Math.round(value * denominator) / denominator;
  if (Math.abs(rounded - value) < 0.0001) return null;
  return { amount: rounded, display: `${formatQuantity(rounded, denominator)} ${normalized}` };
}

function greatestCommonDivisor(first: number, second: number): number {
  return second === 0 ? first : greatestCommonDivisor(second, first % second);
}
