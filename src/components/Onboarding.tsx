import { useEffect, useRef, useState } from 'react';
import { clearOnboardingDraft, loadOnboardingDraft, saveOnboardingDraft } from '../lib/onboardingDraft';
import { useBackLayer } from '../lib/useBackLayer';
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
  SEXES,
  SEX_LABELS,
  applyFollowUpAnswers,
  canBePregnant,
  emptyProfileData,
  isChild,
  normalizeProfileData,
  validateLabel,
  type AgeBand,
  type FollowUpQuestion,
  type ProfileData,
} from '../../shared/profile';
import { api } from '../lib/supabase';
import { addDemoProfiles, claimSelf, createProfile, updateProfile, type ProfileRow } from '../lib/profiles';
import DeleteProfileDialog from './DeleteProfileDialog';
import Sheet from './Sheet';

interface Props {
  initial?: ProfileRow | null;
  onSaved: (saved: { id?: string; label: string }) => void;
  onSavedAnother: () => void;
  onCancel: () => void;
  onDeleted?: (profileId: string) => void;
  /** The profile currently marked "This is me", if any (may be the one being edited). */
  selfProfile?: ProfileRow | null;
  /** Open directly on a step (e.g. Account "Your details" -> step 1). */
  startStep?: number;
  /** Account "Add yourself to the family": prefill nickname and turn This is me on. */
  presetSelfName?: string;
  /** The overlay owns the nav layer; the form does not register its own. */
  layerActive?: boolean;
  /** The overlay's close (X) calls this. */
  registerClose?: (close: () => void) => void;
  /** Injected in tests. */
  services?: OnboardingServices;
}

export interface OnboardingServices {
  createProfile: typeof createProfile;
  updateProfile: typeof updateProfile;
  claimSelf: typeof claimSelf;
  followUps?: () => Promise<FollowUpQuestion[]>;
}

const defaultOnboardingServices: OnboardingServices = {
  createProfile,
  updateProfile,
  claimSelf,
};

const TOTAL_STEPS = 5; // Who, Conditions, Allergies and diet, Follow-ups, Review

const CONDITION_HELP: Partial<Record<string, string>> = {
  eczema: 'Flags only this person’s own triggers, never a general warning',
  high_bp: 'Tighter salt limits',
  diabetes: 'Tighter sugar limits',
  cholesterol_heart: 'Tighter saturates limits',
  kidney: 'Tighter salt and phosphate checks',
  asthma: 'Sulphite additives flagged',
};

function extraCareLine(data: ProfileData): string {
  const parts: string[] = [];
  if (isChild(data.ageBand)) parts.push('Salt, sugar, caffeine');
  if (data.conditions.includes('high_bp')) parts.push('Salt');
  if (data.conditions.includes('diabetes')) parts.push('Sugars');
  if (data.conditions.includes('cholesterol_heart')) parts.push('Saturates');
  if (data.conditions.includes('kidney')) parts.push('Salt, phosphates');
  if (data.pregnant) parts.push('Alcohol, raw foods, caffeine');
  return parts.length > 0 ? [...new Set(parts)].join(', ') : 'None';
}

function CheckMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function optionLabel(q: FollowUpQuestion, opt: string): string {
  if (q.field === 'ageBand') return AGE_BAND_LABELS[opt as AgeBand] ?? opt;
  if (q.field === 'conditions') return CONDITION_LABELS[opt as keyof typeof CONDITION_LABELS] ?? opt;
  if (q.field === 'allergies') return ALLERGY_LABELS[opt as keyof typeof ALLERGY_LABELS] ?? opt;
  if (q.field === 'diets') return DIET_LABELS[opt as keyof typeof DIET_LABELS] ?? opt;
  return GOAL_LABELS[opt as keyof typeof GOAL_LABELS] ?? opt;
}

