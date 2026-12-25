'use client';

// Административный интерфейс Центра качества (Уровень E / §9 ТЗ).
// Показывает только фактические результаты; у каждой проверки — статус, длительность, доказательства.
// Допускает запуск проверок, постановку задач агенту/модели и независимую повторную проверку.
import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ShieldCheck, RefreshCw, Bot, FileDiff, CheckCircle2, AlertTriangle, Clock, History } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api-client';

type CheckRow = { check_id: string; group_name: string; status: string; message: string; duration_ms: number; evidence: Record<string, unknown>; checked_at: string };
type Finding = { id: string; check_id: string; module: string; severity: string; title: string; impact: string; repro: string; evidence: Record<string, unknown>; status: string; detected_at: string };
type Task = { id: string; state: string; category: string; priority: string; component: string; description: string; proposed_fix: string | null; diff_text: string | null; test_result: Record<string, unknown> | null; history: { at: string; actor: string; action: string }[]; assigned_agent: string | null; assigned_model: string | null };
type RunRow = { id: string; started_at: string; trigger: string; commit_sha: string | null; total: number; passed: number; failed: number; warned: number; skipped: number; duration_ms: number };
type AuditRow = { ts: string; actor: string; action: string; task_id: string | null; payload_summary: Record<string, unknown>; allowed: boolean };
type AdapterState = { kind: string; name: string; available: boolean; note: string | null };

const GROUPS = ['technical', 'consistency', 'flow', 'security', 'performance', 'ai'] as const;
const GROUP_TITLES: Record<string, string> = {
  technical: 'Техническая диагностика', consistency: 'Согласованность UI/API/БД', flow: 'Пользовательские сценарии',
  security: 'Безопасность', performance: 'Производительность', ai: 'Агент и модели',
};
const STATUS_BADGE: Record<string, string> = {
  pass: 'bg-emerald-50 text-emerald-700 border-emerald-300', fail: 'bg-red-50 text-red-700 border-red-300',
  warn: 'bg-amber-50 text-amber-700 border-amber-300', skip: 'bg-milk-deep text-warmgray border-line',
};

function Json({ data }: { data: Record<string, unknown> }) {
  return <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-milk-deep p-3 text-[11px] leading-relaxed text-graphite-soft">{JSON.stringify(data, null, 2)}</pre>;
}

