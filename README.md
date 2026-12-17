# Healthiyo

A phone web app (installable PWA) that answers one question at the shop shelf: **"Is this safe for my family?"**

Scan a food or cosmetic barcode, or photograph the label. Every family profile gets a red, amber or green verdict with exactly one reason. The headline card shows the strictest verdict and names the person it is about, for example "Red for Son".

- Profiles cover allergies, eczema triggers, health conditions, diets, pregnancy and children's age bands.
- A reaction log helps a family spot foods that keep turning up before a flare-up.
- Pricing is pay as you go with scan credits. There is no subscription. **A red result is never hidden behind a paywall.**
- Everything is in English. Profiles hold only nicknames and facts.

## Stack

| Part | Choice |
|---|---|
| Front end | Vite + React + TypeScript, `vite-plugin-pwa` (auto update, `/api` never cached by the service worker) |
| Barcode | `zxing-wasm` in the browser, wasm served from our own origin (no CDN). EAN-13, EAN-8, UPC-A, UPC-E. Camera, photo or typed number |
| Speech | Browser speech synthesis, English (en-GB), reads the headline aloud, can be turned off |
| Server | Node 22 + Express on Render (Starter plan, Frankfurt). Also serves the built PWA |
| Auth, database, storage | Supabase (eu-central-1): anonymous guest sign-in, Postgres with row-level security, private `photos` bucket |
| Models | Fireworks through the OpenAI-compatible SDK (`https://api.fireworks.ai/inference/v1`, model `auto`) |
| Product data | Open Food Facts first, then Open Beauty Facts (v2 product API) |
| Payments | Razorpay test mode: Orders API, Checkout.js, webhook |

Verdicts are **deterministic code** in `shared/`. Models are used only for two jobs: reading label photos and turning free-text onboarding notes into the fixed profile options. A model never decides whether something is safe.

## Repo layout

- `shared/` — code used by both browser and server: profile schema, food verdict engine, cosmetics verdict engine, household view, reactions/patterns/routing, credits rules, label parsing, rate limiter. All unit-tested.
- `server/` — Express API: auth check (`getClaims`), onboarding follow-ups, product lookup, label reading with escalation, server-side scan gate, Razorpay orders/verify/webhook.
- `src/` — React PWA: Onboarding, Scan (barcode + label), History, Profiles, Save/Account, Routing panel, Coming soon.
- `supabase/migrations/` — SQL migrations in order.
- `scripts/benchmark.ts` — 40-product benchmark.

## Verdict rules

### Food (section 6)

Nutrient bands use the UK FSA front-of-pack thresholds per 100 g (food) or 100 ml (drinks). A value is amber when it is **above** the amber line and red when it is **above** the red line.

| Nutrient | Food amber / red | Drink amber / red |
|---|---|---|
| Fat | 3.0 / 17.5 | 1.5 / 8.75 |
| Saturates | 1.5 / 5.0 | 0.75 / 2.5 |
| Sugars | 5.0 / 22.5 | 2.5 / 11.25 |
| Salt | 0.3 / 1.5 | 0.3 / 0.75 |

If only sodium is given: salt (g) = sodium (mg) × 2.5 / 1000, and the card shows that working.

Profile changes take the **lower** of the two numbers and mark the nutrient as one this profile **cares about**: high blood pressure (salt red 1.0), kidney condition (salt red 0.8), diabetes (sugars red 10, amber 2.5), high cholesterol or heart disease (saturates red 3.0, amber 1.0). Any child age band cares about salt and sugars.

Steps, first match wins; within a step the higher-weight finding decides the single reason:

1. **Red** — declared allergen or allergen word in the ingredients (matched at the start of a word; false friends ignored: buckwheat, gluten-free, dairy-free, and for milk: coconut milk, cocoa butter, peanut butter, almond/oat/soy milk, cream of tartar); a confirmed trigger food; diet clashes (vegan, vegetarian, halal including gelatine of unstated source); pregnancy (alcohol, unpasteurised or raw milk, raw fish or sushi, caffeine above 150 mg per serving); children (honey for under-1s, guarana or 80 mg+ caffeine per serving).
2. **Red** — a red nutrient the profile cares about.
3. **Additives** — red for sulphites E220–E228 with asthma and phosphates E338–E343 / E450–E452 with kidney conditions; amber for the watchlist E171, E250, E251, E211, E320, E321, E102, E104, E110, E122, E124, E129.
4. **Amber** — when there are two or more step-4 findings, or one the profile cares about: a red nutrient the profile does not care about (counts as amber on its own, so 1.6 g salt is red for high blood pressure and amber for everyone else), an amber nutrient, a "may contain" line for one of the profile's allergens, a suspected trigger ("talk to a doctor before cutting it out"), diabetes with sugar/syrup/glucose/fructose/dextrose/honey in the first three ingredients, weight goal over 400 kcal per 100, muscle goal under 10 g protein per 100, children and any caffeine, ultra-processed markers (hydrogenated fats, glucose-fructose syrup, maltodextrin, modified starch, artificial sweeteners or sweetener E-numbers).
5. **Green** otherwise.

