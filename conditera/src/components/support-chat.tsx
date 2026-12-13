'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { apiGet, apiPost, getCsrfToken } from '@/lib/api-client';
import { toast } from 'sonner';
import { SendHorizontal } from 'lucide-react';

type Thread = { id: string; subject: string; status: string; updated_at?: string; creator?: string };
type Msg = { id: string; sender_id: string | null; sender_kind: string; body: string; created_at: string };

export function SupportChat() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['chat-threads'],
    queryFn: () => apiGet<{ threads: Thread[]; is_support: boolean }>('/api/chat/threads'),
  });
  const [activeThreadExplicit, setActiveThread] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const [input, setInput] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Активный тред: явный выбор пользователя или первый из списка (производное значение, без setState в эффекте)
  const firstThreadId = data?.ok ? (data.data.threads[0]?.id ?? null) : null;
  const activeThread = activeThreadExplicit ?? firstThreadId;

  useEffect(() => {
    let socket: Socket | null = null;
    async function connect() {
      const me = await apiGet<{ user: unknown }>('/api/auth/me');
      if (!me.ok || !me.data.user) return;
      const tokenRes = await apiGet<{ token: string }>('/api/auth/socket-token');
      if (!tokenRes.ok) return;
      // socket.io подключается через основной origin (проксируется к :3030)
      socket = io({ path: '/socket.io', auth: { token: tokenRes.data.token }, transports: ['websocket', 'polling'] });
      socketRef.current = socket;
      socket.on('connect', () => setConnected(true));
      socket.on('disconnect', () => setConnected(false));
      socket.on('connect_error', (err) => {
        setConnected(false);
        console.warn('[chat] connect_error:', err.message);
      });
      socket.on('chat:message', (m: Msg) => {
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      });
    }
    connect();
    return () => { socket?.disconnect(); };
  }, []);

  useEffect(() => {
    if (!activeThread || !socketRef.current?.connected) return;
    socketRef.current.emit('chat:join_thread', activeThread, (res: { ok: boolean; messages?: Msg[]; error?: string }) => {
      if (res.ok) setMessages(res.messages ?? []);
      else toast.error(res.error);
    });
  }, [activeThread, connected]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function createThread(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiPost<{ thread_id: string }>('/api/chat/threads', { subject: newSubject, first_message: newMessage });
    if (res.ok) {
      toast.success('Обращение создано');
      setNewSubject(''); setNewMessage('');
      setActiveThread(res.data.thread_id);
      qc.invalidateQueries({ queryKey: ['chat-threads'] });
    } else {
      toast.error(res.error.message);
    }
  }

  function send() {
    if (!input.trim() || !activeThread || !socketRef.current?.connected) return;
    socketRef.current.emit('chat:send', { thread_id: activeThread, body: input.trim() }, (res: { ok: boolean; error?: string }) => {
      if (!res.ok) toast.error(res.error);
    });
    setInput('');
  }

  if (isLoading) return <p className="text-sm text-graphite-400">Загрузка…</p>;
  if (!data?.ok) return <p className="text-sm text-red-600">Ошибка загрузки обращений</p>;

  const isSupport = data.data.is_support;

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <aside className="rounded-xl border border-cream-300 bg-cream-100 p-4" aria-label="Список обращений">
        <h2 className="text-sm font-semibold text-graphite-800">{isSupport ? 'Обращения пользователей' : 'Мои обращения'}</h2>
        <ul className="mt-2 space-y-1 text-sm scroll-list">
          {data.data.threads.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => setActiveThread(t.id)}
                className={`w-full rounded-lg px-3 py-2 text-left hover:bg-cream-200 ${activeThread === t.id ? 'bg-cream-200 font-medium' : ''}`}
              >
                {t.subject}
                <span className="block text-xs text-graphite-400">{t.creator ? `от ${t.creator}` : ''} · {t.status}</span>
              </button>
            </li>
          ))}
          {data.data.threads.length === 0 && <li className="text-graphite-400">Обращений нет</li>}
        </ul>
      </aside>

      <section className="flex flex-col rounded-xl border border-cream-300 bg-cream-100" aria-label="Чат">
        <header className="flex items-center justify-between border-b border-cream-300 p-3">
          <p className="text-sm font-semibold text-graphite-700">Чат поддержки</p>
          <span className={`text-xs ${connected ? 'text-emerald-600' : 'text-amber-600'}`}>
            {connected ? 'подключено' : 'подключение… (socket.io через gateway)'}
          </span>
        </header>
        <div className="flex-1 space-y-3 p-4 scroll-list min-h-64">
          {messages.map((m) => (
            <div key={m.id} className={`max-w-[85%] rounded-xl p-3 text-sm ${m.sender_kind === 'user' ? 'ml-auto bg-berry-600 text-white' : m.sender_kind === 'support' ? 'bg-cream-200 text-graphite-800' : 'bg-amber-50 text-graphite-700'}`}>
              <p>{m.body}</p>
              <p className="mt-1 text-[10px] opacity-70">
                {m.sender_kind === 'user' ? 'вы' : m.sender_kind === 'support' ? 'поддержка' : 'система'} · {new Date(m.created_at).toLocaleTimeString('ru-RU')}
              </p>
            </div>
          ))}
          {messages.length === 0 && activeThread && <p className="text-sm text-graphite-400">Сообщений нет — начните диалог.</p>}
          {!activeThread && <p className="text-sm text-graphite-400">Выберите обращение или создайте новое.</p>}
          <div ref={messagesEndRef} />
        </div>
        {activeThread && (
          <footer className="flex gap-2 border-t border-cream-300 p-3">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && send()}
              placeholder="Сообщение…"
              aria-label="Текст сообщения"
              className="flex-1 rounded-lg border border-cream-300 bg-white p-2 text-sm"
            />
            <button onClick={send} disabled={!connected || !input.trim()} className="rounded-lg bg-berry-600 p-2 text-white hover:bg-berry-700 disabled:opacity-50 touch-target" aria-label="Отправить">
              <SendHorizontal className="h-5 w-5" />
            </button>
          </footer>
        )}
      </section>

      <form onSubmit={createThread} className="rounded-xl border border-cream-300 bg-cream-100 p-4 lg:col-span-2">
        <h2 className="text-sm font-semibold text-graphite-800">Новое обращение</h2>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input required value={newSubject} onChange={(e) => setNewSubject(e.target.value)} placeholder="Тема (например: торт не соответствует проекту)" className="sm:w-1/3 rounded-lg border border-cream-300 bg-white p-2 text-sm" aria-label="Тема обращения" />
          <input required value={newMessage} onChange={(e) => setNewMessage(e.target.value)} placeholder="Опишите вопрос" className="flex-1 rounded-lg border border-cream-300 bg-white p-2 text-sm" aria-label="Описание обращения" />
          <button type="submit" className="rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 touch-target">Создать</button>
        </div>
      </form>
    </div>
  );
}

export default SupportChat;
