import { useEffect, useState } from 'react';
import { ALLERGY_LABELS, isAdult } from '../../shared/profile';
import { checkDish, type DishCheck, type MenuDish, type PublicMenu as LegacyMenu } from '../../shared/menuCheck';
import type { MenuSnapshot } from '../../shared/menuProvider';
import { STATUS_WORDS, STRICTNESS, buildHousehold, type HouseholdView } from '../../shared/household';
import type { ProfileRow } from '../lib/profiles';
import { fetchPublicMenu, unlockMenu } from '../lib/menus';
import StatusIcon from './StatusIcon';
import Sparkle from './Sparkle';
import BackButton from './BackButton';
import { unlockSpeech } from '../lib/speech';

type SnapshotMenu = MenuSnapshot & { slug: string; publishedAt: string };
type MenuData = LegacyMenu | SnapshotMenu;

function isSnapshot(m: MenuData): m is SnapshotMenu {
  return (m as { format?: string }).format === 'healthiyo-menu/v1';
}

interface ViewDish {
  section: string;
  dish: MenuDish;
  description: string | null;
  dietTags: string[];
  kcal: number | null;
  canBeMadeWithout: string[];
}

function normaliseDishes(menu: MenuData): ViewDish[] {
  if (!isSnapshot(menu)) {
    return menu.dishes.map((dish) => ({ section: 'Menu', dish, description: null, dietTags: [], kcal: null, canBeMadeWithout: [] }));
  }
  const out: ViewDish[] = [];
  for (const sec of menu.sections) {
    for (const d of sec.dishes) {
      out.push({
        section: sec.title,
        dish: { name: d.name, ingredients: d.ingredients_text ?? '', contains: d.contains, mayContain: d.may_contain },
        description: d.description,
        dietTags: d.diet_tags,
        kcal: d.kcal_per_serving,
        canBeMadeWithout: d.can_be_made_without,
      });
    }
  }
  return out;
}

function sectionTitles(dishes: ViewDish[]): string[] {
  return [...new Set(dishes.map((d) => d.section))];
}

function allergenNames(keys: string[]): string {
  return keys.map((k) => ALLERGY_LABELS[k as keyof typeof ALLERGY_LABELS] ?? k).join(', ');
}

const KIND_LABELS: Record<string, string> = {
  restaurant: 'Restaurant',
  caterer: 'Caterer',
  hotel: 'Hotel',
  event_venue: 'Event venue',
  school: 'School',
  airline: 'Airline',
  cloud_kitchen: 'Cloud kitchen',
  other: 'Kitchen',
};

