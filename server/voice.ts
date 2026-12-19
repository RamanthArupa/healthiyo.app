// Voice setup server routes: Whisper translation (speech -> English text) and
// mapping a spoken answer onto the fixed profile options. Audio is never stored.

import OpenAI from 'openai';
import type { RequestHandler } from 'express';
import {
  AGE_BANDS,
  ALLERGIES,
  CONDITIONS,
  DIETS,
  GOALS,
  SEXES,
  ageBandFromSpeech,
  emptyProfileData,
  normalizeProfileData,
  sexFromSpeech,
  type ProfileData,
} from '../shared/profile';
import { isUncertainWording, redactNicknames, triggerStatusFromText } from '../shared/voice';
import { recordModelCall, usageNumbers } from './modelCalls';

const MAX_AUDIO_BYTES = 1024 * 1024; // 1 MB
const MAX_SECONDS = 25;

const DEFAULT_ASR_BASE = 'https://audio-prod.us-virginia-1.direct.fireworks.ai';

function isGeminiBase(baseUrl: string): boolean {
  return /generativelanguage\.googleapis\.com/i.test(baseUrl);
}

/** Gemini generateContent with inline WAV audio: transcribe in any language and translate to English. */
async function geminiTranslate(baseUrl: string, model: string, apiKey: string, audio: Buffer) {
  const base = baseUrl.replace(/\/+$/, '').replace(/\/v1beta$/, '');
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: 'This is a short spoken answer about a family member\'s health profile. It may be in any language. Transcribe it and translate it into English. Return JSON with the English text and the spoken language name in English.',
          },
          { inline_data: { mime_type: 'audio/wav', data: audio.toString('base64') } },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { text: { type: 'STRING' }, language: { type: 'STRING' } },
        required: ['text', 'language'],
      },
    },
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('Gemini ASR request failed', res.status, detail.slice(0, 300));
    return null;
  }
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const raw = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  try {
    const parsed = JSON.parse(raw) as { text?: unknown; language?: unknown };
    return {
      text: typeof parsed.text === 'string' ? parsed.text.trim() : '',
      language: typeof parsed.language === 'string' ? parsed.language : null,
      promptTokens: json.usageMetadata?.promptTokenCount ?? null,
      completionTokens: json.usageMetadata?.candidatesTokenCount ?? null,
      served: model,
    };
  } catch {
    console.error('Gemini ASR returned unreadable JSON');
    return null;
  }
}

function asrConfig() {
  return {
    baseUrl: (process.env.ASR_BASE_URL ?? DEFAULT_ASR_BASE).replace(/\/+$/, ''),
    model: process.env.ASR_MODEL ?? 'whisper-v3',
    // A dedicated ASR key if given (any OpenAI-compatible Whisper host), else the Fireworks key.
    apiKey: process.env.ASR_API_KEY || process.env.LLM_API_KEY,
  };
}

/** Seconds of audio in a 16-bit PCM WAV buffer (0 when the header can't be read). */
export function wavSeconds(buf: Buffer): number {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return 0;
  const byteRate = buf.readUInt32LE(28);
  if (!byteRate) return 0;
  return Math.max(0, buf.length - 44) / byteRate;
}

