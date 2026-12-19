import { useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import QRCode from 'qrcode';
import { ALLERGIES, ALLERGY_LABELS } from '../../shared/profile';
import { MAX_DISHES } from '../../shared/menuCheck';
import {
  addDish,
  createMenu,
  deleteMenu,
  listMenus,
  publishMenu,
  type MenuRecord,
} from '../lib/menus';
import { whatsappShare } from '../lib/share';
import { useBackLayer } from '../lib/useBackLayer';
import BackButton from './BackButton';

interface Props {
  user: User | null;
  onClose: () => void;
}

interface DishDraft {
  name: string;
  ingredients: string;
  contains: string[];
  mayContain: string[];
}

const emptyDish: DishDraft = { name: '', ingredients: '', contains: [], mayContain: [] };

function menuUrl(slug: string): string {
  return `${window.location.origin}/m/${slug}`;
}

function AllergenChips({ selected, onToggle }: { selected: string[]; onToggle: (key: string) => void }) {
  return (
    <div className="chips">
      {ALLERGIES.map((a) => (
        <button
          key={a}
          type="button"
          className={`chip-btn${selected.includes(a) ? ' selected' : ''}`}
          aria-pressed={selected.includes(a)}
          onClick={() => onToggle(a)}
        >
          {ALLERGY_LABELS[a]}
        </button>
      ))}
    </div>
  );
}

export default function EventMenus({ user, onClose }: Props) {
  const [menus, setMenus] = useState<MenuRecord[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ id: string; slug: string; title: string; dishes: MenuRecord['dishes'] } | null>(null);
  const [dish, setDish] = useState<DishDraft>(emptyDish);
  const [attested, setAttested] = useState(false);
  const [qrSvg, setQrSvg] = useState('');
  const [qrPng, setQrPng] = useState('');

  const anonymous = user?.is_anonymous === true;
  // Published or removed on purpose: no discard prompt on the close that follows.
  const savedRef = useRef(false);
  const closeScreen = useBackLayer({
    id: 'event-menus',
    kind: 'screen',
    active: true,
    onClose,
    isDirty: () => !savedRef.current && draft !== null && (draft.dishes.length > 0 || dish.name.trim() !== '' || dish.ingredients.trim() !== ''),
  });

  const reload = () => {
    listMenus()
      .then(setMenus)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(reload, []);

  const makeQr = async (slug: string) => {
    const url = menuUrl(slug);
    setQrSvg(await QRCode.toString(url, { type: 'svg', margin: 1 }));
    setQrPng(await QRCode.toDataURL(url, { margin: 1, width: 480 }));
  };

  const create = async () => {
    const form = document.getElementById('menu-form') as HTMLFormElement | null;
    const data = new FormData(form ?? undefined);
    const title = String(data.get('title') ?? '').trim();
    const eventDate = String(data.get('eventDate') ?? '').trim();
    setError('');
    if (!title || !eventDate) {
      setError('Give the menu a title and an event date.');
      return;
    }
    setBusy(true);
    try {
      const menu = await createMenu({
        title,
        eventDate,
        venueNote: String(data.get('venueNote') ?? '').trim(),
        kitchenNote: String(data.get('kitchenNote') ?? '').trim(),
      });
      form?.reset();
      setDraft({ ...menu, title, dishes: [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const submitDish = async () => {
    if (!draft) return;
    setError('');
    if (!dish.name.trim()) {
      setError('Give the dish a name.');
      return;
    }
    setBusy(true);
    try {
      await addDish(draft.id, { name: dish.name.trim(), ingredients: dish.ingredients.trim(), contains: dish.contains, mayContain: dish.mayContain });
      setDraft({ ...draft, dishes: [...draft.dishes, { name: dish.name.trim(), ingredients: dish.ingredients.trim(), contains: dish.contains, mayContain: dish.mayContain }] });
      setDish(emptyDish);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    if (!draft) return;
    setError('');
    setBusy(true);
    try {
      await publishMenu(draft.id);
      savedRef.current = true;
      await makeQr(draft.slug);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (menuId: string) => {
    setError('');
    try {
      await deleteMenu(menuId);
      if (draft?.id === menuId) {
        savedRef.current = true;
        setDraft(null);
      }
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const downloadQr = () => {
    const a = document.createElement('a');
    a.href = qrPng;
    a.download = `healthiyo-menu-${draft?.slug ?? 'qr'}.png`;
    a.click();
  };

  return (
    <div className="sheet">
      <div className="sheet-head">
        <BackButton
          onClick={() => {
            if (draft && qrSvg) {
              setDraft(null);
              setQrSvg('');
              setAttested(false);
            } else if (draft) {
              setDraft(null);
            } else {
              closeScreen();
            }
          }}
        />
        <span className="step-count">Event menus</span>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      {/* Published share card */}
      {draft && qrSvg && (
        <div className="card">
          <div className="section-head">
            <h2>{draft.title}</h2>
            <span className="pill">Published</span>
          </div>
          <p className="hint">Share this link with your guests. It stops working 14 days after the event.</p>
          <div className="sub-box">
            <p className="product-line"><strong>{menuUrl(draft.slug)}</strong></p>
            <div className="qr-box" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          </div>
          <div className="inline-row">
            <button type="button" className="secondary" onClick={downloadQr}>
              Download PNG
            </button>
            <button
              type="button"
              onClick={() => whatsappShare(menuUrl(draft.slug), `Here is the menu for ${draft.title}:`)}
            >
              Share on WhatsApp
            </button>
          </div>
        </div>
      )}

      {/* Menu editor: add dishes, then publish */}
      {draft && !qrSvg && (
        <>
          <div className="card">
            <h2>{draft.title}</h2>
            <p className="hint">{draft.dishes.length} / {MAX_DISHES} dishes</p>
            {draft.dishes.length > 0 && (
              <ul className="plain-list">
                {draft.dishes.map((d, i) => (
                  <li key={i} className="history-row">
                    <p>
                      <strong>{d.name}</strong>
                      {d.contains.length > 0 && <span className="hint"> · contains {d.contains.map((k) => ALLERGY_LABELS[k as keyof typeof ALLERGY_LABELS] ?? k).join(', ')}</span>}
                      {d.mayContain.length > 0 && <span className="hint"> · may contain {d.mayContain.map((k) => ALLERGY_LABELS[k as keyof typeof ALLERGY_LABELS] ?? k).join(', ')}</span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card">
            <h3>Add a dish</h3>
            <label className="field-label" htmlFor="dish-name">Dish name</label>
            <input id="dish-name" value={dish.name} maxLength={80} onChange={(e) => setDish({ ...dish, name: e.target.value })} />
            <label className="field-label" htmlFor="dish-ingredients">Ingredients (what the kitchen told you)</label>
            <textarea id="dish-ingredients" rows={3} maxLength={2000} value={dish.ingredients} onChange={(e) => setDish({ ...dish, ingredients: e.target.value })} />
            <p className="field-label">Contains</p>
            <AllergenChips selected={dish.contains} onToggle={(k) => setDish((d) => ({ ...d, contains: d.contains.includes(k) ? d.contains.filter((x) => x !== k) : [...d.contains, k] }))} />
            <p className="field-label">May contain</p>
            <AllergenChips selected={dish.mayContain} onToggle={(k) => setDish((d) => ({ ...d, mayContain: d.mayContain.includes(k) ? d.mayContain.filter((x) => x !== k) : [...d.mayContain, k] }))} />
            <div className="inline-row">
              <button type="button" onClick={() => void submitDish()} disabled={busy || draft.dishes.length >= MAX_DISHES}>
                Add dish
              </button>
            </div>
          </div>

          <div className="card">
            <label className="check-row">
              <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} />
              I listed what the kitchen told me
            </label>
            <div className="inline-row">
              <button type="button" onClick={() => void publish()} disabled={busy || !attested || draft.dishes.length === 0}>
                Publish menu
              </button>
            </div>
            <p className="hint">Publishing needs the tick above. Guests check every dish for their own family.</p>
          </div>
        </>
      )}

      {/* List + create form */}
      {!draft && (
        <>
          {anonymous ? (
            <div className="card">
              <p>Save your account to publish a menu.</p>
            </div>
          ) : (
            <div className="card">
              <h2>New menu</h2>
              <form id="menu-form">
                <label className="field-label" htmlFor="menu-title">Title</label>
                <input id="menu-title" name="title" maxLength={80} placeholder="e.g. Priya's birthday lunch" />
                <label className="field-label" htmlFor="menu-date">Event date</label>
                <input id="menu-date" name="eventDate" type="date" />
                <label className="field-label" htmlFor="menu-venue">Venue note (optional)</label>
                <input id="menu-venue" name="venueNote" maxLength={300} placeholder="e.g. Community hall, side room" />
                <label className="field-label" htmlFor="menu-kitchen">Kitchen note (optional)</label>
                <input id="menu-kitchen" name="kitchenNote" maxLength={300} placeholder="e.g. One fryer; nuts handled at the dessert station" />
              </form>
              <div className="inline-row">
                <button type="button" onClick={() => void create()} disabled={busy}>
                  Create menu
                </button>
              </div>
            </div>
          )}

          {menus === null ? (
            <p className="hint">Loading…</p>
          ) : (
            menus.map((m) => (
              <div key={m.id} className="card">
                <div className="section-head">
                  <h3>{m.title}</h3>
                  {m.publishedAt ? <span className="pill">Published</span> : <span className="pill pill-muted">Draft</span>}
                </div>
                <p className="hint">
                  {m.eventDate} · {m.dishes.length} dishes{m.publishedAt ? ` · ${menuUrl(m.slug)}` : ''}
                </p>
                {m.publishedAt && (
                  <div className="inline-row">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setDraft({ id: m.id, slug: m.slug, title: m.title, dishes: m.dishes });
                        void makeQr(m.slug);
                      }}
                    >
                      Share again
                    </button>
                  </div>
                )}
                <div className="inline-row">
                  <button type="button" className="link-btn danger" onClick={() => void remove(m.id)}>
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
}
