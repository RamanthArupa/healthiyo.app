// /admin — admin-only observability dashboard (aggregates only).
// Lazy-loaded: normal users never download this bundle.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, supabase } from '../lib/supabase';
import { deltaDirection, kAnon } from '../../shared/analytics';
import './admin.css';

type Range = 'today' | '7d' | '28d';

interface Kpi {
  value: number | string;
  prev: number | string;
}
interface Payload {
  range: string;
  kpis: Record<string, Kpi>;
  scans_daily: { day: string; barcode: number; label: number }[];
  verdict_mix: { status: string; count: number }[];
  routing: { rows: { kind: string; model_served: string; calls: number; escalation_pct: number; p50: number; p95: number; avg_cost: number }[]; escalation_recent: number };
  funnel: Record<string, string>;
  cohorts: { week: string; households: string; week2: string; week3: string }[];
  errors: { route: string; code: string; count: number; last_seen: string }[];
  credits: {
    revenue?: { currency: string; amount: number }[];
    packs?: { pack: string; sold: number }[];
    credits_spent?: number;
    locked_shown?: number;
    free_red_shown?: number;
    bought_after_locked_pct?: number;
  };
  menus: { views: number; unlocks: number; qr_scans: number };
}

const STATUS_COLOR: Record<string, string> = {
  red: '#C62828',
  amber: '#B45309',
  green: '#15803D',
  cant_verify: '#6B7280',
  no_data: '#9CA3AF',
  mismatch: '#6B7280',
};
const STATUS_WORD: Record<string, string> = {
  red: 'Red',
  amber: 'Amber',
  green: 'Green',
  cant_verify: 'Can’t verify',
  no_data: 'No data',
  mismatch: 'Mismatch',
};

