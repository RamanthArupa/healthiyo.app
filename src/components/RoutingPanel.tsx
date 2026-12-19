import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useBackLayer } from '../lib/useBackLayer';
import BackButton from './BackButton';

interface ModelCallRow {
  id: number;
  scan_id: string | null;
  kind: string;
  model_requested: string;
  model_served: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cost_usd: number | string | null;
  latency_ms: number;
  escalated: boolean;
  created_at: string;
}

interface Props {
  onClose: () => void;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function costOf(row: ModelCallRow): number | null {
  if (row.cost_usd === null || row.cost_usd === undefined) return null;
  const n = Number(row.cost_usd);
  return Number.isFinite(n) ? n : null;
}

export default function RoutingPanel({ onClose }: Props) {
  const close = useBackLayer({ id: 'routing-panel', kind: 'screen', active: true, onClose });
  const [calls, setCalls] = useState<ModelCallRow[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!supabase) {
        setError('Supabase env vars are missing');
        setLoading(false);
        return;
      }
      const { data, error: err } = await supabase
        .from('model_calls')
        .select('id, scan_id, kind, model_requested, model_served, prompt_tokens, completion_tokens, cost_usd, latency_ms, escalated, created_at')
        .order('created_at', { ascending: false })
        .limit(300);
      if (err) setError(err.message);
      else setCalls((data ?? []) as ModelCallRow[]);
      setLoading(false);
    })();
  }, []);

  // Group label calls by scan; the last 20 label scans drive the stats.
  const byScan = new Map<string, ModelCallRow[]>();
  for (const c of calls) {
    if (!c.scan_id) continue;
    const list = byScan.get(c.scan_id) ?? [];
    list.push(c);
    byScan.set(c.scan_id, list);
  }
  const recentScans = [...byScan.entries()]
    .sort((a, b) => (b[1][0]?.created_at ?? '').localeCompare(a[1][0]?.created_at ?? ''))
    .slice(0, 20)
    .map(([, list]) => list);

  const recentCalls = recentScans.flat();
  const latencies = recentCalls.map((c) => c.latency_ms).sort((a, b) => a - b);
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const escalatedScans = recentScans.filter((list) => list.some((c) => c.escalated)).length;
  const escalationRate = recentScans.length > 0 ? (escalatedScans / recentScans.length) * 100 : null;

  const scanCosts = recentScans.map((list) => {
    const costs = list.map(costOf).filter((c): c is number => c !== null);
    return costs.length > 0 ? costs.reduce((a, b) => a + b, 0) : null;
  });
  const knownCosts = scanCosts.filter((c): c is number => c !== null);
  const costPerScan = knownCosts.length > 0 ? knownCosts.reduce((a, b) => a + b, 0) / knownCosts.length : null;

  return (
    <div className="sheet">
      <div className="sheet-head">
        <BackButton onClick={close} />
        <span className="step-count">Routing panel</span>
      </div>

      <h2>Routing panel</h2>
      {loading && <p className="hint">Loading…</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {!loading && !error && (
        <>
          <div className="stats-grid">
            <div className="card stat-card">
              <p className="hint">Cost per scan</p>
              <strong>{costPerScan === null ? 'Not reported' : `$${costPerScan.toFixed(5)}`}</strong>
              <span className="hint">last {recentScans.length} label scans</span>
            </div>
            <div className="card stat-card">
              <p className="hint">p50 latency</p>
              <strong>{p50 === null ? '—' : `${p50} ms`}</strong>
              <span className="hint">per model call</span>
            </div>
            <div className="card stat-card">
              <p className="hint">p95 latency</p>
              <strong>{p95 === null ? '—' : `${p95} ms`}</strong>
              <span className="hint">per model call</span>
            </div>
            <div className="card stat-card">
              <p className="hint">Escalation rate</p>
              <strong>{escalationRate === null ? '—' : `${escalationRate.toFixed(0)}%`}</strong>
              <span className="hint">{escalatedScans} of {recentScans.length} scans</span>
            </div>
          </div>

          <div className="card">
            <h3>Recent model calls</h3>
            {calls.length === 0 ? (
              <p className="hint">No model calls recorded yet.</p>
            ) : (
              <ul className="plain-list">
                {calls.slice(0, 50).map((c) => (
                  <li key={c.id} className="call-row">
                    <div>
                      <strong>{c.model_served ?? 'unknown model'}</strong>
                      <span className="hint">
                        {' '}
                        · {c.kind}
                        {c.escalated ? ' · escalated' : ''} · requested {c.model_requested}
                      </span>
                    </div>
                    <div className="hint">
                      {new Date(c.created_at).toLocaleString('en-GB')} · {c.prompt_tokens ?? '—'} in / {c.completion_tokens ?? '—'} out ·{' '}
                      {costOf(c) === null ? '—' : `$${(costOf(c) as number).toFixed(5)}`} · {c.latency_ms} ms
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
