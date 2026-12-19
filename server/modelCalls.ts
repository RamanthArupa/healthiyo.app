import { admin } from './supabaseAdmin';

export type ModelCallKind = 'label' | 'label_escalate' | 'onboarding' | 'asr';

export interface ModelCallRecord {
  ownerId: string;
  scanId?: string | null;
  kind: ModelCallKind;
  modelRequested: string;
  modelServed: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
  escalated: boolean;
}

const INPUT_RATE = Number(process.env.LLM_INPUT_USD_PER_MTOK ?? 0);
const OUTPUT_RATE = Number(process.env.LLM_OUTPUT_USD_PER_MTOK ?? 0);

/** Uses usage.cost when the provider returns it, otherwise optional per-million-token rates. */
export function computeCost(usage: unknown): number | null {
  if (!usage || typeof usage !== 'object') return null;
  const u = usage as Record<string, unknown>;
  if (typeof u.cost === 'number' && Number.isFinite(u.cost)) return u.cost;
  const prompt = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : null;
  const completion = typeof u.completion_tokens === 'number' ? u.completion_tokens : null;
  if (prompt === null && completion === null) return null;
  if (INPUT_RATE === 0 && OUTPUT_RATE === 0) return null;
  return ((prompt ?? 0) * INPUT_RATE + (completion ?? 0) * OUTPUT_RATE) / 1_000_000;
}

export async function recordModelCall(call: ModelCallRecord): Promise<void> {
  if (!admin) return;
  const { error } = await admin.from('model_calls').insert({
    owner_id: call.ownerId,
    scan_id: call.scanId ?? null,
    kind: call.kind,
    model_requested: call.modelRequested,
    model_served: call.modelServed,
    prompt_tokens: call.promptTokens,
    completion_tokens: call.completionTokens,
    cost_usd: call.costUsd,
    latency_ms: call.latencyMs,
    escalated: call.escalated,
  });
  if (error) console.error('Failed to record model call', error);
}

export function usageNumbers(usage: unknown): { promptTokens: number | null; completionTokens: number | null; costUsd: number | null } {
  const u = usage && typeof usage === 'object' ? (usage as Record<string, unknown>) : {};
  return {
    promptTokens: typeof u.prompt_tokens === 'number' ? u.prompt_tokens : null,
    completionTokens: typeof u.completion_tokens === 'number' ? u.completion_tokens : null,
    costUsd: computeCost(usage),
  };
}
