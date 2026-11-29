import type { MouseEvent as ReactMouseEvent } from 'react';
import { ArrowLeft, BookOpen, CookingPot, FlaskConical, Search } from 'lucide-react';
import { appPath, go } from './base-path';

const MISSING_STATS = [
  { label: 'Prep time', value: '—' },
  { label: 'Yield', value: 'Nothing' },
  { label: 'Servings', value: '0' },
];

export function NotFoundPage({ route }: { route: string }) {
  return (
    <main className="not-found-page">
      <a
        className="wordmark"
        href={appPath('/')}
        onClick={linkTo('/')}
        aria-label="Recipe Lab catalog"
      >
        <span className="wordmark-mark">
          <FlaskConical size={22} />
        </span>
        <span>Recipe Lab</span>
      </a>

      <section className="not-found-body">
        <span className="not-found-icon" aria-hidden="true">
          <CookingPot size={30} />
        </span>
        <p className="kicker">Error 404 — nothing on the stove</p>
        <h1>
          This page isn’t
          <br />
          <em>on the menu.</em>
        </h1>
        <p className="heading-copy">
          We checked the catalog, the archive, and the back of the pantry. Whatever you were looking
          for isn’t here — the link may be stale or the recipe may have been renamed.
        </p>

        <p className="not-found-path" title="Requested address">
          {route}
        </p>

        <div className="not-found-actions">
          <button className="primary-button" onClick={() => go('/')}>
            <ArrowLeft size={18} /> Back to the catalog
          </button>
          <a
            className="secondary-button"
            href={appPath('/ingredients')}
            onClick={linkTo('/ingredients')}
          >
            <Search size={17} /> Browse ingredients
          </a>
        </div>
      </section>

      <aside className="not-found-card" aria-label="Missing recipe placeholder">
        <div className="not-found-card-visual">
          <BookOpen size={26} />
        </div>
        <div className="not-found-card-body">
          <p className="kicker">Draft · never written</p>
          <h2>Untitled recipe</h2>
          <p>An empty page where a very good dish could have been.</p>
          <div className="not-found-card-stats">
            {MISSING_STATS.map((stat) => (
              <span key={stat.label}>
                <strong>{stat.value}</strong>
                {stat.label}
              </span>
            ))}
          </div>
        </div>
      </aside>
    </main>
  );
}

function linkTo(path: string) {
  return (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(path);
  };
}