/** POST /api/voice/transcribe — WAV in (base64 JSON), English text out via Whisper translation. */
export const voiceTranscribe: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const { baseUrl, model, apiKey } = asrConfig();
  if (!apiKey) {
    res.status(503).json({ error: 'Voice is not configured' });
    return;
  }

  const raw = typeof req.body?.audio === 'string' ? req.body.audio : '';
  const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  if (!base64) {
    res.status(400).json({ error: 'Send an audio clip' });
    return;
  }
  let audio: Buffer;
  try {
    audio = Buffer.from(base64, 'base64');
  } catch {
    res.status(400).json({ error: 'Send an audio clip' });
    return;
  }
  if (audio.length === 0) {
    res.status(400).json({ error: 'Send an audio clip' });
    return;
  }
  if (audio.length > MAX_AUDIO_BYTES) {
    res.status(413).json({ error: 'Audio is too long (max 25 seconds)' });
    return;
  }
  if (wavSeconds(audio) > MAX_SECONDS) {
    res.status(400).json({ error: 'Audio is too long (max 25 seconds)' });
    return;
  }

  const started = Date.now();
  try {
    if (isGeminiBase(baseUrl)) {
      const result = await geminiTranslate(baseUrl, model, apiKey, audio);
      if (!result) {
        res.status(502).json({ error: 'Could not transcribe the audio, try again' });
        return;
      }
      await recordModelCall({
        ownerId,
        kind: 'asr',
        modelRequested: model,
        modelServed: result.served,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        costUsd: null,
        latencyMs: Date.now() - started,
        escalated: false,
      });
      res.json({ text: result.text, language: result.language });
      return;
    }
    const buildForm = () => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/wav' }), 'audio.wav');
      form.append('model', model);
      form.append('temperature', '0');
      form.append('response_format', 'verbose_json');
      return form;
    };
    // The audio-prod direct host is tried first; if it refuses, the standard Fireworks inference base is tried too.
    const bases = baseUrl === DEFAULT_ASR_BASE ? [baseUrl, 'https://api.fireworks.ai/inference/v1'] : [baseUrl];
    // A base that already ends in /v1 (e.g. https://api.fireworks.ai/inference/v1) gets /audio/translations appended.
    const endpointFor = (base: string) => `${base.replace(/\/+$/, '')}${/\/v1$/.test(base) ? '' : '/v1'}/audio/translations`;
    let resAsr: Response | null = null;
    for (const base of bases) {
      const attempt = await fetch(endpointFor(base), {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: buildForm(),
        signal: AbortSignal.timeout(30_000),
      });
      if (attempt.ok) {
        resAsr = attempt;
        break;
      }
      const detail = await attempt.text().catch(() => '');
      console.error('ASR request failed', base, attempt.status, detail.slice(0, 300));
    }
    if (!resAsr) {
      res.status(502).json({ error: 'Could not transcribe the audio, try again' });
      return;
    }
    const json = (await resAsr.json()) as { text?: unknown; language?: unknown; model?: unknown };
    const text = typeof json.text === 'string' ? json.text.trim() : '';
    const language = typeof json.language === 'string' ? json.language : null;
    await recordModelCall({
      ownerId,
      kind: 'asr',
      modelRequested: model,
      modelServed: typeof json.model === 'string' ? json.model : model,
      promptTokens: null,
      completionTokens: null,
      costUsd: null,
      latencyMs: Date.now() - started,
      escalated: false,
    });
    res.json({ text, language });
  } catch (err) {
    console.error('Voice transcribe failed', err);
    res.status(502).json({ error: 'Could not transcribe the audio, try again' });
  }
};

// ---------------------------------------------------------------------------
// Spoken answer -> fixed profile options (MODEL_ONBOARDING, strict schema)
// ---------------------------------------------------------------------------

type ParseQuestion = 'ageBand' | 'sex' | 'conditions' | 'allergies' | 'diets' | 'goal' | 'triggers';

const PARSE_QUESTIONS = new Set<ParseQuestion>(['ageBand', 'sex', 'conditions', 'allergies', 'diets', 'goal', 'triggers']);

const item = (enumValues?: readonly string[]) => ({
  type: 'object',
  additionalProperties: false,
  required: ['value', 'uncertain'],
  properties: {
    value: enumValues ? { type: ['string', 'null'], enum: [...enumValues, null] } : { type: ['string', 'null'] },
    uncertain: { type: 'boolean' },
  },
});

const itemList = (enumValues: readonly string[]) => ({
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['value', 'uncertain'],
    properties: { value: { type: 'string', enum: [...enumValues] }, uncertain: { type: 'boolean' } },
  },
});

