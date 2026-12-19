import { api } from './supabase';
import type { MenuDish, PublicMenu } from '../../shared/menuCheck';
import type { MenuSnapshot } from '../../shared/menuProvider';

export type PublicMenuData = PublicMenu | (MenuSnapshot & { slug: string; publishedAt: string });

export interface MenuRecord {
  id: string;
  slug: string;
  title: string;
  eventDate: string;
  venueNote: string;
  kitchenNote: string;
  attested: boolean;
  publishedAt: string | null;
  updatedAt: string;
  dishes: MenuDish[];
}

export interface MenuInput {
  title: string;
  eventDate: string;
  venueNote: string;
  kitchenNote: string;
}

export async function listMenus(): Promise<MenuRecord[]> {
  const res = await api('/api/menus');
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not load menus');
  const body = (await res.json()) as { menus: MenuRecord[] };
  return body.menus ?? [];
}

export async function createMenu(input: MenuInput): Promise<{ id: string; slug: string }> {
  const res = await api('/api/menus', { method: 'POST', body: JSON.stringify(input) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? 'Could not create the menu');
  return body;
}

export async function addDish(menuId: string, dish: MenuDish): Promise<void> {
  const res = await api(`/api/menus/${menuId}/dishes`, { method: 'POST', body: JSON.stringify(dish) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not add the dish');
}

export async function publishMenu(menuId: string): Promise<void> {
  const res = await api(`/api/menus/${menuId}/publish`, {
    method: 'POST',
    body: JSON.stringify({ attested: true }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not publish the menu');
}

export async function deleteMenu(menuId: string): Promise<void> {
  const res = await api(`/api/menus/${menuId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not delete the menu');
}

/** Public read: no auth, no owner data. */
export async function fetchPublicMenu(slug: string): Promise<PublicMenuData> {
  const res = await fetch(`/api/public/menu/${slug}`);
  if (!res.ok) throw new Error('Menu not found');
  return res.json();
}

export type UnlockStatus = 'already_unlocked' | 'paid' | 'demo' | 'insufficient';

/** Charges 1 credit once per household per menu. Carries only the slug. */
export async function unlockMenu(slug: string): Promise<{ status: UnlockStatus; balance: number }> {
  const res = await api(`/api/menu/${slug}/unlock`, { method: 'POST', body: JSON.stringify({ slug }) });
  const body = (await res.json().catch(() => ({}))) as { status?: UnlockStatus; balance?: number; error?: string };
  if (res.status === 402) return { status: 'insufficient', balance: body.balance ?? 0 };
  if (!res.ok) throw new Error(body.error ?? 'Could not check this menu');
  return { status: body.status ?? 'paid', balance: body.balance ?? 0 };
}
