// Bottom tabs. The Account tab id is 'account' (renamed from 'save').

export type Tab = 'scan' | 'history' | 'profiles' | 'account';

export const TABS: { id: Tab; label: string }[] = [
  { id: 'scan', label: 'Scan' },
  { id: 'history', label: 'History' },
  { id: 'profiles', label: 'Profiles' },
  { id: 'account', label: 'Account' },
];

/** "Buy credits" sends the user to the Account tab. */
export function goBuyCreditsTarget(): Tab {
  return 'account';
}

/** First tab after boot: Scan when there is at least one profile, else Profiles. */
export function initialTabFor(profileCount: number): Tab {
  return profileCount > 0 ? 'scan' : 'profiles';
}

/**
 * A tab renders when it is the current tab or was visited before. Deriving
 * this from the current tab means a reload straight onto Scan never shows a
 * blank page.
 */
export function tabShouldRender(visited: ReadonlySet<Tab> | readonly Tab[], current: Tab, id: Tab): boolean {
  if (current === id) return true;
  return Array.isArray(visited) ? visited.includes(id) : (visited as ReadonlySet<Tab>).has(id);
}