const SCHEMAS: Record<ParseQuestion, Record<string, unknown>> = {
  ageBand: { type: 'object', additionalProperties: false, required: ['ageBand'], properties: { ageBand: item(AGE_BANDS) } },
  sex: { type: 'object', additionalProperties: false, required: ['sex'], properties: { sex: item(SEXES) } },
  conditions: {
    type: 'object',
    additionalProperties: false,
    required: ['conditions', 'pregnant'],
    properties: { conditions: itemList(CONDITIONS), pregnant: item() },
  },
  allergies: { type: 'object', additionalProperties: false, required: ['allergies'], properties: { allergies: itemList(ALLERGIES) } },
  diets: { type: 'object', additionalProperties: false, required: ['diets'], properties: { diets: itemList(DIETS) } },
  goal: { type: 'object', additionalProperties: false, required: ['goal'], properties: { goal: item(GOALS) } },
  triggers: {
    type: 'object',
    additionalProperties: false,
    required: ['triggerFoods'],
    properties: {
      triggerFoods: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['food', 'uncertain'],
          properties: { food: { type: 'string' }, uncertain: { type: 'boolean' } },
        },
      },
    },
  },
};

const PARSE_PROMPT = `You map one spoken answer about a family member onto fixed profile options for a food app.
The answer has been translated to English and nicknames were replaced with "the person".
Only pick values from the fixed lists. If the answer says nothing for this question, return null or an empty array.
Mark uncertain true when the speaker sounds unsure ("I think", "maybe", "might", "not sure").
For trigger foods, return the food words the person mentioned (short, lowercase, e.g. "milk").
Never give advice. Never output anything outside the schema.

Fixed lists:
- ageBand: ${AGE_BANDS.join(', ')}
- sex: ${SEXES.join(', ')}
- conditions: ${CONDITIONS.join(', ')}
- allergies: ${ALLERGIES.join(', ')}
- diets: ${DIETS.join(', ')}
- goal: ${GOALS.join(', ')}`;

function onboardingClient(): OpenAI | null {
  const baseURL = process.env.LLM_BASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  return baseURL && apiKey ? new OpenAI({ baseURL, apiKey }) : null;
}

