import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  applyVariantOverrides,
  recipeDraftSchema,
  recipeSnapshotSchema,
  shareRecordSchema,
  withBasePath,
  type RecipeSnapshot,
  type ShareKind,
  type ShareRecord,
} from '@recipe-lab/shared';
import { tokenHash } from '../auth.js';
import { getSessionRow, loadCookingSession } from '../sessions/service.js';

interface ShareRow {
  id: string;
  kind: ShareKind;
  scopeId: string;
  tokenHash: string;
  snapshotJson: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export class ShareError extends Error {
  constructor(
    message: string,
    public statusCode: number,
  ) {
    super(message);
    this.name = 'ShareError';
  }
}

export function createShareToken(
  fastify: FastifyInstance,
  input: {
    kind: ShareKind;
    scopeId: string;
    expiresAt?: string | null | undefined;
    snapshot?: unknown;
    label?: string | null | undefined;
  },
): ShareRecord & { rawToken: string } {
  validateScope(fastify, input.kind, input.scopeId);
  if (input.kind === 'cooking') {
    revokeShares(fastify, 'cooking', input.scopeId);
  }
  const id = randomUUID();
  const rawToken = randomBytes(32).toString('base64url');
  const now = new Date().toISOString();
  fastify.database.sqlite
    .prepare(
      `INSERT INTO share_tokens
       (id, kind, token_hash, scope_id, snapshot_json, created_at, expires_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
    )
    .run(
      id,
      input.kind,
      tokenHash(rawToken),
      input.scopeId,
      input.snapshot == null ? null : JSON.stringify(input.snapshot),
      now,
      input.expiresAt ?? null,
    );

  if (input.kind === 'cooking') {
    fastify.database.sqlite
      .prepare(
        `INSERT INTO session_guests
         (id, session_id, share_token_id, token_hash, display_label, revoked_at, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        randomUUID(),
        input.scopeId,
        id,
        tokenHash(rawToken),
        input.label ?? 'Guest link',
        now,
        now,
      );
  }

  return {
    ...toShareRecord(
      {
        id,
        kind: input.kind,
        scopeId: input.scopeId,
        tokenHash: tokenHash(rawToken),
        snapshotJson: input.snapshot == null ? null : JSON.stringify(input.snapshot),
        createdAt: now,
        expiresAt: input.expiresAt ?? null,
        revokedAt: null,
      },
      rawToken,
      fastify.appConfig.basePath,
    ),
    rawToken,
  };
}

export function listShares(fastify: FastifyInstance, kind?: ShareKind): ShareRecord[] {
  const rows = (
    kind
      ? fastify.database.sqlite
          .prepare(
            `SELECT id, kind, scope_id AS scopeId, token_hash AS tokenHash, snapshot_json AS snapshotJson,
             created_at AS createdAt, expires_at AS expiresAt, revoked_at AS revokedAt
             FROM share_tokens WHERE kind = ? ORDER BY created_at DESC`,
          )
          .all(kind)
      : fastify.database.sqlite
          .prepare(
            `SELECT id, kind, scope_id AS scopeId, token_hash AS tokenHash, snapshot_json AS snapshotJson,
             created_at AS createdAt, expires_at AS expiresAt, revoked_at AS revokedAt
             FROM share_tokens ORDER BY created_at DESC`,
          )
          .all()
  ) as ShareRow[];
  return rows.map((row) => toShareRecord(row, null, fastify.appConfig.basePath));
}

export function revokeShare(fastify: FastifyInstance, shareId: string) {
  const now = new Date().toISOString();
  const result = fastify.database.sqlite
    .prepare(`UPDATE share_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?`)
    .run(now, shareId);
  if (!result.changes) throw new ShareError('Share not found.', 404);
  fastify.database.sqlite
    .prepare(
      `UPDATE session_guests SET revoked_at = COALESCE(revoked_at, ?) WHERE share_token_id = ?`,
    )
    .run(now, shareId);
}

export function revokeShares(fastify: FastifyInstance, kind: ShareKind, scopeId: string) {
  const now = new Date().toISOString();
  const shares = fastify.database.sqlite
    .prepare(`SELECT id FROM share_tokens WHERE kind = ? AND scope_id = ? AND revoked_at IS NULL`)
    .all(kind, scopeId) as Array<{ id: string }>;
  for (const share of shares) {
    fastify.database.sqlite
      .prepare(`UPDATE share_tokens SET revoked_at = ? WHERE id = ?`)
      .run(now, share.id);
    fastify.database.sqlite
      .prepare(
        `UPDATE session_guests SET revoked_at = COALESCE(revoked_at, ?) WHERE share_token_id = ?`,
      )
      .run(now, share.id);
  }
}

export function resolveShareByToken(fastify: FastifyInstance, rawToken: string): ShareRow {
  const row = fastify.database.sqlite
    .prepare(
      `SELECT id, kind, scope_id AS scopeId, token_hash AS tokenHash, snapshot_json AS snapshotJson,
       created_at AS createdAt, expires_at AS expiresAt, revoked_at AS revokedAt
       FROM share_tokens WHERE token_hash = ?`,
    )
    .get(tokenHash(rawToken)) as ShareRow | undefined;
  if (!row) throw new ShareError('Share link is invalid.', 404);
  if (row.revokedAt) throw new ShareError('Share link has been revoked.', 410);
  if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) {
    throw new ShareError('Share link has expired.', 410);
  }
  return row;
}

