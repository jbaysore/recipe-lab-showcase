import {
  authStatusSchema,
  completionRecordSchema,
  cookingSessionEnvelopeSchema,
  cookingSessionSchema,
  filterPresetSchema,
  historyListSchema,
  importPreviewSchema,
  mediaRecordSchema,
  recipeDetailSchema,
  recipeListSchema,
  recipeRevisionSchema,
  recipeSummarySchema,
  ingredientRecordSchema,
  productRecordSchema,
  providerFoodSchema,
  variantRecordSchema,
  type AuthStatus,
  type CatalogQuery,
  type CompletionRecord,
  type CookingSession,
  type FilterPreset,
  type FilterPresetInput,
  type HistoryList,
  type ImportPreview,
  type MediaRecord,
  type QuickComplete,
  type RecipeCreate,
  type RecipeDetail,
  type RecipeDraft,
  type RecipeList,
  type RecipePatch,
  type RecipeRevision,
  type RecipeSummary,
  type IngredientInput,
  type IngredientRecord,
  type ProductInput,
  type ProductRecord,
  type ProviderFood,
  type PushSubscriptionInput,
  type SessionCheckoffInput,
  type SessionComplete,
  type SessionCreate,
  type SessionNoteInput,
  type SessionPatch,
  type SessionTimerCreate,
  type SessionTimerPatch,
  type ShareCreate,
  type ShareRecord,
  type PublicShareResponse,
  type ShoppingItem,
  type ShoppingItemInput,
  type ShoppingList,
  type PublicShoppingResponse,
  type AisleInput,
  type AisleRecord,
  type VariantInput,
  type VariantRecord,
  publicShareResponseSchema,
  publicShoppingResponseSchema,
  shareListSchema,
  shareRecordSchema,
  shoppingListSchema,
  aisleRecordSchema,
  shoppingItemSchema,
} from '@recipe-lab/shared';
import { z } from 'zod';
import { getCatalogSnapshot, setCatalogSnapshot } from './catalog-cache';
import { apiUrl } from './base-path';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

