import {
  useEffect,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  Archive,
  ArrowRight,
  BookOpen,
  Clock3,
  FlaskConical,
  Heart,
  History,
  Apple,
  LockKeyhole,
  Menu,
  Plus,
  Search,
  Settings,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogQuerySchema, type RecipeCreate, type RecipeSummary } from '@recipe-lab/shared';
import { api } from './api';
import { CatalogPage as DiscoveryCatalogPage } from './catalog-page';
import { CookingSessionPage } from './cooking-session';
import { DemoBanner } from './demo-banner';
import { HistoryPage } from './history-page';
import { IngredientsPage } from './ingredients-page';
import { ShoppingPage } from './shopping-page';
import { NotFoundPage } from './not-found';
import { PublicJoinPage, PublicShopPage, PublicSnapshotPage } from './public-share';
import { RecipeEditor } from './recipe-editor';
import { appPath, apiUrl, go, routePath } from './base-path';
import { isDemoBuild } from './demo';

const authQueryKey = ['auth'];

export function AppRouter() {
  const [route, setRoute] = useState(routePath());
  useEffect(() => {
    const update = () => setRoute(routePath());
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);

  if (route === '/login') {
    if (isDemoBuild()) {
      go('/', true);
      return null;
    }
    return <AuthenticationPage />;
  }
  const joinMatch = /^\/join\/([^/]+)$/i.exec(route);
  if (joinMatch) return <PublicJoinPage token={decodeURIComponent(joinMatch[1]!)} />;
  const snapshotMatch = /^\/s\/([^/]+)$/i.exec(route);
  if (snapshotMatch) return <PublicSnapshotPage token={decodeURIComponent(snapshotMatch[1]!)} />;
  const shopMatch = /^\/shop\/([^/]+)$/i.exec(route);
  if (shopMatch) return <PublicShopPage token={decodeURIComponent(shopMatch[1]!)} />;

  const recipeMatch = /^\/recipes\/([0-9a-f-]{36})$/i.exec(route);
  const prepareMatch = /^\/recipes\/([0-9a-f-]{36})\/prepare$/i.exec(route);
  if (
    !recipeMatch &&
    !prepareMatch &&
    route !== '/cook' &&
    ![
      '/',
      '/favorites',
      '/drafts',
      '/ingredients',
      '/shopping',
      '/archive',
      '/history',
      '/settings',
    ].includes(route)
  ) {
    return <NotFoundPage route={route} />;
  }
  return (
    <ProtectedLayout
      route={route}
      recipeId={recipeMatch?.[1] ?? prepareMatch?.[1] ?? null}
      prepareRecipeId={prepareMatch?.[1] ?? null}
      initialVariantId={new URLSearchParams(window.location.search).get('variant')}
    />
  );
}

function ProtectedLayout({
  route,
  recipeId,
  prepareRecipeId,
  initialVariantId,
}: {
  route: string;
  recipeId: string | null;
  prepareRecipeId: string | null;
  initialVariantId: string | null;
}) {
  const auth = useQuery({ queryKey: authQueryKey, queryFn: api.authStatus });
  const cookingRoute = Boolean(prepareRecipeId || route === '/cook');

  useEffect(() => {
    if (!auth.isPending && (auth.isError || !auth.data?.authenticated)) go('/login', true);
  }, [auth.isPending, auth.isError, auth.data?.authenticated]);

  if (auth.isPending) return <FullPageLoader />;
  if (auth.isError || !auth.data.authenticated) return null;

  return (
    <div className="app-shell">
      <DemoBanner />
      {!cookingRoute && (
        <header className="app-header">
          <a
            className="wordmark"
            href={appPath('/')}
            onClick={linkTo('/')}
            aria-label="Recipe Lab catalog"
          >
            <span className="wordmark-mark">
              <FlaskConical size={22} />
            </span>
            <span>{isDemoBuild() ? 'Recipe Lab — Demo' : 'Recipe Lab'}</span>
          </a>
          <nav className="desktop-nav" aria-label="Primary navigation">
            <NavItem to="/" route={route} icon={<BookOpen size={17} />} label="Catalog" />
            <NavItem to="/favorites" route={route} icon={<Heart size={17} />} label="Favorites" />
            <NavItem
              to="/ingredients"
              route={route}
              icon={<Apple size={17} />}
              label="Ingredients"
            />
            <NavItem to="/shopping" route={route} icon={<BookOpen size={17} />} label="Shopping" />
            <NavItem to="/history" route={route} icon={<History size={17} />} label="History" />
            <NavItem to="/archive" route={route} icon={<Archive size={17} />} label="Archive" />
            <NavItem to="/settings" route={route} icon={<Settings size={17} />} label="Settings" />
          </nav>
        </header>
      )}
      <main className="main-content">
        {route === '/' && <DiscoveryCatalogPage view="catalog" />}
        {route === '/favorites' && <DiscoveryCatalogPage view="favorites" />}
        {route === '/drafts' && <DiscoveryCatalogPage view="drafts" />}
        {recipeId && !prepareRecipeId && (
          <RecipeEditor
            recipeId={recipeId}
            initialVariantId={initialVariantId}
            onBack={() => go(catalogReturnPath())}
          />
        )}
        {prepareRecipeId && (
          <CookingSessionPage
            mode="prepare"
            recipeId={prepareRecipeId}
            variantId={initialVariantId}
            onExit={() => go(`/recipes/${prepareRecipeId}`)}
          />
        )}
        {route === '/cook' && <CookingSessionPage mode="cook" onExit={() => go('/')} />}
        {route === '/ingredients' && <IngredientsPage />}
        {route === '/shopping' && <ShoppingPage />}
        {route === '/archive' && <DiscoveryCatalogPage view="archive" />}
        {route === '/history' && (
          <HistoryPage
            recipeId={new URLSearchParams(window.location.search).get('recipe') ?? undefined}
          />
        )}
        {route === '/settings' && <SettingsPage />}
      </main>
      {!cookingRoute && (
        <nav className="mobile-nav" aria-label="Primary navigation">
          <NavItem to="/" route={route} icon={<BookOpen size={20} />} label="Catalog" />
          <NavItem to="/favorites" route={route} icon={<Heart size={20} />} label="Favorites" />
          <NavItem to="/ingredients" route={route} icon={<Apple size={20} />} label="Ingredients" />
          <NavItem to="/archive" route={route} icon={<Archive size={20} />} label="Archive" />
          <NavItem to="/settings" route={route} icon={<Menu size={20} />} label="More" />
        </nav>
      )}
    </div>
  );
}

function NavItem({
  to,
  route,
  icon,
  label,
}: {
  to: string;
  route: string;
  icon: ReactNode;
  label: string;
}) {
  return (
    <a
      href={appPath(to)}
      onClick={linkTo(to)}
      className={
        route === to || (to === '/' && route.startsWith('/recipes/'))
          ? 'nav-item active'
          : 'nav-item'
      }
    >
      {icon}
      <span>{label}</span>
    </a>
  );
}

function AuthenticationPage() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: authQueryKey, queryFn: api.authStatus, retry: false });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const mode = status.data?.setupRequired ? 'setup' : 'login';
  const mutation = useMutation({
    mutationFn: () => api.authenticate(mode, password),
    onSuccess: (auth) => {
      queryClient.setQueryData(authQueryKey, auth);
      go('/', true);
    },
  });

  useEffect(() => {
    if (status.data?.authenticated) go('/', true);
  }, [status.data?.authenticated]);

  if (status.isPending) return <FullPageLoader />;
  if (status.data?.authenticated) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate();
  };

  return (
    <main className="auth-page">
      <section className="auth-intro">
        <div className="auth-brand">
          <FlaskConical size={24} /> Recipe Lab
        </div>
        <div className="eyebrow">
          <span /> Private kitchen catalog
        </div>
        <h1>
          Your recipes.
          <br />
          <em>Ready when you are.</em>
        </h1>
        <p>
          Collect the dishes you love, compare the details that matter, and bring a calm checklist
          into the kitchen.
        </p>
        <div className="auth-feature-row">
          <span>
            <BookOpen size={16} /> Structured recipes
          </span>
          <span>
            <Clock3 size={16} /> Kitchen-ready timing
          </span>
        </div>
      </section>
      <section className="auth-panel">
        <div className="auth-card">
          <span className="auth-icon">
            <LockKeyhole size={21} />
          </span>
          <p className="kicker">{mode === 'setup' ? 'First-time setup' : 'Welcome back'}</p>
          <h2>{mode === 'setup' ? 'Create your owner password' : 'Open your recipe box'}</h2>
          <p className="muted">
            {mode === 'setup'
              ? 'There is one owner and no username. Use at least 10 characters.'
              : 'Enter the owner password for this Recipe Lab.'}
          </p>
          <form onSubmit={submit}>
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                minLength={10}
                autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 10 characters"
                required
              />
              <button type="button" onClick={() => setShowPassword((value) => !value)}>
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            {mutation.error && <p className="form-error">{mutation.error.message}</p>}
            {status.isError && (
              <p className="form-error">
                Recipe Lab is not reachable. Check that the server is running.
              </p>
            )}
            <button
              className="primary-button wide"
              disabled={mutation.isPending || password.length < 10}
            >
              {mutation.isPending
                ? 'Opening…'
                : mode === 'setup'
                  ? 'Create Recipe Lab'
                  : 'Continue'}
              {!mutation.isPending && <ArrowRight size={18} />}
            </button>
          </form>
          <p className="privacy-note">Your recipes and photos stay on this machine.</p>
        </div>
      </section>
    </main>
  );
}

