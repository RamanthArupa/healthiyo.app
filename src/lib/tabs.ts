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
