import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, ShoppingCart } from 'lucide-react';
import type { ShoppingList } from '@recipe-lab/shared';
import { shoppingListSchema } from '@recipe-lab/shared';
import { api } from './api';

export function ShoppingPage() {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['shopping'], queryFn: api.shoppingList });
  const [name, setName] = useState('');
  const [quantityText, setQuantityText] = useState('');
  const [aisleName, setAisleName] = useState('');
  const [showCompleted, setShowCompleted] = useState(true);

  const addItem = useMutation({
    mutationFn: async () => {
      let aisleId: string | null = null;
      if (aisleName.trim()) {
        const existing = list.data?.aisles.find(
          (aisle) => aisle.name.toLocaleLowerCase() === aisleName.trim().toLocaleLowerCase(),
        );
        if (existing) aisleId = existing.id;
        else {
          const created = await api.createAisle({
            name: aisleName.trim(),
            position: list.data?.aisles.length ?? 0,
            preciseLocation: null,
          });
          aisleId = created.id;
        }
      }
      return api.createShoppingItem({
        name: name.trim(),
        quantityText: quantityText.trim() || null,
        aisleId,
      });
    },
    onSuccess: async () => {
      setName('');
      setQuantityText('');
      await queryClient.invalidateQueries({ queryKey: ['shopping'] });
    },
  });

  const completeTrip = useMutation({
    mutationFn: api.completeShoppingTrip,
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: ['shopping'] }),
  });

  const share = useMutation({
    mutationFn: api.shareShoppingTrip,
  });

  const suggestions = useMemo(() => {
    if (!name.trim() || !list.data) return [];
    const needle = name.trim().toLocaleLowerCase();
    return list.data.suggestions
      .filter((item) => item.displayName.toLocaleLowerCase().includes(needle))
      .slice(0, 6);
  }, [list.data, name]);

  if (list.isPending) return <div className="page">Loading shopping list…</div>;
  if (list.isError) return <div className="page">{list.error.message}</div>;

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <p className="kicker">Manual trip list</p>
          <h1>Shopping</h1>
          <p className="heading-copy">Add items by hand. Aisles follow your store route.</p>
        </div>
        <div className="cooking-header-actions">
          <button className="secondary-button" onClick={() => share.mutate()}>
            Share trip
          </button>
          <button
            className="primary-button"
            onClick={() => completeTrip.mutate()}
            disabled={completeTrip.isPending}
          >
            Complete trip
          </button>
        </div>
      </div>
      {share.data?.urlPath && (
        <p className="muted">
          Guest link: {window.location.origin}
          {share.data.urlPath}
        </p>
      )}
      {share.isError && <p className="form-error">{share.error.message}</p>}

      <form
        className="cooking-card"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (name.trim()) addItem.mutate();
        }}
      >
        <div className="form-row">
          <label>
            Item
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              list="shopping-suggestions"
            />
          </label>
          <label>
            Quantity
            <input value={quantityText} onChange={(event) => setQuantityText(event.target.value)} />
          </label>
          <label>
            Aisle
            <input value={aisleName} onChange={(event) => setAisleName(event.target.value)} />
          </label>
        </div>
        <datalist id="shopping-suggestions">
          {suggestions.map((item) => (
            <option key={item.displayName} value={item.displayName} />
          ))}
        </datalist>
        <button className="primary-button" disabled={!name.trim() || addItem.isPending}>
          <Plus size={16} /> Add item
        </button>
      </form>

      <ShoppingSections
        list={list.data}
        showCompleted={showCompleted}
        onToggleCompleted={() => setShowCompleted((value) => !value)}
        onToggle={(id, checked) => {
          void api
            .patchShoppingItem(id, { checked })
            .then(() => queryClient.invalidateQueries({ queryKey: ['shopping'] }));
        }}
      />
    </div>
  );
}

function ShoppingSections({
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

void shoppingListSchema;
