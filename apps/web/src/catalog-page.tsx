import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowRight,
  ChevronDown,
  Clock3,
  Filter,
  FlaskConical,
  Heart,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import {
  catalogQuerySchema,
  emptyCatalogQuery,
  type CatalogFilters,
  type CatalogQuery,
  type RecipeCreate,
  type RecipeSummary,
} from '@recipe-lab/shared';
import { api } from './api';
import { apiUrl, appPath, go } from './base-path';

export function CatalogPage({ view }: { view: CatalogQuery['view'] }) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState<CatalogQuery>(() => loadCatalogState(view));
  const [showFilters, setShowFilters] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [presetName, setPresetName] = useState('');
  const restored = useRef(false);
  const recipes = useQuery({
    queryKey: ['recipes', query],
    queryFn: () => api.recipes(query),
  });
  const presets = useQuery({ queryKey: ['filter-presets'], queryFn: api.filterPresets });
  const patch = useMutation({
    mutationFn: ({
      recipe,
      input,
    }: {
      recipe: RecipeSummary;
      input: { favorite?: boolean; archived?: boolean };
    }) =>
      recipe.entityType === 'variant'
        ? api.patchVariantState(recipe.entityId ?? recipe.id, input)
        : api.patchRecipe(recipe.id, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recipes'] }),
  });
  const savePreset = useMutation({
    mutationFn: () => api.createFilterPreset({ name: presetName, query }),
    onSuccess: async () => {
      setPresetName('');
      await queryClient.invalidateQueries({ queryKey: ['filter-presets'] });
    },
  });
  const deletePreset = useMutation({
    mutationFn: api.deleteFilterPreset,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['filter-presets'] }),
  });

  useEffect(() => {
    setQuery(loadCatalogState(view));
    restored.current = false;
  }, [view]);
  useEffect(() => saveCatalogState(view, query, window.scrollY), [query, view]);
  useEffect(() => {
    const remember = () => saveCatalogState(view, query, window.scrollY);
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, [query, view]);
  useEffect(() => {
    if (!recipes.data || restored.current) return;
    restored.current = true;
    const saved = readStoredState(view);
    requestAnimationFrame(() => window.scrollTo({ top: saved?.scrollY ?? 0 }));
  }, [recipes.data, view]);

  const updateFilters = (change: (filters: CatalogFilters) => CatalogFilters) =>
    setQuery((current) => ({ ...current, filters: change(current.filters) }));
  const activeFilterCount = countActiveFilters(query.filters);
  const heading = viewCopy(view);

  return (
    <div className="page catalog-page">
      <div className="page-heading">
        <div>
          <p className="kicker">{heading.kicker}</p>
          <h1>{heading.title}</h1>
          <p className="heading-copy">{heading.copy}</p>
        </div>
        {view !== 'archive' && (
          <button className="primary-button" onClick={() => setShowCreate(true)}>
            <Plus size={18} /> New recipe
          </button>
        )}
      </div>

      <nav className="catalog-view-tabs" aria-label="Catalog views">
        {(
          [
            ['catalog', '/', 'Ready'],
            ['favorites', '/favorites', 'Favorites'],
            ['drafts', '/drafts', 'Drafts'],
            ['archive', '/archive', 'Archive'],
          ] as const
        ).map(([itemView, path, label]) => (
          <a className={view === itemView ? 'active' : ''} href={appPath(path)} key={itemView}>
            {label}
          </a>
        ))}
      </nav>

      <div className="catalog-toolbar discovery-toolbar">
        <label className="search-field">
          <Search size={19} />
          <input
            value={query.search}
            onChange={(event) => setQuery({ ...query, search: event.target.value })}
            placeholder="Search titles, variants, tags, ingredients, sources, and notes…"
            aria-label="Search recipes"
          />
          {query.search && (
            <button onClick={() => setQuery({ ...query, search: '' })} aria-label="Clear search">
              <X size={16} />
            </button>
          )}
        </label>
        <button
          className={activeFilterCount ? 'filter-toggle active' : 'filter-toggle'}
          onClick={() => setShowFilters((value) => !value)}
        >
          <SlidersHorizontal size={17} /> Filters
          {activeFilterCount > 0 && <span>{activeFilterCount}</span>}
        </button>
        <select
          value={query.sort}
          onChange={(event) =>
            setQuery({ ...query, sort: event.target.value as CatalogQuery['sort'] })
          }
          aria-label="Sort recipes"
        >
          <option value="alphabetical">A–Z</option>
          <option value="newest">Date added</option>
          <option value="total_time">Total time</option>
          <option value="calories">Calories</option>
          <option value="protein">Protein</option>
          <option value="carbohydrates">Carbohydrates</option>
          <option value="fat">Fat</option>
          <option value="rating">Rating</option>
          <option value="recently_cooked">Recently cooked</option>
        </select>
      </div>

      {showFilters && (
        <FilterPanel
          filters={query.filters}
          facets={recipes.data?.facets}
          onChange={updateFilters}
          onClear={() => setQuery({ ...query, filters: emptyCatalogQuery(view).filters })}
        />
      )}

      <section className="preset-bar" aria-label="Saved filter presets">
        <Filter size={16} />
        <select
          defaultValue=""
          onChange={(event) => {
            const preset = presets.data?.find((item) => item.id === event.target.value);
            if (preset) setQuery({ ...preset.query, view });
            event.target.value = '';
          }}
          aria-label="Apply saved preset"
        >
          <option value="">Saved presets</option>
          {presets.data?.map((preset) => (
            <option value={preset.id} key={preset.id}>
              {preset.name}
            </option>
          ))}
        </select>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (presetName.trim()) savePreset.mutate();
          }}
        >
          <input
            value={presetName}
            onChange={(event) => setPresetName(event.target.value)}
            placeholder="Name this filter"
          />
          <button disabled={!presetName.trim() || savePreset.isPending}>Save</button>
        </form>
        {presets.data && presets.data.length > 0 && (
          <details className="preset-manage">
            <summary>
              Manage <ChevronDown size={14} />
            </summary>
            <div>
              {presets.data.map((preset) => (
                <button key={preset.id} onClick={() => deletePreset.mutate(preset.id)}>
                  Delete “{preset.name}”
                </button>
              ))}
            </div>
          </details>
        )}
        {savePreset.error && <span className="form-error compact">{savePreset.error.message}</span>}
      </section>

      <div className="catalog-meta">
        <span>
          {recipes.data?.total ?? 0} {recipes.data?.total === 1 ? 'card' : 'cards'}
        </span>
        <span className="status-key">
          <i /> Variant-aware projection
        </span>
      </div>

      {recipes.isPending && <RecipeGridSkeleton />}
      {recipes.isError && (
        <ErrorState message={recipes.error.message} onRetry={() => recipes.refetch()} />
      )}
      {recipes.data?.recipes.length === 0 && (
        <EmptyCatalog
          view={view}
          searching={Boolean(query.search || activeFilterCount)}
          onCreate={() => setShowCreate(true)}
        />
      )}
      {recipes.data && recipes.data.recipes.length > 0 && (
        <div className="recipe-grid">
          {recipes.data.recipes.map((recipe) => (
            <RecipeCard
              key={`${recipe.entityType}-${recipe.entityId ?? recipe.id}`}
              recipe={recipe}
              nutritionBasis={query.filters.nutritionBasis}
              onOpen={() => saveReturnPath(view, window.scrollY)}
              onFavorite={() => patch.mutate({ recipe, input: { favorite: !recipe.favorite } })}
              onArchive={() => patch.mutate({ recipe, input: { archived: !recipe.archived } })}
            />
          ))}
        </div>
      )}
      {showCreate && <NewRecipeDialog onClose={() => setShowCreate(false)} />}
    </div>
  );
}

