// Voice setup: a spoken interview that creates family profiles, as an
// alternative to the tap onboarding. Verdict logic is untouched; nothing is
// written to Supabase until "Save N profiles".

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AGE_BANDS,
  AGE_BAND_LABELS,
  SEXES,
  SEX_LABELS,
  ALLERGIES,
  ALLERGY_LABELS,
  CONDITIONS,
  CONDITION_LABELS,
  DIETS,
  DIET_LABELS,
  GOALS,
  GOAL_LABELS,
  applyFollowUpAnswers,
  emptyProfileData,
  ageBandFromSpeech,
  canBePregnant,
  isChild,
  sexFromSpeech,
  normalizeProfileData,
  validateLabel,
  type FollowUpQuestion,
  type ProfileData,
} from '../../../shared/profile';
import {
  VOICE_QUESTIONS,
  fillName,
  advanceVoiceSession,
  answerAnyoneElse,
  conditionPrompts,
  questionsFor,
  startVoiceSession,
  titleCaseNickname,
  triggerStatusFromText,
  type VoiceQuestionId,
  type VoiceSessionState,
} from '../../../shared/voice';
import { api } from '../../lib/supabase';
import { createProfile } from '../../lib/profiles';
import { logEvent } from '../../lib/appEvents';
import { blobToBase64, encodeWav, resampleTo16k, rmsLevel } from '../../lib/audio';
import { browserSpeechAvailable, cancel as cancelSpeech, listenWithBrowser, speak } from '../../lib/speech';
import { useBackLayer } from '../../lib/useBackLayer';
import BackButton from '../BackButton';
import StartStep from './StartStep';
import QuestionStep, { type NotedChip } from './QuestionStep';
import ConfirmStep, { type VoicePerson } from './ConfirmStep';

interface Props {
  onDone: (profiles: VoicePerson[]) => void;
  onCancel: () => void;
  onSwitchToTap: () => void;
  /** The account display name: redacted from model calls alongside nicknames. */
  extraNicknames?: string[];
  /** The overlay owns the nav layer; voice setup does not register its own. */
  layerActive?: boolean;
  /** The overlay's close (X) calls this. */
  registerClose?: (close: () => void) => void;
}

interface PersonDraft extends VoicePerson {
  transcript: string[];
}

type Phase = 'start' | 'questions' | 'followups' | 'anyoneElse' | 'confirm';

const SILENCE_MS = 1500;
const MAX_RECORD_MS = 20000;

function blankPerson(): PersonDraft {
  return { label: '', data: emptyProfileData('adult'), transcript: [] };
}

