import { useState } from 'react';
import {
  AGE_BAND_LABELS,
  ALLERGY_LABELS,
  CONDITION_LABELS,
  DIET_LABELS,
  GOAL_LABELS,
} from '../../shared/profile';
import {
  REACTION_KIND_LABELS,
  applyTriggerChoice,
  patternCandidates,
  type ReactionRecord,
  type TriggerChoice,
} from '../../shared/reactions';
import { addDemoProfiles, deleteProfile, updateProfile, type ProfileRow } from '../lib/profiles';

interface Props {
  profiles: ProfileRow[];
  reactions: ReactionRecord[];
  onAdd: () => void;
  onEdit: (profile: ProfileRow) => void;
  onChanged: () => void;
  onLogHomemade: (profileId: string) => void;
  onVoiceSetup: () => void;
}

export default function Profiles({ profiles, reactions, onAdd, onEdit, onChanged, onLogHomemade, onVoiceSetup }: Props) {
  const [error, setError] = useState('');
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  const remove = async (profile: ProfileRow) => {
    if (!window.confirm(`Delete ${profile.label}? Their scans and reactions will be removed too.`)) return;
    try {
      await deleteProfile(profile.id);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const seedDemo = async () => {
    try {
      await addDemoProfiles();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const choose = async (profile: ProfileRow, ingredient: string, choice: TriggerChoice) => {
    try {
      if (choice === 'not_now') {
        setDismissed((prev) => new Set(prev).add(`${profile.id}:${ingredient}`));
      } else {
        const nextData = applyTriggerChoice(profile.data, ingredient, choice);
        await updateProfile(profile.id, profile.label, nextData);
        onChanged();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section>
      <div className="section-head">
        <h2>Profiles</h2>
        <div className="inline-row profiles-head-actions">
          <button type="button" className="secondary" onClick={onVoiceSetup}>
            Set up by voice
          </button>
          <button type="button" onClick={onAdd}>
            Add a profile
          </button>
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      {profiles.length === 0 && (
        <div className="card">
          <p>Each profile gets its own verdict on every scan.</p>
          <div className="inline-row">
            <button type="button" onClick={onAdd}>
              Add your first person
            </button>
            <button type="button" className="secondary" onClick={() => void seedDemo()}>
              Load demo profiles
            </button>
          </div>
          <p className="hint">Demo profiles are synthetic: Me (high blood pressure), Dad (diabetes), Son (age 4–6, eczema, milk trigger suspected).</p>
          <p className="hint">
            <a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of use</a>
          </p>
        </div>
      )}

      {profiles.map((p) => {
        const d = p.data;
        const profileReactions = reactions.filter((r) => r.profileId === p.id);
        const existing = new Set(d.triggerFoods.map((t) => t.food.toLowerCase()));
        const patterns = patternCandidates(profileReactions).filter(
          (c) => !existing.has(c.ingredient) && !dismissed.has(`${p.id}:${c.ingredient}`),
        );
        return (
          <article key={p.id} className="card">
            <div className="section-head">
              <h3>{p.label}</h3>
              <span className="pill">{AGE_BAND_LABELS[d.ageBand]}</span>
            </div>
            {d.conditions.length > 0 && (
              <p><strong>Conditions:</strong> {d.conditions.map((c) => CONDITION_LABELS[c]).join(', ')}{d.pregnant ? ', pregnant' : ''}</p>
            )}
            {d.allergies.length > 0 && (
              <p><strong>Allergies:</strong> {d.allergies.map((a) => ALLERGY_LABELS[a]).join(', ')}</p>
            )}
            {d.diets.length > 0 && (
              <p><strong>Diet:</strong> {d.diets.map((x) => DIET_LABELS[x]).join(', ')}</p>
            )}
            {d.goal !== 'none' && (
              <p><strong>Goal:</strong> {GOAL_LABELS[d.goal]}</p>
            )}

            {d.conditions.includes('eczema') && (
              <div className="sub-box">
                <p className="field-label">Eczema trigger list</p>
                {d.triggerFoods.length === 0 ? (
                  <p className="hint">No trigger foods yet.</p>
                ) : (
                  <ul className="plain-list">
                    {d.triggerFoods.map((t) => (
                      <li key={t.food}>
                        {t.food} — <span className={t.status === 'confirmed' ? 'text-red' : 'text-amber'}>{t.status}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {patterns.length > 0 && (
                  <div className="pattern-box">
                    <p className="field-label">Likely triggers</p>
                    {patterns.map((c) => (
                      <div key={c.ingredient} className="pattern-row">
                        <p>
                          <strong>{c.ingredient}</strong> appeared in {c.count} flagged foods ({c.foodNames.join(', ')}).
                        </p>
                        <div className="chips">
                          <button type="button" className="secondary" onClick={() => void choose(p, c.ingredient, 'suspected')}>
                            Suspected (amber)
                          </button>
                          <button type="button" className="secondary" onClick={() => void choose(p, c.ingredient, 'confirmed')}>
                            Confirmed (red)
                          </button>
                          <button type="button" className="link-btn" onClick={() => void choose(p, c.ingredient, 'not_now')}>
                            Not now
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="sub-box">
              <p className="field-label">Reaction log</p>
              {profileReactions.length === 0 ? (
                <p className="hint">No reactions logged.</p>
              ) : (
                <ul className="plain-list">
                  {profileReactions.map((r) => (
                    <li key={r.id} className="reaction-item">
                      <strong>{r.occurredOn}</strong> — {r.foodName}: {r.kinds.map((k) => REACTION_KIND_LABELS[k]).join(', ')}
                      {r.hoursAfter !== null ? ` (${r.hoursAfter}h after)` : ''}
                      {r.ingredients.length > 0 && <span className="hint"> · {r.ingredients.join(', ')}</span>}
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="secondary" onClick={() => onLogHomemade(p.id)}>
                Log a homemade dish
              </button>
            </div>

            <div className="inline-row">
              <button type="button" className="secondary" onClick={() => onEdit(p)}>
                Edit
              </button>
              <button type="button" className="link-btn danger" onClick={() => void remove(p)}>
                Delete
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
