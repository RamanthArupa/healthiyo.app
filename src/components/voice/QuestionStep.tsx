import type { ReactNode } from 'react';
import VoiceOrb from '../VoiceOrb';

export interface NotedChip {
  label: string;
  detail?: string;
}

interface Props {
  /** The spoken question shown as a chat bubble. */
  prompt: string;
  listening: boolean;
  level: number;
  busy: boolean;
  /** What the person said, after translation to English. */
  heard?: { text: string; language: string | null } | null;
  noted?: NotedChip[] | null;
  uncertainNote?: string | null;
  error?: string;
  onMic: () => void;
  onType: () => void;
  onSkip: () => void;
  onFix: () => void;
  onContinue: () => void;
  /** Tap control for this question (Type / Fix this / fallback). */
  tapControl?: ReactNode;
  listeningNote?: string;
}

const BARS = 10;

/** One spoken question: bubble, mic, live level meter, and "Here's what I noted" chips. */
export default function QuestionStep({
  prompt,
  listening,
  level,
  busy,
  heard,
  noted,
  uncertainNote,
  error,
  onMic,
  onType,
  onSkip,
  onFix,
  onContinue,
  tapControl,
  listeningNote,
}: Props) {
  return (
    <div className="voice-step">
      <div className="voice-bubble" role="status" aria-live="polite">
        {prompt}
      </div>

      {heard && (
        <>
          <p className="hint voice-heard-tag">
            {heard.language ? `You · ${heard.language}, shown in English` : 'You'}
          </p>
          <div className="voice-bubble voice-bubble-user">{heard.text}</div>
        </>
      )}

      {listening && (
        <div className="voice-listening">
          <VoiceOrb state="listening" level={level} size={72} />
          <div className="level-meter" aria-hidden="true">
            {Array.from({ length: BARS }, (_, i) => {
              const weight = 0.45 + 0.55 * Math.abs(Math.sin((i + 1) * 0.9));
              const height = Math.max(4, Math.round(4 + level * 28 * weight));
              return <span key={i} style={{ height: `${height}px` }} />;
            })}
          </div>
          <p className="hint">{listeningNote ?? 'Listening… tap the mic to stop'}</p>
        </div>
      )}

      {!noted && (
        <>
          <div className="voice-mic-row">
            <button
              type="button"
              className={`voice-mic-btn${listening ? ' listening' : ''}`}
              aria-label={listening ? 'Stop recording' : 'Answer with your voice'}
              aria-pressed={listening}
              onClick={onMic}
              disabled={busy && !listening}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" />
              </svg>
            </button>
            {busy && <span className="hint">Working out what you said…</span>}
          </div>
          <div className="voice-under-mic">
            <button type="button" className="link-btn" onClick={onType} disabled={busy}>
              Type
            </button>
            <button type="button" className="link-btn" onClick={onSkip} disabled={busy}>
              Skip
            </button>
          </div>
        </>
      )}

      {noted && (
        <div className="voice-noted">
          <p className="field-label">Here's what I noted</p>
          <div className="chips">
            {noted.length > 0 ? (
              noted.map((c, i) => (
                <span key={i} className="chip-btn person-chip">
                  {c.label}
                  {c.detail && <span className="hint"> · {c.detail}</span>}
                </span>
              ))
            ) : (
              <span className="hint">Nothing noted for this question.</span>
            )}
          </div>
          {uncertainNote && <p className="hint">{uncertainNote}</p>}
          <div className="voice-under-mic">
            <button type="button" className="link-btn" onClick={onFix}>
              Fix this
            </button>
            <button type="button" className="link-btn" onClick={onMic} disabled={busy}>
              Answer again
            </button>
          </div>
          <button type="button" className="scan-primary" onClick={onContinue} disabled={busy}>
            Continue
          </button>
        </div>
      )}

      {tapControl && <div className="card voice-tap">{tapControl}</div>}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
