import { AGE_BANDS, AGE_BAND_LABELS, ALLERGY_LABELS, CONDITION_LABELS, DIET_LABELS, GOAL_LABELS, SEXES, SEX_LABELS, canBePregnant, isChild, type ProfileData } from '../../../shared/profile';

export interface VoicePerson {
  label: string;
  data: ProfileData;
}

interface Props {
  persons: VoicePerson[];
  saving: boolean;
  error: string;
  onEdit: (index: number) => void;
  onAdd: () => void;
  onSave: () => void;
  /** Tap-to-change chips for age and sex. */
  onPatch?: (index: number, patch: Partial<ProfileData>) => void;
}

function summary(d: ProfileData): string[] {
  const out: string[] = [];
  out.push(`Age ${AGE_BAND_LABELS[d.ageBand]}`);
  out.push(SEX_LABELS[d.sex]);
  if (d.conditions.length > 0) out.push(d.conditions.map((c) => CONDITION_LABELS[c]).join(', '));
  if (d.pregnant) out.push('Pregnant');
  if (d.triggerFoods.length > 0) out.push(d.triggerFoods.map((t) => `${t.food} (${t.status})`).join(', '));
  if (d.allergies.length > 0) out.push(d.allergies.map((a) => ALLERGY_LABELS[a]).join(', '));
  if (d.diets.length > 0) out.push(d.diets.map((x) => DIET_LABELS[x]).join(', '));
  if (d.goal !== 'none') out.push(GOAL_LABELS[d.goal]);
  return out;
}

/** Confirm screen: every person heard, Edit per person, Add someone else, Save N profiles. */
export default function ConfirmStep({ persons, saving, error, onEdit, onAdd, onSave, onPatch }: Props) {
  const patch = (i: number, p: Partial<ProfileData>) => onPatch?.(i, p);
  return (
    <div className="voice-step">
      <h1 className="voice-title">Check your family</h1>
      <p className="hint voice-lead">Nothing is saved until you tap Save.</p>

      {persons.map((p, i) => (
        <div key={i} className="card confirm-person">
          <div className="review-card">
            <span className="avatar" aria-hidden="true">
              {(p.label || '?').slice(0, 1).toUpperCase()}
            </span>
            <div style={{ flex: 1 }}>
              <p className="confirm-name">{p.label || 'Person'}</p>
              <p className="hint">{summary(p.data).join(' · ')}</p>
            </div>
            <button type="button" className="link-btn" onClick={() => onEdit(i)}>
              Edit
            </button>
          </div>
          {onPatch && (
            <div className="confirm-chips">
              <div className="chips">
                {AGE_BANDS.filter((b) => b !== 'adult' || p.data.ageBand === 'adult').map((b) => (
                  <button
                    key={b}
                    type="button"
                    className={`chip-btn${p.data.ageBand === b ? ' selected' : ''}`}
                    aria-pressed={p.data.ageBand === b}
                    onClick={() => patch(i, { ageBand: b, ...(isChild(b) ? { goal: 'none' as const } : {}), ...(canBePregnant(b, p.data.sex) ? {} : { pregnant: false }) })}
                  >
                    {AGE_BAND_LABELS[b]}
                  </button>
                ))}
              </div>
              <div className="chips">
                {SEXES.map((sx) => (
                  <button
                    key={sx}
                    type="button"
                    className={`chip-btn${p.data.sex === sx ? ' selected' : ''}`}
                    aria-pressed={p.data.sex === sx}
                    onClick={() => patch(i, { sex: sx, ...(canBePregnant(p.data.ageBand, sx) ? {} : { pregnant: false }) })}
                  >
                    {SEX_LABELS[sx]}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ))}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <button type="button" className="scan-primary" onClick={onSave} disabled={saving || persons.length === 0}>
        {saving ? 'Saving…' : `Save ${persons.length} ${persons.length === 1 ? 'profile' : 'profiles'}`}
      </button>
      <button type="button" className="ghost-btn" onClick={onAdd} disabled={saving}>
        Add someone else
      </button>
    </div>
  );
}
