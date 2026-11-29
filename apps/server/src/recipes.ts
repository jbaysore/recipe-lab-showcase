import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import {
  applyVariantOverrides,
  calculateRecipeTiming,
  emptyRecipeDraft,
  estimateDraftNutrition,
  readDraftPath,
  recipeCreateSchema,
  recipeDraftSchema,
  recipePatchSchema,
  recipeRevisionSchema,
  recipeSimilarity,
  scaleAndCombineIngredients,
  validateRecipeDraft,
  valueHash,
  variantInputSchema,
  withBasePath,
  type RecipeDraft,
  type RecipeIngredientDraft,
  type RecipeRevision,
  type NutritionLookup,
  type VariantInput,
  type VariantRecord,
} from '@recipe-lab/shared';
import type { AppConfig } from './config.js';
import { registerCatalogRoutes } from './catalog.js';
import { recipeRevisions, recipeWorkingDrafts, recipes } from './db/schema.js';
import type { BackgroundJobRunner } from './jobs/runner.js';
import { copyImportedImage, fetchRecipePage } from './recipes/importer.js';
import type { MediaService } from './media/service.js';

const idParamsSchema = z.object({ id: z.string().uuid() });
const revisionParamsSchema = z.object({ id: z.string().uuid(), revisionId: z.string().uuid() });