Safety guards: no nutrient values and nothing red → "no data" ("Photograph the panel for a verdict"). If the allergen panel can't be verified, green is never shown: "Can't verify allergens, check the label" and swaps are blocked. Eczema on its own never makes a food red — there is no generic "may cause eczema" warning; only the person's own allergy or trigger list flags a food. This follows the 2023 AAAAI/ACAAI guidance against elimination diets.

### Cosmetics (section 7)

INCI ingredient list only, no nutrient bands:

1. **Red** — allergen found by INCI name (arachis = peanut, prunus amygdalus = almond, triticum = wheat, glycine soja = soy, sesamum = sesame, lactis/casein = milk, etc.) or a confirmed trigger.
2. **Red for eczema profiles** — MI/MCI (methylisothiazolinone, methylchloroisothiazolinone, Kathon).
3. **Amber for eczema profiles** — fragrance (parfum, linalool, limonene, geraniol, citral, eugenol and other fragrance allergens), formaldehyde releasers (DMDM hydantoin, quaternium-15, imidazolidinyl/diazolidinyl urea, bronopol), lanolin, or a suspected trigger.
4. **Green** otherwise. For profiles without eczema, MI/MCI and fragrance appear only as notes.

"Fragrance-free" and "unscented" are ignored. With no ingredient list: "Can't verify, check the label" and swaps are blocked.

### Household view (section 8)

- Default view is **Everyone**. One scan gives a verdict for every profile and costs one credit.
- Strictness order: mismatch, then no data, then red, then can't verify, then amber, then green.
- The headline names the strictest card's person; on a tie the first profile is named; if everyone has the same verdict it says "everyone".
- A chip per person shows their colour; tapping a chip shows that person's card.
- Swap rule: a candidate qualifies only if nobody gets red or can't-verify and nobody ends up worse off than with the original.

### Reaction log and patterns (section 9)

- From a scan, History or a homemade dish, flag a food for one person: what happened (eczema flare, rash or itch, stomach upset, swelling or breathing trouble, other), roughly how many hours after eating, and the ingredients. For scanned products the ingredients are tick boxes from the label list; for homemade food they are typed and split on commas and "and".
- Every listed ingredient becomes a **possible trigger** in singular form. Later scans containing it show a "keep an eye on it" note with **no colour change**. Water, salt, sugar, oils, yeast, vinegar, spices and flavourings are ignored.
- An ingredient in **two or more** flagged foods for the same person shows as a pattern and is suggested as a likely trigger. The user chooses suspected (amber), confirmed by a doctor or test (red), or not now. The app never promotes an ingredient on its own.
- Routing: swelling of the lips, face or throat or trouble breathing → emergency message to call local emergency services. A rash or stomach upset within 2 hours, or a third reaction for the same person → suggest seeing a doctor or allergist.

### Label photo reading (section 10)

1. Up to 3 photos (nutrition, ingredients, barcode), shrunk in the browser to 1280 px on the long side as JPEG.
2. Server reads each photo with `MODEL_LABEL` at temperature 0 with a JSON schema. Every field has its own confidence from 0 to 1, and the read flags whether the label is folded or partly hidden.
3. If any field is below 0.7, or the label is folded or hidden, the reads repeat on `MODEL_LABEL_ESCALATE`. Reads merge; the most confident read wins per field.
4. Anything still below 0.7 is dropped. Per-serving values convert to per 100; values that can't be converted are dropped, never guessed.
5. The allergen panel is verified only when ingredients and the panel were both read and nothing was cropped.
6. With a barcode, salt, sugars and saturates are compared with the database: a difference needs a gap of more than 0.1 g **and** more than 20%. Ingredient lists are compared too. The pack wins. If the nutrition panel was not read, the verdict is held and shown as a mismatch.
7. Every model call is recorded for the **routing panel** (Account → Routing panel): served model (`x-firerouter-served-model`), tokens, cost, latency, escalation. It shows cost per scan, p50/p95 latency and escalation rate over the last 20 label scans.

Onboarding follow-ups: free-text notes produce at most 2 model questions, restricted to the fixed option lists; the user confirms the profile before it is saved. Trigger foods are only collected for eczema profiles. The model never sees a name or an email.

### Pay as you go (section 11)

