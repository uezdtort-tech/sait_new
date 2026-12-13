'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, SendHorizontal, Sparkles, Square } from 'lucide-react';

type Msg = { role: 'user' | 'assistant'; text: string; sources?: { title: string; space: string; score: number }[] };

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

// Голосовой интерфейс того же ассистента (мастер-промпт §18): STT/TTS через Web Speech API браузера —
// без внешних ключей; ошибки распознавания и отсутствие микрофона дают понятный текстовый fallback.
export default function AssistantPage() {
  const [messages, setMessages] = useState<Msg[]>([
    { role: 'assistant', text: 'Здравствуйте! Я ассистент Conditera. Помогу подобрать изделие, покажу статусы ваших заказов и бонусы, отвечу по правилам платформы — прямому расчёту, аллергенам, спорам. Спросите голосом или текстом.' },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [micSupported, setMicSupported] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // определение поддержки STT асинхронно (без setState прямо в теле эффекта)
    const t = setTimeout(() => {
      const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
      setMicSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    }, 0);
    return () => {
      clearTimeout(t);
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function ask(text: string) {
    const userMsg: Msg = { role: 'user', text };
    setMessages((m) => [...m, userMsg]);
    setBusy(true);
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: text, conversation_id: conversationId }),
      });
      const json = (await res.json()) as { ok?: boolean; data?: { reply: string; sources: { title: string; space: string; score: number }[]; conversation_id: string | null; error?: { message: string } } };
      if (json.ok && json.data) {
        setConversationId(json.data.conversation_id);
        setMessages((m) => [...m, { role: 'assistant', text: json.data!.reply, sources: json.data!.sources }]);
        if (ttsEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const utter = new SpeechSynthesisUtterance(json.data.reply.slice(0, 500));
          utter.lang = 'ru-RU';
          utter.rate = 1.05;
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(utter);
        }
      } else {
        setMessages((m) => [...m, { role: 'assistant', text: json.data?.error?.message ?? 'Сервис ассистента недоступен, попробуйте позже.' }]);
      }
    } finally {
      setBusy(false);
    }
  }

  function startVoice() {
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceError('Распознавание речи не поддерживается этим браузером — используйте текстовый ввод.');
      return;
    }
    setVoiceError(null);
    const rec = new Ctor();
    recognitionRef.current = rec;
    rec.lang = 'ru-RU';
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript ?? '';
      if (transcript) void ask(transcript);
    };
    rec.onerror = (e) => {
      setVoiceError(`Ошибка распознавания: ${e.error}. Текстовый ввод продолжает работать.`);
      setListening(false);
    };
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  }

  function stopVoice() {
    recognitionRef.current?.stop();
    setListening(false);
  }

  return (
    <div className="mx-auto flex h-[calc(100vh-8rem)] max-w-3xl flex-col px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold text-graphite-800">
          <Sparkles className="h-6 w-6 text-berry-600" aria-hidden /> AI-помощник
        </h1>
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-2 text-graphite-600">
            <input type="checkbox" checked={ttsEnabled} onChange={(e) => setTtsEnabled(e.target.checked)} className="h-5 w-5" />
            Озвучивать ответы
          </label>
        </div>
      </header>
      <p className="mt-1 text-xs text-graphite-400">
        Голос — тот же ассистент, тот же контекст: {micSupported ? 'микрофон доступен (Web Speech API)' : 'в этом браузере STT недоступен, работает текст'}. Аудио по умолчанию не хранится.
      </p>

      <section className="mt-4 flex-1 space-y-3 overflow-y-auto rounded-2xl border border-cream-300 bg-cream-100 p-4 scroll-list" aria-live="polite" aria-label="Диалог с ассистентом">
        {messages.map((m, i) => (
          <div key={i} className={`max-w-[88%] whitespace-pre-wrap rounded-xl p-3 text-sm ${m.role === 'user' ? 'ml-auto bg-berry-600 text-white' : 'bg-white text-graphite-800'}`}>
            {m.text}
            {m.sources && m.sources.length > 0 && (
              <p className="mt-2 border-t border-cream-200 pt-2 text-[11px] text-graphite-400">
                Источники: {m.sources.map((s) => `${s.title} (релевантность ${s.score.toFixed(2)})`).join('; ')}
              </p>
            )}
          </div>
        ))}
        {busy && <p className="text-sm text-graphite-400">Ассистент печатает…</p>}
        <div ref={endRef} />
      </section>

      {voiceError && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{voiceError}</p>}

      <footer className="mt-3 flex gap-2">
        <button
          onClick={listening ? stopVoice : startVoice}
          disabled={busy}
          className={`rounded-xl p-3 touch-target ${listening ? 'bg-red-600 text-white animate-pulse' : micSupported ? 'bg-cream-200 text-graphite-700 hover:bg-cream-300' : 'bg-stone-100 text-stone-400'}`}
          aria-label={listening ? 'Остановить запись' : 'Говорить'}
          title={listening ? 'Остановить запись' : 'Голосовой запрос (ru-RU)'}
        >
          {listening ? <Square className="h-5 w-5" /> : micSupported ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
        </button>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && input.trim() && !busy) { void ask(input.trim()); setInput(''); } }}
          placeholder={listening ? 'Слушаю вас…' : 'Например: где мой заказ? или найди торт без орехов'}
          aria-label="Сообщение ассистенту"
          className="flex-1 rounded-xl border border-cream-300 bg-white p-3 text-sm"
        />
        <button
          onClick={() => { if (input.trim()) { void ask(input.trim()); setInput(''); } }}
          disabled={busy || !input.trim()}
          className="rounded-xl bg-berry-600 p-3 text-white hover:bg-berry-700 disabled:opacity-50 touch-target"
          aria-label="Отправить"
        >
          <SendHorizontal className="h-5 w-5" />
        </button>
      </footer>
    </div>
  );
}