export function buildRecipeSnapshot(
  fastify: FastifyInstance,
  recipeId: string,
  variantId: string | null,
): RecipeSnapshot {
  const recipe = fastify.database.sqlite
    .prepare(
      `SELECT id, title, current_revision_id AS currentRevisionId, archived
       FROM recipes WHERE id = ?`,
    )
    .get(recipeId) as
    { id: string; title: string; currentRevisionId: string | null; archived: number } | undefined;
  if (!recipe?.currentRevisionId) throw new ShareError('Recipe not found.', 404);

  let revisionId = recipe.currentRevisionId;
  let variantName: string | null = null;
  if (variantId) {
    const variant = fastify.database.sqlite
      .prepare(
        `SELECT name, base_revision_id AS baseRevisionId FROM variants WHERE id = ? AND recipe_id = ?`,
      )
      .get(variantId, recipeId) as { name: string; baseRevisionId: string } | undefined;
    if (!variant) throw new ShareError('Variant not found.', 404);
    revisionId = variant.baseRevisionId;
    variantName = variant.name;
  }

  const revision = fastify.database.sqlite
    .prepare(`SELECT snapshot_json AS snapshotJson FROM recipe_revisions WHERE id = ?`)
    .get(revisionId) as { snapshotJson: string } | undefined;
  if (!revision) throw new ShareError('Recipe revision not found.', 404);
  let draft = recipeDraftSchema.parse(JSON.parse(revision.snapshotJson));
  if (variantId) {
    const overrides = fastify.database.sqlite
      .prepare(
        `SELECT field_path AS fieldPath, value_json AS valueJson FROM variant_overrides WHERE variant_id = ?`,
      )
      .all(variantId) as Array<{ fieldPath: string; valueJson: string }>;
    draft = applyVariantOverrides(
      draft,
      overrides.map((item) => ({
        fieldPath: item.fieldPath,
        value: JSON.parse(item.valueJson) as unknown,
      })),
    );
  }

  const emptyNutrition = {
    calories: null,
    proteinGrams: null,
    carbohydrateGrams: null,
    fatGrams: null,
  };
  return recipeSnapshotSchema.parse({
    title: draft.title,
    variantName,
    yieldLabel: draft.yieldLabel,
    servings: draft.servings,
    sourceName: draft.sourceName,
    sourceUrl: draft.sourceUrl,
    tags: draft.tags,
    draft,
    nutritionBatch: {
      calories: null,
      proteinGrams: null,
      carbohydrateGrams: null,
      fatGrams: null,
    },
    nutritionPerServing: emptyNutrition,
    photoMediaIds: draft.photoMediaIds,
    createdAt: new Date().toISOString(),
  });
}

export function touchGuest(fastify: FastifyInstance, rawToken: string) {
  const now = new Date().toISOString();
  fastify.database.sqlite
    .prepare(
      `UPDATE session_guests SET last_seen_at = ? WHERE token_hash = ? AND revoked_at IS NULL`,
    )
    .run(now, tokenHash(rawToken));
}

export function assertCookingGuestAccess(
  fastify: FastifyInstance,
  rawToken: string,
  sessionId: string,
) {
  const share = resolveShareByToken(fastify, rawToken);
  if (share.kind !== 'cooking') throw new ShareError('Not a cooking share.', 400);
  if (share.scopeId !== sessionId) throw new ShareError('Share does not match this session.', 403);
  const session = getSessionRow(fastify, sessionId);
  if (!session || (session.status !== 'preparing' && session.status !== 'cooking')) {
    throw new ShareError('Cooking session is no longer active.', 410);
  }
  touchGuest(fastify, rawToken);
  return { share, session: loadCookingSession(fastify, sessionId)! };
}

function validateScope(fastify: FastifyInstance, kind: ShareKind, scopeId: string) {
  if (kind === 'cooking') {
    const session = getSessionRow(fastify, scopeId);
    if (!session || (session.status !== 'preparing' && session.status !== 'cooking')) {
      throw new ShareError('An active cooking session is required.', 400);
    }
    return;
  }
  if (kind === 'recipe_snapshot') {
    const recipe = fastify.database.sqlite
      .prepare(`SELECT id FROM recipes WHERE id = ?`)
      .get(scopeId) as { id: string } | undefined;
    if (!recipe) throw new ShareError('Recipe not found.', 404);
    return;
  }
  if (kind === 'shopping') {
    // Trip scope is a synthetic constant until shopping trips get explicit ids.
    return;
  }
}

function toShareRecord(row: ShareRow, rawToken: string | null, basePath = ''): ShareRecord {
  return shareRecordSchema.parse({
    id: row.id,
    kind: row.kind,
    scopeId: row.scopeId,
    token: rawToken,
    urlPath: pathForShare(row.kind, rawToken ?? 'revoked', basePath),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    label: null,
  });
}

function pathForShare(kind: ShareKind, token: string, basePath = '') {
  if (kind === 'cooking') return withBasePath(basePath, `/join/${token}`);
  if (kind === 'recipe_snapshot') return withBasePath(basePath, `/s/${token}`);
  return withBasePath(basePath, `/shop/${token}`);
}