export default function Onboarding({ initial, onSaved, onSavedAnother, onCancel, onDeleted, selfProfile, startStep, presetSelfName, layerActive, registerClose, services }: Props) {
  const svc = services ?? defaultOnboardingServices;
  const createProfile = svc.createProfile;
  const updateProfile = svc.updateProfile;
  const claimSelf = svc.claimSelf;
  const draft = initial === null && !presetSelfName ? loadOnboardingDraft() : null;
  const [label, setLabel] = useState(initial?.label ?? presetSelfName ?? draft?.label ?? '');
  const [data, setData] = useState<ProfileData>(initial?.data ?? draft?.data ?? emptyProfileData('adult_30_44'));
  const [step, setStep] = useState(startStep ?? 0);
  const [isSelf, setIsSelf] = useState(initial?.is_self === true || Boolean(presetSelfName) || draft?.isSelf === true);
  const [confirmSelf, setConfirmSelf] = useState(false);
  const otherSelf = selfProfile && selfProfile.id !== initial?.id ? selfProfile : null;
  const [triggerInput, setTriggerInput] = useState('');
  const [followUps, setFollowUps] = useState<FollowUpQuestion[]>([]);
  const [followUpAnswers, setFollowUpAnswers] = useState<Record<string, string[]>>({});
  const [notesChecked, setNotesChecked] = useState(false);
  const [loadingFollowUps, setLoadingFollowUps] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  useBackLayer({ id: 'delete-profile-edit', kind: 'dialog', active: confirmDel, onClose: () => setConfirmDel(false) });
  const initialDataRef = useRef(initial?.data ?? emptyProfileData('adult_30_44'));
  useEffect(() => {
    registerClose?.(requestClose);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Draft survives an accidental refresh; only for new profiles.
  useEffect(() => {
    if (initial !== null) return;
    if (savedRef.current) return;
    saveOnboardingDraft({ label, data, isSelf, step });
  }, [label, data, isSelf, step]);
  // Saved on purpose: no discard prompt for the close that follows a save.
  const savedRef = useRef(false);
  const requestClose = useBackLayer({
    id: 'onboarding',
    kind: 'screen',
    active: layerActive !== false,
    onClose: onCancel,
    isDirty: () =>
      !savedRef.current &&
      (label.trim() !== (initial?.label ?? '') || JSON.stringify(data) !== JSON.stringify(initialDataRef.current)),
  });

  const child = isChild(data.ageBand);
  const hasEczema = data.conditions.includes('eczema');
  const name = label.trim() || 'this person';
  const hasFollowUpStep = notesChecked && followUps.length > 0;
  const reviewStep = 4; // always

  const update = (patch: Partial<ProfileData>) => setData((d) => ({ ...d, ...patch }));

  const toggle = <T extends string>(list: T[], value: T): T[] =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const setAgeBand = (ageBand: AgeBand) => {
    update({
      ageBand,
      ...(isChild(ageBand) ? { goal: 'none' as const } : {}),
      ...(canBePregnant(ageBand, data.sex) ? {} : { pregnant: false }),
    });
  };

  const setSex = (sex: ProfileData['sex']) => {
    update({ sex, ...(canBePregnant(data.ageBand, sex) ? {} : { pregnant: false }) });
  };

  const toggleSelf = () => {
    if (isSelf) {
      setIsSelf(false);
      return;
    }
    if (otherSelf) {
      setConfirmSelf(true);
      return;
    }
    setIsSelf(true);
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

  const fetchFollowUps = async (): Promise<FollowUpQuestion[]> => {
    setError('');
    setLoadingFollowUps(true);
    let questions: FollowUpQuestion[] = [];
    try {
      if (svc.followUps) {
        questions = await svc.followUps();
      } else {
        const res = await api('/api/onboarding/followups', {
          method: 'POST',
          body: JSON.stringify({ draft: data }),
        });
        const body = res.ok ? await res.json() : { questions: [] };
        questions = Array.isArray(body.questions) ? body.questions.slice(0, 2) : [];
      }
    } catch {
      questions = [];
    } finally {
      setFollowUps(questions);
      setNotesChecked(true);
      setLoadingFollowUps(false);
    }
    return questions;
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

  const next = async () => {
    setError('');
    if (step === 0) {
      const labelError = validateLabel(label);
      if (labelError) {
        setError(labelError);
        return;
      }
      setStep(1);
      return;
    }
    if (step === 1) {
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!notesChecked && data.notes.trim()) {
        // If the model had nothing to ask, go straight to review.
        const questions = await fetchFollowUps();
        setStep(questions.length > 0 ? 3 : 4);
        return;
      }
      setStep(hasFollowUpStep ? 3 : 4);
      return;
    }
    setStep(4);
  };

  const back = () => {
    setError('');
    if (step === 0) {
      requestClose();
      return;
    }
    if (step === 4) {
      setStep(hasFollowUpStep ? 3 : 2);
      return;
    }
    setStep((s) => Math.max(s - 1, 0));
  };

  const save = async (another = false) => {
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
      let savedId: string;
      if (initial) {
        await updateProfile(initial.id, label.trim(), finalProfile, false);
        savedId = initial.id;
      } else {
        savedId = await createProfile(label.trim(), finalProfile);
      }
      // Only one "This is me" per owner: clear the old one first, then set this one.
      if (isSelf) await claimSelf(savedId);
      savedRef.current = true;
      clearOnboardingDraft();
      if (another) onSavedAnother();
      else onSaved({ id: savedId, label: label.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const loadDemo = async () => {
    setError('');
    try {
      await addDemoProfiles();
      onSaved({ label: 'Demo family' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const chip = (selected: boolean, text: string, onClick: () => void, key?: string) => (
    <button
      key={key ?? text}
      type="button"
      className={`chip-btn${selected ? ' selected' : ''}`}
      aria-pressed={selected}
      onClick={onClick}
    >
      {selected && <CheckMark />}
      {text}
    </button>
  );

  const stepTotal = hasFollowUpStep ? 5 : 4;
  const stepCount = Math.min(step + 1, stepTotal);
  const fd = finalData();

  return (
    <div className="onb">
      <div className="onb-top">
        <div className="onb-top-row">
          <button type="button" className="back-btn" aria-label="Back" onClick={back}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <div className="progress" role="progressbar" aria-label={`Step ${stepCount} of ${stepTotal}`} aria-valuemin={1} aria-valuemax={stepTotal} aria-valuenow={stepCount}>
            {Array.from({ length: stepTotal }, (_, i) => (
              <span key={i} className={i < stepCount ? 'done' : ''} />
            ))}
          </div>
          <span className="onb-step-count">
            {stepCount}/{stepTotal}
          </span>          {step > 0 && (
            <button type="button" className="link-btn onb-save-now" onClick={() => void save(false)} disabled={saving}>
              Save now
            </button>
          )}
        </div>
      </div>

      <main className="onb-main">
        {step === 0 && (
          <>
            <h1>{initial ? 'Edit this profile' : 'Who is this profile for?'}</h1>
            <p className="lead">Use a nickname. We never ask for a full name or date of birth.</p>
            <label htmlFor="nickname" className="field-label">
              Nickname
            </label>
            <input
              id="nickname"
              value={label}
              maxLength={MAX_LABEL}
              placeholder="e.g. Me, Dad, Son"
              onChange={(e) => setLabel(e.target.value)}
            />
            <p className="field-label">Age</p>
            <div className="chips">
              {AGE_BANDS.filter((b) => b !== 'adult' || data.ageBand === 'adult').map((band) =>
                chip(data.ageBand === band, AGE_BAND_LABELS[band], () => setAgeBand(band), band),
              )}
            </div>
            <p className="field-label">Sex</p>
            <div className="chips">
              {SEXES.map((s) => chip(data.sex === s, SEX_LABELS[s], () => setSex(s), s))}
            </div>
            <p className="hint">Children get extra care on salt, sugar and caffeine.</p>
            <div className="settings-row settings-row-static this-is-me-row">
              <span className="settings-row-text">
                <span className="settings-row-title">This is me</span>
                <span className="settings-row-sub">Shown on your Account as your age and sex</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={isSelf}
                aria-label="This is me"
                className={`switch${isSelf ? ' on' : ''}`}
                onClick={toggleSelf}
              >
                <span className="switch-knob" />
              </button>
            </div>
            {!initial && (
              <button type="button" className="link-btn" onClick={() => void loadDemo()}>
                Load demo family
              </button>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <h1>Any health conditions?</h1>
            <p className="lead">Pick all that apply. You can change this later.</p>
            <div className="option-list">
              {CONDITIONS.map((c) => {
                const selected = data.conditions.includes(c);
                const help = c === 'eczema' ? `Flags only ${name}’s own triggers, never a general warning` : CONDITION_HELP[c];
                return (
                  <button
                    key={c}
                    type="button"
                    className={`option-card${selected ? ' selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => update({ conditions: toggle(data.conditions, c) })}
                  >
                    <span className="option-text">
                      {CONDITION_LABELS[c]}
                      {help && <span className="option-sub">{help}</span>}
                    </span>
                    <span className="option-check" aria-hidden="true">{selected && <CheckMark />}</span>
                  </button>
                );
              })}
              {canBePregnant(data.ageBand, data.sex) && (
                <button
                  type="button"
                  className={`option-card${data.pregnant ? ' selected' : ''}`}
                  aria-pressed={data.pregnant}
                  onClick={() => update({ pregnant: !data.pregnant })}
                >
                  <span className="option-text">Pregnant</span>
                  <span className="option-check" aria-hidden="true">{data.pregnant && <CheckMark />}</span>
                </button>
              )}
            </div>
            {hasEczema && (
              <div className="onb-note-box">
                <p>Foods that seem to set off {name}’s eczema</p>
                {data.triggerFoods.map((t) => (
                  <div key={t.food} className="trigger-row">
                    <span style={{ flex: 1 }}>{t.food}</span>
                    {chip(t.status === 'suspected', 'Suspected', () =>
                      update({ triggerFoods: data.triggerFoods.map((x) => (x.food === t.food ? { ...x, status: 'suspected' } : x)) }),
                    )}
                    {chip(t.status === 'confirmed', 'Confirmed', () =>
                      update({ triggerFoods: data.triggerFoods.map((x) => (x.food === t.food ? { ...x, status: 'confirmed' } : x)) }),
                    )}
                    <button
                      type="button"
                      className="link-btn"
                      aria-label={`Remove ${t.food}`}
                      onClick={() => update({ triggerFoods: data.triggerFoods.filter((x) => x.food !== t.food) })}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="inline-row">
                  <input
                    value={triggerInput}
                    maxLength={MAX_TRIGGER_FOOD}
                    placeholder="e.g. milk"
                    aria-label="Add a trigger food"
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
                <p className="hint">Confirmed means by a doctor or a test.</p>
              </div>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <h1>Allergies and diet</h1>
            <p className="lead">Allergens are always red for this person.</p>
            <p className="field-label">Allergies</p>
            <div className="chips">
              {ALLERGIES.map((a) =>
                chip(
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
              <div className="onb-note-box">
                <p>Severe allergies (optional)</p>
                <div className="chips">
                  {data.allergies.map((a) =>
                    chip(
                      data.severeAllergies.includes(a),
                      `${ALLERGY_LABELS[a]} — severe`,
                      () => update({ severeAllergies: toggle(data.severeAllergies, a) }),
                      `${a}-severe`,
                    ),
                  )}
                </div>
                <p className="hint">Severe means they have reacted badly or carry an adrenaline pen.</p>
              </div>
            )}
            <p className="field-label">Diet</p>
            <div className="chips">
              {chip(data.diets.length === 0, 'None', () => update({ diets: [] }), 'none')}
              {DIETS.map((d) => chip(data.diets.includes(d), DIET_LABELS[d], () => update({ diets: toggle(data.diets, d) }), d))}
            </div>
            {!child && (
              <>
                <p className="field-label">Food goal</p>
                <div className="chips">
                  {GOALS.map((g) => chip(data.goal === g, GOAL_LABELS[g], () => update({ goal: g }), g))}
                </div>
              </>
            )}
            <label htmlFor="notes" className="field-label">
              Anything else? <span className="hint">(optional)</span>
            </label>
            <textarea
              id="notes"
              rows={3}
              maxLength={500}
              value={data.notes}
              placeholder="e.g. Gets itchy after yoghurt and cheese sometimes"
              onChange={(e) => {
                update({ notes: e.target.value });
                setNotesChecked(false);
              }}
            />
            {loadingFollowUps && <p className="hint">Thinking of follow-up questions…</p>}
          </>
        )}

        {step === 3 && hasFollowUpStep && (
          <>
            <h1>{followUps.length === 1 ? 'One quick question' : 'Two quick questions'}</h1>
            <p className="lead">Based on your note. Your answers only pick from the options above.</p>
            <div className="followup-quote">
              <p>“{data.notes.trim()}”</p>
            </div>
            {followUps.map((q) => (
              <div key={q.field} className="followup-card">
                <p>{q.question}</p>
                {q.multi ? (
                  <div className="chips">
                    {q.options.map((opt) =>
                      chip((followUpAnswers[q.field] ?? []).includes(opt), optionLabel(q, opt), () => chooseAnswer(q, opt), opt),
                    )}
                  </div>
                ) : (
                  <div className="option-list">
                    {q.options.map((opt) => {
                      const selected = (followUpAnswers[q.field] ?? []).includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          className={`option-card${selected ? ' selected' : ''}`}
                          aria-pressed={selected}
                          onClick={() => chooseAnswer(q, opt)}
                        >
                          <span className="option-text">{optionLabel(q, opt)}</span>
                          <span className="option-check" aria-hidden="true">{selected && <CheckMark />}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {step === reviewStep && (
          <>
            <h1>Check {name}’s profile</h1>
            <p className="lead">Nothing is saved until you tap Save.</p>
            <div className="review-card">
              <span className="avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
              <div style={{ flex: 1 }}>
                <p style={{ margin: 0, fontWeight: 700, fontSize: '1.1rem' }}>{name}</p>
                <p className="hint" style={{ margin: 0 }}>Age {AGE_BAND_LABELS[fd.ageBand]}</p>
              </div>
              <button type="button" className="link-btn" onClick={() => setStep(0)}>
                Edit
              </button>
            </div>
            <div>
              <div className="review-row">
                <span className="k">Conditions</span>
                <span className="v">
                  {[...fd.conditions.map((c) => CONDITION_LABELS[c]), ...(fd.pregnant ? ['Pregnant'] : [])].join(', ') || 'None'}{' '}
                  <button type="button" className="link-btn" onClick={() => setStep(1)}>Edit</button>
                </span>
              </div>
              {fd.conditions.includes('eczema') && (
                <div className="review-row">
                  <span className="k">Trigger foods</span>
                  <span className="v">
                    {fd.triggerFoods.map((t) => `${t.food} (${t.status})`).join(', ') || 'None'}{' '}
                    <button type="button" className="link-btn" onClick={() => setStep(1)}>Edit</button>
                  </span>
                </div>
              )}
              <div className="review-row">
                <span className="k">Allergies</span>
                <span className="v">
                  {[...fd.allergies.map((a) => ALLERGY_LABELS[a]), ...fd.severeAllergies.map((a) => `${ALLERGY_LABELS[a]} (severe)`)].join(', ') || 'None'}{' '}
                  <button type="button" className="link-btn" onClick={() => setStep(2)}>Edit</button>
                </span>
              </div>
              <div className="review-row">
                <span className="k">Diet</span>
                <span className="v">
                  {fd.diets.map((d) => DIET_LABELS[d]).join(', ') || 'None'}{' '}
                  <button type="button" className="link-btn" onClick={() => setStep(2)}>Edit</button>
                </span>
              </div>
              <div className="review-row">
                <span className="k">Goal</span>
                <span className="v">{child ? 'None (children)' : GOAL_LABELS[fd.goal]}</span>
              </div>
              <div className="review-row">
                <span className="k">Extra care</span>
                <span className="v">{extraCareLine(fd)}</span>
              </div>
              {fd.notes && (
                <div className="review-row">
                  <span className="k">Notes</span>
                  <span className="v">{fd.notes}</span>
                </div>
              )}
            </div>
            <p className="hint">What Healthiyo sends to the AI: the age group and the options above. Never the nickname.</p>
          </>
        )}

        {initial && (
          <div className="profile-delete-row">
            <button type="button" className="danger-outline-btn" onClick={() => setConfirmDel(true)}>
              Delete profile
            </button>
          </div>
        )}
      </main>

      {confirmSelf && otherSelf && (
        <Sheet onClose={() => setConfirmSelf(false)} label="Move This is me" className="settings-sheet">
          <h2>Move "This is me"?</h2>
          <p className="hint">
            {otherSelf.label} is currently marked as you. {name} will replace them on your Account.
          </p>
          <button
            type="button"
            className="scan-primary"
            onClick={() => {
              setIsSelf(true);
              setConfirmSelf(false);
            }}
          >
            Move it to {name}
          </button>
          <button type="button" className="ghost-btn" onClick={() => setConfirmSelf(false)}>
            Cancel
          </button>
        </Sheet>
      )}

      {confirmDel && initial && (
        <DeleteProfileDialog
          profile={initial}
          onClose={() => setConfirmDel(false)}
          onError={(m) => {
            setConfirmDel(false);
            setError(m);
          }}
          onDeleted={(id) => {
            setConfirmDel(false);
            onDeleted?.(id);
            savedRef.current = true;
            clearOnboardingDraft();
            onSaved({ id, label: initial.label });
          }}
        />
      )}

      <div className="onb-foot">
        {error && <p className="error" role="alert">{error}</p>}
        {step === reviewStep ? (
          <>
            <button type="button" className="primary-btn" onClick={() => void save(false)} disabled={saving}>
              {saving ? 'Saving…' : initial ? 'Save changes' : 'Save profile'}
            </button>
            <button type="button" className="ghost-btn" onClick={() => void save(true)} disabled={saving}>
              Save and add another person
            </button>
          </>
        ) : (
          <>
            <button type="button" className="primary-btn" onClick={() => void next()} disabled={loadingFollowUps}>
              {loadingFollowUps ? 'Loading…' : 'Continue'}
            </button>
            {step === 3 && (
              <button type="button" className="ghost-btn" onClick={() => setStep(4)}>
                Skip
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
