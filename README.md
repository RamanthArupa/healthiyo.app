# Healthiyo

A web app (installable PWA) that answers "Is this safe for my family?" Scan a food or cosmetic barcode, or photograph the label. Each family profile gets a red, amber or green verdict with one reason, and the headline shows the strictest verdict and who it is for ("Red for Son").

Profiles cover allergies, eczema triggers, health conditions, diets, pregnancy and children's age bands. A reaction log helps spot foods that keep coming back before a flare-up. Scans use pay-as-you-go credits; red results are never hidden when credits run out. Profiles hold only nicknames and facts.

Verdicts are computed by code. Models are used only to read label photos and to turn free-text onboarding notes into the fixed profile options.

The verdict rules live in rule packs under `shared/rulepacks/` (`core-food.ts`, `cosmetics.ts`); see `shared/rulepacks/README.md` for how to add one. Each pack reports findings with a step, weight, cared flag, status and reason; the engines in `shared/foodVerdict.ts` and `shared/cosmeticsVerdict.ts` keep the first-match-wins order. Future packs are listed on the app's Coming soon screen.

## Verdict rules

### Food

Nutrient bands use the UK FSA thresholds per 100 g (food) or 100 ml (drinks). Above the amber line is amber; above the red line is red.

| Nutrient | Food amber / red | Drink amber / red |
|---|---|---|
| Fat | 3.0 / 17.5 | 1.5 / 8.75 |
| Saturates | 1.5 / 5.0 | 0.75 / 2.5 |
| Sugars | 5.0 / 22.5 | 2.5 / 11.25 |
| Salt | 0.3 / 1.5 | 0.3 / 0.75 |

If only sodium is given, salt (g) = sodium (mg) × 2.5 / 1000, and the card shows the working.

Profile overrides take the lower number: high blood pressure salt red 1.0; kidney condition salt red 0.8; diabetes sugars amber 2.5 / red 10; high cholesterol or heart disease saturates amber 1.0 / red 3.0. Any child age band cares about salt and sugars.

The first matching step gives the verdict. Within a step, the highest-weight finding gives the single reason.

1. Red: declared allergen or allergen word in the ingredients (matched at the start of a word; false friends ignored: buckwheat, gluten-free, dairy-free; for milk: coconut milk, cocoa butter, peanut butter, plant milks, cream of tartar); a confirmed trigger; diet clashes (vegan, vegetarian, halal including gelatine of unstated source); pregnancy (alcohol, unpasteurised or raw milk, raw fish or sushi, caffeine over 150 mg per serving); children (honey for under-1s, guarana, caffeine 80 mg+ per serving).
2. Red: a red nutrient the profile cares about.
3. Additives: red for sulphites E220–E228 with asthma and phosphates E338–E343 / E450–E452 with kidney conditions; amber for the watchlist E171, E250, E251, E211, E320, E321, E102, E104, E110, E122, E124, E129.
4. Amber: two or more findings, or one the profile cares about. Findings: a red nutrient the profile does not care about (counts as amber on its own, so 1.6 g salt is red for high blood pressure and amber for everyone else); an amber nutrient; a "may contain" line for one of the profile's allergens; a suspected trigger ("talk to a doctor before cutting it out"); diabetes with sugar, syrup, glucose, fructose, dextrose or honey in the first three ingredients; weight goal over 400 kcal per 100; muscle goal under 10 g protein per 100; children and any caffeine; ultra-processed markers (hydrogenated fats, glucose-fructose syrup, maltodextrin, modified starch, artificial sweeteners or sweetener E-numbers).
5. Green otherwise.

No nutrient values and nothing red gives "no data". If the allergen panel can't be verified, green is never shown: "Can't verify allergens, check the label" and swaps are blocked. Eczema on its own never makes a food red; only the person's own allergy or trigger list flags a food (per the 2023 AAAAI/ACAAI guidance against elimination diets).

### Cosmetics

INCI ingredient list only.

1. Red: allergen by INCI name (arachis = peanut, prunus amygdalus = almond, triticum = wheat, glycine soja = soy, sesamum = sesame, lactis/casein = milk, etc.) or a confirmed trigger.
2. Red for eczema profiles: MI/MCI (methylisothiazolinone, methylchloroisothiazolinone, Kathon).
3. Amber for eczema profiles: fragrance (parfum, linalool, limonene, geraniol, citral, eugenol and other fragrance allergens), formaldehyde releasers (DMDM hydantoin, quaternium-15, imidazolidinyl/diazolidinyl urea, bronopol), lanolin, or a suspected trigger.
4. Green otherwise. For profiles without eczema, MI/MCI and fragrance appear only as notes.

"Fragrance-free" and "unscented" are ignored. No ingredient list gives "Can't verify, check the label" and blocks swaps.

### Household view

- The default view is Everyone. One scan gives a verdict for every profile and costs one credit.
- Strictness order: mismatch, no data, red, can't verify, amber, green.
- The headline names the strictest person; on a tie it names the first profile; if everyone has the same verdict it says "everyone".
- A chip per person shows their colour and opens that person's card.
- A swap qualifies only if nobody gets red or can't-verify and nobody ends up worse off. Swaps are the most popular products in the scanned product's category (same database), ranked by the household's strictest verdict and how many people improve; a swap that improves nobody is dropped. Swaps are blocked when anyone's verdict is can't verify.

