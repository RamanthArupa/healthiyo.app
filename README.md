# Healthiyo

![Healthiyo — is this safe for my family?](public/og-card.png)

**Is this safe for my family? One scan, a verdict for everyone.**

Healthiyo is an installable web app (PWA) for families who read labels for someone else. Scan a food or cosmetic barcode, an event menu QR code, or a photo of the ingredient label. Every family profile gets its own red, amber or green verdict with one plain reason, and the headline names the strictest person ("Red for Son"). Profiles cover allergies, eczema triggers, health conditions, diets, pregnancy and children's age bands.

> **Live:** https://www.healthiyo.com · **Deck:** https://www.healthiyo.com/demo/healthiyo-deck.html
> React 19 PWA + Express on Render · Supabase (Postgres + Auth) · Fireworks AI · Open Food Facts / Open Beauty Facts · Razorpay

## What it reads

| Input | How it works |
|---|---|
| Barcode | Looked up in Open Food Facts, then Open Beauty Facts (cached server-side). |
| Event menu QR | Opens the organiser's published menu; every dish is checked on the guest's phone. |
| Ingredient / label photo | Fallback when the barcode is unknown: a Fireworks vision model reads the label into an ingredient list. |

Healthiyo does **not** estimate from a photo of a plate or a meal. Every verdict traces back to printed ingredients and a written rule.

## What's inside

- **Household verdicts** — one scan gives a verdict for every profile and costs one credit. A chip per person opens their card.
- **Food and cosmetics** — 14 EU/UK/GCC allergens, UK FSA traffic lights, diet and pregnancy rules, kids' age bands, INCI allergen names and eczema contact allergens (MI/MCI, fragrance, formaldehyde releasers, lanolin).
- **Swaps that suit everyone** — only shown if nobody gets red or can't-verify and nobody ends up worse off.
- **Event menus** — an organiser publishes dishes with allergen ticks and shares a QR; guests get per-dish verdicts in their browser, and profiles never leave the phone.
- **Reaction log** — flag a food after a flare-up; ingredients that repeat across flagged foods are suggested as likely triggers, and the parent decides.
- **Voice** — set up profiles by talking in any language; results are read aloud in English.
- **Share** — WhatsApp share with a public product page; nicknames and health details are hidden by default.
- **Account and privacy** — guest first, save the account later by email code or Google; export your data as JSON or PDF; delete history or the whole account.
- **Credits** — pay as you go, no subscription. Red is never hidden, even at zero credits.
- **Coming soon** — future rule packs with Notify me toggles, plus a live demo menu.

## How a verdict is made

```mermaid
flowchart LR
  A[Barcode / QR / label photo] --> B{Product found?}
  B -- yes --> D[Ingredients + nutrients]
  B -- no --> C[Fireworks vision model reads the label] --> D
  D --> E[Rule packs in shared/rulepacks]
  P[Family profiles] --> E
  E --> F[Verdict per person, one reason each]
  F --> G[Household headline + swaps]
```

**AI reads, code decides.** Models do two jobs only: read label photos, and turn free-text or spoken onboarding answers into the fixed profile options. Models see profile facts, never names or emails. Every verdict comes from plain TypeScript rule packs (`shared/rulepacks/`), so the same input always gives the same answer. If the allergen panel can't be verified, green is never shown.

Full rules: [docs/VERDICT-RULES.md](docs/VERDICT-RULES.md). Menu providers (B2B preview): [docs/MENU-PROVIDERS.md](docs/MENU-PROVIDERS.md).

## Run locally

Requirements: Node.js 22+, a Supabase project.

```bash
cp .env.example .env     # fill in the keys below
npm install
npm run dev:server       # API on http://localhost:3000
npm run dev              # PWA on http://localhost:5173
```

Barcode scans and verdicts need only Supabase. A model key (`LLM_API_KEY`) is needed for label reading, onboarding follow-ups and voice parsing.

**Environment**

- Supabase: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (server only); browser: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
- Models: `LLM_BASE_URL`, `LLM_API_KEY`, `MODEL_LABEL`, `MODEL_LABEL_ESCALATE`, `MODEL_ONBOARDING` (any OpenAI-compatible provider; `auto` on Fireworks)
- Voice: `ASR_BASE_URL`, `ASR_MODEL`, optional `ASR_API_KEY`. Falls back to the browser's speech recognition.
- Payments: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PAY_CURRENCY`
- CAPTCHA (optional): `VITE_TURNSTILE_SITE_KEY`
- Other: `OFF_USER_AGENT`, `SPONSORED_ENABLED` (off), `SPONSORED_BARCODES`

No secrets are committed.

## Test

```bash
npm test          # 200+ unit and component tests: rule packs, household view, swaps, menus, credits, auth, API
npm run typecheck
npm run build
```

## Deploy

**Supabase**
1. Run `supabase/migrations/0001_init.sql` through the highest-numbered file, in order. `0008_demo_menu_seed.sql` adds a synthetic demo menu at `/m/demomenu01`, free to unlock.
2. Under Authentication, enable anonymous sign-ins, Email (6-digit codes; set up custom SMTP for real traffic), Google, and manual linking so a guest can save the same account. Turn on CAPTCHA (Turnstile) for anonymous sign-ups.

**Render** — `render.yaml` defines the web service (Frankfurt, next to Supabase in West EU). Create a Blueprint from the repo and fill in the `sync: false` variables.

**Razorpay (test mode)** — add the test keys, then a webhook to `https://<your-app-url>/api/webhooks/razorpay` with `order.paid` and `payment.captured`. Guests can't buy; save the account first. Credits are added once; the webhook is a backup.

## Security and privacy

- Row-level security on every table, owner-only. The server verifies the Supabase JWT on every API call.
- Credits are checked server-side before any model call; per-user and per-IP rate limits on scans, label reads, voice and public pages.
- Profiles hold nicknames and facts only. Names and emails never reach a model.
- Event menu checks run in the guest's browser; organisers and menu providers see counts only.
- Model and API keys stay on the server.

## Built with

All app code was written with **Fireworks Nexus** running inside **Claude Code** on a laptop. Claude was also used for product specs, design mocks, code reviews and the pitch deck. In the app, **Fireworks AI** reads label photos and maps onboarding answers to fixed profile options.

## Attribution

Product data comes from Open Food Facts and Open Beauty Facts under the Open Database License (ODbL): https://opendatacommons.org/licenses/odbl/1-0/. Attribution is also shown in the app footer.

## Notes

All demo data is synthetic. Healthiyo is not medical advice. MIT licensed.
