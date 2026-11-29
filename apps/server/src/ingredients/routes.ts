import { randomUUID } from 'node:crypto';
import { and, asc, eq, like, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ingredientInputSchema, productInputSchema, providerFoodSchema } from '@recipe-lab/shared';
import type { AppConfig } from '../config.js';
import {
  ingredientAliases,
  ingredientConversions,
  ingredientProductPreferences,
  ingredients,
  products,
} from '../db/schema.js';
import { createFoodProviders } from '../providers/food-providers.js';

const idParamsSchema = z.object({ id: z.string().uuid() });
const aliasInputSchema = z.object({ alias: z.string().trim().min(1).max(160) });
const conversionInputSchema = z.object({
  fromUnit: z.string().trim().min(1).max(40),
  toUnit: z.string().trim().min(1).max(40),
  factor: z.number().positive(),
  provenance: z.string().trim().min(1).max(240),
  manualOverride: z.boolean().default(true),
});

export function registerIngredientRoutes(fastify: FastifyInstance, config: AppConfig) {
  const providers = createFoodProviders(config);

  fastify.get('/api/ingredients', { preHandler: fastify.requireOwner }, async (request) => {
    const query = z.object({ q: z.string().max(160).optional() }).parse(request.query);
    const search = query.q?.trim();
    const rows = await fastify.database.orm
      .selectDistinct({ ingredient: ingredients })
      .from(ingredients)
      .leftJoin(ingredientAliases, eq(ingredientAliases.ingredientId, ingredients.id))
      .where(
        search
          ? or(
              like(ingredients.normalizedName, `%${normalizeName(search)}%`),
              like(ingredientAliases.normalizedAlias, `%${normalizeName(search)}%`),
            )
          : undefined,
      )
      .orderBy(asc(ingredients.name));
    return {
      ingredients: rows.map(({ ingredient }) => ingredientSummary(fastify, ingredient)),
    };
  });

  fastify.post('/api/ingredients', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const input = ingredientInputSchema.parse(request.body);
    const normalizedName = normalizeName(input.name);
    if (await normalizedIdentityExists(fastify, normalizedName)) {
      return reply.code(409).send({
        error: 'INGREDIENT_EXISTS',
        message: 'An ingredient or alias with that name already exists.',
      });
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    await fastify.database.orm.insert(ingredients).values({
      id,
      name: input.name,
      normalizedName,
      caloriesPer100g: input.nutritionPer100g.calories,
      proteinPer100g: input.nutritionPer100g.proteinGrams,
      carbohydratePer100g: input.nutritionPer100g.carbohydrateGrams,
      fatPer100g: input.nutritionPer100g.fatGrams,
      dataSource: input.dataSource,
      sourceId: input.sourceId,
      createdAt: now,
      updatedAt: now,
    });
    return reply.code(201).send(await ingredientDetail(fastify, id));
  });

  fastify.get(
    '/api/ingredients/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const detail = await ingredientDetail(fastify, id);
      return (
        detail ?? reply.code(404).send({ error: 'NOT_FOUND', message: 'Ingredient not found.' })
      );
    },
  );

  fastify.put(
    '/api/ingredients/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const input = ingredientInputSchema.parse(request.body);
      const [existing] = await fastify.database.orm
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, id))
        .limit(1);
      if (!existing)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ingredient not found.' });
      const normalizedName = normalizeName(input.name);
      if (
        normalizedName !== existing.normalizedName &&
        (await normalizedIdentityExists(fastify, normalizedName))
      ) {
        return reply
          .code(409)
          .send({ error: 'INGREDIENT_EXISTS', message: 'That name is already in use.' });
      }
      await fastify.database.orm
        .update(ingredients)
        .set({
          name: input.name,
          normalizedName,
          caloriesPer100g: input.nutritionPer100g.calories,
          proteinPer100g: input.nutritionPer100g.proteinGrams,
          carbohydratePer100g: input.nutritionPer100g.carbohydrateGrams,
          fatPer100g: input.nutritionPer100g.fatGrams,
          dataSource: input.dataSource,
          sourceId: input.sourceId,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(ingredients.id, id));
      return ingredientDetail(fastify, id);
    },
  );

  fastify.delete(
    '/api/ingredients/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const references = fastify.database.sqlite
        .prepare(
          `
      SELECT
        (SELECT COUNT(*) FROM products WHERE ingredient_id = ?) +
        (SELECT COUNT(*) FROM recipe_ingredients WHERE ingredient_id = ?) AS count
    `,
        )
        .get(id, id) as { count: number } | undefined;
      if (references?.count) {
        return reply.code(409).send({
          error: 'INGREDIENT_IN_USE',
          message: 'Remove current product and recipe references before deleting this ingredient.',
        });
      }
      const result = await fastify.database.orm.delete(ingredients).where(eq(ingredients.id, id));
      return result.changes
        ? reply.code(204).send()
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Ingredient not found.' });
    },
  );

  fastify.post(
    '/api/ingredients/:id/aliases',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const { alias } = aliasInputSchema.parse(request.body);
      const normalizedAlias = normalizeName(alias);
      if (await normalizedIdentityExists(fastify, normalizedAlias)) {
        return reply
          .code(409)
          .send({ error: 'ALIAS_EXISTS', message: 'That name or alias is already in use.' });
      }
      try {
        await fastify.database.orm.insert(ingredientAliases).values({
          id: randomUUID(),
          ingredientId: id,
          alias,
          normalizedAlias,
          createdAt: new Date().toISOString(),
        });
      } catch {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ingredient not found.' });
      }
      return reply.code(201).send(await ingredientDetail(fastify, id));
    },
  );

  fastify.delete(
    '/api/ingredients/:id/aliases/:aliasId',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const params = z
        .object({ id: z.string().uuid(), aliasId: z.string().uuid() })
        .parse(request.params);
      const result = await fastify.database.orm
        .delete(ingredientAliases)
        .where(
          and(
            eq(ingredientAliases.id, params.aliasId),
            eq(ingredientAliases.ingredientId, params.id),
          ),
        );
      return result.changes
        ? reply.code(204).send()
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Alias not found.' });
    },
  );

  fastify.post(
    '/api/ingredients/:id/conversions',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const input = conversionInputSchema.parse(request.body);
      try {
        await fastify.database.orm.insert(ingredientConversions).values({
          id: randomUUID(),
          ingredientId: id,
          fromUnit: input.fromUnit,
          toUnit: input.toUnit,
          factor: input.factor,
          provenance: input.provenance,
          isManualOverride: input.manualOverride,
        });
      } catch (error) {
        if (String(error).includes('UNIQUE')) {
          return reply
            .code(409)
            .send({ error: 'CONVERSION_EXISTS', message: 'That conversion already exists.' });
        }
        throw error;
      }
      return reply.code(201).send(await ingredientDetail(fastify, id));
    },
  );

  fastify.delete(
    '/api/ingredients/:id/conversions/:conversionId',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const params = z
        .object({ id: z.string().uuid(), conversionId: z.string().uuid() })
        .parse(request.params);
      const result = await fastify.database.orm
        .delete(ingredientConversions)
        .where(
          and(
            eq(ingredientConversions.id, params.conversionId),
            eq(ingredientConversions.ingredientId, params.id),
          ),
        );
      return result.changes
        ? reply.code(204).send()
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Conversion not found.' });
    },
  );

  fastify.get(
    '/api/ingredients/:id/products',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const [ingredient] = await fastify.database.orm
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, id))
        .limit(1);
      if (!ingredient)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ingredient not found.' });
      return { products: await productsForIngredient(fastify, id) };
    },
  );

  fastify.post(
    '/api/ingredients/:id/products',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id: ingredientId } = idParamsSchema.parse(request.params);
      const input = productInputSchema.parse(request.body);
      const [ingredient] = await fastify.database.orm
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, ingredientId))
        .limit(1);
      if (!ingredient)
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Ingredient not found.' });
      const id = randomUUID();
      const now = new Date().toISOString();
      const existingPreference = fastify.database.sqlite
        .prepare('SELECT 1 FROM ingredient_product_preferences WHERE ingredient_id = ? LIMIT 1')
        .get(ingredientId);
      const shouldBeDefault = input.makeDefault || !existingPreference;
      try {
        fastify.database.orm.transaction((transaction) => {
          if (shouldBeDefault) {
            transaction
              .update(ingredientProductPreferences)
              .set({ isDefault: false })
              .where(eq(ingredientProductPreferences.ingredientId, ingredientId))
              .run();
          }
          transaction
            .insert(products)
            .values({
              id,
              ingredientId,
              brand: input.brand,
              name: input.name,
              barcode: input.barcode,
              packageSizeValue: input.packageSizeValue,
              packageSizeUnit: input.packageSizeUnit,
              servingValue: input.servingValue,
              servingUnit: input.servingUnit,
              caloriesPerServing: input.nutritionPerServing.calories,
              proteinPerServing: input.nutritionPerServing.proteinGrams,
              carbohydratePerServing: input.nutritionPerServing.carbohydrateGrams,
              fatPerServing: input.nutritionPerServing.fatGrams,
              dataSource: input.dataSource,
              sourceId: input.sourceId,
              isManualOverride: input.manualOverride,
              aisle: input.aisle,
              createdAt: now,
              updatedAt: now,
            })
            .run();
          transaction
            .insert(ingredientProductPreferences)
            .values({
              ingredientId,
              productId: id,
              isDefault: shouldBeDefault,
            })
            .run();
        });
      } catch (error) {
        if (String(error).includes('UNIQUE')) {
          return reply
            .code(409)
            .send({ error: 'BARCODE_EXISTS', message: 'That barcode is already saved.' });
        }
        throw error;
      }
      const saved = (await productsForIngredient(fastify, ingredientId)).find(
        (product) => product.id === id,
      );
      return reply.code(201).send(saved);
    },
  );

  fastify.post(
    '/api/ingredients/:id/products/:productId/default',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const params = z
        .object({ id: z.string().uuid(), productId: z.string().uuid() })
        .parse(request.params);
      const result = fastify.database.sqlite.transaction(() => {
        const preference = fastify.database.sqlite
          .prepare(
            `
        SELECT 1 FROM ingredient_product_preferences WHERE ingredient_id = ? AND product_id = ?
      `,
          )
          .get(params.id, params.productId);
        if (!preference) return false;
        fastify.database.sqlite
          .prepare(
            'UPDATE ingredient_product_preferences SET is_default = 0 WHERE ingredient_id = ?',
          )
          .run(params.id);
        fastify.database.sqlite
          .prepare(
            'UPDATE ingredient_product_preferences SET is_default = 1 WHERE ingredient_id = ? AND product_id = ?',
          )
          .run(params.id, params.productId);
        return true;
      })();
      return result
        ? { products: await productsForIngredient(fastify, params.id) }
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
    },
  );

  fastify.put('/api/products/:id', { preHandler: fastify.requireOwner }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = productInputSchema.parse(request.body);
    const [existing] = await fastify.database.orm
      .select()
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    if (!existing?.ingredientId) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
    }
    try {
      fastify.database.orm.transaction((transaction) => {
        transaction
          .update(products)
          .set({
            brand: input.brand,
            name: input.name,
            barcode: input.barcode,
            packageSizeValue: input.packageSizeValue,
            packageSizeUnit: input.packageSizeUnit,
            servingValue: input.servingValue,
            servingUnit: input.servingUnit,
            caloriesPerServing: input.nutritionPerServing.calories,
            proteinPerServing: input.nutritionPerServing.proteinGrams,
            carbohydratePerServing: input.nutritionPerServing.carbohydrateGrams,
            fatPerServing: input.nutritionPerServing.fatGrams,
            dataSource: input.dataSource,
            sourceId: input.sourceId,
            isManualOverride: input.manualOverride,
            aisle: input.aisle,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(products.id, id))
          .run();
        if (input.makeDefault) {
          transaction
            .update(ingredientProductPreferences)
            .set({ isDefault: false })
            .where(eq(ingredientProductPreferences.ingredientId, existing.ingredientId!))
            .run();
          transaction
            .update(ingredientProductPreferences)
            .set({ isDefault: true })
            .where(eq(ingredientProductPreferences.productId, id))
            .run();
        }
      });
    } catch (error) {
      if (String(error).includes('UNIQUE')) {
        return reply
          .code(409)
          .send({ error: 'BARCODE_EXISTS', message: 'That barcode is already saved.' });
      }
      throw error;
    }
    return (await productsForIngredient(fastify, existing.ingredientId)).find(
      (product) => product.id === id,
    );
  });

  fastify.delete(
    '/api/products/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const reference = fastify.database.sqlite
        .prepare('SELECT 1 FROM recipe_ingredients WHERE default_product_id = ? LIMIT 1')
        .get(id);
      if (reference) {
        return reply.code(409).send({
          error: 'PRODUCT_IN_USE',
          message: 'Remove current recipe references before deleting this product.',
        });
      }
      const result = await fastify.database.orm.delete(products).where(eq(products.id, id));
      return result.changes
        ? reply.code(204).send()
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Product not found.' });
    },
  );

  fastify.post(
    '/api/lookups/barcode',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { barcode } = z.object({ barcode: z.string().regex(/^\d{8,14}$/) }).parse(request.body);
      const [local] = await fastify.database.orm
        .select()
        .from(products)
        .where(eq(products.barcode, barcode))
        .limit(1);
      if (local) {
        const preference = fastify.database.sqlite
          .prepare(
            'SELECT is_default AS isDefault FROM ingredient_product_preferences WHERE product_id = ?',
          )
          .get(local.id) as { isDefault: number } | undefined;
        return {
          kind: 'local',
          product: productRecord(fastify, local, Boolean(preference?.isDefault)),
        };
      }
      const external = await providers.openFoodFacts.lookupBarcode(barcode);
      return external
        ? { kind: 'external', product: providerFoodSchema.parse(external) }
        : reply.code(404).send({
            error: 'BARCODE_NOT_FOUND',
            message: 'No product was found for that barcode.',
          });
    },
  );

  fastify.get(
    '/api/lookups/generic',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { q } = z.object({ q: z.string().trim().min(2).max(120) }).parse(request.query);
      if (!providers.usda) {
        return reply.code(503).send({
          error: 'PROVIDER_NOT_CONFIGURED',
          message: config.demoMode
            ? 'Demo offline providers: create the generic ingredient manually.'
            : 'Add a USDA FoodData Central API key or create the generic ingredient manually.',
        });
      }
      return { foods: z.array(providerFoodSchema).parse(await providers.usda.search(q)) };
    },
  );
}