### Event menus

An organiser with a saved account publishes a menu once (up to 60 dishes, 10 menus a day) and shares a link with a QR code. A menu is gone 14 days after its event date. Guests open `/m/<slug>`, pay 1 credit once per household per menu, and every dish is then checked in their browser with the ingredient-based rules only — salt, sugar, fat and calories are never checked for menus, and profiles and results are never sent to the server. Profiles can flag an allergy as severe (reacted badly or carries an adrenaline pen); a severe allergy never gets a green dish, only "Made without <allergen>. Ask about cross-contact."

## Menu providers (B2B, preview)

A data model and server API for kitchens that publish reusable menus (restaurants, caterers, hotels, schools, airlines, cloud kitchens). No provider UI yet; personal event menus, unlock credits and the guest flow are unchanged. The allergen list is the 14 EU/UK/GCC keys: gluten, milk, egg, peanut, tree nuts, soy, sesame, fish, shellfish (crustaceans), celery, mustard, lupin, molluscs, sulphites.

**Tables** (`0007_menu_providers.sql`, all RLS on, no anon policies):

- `providers` (name, kind, country, city, cuisines, verified, `is_demo`) and `provider_members` (owner / editor / viewer; helper `is_provider_member`). Members read; editors and owners write.
- `provider_locations` — kitchen flags: shared fryer, nuts, sesame, gluten-free area, kitchen note.
- `ingredient_catalog` — provider or global (`provider_id null`) ingredients with contains / may_contain allergen keys, diet flags and E-numbers.
- `provider_dishes` + `dish_components` — the provider's dish library; components reference the catalog (or free text). `computed_contains` and `allergen_mismatch` come from the components.
- `event_menus` gains `provider_id`, `location_id`, `kind` (`event` / `standing` / `cycle`), `status`, `language`, `valid_from`, `valid_to`, `current_version`; `menu_dishes` gains provider-dish fields and the 14-key allergen checks.
- `menu_versions` — one immutable snapshot per publish (server-only writes).
- `menu_metrics_daily` — counts only: views, unlocks and QR scans per menu per day.

**Rules** (`shared/menuProvider.ts`): guests always see the stricter of declared and computed allergens (union, never less than declared). Kitchen flags add may-contain to every dish (nuts → peanut, tree nuts; sesame → sesame) and a shared fryer adds its allergens (gluten plus anything other fried dishes contain) to fried dishes. Components marked removable are listed as "Can be made without …" but never lower a verdict.

**Snapshot format** — `healthiyo-menu/v1`, written to `menu_versions` on publish (personal or provider) with a SHA-256 `content_hash` and attestation. `GET /api/public/menu/:slug` serves the latest published snapshot (menus published before the migration fall back to the live query) and the server adds schema.org JSON-LD to the page head.

```json
{
  "format": "healthiyo-menu/v1",
  "title": "…", "version": 1, "updated_at": "…", "language": "en",
  "provider": { "name": "…", "kind": "restaurant", "city": "…", "verified": false, "is_demo": true },
  "location": { "name": "…", "shared_fryer": true, "nuts_in_kitchen": true, "sesame_in_kitchen": false, "gluten_free_area": false, "kitchen_note": "…" },
  "sections": [{ "title": "Starters", "dishes": [{ "name": "…", "description": "…", "course": "starter", "ingredients_text": "…", "contains": ["sesame"], "may_contain": ["peanut"], "diet_tags": ["vegan"], "serving_g": 120, "kcal_per_serving": 180, "cross_contact_note": null, "can_be_made_without": [] }] }]
}
```

**Provider API** (behind `requireUser` + provider role checks, rate limited): `GET/POST /api/provider/:providerId/dishes`, `POST /api/provider/:providerId/menus/import` (validates a `healthiyo-menu/v1` document — unknown allergen keys are rejected — and creates a **draft** only, never publishes), `POST /api/provider/:providerId/menus/:menuId/publish` (requires an attestation text and an editor or owner role).

**Privacy**: providers only ever see counts (views, unlocks, QR scans per day). They never see guest profiles, verdicts or who checked a menu.

The demo menu (`0008_demo_menu_seed.sql`) is clearly synthetic: provider "Demo Kitchen Dubai (sample data)", slug `demomenu01`, 14 dishes, free to unlock (demo providers are never charged; every other menu is still 1 credit per household, once). Its version-1 snapshot is written by the server at start-up.

### Reaction log and patterns

- Flag a food for one person from a scan, History or a homemade dish: reaction (eczema flare, rash or itch, stomach upset, swelling or breathing trouble, other), hours after eating, and ingredients (tick boxes from the label, or typed and split on commas and "and").
- Every listed ingredient becomes a possible trigger in singular form. Later scans containing it show a "keep an eye on it" note with no colour change. Water, salt, sugar, oils, yeast, vinegar, spices and flavourings are ignored.
- An ingredient in two or more flagged foods for the same person shows as a pattern and is suggested as a likely trigger. The user chooses suspected (amber), confirmed by a doctor or test (red), or not now. The app never promotes an ingredient on its own.
- Swelling of the lips, face or throat or trouble breathing gives an emergency message. A rash or stomach upset within 2 hours, or a third reaction for the same person, suggests seeing a doctor or allergist.

