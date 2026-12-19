import { useEffect, useState } from 'react';
import { ALLERGY_LABELS } from '../../shared/profile';
import { checkDish, type DishCheck, type MenuDish, type PublicMenu as PublicMenuData } from '../../shared/menuCheck';
import { STATUS_WORDS, STRICTNESS, buildHousehold, type HouseholdView } from '../../shared/household';
import type { ProfileRow } from '../lib/profiles';
import { fetchPublicMenu, unlockMenu } from '../lib/menus';
import StatusIcon from './StatusIcon';
import Sparkle from './Sparkle';
import { unlockSpeech } from '../lib/speech';

interface Props {
  slug: string;
  profiles: ProfileRow[];
}

interface DishView {
  dish: MenuDish;
  household: HouseholdView<DishCheck> | null;
}

function allergenNames(keys: string[]): string {
  return keys.map((k) => ALLERGY_LABELS[k as keyof typeof ALLERGY_LABELS] ?? k).join(', ');
}

export default function PublicMenu({ slug, profiles }: Props) {
  const [menu, setMenu] = useState<PublicMenuData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [viewId, setViewId] = useState<string>('everyone');

  useEffect(() => {
    fetchPublicMenu(slug)
      .then(setMenu)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [slug]);

  // Open Graph tags for shares.
  useEffect(() => {
    if (!menu) return;
    document.title = `${menu.title} · menu`;
    for (const [prop, content] of [
      ['og:title', `${menu.title} — menu`],
      ['og:description', 'See the dishes and their listed allergens, then check every dish for your family.'],
    ] as const) {
      let el = document.querySelector(`meta[property="${prop}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute('property', prop);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    }
  }, [menu]);

  const check = async () => {
    unlockSpeech();
    setError('');
    setBusy(true);
    try {
      const result = await unlockMenu(slug);
      if (result.status === 'insufficient') {
        setError('You need a scan credit. Open the Healthiyo app to buy a pack — red results are always free.');
        return;
      }
      setChecked(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (error && !menu) {
    return (
      <div className="sheet">
        <a href="/" className="page-lockup">
          <img src="/brand/lockup-960.png" alt="Healthiyo" width={200} />
        </a>
        <h2>Menu not found</h2>
        <p className="hint">This link may have expired. Menus stop working 14 days after the event.</p>
        <div className="nav-row">
          <a href="/">Open Healthiyo</a>
        </div>
      </div>
    );
  }

  if (!menu) {
    return (
      <div className="sheet start-loader">
        <img src="/brand/lockup-960.png" alt="Healthiyo" width={240} />
        <p className="hint">Loading…</p>
      </div>
    );
  }

  // Runs fully in this browser: profiles and results are never sent anywhere.
  const dishViews: DishView[] = menu.dishes.map((dish) => ({
    dish,
    household: buildHousehold(profiles, (p) => {
      const row = profiles.find((x) => x.id === p.id)!;
      return checkDish(dish, row.data, p.label, menu.kitchenNote);
    }),
  }));
  // Green for everyone first, then amber, then red; dish order kept within a colour.
  const sorted = checked
    ? dishViews
        .filter((v): v is DishView & { household: HouseholdView<DishCheck> } => v.household !== null)
        .sort((a, b) => STRICTNESS[b.household.strictest.status] - STRICTNESS[a.household.strictest.status])
    : [];

  return (
    <div className="sheet">
      <div className="sheet-head">
        <a className="page-lockup" href="/" aria-label="Healthiyo">
          <img src="/brand/lockup-960.png" alt="Healthiyo" width={160} />
        </a>
        <span className="step-count">Event menu</span>
      </div>

      <div className="card">
        <h2>{menu.title}</h2>
        <p className="hint">{menu.eventDate}{menu.venueNote ? ` · ${menu.venueNote}` : ''}</p>
        {menu.kitchenNote && <p className="hint">Kitchen: {menu.kitchenNote}</p>}
      </div>

      <div className="card">
        <p className="hint">
          Based on what the organiser listed. Kitchens share surfaces and oil. If an allergy is severe, ask staff
          before eating.
        </p>
      </div>

      {menu.dishes.map((dish, i) => (
        <div key={i} className="card">
          <div className="section-head">
            <h3>{dish.name}</h3>
          </div>
          {dish.contains.length > 0 && <p className="hint">Contains: {allergenNames(dish.contains)}</p>}
          {dish.mayContain.length > 0 && <p className="hint">May contain: {allergenNames(dish.mayContain)}</p>}
          {dish.ingredients && <p className="hint">{dish.ingredients}</p>}
        </div>
      ))}

      {!checked && (
        <div className="card">
          {busy && <Sparkle label="Checking the menu" />}
          <p className="hint">Check every dish against your family's allergies and triggers.</p>
          <div className="inline-row">
            <button type="button" onClick={() => void check()} disabled={busy}>
              {busy ? 'Checking…' : 'Check for my family'}
            </button>
            <span className="hint">· 1 credit, once per household</span>
          </div>
          {profiles.length === 0 && (
            <p className="hint">
              No profiles on this device yet. <a href="/">Open Healthiyo</a> to add your family first.
            </p>
          )}
        </div>
      )}

      {checked && (
        <>
          <div className="card">
            <h3>Per dish, for your family</h3>
            <p className="hint">Ingredients only. Salt and sugar aren't checked for menus.</p>
            <div className="chips" role="group" aria-label="Filter by family member">
              <button
                type="button"
                className={`chip-btn person-chip${viewId === 'everyone' ? ' selected' : ''}`}
                onClick={() => setViewId('everyone')}
              >
                Everyone
              </button>
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`chip-btn person-chip${viewId === p.id ? ' selected' : ''}`}
                  onClick={() => setViewId(viewId === p.id ? 'everyone' : p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {sorted.map(({ dish, household }, i) => {
            if (!household) return null;
            const personCard = household.cards.find((c) => c.profileId === viewId);
            const shown = personCard?.verdict ?? household.strictest;
            const who = personCard
              ? `${personCard.label} — ${STATUS_WORDS[shown.status].toLowerCase()}`
              : household.headline;
            return (
              <div key={i} className="card">
                <div className="section-head">
                  <h3>{dish.name}</h3>
                  <span className={`pill status-bg-${shown.status}`}>
                    <span className="status-icon">
                      <StatusIcon status={shown.status} size={14} />
                      {STATUS_WORDS[shown.status]}
                    </span>
                  </span>
                </div>
                <div className={`verdict-box status-border-${shown.status}`}>
                  <p className="verdict-for">{who}</p>
                  <p className="verdict-reason">{shown.reason}</p>
                </div>
                <div className="chips" role="group" aria-label={`Verdict per person for ${dish.name}`}>
                  {household.cards.map((c) => (
                    <button
                      key={c.profileId}
                      type="button"
                      className={`chip-btn person-chip${viewId === c.profileId ? ' selected' : ''}`}
                      onClick={() => setViewId(viewId === c.profileId ? 'everyone' : c.profileId)}
                    >
                      <span className={`dot status-bg-${c.verdict.status}`} aria-hidden="true" />
                      {c.label}
                    </button>
                  ))}
                </div>
                {dish.contains.length > 0 && <p className="hint">Contains: {allergenNames(dish.contains)}</p>}
                {dish.mayContain.length > 0 && <p className="hint">May contain: {allergenNames(dish.mayContain)}</p>}
              </div>
            );
          })}
        </>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      <footer className="attribution">
        Based on what the organiser listed. Not medical advice. · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>
      </footer>
    </div>
  );
}