export function normalizeName(value: string) {
  return value
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replaceAll('.', '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

async function normalizedIdentityExists(fastify: FastifyInstance, normalized: string) {
  const [match] = await fastify.database.orm
    .select({ id: ingredients.id })
    .from(ingredients)
    .leftJoin(ingredientAliases, eq(ingredientAliases.ingredientId, ingredients.id))
    .where(
      or(
        eq(ingredients.normalizedName, normalized),
        eq(ingredientAliases.normalizedAlias, normalized),
      ),
    )
    .limit(1);
  return Boolean(match);
}

async function ingredientDetail(fastify: FastifyInstance, id: string) {
  const [ingredient] = await fastify.database.orm
    .select()
    .from(ingredients)
    .where(eq(ingredients.id, id))
    .limit(1);
  return ingredient ? ingredientSummary(fastify, ingredient) : null;
}

function ingredientSummary(fastify: FastifyInstance, ingredient: typeof ingredients.$inferSelect) {
  const aliases = fastify.database.sqlite
    .prepare(
      `
    SELECT id, alias FROM ingredient_aliases WHERE ingredient_id = ? ORDER BY alias COLLATE NOCASE
  `,
    )
    .all(ingredient.id) as Array<{ id: string; alias: string }>;
  const conversions = fastify.database.sqlite
    .prepare(
      `
    SELECT id, from_unit AS fromUnit, to_unit AS toUnit, factor, provenance,
      is_manual_override AS manualOverride
    FROM ingredient_conversions WHERE ingredient_id = ? ORDER BY from_unit, to_unit
  `,
    )
    .all(ingredient.id) as Array<{
    id: string;
    fromUnit: string;
    toUnit: string;
    factor: number;
    provenance: string;
    manualOverride: number;
  }>;
  const productCount = fastify.database.sqlite
    .prepare('SELECT COUNT(*) AS count FROM products WHERE ingredient_id = ?')
    .get(ingredient.id) as { count: number };
  return {
    id: ingredient.id,
    name: ingredient.name,
    normalizedName: ingredient.normalizedName,
    nutritionPer100g: {
      calories: ingredient.caloriesPer100g,
      proteinGrams: ingredient.proteinPer100g,
      carbohydrateGrams: ingredient.carbohydratePer100g,
      fatGrams: ingredient.fatPer100g,
    },
    dataSource: ingredient.dataSource === 'usda' ? 'usda' : 'manual',
    sourceId: ingredient.sourceId,
    aliases,
    conversions: conversions.map((conversion) => ({
      ...conversion,
      manualOverride: Boolean(conversion.manualOverride),
    })),
    productCount: productCount.count,
    createdAt: ingredient.createdAt,
    updatedAt: ingredient.updatedAt,
  };
}

async function productsForIngredient(fastify: FastifyInstance, ingredientId: string) {
  const rows = await fastify.database.orm
    .select({
      product: products,
      isDefault: ingredientProductPreferences.isDefault,
    })
    .from(products)
    .leftJoin(
      ingredientProductPreferences,
      and(
        eq(ingredientProductPreferences.productId, products.id),
        eq(ingredientProductPreferences.ingredientId, ingredientId),
      ),
    )
    .where(eq(products.ingredientId, ingredientId))
    .orderBy(asc(products.name));
  return rows.map(({ product, isDefault }) => productRecord(fastify, product, Boolean(isDefault)));
}

function productRecord(
  _fastify: FastifyInstance,
  product: typeof products.$inferSelect,
  isDefault = false,
) {
  return {
    id: product.id,
    ingredientId: product.ingredientId!,
    brand: product.brand,
    name: product.name,
    barcode: product.barcode,
    packageSizeValue: product.packageSizeValue,
    packageSizeUnit: product.packageSizeUnit,
    servingValue: product.servingValue!,
    servingUnit: product.servingUnit!,
    nutritionPerServing: {
      calories: product.caloriesPerServing ?? 0,
      proteinGrams: product.proteinPerServing ?? 0,
      carbohydrateGrams: product.carbohydratePerServing ?? 0,
      fatGrams: product.fatPerServing ?? 0,
    },
    dataSource: product.dataSource === 'open_food_facts' ? 'open_food_facts' : 'manual',
    sourceId: product.sourceId,
    manualOverride: product.isManualOverride,
    aisle: product.aisle,
    isDefault,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}
