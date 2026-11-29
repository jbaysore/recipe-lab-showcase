import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Barcode,
  Beaker,
  Camera,
  Check,
  ChevronRight,
  FlaskConical,
  Package,
  Plus,
  Search,
  Sparkles,
  Star,
  Tags,
  X,
} from 'lucide-react';
import type {
  IngredientInput,
  ProductInput,
  ProductRecord,
  ProviderFood,
} from '@recipe-lab/shared';
import { api } from './api';
import { BarcodeScanner } from './barcode-scanner';
import { recognizeNutritionLabel } from './ocr';

const nullableMacros = () => ({
  calories: null,
  proteinGrams: null,
  carbohydrateGrams: null,
  fatGrams: null,
});

export function IngredientsPage() {
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const ingredients = useQuery({
    queryKey: ['ingredients', search],
    queryFn: () => api.ingredients(search),
  });

  return (
    <div className="page ingredients-page">
      <div className="page-heading">
        <div>
          <p className="kicker">Ingredients & products</p>
          <h1>Your kitchen library</h1>
          <p className="heading-copy">
            Generic foods, exact products, trusted aliases, and the conversions you actually use.
          </p>
        </div>
        <button className="primary-button" onClick={() => setShowCreate(true)}>
          <Plus size={18} /> New ingredient
        </button>
      </div>

      <label className="ingredient-search">
        <Search size={19} />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search names and aliases…"
          aria-label="Search ingredients"
        />
      </label>

      {ingredients.isPending && <div className="ingredient-list-loading">Loading the library…</div>}
      {ingredients.isError && <p className="form-error">{ingredients.error.message}</p>}
      {ingredients.data?.length === 0 && (
        <section className="empty-state ingredient-empty">
          <span className="empty-icon">
            <Beaker size={27} />
          </span>
          <p className="kicker">An empty pantry, on purpose</p>
          <h2>{search ? 'No ingredient matches' : 'Build the library as you cook'}</h2>
          <p>
            {search
              ? 'Try a canonical name or a known alias.'
              : 'Add generic nutrition manually or copy a reviewed USDA record. Products stay nested inside each ingredient.'}
          </p>
          {!search && (
            <button className="primary-button" onClick={() => setShowCreate(true)}>
              <Plus size={18} /> Add ingredient
            </button>
          )}
        </section>
      )}
      {ingredients.data && ingredients.data.length > 0 && (
        <div className="ingredient-list">
          {ingredients.data.map((ingredient) => (
            <button
              className="ingredient-row"
              key={ingredient.id}
              onClick={() => setSelectedId(ingredient.id)}
            >
              <span className="ingredient-avatar">{ingredient.name.charAt(0).toUpperCase()}</span>
              <span className="ingredient-row-copy">
                <strong>{ingredient.name}</strong>
                <small>
                  {ingredient.aliases.length ? `${ingredient.aliases.length} aliases · ` : ''}
                  {ingredient.productCount} {ingredient.productCount === 1 ? 'product' : 'products'}
                </small>
              </span>
              <span className="ingredient-calories">
                <strong>{ingredient.nutritionPer100g.calories ?? '—'}</strong>
                <small>cal / 100g</small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </div>
      )}

      {showCreate && <NewIngredientDialog onClose={() => setShowCreate(false)} />}
      {selectedId && <IngredientDetail id={selectedId} onClose={() => setSelectedId(null)} />}
    </div>
  );
}

function NewIngredientDialog({ onClose }: { onClose(): void }) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState<IngredientInput>({
    name: '',
    nutritionPer100g: nullableMacros(),
    dataSource: 'manual',
    sourceId: null,
  });
  const [providerQuery, setProviderQuery] = useState('');
  const [providerResults, setProviderResults] = useState<ProviderFood[]>([]);
  const lookup = useMutation({
    mutationFn: api.lookupGeneric,
    onSuccess: setProviderResults,
  });
  const create = useMutation({
    mutationFn: api.createIngredient,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['ingredients'] });
      onClose();
    },
  });
  const chooseProviderFood = (food: ProviderFood) => {
    setInput({
      name: titleCase(food.name),
      nutritionPer100g: food.nutrition,
      dataSource: 'usda',
      sourceId: food.sourceId,
    });
  };

  return (
    <DialogShell title="New ingredient" kicker="Generic kitchen identity" onClose={onClose}>
      <div className="provider-search-box">
        <p>
          <Sparkles size={16} /> Search USDA FoodData Central
        </p>
        <div className="inline-input-button">
          <input
            value={providerQuery}
            onChange={(event) => setProviderQuery(event.target.value)}
            placeholder="Carrots, raw"
          />
          <button
            className="secondary-button"
            onClick={() => lookup.mutate(providerQuery)}
            disabled={lookup.isPending || providerQuery.trim().length < 2}
          >
            {lookup.isPending ? 'Searching…' : 'Search'}
          </button>
        </div>
        {lookup.error && <p className="provider-note">{lookup.error.message}</p>}
        {providerResults.length > 0 && (
          <div className="provider-results">
            {providerResults.map((food) => (
              <button key={food.sourceId} onClick={() => chooseProviderFood(food)}>
                <span>
                  <strong>{titleCase(food.name)}</strong>
                  <small>{food.brand || 'USDA generic food'}</small>
                </span>
                <span>{Math.round(food.nutrition.calories)} cal</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <form
        className="recipe-form"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(input);
        }}
      >
        <label>
          Canonical name
          <input
            autoFocus
            required
            value={input.name}
            onChange={(event) => setInput({ ...input, name: event.target.value })}
            placeholder="All-purpose flour"
          />
        </label>
        <fieldset className="macro-fieldset">
          <legend>Approximate nutrition per 100g</legend>
          <NullableMacroInputs
            value={input.nutritionPer100g}
            onChange={(nutritionPer100g) => setInput({ ...input, nutritionPer100g })}
          />
        </fieldset>
        <p className="review-hint">
          {input.dataSource === 'usda'
            ? 'Copied from USDA. Review every value before saving.'
            : 'Manual generic record. Leave unknown values empty.'}
        </p>
        {create.error && <p className="form-error">{create.error.message}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary-button" disabled={create.isPending || !input.name.trim()}>
            {create.isPending ? 'Saving…' : 'Save ingredient'}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

function IngredientDetail({ id, onClose }: { id: string; onClose(): void }) {
  const queryClient = useQueryClient();
  const [showProduct, setShowProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);
  const [alias, setAlias] = useState('');
  const [conversion, setConversion] = useState({
    fromUnit: 'cup',
    toUnit: 'g',
    factor: '',
    provenance: '',
  });
  const ingredient = useQuery({ queryKey: ['ingredient', id], queryFn: () => api.ingredient(id) });
  const products = useQuery({ queryKey: ['products', id], queryFn: () => api.products(id) });
  const addAlias = useMutation({
    mutationFn: () => api.addIngredientAlias(id, alias),
    onSuccess: async () => {
      setAlias('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ingredient', id] }),
        queryClient.invalidateQueries({ queryKey: ['ingredients'] }),
      ]);
    },
  });
  const addConversion = useMutation({
    mutationFn: () =>
      api.addIngredientConversion(id, {
        fromUnit: conversion.fromUnit,
        toUnit: conversion.toUnit,
        factor: Number(conversion.factor),
        provenance: conversion.provenance,
      }),
    onSuccess: async () => {
      setConversion({ fromUnit: 'cup', toUnit: 'g', factor: '', provenance: '' });
      await queryClient.invalidateQueries({ queryKey: ['ingredient', id] });
    },
  });
  const setDefault = useMutation({
    mutationFn: (productId: string) => api.setDefaultProduct(id, productId),
    onSuccess: (updated) => queryClient.setQueryData(['products', id], updated),
  });

  if (ingredient.isPending)
    return (
      <div className="dialog-backdrop">
        <div className="detail-drawer">Loading…</div>
      </div>
    );
  if (!ingredient.data) return null;
  const detail = ingredient.data;

  return (
    <div
      className="dialog-backdrop drawer-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section className="detail-drawer" role="dialog" aria-modal="true" aria-label={detail.name}>
        <button className="drawer-back" onClick={onClose}>
          <ArrowLeft size={18} /> Library
        </button>
        <div className="ingredient-detail-heading">
          <span className="ingredient-avatar large">{detail.name.charAt(0).toUpperCase()}</span>
          <div>
            <p className="kicker">
              {detail.dataSource === 'usda' ? 'USDA generic record' : 'Manual generic record'}
            </p>
            <h2>{detail.name}</h2>
          </div>
        </div>
        <button
          className="secondary-button"
          onClick={() => {
            void api.addIngredientToShoppingList(detail.name);
          }}
        >
          Add to shopping list
        </button>
        <div className="detail-macros">
          <DetailMacro label="Calories" value={detail.nutritionPer100g.calories} />
          <DetailMacro label="Protein" value={detail.nutritionPer100g.proteinGrams} suffix="g" />
          <DetailMacro label="Carbs" value={detail.nutritionPer100g.carbohydrateGrams} suffix="g" />
          <DetailMacro label="Fat" value={detail.nutritionPer100g.fatGrams} suffix="g" />
        </div>
        <p className="per-note">Approximate values per 100g</p>

        <section className="detail-section">
          <div className="detail-section-title">
            <div>
              <Tags size={17} />
              <h3>Known aliases</h3>
            </div>
            <span>{detail.aliases.length}</span>
          </div>
          <div className="chip-list">
            {detail.aliases.map((item) => (
              <span key={item.id}>{item.alias}</span>
            ))}
          </div>
          <form
            className="inline-input-button"
            onSubmit={(event) => {
              event.preventDefault();
              addAlias.mutate();
            }}
          >
            <input
              value={alias}
              onChange={(event) => setAlias(event.target.value)}
              placeholder="Add exact alternate name"
            />
            <button className="secondary-button" disabled={!alias.trim() || addAlias.isPending}>
              Add
            </button>
          </form>
          {addAlias.error && <p className="form-error">{addAlias.error.message}</p>}
        </section>

        <section className="detail-section">
          <div className="detail-section-title">
            <div>
              <FlaskConical size={17} />
              <h3>Ingredient conversions</h3>
            </div>
            <span>{detail.conversions.length}</span>
          </div>
          {detail.conversions.map((item) => (
            <div className="conversion-row" key={item.id}>
              <strong>
                1 {item.fromUnit} = {item.factor} {item.toUnit}
              </strong>
              <small>{item.provenance}</small>
            </div>
          ))}
          <form
            className="conversion-form"
            onSubmit={(event) => {
              event.preventDefault();
              addConversion.mutate();
            }}
          >
            <input
              value={conversion.fromUnit}
              onChange={(event) => setConversion({ ...conversion, fromUnit: event.target.value })}
              aria-label="From unit"
            />
            <span>to</span>
            <input
              value={conversion.toUnit}
              onChange={(event) => setConversion({ ...conversion, toUnit: event.target.value })}
              aria-label="To unit"
            />
            <input
              type="number"
              min="0.000001"
              step="any"
              value={conversion.factor}
              onChange={(event) => setConversion({ ...conversion, factor: event.target.value })}
              placeholder="Factor"
              aria-label="Conversion factor"
            />
            <input
              value={conversion.provenance}
              onChange={(event) => setConversion({ ...conversion, provenance: event.target.value })}
              placeholder="Source or note"
              aria-label="Conversion source"
            />
            <button
              className="secondary-button"
              disabled={!conversion.factor || !conversion.provenance}
            >
              Save
            </button>
          </form>
        </section>

        <section className="detail-section products-section">
          <div className="detail-section-title">
            <div>
              <Package size={17} />
              <h3>Products</h3>
            </div>
            <button className="text-add" onClick={() => setShowProduct(true)}>
              <Plus size={15} /> Add product
            </button>
          </div>
          {products.data?.length === 0 && (
            <p className="section-empty">No exact products yet. Generic nutrition will be used.</p>
          )}
          {products.data?.map((product) => (
            <article
              className={product.isDefault ? 'product-row default' : 'product-row'}
              key={product.id}
            >
              <span className="product-icon">
                <Barcode size={19} />
              </span>
              <div>
                <strong>{product.name}</strong>
                <small>
                  {product.brand || 'Unbranded'} · {product.servingValue} {product.servingUnit}{' '}
                  serving
                </small>
              </div>
              <span className="product-calories">
                {Math.round(product.nutritionPerServing.calories)} cal
              </span>
              <div className="product-actions">
                {product.isDefault ? (
                  <span className="default-badge">
                    <Star size={12} fill="currentColor" /> Default
                  </span>
                ) : (
                  <button className="text-button" onClick={() => setDefault.mutate(product.id)}>
                    Make default
                  </button>
                )}
                <button className="text-button" onClick={() => setEditingProduct(product)}>
                  Edit
                </button>
              </div>
            </article>
          ))}
        </section>
        {showProduct && <ProductDialog ingredientId={id} onClose={() => setShowProduct(false)} />}
        {editingProduct && (
          <ProductDialog
            ingredientId={id}
            product={editingProduct}
            onClose={() => setEditingProduct(null)}
          />
        )}
      </section>
    </div>
  );
}

function ProductDialog({
  ingredientId,
  product,
  onClose,
}: {
  ingredientId: string;
  product?: ProductRecord;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const [showScanner, setShowScanner] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [unresolvedFields, setUnresolvedFields] = useState<string[]>([]);
  const [draft, setDraft] = useState<ProductInput>(() =>
    product
      ? {
          brand: product.brand,
          name: product.name,
          barcode: product.barcode,
          packageSizeValue: product.packageSizeValue,
          packageSizeUnit: product.packageSizeUnit,
          servingValue: product.servingValue,
          servingUnit: product.servingUnit,
          nutritionPerServing: product.nutritionPerServing,
          dataSource: product.dataSource,
          sourceId: product.sourceId,
          manualOverride: product.manualOverride,
          aisle: product.aisle,
          makeDefault: product.isDefault,
        }
      : {
          brand: null,
          name: '',
          barcode: null,
          packageSizeValue: null,
          packageSizeUnit: null,
          servingValue: 100,
          servingUnit: 'g',
          nutritionPerServing: {
            calories: 0,
            proteinGrams: 0,
            carbohydrateGrams: 0,
            fatGrams: 0,
          },
          dataSource: 'manual',
          sourceId: null,
          manualOverride: true,
          aisle: null,
          makeDefault: false,
        },
  );
  const lookup = useMutation({
    mutationFn: api.lookupBarcode,
    onSuccess: (result) => {
      if (result.kind === 'local') {
        setReviewMessage(`Already saved as ${result.product.name}.`);
        return;
      }
      const food = result.product;
      setDraft({
        ...draft,
        name: food.name,
        brand: food.brand,
        barcode: food.barcode,
        servingValue: food.servingValue,
        servingUnit: food.servingUnit,
        nutritionPerServing: food.nutrition,
        dataSource: 'open_food_facts',
        sourceId: food.sourceId,
        manualOverride: false,
      });
      setUnresolvedFields(food.missingNutritionFields);
      setReviewMessage(
        food.missingNutritionFields.length
          ? `Lookup is missing ${food.missingNutritionFields.join(', ')}. Fill every value before saving.`
          : 'Open Food Facts values loaded. Review every value before saving.',
      );
    },
  });
  const save = useMutation({
    mutationFn: () =>
      product ? api.updateProduct(product.id, draft) : api.createProduct(ingredientId, draft),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['products', ingredientId] }),
        queryClient.invalidateQueries({ queryKey: ['ingredient', ingredientId] }),
        queryClient.invalidateQueries({ queryKey: ['ingredients'] }),
      ]);
      onClose();
    },
  });
  const setBarcodeAndLookup = (barcode: string) => {
    setShowScanner(false);
    setDraft((current) => ({ ...current, barcode }));
    lookup.mutate(barcode);
  };
  const runOcr = async (file: File) => {
    setOcrProgress(0);
    setReviewMessage('Reading the label locally on this device…');
    try {
      const result = await recognizeNutritionLabel(file, setOcrProgress);
      setDraft((current) => ({
        ...current,
        nutritionPerServing: { ...current.nutritionPerServing, ...result.nutrition },
        dataSource: 'manual',
        sourceId: null,
        manualOverride: true,
      }));
      setUnresolvedFields((fields) => fields.filter((field) => !(field in result.nutrition)));
      setReviewMessage(
        'OCR prefilling is complete. Confirm the serving size and every number before saving.',
      );
    } catch {
      setReviewMessage('The label could not be read reliably. Enter the values manually.');
    } finally {
      setOcrProgress(null);
    }
  };

  return (
    <DialogShell
      title={product ? 'Edit product' : 'Add product'}
      kicker="Exact package nutrition"
      onClose={onClose}
      nested
    >
      <form
        className="recipe-form product-form"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <label>
          Barcode
          <div className="barcode-entry">
            <input
              value={draft.barcode ?? ''}
              onChange={(event) => setDraft({ ...draft, barcode: event.target.value || null })}
              placeholder="UPC or EAN"
              pattern="\d{8,14}"
            />
            <button
              type="button"
              className="secondary-button"
              onClick={() => draft.barcode && lookup.mutate(draft.barcode)}
              disabled={!draft.barcode || lookup.isPending}
            >
              Lookup
            </button>
            <button
              type="button"
              className="scan-button"
              onClick={() => setShowScanner(true)}
              aria-label="Scan barcode"
            >
              <Camera size={18} />
            </button>
          </div>
        </label>
        <div className="form-row two">
          <label>
            Brand
            <input
              value={draft.brand ?? ''}
              onChange={(event) => setDraft({ ...draft, brand: event.target.value || null })}
            />
          </label>
          <label>
            Product name
            <input
              required
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
        </div>
        <div className="form-row">
          <label>
            Package amount
            <input
              type="number"
              min="0"
              step="any"
              value={draft.packageSizeValue ?? ''}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  packageSizeValue: event.target.value ? Number(event.target.value) : null,
                })
              }
            />
          </label>
          <label>
            Package unit
            <input
              value={draft.packageSizeUnit ?? ''}
              onChange={(event) =>
                setDraft({ ...draft, packageSizeUnit: event.target.value || null })
              }
              placeholder="oz"
            />
          </label>
          <label>
            Aisle
            <input
              value={draft.aisle ?? ''}
              onChange={(event) => setDraft({ ...draft, aisle: event.target.value || null })}
              placeholder="Dairy"
            />
          </label>
        </div>
        <div className="serving-heading">
          <strong>Nutrition per serving</strong>
          <span>
            <input
              type="number"
              min="0.0001"
              step="any"
              value={draft.servingValue}
              onChange={(event) => setDraft({ ...draft, servingValue: Number(event.target.value) })}
              aria-label="Serving amount"
            />
            <input
              value={draft.servingUnit}
              onChange={(event) => setDraft({ ...draft, servingUnit: event.target.value })}
              aria-label="Serving unit"
            />
          </span>
        </div>
        <MacroInputs
          value={draft.nutritionPerServing}
          onChange={(nutritionPerServing, changedKey) => {
            setDraft({
              ...draft,
              nutritionPerServing,
              manualOverride: true,
            });
            setUnresolvedFields((fields) => fields.filter((field) => field !== changedKey));
          }}
        />
        <label className="ocr-label-button">
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(event) => event.target.files?.[0] && void runOcr(event.target.files[0])}
          />
          <Camera size={17} /> Prefill from nutrition-label photo
        </label>
        {ocrProgress != null && (
          <div className="ocr-progress">
            <span style={{ width: `${Math.max(4, ocrProgress * 100)}%` }} />
          </div>
        )}
        {reviewMessage && (
          <p className="review-callout">
            <Sparkles size={15} /> {reviewMessage}
          </p>
        )}
        {lookup.error && <p className="form-error">{lookup.error.message}</p>}
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={draft.makeDefault}
            onChange={(event) => setDraft({ ...draft, makeDefault: event.target.checked })}
          />
          <span>
            <Check size={14} /> Use as this ingredient’s default product
          </span>
        </label>
        {save.error && <p className="form-error">{save.error.message}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary-button"
            disabled={
              save.isPending || !draft.name || !draft.servingValue || unresolvedFields.length > 0
            }
          >
            {save.isPending ? 'Saving…' : 'Save reviewed product'}
          </button>
        </div>
      </form>
      {showScanner && (
        <BarcodeScanner onDetected={setBarcodeAndLookup} onClose={() => setShowScanner(false)} />
      )}
    </DialogShell>
  );
}