function num(v: number | string | undefined): number | null {
  if (v === undefined || v === null) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function fmt(v: number | string | undefined, kind: 'int' | 'usd' | 'ms' | 'pct' | 'rate' = 'int'): string {
  if (typeof v === 'string') return v;
  if (v === undefined || v === null) return '—';
  switch (kind) {
    case 'usd':
      return `$${v.toFixed(4)}`;
    case 'ms':
      return `${Math.round(v)} ms`;
    case 'pct':
      return `${Math.round(v)}%`;
    case 'rate':
      return `${(v * 100).toFixed(2)}%`;
    default:
      return v.toLocaleString('en-GB');
  }
}

function Delta({ value, prev, kind, lowerIsBetter }: { value: number | string; prev: number | string; kind: string; lowerIsBetter?: boolean }) {
  const a = num(value);
  const b = num(prev);
  if (a === null || b === null || (typeof value === 'string' && value.includes('<'))) return <span className="adm-delta flat">—</span>;
  const d = deltaDirection(a, b, { lowerIsBetter });
  const pct = b === 0 ? null : Math.round(((a - b) / b) * 100);
  const word = d.direction === 'flat' ? 'no change' : `${d.good ? 'better' : 'worse'}`;
  const arrow = d.direction === 'up' ? '↑' : d.direction === 'down' ? '↓' : '→';
  return (
    <span className={`adm-delta ${d.direction === 'flat' ? 'flat' : d.good ? 'good' : 'bad'}`}>
      {arrow} {pct === null ? word : `${Math.abs(pct)}% ${word}`}
    </span>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const w = 96;
  const h = 28;
  if (values.length === 0) return <svg width={w} height={h} aria-hidden="true" />;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => {
    const x = values.length === 1 ? w : (i / (values.length - 1)) * w;
    const y = h - (v / max) * (h - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="adm-spark">
      <polyline points={pts.join(' ')} fill="none" stroke="var(--blue)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ScansChart({ rows }: { rows: { day: string; barcode: number; label: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const max = Math.max(...rows.map((r) => r.barcode + r.label), 1);
  const W = 560;
  const H = 200;
  const pad = { l: 32, r: 8, t: 8, b: 24 };
  const barW = rows.length > 0 ? (W - pad.l - pad.r) / rows.length : 1;
  const innerW = Math.max(4, barW - 4); // 2 px gap each side
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  return (
    <div>
      <div className="adm-chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="adm-chart" role="img" aria-label="Household scans per day, barcode vs label photo">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={pad.l} x2={W - pad.r} y1={y(max * f)} y2={y(max * f)} stroke="#E3E9F1" strokeWidth="1" />
              <text x={pad.l - 4} y={y(max * f) + 4} textAnchor="end" className="adm-axis">
                {Math.round(max * f)}
              </text>
            </g>
          ))}
          {rows.map((r, i) => {
            const x = pad.l + i * barW + 2;
            const hb = ((r.barcode / max) * (H - pad.t - pad.b)) || 0;
            const hl = ((r.label / max) * (H - pad.t - pad.b)) || 0;
            const yB = H - pad.b - hb;
            const yL = yB - hl;
            return (
              <g key={r.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={pad.l + i * barW} y={pad.t} width={barW} height={H - pad.t - pad.b} fill="transparent" />
                {hb > 0 && <rect x={x} y={yB} width={innerW} height={hb} fill="#006BDD" rx="2" />}
                {hl > 0 && <rect x={x} y={yL} width={innerW} height={hl} fill="#E0782B" rx="2" />}
                {hover === i && (
                  <text x={x + innerW / 2} y={Math.min(yB, yL) - 4} textAnchor="middle" className="adm-tip">
                    {r.day.slice(5)}: {r.barcode} barcode · {r.label} label
                  </text>
                )}
              </g>
            );
          })}
          {rows.map((r, i) =>
            i % Math.ceil(rows.length / 6) === 0 ? (
              <text key={`x${r.day}`} x={pad.l + i * barW + barW / 2} y={H - 6} textAnchor="middle" className="adm-axis">
                {r.day.slice(5)}
              </text>
            ) : null,
          )}
        </svg>
      </div>
      <div className="adm-legend">
        <span><i style={{ background: '#006BDD' }} /> Barcode</span>
        <span><i style={{ background: '#E0782B' }} /> Label photo</span>
        <button type="button" className="adm-table-toggle" onClick={() => setShowTable((v) => !v)}>
          {showTable ? 'Hide table' : 'Show table'}
        </button>
      </div>
      {showTable && (
        <table className="adm-table">
          <thead><tr><th>Day</th><th>Barcode</th><th>Label photo</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}><td>{r.day}</td><td>{kAnon(r.barcode)}</td><td>{kAnon(r.label)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function VerdictMix({ rows }: { rows: { status: string; count: number }[] }) {
  const [showTable, setShowTable] = useState(false);
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <div>
      <div className="adm-vmix">
        {rows.map((r) => (
          <div key={r.status} className="adm-vmix-row">
            <span className="adm-vmix-label">{STATUS_WORD[r.status] ?? r.status}</span>
            <span className="adm-vmix-track">
              <span style={{ width: `${total ? (100 * r.count) / total : 0}%`, background: STATUS_COLOR[r.status] ?? '#6B7280' }} />
            </span>
            <span className="adm-vmix-pct">{total ? Math.round((100 * r.count) / total) : 0}%</span>
          </div>
        ))}
      </div>
      <button type="button" className="adm-table-toggle" onClick={() => setShowTable((v) => !v)}>
        {showTable ? 'Hide table' : 'Show table'}
      </button>
      {showTable && (
        <table className="adm-table">
          <thead><tr><th>Verdict</th><th>Count</th><th>Share</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.status}>
                <td>{STATUS_WORD[r.status] ?? r.status}</td>
                <td>{r.count}</td>
                <td>{total ? Math.round((100 * r.count) / total) : 0}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function AdminApp() {
  const [range, setRange] = useState<Range>('7d');
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState('');
  const busy = useRef(false);

  const load = useCallback(async (r: Range) => {
    if (busy.current) return;
    busy.current = true;
    setError('');
    try {
      const res = await api(`/api/admin/dashboard?range=${r}`);
      if (res.status === 403 || res.status === 401) {
        setDenied(true);
        return;
      }
      if (!res.ok) throw new Error('Could not load the dashboard');
      setData((await res.json()) as Payload);
      setDenied(false);
      setLastUpdated(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the dashboard');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [range, load]);

  // Auto-refresh every 60 s while the tab is visible.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(range);
    }, 60_000);
    return () => window.clearInterval(t);
  }, [range, load]);

  const exportCsv = async () => {
    try {
      const res = await api(`/api/admin/export.csv?range=${range}`);
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `healthiyo-admin-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the CSV');
    }
  };

  const spark = useMemo(() => {
    const rows = data?.scans_daily ?? [];
    return rows.slice(-7).map((r) => r.barcode + r.label);
  }, [data]);

  const kpiTiles: { key: string; label: string; kind: 'int' | 'usd' | 'ms' | 'pct' | 'rate'; lower?: boolean; hint?: string }[] = [
    { key: 'household_scans', label: 'Household scans', kind: 'int' },
    { key: 'active_households', label: 'Active households', kind: 'int' },
    { key: 'week2_return', label: 'Week-2 return', kind: 'pct' },
    { key: 'cost_per_scan', label: 'Fireworks cost / scan', kind: 'usd', lower: true },
    { key: 'p95_label', label: 'p95 /api/label/read', kind: 'ms', lower: true },
    { key: 'p95_scan', label: 'p95 /api/scan', kind: 'ms', lower: true },
  ];

  return (
    <div className="adm">
      <header className="adm-head">
        <div className="adm-brand">
          <img src="/brand/mark-128.png" alt="" width={32} height={32} />
          <img src="/brand/wordmark-480.png" alt="Healthiyo" width={126} height={20} />
          <span className="pill adm-pill">Admin</span>
        </div>
        <div className="adm-controls">
          <div className="seg-switch" role="tablist" aria-label="Date range">
            {(['today', '7d', '28d'] as Range[]).map((r) => (
              <button key={r} type="button" role="tab" aria-selected={range === r} className={range === r ? 'on' : ''} onClick={() => setRange(r)}>
                {r === 'today' ? 'Today' : r === '7d' ? '7 days' : '28 days'}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportCsv()}>
            Export CSV
          </button>
        </div>
        <span className="adm-privacy" role="note">
          Aggregates only · no names, no profile details
        </span>
      </header>

      {denied && (
        <div className="card adm-msg">
          <strong>Admin access required</strong>
          <p className="hint">Sign in on this device with an account whose app_metadata.role is "admin", then reload.</p>
        </div>
      )}
      {error && <div className="banner banner-error" role="alert">{error}</div>}
      {!denied && loading && !data && <p className="hint">Loading…</p>}

      {!denied && data && (
        <>
          <p className="hint adm-updated">
            {lastUpdated && `Updated ${lastUpdated} · refreshes every 60 s`}
            {data.kpis.error_rate && ` · error rate ${fmt(data.kpis.error_rate.value, 'rate')}`}
          </p>

          {/* Row 1: KPI tiles */}
          <section className="adm-row adm-kpis">
            {kpiTiles.map((t) => {
              const k = data.kpis[t.key] ?? { value: 0, prev: 0 };
              return (
                <div key={t.key} className="card adm-kpi">
                  <p className="adm-kpi-label">{t.label}</p>
                  <p className="adm-kpi-value">{fmt(k.value, t.kind)}</p>
                  <div className="adm-kpi-foot">
                    <Delta value={k.value} prev={k.prev} kind={t.kind} lowerIsBetter={t.lower} />
                    <Sparkline values={t.key === 'household_scans' ? spark : [num(k.prev) ?? 0, num(k.value) ?? 0]} />
                  </div>
                </div>
              );
            })}
          </section>

          {/* Row 2: scans per day + verdict mix */}
          <section className="adm-row adm-two">
            <div className="card">
              <h2>Household scans per day</h2>
              <ScansChart rows={data.scans_daily} />
            </div>
            <div className="card">
              <h2>Verdict mix</h2>
              <VerdictMix rows={data.verdict_mix} />
            </div>
          </section>

          {/* Row 3: routing + funnel */}
          <section className="adm-row adm-two">
            <div className="card">
              <h2>Model routing</h2>
              <p className="hint">Escalation rate, last 20 label scans: {data.routing.escalation_recent}%</p>
              <table className="adm-table">
                <thead>
                  <tr><th>Kind</th><th>Served model</th><th>Calls</th><th>Escalated</th><th>p50</th><th>p95</th><th>Avg cost</th></tr>
                </thead>
                <tbody>
                  {data.routing.rows.map((r) => (
                    <tr key={`${r.kind}-${r.model_served}`}>
                      <td>{r.kind}</td><td>{r.model_served}</td><td>{r.calls}</td><td>{r.escalation_pct}%</td>
                      <td>{r.p50} ms</td><td>{r.p95} ms</td><td>${r.avg_cost}</td>
                    </tr>
                  ))}
                  {data.routing.rows.length === 0 && (
                    <tr><td colSpan={7} className="hint">No model calls in this range.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h2>First-week funnel</h2>
              <div className="adm-funnel">
                {(['app_open', 'profile_created', 'first_scan', 'account_saved', 'purchase'] as const).map((k) => (
                  <div key={k} className="adm-funnel-row">
                    <span>{k.replace(/_/g, ' ')}</span>
                    <span className="adm-funnel-bar"><span style={{ width: `${data.funnel.app_open && data.funnel.app_open !== '<5' ? Math.min(100, (Number(data.funnel[k]) / Number(data.funnel.app_open)) * 100) : 0}%` }} /></span>
                    <strong>{data.funnel[k]}</strong>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Row 4: errors, credits, cohorts, menus */}
          <section className="adm-row adm-two">
            <div className="card">
              <h2>Errors (last 24 h)</h2>
              <table className="adm-table">
                <thead><tr><th>Route</th><th>Code</th><th>Count</th><th>Last seen</th></tr></thead>
                <tbody>
                  {data.errors.map((e) => (
                    <tr key={`${e.route}-${e.code}`}>
                      <td>{e.route}</td><td>{e.code}</td><td>{e.count}</td><td>{new Date(e.last_seen).toLocaleString('en-GB')}</td>
                    </tr>
                  ))}
                  {data.errors.length === 0 && <tr><td colSpan={4} className="hint">No errors in the last 24 hours.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h2>Credits and purchases</h2>
              <div className="adm-credits">
                <div><span className="hint">Revenue</span><strong>{(data.credits.revenue ?? []).map((r) => `${r.currency} ${r.amount}`).join(' · ') || '—'}</strong></div>
                <div><span className="hint">Packs sold</span><strong>{(data.credits.packs ?? []).map((p) => `${p.pack}: ${p.sold}`).join(' · ') || '—'}</strong></div>
                <div><span className="hint">Credits spent</span><strong>{data.credits.credits_spent ?? 0}</strong></div>
                <div><span className="hint">Locked results shown</span><strong>{data.credits.locked_shown ?? 0}</strong></div>
                <div><span className="hint">Red shown free</span><strong>{data.credits.free_red_shown ?? 0}</strong></div>
                <div><span className="hint">Bought within 24 h of locked</span><strong>{data.credits.bought_after_locked_pct ?? 0}%</strong></div>
              </div>
            </div>
          </section>

          <section className="adm-row adm-two">
            <div className="card">
              <h2>Return rate by cohort</h2>
              <table className="adm-table">
                <thead><tr><th>First-scan week</th><th>Households</th><th>Week 2</th><th>Week 3</th></tr></thead>
                <tbody>
                  {data.cohorts.map((c) => (
                    <tr key={c.week}><td>{c.week.slice(0, 10)}</td><td>{c.households}</td><td>{c.week2}</td><td>{c.week3}</td></tr>
                  ))}
                  {data.cohorts.length === 0 && <tr><td colSpan={4} className="hint">No cohorts in this range.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h2>Menus</h2>
              <div className="adm-credits">
                <div><span className="hint">Views</span><strong>{data.menus.views}</strong></div>
                <div><span className="hint">Unlocks</span><strong>{data.menus.unlocks}</strong></div>
                <div><span className="hint">QR scans</span><strong>{data.menus.qr_scans}</strong></div>
              </div>
            </div>
          </section>

          <footer className="adm-foot">
            <img src="/brand/lockup-960.png" alt="Healthiyo" width={120} />
            <p className="hint">Aggregates only. Groups under 5 households show as &lt;5. {supabase ? '' : 'Supabase env missing.'}</p>
          </footer>
        </>
      )}
    </div>
  );
}