- 1 credit = 1 household scan. 20 free credits at sign-up, plus 5 each calendar month.
- Packs: $4.99 for 60 scans, $9.99 for 200, $19.99 for 500. No subscription.
- Scanning the same product again within the same UTC hour is free: ledger ref `scan:<barcode or label name>:<UTC hour>`.
- The gate is decided on the server, which computes the household verdict itself: already paid this hour → full result; else credits remain → spend 1; else anyone in the household gets red → full result for free ("red is never hidden"); else the product name only with a prompt to buy a pack.
- Buying: account must be saved first (not anonymous); server creates a Razorpay order and records it in `payment_orders`; Checkout returns a payment ID and signature; the server checks HMAC-SHA256 of `order_id|payment_id` in constant time and credits once with ref `pay:<payment_id>`. The webhook (`order.paid` or `payment.captured`) is registered before the JSON body parser so it checks the HMAC over the raw body, and does the same idempotent crediting as a backup.
- Rate limits per user: 60 lookups a minute, 10 label reads a minute and 100 a day, 20 onboarding calls a minute, 10 checkout orders a minute.

## Setup

### 1. Supabase

1. Create a project in region `eu-central-1` (same region as Render).
2. Run the migrations in order in the SQL editor (or with the Supabase CLI):
   - `supabase/migrations/0001_init.sql` — tables, RLS policies, private `photos` bucket, `credits_balance` and `scan_gate` (service role only)
   - `supabase/migrations/0002_model_calls.sql` — routing panel log (owner read, server write)
3. Authentication toggles:
   - Sign In / Providers → turn on **Allow anonymous sign-ins** (and CAPTCHA for anonymous sign-ups if available).
   - Turn on **Email** (for the save-account magic link) and **Google** (set the redirect URL to your app URL).
   - Turn on **Manual linking** so a guest can link an email or Google identity to the same user.
4. Copy the project URL and publishable key into your env file. The secret key is server-only.

### 2. Environment

Copy `.env.example` to `.env` and fill in:

- Supabase: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
- Models: `LLM_BASE_URL`, `LLM_API_KEY`, `MODEL_LABEL`, `MODEL_LABEL_ESCALATE`, `MODEL_ONBOARDING` (optional cost estimate: `LLM_INPUT_USD_PER_MTOK`, `LLM_OUTPUT_USD_PER_MTOK`)
- Payments: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PAY_CURRENCY=USD`
- Other: `OFF_USER_AGENT` (names the app and repo URL)
- Browser (Vite): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`

No secrets are committed. `.gitignore` covers `.env*` (except `.env.example`), `*.pem`, `*.key` and credential or service-account JSON files.

### 3. Local development

```bash
npm install
npm run dev:server     # Express API on :3000
npm run dev            # Vite on :5173, proxies /api to :3000
```

- `npm test` — unit tests for every rule in sections 6–9 plus label parsing, credits and rate limiting.
- `npm run benchmark` — fetches 40 Open Food Facts products and runs 120 verdicts (3 synthetic profiles).
- `npm run build` / `npm start` — build the PWA and serve it with the API on :3000.

### 4. Render

`render.yaml` defines the web service (Starter plan, Frankfurt, Node 22, `npm ci && npm run build`, `npm start`). Create a Blueprint from the repo in the Render dashboard and fill in the `sync: false` env vars. Keep Render and Supabase in the same region.

### 5. Razorpay (test mode)

1. Create a Razorpay test account and copy the test Key ID and Key Secret into `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`.
2. Create a webhook pointing at `https://<your-render-url>/api/webhooks/razorpay` with events `order.paid` and `payment.captured`, and put its secret in `RAZORPAY_WEBHOOK_SECRET`.
3. On a saved account (not a guest), buy a pack and pay with a Razorpay test card. Credits are added once by the verify call; the webhook is a backup.

### 6. Demo flow on a fresh phone

1. Open the live URL on a phone, add to Home Screen (installable PWA). A guest user is created in the background.
2. Profiles → **Load demo profiles**: Me (high blood pressure), Dad (diabetes), Son (age 4–6, eczema, milk trigger suspected) — all synthetic.
3. Scan → scan or type a real barcode → household card with the strictest verdict, chips, reason, nutrient bands and spoken headline.
4. Flag a reaction from a scan or a homemade dish from a profile; log the same dish twice to see the pattern note.
5. Scan → Photograph the label → up to 3 photos → confidence table, mismatch flag and "How it was routed".
6. Save → save the account (email or Google) → buy a pack → credits chip updates. With 0 credits a red result still shows.

## Swapping model providers

Any OpenAI-compatible provider works without code changes: set `LLM_BASE_URL` and `LLM_API_KEY`, and point `MODEL_LABEL`, `MODEL_LABEL_ESCALATE` and `MODEL_ONBOARDING` at models on that provider (on Fireworks these are `auto` for Nexus routing, or specific model names). The server talks to the Chat Completions endpoint with `response_format: json_schema`, temperature 0, and reads the served model from `x-firerouter-served-model` when present (falling back to the response `model`).

## Data sources and attribution

Product data comes from Open Food Facts first, then Open Beauty Facts. The Open Food Facts and Open Beauty Facts databases are made available under the Open Database License (ODbL) — https://opendatacommons.org/licenses/odbl/1-0/. The attribution is shown in the app footer and here.

## Notes

All demo data is synthetic. Healthiyo is not medical advice.

This build was written with Claude Code on Fireworks Nexus.
