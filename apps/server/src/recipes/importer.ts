import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { extractRecipeImageUrl, parseRecipeJsonLd, type RecipeDraft } from '@recipe-lab/shared';
import type { AppConfig } from '../config.js';
import type { MediaService } from '../media/service.js';

const maximumHtmlBytes = 2 * 1024 * 1024;

export class ImportError extends Error {
  constructor(
    message: string,
    readonly statusCode = 422,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

export interface ImportedRecipePage {
  draft: RecipeDraft;
  imageUrl: string | null;
}

export async function fetchRecipePage(
  sourceUrl: string,
  config: AppConfig,
  fetchImplementation: typeof fetch = fetch,
): Promise<ImportedRecipePage> {
  const response = await safeFetch(sourceUrl, config.providerUserAgent, fetchImplementation);
  if (!response.ok) throw new ImportError('The recipe page could not be loaded.', 502);
  const contentType = response.headers.get('content-type')?.toLocaleLowerCase() ?? '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml'))
    throw new ImportError('The URL did not return an HTML recipe page.');
  const html = (await readLimited(response, maximumHtmlBytes)).toString('utf8');
  const jsonLdDocuments = extractJsonLdDocuments(html);
  for (const document of jsonLdDocuments) {
    const draft = parseRecipeJsonLd(document, response.url || sourceUrl);
    if (!draft) continue;
    const image = extractRecipeImageUrl(document);
    return {
      draft,
      imageUrl: image ? new URL(image, response.url || sourceUrl).toString() : null,
    };
  }
  throw new ImportError(
    'No usable Schema.org Recipe data was found. Continue with manual entry and keep the source URL.',
  );
}

export async function copyImportedImage(
  imageUrl: string,
  mediaService: MediaService,
  config: AppConfig,
  fetchImplementation: typeof fetch = fetch,
) {
  const response = await safeFetch(imageUrl, config.providerUserAgent, fetchImplementation);
  if (!response.ok) throw new ImportError('The source image could not be downloaded.', 502);
  const contentType = response.headers.get('content-type')?.toLocaleLowerCase() ?? '';
  if (!contentType.startsWith('image/')) throw new ImportError('The source image is not an image.');
  const buffer = await readLimited(response, config.maxUploadBytes);
  const filename =
    path.basename(new URL(response.url || imageUrl).pathname) || 'imported-recipe-image';
  return mediaService.storeImage(buffer, filename);
}

export function extractJsonLdDocuments(html: string): unknown[] {
  const documents: unknown[] = [];
  const expression =
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(expression)) {
    const text = match[1]?.trim();
    if (!text) continue;
    try {
      documents.push(JSON.parse(text));
    } catch {
      // Ignore malformed blocks and keep looking for a valid Recipe document.
    }
  }
  return documents;
}

async function safeFetch(
  input: string,
  userAgent: string,
  fetchImplementation: typeof fetch,
): Promise<Response> {
  let current = input;
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    const url = await validatePublicUrl(current);
    let response: Response;
    try {
      response = await fetchImplementation(url, {
        redirect: 'manual',
        headers: {
          accept: 'text/html,application/xhtml+xml,image/*;q=0.8',
          'user-agent': userAgent,
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ImportError('The remote source could not be reached.', 502);
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) throw new ImportError('The source returned an invalid redirect.', 502);
    current = new URL(location, url).toString();
  }
  throw new ImportError('The source redirected too many times.', 502);
}

async function validatePublicUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ImportError('Enter a valid http or https URL.', 400);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new ImportError('Only public http and https URLs are supported.', 400);
  if ((url.port && url.port !== '80' && url.port !== '443') || url.hostname.endsWith('.local'))
    throw new ImportError('Private or nonstandard network destinations are not supported.', 400);
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(url.hostname, { all: true, verbatim: true });
  } catch {
    throw new ImportError('The source hostname could not be resolved.', 502);
  }
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address)))
    throw new ImportError('Private network destinations are not supported.', 400);
  return url;
}

function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 6) {
    const normalized = address.toLocaleLowerCase();
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    )
      return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(normalized);
    return mapped?.[1] ? isPrivateAddress(mapped[1]) : false;
  }
  if (isIP(address) !== 4) return true;
  const [first = 0, second = 0] = address.split('.').map(Number);
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    first >= 224
  );
}

async function readLimited(response: Response, limit: number) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit)
    throw new ImportError('The remote content exceeds the configured size limit.', 413);
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new ImportError('The remote content exceeds the configured size limit.', 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