function FilterPanel({
  filters,
  facets,
  onChange,
  onClear,
}: {
  filters: CatalogFilters;
  facets?: { tags: string[]; ingredients: string[]; sources: string[] } | undefined;
  onChange(change: (filters: CatalogFilters) => CatalogFilters): void;
  onClear(): void;
}) {
  const set = <K extends keyof CatalogFilters>(key: K, value: CatalogFilters[K]) =>
    onChange((current) => ({ ...current, [key]: value }));
  return (
    <section className="filter-panel">
      <div className="filter-panel-heading">
        <div>
          <p className="kicker">Combine freely</p>
          <h2>Catalog filters</h2>
        </div>
        <button className="text-button" onClick={onClear}>
          Clear all
        </button>
      </div>
      <div className="filter-grid">
        <RangeFilter
          label="Total time (min)"
          value={filters.time}
          onChange={(value) => set('time', value)}
        />
        <RangeFilter
          label="Calories"
          value={filters.calories}
          onChange={(value) => set('calories', value)}
        />
        <RangeFilter
          label="Protein (g)"
          value={filters.protein}
          onChange={(value) => set('protein', value)}
        />
        <RangeFilter
          label="Carbohydrates (g)"
          value={filters.carbohydrates}
          onChange={(value) => set('carbohydrates', value)}
        />
        <RangeFilter label="Fat (g)" value={filters.fat} onChange={(value) => set('fat', value)} />
        <label>
          Nutrition basis
          <select
            value={filters.nutritionBasis}
            onChange={(event) =>
              set('nutritionBasis', event.target.value as CatalogFilters['nutritionBasis'])
            }
          >
            <option value="per_serving">Per serving</option>
            <option value="whole_recipe">Whole recipe</option>
          </select>
        </label>
        <TermFilter
          label="Include tags"
          value={filters.includeTags}
          suggestions={facets?.tags}
          onChange={(value) => set('includeTags', value)}
        />
        <TermFilter
          label="Exclude tags"
          value={filters.excludeTags}
          suggestions={facets?.tags}
          onChange={(value) => set('excludeTags', value)}
        />
        <label>
          Tag include logic
          <select
            value={filters.tagMode}
            onChange={(event) => set('tagMode', event.target.value as CatalogFilters['tagMode'])}
          >
            <option value="all">Match all</option>
            <option value="any">Match any</option>
          </select>
        </label>
        <TermFilter
          label="Include ingredients"
          value={filters.includeIngredients}
          suggestions={facets?.ingredients}
          onChange={(value) => set('includeIngredients', value)}
        />
        <TermFilter
          label="Exclude ingredients"
          value={filters.excludeIngredients}
          suggestions={facets?.ingredients}
          onChange={(value) => set('excludeIngredients', value)}
        />
        <label>
          Ingredient include logic
          <select
            value={filters.ingredientMode}
            onChange={(event) =>
              set('ingredientMode', event.target.value as CatalogFilters['ingredientMode'])
            }
          >
            <option value="all">Match all</option>
            <option value="any">Match any</option>
          </select>
        </label>
        <label>
          Minimum rating
          <select
            value={filters.ratingMin ?? ''}
            onChange={(event) =>
              set('ratingMin', event.target.value ? Number(event.target.value) : null)
            }
          >
            <option value="">Any rating</option>
            {[1, 2, 3, 4, 5].map((value) => (
              <option value={value} key={value}>
                {value}+ stars
              </option>
            ))}
          </select>
        </label>
        <label>
          Make again
          <select
            value={filters.makeAgain}
            onChange={(event) =>
              set('makeAgain', event.target.value as CatalogFilters['makeAgain'])
            }
          >
            <option value="any">Any</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
            <option value="unset">Not rated</option>
          </select>
        </label>
        <label>
          Cooking history
          <select
            value={filters.cooked}
            onChange={(event) => set('cooked', event.target.value as CatalogFilters['cooked'])}
          >
            <option value="any">Any</option>
            <option value="recent">Cooked in 90 days</option>
            <option value="never">Never cooked</option>
          </select>
        </label>
        <label>
          Source
          <input
            list="catalog-sources"
            value={filters.source}
            onChange={(event) => set('source', event.target.value)}
            placeholder="Author or website"
          />
          <datalist id="catalog-sources">
            {facets?.sources.map((source) => (
              <option value={source} key={source} />
            ))}
          </datalist>
        </label>
      </div>
    </section>
  );
}

function RangeFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: { min: number | null; max: number | null };
  onChange(value: { min: number | null; max: number | null }): void;
}) {
  return (
    <fieldset className="range-filter">
      <legend>{label}</legend>
      <input
        type="number"
        min="0"
        value={value.min ?? ''}
        onChange={(event) => onChange({ ...value, min: numberOrNull(event.target.value) })}
        placeholder="Min"
        aria-label={`${label} minimum`}
      />
      <span>to</span>
      <input
        type="number"
        min="0"
        value={value.max ?? ''}
        onChange={(event) => onChange({ ...value, max: numberOrNull(event.target.value) })}
        placeholder="Max"
        aria-label={`${label} maximum`}
      />
    </fieldset>
  );
}

function TermFilter({
  label,
  value,
  suggestions,
  onChange,
}: {
  label: string;
  value: string[];
  suggestions?: string[] | undefined;
  onChange(value: string[]): void;
}) {
  const listId = `terms-${label.toLocaleLowerCase().replace(/[^a-z]+/g, '-')}`;
  return (
    <label>
      {label}
      <input
        list={listId}
        value={value.join(', ')}
        onChange={(event) => onChange(splitTerms(event.target.value))}
        placeholder="Comma separated"
      />
      <datalist id={listId}>
        {suggestions?.map((item) => (
          <option value={item} key={item} />
        ))}
      </datalist>
    </label>
  );
}

