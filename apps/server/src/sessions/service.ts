import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  applyVariantOverrides,
  buildCompletionSnapshot,
  cookingSessionSchema,
  emptySessionState,
  projectPreparationView,
  recipeDraftSchema,
  resolveSessionDraft,
  sessionStateSchema,
  timerRemainingSeconds,
  type CookingSession,
  type CompletionSnapshot,
  type RecipeDraft,
  type SessionNutritionLookup,
  type SessionPatch,
  type SessionState,
  type SessionTimer,
  type SessionTimerState,
} from '@recipe-lab/shared';

interface SessionRow {
  id: string;
  recipeId: string;
  revisionId: string;
  variantId: string | null;
  scale: number;
  sessionStateJson: string;
  status: 'preparing' | 'cooking' | 'completed' | 'discarded';
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: string;
}

export class SessionConflictError extends Error {
  statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'SessionConflictError';
  }
}

export class SessionNotFoundError extends Error {
  statusCode = 404;
  constructor(message = 'Cooking session not found.') {
    super(message);
    this.name = 'SessionNotFoundError';
  }
}

export class SessionRequestError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SessionRequestError';
  }
}

export function getActiveSessionRow(fastify: FastifyInstance): SessionRow | null {
  return (
    (fastify.database.sqlite
      .prepare(
        `SELECT id, recipe_id AS recipeId, revision_id AS revisionId, variant_id AS variantId,
         scale, session_state_json AS sessionStateJson, status, created_at AS createdAt,
         started_at AS startedAt, ended_at AS endedAt, updated_at AS updatedAt
         FROM cooking_sessions WHERE status IN ('preparing', 'cooking') LIMIT 1`,
      )
      .get() as SessionRow | undefined) ?? null
  );
}

export function getSessionRow(fastify: FastifyInstance, sessionId: string): SessionRow | null {
  return (
    (fastify.database.sqlite
      .prepare(
        `SELECT id, recipe_id AS recipeId, revision_id AS revisionId, variant_id AS variantId,
         scale, session_state_json AS sessionStateJson, status, created_at AS createdAt,
         started_at AS startedAt, ended_at AS endedAt, updated_at AS updatedAt
         FROM cooking_sessions WHERE id = ?`,
      )
      .get(sessionId) as SessionRow | undefined) ?? null
  );
}

export function createPreparingSession(
  fastify: FastifyInstance,
  input: { recipeId: string; variantId: string | null; scale: number },
): CookingSession {
  if (getActiveSessionRow(fastify)) {
    throw new SessionConflictError(
      'Another cooking session is already active. Finish or discard it first.',
    );
  }
  const recipe = fastify.database.sqlite
    .prepare(
      `SELECT id, title, current_revision_id AS currentRevisionId, ready, archived
       FROM recipes WHERE id = ?`,
    )
    .get(input.recipeId) as
    | {
        id: string;
        title: string;
        currentRevisionId: string | null;
        ready: number;
        archived: number;
      }
    | undefined;
  if (!recipe?.currentRevisionId) throw new SessionNotFoundError('Recipe not found.');
  if (!recipe.ready)
    throw new SessionRequestError('Only ready recipes can start a cooking session.');
  if (recipe.archived)
    throw new SessionRequestError('Archived recipes cannot start a cooking session.');

  let revisionId = recipe.currentRevisionId;
  let variantName: string | null = null;
  if (input.variantId) {
    const variant = fastify.database.sqlite
      .prepare(
        `SELECT id, name, archived, base_revision_id AS baseRevisionId
         FROM variants WHERE id = ? AND recipe_id = ?`,
      )
      .get(input.variantId, input.recipeId) as
      { id: string; name: string; archived: number; baseRevisionId: string } | undefined;
    if (!variant) throw new SessionNotFoundError('Variant not found.');
    if (variant.archived)
      throw new SessionRequestError('Archived variants cannot start a cooking session.');
    revisionId = variant.baseRevisionId;
    variantName = variant.name;
  }

  const now = new Date().toISOString();
  const id = randomUUID();
  const state = emptySessionState();
  try {
    fastify.database.sqlite
      .prepare(
        `INSERT INTO cooking_sessions
         (id, recipe_id, revision_id, variant_id, scale, session_state_json, status, created_at, started_at, ended_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'preparing', ?, NULL, NULL, ?)`,
      )
      .run(
        id,
        input.recipeId,
        revisionId,
        input.variantId,
        input.scale,
        JSON.stringify(state),
        now,
        now,
      );
  } catch (error) {
    if (isUniqueActiveSessionError(error)) {
      throw new SessionConflictError(
        'Another cooking session is already active. Finish or discard it first.',
      );
    }
    throw error;
  }
  void variantName;
  return loadCookingSession(fastify, id)!;
}