function CatalogPage({ archived = false }: { archived?: boolean }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('alphabetical');
  const [showCreate, setShowCreate] = useState(false);
  const recipes = useQuery({
    queryKey: ['recipes', { search, archived, sort }],
    queryFn: () =>
      api.recipes(
        catalogQuerySchema.parse({
          search,
          view: archived ? 'archive' : 'catalog',
          sort: sort === 'newest' ? 'newest' : 'alphabetical',
        }),
      ),
  });
  const patch = useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: { favorite?: boolean; archived?: boolean };
    }) => api.patchRecipe(id, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recipes'] }),
  });

  return (
    <div className="page catalog-page">
      <div className="page-heading">
        <div>
          <p className="kicker">{archived ? 'Out of rotation' : 'Your private collection'}</p>
          <h1>{archived ? 'Recipe archive' : 'What sounds good?'}</h1>
          <p className="heading-copy">
            {archived
              ? 'Recipes stay safely tucked away until you need them.'
              : 'Browse the keepers, compare the essentials, then head to the kitchen.'}
          </p>
        </div>
        {!archived && (
          <button className="primary-button" onClick={() => setShowCreate(true)}>
            <Plus size={18} /> New recipe
          </button>
        )}
      </div>

      <div className="catalog-toolbar">
        <label className="search-field">
          <Search size={19} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search recipes…"
            aria-label="Search recipes"
          />
          {search && (
            <button onClick={() => setSearch('')} aria-label="Clear search">
              <X size={16} />
            </button>
          )}
        </label>
        <select
          value={sort}
          onChange={(event) => setSort(event.target.value)}
          aria-label="Sort recipes"
        >
          <option value="alphabetical">A–Z</option>
          <option value="newest">Newest first</option>
        </select>
      </div>

      <div className="catalog-meta">
        <span>
          {recipes.data?.total ?? 0} {recipes.data?.total === 1 ? 'recipe' : 'recipes'}
        </span>
        {!archived && (
          <span className="status-key">
            <i /> Catalog ready
          </span>
        )}
      </div>

      {recipes.isPending && <RecipeGridSkeleton />}
      {recipes.isError && (
        <ErrorState message={recipes.error.message} onRetry={() => recipes.refetch()} />
      )}
      {recipes.data?.recipes.length === 0 && (
        <EmptyCatalog
          archived={archived}
          searching={Boolean(search)}
          onCreate={() => setShowCreate(true)}
        />
      )}
      {recipes.data && recipes.data.recipes.length > 0 && (
        <div className="recipe-grid">
          {recipes.data.recipes.map((recipe) => (
            <RecipeCard
              key={recipe.id}
              recipe={recipe}
              onFavorite={() =>
                patch.mutate({ id: recipe.id, input: { favorite: !recipe.favorite } })
              }
              onArchive={() =>
                patch.mutate({ id: recipe.id, input: { archived: !recipe.archived } })
              }
            />
          ))}
        </div>
      )}
      {showCreate && <NewRecipeDialog onClose={() => setShowCreate(false)} />}
    </div>
  );
}