function updatedAgo(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const mins = Math.round(ms / 60000);
  if (mins < 1) return 'Updated just now';
  if (mins < 60) return `Updated ${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `Updated ${hours} h ago`;
  return `Updated ${Math.round(hours / 24)} d ago`;
}

interface Props {
  slug: string;
  profiles: ProfileRow[];
  onBack?: () => void;
}

interface DishView {
  item: ViewDish;
  household: HouseholdView<DishCheck> | null;
}

export default function PublicMenu({ slug, profiles, onBack }: Props) {
  const [menu, setMenu] = useState<MenuData | null>(null);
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

  const snapshot: SnapshotMenu | null = isSnapshot(menu) ? menu : null;
  const legacy: LegacyMenu | null = isSnapshot(menu) ? null : menu;
  const kitchenNote = snapshot ? snapshot.location.kitchen_note ?? '' : legacy!.kitchenNote;
  const items = normaliseDishes(menu);
  const sections = sectionTitles(items);

  // Runs fully in this browser: profiles and results are never sent anywhere.
  const dishViews: DishView[] = items.map((item) => ({
    item,
    household: buildHousehold(profiles, (p) => {
      const row = profiles.find((x) => x.id === p.id)!;
      return checkDish(item.dish, row.data, p.label, kitchenNote);
    }),
  }));
  // Green for everyone first, then amber, then red; dish order kept within a colour.
  const sorted = checked
    ? dishViews
        .filter((v): v is DishView & { household: HouseholdView<DishCheck> } => v.household !== null)
        .sort((a, b) => STRICTNESS[b.household.strictest.status] - STRICTNESS[a.household.strictest.status])
    : [];

  // Display-only calories: adults only, never on a child's card, never in a verdict.
  const viewingAdult =
    viewId === 'everyone'
      ? profiles.some((p) => isAdult(p.data.ageBand))
      : (() => { const p = profiles.find((x) => x.id === viewId); return p ? isAdult(p.data.ageBand) : false; })();

  return (
    <div className="sheet public-menu">
      <div className="sheet-head">
        {onBack && <BackButton onClick={onBack} />}
        <a className="page-lockup" href="/" aria-label="Healthiyo">
          <img src="/brand/lockup-960.png" alt="Healthiyo" width={140} />
        </a>
        <span className="step-count">Event menu</span>
      </div>

      <div className="card">
        <h2>{menu.title}</h2>
        {snapshot?.provider ? (
          <div className="provider-strip">
            <p className="provider-name">
              <strong>{snapshot.provider.name}</strong>
              {snapshot.provider.is_demo && <span className="pill">Sample data</span>}
              {!snapshot.provider.verified && <span className="pill pill-muted">Not verified</span>}
            </p>
            <p className="hint">
              {[KIND_LABELS[snapshot.provider.kind] ?? snapshot.provider.kind, snapshot.provider.city].filter(Boolean).join(' · ')}
            </p>
            {snapshot.publishedAt && <p className="hint">{updatedAgo(snapshot.publishedAt)}</p>}
          </div>
        ) : (
          <p className="hint">{legacy!.eventDate}{legacy!.venueNote ? ` · ${legacy!.venueNote}` : ''}</p>
        )}
        {kitchenNote && <p className="hint">Kitchen: {kitchenNote}</p>}
        {snapshot && (
          <div className="chips kitchen-flags" aria-label="Kitchen flags">
            {snapshot.location.shared_fryer && <span className="pill">Shared fryer</span>}
            {snapshot.location.nuts_in_kitchen && <span className="pill">Nuts in kitchen</span>}
            {snapshot.location.sesame_in_kitchen && <span className="pill">Sesame in kitchen</span>}
            {snapshot.location.gluten_free_area && <span className="pill">Gluten-free area</span>}
          </div>
        )}
      </div>

      <div className="card">
        <p className="hint">
          Based on what the organiser listed. Kitchens share surfaces and oil. If an allergy is severe, ask staff
          before eating.
        </p>
      </div>

      {!checked &&
        sections.map((section) => (
          <div key={section}>
            {sections.length > 1 && <h3 className="menu-section-title">{section}</h3>}
            {dishViews
              .filter((v) => v.item.section === section)
              .map(({ item }, i) => (
                <div key={i} className="card">
                  <div className="section-head">
                    <h3>{item.dish.name}</h3>
                    {viewingAdult && item.kcal !== null && <span className="hint">{item.kcal} kcal / serving</span>}
                  </div>
                  {item.description && <p className="hint">{item.description}</p>}
                  {item.dish.contains.length > 0 && <p className="hint">Contains: {allergenNames(item.dish.contains)}</p>}
                  {item.dish.mayContain.length > 0 && <p className="hint">May contain: {allergenNames(item.dish.mayContain)}</p>}
                  {item.dish.ingredients && <p className="hint">{item.dish.ingredients}</p>}
                  {item.canBeMadeWithout.length > 0 && (
                    <p className="hint">Can be made without: {item.canBeMadeWithout.join(', ')}. Ask staff.</p>
                  )}
                </div>
              ))}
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
            <span className="hint">· {snapshot?.provider?.is_demo ? 'Free demo menu' : '1 credit, once per household'}</span>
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

          {sorted.map(({ item, household }, i) => {
            if (!household) return null;
            const personCard = household.cards.find((c) => c.profileId === viewId);
            const shown = personCard?.verdict ?? household.strictest;
            const who = personCard
              ? `${personCard.label} — ${STATUS_WORDS[shown.status].toLowerCase()}`
              : household.headline;
            return (
              <div key={i} className="card">
                <div className="section-head">
                  <h3>{item.dish.name}</h3>
                  <span className={`pill status-bg-${shown.status}`}>
                    <span className="status-icon">
                      <StatusIcon status={shown.status} size={14} />
                      {STATUS_WORDS[shown.status]}
                    </span>
                  </span>
                </div>
                <div className={`verdict-box status-border-${shown.status}`}>
                  <p className="verdict-for">
                    {who}{' '}
                    <span className="pill pill-muted source-tag">From event menu</span>
                  </p>
                  <p className="verdict-reason">{shown.reason}</p>
                </div>
                <div className="chips" role="group" aria-label={`Verdict per person for ${item.dish.name}`}>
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
                {viewingAdult && item.kcal !== null && <p className="hint">{item.kcal} kcal / serving</p>}
                {item.canBeMadeWithout.length > 0 && (
                  <p className="hint">Can be made without: {item.canBeMadeWithout.join(', ')}. Ask staff.</p>
                )}
                {item.dish.contains.length > 0 && <p className="hint">Contains: {allergenNames(item.dish.contains)}</p>}
                {item.dish.mayContain.length > 0 && <p className="hint">May contain: {allergenNames(item.dish.mayContain)}</p>}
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
