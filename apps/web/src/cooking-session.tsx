import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  ChefHat,
  Clock3,
  Flame,
  NotebookPen,
  Pause,
  Play,
  Scale,
  Timer,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CookingSession, PreparationIngredient } from '@recipe-lab/shared';
import { api } from './api';
import { BarcodeScanner } from './barcode-scanner';
import { ShareControls } from './public-share';

const sessionQueryKey = ['active-session'] as const;

export function CookingSessionPage({
  mode,
  recipeId,
  variantId,
  onExit,
}: {
  mode: 'prepare' | 'cook';
  recipeId?: string | null;
  variantId?: string | null;
  onExit(): void;
}) {
  const queryClient = useQueryClient();
  const sessionQuery = useQuery({
    queryKey: sessionQueryKey,
    queryFn: api.activeSession,
    refetchInterval: 5000,
  });
  const [note, setNote] = useState('');
  const [completeOpen, setCompleteOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [scanLineId, setScanLineId] = useState<string | null>(null);
  const [makeDefaultOnScan, setMakeDefaultOnScan] = useState(false);
  const [rating, setRating] = useState<number | ''>('');
  const [makeAgain, setMakeAgain] = useState<boolean | null>(null);
  const [completeNotes, setCompleteNotes] = useState('');
  const [variantName, setVariantName] = useState('');
  const [alertLabel, setAlertLabel] = useState<string | null>(null);
  const seenCompleted = useRef(new Set<string>());

  const ensureSession = useMutation({
    mutationFn: async () => {
      const active = await api.activeSession();
      if (active) return active;
      if (!recipeId) throw new Error('Choose a ready recipe to prepare.');
      return api.createSession({
        recipeId,
        variantId: variantId ?? null,
        scale: 1,
      });
    },
    onSuccess: (session) => queryClient.setQueryData(sessionQueryKey, session),
  });

  useEffect(() => {
    if (
      sessionQuery.isPending ||
      sessionQuery.data ||
      ensureSession.isPending ||
      ensureSession.isError
    )
      return;
    if (mode === 'prepare' && recipeId) ensureSession.mutate();
  }, [
    sessionQuery.isPending,
    sessionQuery.data,
    ensureSession.isPending,
    ensureSession.isError,
    mode,
    recipeId,
  ]);

  const session = sessionQuery.data;
  const patchSession = useMutation({
    mutationFn: (input: Parameters<typeof api.patchSession>[1]) => {
      if (!session) throw new Error('No active session.');
      return api.patchSession(session.id, input);
    },
    onSuccess: (next) => queryClient.setQueryData(sessionQueryKey, next),
  });
  const startSession = useMutation({
    mutationFn: () => {
      if (!session) throw new Error('No active session.');
      return api.startSession(session.id);
    },
    onSuccess: (next) => {
      queryClient.setQueryData(sessionQueryKey, next);
      window.history.replaceState({}, '', '/cook');
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
  });
  const checkoff = useMutation({
    mutationFn: (input: Parameters<typeof api.setCheckoff>[1]) => {
      if (!session) throw new Error('No active session.');
      return api.setCheckoff(session.id, input);
    },
    onSuccess: (next) => queryClient.setQueryData(sessionQueryKey, next),
  });
  const addNote = useMutation({
    mutationFn: () => {
      if (!session || !note.trim()) throw new Error('Write a note first.');
      return api.addSessionNote(session.id, { body: note.trim() });
    },
    onSuccess: (next) => {
      queryClient.setQueryData(sessionQueryKey, next);
      setNote('');
    },
  });
  const createTimer = useMutation({
    mutationFn: (input: Parameters<typeof api.createTimer>[1]) => {
      if (!session) throw new Error('No active session.');
      return api.createTimer(session.id, input);
    },
    onSuccess: (next) => queryClient.setQueryData(sessionQueryKey, next),
  });
  const patchTimer = useMutation({
    mutationFn: ({
      timerId,
      input,
    }: {
      timerId: string;
      input: Parameters<typeof api.patchTimer>[2];
    }) => {
      if (!session) throw new Error('No active session.');
      return api.patchTimer(session.id, timerId, input);
    },
    onSuccess: (next) => queryClient.setQueryData(sessionQueryKey, next),
  });
  const discard = useMutation({
    mutationFn: async () => {
      if (!session) return;
      await api.discardSession(session.id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      onExit();
    },
  });
  const complete = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error('No active session.');
      return api.completeSession(session.id, {
        rating: rating === '' ? null : rating,
        makeAgain,
        notes: completeNotes,
        proposeVariantName: variantName.trim() || null,
        photoMediaIds: [],
        promotePhotoMediaIds: [],
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      await queryClient.invalidateQueries({ queryKey: ['history'] });
      onExit();
    },
  });

  const onTimersChanged = useEffectEvent((next: CookingSession | null | undefined) => {
    if (!next) return;
    for (const timer of next.timers) {
      if (timer.state === 'completed' && !seenCompleted.current.has(timer.id)) {
        seenCompleted.current.add(timer.id);
        setAlertLabel(timer.label);
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(200);
        try {
          const context = new AudioContext();
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.frequency.value = 880;
          gain.gain.value = 0.04;
          oscillator.start();
          oscillator.stop(context.currentTime + 0.35);
        } catch {
          // Audio is best-effort in browsers that block autoplay.
        }
      }
    }
  });

  useEffect(() => {
    onTimersChanged(session);
  }, [session, onTimersChanged]);

  useWakeLock(Boolean(session?.status === 'cooking' && session.state.wakeLockEnabled));
  usePushSubscription(Boolean(session));

  if (sessionQuery.isPending || (!session && ensureSession.isPending)) {
    return <div className="page cooking-page">Preparing your kitchen session…</div>;
  }
  if (ensureSession.isError) {
    return (
      <div className="page cooking-page">
        <button className="drawer-back" onClick={onExit}>
          <ArrowLeft size={18} /> Back
        </button>
        <h1>Couldn’t start preparation</h1>
        <p>{ensureSession.error.message}</p>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="page cooking-page">
        <button className="drawer-back" onClick={onExit}>
          <ArrowLeft size={18} /> Back
        </button>
        <h1>No active cooking session</h1>
        <p>Open a ready recipe and choose Prepare to begin.</p>
      </div>
    );
  }

  const checked = new Map(
    session.checkoffs.map((item) => [`${item.itemType}:${item.itemId}`, item.checked]),
  );
  const isCooking = session.status === 'cooking' || mode === 'cook';

  return (
    <div className={`page cooking-page ${isCooking ? 'cooking-active' : ''}`}>
      <header className="cooking-header">
        <button className="drawer-back" onClick={onExit}>
          <ArrowLeft size={18} /> {isCooking ? 'Leave cook' : 'Recipe'}
        </button>
        <div>
          <p className="kicker">{isCooking ? 'Cooking mode' : 'Preparation'}</p>
          <h1>{session.recipeTitle}</h1>
          <p className="heading-copy">
            {session.variantName ? `${session.variantName} · ` : ''}
            Scale {formatScale(session.scale)}
            {session.scaledServings ? ` · ${session.scaledServings} servings` : ''}
          </p>
        </div>
        <div className="cooking-header-actions">
          {!isCooking && (
            <button
              className="primary-button"
              onClick={() => startSession.mutate()}
              disabled={startSession.isPending}
            >
              <Flame size={17} /> Start cooking
            </button>
          )}
          {isCooking && (
            <button className="primary-button" onClick={() => setCompleteOpen(true)}>
              <Check size={17} /> Complete
            </button>
          )}
          <button className="secondary-button" onClick={() => setDiscardOpen(true)}>
            <Trash2 size={17} /> Discard
          </button>
        </div>
      </header>

      {alertLabel && (
        <div className="timer-alert" role="status">
          <Timer size={18} /> Timer finished: {alertLabel}
          <button onClick={() => setAlertLabel(null)} aria-label="Dismiss timer alert">
            <X size={16} />
          </button>
        </div>
      )}

      {!isCooking && (
        <section className="cooking-card">
          <div className="side-card-title">
            <Scale size={17} />
            <h2>Scale</h2>
          </div>
          <div className="scale-controls">
            {[0.5, 1, 2, 3].map((value) => (
              <button
                key={value}
                className={session.scale === value ? 'primary-button' : 'secondary-button'}
                onClick={() => patchSession.mutate({ scale: value })}
              >
                {formatScale(value)}
              </button>
            ))}
            <label>
              Exact servings
              <input
                type="number"
                min="0.1"
                step="0.1"
                value={session.scaledServings ?? ''}
                onChange={(event) => {
                  if (!session.baseServings || !event.target.value) return;
                  patchSession.mutate({
                    scale: Number(event.target.value) / session.baseServings,
                  });
                }}
              />
            </label>
          </div>
          <div className="macro-row cooking-macros">
            <span>
              <strong>
                {session.nutritionBatch.calories == null
                  ? '—'
                  : Math.round(session.nutritionBatch.calories)}
              </strong>
              Batch cal
            </span>
            <span>
              <strong>
                {session.nutritionPerServing.calories == null
                  ? '—'
                  : Math.round(session.nutritionPerServing.calories)}
              </strong>
              Per serving
            </span>
          </div>
        </section>
      )}

      <section className="cooking-card">
        <div className="side-card-title">
          <ChefHat size={17} />
          <h2>{isCooking ? 'Ingredient checklist' : 'Combined ingredients'}</h2>
        </div>
        <div className="prep-list">
          {(isCooking ? session.ingredients : session.combinedIngredients).map((line) => (
            <IngredientRow
              key={line.id}
              line={line}
              checked={Boolean(checked.get(`ingredient:${line.id}`))}
              cooking={isCooking}
              onToggle={(value) =>
                checkoff.mutate({ itemType: 'ingredient', itemId: line.id, checked: value })
              }
              onInclude={(included) =>
                patchSession.mutate({
                  state: { optionalIncluded: { [line.id]: included } },
                })
              }
              onAcceptPractical={() => {
                if (!line.practicalSuggestion) return;
                patchSession.mutate({
                  state: {
                    practicalAccepted: {
                      [line.id]: {
                        quantity: line.practicalSuggestion.quantity,
                        unit: line.practicalSuggestion.unit,
                      },
                    },
                  },
                });
              }}
              onScan={() => setScanLineId(line.id)}
              onReplace={(name) =>
                patchSession.mutate({
                  state: {
                    ingredientReplacements: {
                      [line.id]: {
                        name,
                        ingredientId: line.ingredientId,
                        productId: line.productId,
                        quantity: line.quantity,
                        unit: line.unit,
                        preparation: line.preparation,
                      },
                    },
                  },
                })
              }
            />
          ))}
        </div>
      </section>

      <section className="cooking-card">
        <div className="side-card-title">
          <Clock3 size={17} />
          <h2>Equipment</h2>
        </div>
        <div className="prep-list">
          {session.equipment.map((item) => (
            <label key={item.id} className="check-row">
              <input
                type="checkbox"
                checked={Boolean(checked.get(`equipment:${item.id}`))}
                onChange={(event) =>
                  checkoff.mutate({
                    itemType: 'equipment',
                    itemId: item.id,
                    checked: event.target.checked,
                  })
                }
              />
              <span>
                <strong>{item.name}</strong>
                {item.sizeOrCapacity ? ` · ${item.sizeOrCapacity}` : ''}
                {item.alternatives ? ` · alt: ${item.alternatives}` : ''}
              </span>
            </label>
          ))}
          {!session.equipment.length && <p className="muted">No equipment listed.</p>}
        </div>
      </section>

      <section className="cooking-card">
        <div className="side-card-title">
          <Flame size={17} />
          <h2>Instructions</h2>
        </div>
        <div className="step-list">
          {session.steps.map((step, index) => (
            <article key={step.id} className="step-card">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={Boolean(checked.get(`step:${step.id}`))}
                  onChange={(event) =>
                    checkoff.mutate({
                      itemType: 'step',
                      itemId: step.id,
                      checked: event.target.checked,
                    })
                  }
                />
                <span>
                  <strong>Step {index + 1}</strong>
                  {step.activityType ? ` · ${step.activityType.replace('_', ' ')}` : ''}
                  {step.displayTemperature ? ` · ${step.displayTemperature}` : ''}
                </span>
              </label>
              <p>{step.body}</p>
              {step.allocations.length > 0 && (
                <ul>
                  {step.allocations.map((allocation) => (
                    <li key={`${step.id}-${allocation.ingredientLineId}`}>
                      {allocation.displayQuantity ?? 'some'} {allocation.name}
                    </li>
                  ))}
                </ul>
              )}
              {step.overlapComments.map((comment) => (
                <p key={comment} className="overlap-note">
                  {comment}
                </p>
              ))}
              {step.durationSeconds != null && step.durationSeconds > 0 && (
                <button
                  className="secondary-button"
                  onClick={() =>
                    createTimer.mutate({
                      label: `Step ${index + 1}`,
                      durationSeconds: step.durationSeconds!,
                      stepId: step.id,
                      start: true,
                    })
                  }
                >
                  <Timer size={16} /> Start {formatDuration(step.durationSeconds)}
                </button>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="cooking-card">
        <div className="side-card-title">
          <Timer size={17} />
          <h2>Timers</h2>
        </div>
        <div className="timer-list">
          {session.timers.map((timer) => (
            <div key={timer.id} className={`timer-row state-${timer.state}`}>
              <div>
                <strong>{timer.label}</strong>
                <span>
                  {timer.state === 'running'
                    ? formatDuration(timer.remainingSeconds ?? 0)
                    : timer.state}
                </span>
              </div>
              <div className="timer-actions">
                {timer.state === 'running' && (
                  <button
                    className="secondary-button"
                    onClick={() =>
                      patchTimer.mutate({ timerId: timer.id, input: { action: 'pause' } })
                    }
                  >
                    <Pause size={15} />
                  </button>
                )}
                {(timer.state === 'paused' || timer.state === 'idle') && (
                  <button
                    className="secondary-button"
                    onClick={() =>
                      patchTimer.mutate({
                        timerId: timer.id,
                        input: { action: timer.state === 'idle' ? 'start' : 'resume' },
                      })
                    }
                  >
                    <Play size={15} />
                  </button>
                )}
                {timer.state !== 'completed' && timer.state !== 'cancelled' && (
                  <button
                    className="text-button"
                    onClick={() =>
                      patchTimer.mutate({ timerId: timer.id, input: { action: 'cancel' } })
                    }
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))}
          {!session.timers.length && <p className="muted">No timers yet.</p>}
        </div>
        {isCooking && (
          <label className="ready-toggle">
            <input
              type="checkbox"
              checked={session.state.wakeLockEnabled}
              onChange={(event) =>
                patchSession.mutate({ state: { wakeLockEnabled: event.target.checked } })
              }
            />
            <span>Keep screen awake while cooking</span>
          </label>
        )}
      </section>

      <ShareControls kind="cooking" scopeId={session.id} />

      <section className="cooking-card">
        <div className="side-card-title">
          <NotebookPen size={17} />
          <h2>Session notes</h2>
        </div>
        <ul className="note-list">
          {session.notes.map((item) => (
            <li key={item.id}>{item.body}</li>
          ))}
        </ul>
        <form
          className="note-form"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            addNote.mutate();
          }}
        >
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Capture a tweak to propose later…"
          />
          <button className="secondary-button" disabled={!note.trim() || addNote.isPending}>
            Add note
          </button>
        </form>
      </section>

      {scanLineId && (
        <div className="dialog-backdrop" role="presentation">
          <section className="dialog" role="dialog" aria-modal="true">
            <button className="dialog-close" onClick={() => setScanLineId(null)} aria-label="Close">
              <X size={20} />
            </button>
            <h2>Scan a product</h2>
            <p className="muted">Replaces the product for this session only unless you opt in.</p>
            <label className="ready-toggle">
              <input
                type="checkbox"
                checked={makeDefaultOnScan}
                onChange={(event) => setMakeDefaultOnScan(event.target.checked)}
              />
              <span>Also make this the recipe ingredient default</span>
            </label>
            <BarcodeScanner
              onClose={() => setScanLineId(null)}
              onDetected={async (barcode) => {
                const line = session.ingredients.find((item) => item.id === scanLineId);
                if (!line?.ingredientId) return;
                const result = await api.lookupBarcode(barcode);
                if (result.kind === 'local') {
                  await patchSession.mutateAsync({
                    state: {
                      productReplacements: {
                        [scanLineId]: {
                          productId: result.product.id,
                          productName: result.product.name,
                          brand: result.product.brand,
                          makeRecipeDefault: makeDefaultOnScan,
                        },
                      },
                    },
                  });
                }
                setScanLineId(null);
              }}
            />
          </section>
        </div>
      )}

      {discardOpen && (
        <ConfirmDialog
          title="Discard this session?"
          body="Nothing will be saved to cooking history."
          confirmLabel="Discard session"
          onCancel={() => setDiscardOpen(false)}
          onConfirm={() => discard.mutate()}
          pending={discard.isPending}
        />
      )}

      {completeOpen && (
        <div className="dialog-backdrop" role="presentation">
          <section className="dialog" role="dialog" aria-modal="true">
            <button
              className="dialog-close"
              onClick={() => setCompleteOpen(false)}
              aria-label="Close"
            >
              <X size={20} />
            </button>
            <h2>Complete cook</h2>
            <p className="muted">Creates an immutable history snapshot for this exact revision.</p>
            <label>
              Rating
              <select
                value={rating}
                onChange={(event) =>
                  setRating(event.target.value ? Number(event.target.value) : '')
                }
              >
                <option value="">Keep current</option>
                {[1, 2, 3, 4, 5].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Make again
              <select
                value={makeAgain == null ? '' : makeAgain ? 'yes' : 'no'}
                onChange={(event) =>
                  setMakeAgain(event.target.value === '' ? null : event.target.value === 'yes')
                }
              >
                <option value="">Keep current</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
            <label>
              Completion notes
              <textarea
                rows={3}
                value={completeNotes}
                onChange={(event) => setCompleteNotes(event.target.value)}
              />
            </label>
            <label>
              Propose as new variant
              <input
                value={variantName}
                onChange={(event) => setVariantName(event.target.value)}
                placeholder="Optional variant name"
              />
            </label>
            {complete.error && <p className="form-error">{complete.error.message}</p>}
            <div className="dialog-actions">
              <button className="secondary-button" onClick={() => setCompleteOpen(false)}>
                Cancel
              </button>
              <button
                className="primary-button"
                onClick={() => complete.mutate()}
                disabled={complete.isPending}
              >
                Save completion
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function IngredientRow({
  line,
  checked,
  cooking,
  onToggle,
  onInclude,
  onAcceptPractical,
  onScan,
  onReplace,
}: {
  line: PreparationIngredient;
  checked: boolean;
  cooking: boolean;
  onToggle(checked: boolean): void;
  onInclude(included: boolean): void;
  onAcceptPractical(): void;
  onScan(): void;
  onReplace(name: string): void;
}) {
  return (
    <div className={`prep-row ${line.optional && !line.included ? 'excluded' : ''}`}>
      <label className="check-row">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onToggle(event.target.checked)}
        />
        <span>
          <strong>
            {line.displayQuantity ? `${line.displayQuantity} ` : ''}
            {line.name}
          </strong>
          {line.preparation ? ` · ${line.preparation}` : ''}
          {line.productLabel ? ` · ${line.productLabel}` : ''}
          {line.optional ? ' · optional' : ''}
          {line.replaced ? ' · session change' : ''}
        </span>
      </label>
      {line.conversionWarning && (
        <p className="form-error">
          <TriangleAlert size={14} /> {line.conversionWarning}
        </p>
      )}
      {!cooking && line.optional && (
        <label className="ready-toggle compact">
          <input
            type="checkbox"
            checked={line.included}
            onChange={(event) => onInclude(event.target.checked)}
          />
          <span>Include this cook</span>
        </label>
      )}
      {!cooking && line.practicalSuggestion && (
        <button className="text-button" onClick={onAcceptPractical}>
          Use practical {line.practicalSuggestion.display}
        </button>
      )}
      {!cooking && line.ingredientId && (
        <button className="text-button" onClick={onScan}>
          Scan product
        </button>
      )}
      {!cooking && (
        <button
          className="text-button"
          onClick={() => {
            const next = window.prompt('Session ingredient replacement name', line.name);
            if (next?.trim()) onReplace(next.trim());
          }}
        >
          Replace for session
        </button>
      )}
    </div>
  );
}

function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
  pending,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onCancel(): void;
  onConfirm(): void;
  pending: boolean;
}) {
  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="dialog" role="dialog" aria-modal="true">
        <h2>{title}</h2>
        <p className="muted">{body}</p>
        <div className="dialog-actions">
          <button className="secondary-button" onClick={onCancel}>
            Cancel
          </button>
          <button className="primary-button" onClick={onConfirm} disabled={pending}>
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        sentinel = await navigator.wakeLock.request('screen');
        sentinel.addEventListener('release', () => {
          if (!cancelled && document.visibilityState === 'visible') void request();
        });
      } catch {
        // Wake lock is best-effort and may be denied.
      }
    };
    void request();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void request();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release();
    };
  }, [enabled]);
}

function usePushSubscription(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
    let cancelled = false;
    const subscribe = async () => {
      try {
        const publicKey = await api.vapidPublicKey();
        if (!publicKey || cancelled) return;
        const registration = await navigator.serviceWorker.ready;
        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          });
        }
        const json = subscription.toJSON();
        if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return;
        await api.savePushSubscription({
          endpoint: json.endpoint,
          expirationTime: subscription.expirationTime,
          keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          deviceLabel: navigator.userAgent.slice(0, 160),
        });
      } catch {
        // Push permission may be denied; cooking still works with in-app alerts.
      }
    };
    void subscribe();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

function formatScale(scale: number) {
  if (scale === 0.5) return '½×';
  if (Number.isInteger(scale)) return `${scale}×`;
  return `${scale.toFixed(2)}×`;
}

function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (mins < 60) return `${mins}:${String(rem).padStart(2, '0')}`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}
