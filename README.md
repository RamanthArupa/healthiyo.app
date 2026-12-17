# Healthiyo

A phone web app (installable PWA) that answers one question at the shop shelf: **"Is this safe for my family?"**

Scan a food or cosmetic barcode, or photograph the label. Every family profile gets a red, amber or green verdict with exactly one reason. Profiles cover allergies, eczema triggers, health conditions, diets, pregnancy and children's age bands.

This repository is being built step by step from `nexus-build-brief.md`.

## Status

- [x] Step 1: repo, MIT licence, Vite PWA + Express skeleton, Supabase migrations, anonymous guest sign-in, Render blueprint
- [x] Step 2: profiles + onboarding (5 questions, model follow-ups, demo profiles)
- [x] Step 3: food verdict engine (section 6) with tests for every rule
- [x] Step 4: barcode scan (zxing-wasm, camera/photo/typed), OFF+OBF lookup (food wins), household card, speech
- [x] Step 5: cosmetics rules, history, reaction log, patterns and likely triggers, routing messages
- [x] Step 6: label photo reading with confidence and escalation, routing panel
- [x] Step 7: credits ledger + scan_gate on the server, Razorpay test checkout + webhook, rate limits, Save/Account tab
- [ ] Step 8: Coming soon, README, polish

## Stack

Vite + React + TypeScript PWA, Node 22 + Express on Render (Starter, Frankfurt), Supabase (anonymous auth, Postgres with RLS, private `photos` bucket, eu-central-1), Fireworks via the OpenAI-compatible SDK, Open Food Facts / Open Beauty Facts, Razorpay test mode.

## Setup

### 1. Supabase

1. Create a project in region `eu-central-1`.
2. Run the migrations in order in the SQL editor (or with the Supabase CLI):
   - `supabase/migrations/0001_init.sql`
   - `supabase/migrations/0002_model_calls.sql`
3. In Authentication → Sign In / Providers, turn on **Allow anonymous sign-ins**. Optionally turn on CAPTCHA for anonymous sign-ups.
4. Copy the project URL and publishable key into your env file (see `.env.example`). The secret key is server-only.

### 2. Local development

```bash
cp .env.example .env   # fill in Supabase values
npm install
npm run dev:server     # Express API on :3000
npm run dev            # Vite on :5173, proxies /api to :3000
```

Tests: `npm test`. Build: `npm run build`. Production locally: `npm start` (serves `dist/` and `/api` on `:3000`).

### 3. Render

`render.yaml` defines the web service (Starter plan, Frankfurt, `npm ci && npm run build`, `npm start`). Create a Blueprint from the repo in the Render dashboard and fill in the `sync: false` env vars. Render and Supabase must stay in the same region.

## Environment variables

Server: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `LLM_BASE_URL`, `LLM_API_KEY`, `MODEL_LABEL`, `MODEL_LABEL_ESCALATE`, `MODEL_ONBOARDING`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PAY_CURRENCY`, `OFF_USER_AGENT`.

Browser: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.

No secrets are ever committed. `.env*` (except `.env.example`), `*.pem`, `*.key` and credential JSON files are git-ignored.

## Data sources and attribution

Product data comes from Open Food Facts first, then Open Beauty Facts. The Open Food Facts and Open Beauty Facts databases are made available under the Open Database License (ODbL) — https://opendatacommons.org/licenses/odbl/1-0/.

## Notes

All demo data is synthetic. Healthiyo is not medical advice.

This build was written with Claude Code on Fireworks Nexus.