## Setup

### Supabase

1. Create a project and run the migrations in order: `supabase/migrations/0001_init.sql`, then `supabase/migrations/0002_model_calls.sql`, then `supabase/migrations/0003_events.sql`, then `supabase/migrations/0004_event_menus.sql`, then `supabase/migrations/0005_scans_server_only.sql`, then `supabase/migrations/0006_caches_and_events.sql`, then `supabase/migrations/0007_menu_providers.sql`, then `supabase/migrations/0008_demo_menu_seed.sql` (a synthetic demo menu at `/m/demomenu01`, free to unlock), then `supabase/migrations/0009_model_calls_asr.sql` (voice setup ASR logging).
2. Under Authentication, enable anonymous sign-ins, Email (for the save-account magic link), Google, and manual linking (so a guest can save the same account). Turn on Supabase CAPTCHA (Turnstile) for anonymous sign-ups.
3. Copy the project URL and publishable key into the env file. The secret key is server-only.

### Environment

Copy `.env.example` to `.env` and fill in:

- Supabase: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
- Models: `LLM_BASE_URL`, `LLM_API_KEY`, `MODEL_LABEL`, `MODEL_LABEL_ESCALATE`, `MODEL_ONBOARDING`
- Voice setup (any-language audio to English): `ASR_BASE_URL`, `ASR_MODEL`, optional `ASR_API_KEY` (defaults to `LLM_API_KEY`). Gemini works natively (`https://generativelanguage.googleapis.com` / `gemini-2.5-flash`), as does any OpenAI-compatible Whisper host (`https://api.openai.com` / `whisper-1`, Groq `https://api.groq.com/openai` / `whisper-large-v3`). Fireworks retired its dedicated Whisper endpoint (401). When the server cannot transcribe, the browser's own speech recognition is used as a fallback.
- Payments: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PAY_CURRENCY`
- Other: `OFF_USER_AGENT`, `SPONSORED_ENABLED` (off — sponsored swap placements), `SPONSORED_BARCODES` (comma-separated barcodes tagged Sponsored and moved ahead of equal-rank swaps when enabled; never affects qualification)
- Browser: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`

No secrets are committed.

### Render

`render.yaml` defines the web service. Create a Blueprint from the repo and fill in the `sync: false` variables listed above.

### Razorpay (test mode)

1. Put the test Key ID and Key Secret in `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
2. Create a webhook pointing at `https://<your-app-url>/api/webhooks/razorpay` with events `order.paid` and `payment.captured`, and put its secret in `RAZORPAY_WEBHOOK_SECRET`.
3. Save the account (guests can't buy), buy a pack with a test card. Credits are added once; the webhook is a backup.

### Local development

```bash
npm install
npm run dev:server   # API on :3000
npm run dev          # PWA on :5173
npm test
```

## Swapping model providers

Any OpenAI-compatible provider works: set `LLM_BASE_URL` and `LLM_API_KEY`, and point `MODEL_LABEL`, `MODEL_LABEL_ESCALATE` and `MODEL_ONBOARDING` at models on that provider (or `auto` on Fireworks).

## Attribution

Product data comes from Open Food Facts and Open Beauty Facts, available under the Open Database License (ODbL): https://opendatacommons.org/licenses/odbl/1-0/. Attribution is also shown in the app footer.

## Notes

All demo data is synthetic. Healthiyo is not medical advice.

Built with Claude Code on Fireworks Nexus.

## Admin dashboard (/admin)

An admin-only observability and analytics dashboard at `/admin` (aggregates
only). Not linked from the app; its bundle is lazy-loaded, so normal users
never download it.

**Make a user admin** (SQL editor only, never from the app):

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'
where email = 'you@example.com';
```

**Environment:** set `OBS_SALT` (any long random string) on the server.
Owner ids in `api_requests` are stored as `sha256(user id + OBS_SALT)`, never raw.

**Privacy rules (hard):**
- The dashboard shows aggregates only — no names, profile labels, emails,
  profile JSON, ingredients, per-user product names, photos, audio or free text
  ever appear in an admin response.
- Any group with fewer than 5 households is shown as "<5" (k-anonymity),
  including cohort cells and funnel steps.
- `api_errors` stores route, HTTP status, an error code and a short fixed
  message. Never request bodies, headers, tokens or model prompts.
- The header shows the badge "Aggregates only · no names, no profile details".

**Access:** `/api/admin/*` requires a signed-in user whose
`app_metadata.role` is `admin` (anonymous can never be admin) and every call
is written to `admin_audit` (admin id, route, time).

**Retention:** observability rows (`api_requests`, `api_errors`,
`admin_audit`, `events`) older than 90 days are deleted daily by `obs_prune()`.

Run `supabase/migrations/0012_admin_observability.sql` before deploying.
