import { randomUUID } from 'node:crypto';
import { access, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import type { AppConfig } from '../config.js';
import type { RecipeLabDatabase } from '../db/database.js';
import { backgroundJobs, media } from '../db/schema.js';
import type { MediaService } from '../media/service.js';

interface ClaimedJob {
  id: string;
  type: string;
  payloadJson: string;
  attempts: number;
}

export class BackgroundJobRunner {
  private timer: NodeJS.Timeout | null = null;
  private activeDrain: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly database: RecipeLabDatabase,
    private readonly mediaService: MediaService,
    private readonly config: AppConfig,
  ) {}

  start() {
    const now = new Date().toISOString();
    this.database.sqlite
      .prepare(
        `
      UPDATE background_jobs
      SET status = 'queued', locked_at = NULL, run_after = ?, updated_at = ?
      WHERE status = 'running'
    `,
      )
      .run(now, now);
    this.timer = setInterval(() => this.wake(), 1_000);
    this.timer.unref();
    this.wake();
  }

  wake() {
    if (this.stopping || this.activeDrain) return;
    this.activeDrain = this.drain().finally(() => {
      this.activeDrain = null;
    });
  }

  async drain() {
    while (!this.stopping) {
      const job = this.claimNextJob();
      if (!job) return;
      await this.processJob(job);
    }
  }

  async stop() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.activeDrain;
  }

  private claimNextJob(): ClaimedJob | null {
    return this.database.sqlite.transaction(() => {
      const now = new Date().toISOString();
      const job = this.database.sqlite
        .prepare(
          `
        SELECT id, type, payload_json AS payloadJson, attempts
        FROM background_jobs
        WHERE status = 'queued' AND run_after <= ?
        ORDER BY created_at
        LIMIT 1
      `,
        )
        .get(now) as ClaimedJob | undefined;
      if (!job) return null;
      const changed = this.database.sqlite
        .prepare(
          `
        UPDATE background_jobs
        SET status = 'running', attempts = attempts + 1, locked_at = ?, updated_at = ?
        WHERE id = ? AND status = 'queued'
      `,
        )
        .run(now, now, job.id);
      return changed.changes === 1 ? { ...job, attempts: job.attempts + 1 } : null;
    })();
  }

  private async processJob(job: ClaimedJob) {
    try {
      if (job.type !== 'generate_thumbnail') throw new Error(`Unsupported job type: ${job.type}`);
      const payload = JSON.parse(job.payloadJson) as { mediaId?: unknown };
      if (typeof payload.mediaId !== 'string')
        throw new Error('Thumbnail job has an invalid payload.');
      await this.generateThumbnail(payload.mediaId, job.id);
      const now = new Date().toISOString();
      await this.database.orm
        .update(backgroundJobs)
        .set({
          status: 'completed',
          lockedAt: null,
          lastError: null,
          updatedAt: now,
        })
        .where(eq(backgroundJobs.id, job.id));
    } catch (error) {
      const failed = job.attempts >= 3;
      const now = new Date();
      const retryDelay = 2 ** job.attempts * 1_000;
      await this.database.orm
        .update(backgroundJobs)
        .set({
          status: failed ? 'failed' : 'queued',
          lockedAt: null,
          runAfter: new Date(now.getTime() + retryDelay).toISOString(),
          lastError: error instanceof Error ? error.message.slice(0, 800) : 'Unknown job error',
          updatedAt: now.toISOString(),
        })
        .where(eq(backgroundJobs.id, job.id));
    }
  }

  private async generateThumbnail(mediaId: string, jobId: string) {
    const [record] = await this.database.orm
      .select()
      .from(media)
      .where(eq(media.id, mediaId))
      .limit(1);
    if (!record) throw new Error('Thumbnail source metadata no longer exists.');
    const source = path.join(this.mediaService.originalsDirectory, record.storageFilename);
    const thumbnailFilename = `${mediaId}.jpg`;
    const destination = path.join(this.mediaService.thumbnailsDirectory, thumbnailFilename);
    try {
      await access(destination);
    } catch {
      const temporary = path.join(
        this.mediaService.tempDirectory,
        `${jobId}-${randomUUID()}.thumbnail`,
      );
      try {
        await sharp(source, { failOn: 'warning', limitInputPixels: 40_000_000 })
          .rotate()
          .resize({
            width: this.config.thumbnailSize,
            height: this.config.thumbnailSize,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .jpeg({ quality: 82, mozjpeg: true })
          .toFile(temporary);
        await rename(temporary, destination);
      } finally {
        await rm(temporary, { force: true });
      }
    }
    await this.database.orm.update(media).set({ thumbnailFilename }).where(eq(media.id, mediaId));
  }
}
