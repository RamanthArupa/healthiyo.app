# Healthiyo: build brief for Claude Code on Fireworks Nexus

Paste this whole file into Claude Code as your first message. Build in a fresh repository, for example `healthiyo`. It must be public, with an MIT licence.

**Deadline:** submit by Monday 21 December, 8:59 AM Dubai time (UTC+4). Plan to finish building by Sunday evening.

---

## 1. What we are building

Healthiyo is a phone web app (an installable PWA) that answers one question at the shop shelf: **"Is this safe for my family?"**

- Scan a food or cosmetic barcode, or photograph the label. Every family profile gets a red, amber or green verdict with exactly one reason.
- The headline card shows the strictest verdict and names the person it's about, for example "Red for Son".
- Profiles cover allergies, eczema triggers, health conditions, diets, pregnancy and children's age bands.
- A reaction log helps a family spot foods that keep turning up before a flare-up.
- Pricing is pay as you go with scan credits. There is no subscription. **A red result is never hidden behind a paywall.**
- Everything is in English. Profiles hold only nicknames and facts. Use synthetic demo data only.

Out of scope for this build. Show these on a "Coming soon" screen and do not build them:
- meal and calorie checks
- GLP-1 support
- condition pathways (diabetes, hypertension, COPD, CKD, heart disease, stroke)
- medicines

## 2. Working rules for you (Claude Code)

- Verdicts must be **deterministic code**. Never ask a model whether something is safe. Models are used only for two jobs: reading label photos and turning free-text onboarding notes into the fixed profile options.
- No API keys in the repository, ever. Commit an `.env.example` with placeholder values. The `.gitignore` must cover `.env*` (except `.env.example`), `*.pem`, `*.key`, and credential or service-account JSON files.
- Write unit tests for every rule in sections 6 to 9 as you build it. Run the tests before every commit.
- Commit after each step in section 12, with a clear message.
- Keep the code that both browser and server use (verdict engine, household view, reactions, credits rules, label parsing) in one `shared/` folder.

## 3. Stack