export function patchSession(
  fastify: FastifyInstance,
  sessionId: string,
  input: SessionPatch,
): CookingSession {
  const row = requireActiveSession(fastify, sessionId);
  const currentState = sessionStateSchema.parse(JSON.parse(row.sessionStateJson));
  const statePatch = input.state ?? {};
  const nextState = sessionStateSchema.parse({
    ...currentState,
    ...statePatch,
    optionalIncluded: {
      ...currentState.optionalIncluded,
      ...(statePatch.optionalIncluded ?? {}),
    },
    practicalAccepted: {
      ...currentState.practicalAccepted,
      ...(statePatch.practicalAccepted ?? {}),
    },
    productReplacements: {
      ...currentState.productReplacements,
      ...(statePatch.productReplacements ?? {}),
    },
    ingredientReplacements: {
      ...currentState.ingredientReplacements,
      ...(statePatch.ingredientReplacements ?? {}),
    },
    promotePhotoMediaIds: statePatch.promotePhotoMediaIds ?? currentState.promotePhotoMediaIds,
  });
  const now = new Date().toISOString();
  fastify.database.sqlite
    .prepare(
      `UPDATE cooking_sessions SET scale = ?, session_state_json = ?, updated_at = ? WHERE id = ?`,
    )
    .run(input.scale ?? row.scale, JSON.stringify(nextState), now, sessionId);

  if (statePatch.productReplacements) {
    for (const [lineId, replacement] of Object.entries(statePatch.productReplacements)) {
      if (!replacement.makeRecipeDefault || !replacement.productId) continue;
      promoteProductDefault(fastify, row, lineId, replacement.productId);
    }
  }
  return loadCookingSession(fastify, sessionId)!;
}

export function startCooking(fastify: FastifyInstance, sessionId: string): CookingSession {
  const row = requireActiveSession(fastify, sessionId);
  if (row.status !== 'preparing') {
    throw new SessionRequestError('Only a preparing session can enter cooking mode.');
  }
  const now = new Date().toISOString();
  fastify.database.sqlite
    .prepare(
      `UPDATE cooking_sessions SET status = 'cooking', started_at = ?, updated_at = ? WHERE id = ?`,
    )
    .run(now, now, sessionId);
  return loadCookingSession(fastify, sessionId)!;
}

