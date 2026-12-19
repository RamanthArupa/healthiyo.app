// The voice orb: a soft radial gradient (--blue -> --brand-green) whose state
// class drives the CSS motion. Exported so the voice setup screens can reuse it.

import type { CSSProperties } from 'react';

export type OrbState = 'idle' | 'speaking' | 'muted' | 'listening';

interface Props {
  state: OrbState;
  /** 0..1 listening level: scales the orb 1 -> 1.12 while listening. */
  level?: number;
  /** Size in px (default 56). */
  size?: number;
}

export default function VoiceOrb({ state, level = 0, size = 56 }: Props) {
  const clamped = Math.max(0, Math.min(1, level));
  return (
    <span
      className="voice-orb-wrap"
      style={{ width: size, height: size, '--orb-size': `${size}px`, '--orb-level': clamped } as CSSProperties}
    >
      {(state === 'speaking' || state === 'listening') && (
        <>
          <span className={`orb-ring${state === 'listening' ? ' inward' : ''}`} />
          <span className={`orb-ring${state === 'listening' ? ' inward' : ''}`} />
          <span className={`orb-ring${state === 'listening' ? ' inward' : ''}`} />
        </>
      )}
      <span className={`voice-orb state-${state}`} aria-hidden="true">
        {state === 'muted' && (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 4l16 16" />
            <path d="M11 5L6 9H3v6h3l5 4V5z" />
            <path d="M15.5 9.5a4 4 0 0 1 0 5" />
          </svg>
        )}
      </span>
    </span>
  );
}