/** POST /api/voice/parse — redacts nicknames, asks the model for fixed-option values, validates them. */
export const voiceParse: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const question = String(req.body?.question ?? '') as ParseQuestion;
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1000) : '';
  const nicknames = Array.isArray(req.body?.nicknames)
    ? (req.body.nicknames as unknown[]).filter((n): n is string => typeof n === 'string').slice(0, 20)
    : [];

  if (!PARSE_QUESTIONS.has(question)) {
    res.status(400).json({ error: 'Unknown question' });
    return;
  }
  if (!text) {
    res.json({ ok: false });
    return;
  }
  const client = onboardingClient();
  if (!client) {
    res.status(503).json({ error: 'Voice answers are not available right now' });
    return;
  }

  // Nicknames are never sent to the model.
  const redacted = redactNicknames(text, nicknames);
  const model = process.env.MODEL_ONBOARDING ?? 'auto';
  const started = Date.now();

  try {
    const { data: completion, response } = await client.chat.completions
      .create({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: PARSE_PROMPT },
          { role: 'user', content: `Question: ${question}\nAnswer: ${redacted}` },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'voice_answer', strict: true, schema: SCHEMAS[question] },
        },
      })
      .withResponse();

    await recordModelCall({
      ownerId,
      kind: 'onboarding',
      modelRequested: model,
      modelServed: response.headers.get('x-firerouter-served-model') ?? completion.model ?? null,
      ...usageNumbers(completion.usage),
      latencyMs: Date.now() - started,
      escalated: false,
    });

    const parsed = JSON.parse(completion.choices[0]?.message?.content ?? '{}') as Record<string, unknown>;
    const uncertainWord = isUncertainWording(redacted);
    let patch: Partial<ProfileData> = {};
    let uncertain = uncertainWord;

    const uncertainOf = (v: unknown) => Boolean(v && typeof v === 'object' && (v as { uncertain?: unknown }).uncertain === true);

    if (question === 'ageBand') {
      const v = (parsed.ageBand as { value?: unknown; uncertain?: unknown } | undefined)?.value;
      const guessed = typeof v === 'string' && (AGE_BANDS as readonly string[]).includes(v) ? (v as ProfileData['ageBand']) : ageBandFromSpeech(redacted);
      if (guessed) patch = { ageBand: guessed };
      uncertain = uncertain || uncertainOf(parsed.ageBand);
    } else if (question === 'sex') {
      const v = (parsed.sex as { value?: unknown; uncertain?: unknown } | undefined)?.value;
      const guessed = typeof v === 'string' && (SEXES as readonly string[]).includes(v) ? (v as ProfileData['sex']) : sexFromSpeech(redacted);
      if (guessed) patch = { sex: guessed };
      uncertain = uncertain || uncertainOf(parsed.sex);
    } else if (question === 'conditions') {
      const list = Array.isArray(parsed.conditions) ? parsed.conditions : [];
      const conditions = list
        .map((x) => (x as { value?: unknown }).value)
        .filter((v): v is string => typeof v === 'string' && (CONDITIONS as readonly string[]).includes(v));
      const pregnantVal = (parsed.pregnant as { value?: unknown } | undefined)?.value;
      patch = {
        conditions: [...new Set(conditions)] as ProfileData['conditions'],
        ...(typeof pregnantVal === 'boolean' ? { pregnant: pregnantVal } : {}),
      };
      uncertain = uncertain || list.some(uncertainOf) || uncertainOf(parsed.pregnant);
    } else if (question === 'allergies') {
      const list = Array.isArray(parsed.allergies) ? parsed.allergies : [];
      const allergies = list
        .map((x) => (x as { value?: unknown }).value)
        .filter((v): v is string => typeof v === 'string' && (ALLERGIES as readonly string[]).includes(v));
      patch = { allergies: [...new Set(allergies)] as ProfileData['allergies'] };
      uncertain = uncertain || list.some(uncertainOf);
    } else if (question === 'diets') {
      const list = Array.isArray(parsed.diets) ? parsed.diets : [];
      const diets = list
        .map((x) => (x as { value?: unknown }).value)
        .filter((v): v is string => typeof v === 'string' && (DIETS as readonly string[]).includes(v));
      patch = { diets: [...new Set(diets)] as ProfileData['diets'] };
      uncertain = uncertain || list.some(uncertainOf);
    } else if (question === 'goal') {
      const v = (parsed.goal as { value?: unknown; uncertain?: unknown } | undefined)?.value;
      if (typeof v === 'string' && (GOALS as readonly string[]).includes(v)) patch = { goal: v as ProfileData['goal'] };
      uncertain = uncertain || uncertainOf(parsed.goal);
    } else if (question === 'triggers') {
      const list = Array.isArray(parsed.triggerFoods) ? parsed.triggerFoods : [];
      const baseStatus = triggerStatusFromText(redacted);
      const seen = new Set<string>();
      const triggerFoods: ProfileData['triggerFoods'] = [];
      for (const raw of list) {
        const itemObj = raw as { food?: unknown; uncertain?: unknown };
        const food = typeof itemObj.food === 'string' ? itemObj.food.trim().toLowerCase().slice(0, 80) : '';
        if (!food || seen.has(food)) continue;
        seen.add(food);
        const status = baseStatus === 'confirmed' && itemObj.uncertain !== true ? 'confirmed' : 'suspected';
        triggerFoods.push({ food, status });
      }
      patch = { triggerFoods };
      uncertain = uncertain || list.some(uncertainOf);
    }

    // Validate the model output against the same rules as the tap editor.
    const candidate = { ...emptyProfileData('adult'), ...patch };
    const normalized = normalizeProfileData(candidate);
    if (!normalized.ok) {
      res.json({ ok: false });
      return;
    }
    const safe: Partial<ProfileData> = {};
    if ('ageBand' in patch) safe.ageBand = normalized.data.ageBand;
    if ('conditions' in patch) safe.conditions = normalized.data.conditions;
    if ('pregnant' in patch) safe.pregnant = normalized.data.pregnant;
    if ('allergies' in patch) safe.allergies = normalized.data.allergies;
    if ('diets' in patch) safe.diets = normalized.data.diets;
    if ('goal' in patch) safe.goal = normalized.data.goal;
    if ('triggerFoods' in patch) safe.triggerFoods = normalized.data.triggerFoods;

    res.json({ ok: true, patch: safe, uncertain, redactedText: redacted });
  } catch (err) {
    console.error('Voice parse failed', err);
    res.status(502).json({ error: 'Could not understand that answer, try again' });
  }
};
