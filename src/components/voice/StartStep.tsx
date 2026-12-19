import VoiceOrb from '../VoiceOrb';

interface Props {
  onStart: () => void;
  onTap: () => void;
}

/** Voice setup start screen: the orb, a short promise, Start talking or I'd rather tap. */
export default function StartStep({ onStart, onTap }: Props) {
  return (
    <div className="voice-step">
      <div className="voice-orb-center">
        <VoiceOrb state="idle" size={96} />
      </div>
      <h1 className="voice-title">Tell me about your family</h1>
      <p className="hint voice-lead">
        I'll ask a few short questions out loud. Nothing is saved until you confirm at the end.
      </p>
      <button type="button" className="scan-primary" onClick={onStart}>
        Start talking
      </button>
      <button type="button" className="ghost-btn" onClick={onTap}>
        I'd rather tap
      </button>
    </div>
  );
}