export function AdminHealthCenter() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<string>('overview');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const state = useQuery({ queryKey: ['hc-state'], queryFn: async () => { const r = await apiGet<Record<string, unknown>>('/api/admin/health'); if (!r.ok) throw new Error(r.error.message); return r.data; } });
  const tasksQ = useQuery({ queryKey: ['hc-tasks'], queryFn: async () => { const r = await apiGet<{ tasks: Task[]; approvals: { id: string; task_id: string; decision: string | null; kind: string; op: string }[]; audit: AuditRow[] }>('/api/admin/health/tasks'); if (!r.ok) throw new Error(r.error.message); return r.data; } });
  const adaptersQ = useQuery({ queryKey: ['hc-adapters'], queryFn: async () => { const r = await apiGet<{ adapters: Record<string, unknown>[]; states: AdapterState[]; env: Record<string, unknown> }>('/api/admin/health/adapters'); if (!r.ok) throw new Error(r.error.message); return r.data; }, enabled: tab === 'ai' });

  const run = apiPost<{ runId: string; total: number; passed: number; failed: number; warned: number; skipped: number }>;
  const act = apiPost<Record<string, unknown>>;

  async function doRun(groups?: string[], includeHeavy = false, checkIds?: string[]) {
    setBusy(true);
    try {
      const r = await run('/api/admin/health', { action: 'run', groups, includeHeavy, checkIds });
      if (!r.ok) throw new Error(r.error.message);
      toast.success(`Прогон завершён: ${r.data.passed} ✓ / ${r.data.failed} ✗ / ${r.data.warned} ⚠ / ${r.data.skipped} —`);
      void qc.invalidateQueries({ queryKey: ['hc-state'] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  }

  async function taskAction(taskId: string, action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    try {
      const r = await act('/api/admin/health/tasks', { action, task_id: taskId, ...extra });
      if (!r.ok) throw new Error(r.error.message);
      toast.success((r.data as { note?: string }).note ? String((r.data as { note?: string }).note) : 'Действие выполнено');
      void qc.invalidateQueries({ queryKey: ['hc-tasks'] });
      void qc.invalidateQueries({ queryKey: ['hc-state'] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  }

  const s = state.data ?? {};
  const lastRun = s.run as RunRow | null;
  const checks = (s.checks as CheckRow[] | undefined) ?? [];
  const findings = (s.findings as Finding[] | undefined) ?? [];
  const tasks = tasksQ.data?.tasks ?? [];
  const audit = tasksQ.data?.audit ?? [];
  const runs = (s.runs as RunRow[] | undefined) ?? [];
  const openFindings = findings.filter((f) => f.status === 'open' || f.status === 'triaged');

  const TABS = [
    ['overview', 'Общее состояние'], ['technical', 'Техническая диагностика'], ['consistency', 'Согласованность'],
    ['flow', 'Сценарии'], ['security', 'Безопасность'], ['performance', 'Производительность'],
    ['problems', 'Проблемы и очередь'], ['ai', 'Агент и модели'], ['history', 'История'],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {TABS.map(([id, title]) => id === undefined ? null : (
          <button key={id} onClick={() => setTab(String(id))}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium touch-target ${tab === String(id) ? 'bg-berry text-white' : 'border border-line bg-card text-graphite hover:bg-berry-tint'}`}>
            {title}
          </button>
        ))}
      </div>

      {state.isLoading && <div className="rounded-xl border border-line bg-card p-6 text-sm text-graphite-soft">Загрузка состояния…</div>}

      {/* Обзор */}
      {tab === 'overview' && lastRun && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[['Всего', lastRun.total, 'text-graphite'], ['Прошло', lastRun.passed, 'text-emerald-700'], ['Упало', lastRun.failed, 'text-red-700'], ['Предупреждений', lastRun.warned, 'text-amber-700'], ['Не проверено', lastRun.skipped, 'text-warmgray']].map(([t, v, c]) => (
              <div key={String(t)} className="rounded-xl border border-line bg-card p-4 text-center">
                <div className={`text-2xl font-bold ${c}`}>{String(v)}</div>
                <div className="text-xs text-warmgray">{String(t)}</div>
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-line bg-card p-4 text-sm text-graphite-soft">
            Последний прогон: {new Date(lastRun.started_at).toLocaleString('ru-RU')} · триггер «{lastRun.trigger}» · коммит <span className="font-mono">{lastRun.commit_sha ?? '—'}</span> · {lastRun.duration_ms} мс
            {openFindings.length > 0 && <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">открытых проблем: {openFindings.length}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button disabled={busy} onClick={() => doRun()} className="inline-flex items-center gap-2 rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target disabled:opacity-50">
              <RefreshCw className="h-4 w-4" aria-hidden /> Запустить все быстрые проверки
            </button>
            <button disabled={busy} onClick={() => doRun(undefined, true)} className="rounded-lg border border-berry px-4 py-2 text-sm font-medium text-berry-deep hover:bg-berry-tint touch-target disabled:opacity-50">
              Полный прогон (включая тяжёлые пробы)
            </button>
          </div>
          {GROUPS.map((g) => (
            <div key={g} className="rounded-xl border border-line bg-card p-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-graphite">{GROUP_TITLES[g]}</h3>
                <button disabled={busy} onClick={() => doRun([g])} className="rounded-lg border border-line px-3 py-1 text-xs font-medium text-berry-deep hover:bg-berry-tint touch-target">Запустить группу</button>
              </div>
              <div className="mt-3 space-y-2">
                {checks.filter((c) => c.group_name === g).map((c) => (
                  <div key={c.check_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[c.status] ?? ''}`}>{c.status}</span>
                      <span className="truncate text-graphite">{c.message}</span>
                      <span className="shrink-0 text-[11px] text-warmgray">{c.duration_ms} мс</span>
                    </div>
                    <button onClick={() => setExpanded(expanded === c.check_id ? null : c.check_id)} className="text-xs text-berry hover:underline">доказательства</button>
                  </div>
                ))}
                {checks.filter((c) => c.group_name === g).length === 0 && <p className="text-sm text-warmgray">Пока не запускалось — состояние «не проверено».</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Группа проверок */}
      {['technical', 'consistency', 'flow', 'security', 'performance'].includes(tab) && (
        <div className="rounded-xl border border-line bg-card p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-graphite">{GROUP_TITLES[tab]}</h3>
            <button disabled={busy} onClick={() => doRun([tab])} className="rounded-lg border border-berry px-3 py-1.5 text-xs font-medium text-berry-deep hover:bg-berry-tint touch-target">Запустить</button>
          </div>
          <div className="mt-3 space-y-2">
            {checks.filter((c) => c.group_name === tab).map((c) => (
              <div key={c.check_id} className="text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[c.status] ?? ''}`}>{c.status}</span>
                    <span className="truncate text-graphite">{c.message}</span>
                    <span className="shrink-0 text-[11px] text-warmgray">{c.duration_ms} мс · {new Date(c.checked_at).toLocaleString('ru-RU')}</span>
                  </div>
                  <button onClick={() => setExpanded(expanded === c.check_id ? null : c.check_id)} className="text-xs text-berry hover:underline">доказательства</button>
                </div>
                {expanded === c.check_id && <Json data={c.evidence} />}
              </div>
            ))}
            {checks.filter((c) => c.group_name === tab).length === 0 && <p className="text-sm text-warmgray">Пока не запускалось.</p>}
          </div>
        </div>
      )}

      {/* Проблемы и очередь */}
      {tab === 'problems' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-card p-4">
            <h3 className="font-semibold text-graphite">Обнаруженные проблемы ({openFindings.length})</h3>
            {openFindings.length === 0 && <p className="mt-2 text-sm text-warmgray">Открытых проблем нет.</p>}
            <div className="mt-3 space-y-3">
              {openFindings.map((f) => (
                <div key={f.id} className="rounded-lg border border-line p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${f.severity === 'critical' ? 'bg-red-50 text-red-700' : f.severity === 'major' ? 'bg-amber-50 text-amber-700' : 'bg-milk-deep text-warmgray'}`}>{f.severity}</span>
                    <span className="font-mono text-[11px] text-warmgray">{f.check_id} · {f.module}</span>
                  </div>
                  <p className="mt-1 text-graphite">{f.title}</p>
                  <p className="mt-1 text-xs text-graphite-soft">Влияние: {f.impact}</p>
                  <p className="mt-1 text-xs text-graphite-soft">Воспроизведение: {f.repro}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button disabled={busy} onClick={async () => { try { const r = await act('/api/admin/health/tasks', { action: 'create_from_finding', finding_id: f.id }); if (!r.ok) throw new Error(r.error.message); toast.success('Задача создана'); void qc.invalidateQueries({ queryKey: ['hc-tasks'] }); } catch (e) { toast.error((e as Error).message); } }}
                      className="rounded-lg border border-berry px-3 py-1 text-xs font-medium text-berry-deep hover:bg-berry-tint touch-target">Создать задачу</button>
                    <button onClick={() => setExpanded(expanded === f.id ? null : f.id)} className="rounded-lg border border-line px-3 py-1 text-xs text-graphite-soft hover:bg-milk-deep touch-target">доказательства</button>
                  </div>
                  {expanded === f.id && <Json data={f.evidence} />}
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-line bg-card p-4">
            <h3 className="font-semibold text-graphite">Очередь исправлений ({tasks.length})</h3>
            {tasks.length === 0 && <p className="mt-2 text-sm text-warmgray">Задач нет.</p>}
            <div className="mt-3 space-y-3">
              {tasks.map((t) => (
                <div key={t.id} className="rounded-lg border border-line p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${t.state === 'resolved' ? 'bg-emerald-50 text-emerald-700' : t.state === 'blocked' ? 'bg-red-50 text-red-700' : 'bg-berry-tint text-berry'}`}>{t.state}</span>
                    <span className="font-mono text-[11px] text-warmgray">{t.priority} · {t.component} · {t.assigned_agent ?? t.assigned_model ?? '—'}</span>
                  </div>
                  <p className="mt-1 text-graphite">{t.description}</p>
                  {t.test_result && <Json data={t.test_result} />}
                  {t.history?.length > 0 && (
                    <details className="mt-1 text-xs text-graphite-soft">
                      <summary className="cursor-pointer">история ({t.history.length})</summary>
                      {t.history.map((h, i) => <p key={i}>· {new Date(h.at).toLocaleString('ru-RU')} — {h.actor}: {h.action}</p>)}
                    </details>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {['triaged', 'planned', 'awaiting_approval', 'in_progress', 'verification'].map((st) => (
                      <button key={st} disabled={busy} onClick={() => taskAction(t.id, 'set_state', { to_state: st })}
                        className="rounded-lg border border-line px-2 py-1 text-[11px] text-graphite hover:bg-milk-deep touch-target">→ {st}</button>
                    ))}
                    {t.state === 'in_progress' && (
                      <button disabled={busy} onClick={() => taskAction(t.id, 'assign_agent')} className="inline-flex items-center gap-1 rounded-lg bg-berry px-3 py-1 text-xs font-medium text-white hover:bg-berry-deep touch-target">
                        <Bot className="h-3.5 w-3.5" aria-hidden /> Задача агенту
                      </button>
                    )}
                    {(t.state === 'triaged' || t.state === 'planned') && (
                      <button disabled={busy} onClick={() => taskAction(t.id, 'analyze', { model_kind: 'local_llm' })} className="rounded-lg border border-line px-2 py-1 text-[11px] text-graphite hover:bg-milk-deep touch-target" title="Анализ локальной моделью: советы, статусы не меняет">Анализ моделью</button>
                    )}
                    {(t.state === 'in_progress' || t.state === 'verification') && (
                      <button disabled={busy} onClick={() => taskAction(t.id, 'verify')} className="inline-flex items-center gap-1 rounded-lg border border-emerald-500 px-3 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 touch-target">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Независимая проверка
                      </button>
                    )}
                    <button onClick={() => setExpanded(expanded === t.id ? null : t.id)} className="rounded-lg border border-line px-2 py-1 text-[11px] text-graphite-soft hover:bg-milk-deep touch-target">детали</button>
                  </div>
                  {expanded === t.id && (
                    <div className="mt-2 space-y-2">
                      {t.proposed_fix && <div><p className="text-xs font-medium text-graphite">Предложенное исправление (от ИИ/агента — не подтверждено):</p><pre className="max-h-40 overflow-auto rounded-lg bg-milk-deep p-2 text-[11px] text-graphite-soft">{t.proposed_fix}</pre></div>}
                      {t.diff_text && <div className="flex items-center gap-2"><FileDiff className="h-4 w-4 text-berry" aria-hidden /><pre className="max-h-40 overflow-auto rounded-lg bg-milk-deep p-2 text-[11px] text-graphite-soft">{t.diff_text}</pre></div>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Агент и модели */}
      {tab === 'ai' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-card p-4 text-sm">
            <h3 className="font-semibold text-graphite">Доступность адаптеров (фактическая проверка)</h3>
            <div className="mt-3 space-y-2">
              {(adaptersQ.data?.states ?? []).map((a) => (
                <div key={`${a.kind}-${a.name}`} className="flex items-center justify-between gap-2">
                  <span className="text-graphite">{a.kind} / {a.name}</span>
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${a.available ? STATUS_BADGE.pass : STATUS_BADGE.skip}`}>{a.available ? 'доступен' : (a.note ?? 'недоступен')}</span>
                </div>
              ))}
              {(adaptersQ.data?.states ?? []).length === 0 && <p className="text-warmgray">Адаптеры ещё не конфигурировались (проверки работают без ИИ).</p>}
            </div>
            <p className="mt-3 text-xs text-graphite-soft">Локальная модель: OpenAI-compatible endpoint (Ollama/LM Studio/llama.cpp), задается HC_LLM_URL/HC_LLM_MODEL. Облачная: HC_CLOUD_PROVIDER/HC_CLOUD_MODEL/HC_CLOUD_API_KEY. Данные перед отправкой маскируются.</p>
          </div>
          <div className="rounded-xl border border-line bg-card p-4 text-sm">
            <h3 className="font-semibold text-graphite">Очередь агента (файловый обмен)</h3>
            <p className="mt-1 text-xs text-graphite-soft">pending/ и done/ в project-health/agent-inbox; протокол — PROTOCOL.md. Заявление агента «исправлено» не закрывает задачу: только независимая проверка.</p>
          </div>
        </div>
      )}

      {/* История */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-card p-4 text-sm">
            <h3 className="inline-flex items-center gap-2 font-semibold text-graphite"><History className="h-4 w-4" aria-hidden /> Прогоны проверок</h3>
            <div className="mt-3 space-y-1">
              {runs.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-1 text-xs">
                  <span>{new Date(r.started_at).toLocaleString('ru-RU')} · {r.trigger} · <span className="font-mono">{r.commit_sha ?? '—'}</span></span>
                  <span>{r.passed}✓ {r.failed}✗ {r.warned}⚠ {r.skipped}— · {r.duration_ms} мс</span>
                </div>
              ))}
              {runs.length === 0 && <p className="text-warmgray">Прогонов ещё не было.</p>}
            </div>
          </div>
          <div className="rounded-xl border border-line bg-card p-4 text-sm">
            <h3 className="font-semibold text-graphite">Аудит действий агентов и моделей</h3>
            <div className="mt-3 space-y-1">
              {audit.map((a, i) => (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-1 text-xs">
                  <span>{new Date(a.ts).toLocaleString('ru-RU')} · {a.actor} · {a.action}{a.task_id ? ` · задача ${String(a.task_id).slice(0, 8)}` : ''}</span>
                  <span className={a.allowed ? 'text-emerald-700' : 'text-red-700'}>{a.allowed ? 'разрешено' : 'отклонено'}</span>
                </div>
              ))}
              {audit.length === 0 && <p className="text-warmgray">Действий пока не было.</p>}
            </div>
          </div>
        </div>
      )}

      <p className="flex items-center gap-2 text-xs text-warmgray">
        <Clock className="h-3.5 w-3.5" aria-hidden /> Все статусы — фактические результаты последнего прогона; отсутствие ошибки не считается доказательством работоспособности.
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Решения о деньгах и статусах — только серверная бизнес-логика.
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> <Link href="/admin" className="text-berry hover:underline">В админ-панель</Link>
      </p>
    </div>
  );
}
