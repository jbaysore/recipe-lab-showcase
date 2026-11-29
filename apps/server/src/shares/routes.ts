import type { FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { z } from 'zod';
import {
  cookingSessionSchema,
  publicShareResponseSchema,
  recipeSnapshotSchema,
  shareCreateSchema,
  shareListSchema,
  shareRecordSchema,
  sessionCheckoffInputSchema,
  sessionNoteInputSchema,
  sessionTimerCreateSchema,
  sessionTimerPatchSchema,
} from '@recipe-lab/shared';
import {
  assertCookingGuestAccess,
  buildRecipeSnapshot,
  createShareToken,
  listShares,
  resolveShareByToken,
  revokeShare,
  ShareError,
} from './service.js';
import {
  addNote,
  createTimer,
  loadCookingSession,
  patchTimer,
  setCheckoff,
} from '../sessions/service.js';
import { broadcastRoom, cookingRoomId, registerRealtime, subscribeRoom } from '../realtime.js';

export async function registerShareRoutes(fastify: FastifyInstance) {
  await fastify.register(websocket);
  registerRealtime(fastify);

  fastify.post('/api/shares', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const input = shareCreateSchema.parse(request.body);
    try {
      let snapshot: unknown;
      if (input.kind === 'recipe_snapshot') {
        snapshot = buildRecipeSnapshot(fastify, input.scopeId, input.variantId ?? null);
      }
      const share = createShareToken(fastify, {
        kind: input.kind,
        scopeId: input.scopeId,
        expiresAt: input.expiresAt ?? null,
        snapshot,
      });
      return reply.code(201).send(shareRecordSchema.parse(share));
    } catch (error) {
      return sendShareError(reply, error);
    }
  });

  fastify.get('/api/shares', { preHandler: fastify.requireOwner }, async (request) => {
    const query = z
      .object({ kind: z.enum(['cooking', 'recipe_snapshot', 'shopping']).optional() })
      .parse(request.query);
    return shareListSchema.parse({ shares: listShares(fastify, query.kind) });
  });

  fastify.delete<{ Params: { id: string } }>(
    '/api/shares/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      try {
        revokeShare(fastify, request.params.id);
        return reply.code(204).send();
      } catch (error) {
        return sendShareError(reply, error);
      }
    },
  );

  fastify.get<{ Params: { token: string } }>(
    '/api/public/shares/:token',
    async (request, reply) => {
      try {
        const share = resolveShareByToken(fastify, request.params.token);
        if (share.kind === 'cooking') {
          const access = assertCookingGuestAccess(fastify, request.params.token, share.scopeId);
          return publicShareResponseSchema.parse({
            kind: 'cooking',
            shareId: share.id,
            guestToken: request.params.token,
            session: access.session,
          });
        }
        if (share.kind === 'recipe_snapshot') {
          return publicShareResponseSchema.parse({
            kind: 'recipe_snapshot',
            shareId: share.id,
            snapshot: recipeSnapshotSchema.parse(JSON.parse(share.snapshotJson ?? '{}')),
          });
        }
        return publicShareResponseSchema.parse({
          kind: 'shopping',
          shareId: share.id,
          guestToken: request.params.token,
          tripId: share.scopeId,
        });
      } catch (error) {
        return sendShareError(reply, error);
      }
    },
  );

  fastify.put<{ Params: { token: string; sessionId: string } }>(
    '/api/public/cooking/:token/sessions/:sessionId/checkoffs',
    async (request, reply) => {
      try {
        assertCookingGuestAccess(fastify, request.params.token, request.params.sessionId);
        const input = sessionCheckoffInputSchema.parse(request.body);
        const session = setCheckoff(fastify, request.params.sessionId, input);
        broadcastRoom(cookingRoomId(session.id), { type: 'session', session });
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendShareError(reply, error);
      }
    },
  );

  fastify.post<{ Params: { token: string; sessionId: string } }>(
    '/api/public/cooking/:token/sessions/:sessionId/notes',
    async (request, reply) => {
      try {
        assertCookingGuestAccess(fastify, request.params.token, request.params.sessionId);
        const input = sessionNoteInputSchema.parse(request.body);
        const session = addNote(fastify, request.params.sessionId, input.body);
        broadcastRoom(cookingRoomId(session.id), { type: 'session', session });
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendShareError(reply, error);
      }
    },
  );

  fastify.post<{ Params: { token: string; sessionId: string } }>(
    '/api/public/cooking/:token/sessions/:sessionId/timers',
    async (request, reply) => {
      try {
        assertCookingGuestAccess(fastify, request.params.token, request.params.sessionId);
        const input = sessionTimerCreateSchema.parse(request.body);
        const session = createTimer(fastify, request.params.sessionId, input);
        broadcastRoom(cookingRoomId(session.id), { type: 'session', session });
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendShareError(reply, error);
      }
    },
  );

  fastify.patch<{ Params: { token: string; sessionId: string; timerId: string } }>(
    '/api/public/cooking/:token/sessions/:sessionId/timers/:timerId',
    async (request, reply) => {
      try {
        assertCookingGuestAccess(fastify, request.params.token, request.params.sessionId);
        const input = sessionTimerPatchSchema.parse(request.body);
        const session = patchTimer(
          fastify,
          request.params.sessionId,
          request.params.timerId,
          input,
        );
        broadcastRoom(cookingRoomId(session.id), { type: 'session', session });
        return cookingSessionSchema.parse(session);
      } catch (error) {
        return sendShareError(reply, error);
      }
    },
  );

  fastify.get('/api/ws/cooking/:sessionId', { websocket: true }, (socket, request) => {
    const params = request.params as { sessionId: string };
    const query = request.query as { token?: string };
    const role = query.token ? 'guest' : request.ownerSessionId ? 'owner' : null;
    if (!role) {
      socket.close();
      return;
    }
    if (role === 'guest') {
      try {
        assertCookingGuestAccess(fastify, query.token!, params.sessionId);
      } catch {
        socket.close();
        return;
      }
    }
    subscribeRoom(cookingRoomId(params.sessionId), socket, role);
    const session = loadCookingSession(fastify, params.sessionId);
    if (session) socket.send(JSON.stringify({ type: 'session', session }));
  });
}

function sendShareError(
  reply: { code: (status: number) => { send: (payload: unknown) => unknown } },
  error: unknown,
) {
  if (error instanceof ShareError) {
    return reply.code(error.statusCode).send({
      error: error.statusCode === 404 ? 'NOT_FOUND' : 'REQUEST_ERROR',
      message: error.message,
    });
  }
  throw error;
}
