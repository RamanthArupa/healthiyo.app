import { useState } from 'react';
import {
  AGE_BANDS,
  AGE_BAND_LABELS,
  ALLERGIES,
  ALLERGY_LABELS,
  CONDITIONS,
  CONDITION_LABELS,
  DIETS,
  DIET_LABELS,
  GOALS,
  GOAL_LABELS,
  MAX_LABEL,
  MAX_TRIGGER_FOOD,
  applyFollowUpAnswers,
  emptyProfileData,
  isChild,
  normalizeProfileData,
  validateLabel,
  type AgeBand,
  type FollowUpQuestion,
  type ProfileData,
} from '../../shared/profile';
import { api } from '../lib/supabase';
import { createProfile, updateProfile, type ProfileRow } from '../lib/profiles';

interface Props {
  initial?: ProfileRow | null;
  onSaved: () => void;
  onCancel: () => void;
}

const STEPS = ['Who', 'Conditions', 'Allergies', 'Diet', 'Goal', 'Notes', 'Review'];

export default function Onboarding({ initial, onSaved, onCancel }: Props) {
  const [label, setLabel] = useState(initial?.label ?? '');
  const [data, setData] = useState<ProfileData>(initial?.data ?? emptyProfileData('adult'));
  const [step, setStep] = useState(0);
  const [triggerInput, setTriggerInput] = useState('');
  const [followUps, setFollowUps] = useState<FollowUpQuestion[]>([]);
  const [followUpAnswers, setFollowUpAnswers] = useState<Record<string, string[]>>({});
  const [notesChecked, setNotesChecked] = useState(false);
  const [loadingFollowUps, setLoadingFollowUps] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const child = isChild(data.ageBand);
  const hasEczema = data.conditions.includes('eczema');

  const update = (patch: Partial<ProfileData>) => setData((d) => ({ ...d, ...patch }));

  const toggle = <T extends string>(list: T[], value: T): T[] =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const setAgeBand = (ageBand: AgeBand) => {
    if (isChild(ageBand)) {
      update({ ageBand, goal: 'none', pregnant: false });
    } else {
      update({ ageBand });
    }
  };

  const addTrigger = () => {
    const food = triggerInput.trim().slice(0, MAX_TRIGGER_FOOD);
    if (!food) return;
    if (data.triggerFoods.some((t) => t.food.toLowerCase() === food.toLowerCase())) {
      setTriggerInput('');
      return;
    }
    update({ triggerFoods: [...data.triggerFoods, { food, status: 'suspected' }] });
    setTriggerInput('');
  };

  const fetchFollowUps = async () => {
    setError('');
    setLoadingFollowUps(true);
    try {
      const res = await api('/api/onboarding/followups', {
        method: 'POST',
        body: JSON.stringify({ draft: data }),
      });
      const body = res.ok ? await res.json() : { questions: [] };
      setFollowUps(Array.isArray(body.questions) ? body.questions : []);
      setNotesChecked(true);
    } catch {
      setFollowUps([]);
      setNotesChecked(true);
    } finally {
      setLoadingFollowUps(false);
    }
  };

  const chooseAnswer = (q: FollowUpQuestion, option: string) => {
    setFollowUpAnswers((prev) => {
      const current = prev[q.field] ?? [];
      const next = q.multi ? toggle(current, option) : current[0] === option ? [] : [option];
      return { ...prev, [q.field]: next };
    });
  };

  const finalData = () => {
    const applied = applyFollowUpAnswers(data, followUpAnswers);
    const res = normalizeProfileData(applied);
    return res.ok ? res.data : applied;
  };

  const next = () => {
    if (step === 0) {
      const labelError = validateLabel(label);
      if (labelError) {
        setError(labelError);
        return;
      }
    }
    setError('');
    if (step === 5 && !notesChecked) {
      if (data.notes.trim()) {
        void fetchFollowUps();
      } else {
        setNotesChecked(true);
        setStep(6);
      }
      return;
    }
    setStep((s) => Math.min(s + 1, 6));
  };

  const back = () => {
    setError('');
    setStep((s) => Math.max(s - 1, 0));
  };

  const save = async () => {
    const labelError = validateLabel(label);
    if (labelError) {
      setError(labelError);
      setStep(0);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const finalProfile = finalData();
      if (initial) {
        await updateProfile(initial.id, label.trim(), finalProfile);
      } else {
        await createProfile(label.trim(), finalProfile);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const optionButton = (selected: boolean, text: string, onClick: () => void, key?: string) => (
    <button
      key={key ?? text}
      type="button"
      className={`chip-btn${selected ? ' selected' : ''}`}
      aria-pressed={selected}
      onClick={onClick}
    >
      {text}
    </button>
  );

  return (
    <div className="sheet">
      <div className="sheet-head">
        <button type="button" className="link-btn" onClick={onCancel}>
          Cancel
        </button>
        <span className="step-count">
          {step + 1} / {STEPS.length} · {STEPS[step]}
        </span>
      </div>

      {step === 0 && (
        <section>
          <h2>Who is this profile for?</h2>
          <label className="field-label" htmlFor="nickname">
            Nickname (only a nickname, never a full name)
          </label>
          <input
            id="nickname"
            value={label}
            maxLength={MAX_LABEL}
            placeholder="e.g. Me, Dad, Son"
            onChange={(e) => setLabel(e.target.value)}
          />
          <p className="field-label">Age band</p>
          <div className="chips">
            {AGE_BANDS.map((band) =>
              optionButton(data.ageBand === band, AGE_BAND_LABELS[band], () => setAgeBand(band), band),
            )}
          </div>
        </section>
      )}

      {step === 1 && (
        <section>
          <h2>Any health conditions?</h2>
          <div className="chips">
            {CONDITIONS.map((c) =>
              optionButton(
                data.conditions.includes(c),
                CONDITION_LABELS[c],
                () => update({ conditions: toggle(data.conditions, c) }),
                c,
              ),
            )}
          </div>
          {!child && (
            <label className="check-row">
              <input
                type="checkbox"
                checked={data.pregnant}
                onChange={(e) => update({ pregnant: e.target.checked })}
              />
              Pregnant
            </label>
          )}
          {hasEczema && (
            <div className="sub-box">
              <p className="field-label">Trigger foods for eczema (optional)</p>
              <p className="hint">Only foods already linked to this person's eczema. A doctor or test confirms the rest.</p>
              {data.triggerFoods.length > 0 && (
                <ul className="plain-list">
                  {data.triggerFoods.map((t) => (
                    <li key={t.food} className="trigger-row">
                      <span>{t.food}</span>
                      <select
                        aria-label={`${t.food} status`}
                        value={t.status}
                        onChange={(e) =>
                          update({
                            triggerFoods: data.triggerFoods.map((x) =>
                              x.food === t.food ? { ...x, status: e.target.value as 'suspected' | 'confirmed' } : x,
                            ),
                          })
                        }
                      >
                        <option value="suspected">Suspected</option>
                        <option value="confirmed">Confirmed by doctor or test</option>
                      </select>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => update({ triggerFoods: data.triggerFoods.filter((x) => x.food !== t.food) })}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="inline-row">
                <input
                  value={triggerInput}
                  maxLength={MAX_TRIGGER_FOOD}
                  placeholder="e.g. milk"
                  onChange={(e) => setTriggerInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTrigger();
                    }
                  }}
                />
                <button type="button" className="secondary" onClick={addTrigger}>
                  Add
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {step === 2 && (
        <section>
          <h2>Any allergies?</h2>
          <div className="chips">
            {ALLERGIES.map((a) =>
              optionButton(
                data.allergies.includes(a),
                ALLERGY_LABELS[a],
                () =>
                  update({
                    allergies: toggle(data.allergies, a),
                    // A severe flag only makes sense while the allergy is selected.
                    severeAllergies: data.severeAllergies.filter((s) => s !== a),
                  }),
                a,
              ),
            )}
          </div>
          {data.allergies.length > 0 && (
            <div className="sub-box">
              <p className="field-label">Severe allergies (optional)</p>
              <p className="hint">Severe means they have reacted badly or carry an adrenaline pen.</p>
              <div className="chips">
                {data.allergies.map((a) =>
                  optionButton(
                    data.severeAllergies.includes(a),
                    `${ALLERGY_LABELS[a]} — severe`,
                    () => update({ severeAllergies: toggle(data.severeAllergies, a) }),
                    `${a}-severe`,
                  ),
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {step === 3 && (
        <section>
          <h2>Any diet?</h2>
          <div className="chips">
            {DIETS.map((d) =>
              optionButton(data.diets.includes(d), DIET_LABELS[d], () => update({ diets: toggle(data.diets, d) }), d),
            )}
          </div>
          <p className="hint">Leave empty if none applies.</p>
        </section>
      )}

      {step === 4 && (
        <section>
          <h2>Any food goal?</h2>
          {child ? (
            <p className="hint">Children get no food goal.</p>
          ) : (
            <div className="chips">
              {GOALS.map((g) =>
                optionButton(data.goal === g, GOAL_LABELS[g], () => update({ goal: g }), g),
              )}
            </div>
          )}
        </section>
      )}

      {step === 5 && (
        <section>
          <h2>Anything else?</h2>
          <label className="field-label" htmlFor="notes">
            A short note in English (optional)
          </label>
          <textarea
            id="notes"
            rows={3}
            maxLength={500}
            value={data.notes}
            placeholder="e.g. Dad also avoids sugary drinks"
            onChange={(e) => {
              update({ notes: e.target.value });
              setNotesChecked(false);
            }}
          />
          {loadingFollowUps && <p className="hint">Thinking of follow-up questions…</p>}
          {notesChecked && followUps.length > 0 && (
            <div className="sub-box">
              <p className="field-label">Quick follow-ups</p>
              {followUps.map((q) => (
                <div key={q.field} className="followup">
                  <p>{q.question}</p>
                  <div className="chips">
                    {q.options.map((opt) => {
                      const display =
                        q.field === 'ageBand'
                          ? AGE_BAND_LABELS[opt as AgeBand] ?? opt
                          : q.field === 'conditions'
                            ? CONDITION_LABELS[opt as keyof typeof CONDITION_LABELS] ?? opt
                            : q.field === 'allergies'
                              ? ALLERGY_LABELS[opt as keyof typeof ALLERGY_LABELS] ?? opt
                              : q.field === 'diets'
                                ? DIET_LABELS[opt as keyof typeof DIET_LABELS] ?? opt
                                : GOAL_LABELS[opt as keyof typeof GOAL_LABELS] ?? opt;
                      return optionButton(
                        (followUpAnswers[q.field] ?? []).includes(opt),
                        display,
                        () => chooseAnswer(q, opt),
                        opt,
                      );
                    })}
                  </div>
                </div>
              ))}
              <p className="hint">Pick an answer or skip — you can change everything in the review.</p>
            </div>
          )}
          {notesChecked && followUps.length === 0 && <p className="hint">No follow-up questions needed.</p>}
        </section>
      )}

      {step === 6 && (
        <section>
          <h2>Review</h2>
          <dl className="review">
            <dt>Nickname</dt>
            <dd>{label}</dd>
            <dt>Age band</dt>
            <dd>{AGE_BAND_LABELS[finalData().ageBand]}</dd>
            <dt>Conditions</dt>
            <dd>{finalData().conditions.map((c) => CONDITION_LABELS[c]).join(', ') || 'None'}</dd>
            {!isChild(finalData().ageBand) && (
              <>
                <dt>Pregnant</dt>
                <dd>{finalData().pregnant ? 'Yes' : 'No'}</dd>
              </>
            )}
            {finalData().conditions.includes('eczema') && (
              <>
                <dt>Trigger foods</dt>
                <dd>
                  {finalData().triggerFoods.map((t) => `${t.food} (${t.status})`).join(', ') || 'None'}
                </dd>
              </>
            )}
            <dt>Allergies</dt>
            <dd>{finalData().allergies.map((a) => ALLERGY_LABELS[a]).join(', ') || 'None'}</dd>
            {finalData().severeAllergies.length > 0 && (
              <>
                <dt>Severe allergies</dt>
                <dd>{finalData().severeAllergies.map((a) => ALLERGY_LABELS[a]).join(', ')}</dd>
              </>
            )}
            <dt>Diet</dt>
            <dd>{finalData().diets.map((d) => DIET_LABELS[d]).join(', ') || 'None'}</dd>
            <dt>Goal</dt>
            <dd>{GOAL_LABELS[finalData().goal]}</dd>
            {finalData().notes && (
              <>
                <dt>Notes</dt>
                <dd>{finalData().notes}</dd>
              </>
            )}
          </dl>
          <p className="hint">Profiles hold only nicknames and facts. Nothing here is medical advice.</p>
        </section>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      <div className="nav-row">
        {step > 0 ? (
          <button type="button" className="secondary" onClick={back} disabled={saving}>
            Back
          </button>
        ) : (
          <span />
        )}
        {step < 6 ? (
          <button type="button" onClick={next} disabled={loadingFollowUps}>
            {loadingFollowUps ? 'Loading…' : step === 5 && notesChecked ? 'Review' : 'Next'}
          </button>
        ) : (
          <button type="button" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : initial ? 'Save changes' : 'Save profile'}
          </button>
        )}
      </div>
    </div>
  );
}
