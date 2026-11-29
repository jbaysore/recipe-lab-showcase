import { cp, mkdir } from 'node:fs/promises';
import { URL } from 'node:url';

const publicOcr = new URL('../public/ocr/', import.meta.url);
const coreDestination = new URL('./core/', publicOcr);
const languageDestination = new URL('./lang/', publicOcr);

await Promise.all([
  mkdir(coreDestination, { recursive: true }),
  mkdir(languageDestination, { recursive: true }),
]);

await Promise.all([
  cp(
    new URL('../../../node_modules/tesseract.js/dist/worker.min.js', import.meta.url),
    new URL('./worker.min.js', publicOcr),
  ),
  cp(new URL('../../../node_modules/tesseract.js-core/', import.meta.url), coreDestination, {
    recursive: true,
  }),
  cp(
    new URL(
      '../../../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
      import.meta.url,
    ),
    new URL('./eng.traineddata.gz', languageDestination),
  ),
]);
