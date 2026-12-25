import { GoldBeam } from '../../shared/GoldBeam';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, History, Maximize2, Mic, MicOff, Plus, Search, Settings2, ShieldCheck, Sparkles, Square, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { ApprovalCenterPanel, BusinessPulseGrid, ProviderStatusPill, RichReply } from './CommandCenterWidgets';
import type { AdminAssistantResponse, AppCapability, AssistantConversationDetail, AssistantConversationSummary, AssistantMemoryItem, AssistantPreferences, DevChangeRequest, SttVocabularyResponse } from '../../../../shared/api-types';
import { del, get, patch, post, qs } from '../api';
import { useBackToClose } from '../../shared/history';
import { errorText, navigate } from '../lib';

/**
 * Paradise Assistant: an original glowing-orb voice assistant for the web admin.
 * Answers come only from POST /v1/staff/assistant (database figures; changes are proposals the admin confirms). Voice uses the browser's
 * Web Speech API when available (recognition: Chrome/Edge/Safari; speech: all modern browsers); typing always works.
 */

export type OrbState = 'idle' | 'listening' | 'processing' | 'speaking';

export function Orb({ state, size = 160, levelRef }: { state: OrbState; size?: number; levelRef?: { readonly current: number } }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!levelRef) return;
    let raf = 0;
    let smooth = 0;
    const tick = () => {
      smooth += ((levelRef.current ?? 0) - smooth) * 0.25;
      el.current?.style.setProperty('--level', smooth.toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [levelRef]);
  return (
    <div ref={el} className={`orb orb-${state}`} style={{ width: size, height: size }} aria-hidden>
      <div className="orb-glow" />
      <div className="orb-core">
        <span className="orb-l orb-l1" />
        <span className="orb-l orb-l2" />
        <span className="orb-l orb-l3" />
        <span className="orb-l orb-l4" />
        <span className="orb-shine" />
      </div>
    </div>
  );
}

