import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { BackgroundJobRunner } from '../jobs/runner.js';
import type { MediaService } from './service.js';

const mediaParamsSchema = z.object({ id: z.string().uuid() });

export function registerMediaRoutes(
  fastify: FastifyInstance,
  mediaService: MediaService,
  jobRunner: BackgroundJobRunner,
) {
  fastify.post('/api/media', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const part = await request.file();
    if (!part) {
      return reply
        .code(400)
        .send({ error: 'IMAGE_REQUIRED', message: 'Choose an image to upload.' });
    }
    const buffer = await part.toBuffer();
    const record = await mediaService.storeImage(buffer, part.filename);
    jobRunner.wake();
    return reply.code(202).send(record);
  });

  fastify.get('/api/media/:id', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const { id } = mediaParamsSchema.parse(request.params);
    const record = await mediaService.getPublicRecord(id);
    if (!record) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Image not found.' });
    return record;
  });

  fastify.get(
    '/api/media/:id/:variant',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const params = mediaParamsSchema
        .extend({
          variant: z.enum(['original', 'thumbnail']),
        })
        .parse(request.params);
      const stored = await mediaService.getStoredFile(params.id, params.variant);
      if (!stored) {
        return reply.code(404).send({
          error: params.variant === 'thumbnail' ? 'THUMBNAIL_NOT_READY' : 'NOT_FOUND',
          message:
            params.variant === 'thumbnail' ? 'Thumbnail is not ready yet.' : 'Image not found.',
        });
      }
      const fileStat = await stat(stored.absolutePath);
      return reply
        .header('cache-control', 'private, max-age=3600')
        .header('x-content-type-options', 'nosniff')
        .header('content-length', fileStat.size)
        .type(stored.mimeType)
        .send(createReadStream(stored.absolutePath));
    },
  );
}
