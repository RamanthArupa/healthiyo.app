import OpenAI from 'openai';
import type { RequestHandler } from 'express';
import { recordModelCall, usageNumbers } from './modelCalls';
import {
  AGE_BANDS,
  ALLERGIES,
  CONDITIONS,
  DIETS,
  FOLLOWUP_FIELDS,
  GOALS,
  sanitizeFollowUps,
} from '../shared/profile';

const baseURL = process.env.LLM_BASE_URL;
const apiKey = process.env.LLM_API_KEY;
const model = process.env.MODEL_ONBOARDING ?? 'auto';
const client = baseURL && apiKey ? new OpenAI({ baseURL, apiKey }) : null;

const FIELD_NAMES = Object.keys(FOLLOWUP_FIELDS);

const followUpSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['field', 'question', 'options'],
        properties: {
          field: { type: 'string', enum: FIELD_NAMES },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
} as const;

const SYSTEM_PROMPT = `You help a family fill in a health profile for a food-safety app.
You receive a draft profile and a short free-text note from the user. Ask at most 2 short follow-up questions that would clarify the draft, using ONLY values from the fixed option lists below.
Rules:
- Only ask about fields where the note suggests a gap or uncertainty, or to confirm something the note mentions.
- Every option must come from the list for that field.
- Never ask for names, emails, dates of birth or anything personal.
- Keep each question under 120 characters.
- If no follow-up is needed, return an empty questions array.

Fixed option lists:
- ageBand: ${AGE_BANDS.join(', ')}
- conditions: ${CONDITIONS.join(', ')}
- allergies: ${ALLERGIES.join(', ')}
- diets: ${DIETS.join(', ')}
- goal: ${GOALS.join(', ')}`;

/** Keeps only the profile facts the model is allowed to see: no name, no email. */
function redactDraft(raw: unknown): Record<string, unknown> {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    ageBand: typeof d.ageBand === 'string' ? d.ageBand : undefined,
    conditions: Array.isArray(d.conditions) ? d.conditions : [],
    pregnant: d.pregnant === true,
    allergies: Array.isArray(d.allergies) ? d.allergies : [],
    diets: Array.isArray(d.diets) ? d.diets : [],
    goal: typeof d.goal === 'string' ? d.goal : 'none',
    triggerFoods: Array.isArray(d.triggerFoods) ? d.triggerFoods : [],
    notes: typeof d.notes === 'string' ? d.notes.trim().slice(0, 500) : '',
  };
}

export const onboardingFollowUps: RequestHandler = async (req, res) => {
  const draft = redactDraft(req.body?.draft);
  if (typeof draft.notes !== 'string' || !draft.notes || !client) {
    res.json({ questions: [] });
    return;
  }

  const started = Date.now();
  try {
    const { data: completion, response } = await client.chat.completions
      .create({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(draft) },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'follow_up_questions', strict: true, schema: followUpSchema },
        },
      })
      .withResponse();
    const content = completion.choices[0]?.message?.content ?? '';
    const parsed: unknown = JSON.parse(content);
    res.json({ questions: sanitizeFollowUps(parsed) });
    await recordModelCall({
      ownerId: res.locals.userId,
      kind: 'onboarding',
      modelRequested: model,
      modelServed: response.headers.get('x-firerouter-served-model') ?? completion.model ?? null,
      ...usageNumbers(completion.usage),
      latencyMs: Date.now() - started,
      escalated: false,
    });
  } catch (err) {
    console.error('Onboarding follow-up model call failed', err);
    res.json({ questions: [] });
  }
};
