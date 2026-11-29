export interface OcrNutritionResult {
  calories?: number;
  proteinGrams?: number;
  carbohydrateGrams?: number;
  fatGrams?: number;
}

export function parseNutritionLabel(text: string): OcrNutritionResult {
  return {
    ...readNumber(text, /\bcalories?\s*(?:from\s+fat\s*)?(\d+(?:\.\d+)?)/i, 'calories'),
    ...readNumber(text, /\bprotein\s*(\d+(?:\.\d+)?)\s*g\b/i, 'proteinGrams'),
    ...readNumber(text, /\btotal\s+carbohydrate\s*(\d+(?:\.\d+)?)\s*g\b/i, 'carbohydrateGrams'),
    ...readNumber(text, /\btotal\s+fat\s*(\d+(?:\.\d+)?)\s*g\b/i, 'fatGrams'),
  };
}

export async function recognizeNutritionLabel(image: File, onProgress: (progress: number) => void) {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/core',
    langPath: '/ocr/lang',
    logger: (message) => {
      if (message.status === 'recognizing text') onProgress(message.progress);
    },
  });
  try {
    const result = await worker.recognize(image);
    return { text: result.data.text, nutrition: parseNutritionLabel(result.data.text) };
  } finally {
    await worker.terminate();
  }
}

function readNumber<Key extends keyof OcrNutritionResult>(
  text: string,
  expression: RegExp,
  key: Key,
): Pick<OcrNutritionResult, Key> | Record<string, never> {
  const match = expression.exec(text);
  const value = match?.[1] ? Number(match[1]) : Number.NaN;
  return Number.isFinite(value) ? ({ [key]: value } as Pick<OcrNutritionResult, Key>) : {};
}
