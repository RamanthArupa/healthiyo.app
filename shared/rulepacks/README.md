# Rule packs

Every verdict in Healthiyo is computed by plain code in this directory. No model decides safety.

## Layout

- `types.ts` — the pack contract (`RulePack`, `PackFinding`).
- `core-food.ts` — the core food rules (nutrient bands) plus the smaller food packs (allergies, triggers, diets, pregnancy, children, conditions, additives, ultra-processed, goals). Exported together as `FOOD_PACKS`.
- `cosmetics.ts` — the cosmetics packs over the INCI list. Exported as `COSMETIC_PACKS`.

The engines (`shared/foodVerdict.ts`, `shared/cosmeticsVerdict.ts`) are thin: they collect findings from every pack whose `appliesTo(profile)` is true, then pick the verdict by the original first-match-wins rules.

## The contract

```ts
export interface RulePack<P> {
  id: string;
  appliesTo(profile: ProfileData): boolean;
  findings(product: P, profile: ProfileData): PackFinding[];
}
```

A `PackFinding` carries:

- `step` (1–5) — which verdict step it belongs to. Step 1 is the strongest.
- `weight` — within a step, the highest-weight finding gives the single reason; a tie goes to the finding collected first.
- `cared` — whether the finding matters to this profile (step 4 needs two findings, or one that is cared about).
- `status` — `'red'`, `'amber'`, or `'green'`. A `'green'` finding is a note only and never changes the verdict.
- `code` and `reason` — the machine code and the one-line human reason shown on the card.

## How the food engine resolves findings

1. Step 1 reds → red.
2. Step 2 reds (a red nutrient the profile cares about) → red.
3. Step 3 reds (sulphites with asthma, phosphates with kidney conditions) → red.
4. No nutrient values and nothing red → no data.
5. Step 3 ambers (watchlist additives) → amber on their own.
6. Step 4: amber when there are two or more findings, or one the profile cares about.
7. Allergen panel not verified → can't verify, swaps blocked.
8. Otherwise green.

The cosmetics engine follows the same shape without nutrient steps: step 1 reds, step 2 reds (MI/MCI with eczema), step 3 ambers (eczema), then green with the note findings.

## Adding a pack

1. Create `shared/rulepacks/<pack-name>.ts` (or add to `core-food.ts` for food rules). Export a `RulePack` object. Packs must be pure: same inputs, same findings, no I/O.
2. Add it to the exported packs array. **Order matters**: within a step, a weight tie is won by the pack that appears first, so place a new pack after the existing ones unless it should win ties.
3. Give findings the same `weight` as sibling findings unless the new rule should outrank them.
4. Add tests in `shared/<engine>.test.ts` (the pack runner is `node --import tsx --test shared/*.test.ts`).

A pack that needs new profile facts should extend the fixed option lists in `shared/profile.ts` first — profiles never hold free text beyond notes and trigger foods.
