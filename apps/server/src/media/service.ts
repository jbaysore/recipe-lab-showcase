import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import type { Metadata } from 'sharp';
import type { MediaRecord } from '@recipe-lab/shared';
import { withBasePath } from '@recipe-lab/shared';
import type { AppConfig } from '../config.js';
import type { RecipeLabDatabase } from '../db/database.js';
import { backgroundJobs, media } from '../db/schema.js';

const supportedFormats = {
  jpeg: { extension: '.jpg', mimeType: 'image/jpeg' },
  png: { extension: '.png', mimeType: 'image/png' },
  webp: { extension: '.webp', mimeType: 'image/webp' },
  heif: { extension: '.heic', mimeType: 'image/heic' },
} as const;

export class MediaValidationError extends Error {
  readonly statusCode = 415;

  constructor(message: string) {
    super(message);
    this.name = 'MediaValidationError';
  }
}

export class MediaService {
  readonly originalsDirectory: string;
  readonly thumbnailsDirectory: string;
  readonly tempDirectory: string;

  constructor(
    private readonly database: RecipeLabDatabase,
    private readonly config: AppConfig,
  ) {
    this.originalsDirectory = path.join(config.mediaDirectory, 'originals');
    this.thumbnailsDirectory = path.join(config.mediaDirectory, 'thumbnails');
    this.tempDirectory = path.join(config.dataDirectory, 'temp');
  }

  async initialize() {
    await Promise.all([
      mkdir(this.originalsDirectory, { recursive: true }),
      mkdir(this.thumbnailsDirectory, { recursive: true }),
      mkdir(this.tempDirectory, { recursive: true }),
    ]);
  }

  async storeImage(buffer: Buffer, untrustedFilename: string): Promise<MediaRecord> {
    if (buffer.length === 0) throw new MediaValidationError('The uploaded image is empty.');
    if (buffer.length > this.config.maxUploadBytes) {
      throw new MediaValidationError('The uploaded image exceeds the configured size limit.');
    }

    let metadata: Metadata;
    try {
      metadata = await sharp(buffer, {
        failOn: 'warning',
        limitInputPixels: 40_000_000,
        sequentialRead: true,
      }).metadata();
    } catch {
      throw new MediaValidationError('The upload is not a valid supported image.');
    }

    const format = metadata.format as keyof typeof supportedFormats | undefined;
    const detected =
      format === 'heif' && metadata.compression === 'av1'
        ? undefined
        : format
          ? supportedFormats[format]
          : undefined;
    if (!detected || !metadata.width || !metadata.height) {
      throw new MediaValidationError('Use a JPEG, PNG, WebP, HEIC, or HEIF image.');
    }
    if ((metadata.pages ?? 1) > 1) {
      throw new MediaValidationError('Animated or multi-page images are not supported.');
    }

    const id = randomUUID();
    const jobId = randomUUID();
    const storageFilename = `${id}${detected.extension}`;
    const originalFilename = safeDisplayFilename(untrustedFilename, storageFilename);
    const tempFilename = path.join(this.tempDirectory, `${id}.uploading`);
    const destination = path.join(this.originalsDirectory, storageFilename);
    const now = new Date().toISOString();
    const sha256 = createHash('sha256').update(buffer).digest('hex');

    try {
      await writeFile(tempFilename, buffer, { flag: 'wx' });
      await rename(tempFilename, destination);
      this.database.orm.transaction((transaction) => {
        transaction
          .insert(media)
          .values({
            id,
            originalFilename,
            storageFilename,
            mimeType: detected.mimeType,
            byteSize: buffer.length,
            width: metadata.width,
            height: metadata.height,
            sha256,
            createdAt: now,
          })
          .run();
        transaction
          .insert(backgroundJobs)
          .values({
            id: jobId,
            type: 'generate_thumbnail',
            payloadJson: JSON.stringify({ mediaId: id }),
            status: 'queued',
            attempts: 0,
            runAfter: now,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      });
    } catch (error) {
      await Promise.allSettled([
        rm(tempFilename, { force: true }),
        rm(destination, { force: true }),
      ]);
      throw error;
    }

    return {
      id,
      originalFilename,
      mimeType: detected.mimeType,
      byteSize: buffer.length,
      width: metadata.width,
      height: metadata.height,
      originalUrl: withBasePath(this.config.basePath, `/api/media/${id}/original`),
      thumbnailUrl: null,
      thumbnailStatus: 'pending',
      createdAt: now,
    };
  }

  async getPublicRecord(id: string): Promise<MediaRecord | null> {
    const [record] = await this.database.orm.select().from(media).where(eq(media.id, id)).limit(1);
    if (!record || !record.width || !record.height) return null;
    const failedJob = this.database.sqlite
      .prepare(
        `
      SELECT 1 FROM background_jobs
      WHERE type = 'generate_thumbnail'
        AND json_extract(payload_json, '$.mediaId') = ?
        AND status = 'failed'
      LIMIT 1
    `,
      )
      .get(id);
    const thumbnailStatus = record.thumbnailFilename ? 'ready' : failedJob ? 'failed' : 'pending';
    return {
      id: record.id,
      originalFilename: record.originalFilename,
      mimeType: record.mimeType,
      byteSize: record.byteSize,
      width: record.width,
      height: record.height,
      originalUrl: withBasePath(this.config.basePath, `/api/media/${record.id}/original`),
      thumbnailUrl: record.thumbnailFilename
        ? withBasePath(this.config.basePath, `/api/media/${record.id}/thumbnail`)
        : null,
      thumbnailStatus,
      createdAt: record.createdAt,
    };
  }

  async getStoredFile(id: string, variant: 'original' | 'thumbnail') {
    const [record] = await this.database.orm.select().from(media).where(eq(media.id, id)).limit(1);
    if (!record) return null;
    const filename = variant === 'original' ? record.storageFilename : record.thumbnailFilename;
    if (!filename) return null;
    const directory = variant === 'original' ? this.originalsDirectory : this.thumbnailsDirectory;
    const absolutePath = path.join(directory, filename);
    try {
      await access(absolutePath);
    } catch {
      return null;
    }
    return {
      absolutePath,
      mimeType: variant === 'original' ? record.mimeType : 'image/jpeg',
      byteSize: variant === 'original' ? record.byteSize : undefined,
    };
  }
}

function safeDisplayFilename(untrustedFilename: string, fallback: string) {
  const withoutControls = Array.from(path.basename(untrustedFilename || fallback))
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint > 31 && codePoint !== 127;
    })
    .join('');
  const cleaned = withoutControls.trim().slice(0, 240);
  return cleaned || fallback;
}
