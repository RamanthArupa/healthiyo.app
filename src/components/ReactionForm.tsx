import { useState } from 'react';
import BackButton from './BackButton';
import { useBackLayer } from '../lib/useBackLayer';
import {
  REACTION_KINDS,
  REACTION_KIND_LABELS,
  applyTriggerChoice,
  parseHomemadeIngredients,
  patternCandidates,
  routingFor,
  type PatternCandidate,
  type ReactionKind,
  type ReactionRecord,
  type RoutingResult,
  type TriggerChoice,
} from '../../shared/reactions';
import type { ProfileRow } from '../lib/profiles';
import { updateProfile } from '../lib/profiles';
import { createReaction, type ReactionDraft } from '../lib/reactions';

interface Props {
  profiles: ProfileRow[];
  reactions: ReactionRecord[];
  draft: ReactionDraft;
  onCancel: () => void;
  onSaved: () => void;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function ReactionForm({ profiles, reactions, draft, onCancel, onSaved }: Props) {
  const [profileId, setProfileId] = useState(draft.profileId ?? profiles[0]?.id ?? '');
  const [foodName, setFoodName] = useState(draft.foodName);
  const [kinds, setKinds] = useState<ReactionKind[]>([]);
  const [hoursAfter, setHoursAfter] = useState('');
  const [occurredOn, setOccurredOn] = useState(draft.occurredOn ?? today());
  const [note, setNote] = useState('');
  const [homemadeText, setHomemadeText] = useState((draft.ingredients ?? []).join(', '));
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(draft.labelIngredients ?? []));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [routing, setRouting] = useState<RoutingResult | null>(null);
  const [patterns, setPatterns] = useState<PatternCandidate[]>([]);
  const [handled, setHandled] = useState<Set<string>>(new Set());

  const profile = profiles.find((p) => p.id === profileId) ?? null;
  const close = useBackLayer({
    id: 'reaction-form',
    kind: 'screen',
    active: true,
    onClose: onCancel,
    isDirty: () =>
      kinds.length > 0 ||
      note.trim() !== '' ||
      hoursAfter.trim() !== '' ||
      homemadeText !== (draft.ingredients ?? []).join(', ') ||
      ticked.size !== (draft.labelIngredients ?? []).length,
  });

  const toggleKind = (k: ReactionKind) =>
    setKinds((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  const toggleIngredient = (ing: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(ing)) next.delete(ing);
      else next.add(ing);
      return next;
    });

