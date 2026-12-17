import {
  AGE_BAND_LABELS,
  ALLERGY_LABELS,
  CONDITION_LABELS,
  DIET_LABELS,
  GOAL_LABELS,
} from '../../shared/profile';
import { addDemoProfiles, deleteProfile, type ProfileRow } from '../lib/profiles';

interface Props {
  profiles: ProfileRow[];
  onAdd: () => void;
  onEdit: (profile: ProfileRow) => void;
  onChanged: () => void;
}

export default function Profiles({ profiles, onAdd, onEdit, onChanged }: Props) {
  const remove = async (profile: ProfileRow) => {
    if (!window.confirm(`Delete ${profile.label}? Their scans and reactions will be removed too.`)) return;
    await deleteProfile(profile.id);
    onChanged();
  };

  const seedDemo = async () => {
    await addDemoProfiles();
    onChanged();
  };

  return (
    <section>
      <div className="section-head">
        <h2>Profiles</h2>
        <button type="button" onClick={onAdd}>
          Add a profile
        </button>
      </div>

      {profiles.length === 0 && (
        <div className="card">
          <p>Add the people you shop for. Each profile gets its own verdict on every scan.</p>
          <div className="inline-row">
            <button type="button" onClick={onAdd}>
              Add a profile
            </button>
            <button type="button" className="secondary" onClick={seedDemo}>
              Load demo profiles
            </button>
          </div>
          <p className="hint">Demo profiles are synthetic: Me (high blood pressure), Dad (diabetes), Son (age 4–6, eczema, milk trigger suspected).</p>
        </div>
      )}

      {profiles.map((p) => {
        const d = p.data;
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
              </div>
            )}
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
