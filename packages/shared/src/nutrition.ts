import { convertAmount } from './units.js';

export interface MacroValues {
  calories: number;
  proteinGrams: number;
  carbohydrateGrams: number;
  fatGrams: number;
}

export interface NutritionLine {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  optional?: boolean;
  included?: boolean;
  toTaste?: boolean;
  densityGramsPerMl?: number | null;
  conversionFactor?: number | null;
  genericPer100g?: MacroValues | null;
  product?: {
    servingAmount: number;
    servingUnit: string;
    macrosPerServing: MacroValues;
  } | null;
}

export interface NutritionEstimate {
  batch: MacroValues;
  perServing: MacroValues | null;
  warnings: string[];
  includedLineIds: string[];
}

const zeroMacros = (): MacroValues => ({
  calories: 0,
  proteinGrams: 0,
  carbohydrateGrams: 0,
  fatGrams: 0,
});

export function estimateNutrition(
  lines: NutritionLine[],
  servings: number | null,
): NutritionEstimate {
  const batch = zeroMacros();
  const warnings: string[] = [];
  const includedLineIds: string[] = [];

  for (const line of lines) {
    if (line.optional && line.included === false) continue;
    if (line.quantity == null || !line.unit) {
      if (!line.toTaste) warnings.push(`${line.name} has no measurable amount.`);
      continue;
    }

    let contribution: MacroValues | null = null;
    if (line.product) {
      const converted = convertAmount(line.quantity, line.unit, line.product.servingUnit, {
        densityGramsPerMl: line.densityGramsPerMl,
        customFactor: line.conversionFactor,
      });
      if (converted.amount == null) {
        warnings.push(`${line.name}: ${converted.warning}`);
        continue;
      }
      contribution = multiplyMacros(
        line.product.macrosPerServing,
        converted.amount / line.product.servingAmount,
      );
    } else if (line.genericPer100g) {
      const converted = convertAmount(line.quantity, line.unit, 'g', {
        densityGramsPerMl: line.densityGramsPerMl,
        customFactor: line.conversionFactor,
      });
      if (converted.amount == null) {
        warnings.push(`${line.name}: ${converted.warning}`);
        continue;
      }
      contribution = multiplyMacros(line.genericPer100g, converted.amount / 100);
    } else {
      warnings.push(`${line.name} has no nutrition record.`);
      continue;
    }

    includedLineIds.push(line.id);
    batch.calories += contribution.calories;
    batch.proteinGrams += contribution.proteinGrams;
    batch.carbohydrateGrams += contribution.carbohydrateGrams;
    batch.fatGrams += contribution.fatGrams;
  }

  return {
    batch,
    perServing: servings && servings > 0 ? multiplyMacros(batch, 1 / servings) : null,
    warnings,
    includedLineIds,
  };
}

export function roundMacros(values: MacroValues): MacroValues {
  return {
    calories: Math.round(values.calories),
    proteinGrams: Math.round(values.proteinGrams),
    carbohydrateGrams: Math.round(values.carbohydrateGrams),
    fatGrams: Math.round(values.fatGrams),
  };
}

function multiplyMacros(values: MacroValues, multiplier: number): MacroValues {
  return {
    calories: values.calories * multiplier,
    proteinGrams: values.proteinGrams * multiplier,
    carbohydrateGrams: values.carbohydrateGrams * multiplier,
    fatGrams: values.fatGrams * multiplier,
  };
}
