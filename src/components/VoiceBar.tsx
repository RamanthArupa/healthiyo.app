// Voice bar pinned above the tab bar while a verdict result is showing:
// orb (left), live caption (middle), mute and replay (right).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import VoiceOrb, { type OrbState } from './VoiceOrb';
import { cancel, isMuted, setMuted, speak } from '../lib/speech';

interface Props {
  /** Full text to speak, e.g. "<headline>. <strictest reason>". */
  text: string;
}

export default function VoiceBar({ text }: Props) {
  const [muted, setMutedState] = useState(isMuted());
  const [state, setState] = useState<OrbState>(isMuted() ? 'muted' : 'idle');
  const [currentWord, setCurrentWord] = useState(-1);
  const [pulse, setPulse] = useState(0);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const { words, starts } = useMemo(() => {
    const list: string[] = [];
    const offsets: number[] = [];
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      list.push(m[0]);
      offsets.push(m.index);
    }
    return { words: list, starts: offsets };
  }, [text]);

  const start = useCallback(() => {
    if (isMuted()) return;
    setCurrentWord(-1);
    speak(text, {
      onStart: () => setState('speaking'),
      onBoundary: (charIndex) => {
        let idx = -1;
        for (let i = 0; i < starts.length; i++) {
          if (starts[i] <= charIndex) idx = i;
          else break;
        }
        setCurrentWord(idx);
        setPulse((p) => p + 1);
      },
      onEnd: () => {
        setState(mutedRef.current ? 'muted' : 'idle');
        setCurrentWord(-1);
      },
    });
  }, [text, starts]);

  // Speak when a new verdict text appears (never when muted).
  useEffect(() => {
    if (isMuted()) {
      setState('muted');
      return;
    }
    start();
    return () => cancel();
  }, [start]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
    if (next) {
      setState('muted');
      setCurrentWord(-1);
    } else {
      setState('idle');
    }
  };

  const replay = () => {
    if (muted) {
      setMuted(false);
      setMutedState(false);
      setState('idle');
    }
    start();
  };

  return (
    <div className="voice-bar" role="region" aria-label="Read aloud">
      <span key={pulse} className="orb-bump">
        <VoiceOrb state={state} size={56} />
      </span>
      <p className="voice-caption" aria-hidden="true">
        {words.map((w, i) => (
          <span key={i} className={i === currentWord ? 'current' : undefined}>
            {w}{i < words.length - 1 ? ' ' : ''}
          </span>
        ))}
      </p>
      <button
        type="button"
        className="voice-btn"
        aria-label={muted ? 'Unmute voice' : 'Mute voice'}
        aria-pressed={muted}
        onClick={toggleMute}
      >
        {muted ? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 4l16 16" />
            <path d="M11 5L6 9H3v6h3l5 4V5z" />
          </svg>
        ) : (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M11 5L6 9H3v6h3l5 4V5z" />
            <path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10" />
          </svg>
        )}
      </button>
      <button type="button" className="voice-btn" aria-label="Replay verdict" onClick={replay}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 12a8 8 0 1 0 2.4-5.7" />
          <path d="M4 4v4.5h4.5" />
        </svg>
      </button>
    </div>
  );
}
