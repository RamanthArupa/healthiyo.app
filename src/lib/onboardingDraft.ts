// Onboarding draft: survives an accidental refresh (sessionStorage).

import type { ProfileData } from '../../shared/profile';
import { emptyProfileData, normalizeProfileData } from '../../shared/profile';

export interface OnboardingDraft {
  label: string;
  data: ProfileData;
  isSelf: boolean;
  step: number;
}

const KEY = 'healthiyo.onboarding.draft';

export function saveOnboardingDraft(draft: OnboardingDraft): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // storage unavailable
  }
}

export function loadOnboardingDraft(): OnboardingDraft | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingDraft>;
    if (typeof parsed.label !== 'string' || typeof parsed.step !== 'number') return null;
    const res = normalizeProfileData(parsed.data);
    if (!res.ok) return null;
    return {
      label: parsed.label.slice(0, 40),
      data: res.data,
      isSelf: parsed.isSelf === true,
      step: Math.min(Math.max(parsed.step, 0), 4),
    };
  } catch {
    return null;
  }
}

export function clearOnboardingDraft(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // storage unavailable
  }
}

export function emptyDraft(): OnboardingDraft {
  return { label: '', data: emptyProfileData('adult_30_44'), isSelf: false, step: 0 };
}
