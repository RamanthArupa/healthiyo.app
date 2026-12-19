import { useCallback, useEffect, useState } from 'react';
import { REACTION_KIND_LABELS, type ReactionRecord } from '../../shared/reactions';
import { STATUS_WORDS, STRICTNESS } from '../../shared/household';
import type { VerdictStatus } from '../../shared/foodVerdict';
import type { ProfileRow } from '../lib/profiles';
import { clearHistoryApi, deleteReactionApi, deleteScanApi, listScans, type ScanRow } from '../lib/reactions';
import { useBackLayer } from '../lib/useBackLayer';
import BackButton from './BackButton';

interface Props {
  profiles: ProfileRow[];
  reactions: ReactionRecord[];
  selectedId: string;
  onFlagScan: (scan: ScanRow, profileId: string) => void;
  onChanged: () => void;
  onGoScan: () => void;
}

interface HouseholdScan {
  key: string;
  rows: ScanRow[];
  name: string;
  time: string;
  source: ScanRow['source'];
  strictest: VerdictStatus;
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

function weekRangeLabel(monday: Date): string {
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const d = (x: Date) => x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${d(monday)} to ${d(sunday)}`;
}

/** Groups per-profile scan rows into one household scan (same insert = same created_at + product). */
function groupScans(scans: ScanRow[]): HouseholdScan[] {
  const groups = new Map<string, ScanRow[]>();
  for (const s of scans) {
    const name = s.product?.name ?? '';
    const key = `${s.created_at}|${name}|${s.barcode ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  }
  const out: HouseholdScan[] = [];
  for (const [key, rows] of groups) {
    const first = rows[0];
    const statuses = rows.map((r) => (r.verdict?.status ?? 'no_data') as VerdictStatus);
    const strictest = statuses.reduce((w, s) => (STRICTNESS[s] < STRICTNESS[w] ? s : w), statuses[0]);
    const name = first.product?.name
      ? first.product.name
      : first.source === 'label_photo'
        ? `Label photo${first.barcode ? ` · ${first.barcode}` : ''}`
        : first.barcode ?? 'Scanned product';
    const time = new Date(first.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    out.push({ key, rows, name, time, source: first.source, strictest });
  }
  return out.sort((a, b) => (a.rows[0].created_at < b.rows[0].created_at ? 1 : -1));
}

export default function History({ profiles, reactions, selectedId, onFlagScan, onChanged, onGoScan }: Props) {
  const [scans, setScans] = useState<ScanRow[] | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const loadScans = useCallback(() => {
    setError('');
    listScans()
      .then(setScans)
      .catch(() => {
        setScans((cur) => cur ?? []);
        setError('Could not load your history.');
      });
  }, []);

  useEffect(() => {
    loadScans();
    const onRefresh = () => loadScans();
    window.addEventListener('healthiyo:history-refresh', onRefresh);
    return () => window.removeEventListener('healthiyo:history-refresh', onRefresh);
  }, [loadScans]);

  const closeDetail = useCallback(() => {
    setDetailKey(null);
    setMenuOpen(false);
  }, []);
  const closeDetailLayer = useBackLayer({ id: 'history-detail', kind: 'screen', active: detailKey !== null, onClose: closeDetail });

  const labelOf = (id: string) => profiles.find((p) => p.id === id)?.label ?? 'Unknown';
  const household = scans ? groupScans(scans) : [];
  const detail = detailKey ? household.find((g) => g.key === detailKey) ?? null : null;

  const removeScan = async (group: HouseholdScan) => {
    setError('');
    try {
      for (const row of group.rows) await deleteScanApi(row.id);
      setScans((rows) => (rows ? rows.filter((r) => !group.rows.some((g) => g.id === r.id)) : rows));
      closeDetail();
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

  if (detail) {
    const strictestRow = detail.rows.find((r) => (r.verdict?.status ?? 'no_data') === detail.strictest) ?? detail.rows[0];
    return (
      <div className="sheet history-detail">
        <div className="sheet-head">
          <BackButton onClick={closeDetailLayer} />
          <span className="step-count">{detail.name}</span>
          <div className="history-menu-wrap">
            <button
              type="button"
              className="voice-btn"
              aria-label="More actions"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((m) => !m)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="19" cy="12" r="1.8" />
              </svg>
            </button>
            {menuOpen && (
              <div className="history-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="history-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onFlagScan(strictestRow, strictestRow.profile_id);
                  }}
                >
                  Flag a reaction
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="history-menu-item history-menu-danger"
                  onClick={() => void removeScan(detail)}
                >
                  Delete scan
                </button>
              </div>
            )}
          </div>
        </div>
        <p className="hint">
          {new Date(detail.rows[0].created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · {detail.time} ·{' '}
          {detail.source === 'label_photo' ? 'From label photo' : 'From barcode'}
        </p>
        {detail.rows.map((r) => {
          const status = (r.verdict?.status ?? 'no_data') as VerdictStatus;
          return (
            <div key={r.id} className="card">
              <div className="section-head">
                <h3>{labelOf(r.profile_id)}</h3>
                <span className={`pill status-bg-${status}`}>{STATUS_WORDS[status]}</span>
              </div>
              <div className={`verdict-box status-border-${status}`}>
                <p className="verdict-reason">{r.verdict?.reason ?? 'No verdict recorded.'}</p>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const monday = mondayOf(new Date());
  monday.setDate(monday.getDate() + weekOffset * 7);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return dateKey(d);
  });

  const filterProfile = (profileId: string) => selectedId === 'everyone' || profileId === selectedId;

  return (
    <section>
      <div className="section-head">
        <h2>History</h2>
        <span className="hint">{selectedId === 'everyone' ? 'Everyone' : labelOf(selectedId)}</span>
      </div>

      <div className="week-nav">
        <button type="button" className="week-arrow" aria-label="Earlier week" onClick={() => setWeekOffset((w) => w - 1)}>
          ‹
        </button>
        <span className="hint">{weekRangeLabel(monday)}</span>
        <button type="button" className="week-arrow" aria-label="Later week" onClick={() => setWeekOffset((w) => w + 1)} disabled={weekOffset >= 0}>
          ›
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

      {(household.length > 0 || reactions.length > 0) && (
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

      {scans === null && (
        <div className="card">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton skeleton-row" aria-hidden="true" />
          ))}
          <p className="hint">Loading history…</p>
        </div>
      )}

      {scans !== null &&
        days.map((key) => {
          const dayScans = household.filter((g) => g.rows[0].created_at.slice(0, 10) === key);
          const dayReactions = reactions.filter((r) => r.occurredOn === key && filterProfile(r.profileId));
          if (dayScans.length === 0 && dayReactions.length === 0) return null;
          return (
            <div key={key} className="card">
              <h3>{dayLabel(key)}</h3>
              {dayScans.map((g) => (
                <button key={g.key} type="button" className="history-household-row" onClick={() => setDetailKey(g.key)}>
                  <span className="history-household-main">
                    <strong>{g.name}</strong>
                    <span className="hint">
                      {' '}
                      · {g.time} ·{' '}
                      <span className="pill pill-muted source-tag">{g.source === 'label_photo' ? 'From label photo' : 'From barcode'}</span>
                    </span>
                  </span>
                  <span className="history-household-meta">
                    <span className={`pill status-bg-${g.strictest}`}>{STATUS_WORDS[g.strictest]}</span>
                    <span className="swap-dots">
                      {g.rows.map((r) => (
                        <span
                          key={r.id}
                          className={`dot status-bg-${r.verdict?.status ?? 'no_data'}`}
                          role="img"
                          aria-label={`${labelOf(r.profile_id)}: ${STATUS_WORDS[(r.verdict?.status ?? 'no_data') as VerdictStatus]}`}
                        />
                      ))}
                    </span>
                  </span>
                </button>
              ))}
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
                  <button type="button" className="link-btn danger" onClick={() => void removeReaction(r.id)}>
                    Delete
                  </button>
                </div>
              ))}
            </div>
          );
        })}

      {scans !== null && household.length === 0 && reactions.length === 0 && (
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
