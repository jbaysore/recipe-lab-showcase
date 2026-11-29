import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  ChefHat,
  Clock3,
  FileInput,
  FlaskConical,
  History,
  Layers3,
  Link2,
  ListChecks,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Tags,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import {
  calculateRecipeTiming,
  parseIngredientList,
  parseInstructions,
  validateRecipeDraft,
  type ImportPreview,
  type IngredientRecord,
  type RecipeDraft,
  type RecipeIngredientDraft,
  type VariantInput,
  type VariantRecord,
} from '@recipe-lab/shared';
import { api } from './api';
import { apiUrl, appPath } from './base-path';
import { ShareControls } from './public-share';

export function RecipeEditor({
  recipeId,
  initialVariantId = null,
  onBack,
}: {
  recipeId: string;
  initialVariantId?: string | null;
  onBack(): void;
}) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ['recipe-detail', recipeId],
    queryFn: () => api.recipe(recipeId),
  });
  const ingredients = useQuery({
    queryKey: ['ingredients', ''],
    queryFn: () => api.ingredients(''),
  });
  const [draft, setDraft] = useState<RecipeDraft | null>(null);
  const [loadedRevision, setLoadedRevision] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [autosaveState, setAutosaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [ingredientPaste, setIngredientPaste] = useState('');
  const [instructionPaste, setInstructionPaste] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [showVariant, setShowVariant] = useState(false);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(initialVariantId);
  const saveSequence = useRef(0);

  useEffect(() => {
    if (detail.data && detail.data.currentRevision.id !== loadedRevision) {
      setDraft(detail.data.draft);
      setLoadedRevision(detail.data.currentRevision.id);
      setDirty(false);
      setAutosaveState('saved');
    }
  }, [detail.data, loadedRevision]);

  useEffect(() => {
    if (
      initialVariantId &&
      detail.data?.variants.some((variant) => variant.id === initialVariantId)
    ) {
      setSelectedVariantId(initialVariantId);
      setShowVariant(true);
    }
  }, [detail.data?.variants, initialVariantId]);

  useEffect(() => {
    if (!dirty || !draft) return;
    const sequence = ++saveSequence.current;
    setAutosaveState('saving');
    const timeout = window.setTimeout(() => {
      void api
        .saveRecipeDraft(recipeId, draft)
        .then(() => {
          if (sequence === saveSequence.current) {
            setDirty(false);
            setAutosaveState('saved');
          }
        })
        .catch(() => sequence === saveSequence.current && setAutosaveState('error'));
    }, 800);
    return () => window.clearTimeout(timeout);
  }, [dirty, draft, recipeId]);

  const saveRevision = useMutation({
    mutationFn: () => api.saveRecipeRevision(recipeId, draft!),
    onSuccess: async (result) => {
      queryClient.setQueryData(['recipe-detail', recipeId], result);
      await queryClient.invalidateQueries({ queryKey: ['recipes'] });
      setLoadedRevision(result.currentRevision.id);
      setDraft(result.draft);
      setDirty(false);
      setAutosaveState('saved');
    },
  });
  const restoreRevision = useMutation({
    mutationFn: (revisionId: string) => api.restoreRecipeRevision(recipeId, revisionId),
    onSuccess: async (result) => {
      queryClient.setQueryData(['recipe-detail', recipeId], result);
      await queryClient.invalidateQueries({ queryKey: ['recipes'] });
      setLoadedRevision(result.currentRevision.id);
      setDraft(result.draft);
    },
  });

  const edit = (change: (current: RecipeDraft) => RecipeDraft) => {
    setDraft((current) => (current ? change(current) : current));
    setDirty(true);
  };
  const validation = useMemo(() => (draft ? validateRecipeDraft(draft) : []), [draft]);

  if (detail.isPending || !draft) return <EditorLoader />;
  if (detail.isError)
    return (
      <div className="page editor-error">
        <button className="drawer-back" onClick={onBack}>
          <ArrowLeft size={18} /> Catalog
        </button>
        <h1>Recipe unavailable</h1>
        <p>{detail.error.message}</p>
      </div>
    );

  const timing = calculateRecipeTiming(draft.steps);
  const addParsedIngredients = () => {
    const parsed = parseIngredientList(ingredientPaste);
    if (!parsed.length) return;
    edit((current) => ({ ...current, sections: [...current.sections, ...parsed] }));
    setIngredientPaste('');
  };
  const addParsedInstructions = () => {
    const parsed = parseInstructions(instructionPaste);
    if (!parsed.length) return;
    edit((current) => ({ ...current, steps: [...current.steps, ...parsed] }));
    setInstructionPaste('');
  };

  return (
    <div className="recipe-editor-page">
      <header className="editor-header">
        <button className="drawer-back" onClick={onBack}>
          <ArrowLeft size={18} /> Catalog
        </button>
        <div className="editor-title-copy">
          <p className="kicker">Revision {detail.data.currentRevision.revisionNumber}</p>
          <h1>{draft.title}</h1>
          <span className={`autosave-state ${autosaveState}`}>
            {autosaveState === 'saving'
              ? 'Saving draft…'
              : autosaveState === 'error'
                ? 'Draft save failed'
                : dirty
                  ? 'Waiting to autosave'
                  : 'Draft saved'}
          </span>
        </div>
        <div className="editor-header-actions">
          {draft.ready && (
            <>
              <button
                className="secondary-button"
                onClick={() => {
                  const path = selectedVariantId
                    ? `/recipes/${recipeId}/prepare?variant=${selectedVariantId}`
                    : `/recipes/${recipeId}/prepare`;
                  window.history.pushState({}, '', path);
                  window.dispatchEvent(new PopStateEvent('popstate'));
                }}
              >
                <ListChecks size={17} /> Prepare
              </button>
              <button
                className="secondary-button"
                onClick={async () => {
                  await api.quickComplete({
                    recipeId,
                    variantId: selectedVariantId,
                    scale: 1,
                    photoMediaIds: [],
                    promotePhotoMediaIds: [],
                  });
                  window.history.pushState({}, '', `/history?recipe=${recipeId}`);
                  window.dispatchEvent(new PopStateEvent('popstate'));
                }}
              >
                <Check size={17} /> Quick complete
              </button>
            </>
          )}
          <button className="secondary-button" onClick={() => setShowImport(true)}>
            <FileInput size={17} /> Import
          </button>
          <button
            className="primary-button"
            onClick={() => saveRevision.mutate()}
            disabled={saveRevision.isPending || autosaveState === 'saving'}
          >
            <Save size={17} /> {saveRevision.isPending ? 'Saving…' : 'Save revision'}
          </button>
        </div>
      </header>

      {saveRevision.error && <p className="editor-global-error">{saveRevision.error.message}</p>}
      <div className="editor-layout">
        <main className="editor-main">
          <EditorSection icon={<ChefHat size={18} />} title="Recipe essentials" eyebrow="Identity">
            <div className="editor-field-grid two">
              <label>
                Title
                <input
                  value={draft.title}
                  onChange={(event) => edit((value) => ({ ...value, title: event.target.value }))}
                />
              </label>
              <label>
                Yield label
                <input
                  value={draft.yieldLabel}
                  onChange={(event) =>
                    edit((value) => ({ ...value, yieldLabel: event.target.value }))
                  }
                />
              </label>
            </div>
            <label>
              Description and notes
              <textarea
                rows={3}
                value={draft.description}
                onChange={(event) =>
                  edit((value) => ({ ...value, description: event.target.value }))
                }
              />
            </label>
            <div className="editor-field-grid three">
              <NumberField
                label="Structured yield"
                value={draft.yieldAmount}
                onChange={(yieldAmount) => edit((value) => ({ ...value, yieldAmount }))}
              />
              <label>
                Yield unit
                <input
                  value={draft.yieldUnit ?? ''}
                  onChange={(event) =>
                    edit((value) => ({ ...value, yieldUnit: event.target.value || null }))
                  }
                  placeholder="cookies, cups, loaves"
                />
              </label>
              <NumberField
                label="Servings"
                value={draft.servings}
                onChange={(servings) => edit((value) => ({ ...value, servings }))}
              />
            </div>
            <div className="editor-field-grid two">
              <label>
                Source name
                <input
                  value={draft.sourceName ?? ''}
                  onChange={(event) =>
                    edit((value) => ({ ...value, sourceName: event.target.value || null }))
                  }
                />
              </label>
              <label>
                Source URL
                <input
                  type="url"
                  value={draft.sourceUrl ?? ''}
                  onChange={(event) =>
                    edit((value) => ({ ...value, sourceUrl: event.target.value || null }))
                  }
                />
              </label>
            </div>
            <label>
              Tags
              <input
                value={draft.tags.join(', ')}
                onChange={(event) =>
                  edit((value) => ({
                    ...value,
                    tags: event.target.value
                      .split(',')
                      .map((tag) => tag.trim())
                      .filter(Boolean),
                  }))
                }
                placeholder="weeknight, vegetarian, favorite"
              />
            </label>
          </EditorSection>

          <EditorSection
            icon={<FlaskConical size={18} />}
            title="Ingredients"
            eyebrow="Grouped and structured"
          >
            <ReviewPaste
              value={ingredientPaste}
              onChange={setIngredientPaste}
              onApply={addParsedIngredients}
              placeholder={'[Sauce]\n2 tbsp olive oil\n1 onion, diced'}
              button="Parse ingredient list"
              note="Parsing is conservative. Review names, quantities, units, and library matches below."
            />
            {draft.sections.map((section, sectionIndex) => (
              <div className="authoring-section" key={section.id}>
                <div className="authoring-section-head">
                  <input
                    value={section.name}
                    onChange={(event) =>
                      edit((value) => ({
                        ...value,
                        sections: value.sections.map((item) =>
                          item.id === section.id ? { ...item, name: event.target.value } : item,
                        ),
                      }))
                    }
                    placeholder={sectionIndex === 0 ? 'Main ingredients' : 'Section name'}
                    aria-label="Ingredient section name"
                  />
                  <button
                    className="icon-text-button"
                    onClick={() =>
                      edit((value) => ({
                        ...value,
                        sections: value.sections.filter((item) => item.id !== section.id),
                      }))
                    }
                  >
                    <Trash2 size={15} /> Remove section
                  </button>
                </div>
                {section.ingredients.map((line) => (
                  <IngredientLine
                    key={line.id}
                    line={line}
                    ingredients={ingredients.data ?? []}
                    onChange={(updated) =>
                      edit((value) => ({
                        ...value,
                        sections: value.sections.map((item) =>
                          item.id === section.id
                            ? {
                                ...item,
                                ingredients: item.ingredients.map((candidate) =>
                                  candidate.id === line.id ? updated : candidate,
                                ),
                              }
                            : item,
                        ),
                      }))
                    }
                    onRemove={() =>
                      edit((value) => ({
                        ...value,
                        sections: value.sections.map((item) =>
                          item.id === section.id
                            ? {
                                ...item,
                                ingredients: item.ingredients.filter(
                                  (candidate) => candidate.id !== line.id,
                                ),
                              }
                            : item,
                        ),
                      }))
                    }
                  />
                ))}
                <button
                  className="text-add"
                  onClick={() =>
                    edit((value) => ({
                      ...value,
                      sections: value.sections.map((item) =>
                        item.id === section.id
                          ? { ...item, ingredients: [...item.ingredients, blankIngredient()] }
                          : item,
                      ),
                    }))
                  }
                >
                  <Plus size={15} /> Add ingredient row
                </button>
              </div>
            ))}
            <button
              className="secondary-button"
              onClick={() =>
                edit((value) => ({
                  ...value,
                  sections: [
                    ...value.sections,
                    { id: crypto.randomUUID(), name: '', ingredients: [] },
                  ],
                }))
              }
            >
              <Plus size={16} /> Add section
            </button>
          </EditorSection>

          <EditorSection icon={<Utensils size={18} />} title="Equipment" eyebrow="Recipe-specific">
            <div className="equipment-editor-list">
              {draft.equipment.map((item) => (
                <div className="editor-row three-plus" key={item.id}>
                  <input
                    value={item.name}
                    onChange={(event) =>
                      edit((value) => ({
                        ...value,
                        equipment: value.equipment.map((candidate) =>
                          candidate.id === item.id
                            ? { ...candidate, name: event.target.value }
                            : candidate,
                        ),
                      }))
                    }
                    placeholder="Dutch oven"
                  />
                  <input
                    value={item.sizeOrCapacity ?? ''}
                    onChange={(event) =>
                      edit((value) => ({
                        ...value,
                        equipment: value.equipment.map((candidate) =>
                          candidate.id === item.id
                            ? { ...candidate, sizeOrCapacity: event.target.value || null }
                            : candidate,
                        ),
                      }))
                    }
                    placeholder="5 quart"
                  />
                  <input
                    value={item.alternatives ?? ''}
                    onChange={(event) =>
                      edit((value) => ({
                        ...value,
                        equipment: value.equipment.map((candidate) =>
                          candidate.id === item.id
                            ? { ...candidate, alternatives: event.target.value || null }
                            : candidate,
                        ),
                      }))
                    }
                    placeholder="Heavy pot"
                  />
                  <button
                    className="icon-button"
                    onClick={() =>
                      edit((value) => ({
                        ...value,
                        equipment: value.equipment.filter((candidate) => candidate.id !== item.id),
                      }))
                    }
                    aria-label="Remove equipment"
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
            </div>
            <button
              className="text-add"
              onClick={() =>
                edit((value) => ({
                  ...value,
                  equipment: [
                    ...value.equipment,
                    {
                      id: crypto.randomUUID(),
                      name: 'New equipment',
                      sizeOrCapacity: null,
                      alternatives: null,
                    },
                  ],
                }))
              }
            >
              <Plus size={15} /> Add equipment
            </button>
          </EditorSection>

          <EditorSection
            icon={<ListChecks size={18} />}
            title="Instructions"
            eyebrow="Timing and dependencies"
          >
            <ReviewPaste
              value={instructionPaste}
              onChange={setInstructionPaste}
              onApply={addParsedInstructions}
              placeholder={'1. Heat oven to 350°F.\n2. Bake for 30 minutes.'}
              button="Parse instructions"
              note="Detected times and temperatures are only prefills. Confirm activity type and dependencies."
            />
            <div className="step-editor-list">
              {draft.steps.map((step, index) => (
                <div className="step-editor" key={step.id}>
                  <span className="step-number">{index + 1}</span>
                  <div className="step-editor-fields">
                    <textarea
                      rows={3}
                      value={step.body}
                      onChange={(event) =>
                        edit((value) => ({
                          ...value,
                          steps: value.steps.map((candidate) =>
                            candidate.id === step.id
                              ? { ...candidate, body: event.target.value }
                              : candidate,
                          ),
                        }))
                      }
                    />
                    <div className="step-meta-grid">
                      <label>
                        Minutes
                        <input
                          type="number"
                          min="0"
                          value={step.durationSeconds == null ? '' : step.durationSeconds / 60}
                          onChange={(event) =>
                            edit((value) => ({
                              ...value,
                              steps: value.steps.map((candidate) =>
                                candidate.id === step.id
                                  ? {
                                      ...candidate,
                                      durationSeconds: event.target.value
                                        ? Math.round(Number(event.target.value) * 60)
                                        : null,
                                    }
                                  : candidate,
                              ),
                            }))
                          }
                        />
                      </label>
                      <label>
                        Activity
                        <select
                          value={step.activityType ?? ''}
                          onChange={(event) =>
                            edit((value) => ({
                              ...value,
                              steps: value.steps.map((candidate) =>
                                candidate.id === step.id
                                  ? {
                                      ...candidate,
                                      activityType: (event.target.value || null) as
                                        'active' | 'hands_off' | null,
                                    }
                                  : candidate,
                              ),
                            }))
                          }
                        >
                          <option value="">Review</option>
                          <option value="active">Active</option>
                          <option value="hands_off">Hands-off</option>
                        </select>
                      </label>
                      <label>
                        Starts after
                        <select
                          value={step.dependsOnStepIds[0] ?? ''}
                          onChange={(event) =>
                            edit((value) => ({
                              ...value,
                              steps: value.steps.map((candidate) =>
                                candidate.id === step.id
                                  ? {
                                      ...candidate,
                                      dependsOnStepIds: event.target.value
                                        ? [event.target.value]
                                        : [],
                                    }
                                  : candidate,
                              ),
                            }))
                          }
                        >
                          <option value="">Previous step</option>
                          {draft.steps.slice(0, index).map((candidate, dependencyIndex) => (
                            <option value={candidate.id} key={candidate.id}>
                              Step {dependencyIndex + 1}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Uses ingredient
                        <select
                          value={step.ingredientAllocations[0]?.ingredientLineId ?? ''}
                          onChange={(event) =>
                            edit((value) => ({
                              ...value,
                              steps: value.steps.map((candidate) =>
                                candidate.id === step.id
                                  ? {
                                      ...candidate,
                                      ingredientAllocations: event.target.value
                                        ? [
                                            {
                                              ingredientLineId: event.target.value,
                                              quantity: null,
                                              unit: null,
                                            },
                                          ]
                                        : [],
                                    }
                                  : candidate,
                              ),
                            }))
                          }
                        >
                          <option value="">None linked</option>
                          {draft.sections
                            .flatMap((section) => section.ingredients)
                            .map((line) => (
                              <option value={line.id} key={line.id}>
                                {line.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Allocated amount
                        <input
                          type="number"
                          min="0"
                          step="any"
                          disabled={!step.ingredientAllocations[0]}
                          value={step.ingredientAllocations[0]?.quantity ?? ''}
                          onChange={(event) =>
                            edit((value) => ({
                              ...value,
                              steps: value.steps.map((candidate) =>
                                candidate.id === step.id && candidate.ingredientAllocations[0]
                                  ? {
                                      ...candidate,
                                      ingredientAllocations: [
                                        {
                                          ...candidate.ingredientAllocations[0],
                                          quantity: event.target.value
                                            ? Number(event.target.value)
                                            : null,
                                        },
                                      ],
                                    }
                                  : candidate,
                              ),
                            }))
                          }
                        />
                      </label>
                      <label>
                        Allocation unit
                        <input
                          disabled={!step.ingredientAllocations[0]}
                          value={step.ingredientAllocations[0]?.unit ?? ''}
                          onChange={(event) =>
                            edit((value) => ({
                              ...value,
                              steps: value.steps.map((candidate) =>
                                candidate.id === step.id && candidate.ingredientAllocations[0]
                                  ? {
                                      ...candidate,
                                      ingredientAllocations: [
                                        {
                                          ...candidate.ingredientAllocations[0],
                                          unit: event.target.value || null,
                                        },
                                      ],
                                    }
                                  : candidate,
                              ),
                            }))
                          }
                        />
                      </label>
                    </div>
                  </div>
                  <button
                    className="icon-button"
                    onClick={() =>
                      edit((value) => ({
                        ...value,
                        steps: value.steps.filter((candidate) => candidate.id !== step.id),
                      }))
                    }
                    aria-label="Remove step"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
            <button
              className="text-add"
              onClick={() => edit((value) => ({ ...value, steps: [...value.steps, blankStep()] }))}
            >
              <Plus size={15} /> Add instruction
            </button>
          </EditorSection>

          <EditorSection
            icon={<Clock3 size={18} />}
            title="Overlap notes"
            eyebrow={`${Math.ceil(timing.totalSeconds / 60)} min estimated total`}
          >
            <button
              className="secondary-button compact"
              onClick={() =>
                edit((value) => ({
                  ...value,
                  overlapComments: calculateRecipeTiming(value.steps).comments,
                }))
              }
            >
              <RefreshCw size={15} /> Regenerate deterministic notes
            </button>
            {draft.overlapComments.length === 0 && (
              <p className="section-empty">
                No safe overlap was inferred from the current timing and dependencies.
              </p>
            )}
            {draft.overlapComments.map((comment) => (
              <div className="overlap-editor" key={comment.id}>
                <Sparkles size={16} />
                <textarea
                  value={comment.comment}
                  onChange={(event) =>
                    edit((value) => ({
                      ...value,
                      overlapComments: value.overlapComments.map((item) =>
                        item.id === comment.id ? { ...item, comment: event.target.value } : item,
                      ),
                    }))
                  }
                />
                <button
                  className="icon-button"
                  onClick={() =>
                    edit((value) => ({
                      ...value,
                      overlapComments: value.overlapComments.filter(
                        (item) => item.id !== comment.id,
                      ),
                    }))
                  }
                  aria-label="Remove overlap note"
                >
                  <X size={15} />
                </button>
              </div>
            ))}
          </EditorSection>

          <EditorSection
            icon={<Layers3 size={18} />}
            title="Reusable components"
            eyebrow="Pinned revisions"
          >
            {draft.components.map((component) => (
              <div className="component-row" key={component.id}>
                <div>
                  <strong>{component.recipeTitle}</strong>
                  <small>Revision {component.revisionNumber}</small>
                </div>
                <span>
                  {component.requiredYield} {component.requiredYieldUnit}
                </span>
                <button
                  className="icon-button"
                  onClick={() =>
                    edit((value) => ({
                      ...value,
                      components: value.components.filter((item) => item.id !== component.id),
                    }))
                  }
                  aria-label="Remove component"
                >
                  <X size={16} />
                </button>
              </div>
            ))}
            <ComponentAdder
              options={detail.data.componentOptions}
              onAdd={(component) =>
                edit((value) => ({ ...value, components: [...value.components, component] }))
              }
            />
            {detail.data.componentUpdates.map((update) => (
              <div className="upgrade-callout" key={update.componentId}>
                <RefreshCw size={16} />
                <span>
                  {update.recipeTitle} has revision {update.currentRevisionNumber}; this recipe pins
                  revision {update.pinnedRevisionNumber}.
                </span>
                <button
                  className="text-button"
                  onClick={() =>
                    edit((value) => ({
                      ...value,
                      components: value.components.map((component) =>
                        component.id === update.componentId
                          ? {
                              ...component,
                              componentRevisionId: update.currentRevisionId,
                              revisionNumber: update.currentRevisionNumber,
                            }
                          : component,
                      ),
                    }))
                  }
                >
                  Upgrade explicitly
                </button>
              </div>
            ))}
          </EditorSection>

          <EditorSection
            icon={<Camera size={18} />}
            title="Gallery"
            eyebrow="Shared by base and variants"
          >
            <label className="photo-upload-button">
              <input
                type="file"
                accept="image/*"
                onChange={(event) =>
                  event.target.files?.[0] && void uploadPhoto(event.target.files[0], edit)
                }
              />
              <Camera size={17} /> Add recipe photo
            </label>
            <div className="editor-gallery">
              {draft.photoMediaIds.map((mediaId) => (
                <div
                  className={draft.coverMediaId === mediaId ? 'gallery-item cover' : 'gallery-item'}
                  key={mediaId}
                >
                  <img src={apiUrl(`/api/media/${mediaId}/thumbnail`)} alt="" />
                  <button
                    className="text-button"
                    onClick={() => edit((value) => ({ ...value, coverMediaId: mediaId }))}
                  >
                    {draft.coverMediaId === mediaId ? 'Cover' : 'Make cover'}
                  </button>
                  <button
                    className="icon-button"
                    onClick={() =>
                      edit((value) => ({
                        ...value,
                        photoMediaIds: value.photoMediaIds.filter((id) => id !== mediaId),
                        coverMediaId: value.coverMediaId === mediaId ? null : value.coverMediaId,
                      }))
                    }
                    aria-label="Remove photo"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          </EditorSection>
        </main>

        <aside className="editor-sidebar">
          <section className="editor-side-card readiness-card">
            <div className="side-card-title">
              <Check size={17} />
              <h2>Readiness</h2>
            </div>
            <label className="ready-toggle">
              <input
                type="checkbox"
                checked={draft.ready}
                onChange={(event) => edit((value) => ({ ...value, ready: event.target.checked }))}
              />
              <span>Mark recipe ready</span>
            </label>
            {validation.length === 0 ? (
              <p className="validation-clear">
                <Check size={15} /> No validation issues
              </p>
            ) : (
              <ul className="validation-list">
                {validation.map((issue, index) => (
                  <li className={issue.severity} key={`${issue.path}-${index}`}>
                    <AlertTriangle size={14} />
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
            <p className="side-note">
              Warnings stay advisory. Structural errors block marking the saved revision ready.
            </p>
          </section>

          <section className="editor-side-card">
            <div className="side-card-title">
              <Tags size={17} />
              <h2>Variants</h2>
            </div>
            {detail.data.variants.map((variant) => (
              <button
                className="variant-summary"
                key={variant.id}
                onClick={() => {
                  setSelectedVariantId(variant.id);
                  setShowVariant(true);
                }}
              >
                <span>
                  <strong>{variant.name}</strong>
                  <small>Based on revision {variant.baseRevisionNumber}</small>
                </span>
                {variant.hasConflicts ? (
                  <em>Review conflict</em>
                ) : variant.isDefault ? (
                  <em>Default</em>
                ) : null}
              </button>
            ))}
            <button
              className="secondary-button wide"
              onClick={() => {
                setSelectedVariantId(null);
                setShowVariant(true);
              }}
            >
              <Plus size={16} /> Add or edit variant
            </button>
          </section>

          <section className="editor-side-card">
            <div className="side-card-title">
              <History size={17} />
              <h2>Revision history</h2>
            </div>
            <div className="revision-list">
              {detail.data.revisions.map((revision) => (
                <div key={revision.id}>
                  <span>
                    <strong>Revision {revision.revisionNumber}</strong>
                    <small>{new Date(revision.createdAt).toLocaleString()}</small>
                  </span>
                  {revision.id === detail.data.currentRevision.id ? (
                    <em>Current</em>
                  ) : (
                    <button
                      className="text-button"
                      onClick={() => restoreRevision.mutate(revision.id)}
                    >
                      Restore as new
                    </button>
                  )}
                </div>
              ))}
            </div>
            <a className="secondary-button wide" href={appPath(`/history?recipe=${recipeId}`)}>
              Full cooking history
            </a>
            {draft.ready && (
              <ShareControls
                kind="recipe_snapshot"
                scopeId={recipeId}
                variantId={selectedVariantId}
              />
            )}
          </section>
        </aside>
      </div>

      {showImport && (
        <ImportDialog
          onClose={() => setShowImport(false)}
          onApply={(preview) => {
            setDraft(preview.draft);
            setDirty(true);
            setShowImport(false);
            if (preview.imageUrl) void attachImportedImage(preview.imageUrl, edit);
          }}
        />
      )}
      {showVariant && (
        <VariantDialog
          recipeId={recipeId}
          base={draft}
          variants={detail.data.variants}
          initialVariantId={selectedVariantId}
          onClose={() => setShowVariant(false)}
          onSaved={() => {
            setShowVariant(false);
            void detail.refetch();
          }}
        />
      )}
    </div>
  );
}

function EditorSection({
  icon,
  title,
  eyebrow,
  children,
}: {
  icon: ReactNode;
  title: string;
  eyebrow: string;
  children: ReactNode;
}) {
  return (
    <section className="editor-section">
      <div className="editor-section-heading">
        <span>{icon}</span>
        <div>
          <p>{eyebrow}</p>
          <h2>{title}</h2>
        </div>
      </div>
      <div className="editor-section-body">{children}</div>
    </section>
  );
}

function IngredientLine({
  line,
  ingredients,
  onChange,
  onRemove,
}: {
  line: RecipeIngredientDraft;
  ingredients: IngredientRecord[];
  onChange(line: RecipeIngredientDraft): void;
  onRemove(): void;
}) {
  const queryClient = useQueryClient();
  const products = useQuery({
    queryKey: ['products', line.ingredientId],
    queryFn: () => api.products(line.ingredientId!),
    enabled: Boolean(line.ingredientId),
  });
  const createGeneric = useMutation({
    mutationFn: () =>
      api.createIngredient({
        name: line.name,
        nutritionPer100g: {
          calories: null,
          proteinGrams: null,
          carbohydrateGrams: null,
          fatGrams: null,
        },
        dataSource: 'manual',
        sourceId: null,
      }),
    onSuccess: async (ingredient) => {
      onChange({ ...line, ingredientId: ingredient.id });
      await queryClient.invalidateQueries({ queryKey: ['ingredients'] });
    },
  });
  const saveAlias = useMutation({
    mutationFn: () => api.addIngredientAlias(line.ingredientId!, line.name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ingredients'] }),
  });
  return (
    <div className={line.ingredientId ? 'ingredient-editor-row resolved' : 'ingredient-editor-row'}>
      <input
        type="number"
        min="0"
        step="any"
        value={line.quantity ?? ''}
        onChange={(event) =>
          onChange({ ...line, quantity: event.target.value ? Number(event.target.value) : null })
        }
        placeholder="Qty"
        aria-label="Quantity"
      />
      <input
        value={line.unit ?? ''}
        onChange={(event) => onChange({ ...line, unit: event.target.value || null })}
        placeholder="Unit"
        aria-label="Unit"
      />
      <input
        value={line.name}
        onChange={(event) =>
          onChange({ ...line, name: event.target.value, rawText: event.target.value })
        }
        placeholder="Ingredient"
        aria-label="Ingredient name"
      />
      <input
        value={line.preparation ?? ''}
        onChange={(event) => onChange({ ...line, preparation: event.target.value || null })}
        placeholder="Preparation"
        aria-label="Preparation"
      />
      <select
        value={line.ingredientId ?? ''}
        onChange={(event) =>
          onChange({
            ...line,
            ingredientId: event.target.value || null,
            defaultProductId: null,
          })
        }
        aria-label="Ingredient library match"
      >
        <option value="">Needs library match</option>
        {ingredients.map((ingredient) => (
          <option value={ingredient.id} key={ingredient.id}>
            {ingredient.name}
          </option>
        ))}
      </select>
      <select
        value={line.defaultProductId ?? ''}
        onChange={(event) => onChange({ ...line, defaultProductId: event.target.value || null })}
        aria-label="Exact product"
        disabled={!line.ingredientId}
      >
        <option value="">Generic/default product</option>
        {products.data?.map((product) => (
          <option value={product.id} key={product.id}>
            {product.brand ? `${product.brand} ` : ''}
            {product.name}
          </option>
        ))}
      </select>
      {!line.ingredientId ? (
        <button
          className="line-resolution-button"
          onClick={() => createGeneric.mutate()}
          disabled={!line.name.trim() || createGeneric.isPending}
        >
          Create generic
        </button>
      ) : (
        <button
          className="line-resolution-button"
          onClick={() => saveAlias.mutate()}
          disabled={!line.name.trim() || saveAlias.isPending}
        >
          Save name as alias
        </button>
      )}
      <label className="mini-check">
        <input
          type="checkbox"
          checked={line.optional}
          onChange={(event) => onChange({ ...line, optional: event.target.checked })}
        />
        Optional
      </label>
      <label className="mini-check">
        <input
          type="checkbox"
          checked={line.toTaste}
          onChange={(event) => onChange({ ...line, toTaste: event.target.checked })}
        />
        To taste
      </label>
      <button className="icon-button" onClick={onRemove} aria-label="Remove ingredient">
        <X size={15} />
      </button>
    </div>
  );
}

function ReviewPaste({
  value,
  onChange,
  onApply,
  placeholder,
  button,
  note,
}: {
  value: string;
  onChange(value: string): void;
  onApply(): void;
  placeholder: string;
  button: string;
  note: string;
}) {
  return (
    <div className="review-paste">
      <textarea
        rows={4}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
      <div>
        <p>{note}</p>
        <button className="secondary-button" onClick={onApply} disabled={!value.trim()}>
          <Sparkles size={15} />
          {button}
        </button>
      </div>
    </div>
  );
}

function ComponentAdder({
  options,
  onAdd,
}: {
  options: Array<{
    recipeId: string;
    recipeTitle: string;
    revisionId: string;
    revisionNumber: number;
    yieldAmount: number | null;
    yieldUnit: string | null;
  }>;
  onAdd(component: RecipeDraft['components'][number]): void;
}) {
  const [selected, setSelected] = useState('');
  const [amount, setAmount] = useState('1');
  const option = options.find((item) => item.revisionId === selected);
  return (
    <div className="component-adder">
      <select value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Choose a recipe revision</option>
        {options.map((item) => (
          <option value={item.revisionId} key={item.revisionId}>
            {item.recipeTitle} · rev {item.revisionNumber}
          </option>
        ))}
      </select>
      <input
        type="number"
        min="0.01"
        step="any"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
      />
      <button
        className="secondary-button"
        disabled={!option || !Number(amount)}
        onClick={() =>
          option &&
          onAdd({
            id: crypto.randomUUID(),
            componentRecipeId: option.recipeId,
            componentRevisionId: option.revisionId,
            recipeTitle: option.recipeTitle,
            revisionNumber: option.revisionNumber,
            requiredYield: Number(amount),
            requiredYieldUnit: option.yieldUnit ?? 'batch',
          })
        }
      >
        <Plus size={15} />
        Pin component
      </button>
    </div>
  );
}

function ImportDialog({
  onClose,
  onApply,
}: {
  onClose(): void;
  onApply(preview: ImportPreview): void;
}) {
  const [url, setUrl] = useState('');
  const preview = useMutation({ mutationFn: () => api.previewRecipeImport(url) });
  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="dialog import-dialog" role="dialog" aria-modal="true">
        <button className="dialog-close" onClick={onClose}>
          <X size={20} />
        </button>
        <p className="kicker">Schema.org Recipe only</p>
        <h2>Import for review</h2>
        <p className="muted">
          Recipe Lab reads structured recipe data, stops if it is absent, and never treats imported
          fields as final.
        </p>
        <label>
          Recipe URL
          <input
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com/recipe"
          />
        </label>
        <button
          className="secondary-button"
          onClick={() => preview.mutate()}
          disabled={!url || preview.isPending}
        >
          <Link2 size={16} />
          {preview.isPending ? 'Reading…' : 'Preview structured data'}
        </button>
        {preview.error && <p className="form-error">{preview.error.message}</p>}
        {preview.data && (
          <div className="import-preview">
            <strong>{preview.data.draft.title}</strong>
            <span>
              {preview.data.draft.sections.flatMap((section) => section.ingredients).length}{' '}
              ingredients · {preview.data.draft.steps.length} steps
            </span>
            {preview.data.unmatchedIngredientLineIds.length > 0 && (
              <p>
                <AlertTriangle size={14} />
                {preview.data.unmatchedIngredientLineIds.length} ingredient matches need review.
              </p>
            )}
            {preview.data.duplicateCandidates.map((candidate) => (
              <p key={candidate.recipeId}>
                <AlertTriangle size={14} />
                Possible duplicate: {candidate.title} ({Math.round(candidate.confidence * 100)}%)
              </p>
            ))}
          </div>
        )}
        <div className="dialog-actions">
          <button className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary-button"
            disabled={!preview.data}
            onClick={() => preview.data && onApply(preview.data)}
          >
            Use as editable draft
          </button>
        </div>
      </section>
    </div>
  );
}

function VariantDialog({
  recipeId,
  base,
  variants,
  initialVariantId,
  onClose,
  onSaved,
}: {
  recipeId: string;
  base: RecipeDraft;
  variants: VariantRecord[];
  initialVariantId: string | null;
  onClose(): void;
  onSaved(): void;
}) {
  const [selectedId, setSelectedId] = useState(initialVariantId ?? '');
  const selected = variants.find((variant) => variant.id === selectedId);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [yieldLabel, setYieldLabel] = useState('');
  const [ingredientOverride, setIngredientOverride] = useState('');
  const [instructionOverride, setInstructionOverride] = useState('');
  const [tags, setTags] = useState('');
  const [coverMediaId, setCoverMediaId] = useState<string | null>(null);
  const [favorite, setFavorite] = useState(false);
  const [archived, setArchived] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  useEffect(() => {
    setName(selected?.name ?? '');
    setTitle(String(selected?.overrides.find((item) => item.fieldPath === 'title')?.value ?? ''));
    setDescription(
      String(selected?.overrides.find((item) => item.fieldPath === 'description')?.value ?? ''),
    );
    setYieldLabel(
      String(selected?.overrides.find((item) => item.fieldPath === 'yieldLabel')?.value ?? ''),
    );
    const sections = selected?.overrides.find((item) => item.fieldPath === 'sections')?.value as
      RecipeDraft['sections'] | undefined;
    const steps = selected?.overrides.find((item) => item.fieldPath === 'steps')?.value as
      RecipeDraft['steps'] | undefined;
    setIngredientOverride(
      sections
        ?.flatMap((section) => [
          section.name ? `[${section.name}]` : '',
          ...section.ingredients.map((line) => line.rawText),
        ])
        .filter(Boolean)
        .join('\n') ?? '',
    );
    setInstructionOverride(steps?.map((step) => step.body).join('\n') ?? '');
    setTags(selected?.tags.join(', ') ?? '');
    setCoverMediaId(selected?.coverMediaId ?? null);
    setFavorite(selected?.favorite ?? false);
    setArchived(selected?.archived ?? false);
    setIsDefault(selected?.isDefault ?? false);
  }, [selected]);
  const save = useMutation({
    mutationFn: () => {
      const input: VariantInput = {
        name,
        favorite,
        archived,
        isDefault,
        coverMediaId,
        tags: tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        overrides: [
          title ? { fieldPath: 'title' as const, value: title } : null,
          description ? { fieldPath: 'description' as const, value: description } : null,
          yieldLabel ? { fieldPath: 'yieldLabel' as const, value: yieldLabel } : null,
          ingredientOverride
            ? {
                fieldPath: 'sections' as const,
                value: parseIngredientList(ingredientOverride),
              }
            : null,
          instructionOverride
            ? { fieldPath: 'steps' as const, value: parseInstructions(instructionOverride) }
            : null,
        ].filter((item): item is NonNullable<typeof item> => item != null),
      };
      return selected ? api.updateVariant(selected.id, input) : api.createVariant(recipeId, input);
    },
    onSuccess: onSaved,
  });
  return (
    <div className="dialog-backdrop" role="presentation">
      <section className="dialog variant-dialog" role="dialog" aria-modal="true">
        <button className="dialog-close" onClick={onClose}>
          <X size={20} />
        </button>
        <p className="kicker">Compatible inheritance</p>
        <h2>Variant editor</h2>
        {variants.length > 0 && (
          <label>
            Edit existing
            <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
              <option value="">Create new variant</option>
              {variants.map((variant) => (
                <option value={variant.id} key={variant.id}>
                  {variant.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Spicy version"
          />
        </label>
        <div className="variant-base-note">
          Blank override fields continue inheriting from “{base.title}”.
        </div>
        <label>
          Title override
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={base.title}
          />
        </label>
        <label>
          Description override
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={base.description || 'Inherited description'}
          />
        </label>
        <label>
          Yield label override
          <input
            value={yieldLabel}
            onChange={(event) => setYieldLabel(event.target.value)}
            placeholder={base.yieldLabel}
          />
        </label>
        <label>
          Ingredient-list override
          <textarea
            rows={4}
            value={ingredientOverride}
            onChange={(event) => setIngredientOverride(event.target.value)}
            placeholder="Leave blank to inherit the base ingredient sections"
          />
        </label>
        <label>
          Instruction override
          <textarea
            rows={4}
            value={instructionOverride}
            onChange={(event) => setInstructionOverride(event.target.value)}
            placeholder="Leave blank to inherit the base instructions"
          />
        </label>
        {base.photoMediaIds.length > 0 && (
          <label>
            Variant cover
            <select
              value={coverMediaId ?? ''}
              onChange={(event) => setCoverMediaId(event.target.value || null)}
            >
              <option value="">Use base cover</option>
              {base.photoMediaIds.map((mediaId, index) => (
                <option value={mediaId} key={mediaId}>
                  Gallery photo {index + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Additional tags
          <input value={tags} onChange={(event) => setTags(event.target.value)} />
        </label>
        <div className="variant-checks">
          <label>
            <input
              type="checkbox"
              checked={favorite}
              onChange={(event) => setFavorite(event.target.checked)}
            />
            Favorite
          </label>
          <label>
            <input
              type="checkbox"
              checked={archived}
              onChange={(event) => setArchived(event.target.checked)}
            />
            Archived
          </label>
          <label>
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(event) => setIsDefault(event.target.checked)}
            />
            Default
          </label>
        </div>
        {selected?.hasConflicts && (
          <p className="review-callout">
            <AlertTriangle size={15} />
            The base value changed under an override. Saving confirms these override values against
            the current revision.
          </p>
        )}
        {save.error && <p className="form-error">{save.error.message}</p>}
        <div className="dialog-actions">
          <button className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary-button"
            disabled={!name.trim() || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'Saving…' : 'Save variant'}
          </button>
        </div>
      </section>
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange(value: number | null): void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min="0.01"
        step="any"
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
      />
    </label>
  );
}

function EditorLoader() {
  return (
    <div className="editor-loader">
      <span>
        <FlaskConical size={23} />
      </span>
      <p>Opening structured draft…</p>
    </div>
  );
}

function blankIngredient(): RecipeIngredientDraft {
  return {
    id: crypto.randomUUID(),
    rawText: 'New ingredient',
    name: 'New ingredient',
    ingredientId: null,
    quantity: null,
    unit: null,
    preparation: null,
    optional: false,
    toTaste: false,
    defaultProductId: null,
  };
}

function blankStep(): RecipeDraft['steps'][number] {
  return {
    id: crypto.randomUUID(),
    body: 'New instruction',
    durationSeconds: null,
    activityType: null,
    temperatureValue: null,
    temperatureUnit: null,
    dependsOnStepIds: [],
    ingredientAllocations: [],
  };
}

async function uploadPhoto(
  file: File,
  edit: (change: (draft: RecipeDraft) => RecipeDraft) => void,
) {
  const media = await api.uploadMedia(file);
  edit((draft) => ({
    ...draft,
    photoMediaIds: [...draft.photoMediaIds, media.id],
    photoProvenance: { ...draft.photoProvenance, [media.id]: 'authoring' },
    coverMediaId: draft.coverMediaId ?? media.id,
  }));
}

async function attachImportedImage(
  url: string,
  edit: (change: (draft: RecipeDraft) => RecipeDraft) => void,
) {
  try {
    const media = await api.copyImportImage(url);
    edit((draft) => ({
      ...draft,
      photoMediaIds: [...draft.photoMediaIds, media.id],
      photoProvenance: { ...draft.photoProvenance, [media.id]: 'import' },
      coverMediaId: draft.coverMediaId ?? media.id,
    }));
  } catch {
    // The structured draft remains usable when a remote image cannot be copied.
  }
}
