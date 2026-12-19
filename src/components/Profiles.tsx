import { useState } from 'react';
import {
  AGE_BAND_LABELS,
  ALLERGY_LABELS,
  CONDITION_LABELS,
  DIET_LABELS,
  SEX_LABELS,
} from '../../shared/profile';
import { addDemoProfiles, deleteProfile, type ProfileRow } from '../lib/profiles';
import type { ReactionRecord } from '../../shared/reactions';
import { useBackLayer } from '../lib/useBackLayer';
import { showToast } from '../lib/toast';
import DeleteProfileDialog from './DeleteProfileDialog';

interface Props {
  profiles: ProfileRow[];
  reactions: ReactionRecord[];
  onAdd: () => void;
  onEdit: (profile: ProfileRow) => void;
  onChanged: () => void;
  onLogHomemade: (profileId: string) => void;
  onVoiceSetup: () => void;
  /** Called after a profile is deleted (App resets the switcher if needed). */
  onDeleted?: (profileId: string) => void;
  /** Injected in tests. */
  services?: { deleteProfile?: typeof deleteProfile };
  /** Briefly highlighted card after saving. */
  highlightId?: string | null;
}

/** Compact profile cards. Tap a card to edit; ⋯ has Edit and Delete profile. */
export default function Profiles({ profiles, reactions, onAdd, onEdit, onChanged, onLogHomemade, onVoiceSetup, onDeleted, services, highlightId }: Props) {
  const [error, setError] = useState('');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirmFor, setConfirmFor] = useState<ProfileRow | null>(null);

  const closeConfirm = () => setConfirmFor(null);
  useBackLayer({ id: 'delete-profile', kind: 'dialog', active: confirmFor !== null, onClose: closeConfirm });

  const seedDemo = async () => {
    try {
      await addDemoProfiles();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section>
      <div className="section-head">
        <h2>Profiles</h2>
        <button type="button" onClick={onAdd}>
          Add person
        </button>
      </div>

      <div className="card profiles-voice-row">
        <button type="button" className="settings-row" onClick={onVoiceSetup}>
          <span className="settings-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </span>
          <span className="settings-row-text">
            <span className="settings-row-title">Set up by voice</span>
            <span className="settings-row-sub">Answer a few spoken questions instead of tapping</span>
          </span>
          <svg className="settings-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      {profiles.length === 0 && (
        <div className="card">
          <p>Each profile gets its own verdict on every scan.</p>
          <div className="inline-row">
            <button type="button" onClick={onAdd}>
              Add a person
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
        const count = reactions.filter((r) => r.profileId === p.id).length;
        return (
          <article key={p.id} className={`card profile-compact${highlightId === p.id ? ' profile-highlight' : ''}`}>
            <div className="profile-compact-head">
              <button type="button" className="profile-compact-main" onClick={() => onEdit(p)}>
                <span className="avatar profile-avatar" aria-hidden="true">
                  {p.label.slice(0, 1).toUpperCase()}
                </span>
                <span className="profile-compact-text">
                  <span className="profile-compact-name">{p.label}</span>
                  {d.ageBand !== 'adult' && d.sex !== 'not_said' ? (
                    <span className="hint">
                      {AGE_BAND_LABELS[d.ageBand]} · {SEX_LABELS[d.sex]}
                    </span>
                  ) : (
                    <span className="hint link-btn inline-link">Add age and sex</span>
                  )}
                  <span className="chips profile-chips">
                    {d.conditions.map((c) => (
                      <span key={c} className="pill">{CONDITION_LABELS[c]}</span>
                    ))}
                    {d.allergies.map((a) => (
                      <span key={a} className="pill">
                        {ALLERGY_LABELS[a]}
                        {d.severeAllergies.includes(a) ? ' (severe)' : ''}
                      </span>
                    ))}
                    {d.diets.map((x) => (
                      <span key={x} className="pill pill-muted">{DIET_LABELS[x]}</span>
                    ))}
                  </span>
                </span>
              </button>
              <div className="profile-more-wrap">
                <button
                  type="button"
                  className="voice-btn profile-more-btn"
                  aria-label={`More options for ${p.label}`}
                  aria-expanded={menuFor === p.id}
                  onClick={() => setMenuFor((m) => (m === p.id ? null : p.id))}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="19" cy="12" r="1.8" />
                  </svg>
                </button>
                {menuFor === p.id && (
                  <div className="history-menu profile-more-menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="history-menu-item"
                      onClick={() => {
                        setMenuFor(null);
                        onEdit(p);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="history-menu-item history-menu-danger"
                      onClick={() => {
                        setMenuFor(null);
                        setConfirmFor(p);
                      }}
                    >
                      Delete profile
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="profile-reaction-row">
              <button type="button" className="profile-reaction-btn" onClick={() => onLogHomemade(p.id)}>
                <span className="hint">Reactions: {count === 0 ? 'none' : count}</span>
                <span className="hint"> · Log a homemade dish ›</span>
              </button>
            </div>
          </article>
        );
      })}

      {confirmFor && (
        <DeleteProfileDialog
          profile={confirmFor}
          onClose={closeConfirm}
          deleter={services?.deleteProfile}
          onError={(m) => showToast(m, 'error')}
          onDeleted={(id, label) => {
            setConfirmFor(null);
            showToast(`${label} deleted`);
            onDeleted?.(id);
            onChanged();
          }}
        />
      )}
    </section>
  );
}
