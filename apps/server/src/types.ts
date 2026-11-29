import type { RecipeLabDatabase } from './db/database.js';
import type { AppConfig } from './config.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

type OwnerRequest = FastifyRequest;

declare module 'fastify' {
  interface FastifyInstance {
    database: RecipeLabDatabase;
    appConfig: AppConfig;
    requireOwner: (request: OwnerRequest, reply: FastifyReply) => Promise<void>;
  }

  interface FastifyRequest {
    ownerSessionId: string | null;
  }
}

export {};