// Kept temporarily as a compatibility reference while the discovery catalog owns current routes.
void CatalogPage;

function RecipeCard({
  recipe,
  onFavorite,
  onArchive,
}: {
  recipe: RecipeSummary;
  onFavorite(): void;
  onArchive(): void;
}) {
  return (
    <article className="recipe-card">
      <div className="recipe-card-visual">
        {recipe.coverThumbnailUrl ? (
          <img src={apiUrl(recipe.coverThumbnailUrl)} alt="" />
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
          {recipe.ready ? 'Ready' : 'Draft'}
        </span>
      </div>
      <div className="recipe-card-body">
        <div className="recipe-title-row">
          <h2>
            <a href={appPath(`/recipes/${recipe.id}`)} onClick={linkTo(`/recipes/${recipe.id}`)}>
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
            {recipe.nutritionPerServing.calories == null
              ? 'Macros pending'
              : `${Math.round(recipe.nutritionPerServing.calories)} cal`}
          </span>
        </div>
        <div className="macro-row" aria-label="Nutrition per serving">
          <Macro label="Protein" value={recipe.nutritionPerServing.proteinGrams} />
          <Macro label="Carbs" value={recipe.nutritionPerServing.carbohydrateGrams} />
          <Macro label="Fat" value={recipe.nutritionPerServing.fatGrams} />
        </div>
        <button className="text-button archive-action" onClick={onArchive}>
          {recipe.archived ? 'Return to catalog' : 'Archive'}
        </button>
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
                  setInput({
                    ...input,
                    servings: event.target.value ? Number(event.target.value) : null,
                  })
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
                  setInput({
                    ...input,
                    totalMinutes: event.target.value ? Number(event.target.value) : null,
                  })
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

function SettingsPage() {
  const queryClient = useQueryClient();
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      queryClient.clear();
      go('/login', true);
    },
  });
  return (
    <div className="page settings-page">
      <div className="page-heading">
        <div>
          <p className="kicker">Recipe Lab 1.0</p>
          <h1>Settings</h1>
          <p className="heading-copy">The essentials for this private kitchen workspace.</p>
        </div>
      </div>
      <section className="settings-card">
        <div className="settings-icon">
          <Sparkles size={20} />
        </div>
        <div>
          <h2>Backup and restore</h2>
          <p>
            Download a human-readable ZIP of recipes, ingredients, history, and original photos.
            Restore replaces application data and never restores passwords, sessions, or share
            links.
          </p>
          <div className="cooking-header-actions">
            <button
              className="secondary-button"
              onClick={() => {
                void api.downloadBackup().then(async (blob) => {
                  const url = URL.createObjectURL(blob);
                  const anchor = document.createElement('a');
                  anchor.href = url;
                  anchor.download = `recipe-lab-backup-${new Date().toISOString().slice(0, 10)}.zip`;
                  anchor.click();
                  URL.revokeObjectURL(url);
                });
              }}
            >
              Download backup
            </button>
            <label className="secondary-button">
              Restore backup
              <input
                type="file"
                accept="application/zip,.zip"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  if (!window.confirm('Restore replaces all current Recipe Lab data. Continue?'))
                    return;
                  void api.restoreBackup(file).then((summary) => {
                    setRestoreMessage(
                      `Restored ${summary.recipes} recipes and ${summary.ingredients} ingredients.`,
                    );
                    void queryClient.invalidateQueries();
                  });
                }}
              />
            </label>
          </div>
          {restoreMessage && <p className="muted">{restoreMessage}</p>}
        </div>
      </section>
      <section className="settings-card">
        <div className="settings-icon">
          <LockKeyhole size={20} />
        </div>
        <div>
          <h2>Owner session</h2>
          <p>
            Your sign-in uses a secure, HTTP-only session cookie and expires after the configured
            session period.
          </p>
          <button
            className="secondary-button"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
          >
            {logout.isPending ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </section>
    </div>
  );
}

