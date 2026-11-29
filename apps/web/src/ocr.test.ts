import { describe, expect, it } from 'vitest';
import { parseNutritionLabel } from './ocr';

describe('nutrition label OCR review parser', () => {
  it('extracts only the four supported values from imperfect OCR text', () => {
    expect(
      parseNutritionLabel(`
        Nutrition Facts
        Calories 230
        Total Fat 8g 10%
        Sodium 160mg 7%
        Total Carbohydrate 37g 13%
        Protein 3g
      `),
    ).toEqual({
      calories: 230,
      proteinGrams: 3,
      carbohydrateGrams: 37,
      fatGrams: 8,
    });
  });

  it('leaves uncertain or missing values empty for mandatory review', () => {
    expect(parseNutritionLabel('Calories unreadable\nProtein 4g')).toEqual({ proteinGrams: 4 });
  });
});