function NullableMacroInputs({
  value,
  onChange,
}: {
  value: IngredientInput['nutritionPer100g'];
  onChange(value: IngredientInput['nutritionPer100g']): void;
}) {
  return (
    <div className="macro-input-grid">
      {(['calories', 'proteinGrams', 'carbohydrateGrams', 'fatGrams'] as const).map((key) => (
        <label key={key}>
          {macroLabel(key)}
          <input
            type="number"
            min="0"
            step="any"
            value={value[key] ?? ''}
            onChange={(event) =>
              onChange({
                ...value,
                [key]: event.target.value === '' ? null : Number(event.target.value),
              })
            }
          />
        </label>
      ))}
    </div>
  );
}

function MacroInputs({
  value,
  onChange,
}: {
  value: ProductInput['nutritionPerServing'];
  onChange(
    value: ProductInput['nutritionPerServing'],
    changedKey: keyof ProductInput['nutritionPerServing'],
  ): void;
}) {
  return (
    <div className="macro-input-grid">
      {(['calories', 'proteinGrams', 'carbohydrateGrams', 'fatGrams'] as const).map((key) => (
        <label key={key}>
          {macroLabel(key)}
          <input
            required
            type="number"
            min="0"
            step="any"
            value={value[key]}
            onChange={(event) => onChange({ ...value, [key]: Number(event.target.value) }, key)}
          />
        </label>
      ))}
    </div>
  );
}

function DetailMacro({
  label,
  value,
  suffix = '',
}: {
  label: string;
  value: number | null;
  suffix?: string;
}) {
  return (
    <span>
      <strong>{value == null ? '—' : `${Math.round(value)}${suffix}`}</strong>
      <small>{label}</small>
    </span>
  );
}

function DialogShell({
  title,
  kicker,
  onClose,
  children,
  nested = false,
}: {
  title: string;
  kicker: string;
  onClose(): void;
  children: ReactNode;
  nested?: boolean;
}) {
  return (
    <div
      className={nested ? 'dialog-backdrop nested-dialog' : 'dialog-backdrop'}
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="dialog ingredient-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <button className="dialog-close" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>
        <p className="kicker">{kicker}</p>
        <h2>{title}</h2>
        {children}
      </section>
    </div>
  );
}

function macroLabel(key: string) {
  return (
    {
      calories: 'Calories',
      proteinGrams: 'Protein (g)',
      carbohydrateGrams: 'Carbs (g)',
      fatGrams: 'Fat (g)',
    } as Record<string, string>
  )[key];
}

function titleCase(value: string) {
  return value.toLocaleLowerCase().replace(/\b\w/g, (letter) => letter.toLocaleUpperCase());
}