function EmptyCatalog({
  archived,
  searching,
  onCreate,
}: {
  archived: boolean;
  searching: boolean;
  onCreate(): void;
}) {
  return (
    <section className="empty-state">
      <span className="empty-icon">
        {archived ? <Archive size={26} /> : <FlaskConical size={28} />}
      </span>
      <p className="kicker">
        {searching ? 'No matches' : archived ? 'Nothing tucked away' : 'A clean workbench'}
      </p>
      <h2>
        {searching
          ? 'Try another search'
          : archived
            ? 'Your archive is empty'
            : 'Add the first recipe you love'}
      </h2>
      <p>
        {searching
          ? 'Search checks titles and notes in this first catalog release.'
          : archived
            ? 'Archived recipes will remain preserved here.'
            : 'Start a draft with a title, yield, and timing. You can build out every detail next.'}
      </p>
      {!archived && !searching && (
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

function FullPageLoader() {
  return (
    <div className="full-page-loader">
      <span>
        <FlaskConical size={24} />
      </span>
      <p>Preparing Recipe Lab…</p>
    </div>
  );
}

function formatTime(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`;
}

function linkTo(path: string) {
  return (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(path);
  };
}

function catalogReturnPath() {
  try {
    const value = JSON.parse(sessionStorage.getItem('recipe-lab-catalog-return') ?? 'null') as {
      path?: string;
    } | null;
    return value?.path ?? '/';
  } catch {
    return '/';
  }
}