export function discardSession(fastify: FastifyInstance, sessionId: string): void {
  const row = requireActiveSession(fastify, sessionId);
  const now = new Date().toISOString();
  fastify.database.sqlite.transaction(() => {
    fastify.database.sqlite
      .prepare(
        `UPDATE cooking_sessions SET status = 'discarded', ended_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(now, now, row.id);
    fastify.database.sqlite
      .prepare(
        `UPDATE session_timers SET state = 'cancelled', updated_at = ? WHERE session_id = ? AND state IN ('idle', 'running', 'paused')`,
      )
      .run(now, row.id);
  })();
}

export function setCheckoff(
  fastify: FastifyInstance,
  sessionId: string,
  input: { itemType: string; itemId: string; checked: boolean },
): CookingSession {
  requireActiveSession(fastify, sessionId);
  const now = new Date().toISOString();
  fastify.database.sqlite
    .prepare(
      `INSERT INTO session_checkoffs (session_id, item_type, item_id, checked, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(session_id, item_type, item_id) DO UPDATE SET checked = excluded.checked, updated_at = excluded.updated_at`,
    )
    .run(sessionId, input.itemType, input.itemId, input.checked ? 1 : 0, now);
  fastify.database.sqlite
    .prepare(`UPDATE cooking_sessions SET updated_at = ? WHERE id = ?`)
    .run(now, sessionId);
  return loadCookingSession(fastify, sessionId)!;
}

export function addNote(fastify: FastifyInstance, sessionId: string, body: string): CookingSession {
  requireActiveSession(fastify, sessionId);
  const now = new Date().toISOString();
  fastify.database.sqlite
    .prepare(
      `INSERT INTO session_notes (id, session_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(randomUUID(), sessionId, body, now, now);
  fastify.database.sqlite
    .prepare(`UPDATE cooking_sessions SET updated_at = ? WHERE id = ?`)
    .run(now, sessionId);
  return loadCookingSession(fastify, sessionId)!;
}

export function updateNote(
  fastify: FastifyInstance,
  sessionId: string,
  noteId: string,
  body: string,
): CookingSession {
  requireActiveSession(fastify, sessionId);
  const now = new Date().toISOString();
  const result = fastify.database.sqlite
    .prepare(`UPDATE session_notes SET body = ?, updated_at = ? WHERE id = ? AND session_id = ?`)
    .run(body, now, noteId, sessionId);
  if (!result.changes) throw new SessionNotFoundError('Session note not found.');
  return loadCookingSession(fastify, sessionId)!;
}

export function deleteNote(
  fastify: FastifyInstance,
  sessionId: string,
  noteId: string,
): CookingSession {
  requireActiveSession(fastify, sessionId);
  const result = fastify.database.sqlite
    .prepare(`DELETE FROM session_notes WHERE id = ? AND session_id = ?`)
    .run(noteId, sessionId);
  if (!result.changes) throw new SessionNotFoundError('Session note not found.');
  return loadCookingSession(fastify, sessionId)!;
}

export function createTimer(
  fastify: FastifyInstance,
  sessionId: string,
  input: { label: string; durationSeconds: number; stepId: string | null; start: boolean },
): CookingSession {
  requireActiveSession(fastify, sessionId);
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const id = randomUUID();
  const state: SessionTimerState = input.start ? 'running' : 'idle';
  const endsAt = input.start
    ? new Date(nowDate.getTime() + input.durationSeconds * 1000).toISOString()
    : null;
  // Draft step ids are stable in snapshots; normalized instruction_steps rows use new ids.
  const stepId =
    input.stepId &&
    (fastify.database.sqlite
      .prepare(`SELECT id FROM instruction_steps WHERE id = ?`)
      .get(input.stepId) as { id: string } | undefined)
      ? input.stepId
      : null;
  fastify.database.sqlite
    .prepare(
      `INSERT INTO session_timers
       (id, session_id, step_id, label, duration_seconds, started_at, ends_at, state, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      sessionId,
      stepId,
      input.label,
      input.durationSeconds,
      input.start ? now : null,
      endsAt,
      state,
      now,
    );
  return loadCookingSession(fastify, sessionId)!;
}

export function patchTimer(
  fastify: FastifyInstance,
  sessionId: string,
  timerId: string,
  input: {
    label?: string | undefined;
    durationSeconds?: number | undefined;
    action?: 'start' | 'pause' | 'resume' | 'complete' | 'cancel' | undefined;
  },
): CookingSession {
  requireActiveSession(fastify, sessionId);
  const timer = fastify.database.sqlite
    .prepare(
      `SELECT id, label, duration_seconds AS durationSeconds, started_at AS startedAt,
       ends_at AS endsAt, state FROM session_timers WHERE id = ? AND session_id = ?`,
    )
    .get(timerId, sessionId) as
    | {
        id: string;
        label: string;
        durationSeconds: number;
        startedAt: string | null;
        endsAt: string | null;
        state: SessionTimerState;
      }
    | undefined;
  if (!timer) throw new SessionNotFoundError('Timer not found.');

  const nowDate = new Date();
  const now = nowDate.toISOString();
  const label = input.label ?? timer.label;
  let durationSeconds = input.durationSeconds ?? timer.durationSeconds;
  let state = timer.state;
  let startedAt = timer.startedAt;
  let endsAt = timer.endsAt;

  if (input.action === 'start' || input.action === 'resume') {
    state = 'running';
    startedAt = now;
    endsAt = new Date(nowDate.getTime() + durationSeconds * 1000).toISOString();
  } else if (input.action === 'pause') {
    const remaining = timerRemainingSeconds(timer, nowDate) ?? durationSeconds;
    state = 'paused';
    durationSeconds = Math.max(1, remaining);
    startedAt = null;
    endsAt = null;
  } else if (input.action === 'complete') {
    state = 'completed';
    endsAt = now;
  } else if (input.action === 'cancel') {
    state = 'cancelled';
    endsAt = null;
    startedAt = null;
  } else if (input.durationSeconds != null && state === 'running') {
    endsAt = new Date(nowDate.getTime() + durationSeconds * 1000).toISOString();
    startedAt = now;
  }

  fastify.database.sqlite
    .prepare(
      `UPDATE session_timers
       SET label = ?, duration_seconds = ?, started_at = ?, ends_at = ?, state = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(label, durationSeconds, startedAt, endsAt, state, now, timerId);
  return loadCookingSession(fastify, sessionId)!;
}

export function reconcileTimers(fastify: FastifyInstance, sessionId?: string): string[] {
  const now = new Date();
  const nowIso = now.toISOString();
  const rows = fastify.database.sqlite
    .prepare(
      `SELECT id, session_id AS sessionId, label, ends_at AS endsAt
       FROM session_timers
       WHERE state = 'running' AND ends_at IS NOT NULL AND ends_at <= ?${
         sessionId ? ' AND session_id = ?' : ''
       }`,
    )
    .all(...(sessionId ? [nowIso, sessionId] : [nowIso])) as Array<{
    id: string;
    sessionId: string;
    label: string;
    endsAt: string;
  }>;
  for (const row of rows) {
    fastify.database.sqlite
      .prepare(`UPDATE session_timers SET state = 'completed', updated_at = ? WHERE id = ?`)
      .run(nowIso, row.id);
  }
  return rows.map((row) => row.label);
}

export function completeSession(
  fastify: FastifyInstance,
  sessionId: string,
  input: {
    completedAt?: string | undefined;
    rating?: number | null | undefined;
    makeAgain?: boolean | null | undefined;
    notes?: string | undefined;
    photoMediaIds?: string[] | undefined;
    promotePhotoMediaIds?: string[] | undefined;
    proposeVariantName?: string | null | undefined;
  },
): { completionId: string; snapshot: CompletionSnapshot } {
  const row = requireActiveSession(fastify, sessionId);
  if (input.proposeVariantName != null || input.promotePhotoMediaIds) {
    patchSession(fastify, sessionId, {
      state: sessionStateSchema.partial().parse({
        ...(input.proposeVariantName !== undefined
          ? { proposeVariantName: input.proposeVariantName }
          : {}),
        ...(input.promotePhotoMediaIds !== undefined
          ? { promotePhotoMediaIds: input.promotePhotoMediaIds }
          : {}),
      }),
    });
  }
  const session = loadCookingSession(fastify, sessionId)!;
  const noteBodies = [
    ...session.notes.map((note) => note.body),
    ...(input.notes?.trim() ? [input.notes.trim()] : []),
  ];
  const photoMediaIds = input.photoMediaIds ?? [];
  const promotePhotoMediaIds = input.promotePhotoMediaIds ?? session.state.promotePhotoMediaIds;
  const snapshot = buildCompletionSnapshot({
    sessionId: session.id,
    recipeId: session.recipeId,
    recipeTitle: session.recipeTitle,
    revisionId: session.revisionId,
    revisionNumber: session.revisionNumber,
    variantId: session.variantId,
    variantName: session.variantName,
    scale: session.scale,
    state: {
      ...session.state,
      proposeVariantName: input.proposeVariantName ?? session.state.proposeVariantName,
      promotePhotoMediaIds,
    },
    draft: loadSessionDraft(fastify, row),
    projection: {
      ingredients: session.ingredients,
      combinedIngredients: session.combinedIngredients,
      equipment: session.equipment,
      steps: session.steps,
      nutritionBatch: {
        calories: session.nutritionBatch.calories ?? 0,
        proteinGrams: session.nutritionBatch.proteinGrams ?? 0,
        carbohydrateGrams: session.nutritionBatch.carbohydrateGrams ?? 0,
        fatGrams: session.nutritionBatch.fatGrams ?? 0,
      },
      nutritionPerServing:
        session.nutritionPerServing.calories == null
          ? null
          : {
              calories: session.nutritionPerServing.calories ?? 0,
              proteinGrams: session.nutritionPerServing.proteinGrams ?? 0,
              carbohydrateGrams: session.nutritionPerServing.carbohydrateGrams ?? 0,
              fatGrams: session.nutritionPerServing.fatGrams ?? 0,
            },
      nutritionWarnings: session.nutritionWarnings,
      scaledServings: session.scaledServings,
    },
    notes: noteBodies.join('\n\n'),
    photoMediaIds,
    promotePhotoMediaIds,
  });

  const completionId = randomUUID();
  const completedAt = input.completedAt ?? new Date().toISOString();
  const now = new Date().toISOString();
  const proposedName = input.proposeVariantName ?? session.state.proposeVariantName;

  fastify.database.sqlite.transaction(() => {
    fastify.database.sqlite
      .prepare(
        `INSERT INTO completions (id, recipe_id, completed_at, snapshot_json, rating, make_again, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        completionId,
        session.recipeId,
        completedAt,
        JSON.stringify(snapshot),
        input.rating ?? null,
        input.makeAgain == null ? null : input.makeAgain ? 1 : 0,
        now,
      );
    if (input.rating != null || input.makeAgain != null) {
      fastify.database.sqlite
        .prepare(
          `UPDATE recipes SET
           rating = COALESCE(?, rating),
           make_again = COALESCE(?, make_again),
           updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.rating ?? null,
          input.makeAgain == null ? null : input.makeAgain ? 1 : 0,
          now,
          session.recipeId,
        );
    }
    for (const mediaId of photoMediaIds) {
      attachCookingPhoto(fastify, session.recipeId, mediaId, now);
    }
    for (const mediaId of promotePhotoMediaIds) {
      promotePhotoToGallery(fastify, session.recipeId, mediaId);
    }
    if (proposedName?.trim()) {
      createVariantFromSession(fastify, row, proposedName.trim(), now);
    }
    fastify.database.sqlite
      .prepare(
        `UPDATE cooking_sessions SET status = 'completed', ended_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(completedAt, now, sessionId);
    fastify.database.sqlite
      .prepare(
        `UPDATE session_timers SET state = 'cancelled', updated_at = ?
         WHERE session_id = ? AND state IN ('idle', 'running', 'paused')`,
      )
      .run(now, sessionId);
  })();

  return { completionId, snapshot };
}

export function quickComplete(
  fastify: FastifyInstance,
  input: {
    recipeId: string;
    variantId: string | null;
    scale: number;
    completedAt?: string | undefined;
    rating?: number | null | undefined;
    makeAgain?: boolean | null | undefined;
    notes?: string | undefined;
    photoMediaIds?: string[] | undefined;
    promotePhotoMediaIds?: string[] | undefined;
  },
): { completionId: string; snapshot: CompletionSnapshot } {
  const session = createPreparingSession(fastify, {
    recipeId: input.recipeId,
    variantId: input.variantId,
    scale: input.scale,
  });
  return completeSession(fastify, session.id, {
    completedAt: input.completedAt,
    rating: input.rating,
    makeAgain: input.makeAgain,
    notes: input.notes,
    photoMediaIds: input.photoMediaIds,
    promotePhotoMediaIds: input.promotePhotoMediaIds,
  });
}

export function loadCookingSession(
  fastify: FastifyInstance,
  sessionId: string,
): CookingSession | null {
  const row = getSessionRow(fastify, sessionId);
  if (!row) return null;
  reconcileTimers(fastify, sessionId);
  const refreshed = getSessionRow(fastify, sessionId)!;
  const draft = loadSessionDraft(fastify, refreshed);
  const state = sessionStateSchema.parse(JSON.parse(refreshed.sessionStateJson));
  const recipe = fastify.database.sqlite
    .prepare(`SELECT title FROM recipes WHERE id = ?`)
    .get(refreshed.recipeId) as { title: string };
  const revision = fastify.database.sqlite
    .prepare(`SELECT revision_number AS revisionNumber FROM recipe_revisions WHERE id = ?`)
    .get(refreshed.revisionId) as { revisionNumber: number };
  const variant = refreshed.variantId
    ? (fastify.database.sqlite
        .prepare(`SELECT name FROM variants WHERE id = ?`)
        .get(refreshed.variantId) as { name: string } | undefined)
    : undefined;
  const nutritionLookup = buildNutritionLookup(fastify, draft, state);
  const projection = projectPreparationView({
    draft,
    scale: refreshed.scale,
    state,
    nutritionLookup,
  });
  const checkoffs = fastify.database.sqlite
    .prepare(
      `SELECT item_type AS itemType, item_id AS itemId, checked, updated_at AS updatedAt
       FROM session_checkoffs WHERE session_id = ?`,
    )
    .all(sessionId) as Array<{
    itemType: 'ingredient' | 'step' | 'equipment';
    itemId: string;
    checked: number;
    updatedAt: string;
  }>;
  const notes = fastify.database.sqlite
    .prepare(
      `SELECT id, body, created_at AS createdAt, updated_at AS updatedAt
       FROM session_notes WHERE session_id = ? ORDER BY created_at ASC`,
    )
    .all(sessionId) as Array<{
    id: string;
    body: string;
    createdAt: string;
    updatedAt: string;
  }>;
  const timers = listTimers(fastify, sessionId);
  const emptyNutrition = {
    calories: null,
    proteinGrams: null,
    carbohydrateGrams: null,
    fatGrams: null,
  };
  return cookingSessionSchema.parse({
    id: refreshed.id,
    recipeId: refreshed.recipeId,
    recipeTitle: recipe.title,
    revisionId: refreshed.revisionId,
    revisionNumber: revision.revisionNumber,
    variantId: refreshed.variantId,
    variantName: variant?.name ?? null,
    scale: refreshed.scale,
    status: refreshed.status,
    state,
    baseServings: draft.servings,
    scaledServings: projection.scaledServings,
    yieldLabel: draft.yieldLabel,
    ingredients: projection.ingredients,
    combinedIngredients: projection.combinedIngredients,
    equipment: projection.equipment,
    steps: projection.steps,
    checkoffs: checkoffs.map((item) => ({
      itemType: item.itemType,
      itemId: item.itemId,
      checked: Boolean(item.checked),
      updatedAt: item.updatedAt,
    })),
    notes,
    timers,
    nutritionBatch: {
      calories: projection.nutritionBatch.calories,
      proteinGrams: projection.nutritionBatch.proteinGrams,
      carbohydrateGrams: projection.nutritionBatch.carbohydrateGrams,
      fatGrams: projection.nutritionBatch.fatGrams,
    },
    nutritionPerServing: projection.nutritionPerServing
      ? {
          calories: projection.nutritionPerServing.calories,
          proteinGrams: projection.nutritionPerServing.proteinGrams,
          carbohydrateGrams: projection.nutritionPerServing.carbohydrateGrams,
          fatGrams: projection.nutritionPerServing.fatGrams,
        }
      : emptyNutrition,
    nutritionWarnings: projection.nutritionWarnings,
    createdAt: refreshed.createdAt,
    startedAt: refreshed.startedAt,
    endedAt: refreshed.endedAt,
    updatedAt: refreshed.updatedAt,
  });
}

function listTimers(fastify: FastifyInstance, sessionId: string): SessionTimer[] {
  const now = new Date();
  const rows = fastify.database.sqlite
    .prepare(
      `SELECT id, step_id AS stepId, label, duration_seconds AS durationSeconds,
       started_at AS startedAt, ends_at AS endsAt, state, updated_at AS updatedAt
       FROM session_timers WHERE session_id = ? ORDER BY updated_at ASC`,
    )
    .all(sessionId) as Array<{
    id: string;
    stepId: string | null;
    label: string;
    durationSeconds: number;
    startedAt: string | null;
    endsAt: string | null;
    state: SessionTimerState;
    updatedAt: string;
  }>;
  return rows.map((row) => ({
    ...row,
    remainingSeconds: timerRemainingSeconds(row, now),
  }));
}

function loadSessionDraft(fastify: FastifyInstance, row: SessionRow): RecipeDraft {
  const revision = fastify.database.sqlite
    .prepare(`SELECT snapshot_json AS snapshotJson FROM recipe_revisions WHERE id = ?`)
    .get(row.revisionId) as { snapshotJson: string } | undefined;
  if (!revision) throw new SessionNotFoundError('Session revision was not found.');
  const base = recipeDraftSchema.parse(JSON.parse(revision.snapshotJson));
  if (!row.variantId) return base;
  const overrides = fastify.database.sqlite
    .prepare(
      `SELECT field_path AS fieldPath, value_json AS valueJson FROM variant_overrides WHERE variant_id = ?`,
    )
    .all(row.variantId) as Array<{ fieldPath: string; valueJson: string }>;
  return resolveSessionDraft(
    base,
    overrides.map((override) => ({
      fieldPath: override.fieldPath,
      value: JSON.parse(override.valueJson) as unknown,
    })),
  );
}

function buildNutritionLookup(
  fastify: FastifyInstance,
  draft: RecipeDraft,
  state: SessionState,
): SessionNutritionLookup {
  const lookup: SessionNutritionLookup = new Map();
  for (const section of draft.sections) {
    for (const line of section.ingredients) {
      const replacement = state.ingredientReplacements[line.id];
      const ingredientId = replacement?.ingredientId ?? line.ingredientId;
      if (!ingredientId) continue;
      const productReplacement = state.productReplacements[line.id];
      const productId =
        productReplacement?.productId ?? replacement?.productId ?? line.defaultProductId;
      const ingredient = fastify.database.sqlite
        .prepare(
          `SELECT calories_per_100g AS calories, protein_per_100g AS proteinGrams,
           carbohydrate_per_100g AS carbohydrateGrams, fat_per_100g AS fatGrams
           FROM ingredients WHERE id = ?`,
        )
        .get(ingredientId) as
        | {
            calories: number | null;
            proteinGrams: number | null;
            carbohydrateGrams: number | null;
            fatGrams: number | null;
          }
        | undefined;
      const product = productId
        ? (fastify.database.sqlite
            .prepare(
              `SELECT id, brand, name, serving_value AS servingValue, serving_unit AS servingUnit,
               calories_per_serving AS calories, protein_per_serving AS proteinGrams,
               carbohydrate_per_serving AS carbohydrateGrams, fat_per_serving AS fatGrams
               FROM products WHERE id = ? AND ingredient_id = ?`,
            )
            .get(productId, ingredientId) as
            | {
                id: string;
                brand: string | null;
                name: string;
                servingValue: number;
                servingUnit: string;
                calories: number;
                proteinGrams: number;
                carbohydrateGrams: number;
                fatGrams: number;
              }
            | undefined)
        : (fastify.database.sqlite
            .prepare(
              `SELECT p.id, p.brand, p.name, p.serving_value AS servingValue, p.serving_unit AS servingUnit,
               p.calories_per_serving AS calories, p.protein_per_serving AS proteinGrams,
               p.carbohydrate_per_serving AS carbohydrateGrams, p.fat_per_serving AS fatGrams
               FROM products p
               JOIN ingredient_product_preferences ipp ON ipp.product_id = p.id
               WHERE p.ingredient_id = ? AND ipp.is_default = 1
               LIMIT 1`,
            )
            .get(ingredientId) as
            | {
                id: string;
                brand: string | null;
                name: string;
                servingValue: number;
                servingUnit: string;
                calories: number;
                proteinGrams: number;
                carbohydrateGrams: number;
                fatGrams: number;
              }
            | undefined);
      const unit = replacement?.unit ?? line.unit;
      const targetUnit = product?.servingUnit ?? 'g';
      const conversion = unit
        ? (fastify.database.sqlite
            .prepare(
              `SELECT factor FROM ingredient_conversions
             WHERE ingredient_id = ? AND lower(from_unit) = lower(?) AND lower(to_unit) = lower(?)`,
            )
            .get(ingredientId, unit, targetUnit) as { factor: number } | undefined)
        : undefined;
      lookup.set(line.id, {
        genericPer100g:
          ingredient && Object.values(ingredient).every((value) => value != null)
            ? {
                calories: ingredient.calories!,
                proteinGrams: ingredient.proteinGrams!,
                carbohydrateGrams: ingredient.carbohydrateGrams!,
                fatGrams: ingredient.fatGrams!,
              }
            : null,
        product: product
          ? {
              servingAmount: product.servingValue,
              servingUnit: product.servingUnit,
              macrosPerServing: {
                calories: product.calories,
                proteinGrams: product.proteinGrams,
                carbohydrateGrams: product.carbohydrateGrams,
                fatGrams: product.fatGrams,
              },
            }
          : null,
        conversionFactor: conversion?.factor ?? null,
        conversionWarning:
          !conversion && unit && targetUnit !== unit
            ? `No reliable ${unit} to ${targetUnit} conversion for this ingredient.`
            : null,
        productId: product?.id ?? null,
        productLabel: product ? [product.brand, product.name].filter(Boolean).join(' ') : null,
      });
    }
  }
  return lookup;
}

function promoteProductDefault(
  fastify: FastifyInstance,
  row: SessionRow,
  lineId: string,
  productId: string,
) {
  const draft = loadSessionDraft(fastify, row);
  const line = draft.sections
    .flatMap((section) => section.ingredients)
    .find((item) => item.id === lineId);
  if (!line?.ingredientId) return;
  const product = fastify.database.sqlite
    .prepare(`SELECT id FROM products WHERE id = ? AND ingredient_id = ?`)
    .get(productId, line.ingredientId) as { id: string } | undefined;
  if (!product) return;
  const now = new Date().toISOString();
  fastify.database.sqlite.transaction(() => {
    fastify.database.sqlite
      .prepare(`UPDATE ingredient_product_preferences SET is_default = 0 WHERE ingredient_id = ?`)
      .run(line.ingredientId);
    fastify.database.sqlite
      .prepare(
        `INSERT INTO ingredient_product_preferences (ingredient_id, product_id, is_default)
         VALUES (?, ?, 1)
         ON CONFLICT(ingredient_id, product_id) DO UPDATE SET is_default = 1`,
      )
      .run(line.ingredientId, productId);
  })();
  void now;
}

function attachCookingPhoto(
  fastify: FastifyInstance,
  recipeId: string,
  mediaId: string,
  _now: string,
) {
  const media = fastify.database.sqlite
    .prepare(`SELECT id FROM media WHERE id = ?`)
    .get(mediaId) as { id: string } | undefined;
  if (!media) throw new SessionRequestError('Completion photo was not found.');
  const existing = fastify.database.sqlite
    .prepare(`SELECT media_id AS mediaId FROM recipe_photos WHERE recipe_id = ? AND media_id = ?`)
    .get(recipeId, mediaId) as { mediaId: string } | undefined;
  if (existing) {
    fastify.database.sqlite
      .prepare(
        `UPDATE recipe_photos SET provenance = CASE WHEN provenance = 'cooking' THEN provenance ELSE provenance END
         WHERE recipe_id = ? AND media_id = ?`,
      )
      .run(recipeId, mediaId);
    return;
  }
  const order = fastify.database.sqlite
    .prepare(
      `SELECT COALESCE(MAX(display_order), -1) + 1 AS value FROM recipe_photos WHERE recipe_id = ?`,
    )
    .get(recipeId) as { value: number };
  fastify.database.sqlite
    .prepare(
      `INSERT INTO recipe_photos (recipe_id, media_id, provenance, display_order) VALUES (?, ?, 'cooking', ?)`,
    )
    .run(recipeId, mediaId, order.value);
}

function promotePhotoToGallery(fastify: FastifyInstance, recipeId: string, mediaId: string) {
  const existing = fastify.database.sqlite
    .prepare(`SELECT media_id AS mediaId FROM recipe_photos WHERE recipe_id = ? AND media_id = ?`)
    .get(recipeId, mediaId) as { mediaId: string } | undefined;
  if (existing) {
    fastify.database.sqlite
      .prepare(
        `UPDATE recipe_photos SET provenance = 'authoring' WHERE recipe_id = ? AND media_id = ?`,
      )
      .run(recipeId, mediaId);
    return;
  }
  attachCookingPhoto(fastify, recipeId, mediaId, new Date().toISOString());
  fastify.database.sqlite
    .prepare(
      `UPDATE recipe_photos SET provenance = 'authoring' WHERE recipe_id = ? AND media_id = ?`,
    )
    .run(recipeId, mediaId);
}

function createVariantFromSession(
  fastify: FastifyInstance,
  row: SessionRow,
  name: string,
  now: string,
) {
  const state = sessionStateSchema.parse(JSON.parse(row.sessionStateJson));
  const base = loadSessionDraft(fastify, { ...row, variantId: null });
  const sessionDraft = applySessionStateToDraftLocal(scaleDraftLocal(base, row.scale), state);
  const overrides: Array<{ fieldPath: string; value: unknown }> = [];
  if (sessionDraft.title !== base.title)
    overrides.push({ fieldPath: 'title', value: sessionDraft.title });
  if (JSON.stringify(sessionDraft.sections) !== JSON.stringify(base.sections)) {
    overrides.push({ fieldPath: 'sections', value: sessionDraft.sections });
  }
  if (!overrides.length) {
    // Still create a named variant pinned to this revision for the proposed session changes note.
    overrides.push({
      fieldPath: 'description',
      value: `${base.description}\n\nSession note variant.`.trim(),
    });
  }
  const variantId = randomUUID();
  fastify.database.sqlite
    .prepare(
      `INSERT INTO variants
       (id, recipe_id, name, base_revision_id, favorite, archived, is_default, cover_media_id, has_conflicts, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, NULL, 0, ?, ?)`,
    )
    .run(variantId, row.recipeId, name, row.revisionId, now, now);
  for (const override of overrides) {
    const fieldPath = override.fieldPath as keyof RecipeDraft;
    fastify.database.sqlite
      .prepare(
        `INSERT INTO variant_overrides (id, variant_id, field_path, value_json, base_value_hash)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        variantId,
        override.fieldPath,
        JSON.stringify(override.value),
        createHash('sha256').update(JSON.stringify(base[fieldPath])).digest('hex'),
      );
  }
  void applyVariantOverrides;
}

function scaleDraftLocal(draft: RecipeDraft, scale: number): RecipeDraft {
  return recipeDraftSchema.parse({
    ...draft,
    servings: draft.servings == null ? null : draft.servings * scale,
    yieldAmount: draft.yieldAmount == null ? null : draft.yieldAmount * scale,
    sections: draft.sections.map((section) => ({
      ...section,
      ingredients: section.ingredients.map((line) => ({
        ...line,
        quantity: line.quantity == null ? null : line.quantity * scale,
      })),
    })),
  });
}

function applySessionStateToDraftLocal(draft: RecipeDraft, state: SessionState): RecipeDraft {
  return recipeDraftSchema.parse({
    ...draft,
    sections: draft.sections.map((section) => ({
      ...section,
      ingredients: section.ingredients.map((line) => {
        const replacement = state.ingredientReplacements[line.id];
        const practical = state.practicalAccepted[line.id];
        const product = state.productReplacements[line.id];
        const next = replacement
          ? {
              ...line,
              name: replacement.name,
              ingredientId: replacement.ingredientId,
              quantity: replacement.quantity,
              unit: replacement.unit,
              preparation: replacement.preparation,
              defaultProductId: replacement.productId,
            }
          : line;
        return {
          ...next,
          quantity: practical?.quantity ?? next.quantity,
          unit: practical?.unit ?? next.unit,
          defaultProductId: product?.productId ?? next.defaultProductId,
        };
      }),
    })),
  });
}

function requireActiveSession(fastify: FastifyInstance, sessionId: string): SessionRow {
  const row = getSessionRow(fastify, sessionId);
  if (!row) throw new SessionNotFoundError();
  if (row.status !== 'preparing' && row.status !== 'cooking') {
    throw new SessionRequestError('This cooking session is no longer active.');
  }
  return row;
}

function isUniqueActiveSessionError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}
