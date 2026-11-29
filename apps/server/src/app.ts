import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import staticFiles from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { withBasePath } from '@recipe-lab/shared';
import type { AppConfig } from './config.js';
import type { RecipeLabDatabase } from './db/database.js';
import { registerAuthentication } from './auth.js';
import { registerBackupRoutes } from './backup/routes.js';
import {
  demoCspFrameAncestorsHeader,
  demoRuntimeSnapshot,
  noteDemoRequest,
} from './demo.js';
import { registerRecipeRoutes } from './recipes.js';
import { BackgroundJobRunner } from './jobs/runner.js';
import { registerIngredientRoutes } from './ingredients/routes.js';
import { registerMediaRoutes } from './media/routes.js';
import { MediaService } from './media/service.js';
import { registerSessionRoutes } from './sessions/routes.js';
import { registerShareRoutes } from './shares/routes.js';
import { registerShoppingRoutes } from './shopping/routes.js';
import './types.js';

interface AppOptions {
  config: AppConfig;
  database: RecipeLabDatabase;
  logger?: boolean;
}

export async function createApp({ config, database, logger = true }: AppOptions) {
  const app = Fastify({
    logger,
    trustProxy: config.trustProxy,
    bodyLimit: 1_048_576,
  });

  app.decorate('database', database);
  app.decorate('appConfig', config);
  await app.register(cookie);
  await app.register(rateLimit, {
    max: config.production ? 200 : 1000,
    timeWindow: '1 minute',
  });
  await app.register(multipart, {
    limits: {
      files: 1,
      parts: 1,
      fileSize: Math.max(config.maxUploadBytes, 50 * 1024 * 1024),
    },
  });

  if (config.demoMode) {
    app.addHook('onRequest', async () => {
      noteDemoRequest();
    });
    app.addHook('onSend', async (_request, reply, payload) => {
      reply.header('Content-Security-Policy', demoCspFrameAncestorsHeader());
      reply.header('X-Recipe-Lab-Mode', 'demo');
      reply.header('X-Robots-Tag', 'noindex, nofollow');
      reply.removeHeader('X-Frame-Options');
      return payload;
    });
  }

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Please check the highlighted information.',
        details: error.flatten(),
      });
    }
    app.log.error(error);
    const statusCode = getStatusCode(error);
    return reply.code(statusCode).send({
      error: statusCode < 500 ? 'REQUEST_ERROR' : 'INTERNAL_ERROR',
      message: statusCode < 500 && error instanceof Error ? error.message : 'Something went wrong.',
    });
  });

  const registerMounted = async (instance: FastifyInstance) => {
    registerAuthentication(instance, config);
    registerIngredientRoutes(instance, config);
    const mediaService = new MediaService(database, config);
    await mediaService.initialize();
    const jobRunner = new BackgroundJobRunner(database, mediaService, config);
    registerRecipeRoutes(instance, config, mediaService, jobRunner);
    registerSessionRoutes(instance, config);
    await registerShareRoutes(instance);
    await registerShoppingRoutes(instance);
    registerBackupRoutes(instance, config);
    registerMediaRoutes(instance, mediaService, jobRunner);
    jobRunner.start();

    instance.get('/api/health', async () => ({ status: 'ok', version: '0.1.0' }));

    if (config.demoMode) {
      instance.get('/api/demo/health', async () => ({
        status: 'ok',
        mode: 'demo',
        app: 'recipe-lab',
        ...demoRuntimeSnapshot(),
      }));
    }

    const webRoot = fileURLToPath(
      new URL(config.demoMode ? '../../web/dist-demo/' : '../../web/dist/', import.meta.url),
    );
    try {
      await access(path.join(webRoot, 'index.html'));
      await instance.register(staticFiles, {
        root: webRoot,
        wildcard: false,
        prefix: '/',
      });
      instance.setNotFoundHandler(async (request, reply) => {
        const apiPrefix = withBasePath(config.basePath, '/api/');
        const urlPath = request.url.split('?')[0] ?? request.url;
        if (
          urlPath === apiPrefix.slice(0, -1) ||
          urlPath.startsWith(apiPrefix) ||
          urlPath.startsWith('/api/')
        ) {
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'API route not found.' });
        }
        return reply.sendFile('index.html');
      });
    } catch {
      instance.log.info('Web build not present; serving API only.');
    }

    instance.addHook('onClose', async () => {
      await jobRunner.stop();
      database.close();
    });
  };

  if (config.basePath) {
    await app.register(registerMounted, { prefix: config.basePath });
  } else {
    await registerMounted(app);
  }

  return app;
}

function getStatusCode(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    error.statusCode >= 400 &&
    error.statusCode <= 599
  ) {
    return error.statusCode;
  }
  return 500;
}