async function request(path: string, init?: RequestInit) {
  const isForm = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const headers: HeadersInit = { ...init?.headers };
  if (!isForm && init?.body != null) {
    (headers as Record<string, string>)['content-type'] = 'application/json';
  }
  const response = await fetch(apiUrl(path), {
    ...init,
    headers,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiRequestError(body?.message ?? 'Request failed.', response.status);
  }
  if (response.status === 204) return null;
  return response.json() as Promise<unknown>;
}

export const api = {
  async authStatus(): Promise<AuthStatus> {
    return authStatusSchema.parse(await request('/api/auth/status'));
  },
  async authenticate(mode: 'setup' | 'login', password: string): Promise<AuthStatus> {
    return authStatusSchema.parse(
      await request(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify({ password }) }),
    );
  },
  async logout() {
    await request('/api/auth/logout', { method: 'POST' });
  },
  async recipes(query: CatalogQuery): Promise<RecipeList> {
    const params = new URLSearchParams({ query: JSON.stringify(query) });
    const cacheable = !query.search;
    try {
      const catalog = recipeListSchema.parse(await request(`/api/recipes?${params}`));
      if (cacheable) await setCatalogSnapshot(query.view, catalog);
      return catalog;
    } catch (error) {
      if (cacheable && error instanceof TypeError) {
        const cached = await getCatalogSnapshot(query.view);
        if (cached) return cached;
      }
      throw error;
    }
  },
  async createRecipe(input: RecipeCreate): Promise<RecipeSummary> {
    return recipeSummarySchema.parse(
      await request('/api/recipes', { method: 'POST', body: JSON.stringify(input) }),
    );
  },
  async patchRecipe(id: string, input: RecipePatch): Promise<RecipeSummary> {
    return recipeSummarySchema.parse(
      await request(`/api/recipes/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
    );
  },
  async patchVariantState(id: string, input: RecipePatch) {
    return z
      .object({
        id: z.string().uuid(),
        favorite: z.boolean().optional(),
        archived: z.boolean().optional(),
      })
      .parse(
        await request(`/api/variants/${id}/state`, {
          method: 'PATCH',
          body: JSON.stringify(input),
        }),
      );
  },
  async filterPresets(): Promise<FilterPreset[]> {
    return z
      .object({ presets: z.array(filterPresetSchema) })
      .parse(await request('/api/filter-presets')).presets;
  },
  async createFilterPreset(input: FilterPresetInput): Promise<FilterPreset> {
    return filterPresetSchema.parse(
      await request('/api/filter-presets', { method: 'POST', body: JSON.stringify(input) }),
    );
  },
  async deleteFilterPreset(id: string) {
    await request(`/api/filter-presets/${id}`, { method: 'DELETE' });
  },
  async history(recipeId?: string): Promise<HistoryList> {
    const params = new URLSearchParams();
    if (recipeId) params.set('recipeId', recipeId);
    return historyListSchema.parse(await request(`/api/history?${params}`));
  },
  async recipe(id: string): Promise<RecipeDetail> {
    return recipeDetailSchema.parse(await request(`/api/recipes/${id}`));
  },
  async saveRecipeDraft(id: string, draft: RecipeDraft) {
    return z.object({ updatedAt: z.string().datetime(), validation: z.array(z.unknown()) }).parse(
      await request(`/api/recipes/${id}/draft`, {
        method: 'PUT',
        body: JSON.stringify(draft),
      }),
    );
  },
  async saveRecipeRevision(id: string, draft: RecipeDraft): Promise<RecipeDetail> {
    return recipeDetailSchema.parse(
      await request(`/api/recipes/${id}/revisions`, {
        method: 'POST',
        body: JSON.stringify(draft),
      }),
    );
  },
  async recipeRevision(recipeId: string, revisionId: string): Promise<RecipeRevision> {
    return recipeRevisionSchema.parse(
      await request(`/api/recipes/${recipeId}/revisions/${revisionId}`),
    );
  },
  async restoreRecipeRevision(recipeId: string, revisionId: string): Promise<RecipeDetail> {
    return recipeDetailSchema.parse(
      await request(`/api/recipes/${recipeId}/revisions/${revisionId}/restore`, {
        method: 'POST',
      }),
    );
  },
  async createVariant(recipeId: string, input: VariantInput): Promise<VariantRecord> {
    return variantRecordSchema.parse(
      await request(`/api/recipes/${recipeId}/variants`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
  async updateVariant(id: string, input: VariantInput): Promise<VariantRecord> {
    return variantRecordSchema.parse(
      await request(`/api/variants/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
    );
  },
  async previewRecipeImport(url: string): Promise<ImportPreview> {
    return importPreviewSchema.parse(
      await request('/api/recipe-imports/preview', {
        method: 'POST',
        body: JSON.stringify({ url }),
      }),
    );
  },
  async copyImportImage(url: string): Promise<MediaRecord> {
    return mediaRecordSchema.parse(
      await request('/api/recipe-imports/image', {
        method: 'POST',
        body: JSON.stringify({ url }),
      }),
    );
  },
  async uploadMedia(file: File): Promise<MediaRecord> {
    const form = new FormData();
    form.append('file', file);
    return mediaRecordSchema.parse(await request('/api/media', { method: 'POST', body: form }));
  },
  async ingredients(search = ''): Promise<IngredientRecord[]> {
    const result = z
      .object({ ingredients: z.array(ingredientRecordSchema) })
      .parse(await request(`/api/ingredients?q=${encodeURIComponent(search)}`));
    return result.ingredients;
  },
  async ingredient(id: string): Promise<IngredientRecord> {
    return ingredientRecordSchema.parse(await request(`/api/ingredients/${id}`));
  },
  async createIngredient(input: IngredientInput): Promise<IngredientRecord> {
    return ingredientRecordSchema.parse(
      await request('/api/ingredients', { method: 'POST', body: JSON.stringify(input) }),
    );
  },
  async addIngredientAlias(id: string, alias: string): Promise<IngredientRecord> {
    return ingredientRecordSchema.parse(
      await request(`/api/ingredients/${id}/aliases`, {
        method: 'POST',
        body: JSON.stringify({ alias }),
      }),
    );
  },
  async addIngredientConversion(
    id: string,
    input: { fromUnit: string; toUnit: string; factor: number; provenance: string },
  ): Promise<IngredientRecord> {
    return ingredientRecordSchema.parse(
      await request(`/api/ingredients/${id}/conversions`, {
        method: 'POST',
        body: JSON.stringify({ ...input, manualOverride: true }),
      }),
    );
  },
  async products(ingredientId: string): Promise<ProductRecord[]> {
    const result = z
      .object({ products: z.array(productRecordSchema) })
      .parse(await request(`/api/ingredients/${ingredientId}/products`));
    return result.products;
  },
  async createProduct(ingredientId: string, input: ProductInput): Promise<ProductRecord> {
    return productRecordSchema.parse(
      await request(`/api/ingredients/${ingredientId}/products`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
  async updateProduct(productId: string, input: ProductInput): Promise<ProductRecord> {
    return productRecordSchema.parse(
      await request(`/api/products/${productId}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    );
  },
  async setDefaultProduct(ingredientId: string, productId: string): Promise<ProductRecord[]> {
    const result = z.object({ products: z.array(productRecordSchema) }).parse(
      await request(`/api/ingredients/${ingredientId}/products/${productId}/default`, {
        method: 'POST',
      }),
    );
    return result.products;
  },
  async lookupBarcode(
    barcode: string,
  ): Promise<
    { kind: 'local'; product: ProductRecord } | { kind: 'external'; product: ProviderFood }
  > {
    return z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('local'), product: productRecordSchema }),
        z.object({ kind: z.literal('external'), product: providerFoodSchema }),
      ])
      .parse(
        await request('/api/lookups/barcode', {
          method: 'POST',
          body: JSON.stringify({ barcode }),
        }),
      );
  },
  async lookupGeneric(query: string): Promise<ProviderFood[]> {
    const result = z
      .object({ foods: z.array(providerFoodSchema) })
      .parse(await request(`/api/lookups/generic?q=${encodeURIComponent(query)}`));
    return result.foods;
  },
  async activeSession(): Promise<CookingSession | null> {
    return cookingSessionEnvelopeSchema.parse(await request('/api/sessions/active')).session;
  },
  async createSession(input: SessionCreate): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request('/api/sessions', { method: 'POST', body: JSON.stringify(input) }),
    );
  },
  async session(id: string): Promise<CookingSession> {
    return cookingSessionSchema.parse(await request(`/api/sessions/${id}`));
  },
  async patchSession(id: string, input: SessionPatch): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/sessions/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
    );
  },
  async startSession(id: string): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/sessions/${id}/start`, { method: 'POST' }),
    );
  },
  async discardSession(id: string) {
    await request(`/api/sessions/${id}/discard`, { method: 'POST' });
  },
  async completeSession(id: string, input: SessionComplete): Promise<CompletionRecord> {
    return completionRecordSchema.parse(
      await request(`/api/sessions/${id}/complete`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
  async quickComplete(input: QuickComplete): Promise<CompletionRecord> {
    return completionRecordSchema.parse(
      await request('/api/sessions/quick-complete', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
  async setCheckoff(id: string, input: SessionCheckoffInput): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/sessions/${id}/checkoffs`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    );
  },
  async addSessionNote(id: string, input: SessionNoteInput): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/sessions/${id}/notes`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
  async createTimer(id: string, input: SessionTimerCreate): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/sessions/${id}/timers`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
  async patchTimer(id: string, timerId: string, input: SessionTimerPatch): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/sessions/${id}/timers/${timerId}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    );
  },
  async vapidPublicKey(): Promise<string | null> {
    return z
      .object({ publicKey: z.string().nullable() })
      .parse(await request('/api/push/vapid-public-key')).publicKey;
  },
  async savePushSubscription(input: PushSubscriptionInput) {
    await request('/api/push/subscriptions', { method: 'POST', body: JSON.stringify(input) });
  },
  async downloadBackup(): Promise<Blob> {
    const response = await fetch(apiUrl('/api/backup'));
    if (!response.ok) throw new ApiRequestError('Backup download failed.', response.status);
    return response.blob();
  },
  async restoreBackup(file: File) {
    const form = new FormData();
    form.append('file', file);
    return z
      .object({
        recipes: z.number(),
        ingredients: z.number(),
        mediaFiles: z.number(),
        restoredAt: z.string(),
        mode: z.string().optional(),
      })
      .parse(await request('/api/backup/restore', { method: 'POST', body: form }));
  },
  async createShare(input: ShareCreate): Promise<ShareRecord> {
    return shareRecordSchema.parse(
      await request('/api/shares', { method: 'POST', body: JSON.stringify(input) }),
    );
  },
  async listShares(kind?: ShareCreate['kind']): Promise<ShareRecord[]> {
    const params = kind ? `?kind=${kind}` : '';
    return shareListSchema.parse(await request(`/api/shares${params}`)).shares;
  },
  async revokeShare(id: string) {
    await request(`/api/shares/${id}`, { method: 'DELETE' });
  },
  async publicShare(token: string): Promise<PublicShareResponse> {
    return publicShareResponseSchema.parse(await request(`/api/public/shares/${token}`));
  },
  async guestSetCheckoff(
    token: string,
    sessionId: string,
    input: SessionCheckoffInput,
  ): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/public/cooking/${token}/sessions/${sessionId}/checkoffs`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    );
  },
  async guestAddNote(token: string, sessionId: string, body: string): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/public/cooking/${token}/sessions/${sessionId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      }),
    );
  },
  async guestCreateTimer(
    token: string,
    sessionId: string,
    input: SessionTimerCreate,
  ): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/public/cooking/${token}/sessions/${sessionId}/timers`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
  async guestPatchTimer(
    token: string,
    sessionId: string,
    timerId: string,
    input: SessionTimerPatch,
  ): Promise<CookingSession> {
    return cookingSessionSchema.parse(
      await request(`/api/public/cooking/${token}/sessions/${sessionId}/timers/${timerId}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    );
  },
  async shoppingList(): Promise<ShoppingList> {
    return shoppingListSchema.parse(await request('/api/shopping'));
  },
  async createAisle(input: AisleInput): Promise<AisleRecord> {
    return aisleRecordSchema.parse(
      await request('/api/shopping/aisles', { method: 'POST', body: JSON.stringify(input) }),
    );
  },
  async createShoppingItem(input: ShoppingItemInput): Promise<ShoppingItem> {
    return shoppingItemSchema.parse(
      await request('/api/shopping/items', { method: 'POST', body: JSON.stringify(input) }),
    );
  },
  async patchShoppingItem(
    id: string,
    input: {
      name?: string;
      quantityText?: string | null;
      aisleId?: string | null;
      checked?: boolean;
    },
  ): Promise<ShoppingItem> {
    return shoppingItemSchema.parse(
      await request(`/api/shopping/items/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
    );
  },
  async completeShoppingTrip(): Promise<ShoppingList> {
    return shoppingListSchema.parse(
      await request('/api/shopping/complete-trip', { method: 'POST' }),
    );
  },
  async shareShoppingTrip() {
    return shareRecordSchema.parse(await request('/api/shopping/share', { method: 'POST' }));
  },
  async publicShopping(token: string): Promise<PublicShoppingResponse> {
    return publicShoppingResponseSchema.parse(await request(`/api/public/shopping/${token}`));
  },
  async guestPatchShoppingItem(token: string, id: string, checked: boolean): Promise<ShoppingList> {
    return shoppingListSchema.parse(
      await request(`/api/public/shopping/${token}/items/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ checked }),
      }),
    );
  },
  async addIngredientToShoppingList(name: string) {
    return shoppingItemSchema.parse(
      await request('/api/shopping/items', {
        method: 'POST',
        body: JSON.stringify({ name, quantityText: null, aisleId: null }),
      }),
    );
  },
};