| Part | Choice |
|---|---|
| Front end | Vite + React + TypeScript, `vite-plugin-pwa` (auto update; do not let the service worker cache `/api`) |
| Barcode | `zxing-wasm` reader in the browser, serving its own wasm file (no CDN). Formats: EAN-13, EAN-8, UPC-A, UPC-E. Inputs: camera, photo, or a typed number |
| Speech | Browser speech synthesis, English (en-GB), reads the headline aloud. Can be turned off |
| Server | Node 22 + Express, one Render web service on the Starter plan (it doesn't sleep). It also serves the built PWA |
| Auth, database, storage | Supabase: anonymous guest sign-in, Postgres with row-level security, private storage bucket for photos |
| Models | Fireworks through the OpenAI-compatible SDK. Base URL `https://api.fireworks.ai/inference/v1`, model `auto` (Nexus routing). Per-task model names come from env vars, so any OpenAI-compatible provider can be swapped in without code changes |
| Product data | Open Food Facts first, then Open Beauty Facts (v2 product API, only the fields we need). Send a User-Agent naming the app and repo URL. Show the ODbL attribution in the app and the README |
| Payments | Razorpay in test mode: Orders API from the server, Checkout.js in the browser, plus a webhook |

**Hosting:** put Render and Supabase in the same region (for example Frankfurt and eu-central-1).

**Server env vars:**
- Supabase: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
- Models: `LLM_BASE_URL`, `LLM_API_KEY`, `MODEL_LABEL`, `MODEL_LABEL_ESCALATE`, `MODEL_ONBOARDING`
- Payments: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PAY_CURRENCY=USD`
- Other: `OFF_USER_AGENT`

**Browser env vars:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.

## 4. Sign-in

- There is no login wall. On first open, create a Supabase **anonymous** user in the background, because judges open links signed out.
- **Save account:** link an email magic link or Google to the *same* user, so profiles, scans and credits carry over. A guest can't buy credits until the account is saved.
- One account can hold several profiles that the owner manages, for example Me, Dad and Son. There is no shared access or invites yet.
- Every `/api` call sends the Supabase access token. The server checks it with `getClaims` and rejects the call if it's missing or invalid.
- Turn on Supabase CAPTCHA for anonymous sign-ups if time allows.

## 5. Data model (Supabase, with row-level security on every table)

| Table | Columns (main ones) | Who can write |
|---|---|---|
| `profiles` | id, owner_id (default auth.uid()), label (nickname, 1 to 40 characters), data (JSON profile, below), timestamps | Owner only |
| `scans` | id, owner_id, profile_id, barcode, source (open_food_facts, open_beauty_facts or label_photo), product JSON, verdict JSON, created_at. One row per profile per scan | Owner, and profile_id must be one of the owner's profiles |
| `reactions` | id, owner_id, profile_id, food_name (1 to 80), source (scan or homemade), barcode, ingredients text[], kinds text[], hours_after, occurred_on date, note (up to 300 characters) | Owner, and the profile must be the owner's |
| `credit_ledger` | id, owner_id, delta int, reason (signup, monthly, scan, purchase, refund or adjust), ref text, meta JSON, created_at. **Unique (owner_id, ref)** | Server only (secret key). Owner can read |
| `payment_orders` | order_id, owner_id, pack_id, credits, amount, currency, status | Server only. Owner can read |
| storage bucket `photos` | private, one folder per user id | Owner |

**Profile JSON** contains:
- age band: adult, under 1, 1–3, 4–6, 7–10 or 11–17. Never ask for a date of birth.
- conditions: high_bp, diabetes, cholesterol_heart, kidney, asthma, eczema
- pregnant (true or false)
- allergies: gluten, milk, egg, peanut, tree_nuts, soy, sesame, fish, shellfish
- diets: vegan, vegetarian, halal
- goal: none, weight or muscle. Children get "none" only.
- trigger foods: a list of {food, status}, where status is suspected or confirmed. Confirmed means by a doctor or a test.
- notes: short English notes from the follow-up questions

**Credits SQL functions.** Write these in a migration and make them callable only by the service role:
- `credits_balance` grants the sign-up and monthly credits idempotently, then returns the sum.
- `scan_gate` takes an advisory lock per user, then does grant, "already paid", and "spend or decide" inside one transaction. This prevents a double spend when two scans run at once.

## 6. Verdict engine: food

For each profile, run these steps in order. **The first match wins**, and the card shows **one reason**: the finding that decided it. If a step has several findings, the one with the higher weight decides.

**Nutrient bands** use the UK FSA front-of-pack thresholds: per 100 g for food, per 100 ml for drinks. A value counts as amber when it is above the amber line and red when it is above the red line.

| Nutrient | Food amber / red | Drink amber / red |
|---|---|---|
| Fat | 3.0 / 17.5 | 1.5 / 8.75 |
| Saturates | 1.5 / 5.0 | 0.75 / 2.5 |
| Sugars | 5.0 / 22.5 | 2.5 / 11.25 |
| Salt | 0.3 / 1.5 | 0.3 / 0.75 |

If only sodium is given, convert it: salt (g) = sodium (mg) × 2.5 / 1000. The card shows that working.

**Profile changes to the thresholds.** Always take the lower of the two numbers. Also mark the nutrient as one this profile **cares about**.

| Condition | Change | Nutrient cared about |
|---|---|---|
| High blood pressure | salt red 1.0, amber 0.3 | salt |
| Kidney condition | salt red 0.8 | salt |
| Diabetes | sugars red 10, amber 2.5 | sugars |
| High cholesterol or heart disease | saturates red 3.0, amber 1.0 | saturates |
| Any child age band | none | salt and sugars |

**Step 1: red.**
- A declared allergen, or an allergen word in the ingredients. Use term lists, for example: milk → milk, cream, butter, cheese, whey, casein, lactose, yoghurt, ghee. gluten → wheat, barley, rye, spelt, semolina, malt extract, oat, couscous and so on.
  - Ignore false friends: buckwheat, gluten-free, dairy-free.
  - For milk only, also ignore: coconut milk, cocoa butter, peanut butter, almond or oat or soy milk, cream of tartar.
  - Match at the start of a word.
- A **confirmed** trigger food in the ingredients.
- Diet clashes:
  - vegan: meat, dairy, egg, fish, shellfish, honey, beeswax, shellac, carmine
  - vegetarian: meat, fish, shellfish, gelatine, rennet
  - halal: pork, lard, ham, bacon; gelatine of unstated source; alcohol
- Pregnancy: alcohol, unpasteurised or raw milk, raw fish or sushi, caffeine above 150 mg per serving.
- Children: honey for under-1s; high-caffeine drinks (guarana, or 80 mg or more per serving).

**Step 2: red.** A red nutrient that the profile cares about.

**Step 3: additives.**
- Red when the profile flags it: sulphites E220–E228 for **asthma**; phosphates E338–E343 and E450–E452 for **kidney** conditions.
- Amber for anything else on the watchlist: E171, E250, E251, E211, E320, E321, E102, E104, E110, E122, E124, E129.

**Step 4: amber** when there are two or more step-4 findings, or one that the profile cares about. Step-4 findings are:
- A red nutrient the profile does **not** care about. This counts as amber, so 1.6 g salt is red for high blood pressure but amber for everyone else.
- An amber nutrient. It counts as "cared about" if it's that profile's nutrient.
- A "may contain" line for one of the profile's allergens (cared about).
- A **suspected** trigger food (cared about). The card says "talk to a doctor before cutting it out".
- Diabetes: sugar, syrup, glucose, fructose, dextrose or honey in the first three ingredients (cared about).
- Weight goal: more than 400 kcal per 100 (cared about).
- Muscle goal: less than 10 g protein per 100 (cared about).
- Children: any caffeine (cared about).
- Ultra-processed markers: hydrogenated fats, glucose-fructose syrup, maltodextrin, modified starch, artificial sweeteners or sweetener E-numbers (not cared about).

**Step 5: green.**

**Safety guards:**
- No nutrient values and nothing red → status "no data": "Photograph the panel for a verdict".
- If the allergen panel can't be verified, never show green. Show "Can't verify allergens, check the label", and block swaps.
- Eczema on its own never makes a food red. There is **no generic "may cause eczema" warning**. A food is flagged only when it's on that person's own allergy or trigger list. This follows the 2023 AAAAI/ACAAI guidance against elimination diets.

## 7. Verdict engine: cosmetics and personal care

Use the INCI ingredient list only, with no nutrient bands. Steps, first match wins:
1. **Red:** an allergen on this person's list, found by INCI name. For example: arachis = peanut, prunus amygdalus = almond, triticum = wheat, glycine soja = soy, sesamum = sesame, lactis or casein = milk. Also red: a confirmed trigger.
2. **Red for eczema profiles:** methylisothiazolinone or methylchloroisothiazolinone (MI/MCI, Kathon).
3. **Amber for eczema profiles:** fragrance (parfum, linalool, limonene, geraniol, citral, eugenol and so on); formaldehyde releasers (DMDM hydantoin, quaternium-15, imidazolidinyl or diazolidinyl urea, bronopol); lanolin. Also amber: a suspected trigger.
4. **Green** otherwise. For profiles without eczema, MI/MCI and fragrance are shown only as notes.

Ignore "fragrance-free" and "unscented". With no ingredient list, show "Can't verify, check the label".

## 8. Household view

- The default view is **Everyone**. One scan gives a verdict for every profile and costs one credit.
- **Order of strictness:** mismatch, then no data, then red, then can't verify, then amber, then green.
- The headline shows the strictest card and names that person. On a tie, name the first profile. If everyone has the same verdict, say "everyone".
- Show a chip for each person with their colour. Tapping a chip shows that one person's card.
- **Swap rule** (for any future swap engine): a candidate qualifies only if nobody gets red or can't-verify, and nobody ends up worse off than with the original.

## 9. Reaction log and patterns

- From a scan, from History, or for a **homemade** dish, the user can flag a food as doubtful for one person. They record what happened: eczema flare, rash or itch, stomach upset, swelling or breathing trouble, or other. They also record roughly how many hours after eating, and the ingredients. For a scanned product, ingredients come as tick boxes from its label list. For homemade food, they're typed and split on commas and "and".
- Every listed ingredient becomes a **possible trigger** for that person. Later scans that contain it show a "keep an eye on it" note **with no colour change**. Match the ingredient itself in singular form, not its allergen family. Ignore water, salt, sugar, oils, yeast, vinegar, spices and flavourings.
- An ingredient in **two or more** flagged foods for the same person shows as a **pattern**. Suggest it as a "likely trigger". The user chooses suspected (amber), confirmed by a doctor or test (red), or not now. **The app never promotes an ingredient on its own.**
- **Routing:**
  - Swelling of the lips, face or throat, or trouble breathing → an emergency message: call local emergency services.
  - A rash or stomach upset within 2 hours, or a third reaction for the same person → suggest seeing a doctor or allergist.

## 10. Label photo reading (the Nexus showcase)

1. The user takes up to 3 photos (nutrition panel, ingredients, barcode). The browser shrinks each to 1280 px on the long side, as JPEG.
2. The server reads each photo with `MODEL_LABEL` (model `auto`) at temperature 0, with a JSON-schema answer. **Every field comes back with its own confidence from 0 to 1.** Fields: name, brand, per-100 or per-serving values, serving size, ingredients, allergen panel, may-contain line, drink or not. The read also flags whether the label is folded or partly hidden.
3. **Escalation:** if any field read has confidence below **0.7**, or the label is folded or partly hidden, repeat the reads on `MODEL_LABEL_ESCALATE`. Merge the reads, and the most confident read wins for each field.
4. After the merge, **drop anything still below 0.7. Never guess.** Convert per-serving values to per 100.
5. Mark the allergen panel as verified only if the ingredients and the panel were both read and nothing was cropped.
6. With a barcode, compare salt, sugars and saturates against the database record. They differ if the gap is more than 0.1 g **and** more than 20%. Also compare the ingredient lists. **The pack wins.** If the nutrition panel itself wasn't read, hold the verdict and show a mismatch.
7. Record every model call for a **routing panel**: the model that actually served it (the `x-firerouter-served-model` header), tokens, cost, latency, and whether it was escalated. Show cost per scan, p50 and p95 latency, and the escalation rate over the last 20 label scans.

**Onboarding follow-ups:** if the user typed free-text notes, ask the model for at most 2 follow-up questions. The model may only return values from the fixed option lists, and the user confirms the profile before it's saved. Trigger foods are only collected for eczema profiles. The model never sees a name or an email.

## 11. Pay as you go

- 1 credit = 1 household scan.
- **Free credits:** 20 at sign-up, plus 5 each calendar month.
- **Packs:** $4.99 for 60 scans, $9.99 for 200, $19.99 for 500. There is no subscription.
- Scanning the same product again within the same hour is free. The ledger ref is `scan:<code or label name>:<UTC hour>`.

**The gate is decided on the server.** The server computes the household verdict itself, so the browser can't bypass it:
- If this product was already paid for this hour, show the full result.
- Otherwise, if credits remain, spend 1 and show the full result.
- Otherwise, if **anyone in the household gets red**, show the full result for free. This is the **"red is never hidden"** rule.
- Otherwise, show the product name only, with a prompt to buy a pack.

**Buying:**
1. The account must be saved first.
2. The server creates a Razorpay order and records it in `payment_orders`.
3. Checkout returns a payment ID and signature. The server checks the signature: HMAC-SHA256 of `order_id|payment_id` with the key secret, compared in constant time.
4. The server adds the credits once, using ref `pay:<payment_id>`.
5. The webhook (`order.paid` or `payment.captured`) uses the raw body for its HMAC check, so it must be registered **before** the JSON body parser. It does the same crediting as a backup.

**Rate limits per user:** 60 lookups a minute, 10 label reads a minute and 100 a day, 20 onboarding calls a minute, 10 checkout orders a minute.

## 12. Screens

There are 4 tabs: **Scan, History, Profiles, Save** (Save becomes Account once the account is saved). The header has a profile switcher (default Everyone), a credits chip and a "Coming soon" link.

1. **Onboarding.** Five fixed English questions, in this order: who it's for (age band), conditions (with a pregnancy follow-up, and a trigger-food list if eczema), allergies, diet, and goal (children get none). Then up to 2 model follow-ups, then a review before saving.
2. **Scan.** Camera, photo or typed barcode, plus "Photograph the label". The result card shows:
   - the headline with the person's name, the reason, and the salt working
   - a chip per person
   - nutrient bands, or nothing for cosmetics
   - possible-trigger notes
   - the allergen warning
   - "Flag a reaction"
   - the credits line, or the locked card, or the safety note

   The headline is read aloud.
3. **Label result.** A confidence table for each field, a mismatch flag, and "How it was routed".
4. **History.** Scans and reactions by day, a week at a time, for Everyone or one person. Any past food can be flagged.
5. **Profiles.** Add, edit or delete profiles. Each has its trigger list, a likely-trigger box, its reaction log, and "Log a homemade dish".
6. **Save / Account.** Link email or Google, show the credits balance, buy packs.
7. **Routing panel.** Reached from Account.
8. **Coming soon.** Meal checks, GLP-1 support, condition pathways.

## 13. Build order (Thursday evening to Monday morning, Dubai time)

| When | Build | Done when |
|---|---|---|
| Thu night | Repo, `.gitignore`, MIT licence, Vite PWA + Express skeleton, Supabase migrations and anonymous sign-in, Render deploy of a "hello" page | The live URL opens on a phone and a guest user exists |
| Fri morning | Profiles + onboarding (5 questions, model follow-ups) | Three demo profiles saved: Me (high BP), Dad (diabetes), Son (age 4–6, eczema, milk trigger suspected) |
| Fri afternoon | Verdict engine for food, with tests for every rule in section 6 | Tests pass, including: 1.6 g salt is red for high BP and amber otherwise; a child gets red on honey under 1 |
| Fri evening | Barcode scan + OFF/OBF lookup (both asked at once, food wins) + household card + speech | One real barcode gives a household verdict on the phone |
| Sat morning | Cosmetics rules, History, reaction log, patterns and likely triggers, routing messages | A homemade dish flagged twice shows a pattern note |
| Sat afternoon | Label photo reading with confidence and escalation, routing panel | A blurry photo escalates, and the panel shows the served model and cost |
| Sat evening | Credits ledger, `scan_gate`, Razorpay test checkout and webhook, rate limits | A test-card purchase adds credits, and a red result shows with 0 credits |
| Sun | Coming soon screen, README (rules, attribution, setup), polish, 40-product benchmark if time allows, demo video | A fresh phone install works end to end on synthetic data |
| Mon before 8:59 AM | Final checks: repo public, no secrets in history, live URL, video, Nexus usage screenshots | Submitted |

## 14. README must include

- what the app does
- the verdict rules (sections 6 to 9) and the interpretations above
- the setup steps (Supabase migrations in order, auth toggles, Render env vars, Razorpay test keys and webhook)
- how to swap model providers
- ODbL attribution for Open Food Facts and Open Beauty Facts
- a statement that the build was written with Claude Code on Fireworks Nexus
- a note that all demo data is synthetic and the app is not medical advice
