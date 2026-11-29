import { Clock3, History, Star } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { appPath } from './base-path';

export function HistoryPage({ recipeId }: { recipeId?: string | undefined }) {
  const history = useQuery({
    queryKey: ['history', recipeId ?? 'all'],
    queryFn: () => api.history(recipeId),
  });
  return (
    <div className="page history-page">
      <div className="page-heading">
        <div>
          <p className="kicker">Immutable cooking record</p>
          <h1>{recipeId ? 'Recipe history' : 'Cooking history'}</h1>
          <p className="heading-copy">
            Completed cooks appear newest first. Their saved recipe snapshots never change.
          </p>
        </div>
      </div>
      {history.isPending && <section className="history-empty">Loading history…</section>}
      {history.isError && <section className="history-empty">{history.error.message}</section>}
      {history.data?.entries.length === 0 && (
        <section className="history-empty">
          <History size={28} />
          <h2>No completed cooks yet</h2>
          <p>Complete a cook or use quick complete on a ready recipe to start the record.</p>
        </section>
      )}
      <div className="history-list">
        {history.data?.entries.map((entry) => (
          <article key={entry.id}>
            <span className="history-date">
              <Clock3 size={16} />
              {new Date(entry.completedAt).toLocaleString()}
            </span>
            <h2>
              <a href={appPath(`/recipes/${entry.recipeId}`)}>{entry.recipeTitle}</a>
              {entry.variantName && <small>{entry.variantName}</small>}
            </h2>
            <div>
              {entry.rating && (
                <span>
                  <Star size={14} fill="currentColor" /> {entry.rating}
                </span>
              )}
              {entry.makeAgain != null && (
                <span>{entry.makeAgain ? 'Make again' : 'Not for rotation'}</span>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