  const save = async () => {
    if (!profileId) {
      setError('Choose who had the reaction.');
      return;
    }
    if (!foodName.trim()) {
      setError('Type the name of the dish.');
      return;
    }
    if (kinds.length === 0) {
      setError('Choose at least one reaction.');
      return;
    }
    const hours = hoursAfter.trim() === '' ? null : Number(hoursAfter);
    if (hours !== null && (!Number.isFinite(hours) || hours < 0)) {
      setError('Hours after eating must be a number of 0 or more.');
      return;
    }
    const ingredients =
      draft.source === 'scan' ? [...ticked] : parseHomemadeIngredients(homemadeText);
    if (ingredients.length === 0) {
      setError(draft.source === 'scan' ? 'Tick the ingredients you want to record.' : 'Type the ingredients.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const before = reactions.filter((r) => r.profileId === profileId).length;
      await createReaction({
        profileId,
        foodName: foodName.trim(),
        source: draft.source,
        barcode: draft.barcode ?? null,
        ingredients,
        kinds,
        hoursAfter: hours,
        occurredOn,
        note: note.trim() || null,
      });
      setRouting(routingFor(kinds, hours, before + 1));

      const fake: ReactionRecord = {
        id: `new-${Date.now()}`,
        profileId,
        foodName: foodName.trim(),
        source: draft.source,
        ingredients,
        kinds,
        hoursAfter: hours,
        occurredOn,
      };
      const all = [...reactions, fake];
      const existing = new Set(profile?.data.triggerFoods.map((t) => t.food.toLowerCase()) ?? []);
      setPatterns(
        patternCandidates(all.filter((r) => r.profileId === profileId)).filter((p) => !existing.has(p.ingredient)),
      );
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const choose = async (ingredient: string, choice: TriggerChoice) => {
    if (!profile) return;
    try {
      if (choice !== 'not_now') {
        const nextData = applyTriggerChoice(profile.data, ingredient, choice);
        await updateProfile(profile.id, profile.label, nextData);
        onSaved();
      }
      setHandled((prev) => new Set(prev).add(ingredient));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="sheet">
      <div className="sheet-head">
        <BackButton onClick={saved ? onCancel : close} />
        <span className="step-count">{saved ? 'Saved' : 'Flag a reaction'}</span>
        {!saved && (
          <button type="button" className="link-btn" onClick={close} disabled={saving}>
            Cancel
          </button>
        )}
      </div>

      {saved ? (
        <h2>{foodName.trim()}</h2>
      ) : draft.source === 'homemade' ? (
        <>
          <label className="field-label" htmlFor="dish-name">
            Dish name
          </label>
          <input
            id="dish-name"
            value={foodName}
            maxLength={80}
            placeholder="e.g. Porridge"
            onChange={(e) => setFoodName(e.target.value)}
          />
        </>
      ) : (
        <h2>{foodName}</h2>
      )}

      {!saved ? (
        <>
          <label className="field-label" htmlFor="reaction-profile">
            Who had the reaction?
          </label>
          <select id="reaction-profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <p className="field-label">What happened?</p>
          <div className="chips">
            {REACTION_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                className={`chip-btn${kinds.includes(k) ? ' selected' : ''}`}
                aria-pressed={kinds.includes(k)}
                onClick={() => toggleKind(k)}
              >
                {REACTION_KIND_LABELS[k]}
              </button>
            ))}
          </div>

          <div className="two-col">
            <div>
              <label className="field-label" htmlFor="hours-after">
                Hours after eating (roughly)
              </label>
              <input
                id="hours-after"
                type="number"
                min="0"
                step="0.5"
                inputMode="decimal"
                value={hoursAfter}
                onChange={(e) => setHoursAfter(e.target.value)}
                placeholder="e.g. 2"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="occurred-on">
                When
              </label>
              <input id="occurred-on" type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
            </div>
          </div>

          <p className="field-label">Ingredients</p>
          {draft.source === 'scan' ? (
            (draft.labelIngredients ?? []).length > 0 ? (
              <div className="chips">
                {(draft.labelIngredients ?? []).map((ing) => (
                  <button
                    key={ing}
                    type="button"
                    className={`chip-btn${ticked.has(ing) ? ' selected' : ''}`}
                    aria-pressed={ticked.has(ing)}
                    onClick={() => toggleIngredient(ing)}
                  >
                    {ing}
                  </button>
                ))}
              </div>
            ) : (
              <p className="hint">This product has no label ingredient list.</p>
            )
          ) : (
            <>
              <textarea
                rows={2}
                value={homemadeText}
                placeholder="e.g. tomatoes, basil and mozzarella"
                onChange={(e) => setHomemadeText(e.target.value)}
              />
              <p className="hint">Separate ingredients with commas or “and”.</p>
            </>
          )}

          <label className="field-label" htmlFor="reaction-note">
            Note (optional)
          </label>
          <textarea id="reaction-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />

          {error && <p className="error" role="alert">{error}</p>}

          <div className="nav-row">
            <button type="button" className="secondary" onClick={close} disabled={saving}>
              Cancel
            </button>
            <button type="button" onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving…' : 'Save reaction'}
            </button>
          </div>
        </>
      ) : (
        <>
          {routing && routing.level !== 'none' && (
            <div className={`routing-box routing-${routing.level}`} role="alert">
              <strong>{routing.level === 'emergency' ? 'Emergency' : 'See a doctor'}</strong>
              <p>{routing.message}</p>
            </div>
          )}

          {patterns.length > 0 && (
            <div className="card">
              <p className="field-label">Pattern spotted</p>
              {patterns.map((p) =>
                handled.has(p.ingredient) ? (
                  <p key={p.ingredient} className="hint">
                    {p.ingredient}: noted.
                  </p>
                ) : (
                  <div key={p.ingredient} className="pattern-box">
                    <p>
                      <strong>{p.ingredient}</strong> appears in {p.count} flagged foods for {profile?.label}:{' '}
                      {p.foodNames.join(', ')}.
                    </p>
                    {profile?.data.conditions.includes('eczema') ? (
                      <>
                        <p className="hint">Add it to {profile.label}'s trigger list?</p>
                        <div className="chips">
                          <button type="button" className="secondary" onClick={() => void choose(p.ingredient, 'suspected')}>
                            Suspected (amber)
                          </button>
                          <button type="button" className="secondary" onClick={() => void choose(p.ingredient, 'confirmed')}>
                            Confirmed by doctor or test (red)
                          </button>
                          <button type="button" className="link-btn" onClick={() => void choose(p.ingredient, 'not_now')}>
                            Not now
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="hint">Trigger foods are only collected for eczema profiles.</p>
                    )}
                  </div>
                ),
              )}
            </div>
          )}

          <p className="hint">Reaction saved.</p>
          <div className="nav-row">
            <span />
            <button type="button" onClick={onCancel}>
              Done
            </button>
          </div>
        </>
      )}
    </div>
  );
}
