import { useEffect, useState } from 'react';
import { REACTION_KIND_LABELS, type ReactionRecord } from '../../shared/reactions';
import type { ProfileRow } from '../lib/profiles';
import { clearHistoryApi, deleteReactionApi, deleteScanApi, listScans, type ScanRow } from '../lib/reactions';

interface Props {
  profiles: ProfileRow[];
  reactions: ReactionRecord[];
  selectedId: string;
  onFlagScan: (scan: ScanRow, profileId: string) => void;
  onChanged: () => void;
  onGoScan: () => void;
}

function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mondayOf(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function dayLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export default function History({ profiles, reactions, selectedId, onFlagScan, onChanged, onGoScan }: Props) {
  const [scans, setScans] = useState<ScanRow[]>([]);
  const [weekOffset, setWeekOffset] = useState(0);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const loadScans = () => {
    setError('');
    listScans()
      .then(setScans)
      .catch(() => setError('Could not load your history.'));
  };

  useEffect(loadScans, []);

  const removeScan = async (id: string) => {
    setError('');
    try {
      await deleteScanApi(id);
      setScans((rows) => rows.filter((s) => s.id !== id));
    } catch {
      setError('Could not delete that scan.');
    }
  };

  const removeReaction = async (id: string) => {
    setError('');
    try {
      await deleteReactionApi(id);
      onChanged();
    } catch {
      setError('Could not delete that reaction.');
    }
  };

  const clearAll = async () => {
    setError('');
    try {
      await clearHistoryApi();
      setScans([]);
      setConfirmClear(false);
      onChanged();
    } catch {
      setError('Could not clear your history.');
    }
  };

  const labelOf = (id: string) => profiles.find((p) => p.id === id)?.label ?? 'Unknown';

  const monday = mondayOf(new Date());
  monday.setDate(monday.getDate() + weekOffset * 7);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return dateKey(d);
  });

  const filterProfile = (profileId: string) => selectedId === 'everyone' || profileId === selectedId;

  const weekLabel = `${dayLabel(days[0])} – ${dayLabel(days[6])}`;

  return (
    <section>
      <div className="section-head">
        <h2>History</h2>
        <span className="hint">{selectedId === 'everyone' ? 'Everyone' : labelOf(selectedId)}</span>
      </div>

      <div className="week-nav">
        <button type="button" className="secondary" onClick={() => setWeekOffset((w) => w - 1)}>
          ← Earlier
        </button>
        <span className="hint">{weekLabel}</span>
        <button type="button" className="secondary" onClick={() => setWeekOffset((w) => w + 1)} disabled={weekOffset >= 0}>
          Later →
        </button>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}{' '}
          <button type="button" className="link-btn inline-link" onClick={loadScans}>
            Try again
          </button>
        </p>
      )}

      {(scans.length > 0 || reactions.length > 0) && (
        <div className="inline-row">
          {confirmClear ? (
            <>
              <span className="hint">Clear all scans and reactions? Credits are not refunded.</span>
              <button type="button" className="danger-btn" onClick={() => void clearAll()}>
                Clear all
              </button>
              <button type="button" className="secondary" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="link-btn danger" onClick={() => setConfirmClear(true)}>
              Clear all history
            </button>
          )}
        </div>
      )}

      {days.map((key) => {
        const dayScans = scans.filter((s) => s.created_at.slice(0, 10) === key && filterProfile(s.profile_id));
        const dayReactions = reactions.filter((r) => r.occurredOn === key && filterProfile(r.profileId));
        if (dayScans.length === 0 && dayReactions.length === 0) return null;
        return (
          <div key={key} className="card">
            <h3>{dayLabel(key)}</h3>
            {dayScans.map((s) => {
              const status = s.verdict?.status ?? 'no_data';
              return (
                <div key={s.id} className="history-row">
                  <div>
                    <span className={`dot status-bg-${status}`} aria-hidden="true" />{' '}
                    <strong>{s.product?.name ?? s.barcode ?? 'Product'}</strong>
                    <span className="hint"> · {labelOf(s.profile_id)} · {status.replace('_', ' ')}</span>{' '}
                    <span className="pill pill-muted source-tag">
                      {s.source === 'label_photo' ? 'From label photo' : 'From barcode'}
                    </span>
                  </div>
                  {s.product?.kind !== 'cosmetic' && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => onFlagScan(s, s.profile_id)}
                    >
                      Flag a reaction
                    </button>
                  )}
                  <button
                    type="button"
                    className="link-btn danger"
                    onClick={() => void removeScan(s.id)}
                  >
                    Delete
                  </button>
                </div>
              );
            })}
            {dayReactions.map((r) => (
              <div key={r.id} className="history-row">
                <div>
                  <strong>{r.foodName}</strong>
                  <span className="hint">
                    {' '}
                    · {labelOf(r.profileId)} · {r.kinds.map((k) => REACTION_KIND_LABELS[k]).join(', ')}
                    {r.hoursAfter !== null ? ` · ${r.hoursAfter}h after` : ''}
                  </span>
                  {r.note && <p className="hint">“{r.note}”</p>}
                </div>
                <span className="pill">Reaction</span>
                <button
                  type="button"
                  className="link-btn danger"
                  onClick={() => void removeReaction(r.id)}
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        );
      })}

      {scans.length === 0 && reactions.length === 0 && (
        <div className="card">
          <p>No scans yet.</p>
          <div className="inline-row">
            <button type="button" onClick={onGoScan}>
              Scan something
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
