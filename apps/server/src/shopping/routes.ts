import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  aisleInputSchema,
  aisleRecordSchema,
  normalizeShoppingKey,
  publicShoppingResponseSchema,
  shoppingItemInputSchema,
  shoppingItemSchema,
  shoppingListSchema,
} from '@recipe-lab/shared';
import {
  createShareToken,
  revokeShares,
  resolveShareByToken,
  ShareError,
} from '../shares/service.js';
import { broadcastRoom, shoppingRoomId, subscribeRoom } from '../realtime.js';

const TRIP_SCOPE = 'current-trip';

export async function registerShoppingRoutes(fastify: FastifyInstance) {
  fastify.get('/api/shopping', { preHandler: fastify.requireOwner }, async () =>
    shoppingListSchema.parse(loadShoppingList(fastify)),
  );

  fastify.post(
    '/api/shopping/aisles',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = aisleInputSchema.parse(request.body);
      const id = randomUUID();
      try {
        fastify.database.sqlite
          .prepare(`INSERT INTO aisles (id, name, position, precise_location) VALUES (?, ?, ?, ?)`)
          .run(id, input.name, input.position, input.preciseLocation);
      } catch {
        return reply
          .code(409)
          .send({ error: 'CONFLICT', message: 'Aisle name or position is taken.' });
      }
      return reply.code(201).send(aisleRecordSchema.parse({ id, ...input }));
    },
  );

  fastify.put<{ Params: { id: string } }>(
    '/api/shopping/aisles/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = aisleInputSchema.parse(request.body);
      const result = fastify.database.sqlite
        .prepare(`UPDATE aisles SET name = ?, position = ?, precise_location = ? WHERE id = ?`)
        .run(input.name, input.position, input.preciseLocation, request.params.id);
      if (!result.changes)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Aisle not found.' });
      return aisleRecordSchema.parse({ id: request.params.id, ...input });
    },
  );

  fastify.delete<{ Params: { id: string } }>(
    '/api/shopping/aisles/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const result = fastify.database.sqlite
        .prepare(`DELETE FROM aisles WHERE id = ?`)
        .run(request.params.id);
      if (!result.changes)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Aisle not found.' });
      return reply.code(204).send();
    },
  );

  fastify.post(
    '/api/shopping/items',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = shoppingItemInputSchema.parse(request.body);
      const item = insertItem(fastify, input);
      publishTrip(fastify);
      return reply.code(201).send(item);
    },
  );

  fastify.patch<{ Params: { id: string } }>(
    '/api/shopping/items/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = z
        .object({
          name: z.string().trim().min(1).max(180).optional(),
          quantityText: z.string().trim().max(80).nullable().optional(),
          aisleId: z.string().uuid().nullable().optional(),
          checked: z.boolean().optional(),
        })
        .parse(request.body);
      const existing = fastify.database.sqlite
        .prepare(
          `SELECT id, name, quantity_text AS quantityText, aisle_id AS aisleId, checked, display_order AS displayOrder,
           created_at AS createdAt FROM shopping_items WHERE id = ?`,
        )
        .get(request.params.id) as
        | {
            id: string;
            name: string;
            quantityText: string | null;
            aisleId: string | null;
            checked: number;
            displayOrder: number;
            createdAt: string;
          }
        | undefined;
      if (!existing)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Item not found.' });
      const now = new Date().toISOString();
      const name = input.name ?? existing.name;
      const key = normalizeShoppingKey(name);
      const aisleId = input.aisleId === undefined ? existing.aisleId : input.aisleId;
      const quantityText =
        input.quantityText === undefined ? existing.quantityText : input.quantityText;
      const checked = input.checked == null ? existing.checked : input.checked ? 1 : 0;
      fastify.database.sqlite
        .prepare(
          `UPDATE shopping_items
           SET name = ?, quantity_text = ?, normalized_key = ?, aisle_id = ?, checked = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(name, quantityText, key, aisleId, checked, now, request.params.id);
      rememberItem(fastify, name, aisleId, now);
      publishTrip(fastify);
      return shoppingItemSchema.parse({
        id: existing.id,
        name,
        quantityText,
        aisleId,
        normalizedKey: key,
        checked: Boolean(checked),
        displayOrder: existing.displayOrder,
        aisleName: aisleName(fastify, aisleId),
        createdAt: existing.createdAt,
        updatedAt: now,
      });
    },
  );

  fastify.delete<{ Params: { id: string } }>(
    '/api/shopping/items/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const result = fastify.database.sqlite
        .prepare(`DELETE FROM shopping_items WHERE id = ?`)
        .run(request.params.id);
      if (!result.changes)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Item not found.' });
      publishTrip(fastify);
      return reply.code(204).send();
    },
  );

  fastify.post('/api/shopping/complete-trip', { preHandler: fastify.requireOwner }, async () => {
    fastify.database.sqlite.prepare(`DELETE FROM shopping_items WHERE checked = 1`).run();
    revokeShares(fastify, 'shopping', TRIP_SCOPE);
    publishTrip(fastify);
    return shoppingListSchema.parse(loadShoppingList(fastify));
  });

  fastify.post(
    '/api/shopping/share',
    { preHandler: fastify.requireOwner },
    async (_request, reply) => {
      const share = createShareToken(fastify, {
        kind: 'shopping',
        scopeId: TRIP_SCOPE,
      });
      return reply.code(201).send(share);
    },
  );

  fastify.get('/api/public/shopping/:token', async (request, reply) => {
    try {
      const params = request.params as { token: string };
      const share = resolveShareByToken(fastify, params.token);
      if (share.kind !== 'shopping') {
        return reply.code(400).send({ error: 'REQUEST_ERROR', message: 'Not a shopping share.' });
      }
      return publicShoppingResponseSchema.parse({
        kind: 'shopping',
        shareId: share.id,
        guestToken: params.token,
        list: loadShoppingList(fastify),
      });
    } catch (error) {
      if (error instanceof ShareError) {
        return reply
          .code(error.statusCode)
          .send({ error: 'REQUEST_ERROR', message: error.message });
      }
      throw error;
    }
  });

  fastify.patch<{ Params: { token: string; id: string } }>(
    '/api/public/shopping/:token/items/:id',
    async (request, reply) => {
      try {
        const share = resolveShareByToken(fastify, request.params.token);
        if (share.kind !== 'shopping') {
          return reply.code(400).send({ error: 'REQUEST_ERROR', message: 'Not a shopping share.' });
        }
        const input = z.object({ checked: z.boolean() }).parse(request.body);
        const now = new Date().toISOString();
        const result = fastify.database.sqlite
          .prepare(`UPDATE shopping_items SET checked = ?, updated_at = ? WHERE id = ?`)
          .run(input.checked ? 1 : 0, now, request.params.id);
        if (!result.changes)
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Item not found.' });
        publishTrip(fastify);
        return shoppingListSchema.parse(loadShoppingList(fastify));
      } catch (error) {
        if (error instanceof ShareError) {
          return reply
            .code(error.statusCode)
            .send({ error: 'REQUEST_ERROR', message: error.message });
        }
        throw error;
      }
    },
  );

  fastify.get('/api/ws/shopping', { websocket: true }, (socket, request) => {
    const query = request.query as { token?: string };
    if (request.ownerSessionId) {
      subscribeRoom(shoppingRoomId(TRIP_SCOPE), socket, 'owner');
      socket.send(JSON.stringify({ type: 'shopping', list: loadShoppingList(fastify) }));
      return;
    }
    if (!query.token) {
      socket.close();
      return;
    }
    try {
      const share = resolveShareByToken(fastify, query.token);
      if (share.kind !== 'shopping') {
        socket.close();
        return;
      }
    } catch {
      socket.close();
      return;
    }
    subscribeRoom(shoppingRoomId(TRIP_SCOPE), socket, 'guest');
    socket.send(JSON.stringify({ type: 'shopping', list: loadShoppingList(fastify) }));
  });
}

function loadShoppingList(fastify: FastifyInstance) {
  const aisles = (
    fastify.database.sqlite
      .prepare(
        `SELECT id, name, position, precise_location AS preciseLocation FROM aisles ORDER BY position ASC`,
      )
      .all() as Array<{
      id: string;
      name: string;
      position: number;
      preciseLocation: string | null;
    }>
  ).map((aisle) => aisleRecordSchema.parse(aisle));

  const items = (
    fastify.database.sqlite
      .prepare(
        `SELECT i.id, i.name, i.quantity_text AS quantityText, i.normalized_key AS normalizedKey,
         i.aisle_id AS aisleId, i.checked, i.display_order AS displayOrder,
         i.created_at AS createdAt, i.updated_at AS updatedAt, a.name AS aisleName
         FROM shopping_items i
         LEFT JOIN aisles a ON a.id = i.aisle_id
         ORDER BY COALESCE(a.position, 9999) ASC, i.display_order ASC`,
      )
      .all() as Array<{
      id: string;
      name: string;
      quantityText: string | null;
      normalizedKey: string;
      aisleId: string | null;
      checked: number;
      displayOrder: number;
      createdAt: string;
      updatedAt: string;
      aisleName: string | null;
    }>
  ).map((item) =>
    shoppingItemSchema.parse({
      ...item,
      checked: Boolean(item.checked),
    }),
  );

  const suggestions = fastify.database.sqlite
    .prepare(
      `SELECT m.display_name AS displayName, m.aisle_id AS aisleId, a.name AS aisleName
       FROM shopping_item_memory m
       LEFT JOIN aisles a ON a.id = m.aisle_id
       ORDER BY m.last_used_at DESC LIMIT 40`,
    )
    .all() as Array<{
    displayName: string;
    aisleId: string | null;
    aisleName: string | null;
  }>;

  return {
    aisles,
    active: items.filter((item) => !item.checked),
    completed: items.filter((item) => item.checked),
    suggestions,
  };
}

function insertItem(
  fastify: FastifyInstance,
  input: { name: string; quantityText: string | null; aisleId: string | null },
) {
  const now = new Date().toISOString();
  const id = randomUUID();
  const key = normalizeShoppingKey(input.name);
  const remembered = fastify.database.sqlite
    .prepare(`SELECT aisle_id AS aisleId FROM shopping_item_memory WHERE normalized_key = ?`)
    .get(key) as { aisleId: string | null } | undefined;
  const aisleId = input.aisleId ?? remembered?.aisleId ?? null;
  const order = fastify.database.sqlite
    .prepare(`SELECT COALESCE(MAX(display_order), -1) + 1 AS value FROM shopping_items`)
    .get() as { value: number };
  fastify.database.sqlite
    .prepare(
      `INSERT INTO shopping_items
       (id, name, quantity_text, normalized_key, aisle_id, checked, display_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    )
    .run(id, input.name, input.quantityText, key, aisleId, order.value, now, now);
  rememberItem(fastify, input.name, aisleId, now);
  return shoppingItemSchema.parse({
    id,
    name: input.name,
    quantityText: input.quantityText,
    aisleId,
    normalizedKey: key,
    checked: false,
    displayOrder: order.value,
    aisleName: aisleName(fastify, aisleId),
    createdAt: now,
    updatedAt: now,
  });
}

function rememberItem(fastify: FastifyInstance, name: string, aisleId: string | null, now: string) {
  const key = normalizeShoppingKey(name);
  fastify.database.sqlite
    .prepare(
      `INSERT INTO shopping_item_memory (normalized_key, display_name, aisle_id, last_used_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(normalized_key) DO UPDATE SET
         display_name = excluded.display_name,
         aisle_id = COALESCE(excluded.aisle_id, shopping_item_memory.aisle_id),
         last_used_at = excluded.last_used_at`,
    )
    .run(key, name, aisleId, now);
}

function aisleName(fastify: FastifyInstance, aisleId: string | null) {
  if (!aisleId) return null;
  const row = fastify.database.sqlite
    .prepare(`SELECT name FROM aisles WHERE id = ?`)
    .get(aisleId) as { name: string } | undefined;
  return row?.name ?? null;
}

function publishTrip(fastify: FastifyInstance) {
  broadcastRoom(shoppingRoomId(TRIP_SCOPE), {
    type: 'shopping',
    list: loadShoppingList(fastify),
  });
}
