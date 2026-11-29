import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import webpush from 'web-push';
import type { AppConfig } from '../config.js';
import type { PushSubscriptionInput } from '@recipe-lab/shared';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function getVapidPublicKey(fastify: FastifyInstance, config: AppConfig): string | null {
  const keys = ensureVapidKeys(fastify, config);
  return keys?.publicKey ?? null;
}

export function savePushSubscription(
  fastify: FastifyInstance,
  input: PushSubscriptionInput & { sessionId: string | null },
) {
  const now = new Date().toISOString();
  const existing = fastify.database.sqlite
    .prepare(`SELECT id FROM push_subscriptions WHERE endpoint = ?`)
    .get(input.endpoint) as { id: string } | undefined;
  if (existing) {
    fastify.database.sqlite
      .prepare(
        `UPDATE push_subscriptions
         SET p256dh = ?, auth = ?, expiration_time = ?, device_label = ?, session_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.keys.p256dh,
        input.keys.auth,
        input.expirationTime,
        input.deviceLabel,
        input.sessionId,
        now,
        existing.id,
      );
    return;
  }
  fastify.database.sqlite
    .prepare(
      `INSERT INTO push_subscriptions
       (id, endpoint, p256dh, auth, expiration_time, device_label, session_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      input.endpoint,
      input.keys.p256dh,
      input.keys.auth,
      input.expirationTime,
      input.deviceLabel,
      input.sessionId,
      now,
      now,
    );
}

export async function sendPushToAll(
  fastify: FastifyInstance,
  config: AppConfig,
  payload: { title: string; body: string },
) {
  const keys = ensureVapidKeys(fastify, config);
  if (!keys) return;
  webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  const rows = fastify.database.sqlite
    .prepare(`SELECT id, endpoint, p256dh, auth FROM push_subscriptions`)
    .all() as Array<{ id: string; endpoint: string; p256dh: string; auth: string }>;
  await Promise.all(
    rows.map(async (row) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: row.endpoint,
            keys: { p256dh: row.p256dh, auth: row.auth },
          },
          JSON.stringify(payload),
        );
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'statusCode' in error &&
          ((error as { statusCode?: number }).statusCode === 404 ||
            (error as { statusCode?: number }).statusCode === 410)
        ) {
          fastify.database.sqlite
            .prepare(`DELETE FROM push_subscriptions WHERE id = ?`)
            .run(row.id);
        }
      }
    }),
  );
}

function ensureVapidKeys(fastify: FastifyInstance, config: AppConfig): VapidKeys | null {
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    return {
      publicKey: config.vapidPublicKey,
      privateKey: config.vapidPrivateKey,
      subject: config.vapidSubject,
    };
  }
  const stored = fastify.database.sqlite
    .prepare(`SELECT value_json AS valueJson FROM app_secrets WHERE key = 'vapid'`)
    .get() as { valueJson: string } | undefined;
  if (stored) return JSON.parse(stored.valueJson) as VapidKeys;
  try {
    const generated = webpush.generateVAPIDKeys();
    const keys: VapidKeys = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      subject: config.vapidSubject,
    };
    const now = new Date().toISOString();
    fastify.database.sqlite
      .prepare(
        `INSERT INTO app_secrets (key, value_json, updated_at) VALUES ('vapid', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(keys), now);
    return keys;
  } catch {
    return null;
  }
}