function RecipeCard({
  recipe,
  nutritionBasis,
  onOpen,
  onFavorite,
  onArchive,
}: {
  recipe: RecipeSummary;
  nutritionBasis: CatalogFilters['nutritionBasis'];
  onOpen(): void;
  onFavorite(): void;
  onArchive(): void;
}) {
  const nutrition =
    nutritionBasis === 'whole_recipe' ? recipe.nutritionWholeRecipe : recipe.nutritionPerServing;
  const path = `/recipes/${recipe.id}${recipe.selectedVariantId ? `?variant=${recipe.selectedVariantId}` : ''}`;
  return (
    <article className="recipe-card">
      <div className="recipe-card-visual">
        {recipe.coverThumbnailUrl ? (
          <img src={apiUrl(recipe.coverThumbnailUrl)} alt="" loading="lazy" />
        ) : (
          <div className="recipe-monogram" aria-hidden="true">
            {recipe.title.charAt(0).toLocaleUpperCase()}
          </div>
        )}
        <button
          className={recipe.favorite ? 'favorite-button selected' : 'favorite-button'}
          onClick={onFavorite}
          aria-label={recipe.favorite ? 'Remove from favorites' : 'Add to favorites'}
        >
          <Heart size={18} fill={recipe.favorite ? 'currentColor' : 'none'} />
        </button>
        <span className={recipe.ready ? 'recipe-state ready' : 'recipe-state'}>
          {recipe.selectedVariantName ?? (recipe.ready ? 'Ready' : 'Draft')}
        </span>
      </div>
      <div className="recipe-card-body">
        {recipe.matchingVariantNames.length > 0 && (
          <p className="variant-match">Matched variant: {recipe.matchingVariantNames.join(', ')}</p>
        )}
        <div className="recipe-title-row">
          <h2>
            <a
              href={appPath(path)}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onOpen();
                go(path);
              }}
            >
              {recipe.title}
            </a>
          </h2>
          {recipe.rating && (
            <span className="rating">
              <Star size={14} fill="currentColor" /> {recipe.rating}
            </span>
          )}
        </div>
        <p>{recipe.description || 'A new recipe waiting for its details.'}</p>
        <div className="recipe-stats">
          <span>
            <Clock3 size={15} />{' '}
            {recipe.totalMinutes ? formatTime(recipe.totalMinutes) : 'Time not set'}
          </span>
          <span>
            {nutrition.calories == null
              ? 'Macros pending'
              : `${Math.round(nutrition.calories)} cal`}
          </span>
        </div>
        <div
          className="macro-row"
          aria-label={`Nutrition ${nutritionBasis === 'whole_recipe' ? 'for whole recipe' : 'per serving'}`}
        >
          <Macro label="Protein" value={nutrition.proteinGrams} />
          <Macro label="Carbs" value={nutrition.carbohydrateGrams} />
          <Macro label="Fat" value={nutrition.fatGrams} />
        </div>
        <div className="card-foot">
          <span>
            {recipe.lastCookedAt
              ? `Cooked ${new Date(recipe.lastCookedAt).toLocaleDateString()}`
              : 'Never cooked'}
          </span>
          <button className="text-button archive-action" onClick={onArchive}>
            {recipe.archived ? 'Return to catalog' : 'Archive'}
          </button>
        </div>
      </div>
    </article>
  );
}

