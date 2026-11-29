import { recipeListSchema, type CatalogQuery, type RecipeList } from '@recipe-lab/shared';

const DATABASE_NAME = 'recipe-lab-cache';
const STORE_NAME = 'catalog';

export async function getCatalogSnapshot(view: CatalogQuery['view']): Promise<RecipeList | null> {
  const database = await openCache();
  return new Promise((resolve) => {
    const request = database.transaction(STORE_NAME).objectStore(STORE_NAME).get(cacheKey(view));
    request.onsuccess = () => {
      const result = recipeListSchema.safeParse(request.result);
      resolve(result.success ? result.data : null);
    };
    request.onerror = () => resolve(null);
  });
}

export async function setCatalogSnapshot(view: CatalogQuery['view'], catalog: RecipeList) {
  const database = await openCache();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(catalog, cacheKey(view));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

function cacheKey(view: CatalogQuery['view']) {
  return `catalog-${view}`;
}

function openCache() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
