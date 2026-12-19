import OpenAI from 'openai';
import type { RequestHandler } from 'express';
import {
  LABEL_FIELD_KEYS,
  LABEL_FIELD_LABELS,
  buildLabelFood,
  compareWithDatabase,
  mergeLabelReads,
  needsEscalation,
  parseLabelRead,
  type LabelRead,
} from '../shared/label';
import { lookupProduct } from './product';
import { recordModelCall, usageNumbers, type ModelCallKind } from './modelCalls';
import { evaluateFood } from '../shared/foodVerdict';
import { buildHousehold } from '../shared/household';
import { scanRef, labelScanRef } from '../shared/credits';
import { creditsBalanceFor, gateFor, loadProfiles, refAlreadyPaid, saveScans } from './scan';
import { recordGateOutcome } from './observability';

const baseURL = process.env.LLM_BASE_URL;
const apiKey = process.env.LLM_API_KEY;
const client = baseURL && apiKey ? new OpenAI({ baseURL, apiKey }) : null;
const MODEL_LABEL = process.env.MODEL_LABEL ?? 'auto';
const MODEL_LABEL_ESCALATE = process.env.MODEL_LABEL_ESCALATE ?? 'auto';

const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const stringField = { type: 'object', additionalProperties: false, required: ['value', 'confidence'], properties: { value: { type: ['string', 'null'] }, confidence: { type: 'number' } } };
const numberField = { type: 'object', additionalProperties: false, required: ['value', 'confidence'], properties: { value: { type: ['number', 'null'] }, confidence: { type: 'number' } } };
const boolField = { type: 'object', additionalProperties: false, required: ['value', 'confidence'], properties: { value: { type: ['boolean', 'null'] }, confidence: { type: 'number' } } };
const basisField = {
  type: 'object',
  additionalProperties: false,
  required: ['value', 'confidence'],
  properties: { value: { type: ['string', 'null'], enum: ['per_100', 'per_serving', 'unknown', null] }, confidence: { type: 'number' } },
};

const labelSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['folded_or_hidden', 'fields'],
  properties: {
    folded_or_hidden: { type: 'boolean' },
    fields: {
      type: 'object',
      additionalProperties: false,
      required: [...LABEL_FIELD_KEYS],
      properties: {
        name: stringField,
        brand: stringField,
        basis: basisField,
        energy_kcal: numberField,
        fat: numberField,
        saturates: numberField,
        sugars: numberField,
        salt: numberField,
        sodium_mg: numberField,
        protein: numberField,
        serving_size_g: numberField,
        ingredients: stringField,
        allergen_panel: stringField,
        may_contain: stringField,
        is_drink: boolField,
        caffeine_per_serving_mg: numberField,
      },
    },
  },
} as const;

const SYSTEM_PROMPT = `You read food packaging label photos and return JSON only.
Rules:
- Transcribe only what is visible. Never guess: if a field is not visible or not readable, return value null and confidence 0.
- Every field has a value and a confidence from 0 to 1. Lower the confidence when text is blurry, angled, small, cropped or folded.
- Set folded_or_hidden to true if the label is folded, torn, curved away, partly hidden or cropped in the photo.
- basis: "per_100" if the nutrition table is per 100 g or 100 ml, "per_serving" if it is per serving, otherwise "unknown".
- Nutrient values are numbers in grams (salt in g, sodium in mg, energy in kcal, caffeine in mg per serving).
- ingredients: the full ingredient list exactly as printed. allergen_panel: the "Contains ..." allergen statement if printed. may_contain: any "May contain ..." statement.
- is_drink: true if the product is a liquid beverage (ml / drink / juice / milk / soda etc.).
- name and brand: product name and brand if visible.`;

interface ImageInput {
  kind: string;
  dataUrl: string;
}

interface CallResult {
  read: LabelRead;
  modelRequested: string;
  modelServed: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
  escalated: boolean;
  kind: ModelCallKind;
}

async function readLabelImage(image: ImageInput, model: string, kind: ModelCallKind): Promise<CallResult> {
  const started = Date.now();
  const escalated = kind === 'label_escalate';
  try {
    if (!client) throw new Error('LLM is not configured');
    const { data, response } = await client.chat.completions
      .create({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: `Photo type: ${image.kind}. Read this label.` },
              { type: 'image_url', image_url: { url: image.dataUrl } },
            ],
          },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'label_read', strict: true, schema: labelSchema },
        },
      })
      .withResponse();

    const usage = usageNumbers(data.usage);
    const content = data.choices[0]?.message?.content ?? '';
    let read: LabelRead;
    try {
      read = parseLabelRead(JSON.parse(content));
    } catch {
      // Unreadable answer: treat as folded so escalation runs and nothing is trusted.
      read = { foldedOrHidden: true, fields: {} };
    }
    return {
      read,
      modelRequested: model,
      modelServed: response.headers.get('x-firerouter-served-model') ?? data.model ?? null,
      ...usage,
      latencyMs: Date.now() - started,
      escalated,
      kind,
    };
  } catch (err) {
    console.error('Label read failed', err);
    return {
      read: { foldedOrHidden: true, fields: {} },
      modelRequested: model,
      modelServed: null,
      promptTokens: null,
      completionTokens: null,
      costUsd: null,
      latencyMs: Date.now() - started,
      escalated,
      kind,
    };
  }
}