export function registerRecipeRoutes(
  fastify: FastifyInstance,
  config: AppConfig,
  mediaService: MediaService,
  jobRunner: BackgroundJobRunner,
) {
  registerCatalogRoutes(fastify);

  fastify.post('/api/recipes', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const input = recipeCreateSchema.parse(request.body);
    const now = new Date().toISOString();
    const recipeId = randomUUID();
    const revisionId = randomUUID();
    const draft = emptyRecipeDraft(input);
    const recipe = {
      id: recipeId,
      title: draft.title,
      description: draft.description,
      yieldLabel: draft.yieldLabel,
      servings: draft.servings,
      totalMinutes: input.totalMinutes,
      ready: false,
      archived: false,
      favorite: false,
      createdAt: now,
      updatedAt: now,
    };
    fastify.database.orm.transaction((transaction) => {
      transaction.insert(recipes).values(recipe).run();
      transaction
        .insert(recipeRevisions)
        .values({
          id: revisionId,
          recipeId,
          revisionNumber: 1,
          snapshotJson: JSON.stringify(draft),
          createdAt: now,
        })
        .run();
      transaction
        .insert(recipeWorkingDrafts)
        .values({ recipeId, draftJson: JSON.stringify(draft), updatedAt: now })
        .run();
      transaction
        .update(recipes)
        .set({ currentRevisionId: revisionId })
        .where(eq(recipes.id, recipeId))
        .run();
    });
    return reply.code(201).send(
      toSummary(
        {
          ...recipe,
          caloriesPerServing: null,
          proteinPerServing: null,
          carbohydratePerServing: null,
          fatPerServing: null,
          makeAgain: null,
          rating: null,
          coverMediaId: null,
          sourceName: null,
          sourceUrl: null,
          currentRevisionId: revisionId,
        },
        [],
        config.basePath,
      ),
    );
  });

  fastify.get('/api/recipes/:id', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const detail = await buildRecipeDetail(fastify, id);
    return detail ?? reply.code(404).send({ error: 'NOT_FOUND', message: 'Recipe not found.' });
  });

  fastify.put(
    '/api/recipes/:id/draft',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const draft = recipeDraftSchema.parse(request.body);
      if (!recipeExists(fastify, id))
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Recipe not found.' });
      const now = new Date().toISOString();
      fastify.database.sqlite
        .prepare(
          `INSERT INTO recipe_working_drafts (recipe_id, draft_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(recipe_id) DO UPDATE SET draft_json = excluded.draft_json, updated_at = excluded.updated_at`,
        )
        .run(id, JSON.stringify(draft), now);
      return { updatedAt: now, validation: validateRecipeDraft(draft) };
    },
  );

  fastify.post(
    '/api/recipes/:id/revisions',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const draft = recipeDraftSchema.parse(request.body);
      if (!recipeExists(fastify, id))
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Recipe not found.' });
      await saveRecipeRevision(fastify, id, draft);
      return buildRecipeDetail(fastify, id);
    },
  );

  fastify.get(
    '/api/recipes/:id/revisions/:revisionId',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id, revisionId } = revisionParamsSchema.parse(request.params);
      const revision = loadRevision(fastify, revisionId);
      return revision?.recipeId === id
        ? revision
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Revision not found.' });
    },
  );

  fastify.post(
    '/api/recipes/:id/revisions/:revisionId/restore',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id, revisionId } = revisionParamsSchema.parse(request.params);
      const revision = loadRevision(fastify, revisionId);
      if (!revision || revision.recipeId !== id)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Revision not found.' });
      await saveRecipeRevision(fastify, id, revision.snapshot);
      return buildRecipeDetail(fastify, id);
    },
  );

  fastify.post(
    '/api/recipes/:id/variants',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const input = variantInputSchema.parse(request.body);
      const current = currentRevision(fastify, id);
      if (!current)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Recipe not found.' });
      const variantId = randomUUID();
      const now = new Date().toISOString();
      const existingCount = fastify.database.sqlite
        .prepare('SELECT COUNT(*) AS count FROM variants WHERE recipe_id = ?')
        .get(id) as { count: number };
      try {
        fastify.database.sqlite.transaction(() => {
          const makeDefault = input.isDefault || existingCount.count === 0;
          if (makeDefault)
            fastify.database.sqlite
              .prepare('UPDATE variants SET is_default = 0 WHERE recipe_id = ?')
              .run(id);
          fastify.database.sqlite
            .prepare(
              `INSERT INTO variants
               (id, recipe_id, name, base_revision_id, favorite, archived, is_default, cover_media_id, has_conflicts, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            )
            .run(
              variantId,
              id,
              input.name,
              current.id,
              bool(input.favorite),
              bool(input.archived),
              bool(makeDefault),
              input.coverMediaId,
              now,
              now,
            );
          replaceVariantOverrides(fastify, variantId, input, current.snapshot);
          replaceVariantTags(fastify, variantId, input.tags, now);
        })();
      } catch (error) {
        if (String(error).includes('UNIQUE'))
          return reply
            .code(409)
            .send({ error: 'VARIANT_EXISTS', message: 'A variant with that name already exists.' });
        throw error;
      }
      return reply
        .code(201)
        .send((await listVariants(fastify, id)).find((item) => item.id === variantId));
    },
  );

  fastify.put('/api/variants/:id', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = variantInputSchema.parse(request.body);
    const existing = fastify.database.sqlite
      .prepare('SELECT recipe_id AS recipeId FROM variants WHERE id = ?')
      .get(id) as { recipeId: string } | undefined;
    if (!existing)
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Variant not found.' });
    const current = currentRevision(fastify, existing.recipeId)!;
    const now = new Date().toISOString();
    try {
      fastify.database.sqlite.transaction(() => {
        const otherDefault = fastify.database.sqlite
          .prepare('SELECT 1 FROM variants WHERE recipe_id = ? AND id <> ? AND is_default = 1')
          .get(existing.recipeId, id);
        const makeDefault = input.isDefault || !otherDefault;
        if (makeDefault)
          fastify.database.sqlite
            .prepare('UPDATE variants SET is_default = 0 WHERE recipe_id = ?')
            .run(existing.recipeId);
        fastify.database.sqlite
          .prepare(
            `UPDATE variants SET name = ?, base_revision_id = ?, favorite = ?, archived = ?,
             is_default = ?, cover_media_id = ?, has_conflicts = 0, updated_at = ? WHERE id = ?`,
          )
          .run(
            input.name,
            current.id,
            bool(input.favorite),
            bool(input.archived),
            bool(makeDefault),
            input.coverMediaId,
            now,
            id,
          );
        replaceVariantOverrides(fastify, id, input, current.snapshot);
        replaceVariantTags(fastify, id, input.tags, now);
      })();
    } catch (error) {
      if (String(error).includes('UNIQUE'))
        return reply
          .code(409)
          .send({ error: 'VARIANT_EXISTS', message: 'A variant with that name already exists.' });
      throw error;
    }
    return (await listVariants(fastify, existing.recipeId)).find((item) => item.id === id);
  });

  fastify.patch(
    '/api/recipes/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const input = recipePatchSchema.parse(request.body);
      const [existing] = await fastify.database.orm
        .select()
        .from(recipes)
        .where(eq(recipes.id, id))
        .limit(1);
      if (!existing)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Recipe not found.' });
      await fastify.database.orm
        .update(recipes)
        .set({ ...input, updatedAt: new Date().toISOString() })
        .where(eq(recipes.id, id));
      const [updated] = await fastify.database.orm
        .select()
        .from(recipes)
        .where(eq(recipes.id, id))
        .limit(1);
      return toSummary(updated!, recipeTagsFor(fastify, id), config.basePath);
    },
  );

  fastify.post(
    '/api/recipe-imports/preview',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      if (config.demoMode) {
        return reply.code(403).send({
          error: 'DEMO_OFFLINE_PROVIDERS',
          message: 'Website recipe import is disabled in the sandbox demo.',
        });
      }
      const { url } = z.object({ url: z.string().url().max(2000) }).parse(request.body);
      const imported = await fetchRecipePage(url, config);
      const unmatchedIngredientLineIds = matchImportedIngredients(fastify, imported.draft);
      const duplicateCandidates = findDuplicateCandidates(fastify, imported.draft);
      return {
        draft: imported.draft,
        imageUrl: imported.imageUrl,
        unmatchedIngredientLineIds,
        duplicateCandidates,
        warnings: [
          'Imported fields were copied from Schema.org Recipe data. Review every section before saving.',
        ],
      };
    },
  );

  fastify.post(
    '/api/recipe-imports/image',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      if (config.demoMode) {
        return reply.code(403).send({
          error: 'DEMO_OFFLINE_PROVIDERS',
          message: 'Website recipe import is disabled in the sandbox demo.',
        });
      }
      const { url } = z.object({ url: z.string().url().max(2000) }).parse(request.body);
      const record = await copyImportedImage(url, mediaService, config);
      jobRunner.wake();
      return reply.code(202).send(record);
    },
  );
}

async function buildRecipeDetail(fastify: FastifyInstance, recipeId: string) {
  const [recipe] = await fastify.database.orm
    .select()
    .from(recipes)
    .where(eq(recipes.id, recipeId))
    .limit(1);
  if (!recipe?.currentRevisionId) return null;
  const current = loadRevision(fastify, recipe.currentRevisionId);
  if (!current) return null;
  const draftRow = fastify.database.sqlite
    .prepare(
      'SELECT draft_json AS draftJson, updated_at AS updatedAt FROM recipe_working_drafts WHERE recipe_id = ?',
    )
    .get(recipeId) as { draftJson: string; updatedAt: string } | undefined;
  const draft = draftRow
    ? recipeDraftSchema.parse(JSON.parse(draftRow.draftJson))
    : current.snapshot;
  const revisions = fastify.database.sqlite
    .prepare(
      'SELECT id, recipe_id AS recipeId, revision_number AS revisionNumber, created_at AS createdAt FROM recipe_revisions WHERE recipe_id = ? ORDER BY revision_number DESC',
    )
    .all(recipeId) as Array<{
    id: string;
    recipeId: string;
    revisionNumber: number;
    createdAt: string;
  }>;
  const componentOptions = listComponentOptions(fastify, recipeId);
  const currentByRecipe = new Map(componentOptions.map((option) => [option.recipeId, option]));
  const componentUpdates = draft.components.flatMap((component) => {
    const latest = currentByRecipe.get(component.componentRecipeId);
    return latest && latest.revisionId !== component.componentRevisionId
      ? [
          {
            componentId: component.id,
            recipeTitle: component.recipeTitle,
            pinnedRevisionNumber: component.revisionNumber,
            currentRevisionId: latest.revisionId,
            currentRevisionNumber: latest.revisionNumber,
          },
        ]
      : [];
  });
  return {
    recipe: toSummary(recipe, recipeTagsFor(fastify, recipeId), fastify.appConfig.basePath),
    draft,
    draftUpdatedAt: draftRow?.updatedAt ?? null,
    currentRevision: current,
    revisions,
    variants: await listVariants(fastify, recipeId),
    componentOptions,
    componentUpdates,
    validation: validateRecipeDraft(draft),
  };
}

async function saveRecipeRevision(
  fastify: FastifyInstance,
  recipeId: string,
  supplied: RecipeDraft,
) {
  assertComponentGraph(fastify, recipeId, supplied);
  const timing = calculateRecipeTiming(supplied.steps, randomUUID);
  const draft = recipeDraftSchema.parse({
    ...supplied,
    overlapComments: supplied.overlapComments.length ? supplied.overlapComments : timing.comments,
  });
  const issues = validateRecipeDraft(draft);
  const blocking = issues.filter((issue) => issue.severity === 'error');
  if (draft.ready && blocking.length)
    throw new RecipeValidationError(
      `Ready recipes need attention: ${blocking.map((issue) => issue.message).join(' ')}`,
    );
  const nutrition = calculateNutrition(fastify, draft);
  const currentNumber = fastify.database.sqlite
    .prepare(
      'SELECT COALESCE(MAX(revision_number), 0) AS value FROM recipe_revisions WHERE recipe_id = ?',
    )
    .get(recipeId) as { value: number };
  const revisionId = randomUUID();
  const revisionNumber = currentNumber.value + 1;
  const now = new Date().toISOString();
  fastify.database.sqlite.transaction(() => {
    fastify.database.sqlite
      .prepare(
        'INSERT INTO recipe_revisions (id, recipe_id, revision_number, snapshot_json, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(revisionId, recipeId, revisionNumber, JSON.stringify(draft), now);
    persistRevisionChildren(fastify, revisionId, draft);
    replaceRecipeTags(fastify, recipeId, draft.tags, now);
    replaceRecipePhotos(fastify, recipeId, draft);
    fastify.database.sqlite
      .prepare(
        `UPDATE recipes SET title = ?, description = ?, yield_label = ?, servings = ?, total_minutes = ?,
         calories_per_serving = ?, protein_per_serving = ?, carbohydrate_per_serving = ?, fat_per_serving = ?,
         ready = ?, cover_media_id = ?, source_name = ?, source_url = ?, current_revision_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        draft.title,
        draft.description,
        draft.yieldLabel,
        draft.servings,
        Math.ceil(timing.totalSeconds / 60),
        nutrition.perServing?.calories ?? null,
        nutrition.perServing?.proteinGrams ?? null,
        nutrition.perServing?.carbohydrateGrams ?? null,
        nutrition.perServing?.fatGrams ?? null,
        bool(draft.ready),
        draft.coverMediaId,
        draft.sourceName,
        draft.sourceUrl,
        revisionId,
        now,
        recipeId,
      );
    fastify.database.sqlite
      .prepare(
        `INSERT INTO recipe_working_drafts (recipe_id, draft_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(recipe_id) DO UPDATE SET draft_json = excluded.draft_json, updated_at = excluded.updated_at`,
      )
      .run(recipeId, JSON.stringify(draft), now);
    rebaseVariants(fastify, recipeId, revisionId, draft, now);
  })();
}

function persistRevisionChildren(fastify: FastifyInstance, revisionId: string, draft: RecipeDraft) {
  const sectionIds = new Map<string, string>();
  const lineIds = new Map<string, string>();
  const stepIds = new Map<string, string>();
  for (const [sectionIndex, section] of draft.sections.entries()) {
    const sectionId = randomUUID();
    sectionIds.set(section.id, sectionId);
    fastify.database.sqlite
      .prepare(
        'INSERT INTO ingredient_sections (id, revision_id, name, display_order) VALUES (?, ?, ?, ?)',
      )
      .run(sectionId, revisionId, section.name, sectionIndex);
    for (const line of section.ingredients) lineIds.set(line.id, randomUUID());
  }
  let ingredientOrder = 0;
  for (const section of draft.sections) {
    for (const line of section.ingredients) {
      fastify.database.sqlite
        .prepare(
          `INSERT INTO recipe_ingredients
           (id, revision_id, section_id, ingredient_id, raw_text, quantity, unit, preparation, is_optional, is_to_taste, default_product_id, display_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          lineIds.get(line.id),
          revisionId,
          sectionIds.get(section.id),
          line.ingredientId,
          line.rawText,
          line.quantity,
          line.unit,
          line.preparation,
          bool(line.optional),
          bool(line.toTaste),
          line.defaultProductId,
          ingredientOrder++,
        );
    }
  }
  for (const [index, item] of draft.equipment.entries())
    fastify.database.sqlite
      .prepare(
        'INSERT INTO equipment_entries (id, revision_id, name, size_or_capacity, alternatives, display_order) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(randomUUID(), revisionId, item.name, item.sizeOrCapacity, item.alternatives, index);
  for (const step of draft.steps) stepIds.set(step.id, randomUUID());
  for (const [index, step] of draft.steps.entries()) {
    const stepId = stepIds.get(step.id)!;
    fastify.database.sqlite
      .prepare(
        `INSERT INTO instruction_steps
         (id, revision_id, body, duration_seconds, activity_type, temperature_value, temperature_unit, display_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stepId,
        revisionId,
        step.body,
        step.durationSeconds,
        step.activityType,
        step.temperatureValue,
        step.temperatureUnit,
        index,
      );
    for (const dependency of step.dependsOnStepIds)
      fastify.database.sqlite
        .prepare('INSERT INTO step_dependencies (step_id, depends_on_step_id) VALUES (?, ?)')
        .run(stepId, stepIds.get(dependency));
    for (const allocation of step.ingredientAllocations)
      fastify.database.sqlite
        .prepare(
          'INSERT INTO step_ingredient_allocations (step_id, recipe_ingredient_id, quantity, unit) VALUES (?, ?, ?, ?)',
        )
        .run(
          stepId,
          lineIds.get(allocation.ingredientLineId),
          allocation.quantity,
          allocation.unit,
        );
  }
  for (const component of draft.components)
    fastify.database.sqlite
      .prepare(
        `INSERT INTO recipe_components
         (id, parent_revision_id, component_revision_id, required_yield, required_yield_unit)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        revisionId,
        component.componentRevisionId,
        component.requiredYield,
        component.requiredYieldUnit,
      );
  for (const [index, comment] of draft.overlapComments.entries())
    fastify.database.sqlite
      .prepare(
        'INSERT INTO overlap_comments (id, revision_id, after_step_id, comment, generated, display_order) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        randomUUID(),
        revisionId,
        comment.afterStepId ? stepIds.get(comment.afterStepId) : null,
        comment.comment,
        bool(comment.generated),
        index,
      );
}

function calculateNutrition(fastify: FastifyInstance, original: RecipeDraft) {
  const components = original.components.flatMap((reference) => {
    const revision = loadRevision(fastify, reference.componentRevisionId);
    return revision ? [{ reference, snapshot: revision.snapshot }] : [];
  });
  const combined = scaleAndCombineIngredients(original, components);
  const draft = { ...original, sections: combined.sections };
  const lookup: NutritionLookup = new Map();
  for (const section of draft.sections) {
    for (const line of section.ingredients) {
      if (!line.ingredientId) continue;
      const ingredient = fastify.database.sqlite
        .prepare(
          `SELECT calories_per_100g AS calories, protein_per_100g AS proteinGrams,
           carbohydrate_per_100g AS carbohydrateGrams, fat_per_100g AS fatGrams
           FROM ingredients WHERE id = ?`,
        )
        .get(line.ingredientId) as
        | {
            calories: number | null;
            proteinGrams: number | null;
            carbohydrateGrams: number | null;
            fatGrams: number | null;
          }
        | undefined;
      const product = selectedProduct(fastify, line);
      const targetUnit = product?.servingUnit ?? 'g';
      const conversion = line.unit
        ? (fastify.database.sqlite
            .prepare(
              'SELECT factor FROM ingredient_conversions WHERE ingredient_id = ? AND lower(from_unit) = lower(?) AND lower(to_unit) = lower(?)',
            )
            .get(line.ingredientId, line.unit, targetUnit) as { factor: number } | undefined)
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
      });
    }
  }
  return estimateDraftNutrition(draft, lookup);
}

function selectedProduct(fastify: FastifyInstance, line: RecipeIngredientDraft) {
  return fastify.database.sqlite
    .prepare(
      `SELECT p.serving_value AS servingValue, p.serving_unit AS servingUnit,
       p.calories_per_serving AS calories, p.protein_per_serving AS proteinGrams,
       p.carbohydrate_per_serving AS carbohydrateGrams, p.fat_per_serving AS fatGrams
       FROM products p
       LEFT JOIN ingredient_product_preferences ipp ON ipp.product_id = p.id
       WHERE p.ingredient_id = ? AND p.id = COALESCE(?, CASE WHEN ipp.is_default = 1 THEN p.id END)
       LIMIT 1`,
    )
    .get(line.ingredientId, line.defaultProductId) as
    | {
        servingValue: number;
        servingUnit: string;
        calories: number;
        proteinGrams: number;
        carbohydrateGrams: number;
        fatGrams: number;
      }
    | undefined;
}

function assertComponentGraph(
  fastify: FastifyInstance,
  parentRecipeId: string,
  draft: RecipeDraft,
) {
  for (const component of draft.components) {
    const row = fastify.database.sqlite
      .prepare('SELECT recipe_id AS recipeId FROM recipe_revisions WHERE id = ?')
      .get(component.componentRevisionId) as { recipeId: string } | undefined;
    if (!row)
      throw new RecipeValidationError(`${component.recipeTitle} revision no longer exists.`);
    if (row.recipeId === parentRecipeId)
      throw new RecipeValidationError('A recipe cannot include itself as a component.');
    const cycle = fastify.database.sqlite
      .prepare(
        `WITH RECURSIVE descendants(revision_id, recipe_id) AS (
           SELECT rr.id, rr.recipe_id FROM recipe_revisions rr WHERE rr.id = ?
           UNION
           SELECT rc.component_revision_id, rr.recipe_id
           FROM descendants d
           JOIN recipe_components rc ON rc.parent_revision_id = d.revision_id
           JOIN recipe_revisions rr ON rr.id = rc.component_revision_id
         )
         SELECT 1 FROM descendants WHERE recipe_id = ? LIMIT 1`,
      )
      .get(component.componentRevisionId, parentRecipeId);
    if (cycle) throw new RecipeValidationError('That component would create a recipe cycle.');
  }
}

function replaceRecipeTags(
  fastify: FastifyInstance,
  recipeId: string,
  names: string[],
  now: string,
) {
  fastify.database.sqlite.prepare('DELETE FROM recipe_tags WHERE recipe_id = ?').run(recipeId);
  for (const name of uniqueNames(names)) {
    const normalized = normalizeName(name);
    fastify.database.sqlite
      .prepare(
        'INSERT INTO tags (id, name, normalized_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(normalized_name) DO NOTHING',
      )
      .run(randomUUID(), name, normalized, now);
    const tag = fastify.database.sqlite
      .prepare('SELECT id FROM tags WHERE normalized_name = ?')
      .get(normalized) as { id: string };
    fastify.database.sqlite
      .prepare('INSERT INTO recipe_tags (recipe_id, tag_id) VALUES (?, ?)')
      .run(recipeId, tag.id);
  }
}

function replaceRecipePhotos(fastify: FastifyInstance, recipeId: string, draft: RecipeDraft) {
  fastify.database.sqlite.prepare('DELETE FROM recipe_photos WHERE recipe_id = ?').run(recipeId);
  for (const [index, mediaId] of [...new Set(draft.photoMediaIds)].entries())
    fastify.database.sqlite
      .prepare(
        'INSERT INTO recipe_photos (recipe_id, media_id, provenance, display_order) VALUES (?, ?, ?, ?)',
      )
      .run(recipeId, mediaId, draft.photoProvenance[mediaId] ?? 'authoring', index);
}

function replaceVariantOverrides(
  fastify: FastifyInstance,
  variantId: string,
  input: VariantInput,
  base: RecipeDraft,
) {
  fastify.database.sqlite
    .prepare('DELETE FROM variant_overrides WHERE variant_id = ?')
    .run(variantId);
  for (const override of input.overrides)
    fastify.database.sqlite
      .prepare(
        'INSERT INTO variant_overrides (id, variant_id, field_path, value_json, base_value_hash) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        randomUUID(),
        variantId,
        override.fieldPath,
        JSON.stringify(override.value),
        valueHash(readDraftPath(base, override.fieldPath)),
      );
}

function replaceVariantTags(
  fastify: FastifyInstance,
  variantId: string,
  names: string[],
  now: string,
) {
  fastify.database.sqlite.prepare('DELETE FROM variant_tags WHERE variant_id = ?').run(variantId);
  for (const name of uniqueNames(names)) {
    const normalized = normalizeName(name);
    fastify.database.sqlite
      .prepare(
        'INSERT INTO tags (id, name, normalized_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(normalized_name) DO NOTHING',
      )
      .run(randomUUID(), name, normalized, now);
    const tag = fastify.database.sqlite
      .prepare('SELECT id FROM tags WHERE normalized_name = ?')
      .get(normalized) as { id: string };
    fastify.database.sqlite
      .prepare('INSERT INTO variant_tags (variant_id, tag_id) VALUES (?, ?)')
      .run(variantId, tag.id);
  }
}

function rebaseVariants(
  fastify: FastifyInstance,
  recipeId: string,
  revisionId: string,
  draft: RecipeDraft,
  now: string,
) {
  const variants = fastify.database.sqlite
    .prepare('SELECT id FROM variants WHERE recipe_id = ?')
    .all(recipeId) as Array<{ id: string }>;
  for (const variant of variants) {
    const overrides = variantOverrideRows(fastify, variant.id);
    const hasConflicts = overrides.some(
      (override) => valueHash(readDraftPath(draft, override.fieldPath)) !== override.baseValueHash,
    );
    fastify.database.sqlite
      .prepare(
        'UPDATE variants SET base_revision_id = ?, has_conflicts = ?, updated_at = ? WHERE id = ?',
      )
      .run(revisionId, bool(hasConflicts), now, variant.id);
  }
}

async function listVariants(fastify: FastifyInstance, recipeId: string): Promise<VariantRecord[]> {
  const rows = fastify.database.sqlite
    .prepare(
      `SELECT v.id, v.recipe_id AS recipeId, v.name, v.base_revision_id AS baseRevisionId,
       rr.revision_number AS baseRevisionNumber, v.favorite, v.archived, v.is_default AS isDefault,
       v.cover_media_id AS coverMediaId, v.has_conflicts AS hasConflicts,
       v.created_at AS createdAt, v.updated_at AS updatedAt
       FROM variants v JOIN recipe_revisions rr ON rr.id = v.base_revision_id
       WHERE v.recipe_id = ? ORDER BY v.name COLLATE NOCASE`,
    )
    .all(recipeId) as Array<{
    id: string;
    recipeId: string;
    name: string;
    baseRevisionId: string;
    baseRevisionNumber: number;
    favorite: number;
    archived: number;
    isDefault: number;
    coverMediaId: string | null;
    hasConflicts: number;
    createdAt: string;
    updatedAt: string;
  }>;
  return rows.map((row) => {
    const base = loadRevision(fastify, row.baseRevisionId)!.snapshot;
    const overrides = variantOverrideRows(fastify, row.id);
    return {
      ...row,
      favorite: Boolean(row.favorite),
      archived: Boolean(row.archived),
      isDefault: Boolean(row.isDefault),
      hasConflicts: Boolean(row.hasConflicts),
      tags: variantTagsFor(fastify, row.id),
      overrides: overrides.map(({ fieldPath, value }) => ({
        fieldPath,
        value,
      })) as VariantRecord['overrides'],
      resolvedDraft: applyVariantOverrides(base, overrides),
    };
  });
}

function variantOverrideRows(fastify: FastifyInstance, variantId: string) {
  const rows = fastify.database.sqlite
    .prepare(
      'SELECT field_path AS fieldPath, value_json AS valueJson, base_value_hash AS baseValueHash FROM variant_overrides WHERE variant_id = ? ORDER BY field_path',
    )
    .all(variantId) as Array<{ fieldPath: string; valueJson: string; baseValueHash: string }>;
  return rows.map((row) => ({ ...row, value: JSON.parse(row.valueJson) as unknown }));
}

function loadRevision(fastify: FastifyInstance, revisionId: string): RecipeRevision | null {
  const row = fastify.database.sqlite
    .prepare(
      'SELECT id, recipe_id AS recipeId, revision_number AS revisionNumber, snapshot_json AS snapshotJson, created_at AS createdAt FROM recipe_revisions WHERE id = ?',
    )
    .get(revisionId) as
    | {
        id: string;
        recipeId: string;
        revisionNumber: number;
        snapshotJson: string;
        createdAt: string;
      }
    | undefined;
  return row
    ? recipeRevisionSchema.parse({ ...row, snapshot: JSON.parse(row.snapshotJson) })
    : null;
}

function currentRevision(fastify: FastifyInstance, recipeId: string) {
  const row = fastify.database.sqlite
    .prepare('SELECT current_revision_id AS currentRevisionId FROM recipes WHERE id = ?')
    .get(recipeId) as { currentRevisionId: string | null } | undefined;
  return row?.currentRevisionId ? loadRevision(fastify, row.currentRevisionId) : null;
}

function listComponentOptions(fastify: FastifyInstance, excludedRecipeId: string) {
  const rows = fastify.database.sqlite
    .prepare(
      `SELECT r.id AS recipeId, r.title AS recipeTitle, rr.id AS revisionId,
       rr.revision_number AS revisionNumber, rr.snapshot_json AS snapshotJson
       FROM recipes r JOIN recipe_revisions rr ON rr.id = r.current_revision_id
       WHERE r.id <> ? AND r.archived = 0 ORDER BY r.title COLLATE NOCASE`,
    )
    .all(excludedRecipeId) as Array<{
    recipeId: string;
    recipeTitle: string;
    revisionId: string;
    revisionNumber: number;
    snapshotJson: string;
  }>;
  return rows.map((row) => {
    const snapshot = recipeDraftSchema.parse(JSON.parse(row.snapshotJson));
    return {
      recipeId: row.recipeId,
      recipeTitle: row.recipeTitle,
      revisionId: row.revisionId,
      revisionNumber: row.revisionNumber,
      yieldAmount: snapshot.yieldAmount,
      yieldUnit: snapshot.yieldUnit,
    };
  });
}

function matchImportedIngredients(fastify: FastifyInstance, draft: RecipeDraft) {
  const matches = fastify.database.sqlite
    .prepare(
      `SELECT id, normalized_name AS normalized FROM ingredients
       UNION ALL SELECT ingredient_id AS id, normalized_alias AS normalized FROM ingredient_aliases`,
    )
    .all() as Array<{ id: string; normalized: string }>;
  const byName = new Map(matches.map((match) => [match.normalized, match.id]));
  const unmatched: string[] = [];
  for (const section of draft.sections) {
    for (const line of section.ingredients) {
      line.ingredientId = byName.get(normalizeName(line.name)) ?? null;
      if (!line.ingredientId) unmatched.push(line.id);
    }
  }
  return unmatched;
}

function findDuplicateCandidates(fastify: FastifyInstance, draft: RecipeDraft) {
  const rows = fastify.database.sqlite
    .prepare(
      `SELECT r.id AS recipeId, r.title, rr.snapshot_json AS snapshotJson
       FROM recipes r JOIN recipe_revisions rr ON rr.id = r.current_revision_id`,
    )
    .all() as Array<{ recipeId: string; title: string; snapshotJson: string }>;
  return rows
    .map((row) => ({
      recipeId: row.recipeId,
      title: row.title,
      confidence: recipeSimilarity(draft, recipeDraftSchema.parse(JSON.parse(row.snapshotJson))),
    }))
    .filter((candidate) => candidate.confidence >= 0.82)
    .sort((first, second) => second.confidence - first.confidence);
}

function recipeTagsFor(fastify: FastifyInstance, recipeId: string) {
  return fastify.database.sqlite
    .prepare(
      'SELECT t.name FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE rt.recipe_id = ? ORDER BY t.name COLLATE NOCASE',
    )
    .all(recipeId)
    .map((row) => (row as { name: string }).name);
}

function variantTagsFor(fastify: FastifyInstance, variantId: string) {
  return fastify.database.sqlite
    .prepare(
      'SELECT t.name FROM variant_tags vt JOIN tags t ON t.id = vt.tag_id WHERE vt.variant_id = ? ORDER BY t.name COLLATE NOCASE',
    )
    .all(variantId)
    .map((row) => (row as { name: string }).name);
}

function recipeExists(fastify: FastifyInstance, recipeId: string) {
  return Boolean(
    fastify.database.sqlite.prepare('SELECT 1 FROM recipes WHERE id = ?').get(recipeId),
  );
}

function uniqueNames(names: string[]) {
  return [...new Map(names.map((name) => [normalizeName(name), name.trim()])).values()];
}

function normalizeName(value: string) {
  return value
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function bool(value: boolean) {
  return value ? 1 : 0;
}

function toSummary(
  recipe: typeof recipes.$inferSelect,
  tags: string[],
  basePath = '',
) {
  return {
    id: recipe.id,
    title: recipe.title,
    description: recipe.description,
    yieldLabel: recipe.yieldLabel,
    servings: recipe.servings,
    totalMinutes: recipe.totalMinutes,
    favorite: recipe.favorite,
    makeAgain: recipe.makeAgain,
    rating: recipe.rating,
    ready: recipe.ready,
    archived: recipe.archived,
    coverThumbnailUrl: recipe.coverMediaId
      ? withBasePath(basePath, `/api/media/${recipe.coverMediaId}/thumbnail`)
      : null,
    tags,
    nutritionPerServing: {
      calories: recipe.caloriesPerServing,
      proteinGrams: recipe.proteinPerServing,
      carbohydrateGrams: recipe.carbohydratePerServing,
      fatGrams: recipe.fatPerServing,
    },
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
  };
}

class RecipeValidationError extends Error {
  readonly statusCode = 422;
}
