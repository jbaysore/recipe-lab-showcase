import { describe, expect, it } from 'vitest';
import { extractJsonLdDocuments } from './importer.js';

describe('recipe importer', () => {
  it('extracts valid JSON-LD blocks and ignores malformed scripts', () => {
    const documents = extractJsonLdDocuments(`
      <script type="application/ld+json">not-json</script>
      <script type="application/ld+json">{"@type":"Recipe","name":"Soup"}</script>
    `);
    expect(documents).toEqual([{ '@type': 'Recipe', name: 'Soup' }]);
  });

  it('does not parse recipe-looking text outside JSON-LD scripts', () => {
    expect(extractJsonLdDocuments('<article>{"@type":"Recipe"}</article>')).toEqual([]);
  });
});