/** POST /api/label/read — reads up to 3 label photos, escalates when unsure. */
export const labelRead: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const images: ImageInput[] = Array.isArray(req.body?.images)
    ? req.body.images.filter((i: unknown): i is ImageInput => Boolean(i && typeof i === 'object' && typeof (i as ImageInput).dataUrl === 'string'))
    : [];

  if (images.length < 1 || images.length > MAX_IMAGES) {
    res.status(400).json({ error: `Send 1 to ${MAX_IMAGES} photos` });
    return;
  }
  for (const image of images) {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(image.dataUrl)) {
      res.status(400).json({ error: 'Photos must be JPEG data URLs' });
      return;
    }
    const base64 = image.dataUrl.slice(image.dataUrl.indexOf(',') + 1);
    if (base64.length * 0.75 > MAX_IMAGE_BYTES) {
      res.status(413).json({ error: 'A photo is too large' });
      return;
    }
    if (image.kind !== 'nutrition' && image.kind !== 'ingredients' && image.kind !== 'barcode' && image.kind !== 'other') {
      image.kind = 'other';
    }
  }

  const barcode = typeof req.body?.barcode === 'string' && /^\d{8,14}$/.test(req.body.barcode) ? req.body.barcode : null;
  const scanId = crypto.randomUUID();

  // A label photo cannot be known to be red before reading it, so it needs at least
  // 1 credit (barcode scans keep the red-is-free rule). Reject before any model call.
  try {
    const balance = await creditsBalanceFor(ownerId);
    const preRef = barcode ? scanRef(barcode) : null;
    if (balance < 1 && !(preRef && (await refAlreadyPaid(ownerId, preRef)))) {
      res.status(402).json({ locked: true, reason: 'no_credits' });
      return;
    }
  } catch (err) {
    console.error('Label credit precheck failed', err);
    res.status(503).json({ error: 'Credits are not available' });
    return;
  }

  // First pass on MODEL_LABEL.
  const initial = await Promise.all(images.map((img) => readLabelImage(img, MODEL_LABEL, 'label')));

  // Escalate if any field is below 0.7 or the label is folded / partly hidden.
  const escalate = needsEscalation(initial.map((r) => r.read));
  const escalated = escalate
    ? await Promise.all(images.map((img) => readLabelImage(img, MODEL_LABEL_ESCALATE, 'label_escalate')))
    : [];

  for (const call of [...initial, ...escalated]) {
    await recordModelCall({ ownerId, scanId, ...call });
  }

  const allReads = [...initial.map((r) => r.read), ...escalated.map((r) => r.read)];
  const foldedOrHidden = (escalated.length > 0 ? escalated : initial).some((r) => r.read.foldedOrHidden);
  const merged = mergeLabelReads(allReads, foldedOrHidden);
  const fallbackName = barcode ? `Barcode ${barcode}` : 'Label photo';
  const label = buildLabelFood(merged, fallbackName);

  let comparison = null;
  let db = null;
  if (barcode) {
    try {
      const product = await lookupProduct(barcode);
      if (product?.kind === 'food' && product.food) {
        db = { name: product.name, brand: product.brand, food: product.food };
        comparison = compareWithDatabase(label.food, product.food);
      }
    } catch (err) {
      console.error('Database comparison failed', err);
    }
  }

  // Server computes the household verdict and decides the credit gate itself.
  let household = null;
  let gate: { unlocked: boolean; reason: string; balance: number };
  try {
    const profiles = await loadProfiles(ownerId);
    if (profiles.length === 0) {
      gate = { unlocked: true, reason: 'no_profiles', balance: await creditsBalanceFor(ownerId) };
    } else {
      const held = comparison?.verdictHeld === true;
      household = buildHousehold(profiles, (p) => {
        if (held) {
          return {
            status: 'mismatch' as const,
            reason: 'Mismatch: nutrition panel was not read — verdict held. Photograph the nutrition panel.',
            code: 'mismatch',
            nutrients: [],
            allergenWarning: null,
            swapsBlocked: false,
          };
        }
        return evaluateFood(label.food, profiles.find((x) => x.id === p.id)!.data);
      });
      const anyRed = household?.cards.some((c) => c.verdict.status === 'red') ?? false;
      gate = await gateFor(ownerId, labelScanRef(barcode, label.food.name), anyRed);
      if (!gate.unlocked) recordGateOutcome(ownerId, 'locked');
      else if (anyRed) recordGateOutcome(ownerId, 'free_red');
      if (gate.unlocked && household) {
        await saveScans(
          ownerId,
          {
            barcode,
            source: 'label_photo',
            product: {
              name: label.food.name,
              brand: typeof label.kept.brand === 'string' ? label.kept.brand : null,
              kind: 'food',
              ingredients: label.food.ingredients,
              food: label.food,
              scanId,
            },
          },
          household.cards,
        );
      }
    }
  } catch (err) {
    console.error('Label gate failed', err);
    res.status(503).json({ error: 'Credits are not available' });
    return;
  }

  if (!gate.unlocked) {
    // Locked: the product name only, with a prompt to buy a pack.
    res.json({ scanId, escalated: escalate, gate, locked: true, name: label.food.name });
    return;
  }

  const fields = LABEL_FIELD_KEYS.map((key) => ({
    key,
    label: LABEL_FIELD_LABELS[key],
    value: merged.fields[key]?.value ?? null,
    confidence: merged.fields[key]?.confidence ?? 0,
    kept: key in label.kept,
    dropped: label.dropped.includes(key),
  }));

  res.json({
    scanId,
    escalated: escalate,
    foldedOrHidden,
    fields,
    food: label.food,
    kept: label.kept,
    dropped: label.dropped,
    comparison,
    db,
    gate,
    household,
    calls: [...initial, ...escalated].map((c) => ({
      model: c.modelRequested,
      served: c.modelServed,
      kind: c.kind,
      promptTokens: c.promptTokens,
      completionTokens: c.completionTokens,
      costUsd: c.costUsd,
      latencyMs: c.latencyMs,
      escalated: c.escalated,
    })),
  });
};
