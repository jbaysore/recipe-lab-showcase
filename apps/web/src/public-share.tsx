import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FlaskConical, ShoppingCart, Timer } from 'lucide-react';
import type { CookingSession, RecipeSnapshot, ShoppingList } from '@recipe-lab/shared';
import { formatQuantity } from '@recipe-lab/shared';
import { api } from './api';
import { apiUrl } from './base-path';

export function PublicJoinPage({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const share = useQuery({
    queryKey: ['public-share', token],
    queryFn: () => api.publicShare(token),
  });
  const [session, setSession] = useState<CookingSession | null>(null);

  useEffect(() => {
    if (share.data?.kind === 'cooking') setSession(share.data.session);
  }, [share.data]);

  useEffect(() => {
    if (share.data?.kind !== 'cooking') return;
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(
      `${protocol}://${window.location.host}${apiUrl(`/api/ws/cooking/${share.data.session.id}`)}?token=${encodeURIComponent(token)}`,
    );
    socket.onmessage = (event) => {
      const payload = JSON.parse(event.data as string) as {
        type: string;
        session?: CookingSession;
      };
      if (payload.type === 'session' && payload.session) setSession(payload.session);
      if (payload.type === 'ended') {
        void queryClient.invalidateQueries({ queryKey: ['public-share', token] });
      }
    };
    return () => socket.close();
  }, [share.data, token, queryClient]);

  if (share.isPending) return <PublicShell>Loading shared cook…</PublicShell>;
  if (share.isError) return <PublicShell>{share.error.message}</PublicShell>;
  if (share.data.kind !== 'cooking' || !session) {
    return <PublicShell>This cooking link is not active.</PublicShell>;
  }

  const checked = new Map(
    session.checkoffs.map((item) => [`${item.itemType}:${item.itemId}`, item.checked]),
  );

  return (
    <PublicShell>
      <p className="kicker">Joint cooking session</p>
      <h1>{session.recipeTitle}</h1>
      <p className="heading-copy">
        Guests can check steps and run timers. Rating stays with the owner.
      </p>
      <section className="cooking-card">
        <h2>Steps</h2>
        {session.steps.map((step, index) => (
          <label key={step.id} className="check-row">
            <input
              type="checkbox"
              checked={Boolean(checked.get(`step:${step.id}`))}
              onChange={(event) => {
                void api
                  .guestSetCheckoff(token, session.id, {
                    itemType: 'step',
                    itemId: step.id,
                    checked: event.target.checked,
                  })
                  .then(setSession);
              }}
            />
            <span>
              <strong>Step {index + 1}</strong> {step.body}
            </span>
          </label>
        ))}
      </section>
      <section className="cooking-card">
        <h2>Timers</h2>
        {session.timers.map((timer) => (
          <div key={timer.id} className="timer-row">
            <span>
              <Timer size={16} /> {timer.label} · {timer.state}
            </span>
          </div>
        ))}
        {session.steps
          .filter((step) => step.durationSeconds)
          .map((step, index) => (
            <button
              key={step.id}
              className="secondary-button"
              onClick={() => {
                void api
                  .guestCreateTimer(token, session.id, {
                    label: `Step ${index + 1}`,
                    durationSeconds: step.durationSeconds!,
                    stepId: step.id,
                    start: true,
                  })
                  .then(setSession);
              }}
            >
              Start step {index + 1} timer
            </button>
          ))}
      </section>
    </PublicShell>
  );
}

export function PublicSnapshotPage({ token }: { token: string }) {
  const share = useQuery({
    queryKey: ['public-share', token],
    queryFn: () => api.publicShare(token),
  });
  const [scale, setScale] = useState(1);
  const [localChecks, setLocalChecks] = useState<Record<string, boolean>>({});

  if (share.isPending) return <PublicShell>Loading recipe snapshot…</PublicShell>;
  if (share.isError) return <PublicShell>{share.error.message}</PublicShell>;
  if (share.data.kind !== 'recipe_snapshot') {
    return <PublicShell>This is not a recipe snapshot link.</PublicShell>;
  }
  const snapshot = share.data.snapshot;
  return (
    <PublicShell>
      <p className="kicker">Shared recipe snapshot</p>
      <h1>{snapshot.title}</h1>
      <p className="heading-copy">
        Immutable shared copy. Scale and checklist stay on this device only.
      </p>
      <div className="scale-controls">
        {[0.5, 1, 2, 3].map((value) => (
          <button
            key={value}
            className={scale === value ? 'primary-button' : 'secondary-button'}
            onClick={() => setScale(value)}
          >
            {value === 0.5 ? '½×' : `${value}×`}
          </button>
        ))}
      </div>
      <SnapshotBody
        snapshot={snapshot}
        scale={scale}
        localChecks={localChecks}
        setLocalChecks={setLocalChecks}
      />
    </PublicShell>
  );
}

export function PublicShopPage({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const share = useQuery({
    queryKey: ['public-shopping', token],
    queryFn: () => api.publicShopping(token),
  });
  const [list, setList] = useState<ShoppingList | null>(null);
  const [showCompleted, setShowCompleted] = useState(true);

  useEffect(() => {
    if (share.data) setList(share.data.list);
  }, [share.data]);

  useEffect(() => {
    if (share.isError || !share.data) return;
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(
      `${protocol}://${window.location.host}${apiUrl('/api/ws/shopping')}?token=${encodeURIComponent(token)}`,
    );
    socket.onmessage = (event) => {
      const payload = JSON.parse(event.data as string) as {
        type: string;
        list?: ShoppingList;
      };
      if (payload.type === 'shopping' && payload.list) setList(payload.list);
    };
    return () => socket.close();
  }, [share.data, share.isError, token]);

  if (share.isPending) return <PublicShell>Loading shared shopping list…</PublicShell>;
  if (share.isError) return <PublicShell>{share.error.message}</PublicShell>;
  if (!list) return <PublicShell>This shopping link is not active.</PublicShell>;

  return (
    <PublicShell>
      <p className="kicker">Shared shopping trip</p>
      <h1>Shopping list</h1>
      <p className="heading-copy">Check items off as you shop. Changes sync with the owner.</p>
      <GuestShoppingSections
        list={list}
        showCompleted={showCompleted}
        onToggleCompleted={() => setShowCompleted((value) => !value)}
        onToggle={(id, checked) => {
          void api.guestPatchShoppingItem(token, id, checked).then((next) => {
            setList(next);
            void queryClient.invalidateQueries({ queryKey: ['public-shopping', token] });
          });
        }}
      />
    </PublicShell>
  );
}

function GuestShoppingSections({
  list,
  showCompleted,
  onToggleCompleted,
  onToggle,
}: {
  list: ShoppingList;
  showCompleted: boolean;
  onToggleCompleted(): void;
  onToggle(id: string, checked: boolean): void;
}) {
  return (
    <>
      <section className="cooking-card">
        <div className="side-card-title">
          <ShoppingCart size={17} />
          <h2>Active ({list.active.length})</h2>
        </div>
        {list.active.map((item) => (
          <label key={item.id} className="check-row">
            <input type="checkbox" checked={false} onChange={() => onToggle(item.id, true)} />
            <span>
              <strong>{item.name}</strong>
              {item.quantityText ? ` · ${item.quantityText}` : ''}
              {item.aisleName ? ` · ${item.aisleName}` : ''}
            </span>
          </label>
        ))}
        {!list.active.length && <p className="muted">Nothing left to pick up.</p>}
      </section>
      <section className="cooking-card">
        <button className="text-button" onClick={onToggleCompleted}>
          {showCompleted ? 'Hide' : 'Show'} completed ({list.completed.length})
        </button>
        {showCompleted &&
          list.completed.map((item) => (
            <label key={item.id} className="check-row">
              <input type="checkbox" checked onChange={() => onToggle(item.id, false)} />
              <span>
                <Check size={14} /> {item.name}
              </span>
            </label>
          ))}
      </section>
    </>
  );
}

function SnapshotBody({
  snapshot,
  scale,
  localChecks,
  setLocalChecks,
}: {
  snapshot: RecipeSnapshot;
  scale: number;
  localChecks: Record<string, boolean>;
  setLocalChecks: (value: Record<string, boolean>) => void;
}) {
  return (
    <>
      <section className="cooking-card">
        <h2>Ingredients</h2>
        {snapshot.draft.sections.flatMap((section) =>
          section.ingredients.map((line) => {
            const quantity = line.quantity == null ? null : line.quantity * scale;
            return (
              <label key={line.id} className="check-row">
                <input
                  type="checkbox"
                  checked={Boolean(localChecks[line.id])}
                  onChange={(event) =>
                    setLocalChecks({ ...localChecks, [line.id]: event.target.checked })
                  }
                />
                <span>
                  {quantity == null || !line.unit
                    ? line.name
                    : `${formatQuantity(quantity)} ${line.unit} ${line.name}`}
                </span>
              </label>
            );
          }),
        )}
      </section>
      <section className="cooking-card">
        <h2>Instructions</h2>
        {snapshot.draft.steps.map((step, index) => (
          <label key={step.id} className="check-row">
            <input
              type="checkbox"
              checked={Boolean(localChecks[`step:${step.id}`])}
              onChange={(event) =>
                setLocalChecks({
                  ...localChecks,
                  [`step:${step.id}`]: event.target.checked,
                })
              }
            />
            <span>
              <strong>Step {index + 1}</strong> {step.body}
            </span>
          </label>
        ))}
      </section>
    </>
  );
}

function PublicShell({ children }: { children: ReactNode }) {
  return (
    <main className="page cooking-page">
      <div className="auth-brand" style={{ marginBottom: 16 }}>
        <FlaskConical size={22} /> Recipe Lab
      </div>
      {children}
    </main>
  );
}

export function ShareControls({
  kind,
  scopeId,
  variantId,
}: {
  kind: 'cooking' | 'recipe_snapshot';
  scopeId: string;
  variantId?: string | null;
}) {
  const queryClient = useQueryClient();
  const shares = useQuery({
    queryKey: ['shares', kind, scopeId],
    queryFn: () => api.listShares(kind),
  });
  const create = useMutation({
    mutationFn: () =>
      api.createShare({
        kind,
        scopeId,
        variantId: variantId ?? null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['shares', kind, scopeId] });
    },
  });
  const active = (shares.data ?? []).filter(
    (share) => share.scopeId === scopeId && !share.revokedAt,
  );
  return (
    <section className="cooking-card">
      <h2>{kind === 'cooking' ? 'Invite a guest' : 'Share snapshot'}</h2>
      <button
        className="secondary-button"
        onClick={() => create.mutate()}
        disabled={create.isPending}
      >
        {kind === 'cooking' ? 'Create guest link' : 'Create snapshot link'}
      </button>
      {create.data?.token && (
        <p className="muted">
          Link: {window.location.origin}
          {create.data.urlPath}
        </p>
      )}
      {active.map((share) => (
        <div key={share.id} className="timer-row">
          <span>
            {share.revokedAt ? 'Revoked' : 'Active'} · {new Date(share.createdAt).toLocaleString()}
          </span>
          {!share.revokedAt && (
            <button
              className="text-button"
              onClick={() => {
                void api
                  .revokeShare(share.id)
                  .then(() =>
                    queryClient.invalidateQueries({ queryKey: ['shares', kind, scopeId] }),
                  );
              }}
            >
              Revoke
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