export default function VoiceSetup({ onDone, onCancel, onSwitchToTap, extraNicknames, layerActive, registerClose }: Props) {
  const [phase, setPhase] = useState<Phase>('start');
  const [persons, setPersons] = useState<PersonDraft[]>([blankPerson()]);
  const [session, setSession] = useState<VoiceSessionState>(startVoiceSession());
  const [questionIndex, setQuestionIndex] = useState(0);
  const [condStage, setCondStage] = useState(0); // 0 conditions, 1 pregnant, 2 eczema triggers
  const [noted, setNoted] = useState<NotedChip[] | null>(null);
  const [uncertainNote, setUncertainNote] = useState<string | null>(null);
  const [heard, setHeard] = useState<{ text: string; language: string | null } | null>(null);
  const [tapOpen, setTapOpen] = useState(false);
  const [patchLabel, setPatchLabel] = useState('');
  const [listening, setListening] = useState(false);
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [followUps, setFollowUps] = useState<FollowUpQuestion[]>([]);
  const [followUpAnswers, setFollowUpAnswers] = useState<Record<string, string[]>>({});
  const [loadingFollowUps, setLoadingFollowUps] = useState(false);
  const [saving, setSaving] = useState(false);
  const [triggerInput, setTriggerInput] = useState('');
  const [browserListening, setBrowserListening] = useState(false);
  const pendingSessionRef = useRef<VoiceSessionState | null>(null);
  const browserStopRef = useRef<(() => void) | null>(null);

  // Recording refs
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const tickRef = useRef<number | null>(null);

  const personIndex = session.personIndex;
  const person = persons[personIndex] ?? persons[0];
  const qs = questionsFor(person.data.ageBand);
  const currentQuestion: VoiceQuestionId | null = phase === 'questions' ? qs[questionIndex] ?? null : null;

  const updatePerson = useCallback(
    (patch: Partial<PersonDraft>) => {
      setPersons((list) => list.map((p, i) => (i === personIndex ? { ...p, ...patch } : p)));
    },
    [personIndex],
  );
  const updateData = useCallback(
    (patch: Partial<ProfileData>) => {
      setPersons((list) => list.map((p, i) => (i === personIndex ? { ...p, data: { ...p.data, ...patch } } : p)));
    },
    [personIndex],
  );

  const promptFor = (qid: VoiceQuestionId | null, stage: number): string => {
    if (!qid) return '';
    if (qid === 'conditions') {
      if (stage === 1) return VOICE_QUESTIONS.pregnant;
      if (stage === 2) return VOICE_QUESTIONS.eczemaTriggers;
    }
    return fillName(VOICE_QUESTIONS[qid], person.label || 'this person');
  };

  // Speak the current question out loud (en-GB).
  useEffect(() => {
    if (phase === 'questions') {
      const text = promptFor(currentQuestion, condStage);
      if (text) speak(text);
    } else if (phase === 'anyoneElse') {
      speak(VOICE_QUESTIONS.anyoneElse);
    } else if (phase === 'start') {
      // Start screen stays quiet until "Start talking".
    }
    return () => cancelSpeech();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, personIndex, questionIndex, condStage]);

  const cleanupMedia = useCallback(() => {
    if (tickRef.current !== null) {
      window.clearTimeout(tickRef.current);
      tickRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    recorderRef.current = null;
    setLevel(0);
  }, []);

  /**
   * The server Whisper call is preferred; when it is unavailable (no
   * OpenAI-compatible ASR key — Fireworks retired its Whisper endpoint) fall
   * back to the browser's built-in speech recognition.
   */
  const fallbackToBrowser = useCallback(
    (reason: string) => {
      if (!browserSpeechAvailable()) {
        setError(reason);
        return;
      }
      setError('');
      setBrowserListening(true);
      setListening(true);
      const lang = navigator.language && navigator.language.toLowerCase().startsWith('en') ? navigator.language : 'en-GB';
      browserStopRef.current = listenWithBrowser(lang, {
        onFinal: (text) => {
          void handleAnswer(text, null);
        },
        onError: (msg) => setError(msg),
        onEnd: () => {
          setBrowserListening(false);
          setListening(false);
          browserStopRef.current = null;
        },
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [persons, personIndex, currentQuestion, condStage],
  );

  useEffect(
    () => () => {
      cleanupMedia();
      cancelSpeech();
    },
    [cleanupMedia],
  );

  // --- Answer handling -------------------------------------------------------

  const chipsFor = (qid: VoiceQuestionId, stage: number, data: ProfileData, label: string): NotedChip[] => {
    if (qid === 'nickname') return label ? [{ label }] : [];
    if (qid === 'ageBand') return [{ label: AGE_BAND_LABELS[data.ageBand] }];
    if (qid === 'sex') return [{ label: SEX_LABELS[data.sex] }];
    if (qid === 'conditions') {
      if (stage === 1) return [{ label: data.pregnant ? 'Pregnant' : 'Not pregnant' }];
      if (stage === 2) return data.triggerFoods.map((t) => ({ label: t.food, detail: t.status }));
      const chips = data.conditions.map((c) => ({ label: CONDITION_LABELS[c] }));
      return chips.length > 0 ? chips : [{ label: 'No conditions' }];
    }
    if (qid === 'allergies') {
      const chips = data.allergies.map((a) => ({ label: ALLERGY_LABELS[a] }));
      return chips.length > 0 ? chips : [{ label: 'No allergies' }];
    }
    if (qid === 'diets') {
      const chips = data.diets.map((d) => ({ label: DIET_LABELS[d] }));
      return chips.length > 0 ? chips : [{ label: 'No diet' }];
    }
    return [{ label: GOAL_LABELS[data.goal] }];
  };

  const applyPatch = (patch: Partial<ProfileData>, text: string) => {
    setPersons((list) =>
      list.map((p, i) => {
        if (i !== personIndex) return p;
        const next: ProfileData = { ...p.data, ...patch };
        if (patch.ageBand && isChild(patch.ageBand)) {
          next.goal = 'none';
        }
        if (!canBePregnant(next.ageBand, next.sex)) next.pregnant = false;
        if (patch.allergies) next.severeAllergies = p.data.severeAllergies.filter((a) => patch.allergies!.includes(a));
        if (patch.triggerFoods) {
          const merged = [...p.data.triggerFoods];
          for (const t of patch.triggerFoods) {
            const idx = merged.findIndex((x) => x.food.toLowerCase() === t.food.toLowerCase());
            if (idx >= 0) merged[idx] = t;
            else merged.push(t);
          }
          next.triggerFoods = merged;
        }
        return { ...p, data: next, transcript: text ? [...p.transcript, text] : p.transcript };
      }),
    );
  };

  const showNoted = (qid: VoiceQuestionId, stage: number, patch: Partial<ProfileData>, text: string, uncertain: boolean, language: string | null) => {
    applyPatch(patch, text);
    // Compute chips from the merged data.
    const base = { ...person.data, ...patch };
    if (patch.ageBand && isChild(patch.ageBand)) {
      base.goal = 'none';
    }
    if (!canBePregnant(base.ageBand, base.sex)) base.pregnant = false;
    if (patch.allergies) base.severeAllergies = person.data.severeAllergies.filter((a) => patch.allergies!.includes(a));
    if (patch.triggerFoods) {
      const merged = [...person.data.triggerFoods];
      for (const t of patch.triggerFoods) {
        const idx = merged.findIndex((x) => x.food.toLowerCase() === t.food.toLowerCase());
        if (idx >= 0) merged[idx] = t;
        else merged.push(t);
      }
      base.triggerFoods = merged;
    }
    setNoted(chipsFor(qid, stage, base, patch.ageBand === undefined ? person.label : person.label));
    setUncertainNote(
      uncertain ? 'You sounded unsure, so anything marked suspected needs confirming later.' : null,
    );
    setHeard(text ? { text, language } : null);
    setTapOpen(false);
    setError('');
  };

  const handleAnswer = async (text: string, language: string | null) => {
    const qid = currentQuestion;
    if (!qid) return;

    // Question 1 (nickname) is handled in code only; never sent to the model.
    if (qid === 'nickname') {
      const label = titleCaseNickname(text);
      if (!label) {
        setError("I didn't catch a nickname. Try again or type it.");
        return;
      }
      updatePerson({ label });
      showNoted(qid, 0, {}, text, false, language);
      return;
    }

    // Age and sex answers map to fixed values in code first; the model is only a fallback.
    if (qid === 'ageBand') {
      const band = ageBandFromSpeech(text);
      if (band) {
        showNoted(qid, 0, { ageBand: band }, text, false, language);
        return;
      }
    }
    if (qid === 'sex') {
      const sx = sexFromSpeech(text);
      if (sx) {
        showNoted(qid, 0, { sex: sx }, text, false, language);
        return;
      }
    }

    const effective = qid === 'conditions' && condStage === 2 ? 'triggers' : qid;
    setBusy(true);
    try {
      const res = await api('/api/voice/parse', {
        method: 'POST',
        body: JSON.stringify({
          question: effective,
          text,
          nicknames: [...persons.map((p) => p.label), ...(extraNicknames ?? [])].filter(Boolean),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        patch?: Partial<ProfileData>;
        uncertain?: boolean;
        error?: string;
      };
      if (!res.ok || !body.ok || !body.patch) {
        setTapOpen(true);
        setError(body.error ?? "I couldn't map that answer — choose the options below.");
        return;
      }
      // Validate again on this side with the same rules as the tap editor.
      const candidate = { ...emptyProfileData('adult'), ...person.data, ...body.patch };
      const norm = normalizeProfileData(candidate);
      if (!norm.ok) {
        setTapOpen(true);
        setError("I couldn't map that answer — choose the options below.");
        return;
      }
      const patch = body.patch;
      showNoted(qid, condStage, patch, text, Boolean(body.uncertain), language);
    } catch {
      setTapOpen(true);
      setError("I couldn't map that answer — choose the options below.");
    } finally {
      setBusy(false);
    }
  };

  // --- Recording -------------------------------------------------------------

  const finishRecording = useCallback(async () => {
    setListening(false);
    const chunks = chunksRef.current;
    chunksRef.current = [];
    cleanupMedia();
    if (chunks.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const blob = new Blob(chunks, { type: recorderRef.current?.mimeType || 'audio/webm' });
      const arrayBuffer = await blob.arrayBuffer();
      const decodeCtx = new AudioContext();
      const decoded = await decodeCtx.decodeAudioData(arrayBuffer);
      await decodeCtx.close();
      const samples = await resampleTo16k(decoded);
      const wav = encodeWav(samples);
      const audio = await blobToBase64(wav);
      const res = await api('/api/voice/transcribe', { method: 'POST', body: JSON.stringify({ audio }) });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setBusy(false);
        fallbackToBrowser(body.error ?? 'Could not transcribe the audio, try again');
        return;
      }
      const { text, language } = (await res.json()) as { text: string; language: string | null };
      if (!text || !text.trim()) {
        setError("I didn't catch that. Try again or type it.");
        return;
      }
      await handleAnswer(text.trim(), language);
    } catch {
      setBusy(false);
      fallbackToBrowser('Could not transcribe the audio, try again');
      return;
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanupMedia, persons, personIndex, currentQuestion, condStage]);

  const stopListening = useCallback(() => {
    if (browserStopRef.current) {
      browserStopRef.current();
      return;
    }
    if (tickRef.current !== null) {
      window.clearTimeout(tickRef.current);
      tickRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }, []);

  const startListening = useCallback(async () => {
    if (listening || busy) return;
    setError('');
    setHeard(null);
    setNoted(null);
    setUncertainNote(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => void finishRecording();
      recorder.start();
      setListening(true);

      const startedAt = performance.now();
      let spoke = false;
      let silenceSince: number | null = null;
      const tick = () => {
        const lvl = rmsLevel(analyser);
        setLevel(lvl);
        const now = performance.now();
        if (lvl > 0.08) {
          spoke = true;
          silenceSince = null;
        } else if (spoke) {
          if (silenceSince === null) silenceSince = now;
          else if (now - silenceSince >= SILENCE_MS) {
            stopListening();
            return;
          }
        }
        if (now - startedAt >= MAX_RECORD_MS) {
          stopListening();
          return;
        }
        tickRef.current = window.setTimeout(tick, 100);
      };
      tick();
    } catch {
      cleanupMedia();
      setError('Microphone is blocked. Allow the microphone or type the answer.');
    }
  }, [busy, cleanupMedia, finishRecording, listening, stopListening]);

  const onMic = () => {
    if (listening) stopListening();
    else void startListening();
  };

  // --- Flow ------------------------------------------------------------------

  const resetStep = () => {
    setNoted(null);
    setUncertainNote(null);
    setHeard(null);
    setTapOpen(false);
    setError('');
    setCondStage(0);
  };

  const enterAnyoneElse = (after: VoiceSessionState) => {
    setSession(after);
    setPhase('anyoneElse');
    resetStep();
  };

  const generateFollowUps = async (after: VoiceSessionState) => {
    pendingSessionRef.current = after;
    const notes = person.transcript.join(' ').trim().slice(0, 500);
    if (!notes) {
      enterAnyoneElse(after);
      return;
    }
    setFollowUps([]);
    setFollowUpAnswers({});
    setPhase('followups');
    setLoadingFollowUps(true);
    try {
      const res = await api('/api/onboarding/followups', {
        method: 'POST',
        body: JSON.stringify({ draft: { ...person.data, notes } }),
      });
      const body = res.ok ? await res.json() : { questions: [] };
      setFollowUps(Array.isArray(body.questions) ? body.questions.slice(0, 2) : []);
    } catch {
      setFollowUps([]);
    } finally {
      setLoadingFollowUps(false);
    }
  };

  const advanceAfterQuestion = () => {
    const next = advanceVoiceSession(session, qs.length);
    if (next.phase === 'anyoneElse') {
      void generateFollowUps(next);
    } else {
      setSession(next);
      setQuestionIndex(next.questionIndex);
      resetStep();
    }
  };

  const onContinue = () => {
    // Conditions has up to three stages: conditions, pregnancy (adults), eczema triggers.
    if (currentQuestion === 'conditions') {
      const adult = canBePregnant(person.data.ageBand, person.data.sex);
      const eczema = person.data.conditions.includes('eczema');
      if (condStage === 0) {
        if (adult) {
          setCondStage(1);
          resetStep();
          return;
        }
        if (eczema) {
          setCondStage(2);
          resetStep();
          return;
        }
      } else if (condStage === 1 && eczema) {
        setCondStage(2);
        resetStep();
        return;
      }
    }
    advanceAfterQuestion();
  };

  const onSkip = () => {
    if (currentQuestion === 'nickname' && !person.label) {
      updatePerson({ label: 'Person' });
    }
    advanceAfterQuestion();
  };

  const applyTap = (patch: Partial<ProfileData>) => {
    const qid = currentQuestion;
    if (!qid) return;
    if (qid === 'nickname') {
      updatePerson({ label: patchLabel });
      setNoted(patchLabel ? [{ label: patchLabel }] : []);
    } else {
      showNoted(qid, condStage, patch, '', false, null);
    }
  };

  const [patchLabelInitDone, setPatchLabelInitDone] = useState(false);
  useEffect(() => {
    if (tapOpen && !patchLabelInitDone) {
      setPatchLabel(person.label);
      setPatchLabelInitDone(true);
    }
    if (!tapOpen && patchLabelInitDone) setPatchLabelInitDone(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tapOpen]);

  const onAnyoneElse = (yes: boolean) => {
    const next = answerAnyoneElse(session, yes);
    if (next.phase === 'questions') {
      setPersons((list) => [...list, blankPerson()]);
      setSession(next);
      setQuestionIndex(0);
      setPhase('questions');
      resetStep();
    } else {
      setSession(next);
      setPhase('confirm');
      cancelSpeech();
    }
  };

  // Saved on purpose: no discard prompt for the close that follows Save.
  const savedRef = useRef(false);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const out: VoicePerson[] = [];
      for (const p of persons) {
        const norm = normalizeProfileData(p.data);
        if (!norm.ok) throw new Error('Some answers need fixing. Edit the person and try again.');
        const label = validateLabel(p.label) ? titleCaseNickname(p.label) || 'Person' : p.label.trim();
        await createProfile(label, norm.data);
        out.push({ label, data: norm.data });
      }
      savedRef.current = true;
      void logEvent('voice_setup_saved');
      onDone(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save, please try again.');
    } finally {
      setSaving(false);
    }
  };

  const cancelAll = () => {
    stopListening();
    cleanupMedia();
    cancelSpeech();
    onCancel();
  };

  const requestClose = useBackLayer({
    id: 'voice-setup',
    kind: 'screen',
    active: layerActive !== false,
    onClose: cancelAll,
    isDirty: () => !savedRef.current && phase !== 'start' && persons.some((p) => p.label.trim() !== '' || p.transcript.length > 0),
  });

  useEffect(() => {
    registerClose?.(requestClose);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Back arrow: previous question within the interview; closes from the start screen. */
  const goBack = () => {
    stopListening();
    cancelSpeech();
    if (phase === 'start') {
      requestClose();
      return;
    }
    if (phase === 'confirm') {
      setPhase('anyoneElse');
      return;
    }
    if (phase === 'followups' || phase === 'anyoneElse') {
      const last = Math.max(0, qs.length - 1);
      setSession({ ...session, phase: 'questions', questionIndex: last });
      setQuestionIndex(last);
      setPhase('questions');
      resetStep();
      return;
    }
    if (phase === 'questions') {
      if (condStage > 0) {
        setCondStage(condStage - 1);
        resetStep();
        return;
      }
      if (questionIndex > 0) {
        const prev = questionIndex - 1;
        setSession({ ...session, questionIndex: prev });
        setQuestionIndex(prev);
        resetStep();
        return;
      }
      if (personIndex > 0) {
        const prevPerson = personIndex - 1;
        const prevQs = questionsFor(persons[prevPerson].data.ageBand);
        const last = Math.max(0, prevQs.length - 1);
        setSession({ phase: 'questions', personIndex: prevPerson, questionIndex: last });
        setQuestionIndex(last);
        resetStep();
        return;
      }
      requestClose();
    }
  };

  // --- Tap controls (Type / Fix this / fallback) ------------------------------

  const toggleList = <T extends string>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const renderTapControl = () => {
    if (!tapOpen || !currentQuestion) return null;
    const qid = currentQuestion;
    const chip = (selected: boolean, text: string, onClick: () => void, key?: string) => (
      <button key={key ?? text} type="button" className={`chip-btn${selected ? ' selected' : ''}`} aria-pressed={selected} onClick={onClick}>
        {text}
      </button>
    );
    if (qid === 'nickname') {
      return (
        <div>
          <label className="field-label" htmlFor="voice-nick">
            Nickname
          </label>
          <div className="inline-row">
            <input id="voice-nick" value={patchLabel} maxLength={40} onChange={(e) => setPatchLabel(e.target.value)} />
            <button type="button" className="secondary" onClick={() => applyTap({})}>
              Use this
            </button>
          </div>
        </div>
      );
    }
    if (qid === 'ageBand') {
      return (
        <div>
          <p className="field-label">Age group</p>
          <div className="chips">
            {AGE_BANDS.filter((b) => b !== 'adult' || person.data.ageBand === 'adult').map((b) => chip(person.data.ageBand === b, AGE_BAND_LABELS[b], () => updateData({ ageBand: b, ...(isChild(b) ? { goal: 'none' } : {}), ...(canBePregnant(b, person.data.sex) ? {} : { pregnant: false }) }), b))}
          </div>
          <button type="button" className="secondary" onClick={() => applyTap({ ageBand: person.data.ageBand })}>
            Use this
          </button>
        </div>
      );
    }
    if (qid === 'sex') {
      return (
        <div>
          <p className="field-label">Sex</p>
          <div className="chips">
            {SEXES.map((sx) => chip(person.data.sex === sx, SEX_LABELS[sx], () => updateData({ sex: sx, ...(canBePregnant(person.data.ageBand, sx) ? {} : { pregnant: false }) }), sx))}
          </div>
          <button type="button" className="secondary" onClick={() => applyTap({ sex: person.data.sex })}>
            Use this
          </button>
        </div>
      );
    }
    if (qid === 'conditions') {
      if (condStage === 1) {
        return (
          <div>
            <p className="field-label">Pregnant?</p>
            <div className="chips">
              {chip(person.data.pregnant, 'Yes', () => updateData({ pregnant: true }))}
              {chip(!person.data.pregnant, 'No', () => updateData({ pregnant: false }))}
            </div>
            <button type="button" className="secondary" onClick={() => applyTap({ pregnant: person.data.pregnant })}>
              Use this
            </button>
          </div>
        );
      }
      if (condStage === 2) {
        const addTrigger = () => {
          const food = triggerInput.trim().slice(0, 80);
          if (!food) return;
          if (person.data.triggerFoods.some((t) => t.food.toLowerCase() === food.toLowerCase())) {
            setTriggerInput('');
            return;
          }
          const status = triggerStatusFromText(triggerInput);
          updateData({ triggerFoods: [...person.data.triggerFoods, { food, status }] });
          setTriggerInput('');
        };
        return (
          <div>
            <p className="field-label">Trigger foods</p>
            <div className="chips">
              {person.data.triggerFoods.map((t) => (
                <span key={t.food} className="chip-btn person-chip">
                  {t.food} · {t.status}
                  <button
                    type="button"
                    className="link-btn"
                    aria-label={`Set ${t.food} ${t.status === 'confirmed' ? 'suspected' : 'confirmed'}`}
                    onClick={() =>
                      updateData({
                        triggerFoods: person.data.triggerFoods.map((x) =>
                          x.food === t.food ? { ...x, status: x.status === 'confirmed' ? 'suspected' : 'confirmed' } : x,
                        ),
                      })
                    }
                  >
                    {t.status === 'confirmed' ? '→ suspected' : '→ confirmed'}
                  </button>
                </span>
              ))}
            </div>
            <div className="inline-row">
              <input value={triggerInput} maxLength={80} placeholder="e.g. milk" aria-label="Add a trigger food" onChange={(e) => setTriggerInput(e.target.value)} />
              <button type="button" className="secondary" onClick={addTrigger}>
                Add
              </button>
            </div>
            <button type="button" className="secondary" onClick={() => applyTap({ triggerFoods: person.data.triggerFoods })}>
              Use this
            </button>
          </div>
        );
      }
      return (
        <div>
          <p className="field-label">Conditions</p>
          <div className="chips">
            {CONDITIONS.map((c) => chip(person.data.conditions.includes(c), CONDITION_LABELS[c], () => updateData({ conditions: toggleList(person.data.conditions, c) }), c))}
          </div>
          <button type="button" className="secondary" onClick={() => applyTap({ conditions: person.data.conditions })}>
            Use this
          </button>
        </div>
      );
    }
    if (qid === 'allergies') {
      return (
        <div>
          <p className="field-label">Allergies</p>
          <div className="chips">
            {ALLERGIES.map((a) =>
              chip(person.data.allergies.includes(a), ALLERGY_LABELS[a], () =>
                updateData({
                  allergies: toggleList(person.data.allergies, a),
                  severeAllergies: person.data.severeAllergies.filter((s) => s !== a),
                }),
              a),
            )}
          </div>
          <button type="button" className="secondary" onClick={() => applyTap({ allergies: person.data.allergies })}>
            Use this
          </button>
        </div>
      );
    }
    if (qid === 'diets') {
      return (
        <div>
          <p className="field-label">Diet</p>
          <div className="chips">
            {chip(person.data.diets.length === 0, 'None', () => updateData({ diets: [] }))}
            {DIETS.map((d) => chip(person.data.diets.includes(d), DIET_LABELS[d], () => updateData({ diets: toggleList(person.data.diets, d) }), d))}
          </div>
          <button type="button" className="secondary" onClick={() => applyTap({ diets: person.data.diets })}>
            Use this
          </button>
        </div>
      );
    }
    return (
      <div>
        <p className="field-label">Goal</p>
        <div className="chips">
          {GOALS.map((g) => chip(person.data.goal === g, GOAL_LABELS[g], () => updateData({ goal: g }), g))}
        </div>
        <button type="button" className="secondary" onClick={() => applyTap({ goal: person.data.goal })}>
          Use this
        </button>
      </div>
    );
  };

  // --- Render ----------------------------------------------------------------

  const prompt = promptFor(currentQuestion, condStage);
  const showConditionsContext = currentQuestion === 'conditions' && condStage === 0 && conditionPrompts(person.data.ageBand, person.data.conditions, person.data.sex).length > 0;

  return (
    <div className="voice-setup">
      <div className="onb-top">
        <div className="onb-top-row">
          <BackButton onClick={goBack} />
          <span className="onb-step-count" style={{ flex: 1 }}>Voice setup</span>
          <button type="button" className="link-btn" onClick={onSwitchToTap}>
            Tap answers
          </button>
        </div>
      </div>

      <div className="voice-body">
        {phase === 'start' && (
          <StartStep
            onStart={() => {
              void logEvent('voice_setup_started');
              setSession(startVoiceSession());
              setPersons([blankPerson()]);
              setQuestionIndex(0);
              setPhase('questions');
              resetStep();
            }}
            onTap={onSwitchToTap}
          />
        )}

        {phase === 'questions' && currentQuestion && (
          <>
            {personIndex > 0 || persons.length > 1 ? (
              <p className="hint voice-person-tag">Person {personIndex + 1}{person.label ? ` · ${person.label}` : ''}</p>
            ) : null}
            <QuestionStep
              prompt={prompt}
              listening={listening}
              level={level}
              busy={busy}
              heard={heard}
              noted={noted}
              uncertainNote={uncertainNote}
              error={error}
              onMic={onMic}
              onType={() => setTapOpen(true)}
              onSkip={onSkip}
              onFix={() => setTapOpen(true)}
              onContinue={onContinue}
              tapControl={renderTapControl()}
              listeningNote={browserListening ? 'Listening (browser speech)… tap the mic to stop' : undefined}
            />
            {showConditionsContext && (
              <p className="hint voice-extra-prompt">Then: {conditionPrompts(person.data.ageBand, person.data.conditions, person.data.sex).slice(1).join(' ')}</p>
            )}
          </>
        )}

        {phase === 'followups' && (
          <div className="voice-step">
            <h1 className="voice-title">Quick follow-ups</h1>
            {loadingFollowUps && <p className="hint">Thinking of follow-up questions…</p>}
            {!loadingFollowUps && followUps.length === 0 && <p className="hint">No follow-up questions needed.</p>}
            {!loadingFollowUps &&
              followUps.map((q) => (
                <div key={q.field} className="followup-card">
                  <p>{q.question}</p>
                  <div className="chips">
                    {q.options.map((opt) => {
                      const current = followUpAnswers[q.field] ?? [];
                      const selected = current.includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          className={`chip-btn${selected ? ' selected' : ''}`}
                          aria-pressed={selected}
                          onClick={() =>
                            setFollowUpAnswers((prev) => {
                              const cur = prev[q.field] ?? [];
                              const next = q.multi ? toggleList(cur, opt) : cur[0] === opt ? [] : [opt];
                              return { ...prev, [q.field]: next };
                            })
                          }
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            <button
              type="button"
              className="scan-primary"
              disabled={loadingFollowUps}
              onClick={() => {
                if (followUps.length > 0) {
                  const applied = applyFollowUpAnswers(person.data, followUpAnswers);
                  const norm = normalizeProfileData(applied);
                  updateData(norm.ok ? norm.data : applied);
                }
                const after = pendingSessionRef.current ?? session;
                setFollowUps([]);
                setFollowUpAnswers({});
                enterAnyoneElse(after);
              }}
            >
              Continue
            </button>
          </div>
        )}

        {phase === 'anyoneElse' && (
          <div className="voice-step">
            <div className="voice-bubble" role="status" aria-live="polite">
              {VOICE_QUESTIONS.anyoneElse}
            </div>
            <div className="inline-row voice-yesno">
              <button type="button" className="scan-primary" onClick={() => onAnyoneElse(true)}>
                Yes
              </button>
              <button type="button" className="scan-secondary" onClick={() => onAnyoneElse(false)}>
                No
              </button>
            </div>
          </div>
        )}

        {phase === 'confirm' && (
          <ConfirmStep
            persons={persons}
            saving={saving}
            error={error}
            onEdit={(i) => {
              setSession({ phase: 'questions', personIndex: i, questionIndex: 0 });
              setQuestionIndex(0);
              setPhase('questions');
              resetStep();
            }}
            onAdd={() => {
              setPersons((list) => [...list, blankPerson()]);
              setSession({ phase: 'questions', personIndex: persons.length, questionIndex: 0 });
              setQuestionIndex(0);
              setPhase('questions');
              resetStep();
            }}
            onSave={() => void save()}
            onPatch={(i, patch) => {
              setPersons((list) =>
                list.map((p, idx) => {
                  if (idx !== i) return p;
                  const data = { ...p.data, ...patch };
                  if (patch.ageBand && isChild(patch.ageBand)) data.goal = 'none';
                  if (!canBePregnant(data.ageBand, data.sex)) data.pregnant = false;
                  return { ...p, data };
                }),
              );
            }}
          />
        )}
      </div>
    </div>
  );
}

export type { VoicePerson } from './ConfirmStep';