export function Waveform({ state, levelRef, bars = 28 }: { state: OrbState; levelRef?: { readonly current: number }; bars?: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const kids = () => Array.from(el.current?.children ?? []) as HTMLElement[];
    const tick = (t: number) => {
      const level = state === 'listening' ? (levelRef?.current ?? 0) : 0;
      kids().forEach((k, i) => {
        const phase = Math.sin(t / 220 + i * 0.55) * 0.5 + 0.5;
        const centre = 1 - Math.abs(i - (bars - 1) / 2) / (bars / 2);
        const amp = state === 'listening' ? 0.15 + level * 1.6 : state === 'speaking' ? 0.35 + 0.45 * Math.abs(Math.sin(t / 140 + i)) : state === 'processing' ? 0.25 : 0.08;
        k.style.transform = `scaleY(${Math.max(0.06, Math.min(1, amp * (0.35 + phase * 0.65) * (0.4 + centre * 0.8)))})`;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state, levelRef, bars]);
  return (
    <div className={`wave wave-${state}`} ref={el} aria-hidden>
      {Array.from({ length: bars }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- browser voice helpers

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
const RecognitionCtor = (): (new () => Recognition) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

function pickVoice(lang: 'en' | 'hi' | 'hinglish'): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  if (lang !== 'en') return voices.find((v) => v.lang.toLowerCase().startsWith('hi')) ?? voices.find((v) => v.lang === 'en-IN');
  return voices.find((v) => v.lang === 'en-IN') ?? voices.find((v) => v.lang.startsWith('en'));
}

interface Turn {
  q: string;
  a?: AdminAssistantResponse;
  error?: string;
}

const STARTERS = ["Show today's revenue", 'Thar Roxx ka price 500 kam kardo', 'Kaunsi car sabse zyada profit de rahi hai?', 'Show vehicles due for servicing', 'Swift ka insurance 12000 add karo', 'आज की कमाई बताओ'];

const convStorageKey = (userId: string) => `paradise_asst_conv_${userId}`;

function hydrateTurnsFromDetail(detail: AssistantConversationDetail): Turn[] {
  const out: Turn[] = [];
  for (const m of detail.messages) {
    if (m.role === 'user') {
      out.push({ q: m.content });
    } else {
      const answer: AdminAssistantResponse = {
        intent: (m.intent as AdminAssistantResponse['intent']) ?? 'ANSWER',
        language: 'hinglish',
        reply: m.content,
        speech: '',
        suggestions: [],
        conversationId: detail.id,
      };
      const last = out.at(-1);
      if (last && !last.a && !last.error) last.a = answer;
      else out.push({ q: '…', a: answer });
    }
  }
  return out;
}

function AssistantPanel({ userId, unitId, onClose, full }: { userId: string; unitId?: string; onClose?: () => void; full?: boolean }) {
  const [state, setState] = useState<OrbState>('idle');
  const [text, setText] = useState('');
  const [interim, setInterim] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [speak, setSpeak] = useState(true);
  const [micError, setMicError] = useState<string | null>(null);
  // Proposals already confirmed or cancelled (their buttons are replaced by the outcome).
  const [decided, setDecided] = useState<Record<string, 'confirmed' | 'cancelled'>>({});
  const [crDecided, setCrDecided] = useState<Record<string, 'approved' | 'cancelled'>>({});
  const [wrongOpen, setWrongOpen] = useState<Record<string, boolean>>({});
  const [wrongNote, setWrongNote] = useState<Record<string, string>>({});
  const [prefLang, setPrefLang] = useState<'hinglish' | 'en' | 'hi'>('hinglish');
  const [panel, setPanel] = useState<null | 'settings' | 'history' | 'approvals'>(null);
  const [memories, setMemories] = useState<AssistantMemoryItem[]>([]);
  const [changeRequests, setChangeRequests] = useState<DevChangeRequest[]>([]);
  const [capabilities, setCapabilities] = useState<AppCapability[]>([]);
  const [conversations, setConversations] = useState<AssistantConversationSummary[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyBusy, setHistoryBusy] = useState(false);
  const [activeContextLabel, setActiveContextLabel] = useState<string | null>(null);
  const [sttCorrections, setSttCorrections] = useState<SttVocabularyResponse['corrections']>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);

  const applyDetail = useCallback((detail: AssistantConversationDetail) => {
    setConversationId(detail.id);
    setTurns(hydrateTurnsFromDetail(detail));
    const ents = detail.activeEntities ?? {};
    const label = (ents.carLabel as string | undefined) ?? (ents.bookingReference as string | undefined) ?? (ents.branch as string | undefined) ?? null;
    setActiveContextLabel(label);
    try { localStorage.setItem(convStorageKey(userId), detail.id); } catch { /* ignore */ }
  }, [userId]);

  // Hydrate persistent conversation strictly scoped to this authenticated admin (never reuse legacy global key).
  useEffect(() => {
    let alive = true;
    setTurns([]);
    setDecided({});
    setCrDecided({});
    setConversationId(undefined);
    setActiveContextLabel(null);
    try { localStorage.removeItem('paradise_asst_conv_id'); } catch { /* ignore */ }
    let savedId: string | null = null;
    try { savedId = localStorage.getItem(convStorageKey(userId)); } catch { /* ignore */ }
    (async () => {
      if (savedId) {
        try {
          const detail = await get<AssistantConversationDetail>(`/v1/staff/assistant/conversations/${savedId}`);
          if (alive) applyDetail(detail);
          return;
        } catch {
          try { localStorage.removeItem(convStorageKey(userId)); } catch { /* ignore */ }
        }
      }
      // Fall back to the admin's latest conversation from the server (cross-device continuity: Android -> Web).
      try {
        const list = await get<{ items: AssistantConversationSummary[] }>('/v1/staff/assistant/conversations?limit=1');
        const latest = list.items?.[0];
        if (latest && alive) {
          const detail = await get<AssistantConversationDetail>(`/v1/staff/assistant/conversations/${latest.id}`);
          if (alive) applyDetail(detail);
        }
      } catch {
        /* offline or no prior conversations yet */
      }
    })();
    return () => { alive = false; };
  }, [userId, applyDetail]);

  const loadConversations = useCallback(async (q = '') => {
    setHistoryBusy(true);
    try {
      const res = await get<{ items: AssistantConversationSummary[] }>(`/v1/staff/assistant/conversations${qs({ q: q.trim() || undefined, limit: 30 })}`);
      setConversations(res.items ?? []);
    } catch {
      setConversations([]);
    } finally {
      setHistoryBusy(false);
    }
  }, []);

  const openHistory = () => {
    if (panel === 'history') {
      setPanel(null);
      return;
    }
    setPanel('history');
    void loadConversations(historyQuery);
  };

  useEffect(() => {
    if (panel !== 'history') return;
    const t = window.setTimeout(() => void loadConversations(historyQuery), 180);
    return () => window.clearTimeout(t);
  }, [panel, historyQuery, loadConversations]);

  const resumeConversation = async (id: string) => {
    try {
      const detail = await get<AssistantConversationDetail>(`/v1/staff/assistant/conversations/${id}`);
      applyDetail(detail);
      setDecided({});
      setCrDecided({});
      setPanel(null);
    } catch (e) {
      setMicError(errorText(e));
    }
  };

  const removeConversation = async (id: string) => {
    try {
      await del(`/v1/staff/assistant/conversations/${id}`);
      setConversations((list) => list.filter((c) => c.id !== id));
      if (conversationId === id) {
        setTurns([]);
        setConversationId(undefined);
        setActiveContextLabel(null);
        try { localStorage.removeItem(convStorageKey(userId)); } catch { /* ignore */ }
      }
    } catch (e) {
      setMicError(errorText(e));
    }
  };

  useEffect(() => {
    get<SttVocabularyResponse>('/v1/staff/assistant/stt-vocabulary')
      .then((v) => setSttCorrections(v.corrections ?? []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    get<AssistantPreferences>('/v1/staff/assistant/preferences')
      .then((p) => {
        if (p?.preferredLanguage) {
          setPrefLang(p.preferredLanguage);
          setVoiceLang(p.preferredLanguage === 'hi' ? 'hi-IN' : 'en-IN');
        }
      })
      .catch(() => undefined);
  }, []);

  const changeLang = async (next: 'hinglish' | 'en' | 'hi') => {
    setPrefLang(next);
    setVoiceLang(next === 'hi' ? 'hi-IN' : 'en-IN');
    try {
      await patch('/v1/staff/assistant/preferences', { preferredLanguage: next });
    } catch {
      /* keep local preference even if offline */
    }
  };

  const openSettings = async () => {
    setPanel('settings');
    try {
      const [m, c, cap] = await Promise.all([
        get<{ items: AssistantMemoryItem[] }>('/v1/staff/assistant/memories'),
        get<{ items: DevChangeRequest[] }>('/v1/staff/assistant/change-requests'),
        get<{ capabilities: AppCapability[] }>('/v1/staff/assistant/capabilities'),
      ]);
      setMemories(m.items ?? []);
      setChangeRequests(c.items ?? []);
      setCapabilities(cap.capabilities ?? []);
    } catch {
      /* silently leave lists empty */
    }
  };

  const decideCr = async (id: string, decision: 'approve' | 'cancel') => {
    try {
      await post(`/v1/staff/assistant/change-requests/${id}/decide`, { decision });
      setCrDecided((d) => ({ ...d, [id]: decision === 'approve' ? 'approved' : 'cancelled' }));
      setChangeRequests((list) => list.map((x) => (x.id === id ? { ...x, status: decision === 'approve' ? 'APPROVED' : 'CANCELLED' } : x)));
    } catch (e) {
      setMicError(errorText(e));
    }
  };

  const startNewChat = () => {
    setTurns([]);
    setDecided({});
    setCrDecided({});
    setConversationId(undefined);
    setActiveContextLabel(null);
    setPanel(null);
    try { localStorage.removeItem(convStorageKey(userId)); } catch { /* ignore */ }
  };
  const level = useRef(0);
  const rec = useRef<Recognition | null>(null);
  const audio = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const canListen = Boolean(RecognitionCtor());

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [turns]);
  // The last few turns go with each question so follow-ups ("aur Swift ka?") make sense to the assistant (D-039).
  const turnsRef = useRef<Turn[]>([]);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  const stopAudio = useCallback(() => {
    if (!audio.current) return;
    cancelAnimationFrame(audio.current.raf);
    audio.current.stream.getTracks().forEach((t) => t.stop());
    void audio.current.ctx.close();
    audio.current = null;
    level.current = 0;
  }, []);

  useEffect(
    () => () => {
      rec.current?.abort();
      stopAudio();
      window.speechSynthesis?.cancel();
    },
    [stopAudio],
  );

  const say = useCallback(
    (a: AdminAssistantResponse) => {
      if (speak && window.speechSynthesis && a.speech) {
        const u = new SpeechSynthesisUtterance(a.speech);
        const v = pickVoice(a.language);
        if (v) u.voice = v;
        u.lang = v?.lang ?? (a.language === 'en' ? 'en-IN' : 'hi-IN');
        u.rate = 1.02;
        u.onstart = () => setState('speaking');
        u.onend = () => setState('idle');
        u.onerror = () => setState('idle');
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
        setTimeout(() => setState((st) => (st === 'processing' ? 'idle' : st)), 1500);
      } else setState('idle');
    },
    [speak],
  );

  /** Confirm or cancel the changes the assistant proposed. Nothing changes until Confirm. */
  const decide = useCallback(
    async (p: NonNullable<AdminAssistantResponse['proposal']>, language: AdminAssistantResponse['language'], choice: 'confirm' | 'cancel', correctionText?: string) => {
      window.speechSynthesis?.cancel();
      setDecided((d) => ({ ...d, [p.id]: choice === 'confirm' ? 'confirmed' : 'cancelled' }));
      const label = choice === 'confirm' ? (language === 'en' ? 'Confirm' : 'Haan, kar do') : correctionText ? `Galat hai: ${correctionText}` : language === 'en' ? 'Cancel' : 'Nahi';
      setTurns((t) => [...t, { q: label }]);
      setState('processing');
      try {
        const a =
          choice === 'confirm'
            ? await post<AdminAssistantResponse>(`/v1/staff/assistant/proposals/${p.id}/confirm`, { language, approvalChannel: 'ui_tap' })
            : (await post(`/v1/staff/assistant/proposals/${p.id}/cancel`, correctionText ? { correctionText } : {}),
              { intent: 'CANCELLED', language, reply: correctionText ? 'Feedback note kar liya! Kuch nahi badla.' : language === 'hi' ? 'रद्द कर दिया। कुछ नहीं बदला।' : language === 'hinglish' ? 'Cancel kar diya. Kuch nahi badla.' : 'Cancelled. Nothing was changed.', speech: '', suggestions: [] } as AdminAssistantResponse);
        setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a } : x)));
        say(a);
      } catch (e) {
        setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, error: errorText(e) } : x)));
        setState('idle');
      }
    },
    [say],
  );

  const ask = useCallback(
    async (message: string) => {
      const q = message.trim();
      if (!q) return;
      setText('');
      setInterim('');
      setState('processing');
      const history = turnsRef.current
        .filter((x) => x.a)
        .slice(-5)
        .flatMap((x) => [
          { role: 'user' as const, text: x.q },
          { role: 'assistant' as const, text: x.a!.reply },
        ]);
      setTurns((t) => [...t, { q }]);
      try {
        const idempotencyKey = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
        const a = await post<AdminAssistantResponse>('/v1/staff/assistant', { message: q, unitId, conversationId, history, idempotencyKey, channel: 'web' });
        if (a.conversationId) {
          setConversationId(a.conversationId);
          try { localStorage.setItem(convStorageKey(userId), a.conversationId); } catch { /* ignore */ }
        }
        setTurns((t) => {
          // A spoken "haan"/"nahi" (or a new request) settles any proposal still showing buttons.
          if (a.intent === 'EXECUTED' || a.intent === 'CANCELLED' || a.intent === 'PROPOSAL') {
            setDecided((d) => {
              const next = { ...d };
              for (const x of t) if (x.a?.proposal && !next[x.a.proposal.id]) next[x.a.proposal.id] = a.intent === 'EXECUTED' ? 'confirmed' : 'cancelled';
              return next;
            });
          }
          return t.map((x, i) => (i === t.length - 1 ? { ...x, a } : x));
        });
        say(a);
      } catch (e) {
        setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, error: errorText(e) } : x)));
        setState('idle');
      }
    },
    [unitId, conversationId, userId, say],
  );

  async function listen() {
    if (state === 'listening') {
      rec.current?.stop();
      return;
    }
    const Ctor = RecognitionCtor();
    if (!Ctor) return;
    setMicError(null);
    window.speechSynthesis?.cancel();
    // Mic level for the orb and waveform (optional; recognition works without it).
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const loop = () => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        level.current = Math.min(1, Math.sqrt(sum / buf.length) * 4);
        if (audio.current) audio.current.raf = requestAnimationFrame(loop);
      };
      audio.current = { stream, ctx, raf: requestAnimationFrame(loop) };
    } catch {
      /* level meter unavailable; keep going */
    }
    const r = new Ctor();
    r.lang = voiceLang;
    r.interimResults = true;
    r.continuous = false;
    let finalText = '';
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalText += res[0].transcript;
        else live += res[0].transcript;
      }
      setInterim(finalText + live);
    };
    r.onerror = (e) => {
      setMicError(e.error === 'not-allowed' ? 'Microphone access was blocked. Allow it in the browser, or type your question.' : e.error === 'no-speech' ? 'I did not hear anything. Try again.' : `Voice input stopped (${e.error}).`);
    };
    r.onend = () => {
      stopAudio();
      rec.current = null;
      if (finalText.trim()) {
        let fixed = finalText;
        for (const rule of [...sttCorrections].sort((a, b) => b.from.length - a.from.length)) {
          fixed = fixed.replace(new RegExp(`\\b${rule.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), rule.to);
        }
        void ask(fixed);
      } else setState((s) => (s === 'listening' ? 'idle' : s));
    };
    rec.current = r;
    setState('listening');
    r.start();
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(text);
  };
  const last = turns.at(-1)?.a;
  const suggestions = last?.suggestions ?? STARTERS;
  const label = state === 'listening' ? (interim || 'Listening…') : state === 'processing' ? 'Looking at your data…' : state === 'speaking' ? 'Speaking' : 'Ask about revenue, cars, services or bookings';

  return (
    <div className={`asst ${full ? 'asst-full' : ''}`}>
      <div className="asst-head">
        <div className="row gap-xs">
          <Sparkles size={16} className="gold-text" />
          <b>Paradise Assistant</b>
          <ProviderStatusPill />
        </div>
        <div className="row gap-xs">
          <select
            className="lang"
            value={prefLang}
            onChange={(e) => void changeLang(e.target.value as 'hinglish' | 'en' | 'hi')}
            aria-label="Assistant language"
            title="Assistant language"
          >
            <option value="hinglish">Hinglish</option>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
          </select>
          <button className="icon-btn" onClick={() => setPanel((p) => (p === 'approvals' ? null : 'approvals'))} title="Approval Center" aria-label="Approval Center">
            <ShieldCheck size={17} />
          </button>
          <button className="icon-btn" onClick={openHistory} title="Chat history" aria-label="Chat history">
            <History size={17} />
          </button>
          <button className="icon-btn" onClick={startNewChat} title="New chat" aria-label="New chat">
            <Plus size={17} />
          </button>
          <button className="icon-btn" onClick={() => void openSettings()} title="Settings, memory & changes" aria-label="Assistant settings">
            <Settings2 size={17} />
          </button>
          {state === 'speaking' ? (
            <button
              className="icon-btn"
              onClick={() => { window.speechSynthesis?.cancel(); setState('idle'); }}
              title="Stop voice playback"
              aria-label="Stop voice playback"
            >
              <Square size={15} />
            </button>
          ) : (
            <button className="icon-btn" onClick={() => setSpeak((s) => !s)} title={speak ? 'Mute spoken replies' : 'Speak replies'} aria-label={speak ? 'Mute spoken replies' : 'Speak replies'}>
              {speak ? <Volume2 size={17} /> : <VolumeX size={17} />}
            </button>
          )}
          {onClose ? (
            <>
              <button className="icon-btn" onClick={() => { navigate('/assistant'); onClose(); }} title="Open full command center" aria-label="Open full assistant page">
                <Maximize2 size={16} />
              </button>
              <button className="icon-btn" onClick={onClose} aria-label="Close assistant">
                <X size={18} />
              </button>
            </>
          ) : null}
        </div>
      </div>
      {activeContextLabel ? (
        <div className="asst-ctx small">
          <span>Active context: <b>{activeContextLabel}</b></span>
          <button className="icon-btn" onClick={() => setActiveContextLabel(null)} aria-label="Dismiss context label"><X size={13} /></button>
        </div>
      ) : null}
      {panel === 'approvals' ? <ApprovalCenterPanel onClose={() => setPanel(null)} /> : null}
      {panel === 'history' ? (
        <div className="proposal asst-history">
          <div className="row spread">
            <b className="small">Conversation History</b>
            <div className="row gap-xs">
              <button className="btn btn-secondary" onClick={startNewChat}>New chat</button>
              <button className="icon-btn" onClick={() => setPanel(null)} aria-label="Close history"><X size={15} /></button>
            </div>
          </div>
          <div className="asst-search">
            <Search size={14} className="muted" />
            <input
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
              placeholder="Search past chats…"
              aria-label="Search past conversations"
              maxLength={120}
            />
          </div>
          {historyBusy ? (
            <div className="muted tiny">Loading conversations…</div>
          ) : conversations.length === 0 ? (
            <div className="muted tiny">No matching conversations yet.</div>
          ) : (
            <div className="asst-history-list">
              {conversations.map((convItem) => {
                const carTag = typeof convItem.activeEntities?.carLabel === 'string' ? convItem.activeEntities.carLabel : null;
                return (
                  <div key={convItem.id} className={`asst-history-item ${conversationId === convItem.id ? 'active' : ''}`}>
                    <button className="asst-history-open" onClick={() => void resumeConversation(convItem.id)}>
                      <span className="strong small truncate block">{convItem.title || 'Untitled conversation'}</span>
                      <span className="muted tiny block truncate">
                        {new Date(convItem.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        {convItem.messageCount ? ` · ${convItem.messageCount} msgs` : ''}
                        {carTag ? ` · ${carTag}` : ''}
                      </span>
                    </button>
                    <button className="icon-btn" aria-label="Delete conversation" onClick={() => void removeConversation(convItem.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
      {panel === 'settings' ? (
        <div className="proposal" style={{ margin: '0 16px 12px', maxHeight: 280, overflowY: 'auto' }}>
          <div className="row spread">
            <b className="small">AI Controls · Language, Memory & Change Requests</b>
            <button className="icon-btn" onClick={() => setPanel(null)} aria-label="Close controls"><X size={15} /></button>
          </div>
          <div className="row spread" style={{ marginTop: 6 }}>
            <span className="small muted">Capabilities ({capabilities.filter((c) => c.supportStatus === 'live').length}/{capabilities.length} live)</span>
            <button className="btn btn-secondary" onClick={() => { setPanel(null); navigate('/learning'); onClose?.(); }}>Learning Center</button>
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>Change Requests ({changeRequests.length})</div>
          {changeRequests.slice(0, 5).map((cr) => (
            <div key={cr.id} className="proposal-item">
              <div className="strong small">{cr.title}</div>
              <div className="muted tiny">{cr.requestCategory.replace(/_/g, ' ')} · {cr.riskLevel} · {cr.status}</div>
              {cr.status === 'AWAITING_APPROVAL' ? (
                <div className="row gap-xs" style={{ marginTop: 4 }}>
                  <button className="btn btn-secondary" onClick={() => void decideCr(cr.id, 'cancel')}>Cancel</button>
                  <button className="btn btn-primary" onClick={() => void decideCr(cr.id, 'approve')}>Approve plan</button>
                </div>
              ) : null}
            </div>
          ))}
          <div className="small muted" style={{ marginTop: 8 }}>Saved Memories ({memories.length})</div>
          {memories.slice(0, 6).map((m) => (
            <div key={m.id} className="row spread small" style={{ padding: '4px 0' }}>
              <span className="grow">{m.summary}</span>
              <button
                className="icon-btn"
                aria-label="Delete memory"
                onClick={async () => {
                  await del(`/v1/staff/assistant/memories/${m.id}`);
                  setMemories((list) => list.filter((x) => x.id !== m.id));
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <div className="asst-stage">
        <button className="orb-btn" onClick={() => (canListen ? void listen() : undefined)} aria-label={canListen ? (state === 'listening' ? 'Stop listening' : 'Speak a question') : 'Paradise Assistant'} disabled={!canListen || state === 'processing'}>
          <Orb state={state} size={full ? 190 : 150} levelRef={level} />
        </button>
        <Waveform state={state} levelRef={level} />
        <div className="asst-label">{label}</div>
        {micError ? <div className="small bad-text center">{micError}</div> : null}
      </div>
      <div className="asst-log" ref={scroller}>
        {turns.map((t, i) => (
          <div key={i} className="turn">
            <div className="bubble bubble-q">{t.q}</div>
            {t.a ? (
              <div className="bubble bubble-a glass">
                <div>
                  <RichReply text={t.a.reply} />
                  {t.a.verified ? <span className="pill pill-good" style={{ marginLeft: 8, fontSize: 10 }}>Verified</span> : null}
                  {t.a.riskLevel && t.a.riskLevel !== 'READ' ? <span className={`pill pill-${t.a.riskLevel === 'HIGH' ? 'bad' : 'warn'}`} style={{ marginLeft: 6, fontSize: 10 }}>{t.a.riskLevel}</span> : null}
                </div>
                {t.a.provider ? (
                  <div className="muted tiny" style={{ marginTop: 4 }}>
                    {t.a.isFallback
                      ? `Live DB fallback (${t.a.fallbackReason ?? 'rule-based'})`
                      : t.a.provider === 'gemini'
                        ? 'Answered by Gemini'
                        : t.a.provider}
                  </div>
                ) : null}
                {t.a.partialResults?.length ? (
                  <div className="proposal" style={{ marginTop: 8 }}>
                    {t.a.partialResults.map((pr, k) => (
                      <div key={k} className="proposal-item">
                        <div className="strong small">{pr.label}</div>
                        <div className="muted small">{pr.status.replace('_', ' ')} · {pr.detail}</div>
                      </div>
                    ))}
                  </div>
                ) : null}
                {t.a.period ? <div className="muted small">{t.a.period.from === t.a.period.to ? t.a.period.from : `${t.a.period.from} → ${t.a.period.to}`}</div> : null}
                {t.a.changeRequest ? (
                  <div className="proposal" style={{ marginTop: 8 }}>
                    <div className="strong small">{t.a.changeRequest.requestCategory.replace(/_/g, ' ')} · {t.a.changeRequest.riskLevel} risk</div>
                    <div className="muted small">{t.a.changeRequest.summary}</div>
                    {t.a.changeRequest.dependencies.length ? <div className="muted tiny">Needs: {t.a.changeRequest.dependencies.join('; ')}</div> : null}
                    <div className="muted tiny">Files: {t.a.changeRequest.affectedFiles.slice(0, 4).join(', ')}</div>
                    {crDecided[t.a.changeRequest.id] ? (
                      <div className={`small strong ${crDecided[t.a.changeRequest.id] === 'approved' ? 'good-text' : 'muted'}`}>
                        Plan {crDecided[t.a.changeRequest.id]} (code not modified yet)
                      </div>
                    ) : (
                      <div className="row gap-xs">
                        <button className="btn btn-secondary" onClick={() => void decideCr(t.a!.changeRequest!.id, 'cancel')}>Cancel</button>
                        <button className="btn btn-primary grow" onClick={() => void decideCr(t.a!.changeRequest!.id, 'approve')}>Approve plan</button>
                      </div>
                    )}
                  </div>
                ) : null}
                {t.a.proposal ? (
                  <div className="proposal">
                    {t.a.proposal.riskTier ? (
                      <div className="row between" style={{ marginBottom: 4 }}>
                        <span
                          className="tiny strong"
                          style={{
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: t.a.proposal.riskTier === 'CRITICAL' ? 'rgba(220,38,38,0.18)' : t.a.proposal.riskTier === 'HIGH' ? 'rgba(245,158,11,0.18)' : 'rgba(16,185,129,0.16)',
                            color: t.a.proposal.riskTier === 'CRITICAL' ? '#f87171' : t.a.proposal.riskTier === 'HIGH' ? '#fbbf24' : '#34d399',
                          }}
                        >
                          {t.a.proposal.riskTier} RISK
                        </span>
                        {t.a.proposal.requiresUiTap ? <span className="tiny muted">Tap Confirm required</span> : null}
                      </div>
                    ) : null}
                    {t.a.proposal.actions.map((p, j) => (
                      <div key={j} className="proposal-item">
                        <div className="strong">{p.car}</div>
                        <div className="muted small">{p.label}</div>
                        <div className="num">
                          {p.before ? (
                            <>
                              <s className="muted">{p.before}</s> → {' '}
                            </>
                          ) : null}
                          <span className="strong gold-text">{p.after}</span>
                        </div>
                      </div>
                    ))}
                    {decided[t.a.proposal.id] ? (
                      <div className={`small strong ${decided[t.a.proposal.id] === 'confirmed' ? 'good-text' : 'muted'}`}>{decided[t.a.proposal.id] === 'confirmed' ? 'Confirmed' : 'Cancelled / Rejected'}</div>
                    ) : (
                      <div style={{ display: 'grid', gap: 6 }}>
                        <div className="row gap-xs">
                          <button className="btn btn-secondary" onClick={() => setWrongOpen((w) => ({ ...w, [t.a!.proposal!.id]: !w[t.a!.proposal!.id] }))}>
                            Galat hai
                          </button>
                          <button className="btn btn-primary grow" onClick={() => void decide(t.a!.proposal!, t.a!.language, 'confirm')}>
                            Confirm changes
                          </button>
                        </div>
                        {wrongOpen[t.a.proposal.id] ? (
                          <div className="row gap-xs">
                            <input
                              className="input grow"
                              placeholder="Optional: kya galat tha?"
                              maxLength={200}
                              value={wrongNote[t.a.proposal.id] ?? ''}
                              onChange={(e) => setWrongNote((n) => ({ ...n, [t.a!.proposal!.id]: e.target.value }))}
                            />
                            <button
                              className="btn btn-secondary"
                              onClick={() => void decide(t.a!.proposal!, t.a!.language, 'cancel', (wrongNote[t.a!.proposal!.id] ?? '').trim() || undefined)}
                            >
                              Send
                            </button>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : null}
                {!t.a.proposal && t.a.rows?.length ? (
                  <div className="asst-rows">
                    {t.a.rows.map((r, j) => (
                      <button
                        key={j}
                        className="asst-row"
                        onClick={() => {
                          if (r.bookingId) navigate(`/bookings/${r.bookingId}`);
                          else if (r.unitId) navigate(`/car/${r.unitId}`);
                          onClose?.();
                        }}
                      >
                        <span className="grow text-left">
                          <span className="strong">{r.title}</span>
                          {r.subtitle ? <span className="muted small block">{r.subtitle}</span> : null}
                        </span>
                        {r.value ? <span className="num strong">{r.value}</span> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : t.error ? (
              <div className="bubble bubble-a note-bad">{t.error}</div>
            ) : (
              <div className="bubble bubble-a glass typing">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="chips asst-chips">
        {suggestions.slice(0, 4).map((s) => (
          <button key={s} className="chip" onClick={() => void ask(s)} disabled={state === 'processing'}>
            {s}
          </button>
        ))}
      </div>
      <GoldBeam size="sm" active={state === 'processing' || state === 'listening'}>
      <form className="asst-input glass" onSubmit={submit}>
        {canListen ? (
          <select className="lang" value={voiceLang} onChange={(e) => setVoiceLang(e.target.value as 'en-IN' | 'hi-IN')} aria-label="Voice language" title="Voice language">
            <option value="en-IN">EN</option>
            <option value="hi-IN">हिं</option>
          </select>
        ) : null}
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type in English, Hindi or Hinglish…" aria-label="Ask the assistant" maxLength={300} />
        {canListen ? (
          <button type="button" className={`icon-btn mic ${state === 'listening' ? 'on' : ''}`} onClick={() => void listen()} aria-label={state === 'listening' ? 'Stop listening' : 'Speak'}>
            {state === 'listening' ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
        ) : null}
        <button type="submit" className="send" disabled={!text.trim() || state === 'processing'} aria-label="Send">
          <ArrowUp size={18} />
        </button>
      </form>
      </GoldBeam>
      <p className="muted tiny center">Answers from your live data. Changes to prices, deposits, services, expenses and maintenance happen only after you confirm.</p>
    </div>
  );
}

export function AssistantLauncher({ unitId, userId }: { unitId?: string; userId: string }) {
  const [open, setOpen] = useState(false);
  // Back closes the panel (instead of leaving the page); the phone top bar's assistant button opens it.
  useBackToClose(open, () => setOpen(false));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('paradise:admin-assistant', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paradise:admin-assistant', onOpen);
    };
  }, []);
  return (
    <>
      <button className={`fab ${open ? 'fab-hidden' : ''}`} onClick={() => setOpen(true)} aria-label="Open Paradise Assistant" title="Paradise Assistant">
        <Orb state="idle" size={54} />
      </button>
      {open ? (
        <div className="sheet-root">
          <div className="modal-backdrop" onClick={() => setOpen(false)} />
          <div className="sheet glass">
            <AssistantPanel userId={userId} unitId={unitId} onClose={() => setOpen(false)} />
          </div>
        </div>
      ) : null}
    </>
  );
}

export function AssistantPage({ userId }: { userId: string }) {
  return (
    <div className="page">
      <BusinessPulseGrid />
      <AssistantPanel userId={userId} full />
    </div>
  );
}