function Macro({ label, value }: { label: string; value: number | null }) {
  return (
    <span>
      <strong>{value == null ? '—' : `${Math.round(value)}g`}</strong>
      {label}
    </span>
  );
}

function NewRecipeDialog({ onClose }: { onClose(): void }) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState<RecipeCreate>({
    title: '',
    description: '',
    yieldLabel: '1 batch',
    servings: null,
    totalMinutes: null,
    ready: false,
  });
  const mutation = useMutation({
    mutationFn: api.createRecipe,
    onSuccess: async (recipe) => {
      await queryClient.invalidateQueries({ queryKey: ['recipes'] });
      onClose();
      go(`/recipes/${recipe.id}`);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate(input);
  };
  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-recipe-title"
      >
        <button className="dialog-close" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>
        <p className="kicker">Start with the essentials</p>
        <h2 id="new-recipe-title">New recipe</h2>
        <p className="muted">This creates a safe draft and its first immutable revision.</p>
        <form onSubmit={submit} className="recipe-form">
          <label>
            Recipe title
            <input
              autoFocus
              required
              maxLength={180}
              value={input.title}
              onChange={(event) => setInput({ ...input, title: event.target.value })}
              placeholder="Weeknight tomato pasta"
            />
          </label>
          <label>
            Short note
            <textarea
              rows={3}
              maxLength={1200}
              value={input.description}
              onChange={(event) => setInput({ ...input, description: event.target.value })}
              placeholder="Silky, bright, and easy to scale."
            />
          </label>
          <div className="form-row">
            <label>
              Yield
              <input
                required
                value={input.yieldLabel}
                onChange={(event) => setInput({ ...input, yieldLabel: event.target.value })}
              />
            </label>
            <label>
              Servings
              <input
                type="number"
                min="0.1"
                step="0.1"
                value={input.servings ?? ''}
                onChange={(event) =>
                  setInput({ ...input, servings: numberOrNull(event.target.value) })
                }
                placeholder="4"
              />
            </label>
            <label>
              Total minutes
              <input
                type="number"
                min="0"
                value={input.totalMinutes ?? ''}
                onChange={(event) =>
                  setInput({ ...input, totalMinutes: numberOrNull(event.target.value) })
                }
                placeholder="30"
              />
            </label>
          </div>
          {mutation.error && <p className="form-error">{mutation.error.message}</p>}
          <div className="dialog-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              Cancel
            </button>
            <button className="primary-button" disabled={mutation.isPending || !input.title.trim()}>
              {mutation.isPending ? 'Creating…' : 'Create draft'} <ArrowRight size={18} />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function EmptyCatalog({
  view,
  searching,
  onCreate,
}: {
  view: CatalogQuery['view'];
  searching: boolean;
  onCreate(): void;
}) {
  return (
    <section className="empty-state">
      <span className="empty-icon">
        {view === 'archive' ? <Archive size={26} /> : <FlaskConical size={28} />}
      </span>
      <p className="kicker">{searching ? 'No matches' : 'A clean workbench'}</p>
      <h2>
        {searching
          ? 'Try a broader filter'
          : view === 'favorites'
            ? 'No favorites yet'
            : view === 'archive'
              ? 'Your archive is empty'
              : view === 'drafts'
                ? 'No drafts in progress'
                : 'No ready recipes yet'}
      </h2>
      <p>
        {searching
          ? 'Search and every active filter are combined.'
          : 'Recipe Lab keeps every view focused and preserves your work.'}
      </p>
      {view !== 'archive' && !searching && (
        <button className="primary-button" onClick={onCreate}>
          <Plus size={18} /> New recipe
        </button>
      )}
    </section>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry(): void }) {
  return (
    <section className="empty-state">
      <h2>Couldn’t load the catalog</h2>
      <p>{message}</p>
      <button className="secondary-button" onClick={onRetry}>
        Try again
      </button>
    </section>
  );
}
function RecipeGridSkeleton() {
  return (
    <div className="recipe-grid" aria-label="Loading recipes">
      {[1, 2, 3].map((item) => (
        <div className="recipe-card skeleton-card" key={item}>
          <div />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}

function viewCopy(view: CatalogQuery['view']) {
  return view === 'favorites'
    ? {
        kicker: 'Every keeper',
        title: 'Favorites',
        copy: 'Favorited base recipes and variants each receive their own card.',
      }
    : view === 'archive'
      ? {
          kicker: 'Out of rotation',
          title: 'Recipe archive',
          copy: 'Archived bases and individual variants stay preserved here.',
        }
      : view === 'drafts'
        ? {
            kicker: 'Work in progress',
            title: 'Recipe drafts',
            copy: 'Finish and mark these recipes ready before they enter the cooking catalog.',
          }
        : {
            kicker: 'Your private collection',
            title: 'What sounds good?',
            copy: 'One card per recipe, projected through its default variant.',
          };
}
function splitTerms(value: string) {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}
function numberOrNull(value: string) {
  return value === '' ? null : Number(value);
}
function countActiveFilters(filters: CatalogFilters) {
  return (
    [filters.time, filters.calories, filters.protein, filters.carbohydrates, filters.fat].filter(
      (range) => range.min != null || range.max != null,
    ).length +
    filters.includeTags.length +
    filters.excludeTags.length +
    filters.includeIngredients.length +
    filters.excludeIngredients.length +
    Number(filters.ratingMin != null) +
    Number(filters.makeAgain !== 'any') +
    Number(filters.cooked !== 'any') +
    Number(Boolean(filters.source))
  );
}
function stateKey(view: CatalogQuery['view']) {
  return `recipe-lab-catalog-state:${view}`;
}
function readStoredState(view: CatalogQuery['view']) {
  try {
    return JSON.parse(sessionStorage.getItem(stateKey(view)) ?? 'null') as {
      query: CatalogQuery;
      scrollY: number;
    } | null;
  } catch {
    return null;
  }
}
function loadCatalogState(view: CatalogQuery['view']) {
  const stored = readStoredState(view);
  return catalogQuerySchema.parse(stored ? { ...stored.query, view } : { view });
}
function saveCatalogState(view: CatalogQuery['view'], query: CatalogQuery, scrollY: number) {
  sessionStorage.setItem(stateKey(view), JSON.stringify({ query, scrollY }));
}
function saveReturnPath(view: CatalogQuery['view'], scrollY: number) {
  sessionStorage.setItem(
    'recipe-lab-catalog-return',
    JSON.stringify({ path: view === 'catalog' ? '/' : `/${view}`, scrollY }),
  );
}
function formatTime(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`;
}
