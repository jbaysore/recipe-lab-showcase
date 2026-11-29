import type { FastifyInstance } from 'fastify';
import {
  completionRecordSchema,
  cookingSessionEnvelopeSchema,
  cookingSessionSchema,
  pushSubscriptionInputSchema,
  quickCompleteSchema,
  sessionCheckoffInputSchema,
  sessionCompleteSchema,
  sessionCreateSchema,
  sessionNoteInputSchema,
  sessionPatchSchema,
  sessionTimerCreateSchema,
  sessionTimerPatchSchema,
} from '@recipe-lab/shared';
import type { AppConfig } from '../config.js';
import {
  addNote,
  completeSession,
  createPreparingSession,
  createTimer,
  deleteNote,
  discardSession,
  getActiveSessionRow,
  loadCookingSession,
  patchSession,
  patchTimer,
  quickComplete,
  reconcileTimers,
  SessionConflictError,
  SessionNotFoundError,
  SessionRequestError,
  setCheckoff,
  startCooking,
  updateNote,
} from './service.js';
import { getVapidPublicKey, savePushSubscription, sendPushToAll } from './push.js';
import { broadcastRoom, cookingRoomId } from '../realtime.js';
import { revokeShares } from '../shares/service.js';

function publishSession(session: { id: string }) {
  broadcastRoom(cookingRoomId(session.id), { type: 'session', session });
}

export function registerSessionRoutes(fastify: FastifyInstance, config: AppConfig) {
  fastify.get('/api/sessions/active', { preHandler: fastify.requireOwner }, async () => {
    const active = getActiveSessionRow(fastify);
    if (!active) return cookingSessionEnvelopeSchema.parse({ session: null });
    const expired = reconcileTimers(fastify, active.id);
    if (expired.length) {
      void sendPushToAll(fastify, config, {
        title: 'Timer finished',
        body: expired.length === 1 ? expired[0]! : `${expired.length} timers finished`,
      });
    }
    return cookingSessionEnvelopeSchema.parse({
      session: loadCookingSession(fastify, active.id),
    });
  });

  fastify.post('/api/sessions', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const input = sessionCreateSchema.parse(request.body);
    try {
      const session = createPreparingSession(fastify, input);
      publishSession(session);
      return reply.code(201).send(cookingSessionSchema.parse(session));
    } catch (error) {
      return sendSessionError(reply, error);
    }
  });

  fastify.get<{ Params: { id: string } }>(
    '/api/sessions/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const session = loadCookingSession(fastify, request.params.id);
      if (!session)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Cooking session not found.' });
      return cookingSessionSchema.parse(session);
    },
  );

  fastify.patch<{ Params: { id: string } }>(
    '/api/sessions/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = sessionPatchSchema.parse(request.body);
      try {
        const session = patchSession(fastify, request.params.id, input);
        publishSession(session);
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    '/api/sessions/:id/start',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      try {
        const session = startCooking(fastify, request.params.id);
        publishSession(session);
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    '/api/sessions/:id/discard',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      try {
        discardSession(fastify, request.params.id);
        revokeShares(fastify, 'cooking', request.params.id);
        broadcastRoom(cookingRoomId(request.params.id), { type: 'ended', reason: 'discarded' });
        return reply.code(204).send();
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    '/api/sessions/:id/complete',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = sessionCompleteSchema.parse(request.body);
      try {
        const result = completeSession(fastify, request.params.id, input);
        revokeShares(fastify, 'cooking', request.params.id);
        broadcastRoom(cookingRoomId(request.params.id), { type: 'ended', reason: 'completed' });
        const completedAt = input.completedAt ?? new Date().toISOString();
        return reply.code(201).send(
          completionRecordSchema.parse({
            id: result.completionId,
            recipeId: result.snapshot.recipeId,
            completedAt,
            rating: input.rating ?? null,
            makeAgain: input.makeAgain ?? null,
            snapshot: result.snapshot,
            createdAt: new Date().toISOString(),
          }),
        );
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.post(
    '/api/sessions/quick-complete',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = quickCompleteSchema.parse(request.body);
      try {
        const result = quickComplete(fastify, input);
        const completedAt = input.completedAt ?? new Date().toISOString();
        return reply.code(201).send(
          completionRecordSchema.parse({
            id: result.completionId,
            recipeId: result.snapshot.recipeId,
            completedAt,
            rating: input.rating ?? null,
            makeAgain: input.makeAgain ?? null,
            snapshot: result.snapshot,
            createdAt: new Date().toISOString(),
          }),
        );
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.put<{ Params: { id: string } }>(
    '/api/sessions/:id/checkoffs',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = sessionCheckoffInputSchema.parse(request.body);
      try {
        const session = setCheckoff(fastify, request.params.id, input);
        publishSession(session);
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    '/api/sessions/:id/notes',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = sessionNoteInputSchema.parse(request.body);
      try {
        const session = addNote(fastify, request.params.id, input.body);
        publishSession(session);
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.patch<{ Params: { id: string; noteId: string } }>(
    '/api/sessions/:id/notes/:noteId',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = sessionNoteInputSchema.parse(request.body);
      try {
        return cookingSessionSchema.parse(
          updateNote(fastify, request.params.id, request.params.noteId, input.body),
        );
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.delete<{ Params: { id: string; noteId: string } }>(
    '/api/sessions/:id/notes/:noteId',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      try {
        return cookingSessionSchema.parse(
          deleteNote(fastify, request.params.id, request.params.noteId),
        );
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    '/api/sessions/:id/timers',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = sessionTimerCreateSchema.parse(request.body);
      try {
        const session = createTimer(fastify, request.params.id, input);
        publishSession(session);
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.patch<{ Params: { id: string; timerId: string } }>(
    '/api/sessions/:id/timers/:timerId',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = sessionTimerPatchSchema.parse(request.body);
      try {
        const session = patchTimer(fastify, request.params.id, request.params.timerId, input);
        publishSession(session);
        if (input.action === 'complete') {
          const timer = session.timers.find((item) => item.id === request.params.timerId);
          if (timer) {
            void sendPushToAll(fastify, config, {
              title: 'Timer finished',
              body: timer.label,
            });
          }
        }
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendSessionError(reply, error);
      }
    },
  );

  fastify.get('/api/push/vapid-public-key', { preHandler: fastify.requireOwner }, async () => ({
    publicKey: getVapidPublicKey(fastify, config),
  }));

  fastify.post(
    '/api/push/subscriptions',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = pushSubscriptionInputSchema.parse(request.body);
      const active = getActiveSessionRow(fastify);
      savePushSubscription(fastify, {
        ...input,
        sessionId: active?.id ?? null,
      });
      return reply.code(204).send();
    },
  );
}

function sendSessionError(
  reply: { code: (status: number) => { send: (payload: unknown) => unknown } },
  error: unknown,
) {
  if (
    error instanceof SessionConflictError ||
    error instanceof SessionNotFoundError ||
    error instanceof SessionRequestError
  ) {
    return reply.code(error.statusCode).send({
      error:
        error instanceof SessionConflictError
          ? 'CONFLICT'
          : error instanceof SessionNotFoundError
            ? 'NOT_FOUND'
            : 'REQUEST_ERROR',
      message: error.message,
    });
  }
  throw error;
}
