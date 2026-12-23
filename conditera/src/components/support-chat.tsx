'use client';

// Чат поддержки. История треда всегда догружается по HTTP из БД (GET /api/chat/threads?thread_id=…)
// — «каждое сообщение сохраняется в базе, контекст не теряется при повторном входе».
// socket.io (через основной gateway → :3030) добавляет realtime: новые сообщения и чужие ответы.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { io, type Socket } from 'socket.io-client';
import { apiGet, apiPost } from '@/lib/api-client';
import { toast } from 'sonner';
import { SendHorizontal } from 'lucide-react';

type Thread = { id: string; subject: string; status: string; updated_at?: string; creator?: string; kind?: string };
type Msg = { id: string; sender_id: string | null; sender_kind: string; body: string; created_at: string };

export function SupportChat() {
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['chat-threads'],
    queryFn: () => apiGet<{ threads: Thread[]; is_support: boolean }>('/api/chat/threads'),
    retry: 1,
  });
  const [activeThreadExplicit, setActiveThread] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const [input, setInput] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Активный тред: явный выбор пользователя или первый из списка (производное значение, без setState в эффекте)
  const firstThreadId = data?.ok ? (data.data.threads[0]?.id ?? null) : null;
  const activeThread = activeThreadExplicit ?? firstThreadId;
  const unauthorized = data && !data.ok && data.error.code === 'UNAUTHORIZED';

  const mergeMessage = useCallback((m: Msg) => {
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  }, []);

  // История треда из БД (HTTP) — работает даже если realtime не подключился
  useEffect(() => {
    if (!activeThread) { setMessages([]); return; }
    let alive = true;
    setHistoryLoading(true);
    apiGet<{ messages: Msg[] }>(`/api/chat/threads?thread_id=${encodeURIComponent(activeThread)}`)
      .then((res) => {
        if (!alive) return;
        if (res.ok) setMessages(res.data.messages ?? []);
        else toast.error(res.error.message);
      })
      .finally(() => { if (alive) setHistoryLoading(false); });
    return () => { alive = false; };
  }, [activeThread]);

  // Realtime: socket.io через основной origin (проксируется к :3030)
  useEffect(() => {
    let socket: Socket | null = null;
    let cancelled = false;
    async function connect() {
      const me = await apiGet<{ user: unknown }>('/api/auth/me');
      if (cancelled || !me.ok || !me.data.user) return;
      const tokenRes = await apiGet<{ token: string }>('/api/auth/socket-token');
      if (cancelled || !tokenRes.ok) return;
      // polling первым: Next.js rewrites не проксируют websocket-upgrade; ws останется
      // как опция upgrade из handshake (если его умеет внешний reverse proxy)
      socket = io({ path: '/socket.io', auth: { token: tokenRes.data.token }, transports: ['polling', 'websocket'] });
      socketRef.current = socket;
      socket.on('connect', () => setConnected(true));
      socket.on('disconnect', () => setConnected(false));
      socket.on('connect_error', (err) => {
        setConnected(false);
        console.warn('[chat] connect_error:', err.message);
      });
      socket.on('chat:message', (m: Msg) => mergeMessage(m));
    }
    connect();
    return () => {
      cancelled = true;
      socket?.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
  }, [mergeMessage]);

  // Подписка на тред в realtime (дублирует историю — дедуп по id)
  useEffect(() => {
    if (!activeThread || !socketRef.current?.connected) return;
    socketRef.current.emit('chat:join_thread', activeThread, (res: { ok: boolean; messages?: Msg[]; error?: string }) => {
      if (res.ok) (res.messages ?? []).forEach(mergeMessage);
      else toast.error(res.error);
    });
  }, [activeThread, connected, mergeMessage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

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

  if (unauthorized) {
    return (
      <div className="rounded-xl border border-line bg-card p-6 text-center">
        <p className="text-sm font-medium text-graphite">Обращения доступны после входа</p>
        <p className="mt-1 text-sm text-warmgray">История ваших переписок сохраняется и ждёт вас при повторном входе.</p>
        <Link href="/login?next=/support" className="mt-4 inline-block rounded-xl bg-berry px-6 py-3 text-sm font-medium text-white hover:bg-berry-deep touch-target">
          Войти или зарегистрироваться
        </Link>
      </div>
    );
  }
  if (isLoading) return <p className="text-sm text-warmgray">Загрузка…</p>;
  if (!data || !data.ok) {
    return (
      <div className="rounded-xl border border-line bg-card p-6 text-center">
        <p className="text-sm text-red-600">Не удалось загрузить обращения</p>
        <button onClick={() => refetch()} className="mt-3 rounded-xl border border-line px-5 py-2.5 text-sm font-medium text-graphite hover:bg-powder-soft touch-target">
          Повторить
        </button>
      </div>
    );
  }

  const { threads, is_support } = data.data;

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr] grid-cols-1">
      <aside className="rounded-xl border border-line bg-card p-4" aria-label="Список обращений">
        <h2 className="text-sm font-semibold text-graphite">{is_support ? 'Обращения пользователей' : 'Мои обращения'}</h2>
        <ul className="mt-2 space-y-1 text-sm scroll-list">
          {threads.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => setActiveThread(t.id)}
                className={`w-full rounded-lg px-3 py-2 text-left hover:bg-milk-deep ${activeThread === t.id ? 'bg-milk-deep font-medium' : ''}`}
              >
                {t.subject}
                <span className="block text-xs text-warmgray">
                  {t.kind === 'service' && <span className="mr-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">обслуживание заказа</span>}
                  {t.creator ? `от ${t.creator}` : ''} · {t.status}
                </span>
              </button>
            </li>
          ))}
          {threads.length === 0 && <li className="text-warmgray">Обращений нет</li>}
        </ul>
      </aside>

      <section className="flex flex-col rounded-xl border border-line bg-card" aria-label="Чат">
        <header className="flex items-center justify-between border-b border-line p-3">
          <p className="text-sm font-semibold text-graphite-700">Чат поддержки</p>
          <span className={`text-xs ${connected ? 'text-emerald-600' : 'text-amber-600'}`}>
            {connected ? 'подключено' : 'подключение… (socket.io через gateway)'}
          </span>
        </header>
        <div className="flex-1 space-y-3 p-4 scroll-list min-h-64">
          {historyLoading && <p className="text-sm text-warmgray">Загружаем историю…</p>}
          {messages.map((m) => (
            <div key={m.id} className={`max-w-[85%] rounded-xl p-3 text-sm ${m.sender_kind === 'user' ? 'ml-auto bg-berry text-white' : m.sender_kind === 'support' ? 'bg-milk-deep text-graphite' : 'bg-amber-50 text-graphite-700'}`}>
              <p>{m.body}</p>
              <p className="mt-1 text-[10px] opacity-70">
                {m.sender_kind === 'user' ? 'вы' : m.sender_kind === 'support' ? 'поддержка' : 'система'} · {new Date(m.created_at).toLocaleTimeString('ru-RU')}
              </p>
            </div>
          ))}
          {!historyLoading && messages.length === 0 && activeThread && <p className="text-sm text-warmgray">Сообщений нет — начните диалог.</p>}
          {!activeThread && <p className="text-sm text-warmgray">Выберите обращение или создайте новое.</p>}
          <div ref={messagesEndRef} />
        </div>
        {activeThread && (
          <footer className="flex gap-2 border-t border-line p-3">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && send()}
              placeholder={connected ? 'Сообщение…' : 'Realtime не подключён — обновите страницу'}
              aria-label="Текст сообщения"
              disabled={!connected}
              className="flex-1 rounded-lg border border-line bg-white p-2 text-sm"
            />
            <button onClick={send} disabled={!connected || !input.trim()} className="rounded-lg bg-berry p-2 text-white hover:bg-berry-deep disabled:opacity-50 touch-target" aria-label="Отправить">
              <SendHorizontal className="h-5 w-5" />
            </button>
          </footer>
        )}
      </section>

      <form onSubmit={createThread} className="rounded-xl border border-line bg-card p-4 lg:col-span-2">
        <h2 className="text-sm font-semibold text-graphite">Новое обращение</h2>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input required value={newSubject} onChange={(e) => setNewSubject(e.target.value)} placeholder="Тема (например: торт не соответствует проекту)" className="sm:w-1/3 rounded-lg border border-line bg-white p-2 text-sm" aria-label="Тема обращения" />
          <input required value={newMessage} onChange={(e) => setNewMessage(e.target.value)} placeholder="Опишите вопрос" className="flex-1 rounded-lg border border-line bg-white p-2 text-sm" aria-label="Описание обращения" />
          <button type="submit" className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target">Создать</button>
        </div>
      </form>
    </div>
  );
}

export default SupportChat;
