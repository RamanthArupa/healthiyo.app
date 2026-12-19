// Onboarding overlay: full-height sheet above the app with a Tap | Voice
// switch. Both modes stay mounted (hidden), so answers survive switching.

import { useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import Onboarding from './Onboarding';
import VoiceSetup from './voice/VoiceSetup';
import type { ProfileRow } from '../lib/profiles';
import type { VoicePerson } from './voice/ConfirmStep';

type Mode = 'tap' | 'voice';

interface Props {
  initial: ProfileRow | null;
  presetSelfName?: string;
  selfProfile: ProfileRow | null;
  user: User | null;
  startMode?: Mode;
  onSavedTap: (saved: { id?: string; label: string }) => void;
  onSavedAnother: () => void;
  onDeleted: (profileId: string) => void;
  onCancelTap: () => void;
  onDoneVoice: (profiles: VoicePerson[]) => void;
  onCancelVoice: () => void;
}

export default function OnboardingOverlay({
  initial,
  presetSelfName,
  selfProfile,
  user,
  startMode,
  onSavedTap,
  onSavedAnother,
  onDeleted,
  onCancelTap,
  onDoneVoice,
  onCancelVoice,
}: Props) {
  const [mode, setMode] = useState<Mode>(startMode ?? 'tap');
  const closers = useRef<Partial<Record<Mode, () => void>>>({});

  // Lock body scroll while the overlay is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Escape closes the active mode (through its own close, so the dirty guard applies).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closers.current[mode]?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode]);

  return (
    <>
      <div className="onb-overlay-backdrop" aria-hidden="true" />
      <div className="onb-overlay" role="dialog" aria-modal="true" aria-label="Add a family profile">
        <div className="onb-overlay-top">
          <button
            type="button"
            className="onb-overlay-close"
            aria-label="Close"
            onClick={() => closers.current[mode]?.()}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <div className="onb-overlay-progress" aria-hidden="true" />
          <div className="seg-switch" role="tablist" aria-label="Setup mode">
            <button type="button" role="tab" aria-selected={mode === 'tap'} className={mode === 'tap' ? 'on' : ''} onClick={() => setMode('tap')}>
              Tap
            </button>
            <button type="button" role="tab" aria-selected={mode === 'voice'} className={mode === 'voice' ? 'on' : ''} onClick={() => setMode('voice')}>
              Voice
            </button>
          </div>
        </div>

        <div hidden={mode !== 'tap'}>
          <Onboarding
            initial={initial}
            presetSelfName={presetSelfName}
            selfProfile={selfProfile}
            layerActive={mode === 'tap'}
            registerClose={(close) => {
              closers.current.tap = close;
            }}
            onSaved={onSavedTap}
            onSavedAnother={onSavedAnother}
            onCancel={onCancelTap}
            onDeleted={onDeleted}
          />
        </div>

        <div hidden={mode !== 'voice'}>
          <VoiceSetup
            layerActive={mode === 'voice'}
            registerClose={(close) => {
              closers.current.voice = close;
            }}
            extraNicknames={[
              ((user?.user_metadata ?? {}) as { display_name?: string; full_name?: string }).display_name,
              ((user?.user_metadata ?? {}) as { display_name?: string; full_name?: string }).full_name,
            ].filter((x): x is string => Boolean(x && x.trim()))}
            onDone={onDoneVoice}
            onCancel={onCancelVoice}
            onSwitchToTap={() => setMode('tap')}
          />
        </div>
      </div>
    </>
  );
}
