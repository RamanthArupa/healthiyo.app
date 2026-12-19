// Small Account-screen rules that are pure and unit-tested.

export type SignOutFlow = 'guest-warning' | 'confirm';

/**
 * Saved accounts get a simple "Sign out of <email>?" confirm. Guests get the
 * warning sheet: signing out loses this guest's profiles, history and credits.
 */
export function signOutFlowFor(isAnonymous: boolean): SignOutFlow {
  return isAnonymous ? 'guest-warning' : 'confirm';
}
