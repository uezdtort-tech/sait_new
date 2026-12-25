// Уровни D/E — адаптеры моделей и агента. Единые интерфейсы, провайдеры не зашиты в бизнес-логику.
// Гарантии: недоступность модели не влияет на проверки; агент не меняет статусы задач сам;
// всё содержимое для внешних систем проходит маскирование; каждое действие агента журналируется.
import { query, queryOne } from '@/lib/db';
import { maskSensitive } from './masking';
import { resolve, join } from 'node:path';
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, renameSync } from 'node:fs';

// Корень проекта: cwd при next start и CLI — каталог conditera (в standalone-стейдже — корень стейджа)
export const PROJECT_ROOT = process.cwd();
export const INBOX_DIR = join(PROJECT_ROOT, 'project-health', 'agent-inbox');

export interface ModelAdapter {
  kind: 'local_llm' | 'cloud_llm';
  name: string;
  available(): Promise<boolean>;
  chat(system: string, user: string, opts?: { maxTokens?: number }): Promise<{ ok: boolean; text?: string; error?: string }>;
}

/** Локальная модель через OpenAI-compatible endpoint (Ollama / LM Studio / llama.cpp server) */
export class LocalOpenAIAdapter implements ModelAdapter {
  kind = 'local_llm' as const;
  constructor(readonly name: string, private cfg: { endpoint: string; model: string; timeoutMs?: number; maxTokens?: number }) {}
  async available(): Promise<boolean> {
    try {
      const r = await fetch(`${this.cfg.endpoint.replace(/\/+$/, '')}/models`, { signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 3000) });
      return r.status === 200;
    } catch { return false; }
  }
  async chat(system: string, user: string): Promise<{ ok: boolean; text?: string; error?: string }> {
    try {
      const r = await fetch(`${this.cfg.endpoint.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 20000),
        body: JSON.stringify({
          model: this.cfg.model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: maskSensitive(user) }],
          max_tokens: this.cfg.maxTokens ?? 512,
          temperature: 0.2,
        }),
      });
      if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
      const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
      return { ok: true, text: j.choices?.[0]?.message?.content ?? '' };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

/** Облачная модель через OpenAI-compatible API любого провайдера (конфиг в health.adapter_config) */
export class CloudOpenAIAdapter implements ModelAdapter {
  kind = 'cloud_llm' as const;
  constructor(readonly name: string, private cfg: { endpoint: string; model: string; apiKeyEnv: string; timeoutMs?: number; maxTokens?: number }) {}
  async available(): Promise<boolean> {
    return Boolean(process.env[this.cfg.apiKeyEnv] && this.cfg.endpoint && this.cfg.model);
  }
  async chat(system: string, user: string): Promise<{ ok: boolean; text?: string; error?: string }> {
    const key = process.env[this.cfg.apiKeyEnv];
    if (!key) return { ok: false, error: `ключ не задан в переменной ${this.cfg.apiKeyEnv}` };
    try {
      const r = await fetch(`${this.cfg.endpoint.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 30000),
        body: JSON.stringify({
          model: this.cfg.model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: maskSensitive(user) }],
          max_tokens: this.cfg.maxTokens ?? 512,
          temperature: 0.2,
        }),
      });
      if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
      const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
      return { ok: true, text: j.choices?.[0]?.message?.content ?? '' };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

export function adapterFor(kind: 'local_llm' | 'cloud_llm', name: string): ModelAdapter | null {
  // Конфигурация только из server-side конфига БД + env; секреты наружу не отдаются
  // (синхронный запрос невозможен в этой точке — адаптеры создаются из закешированной строки env/дефолта).
  if (kind === 'local_llm') {
    const endpoint = process.env.HC_LLM_URL || 'http://127.0.0.1:11434/v1';
    const model = process.env.HC_LLM_MODEL || 'local';
    return new LocalOpenAIAdapter(name, { endpoint, model, timeoutMs: Number(process.env.HC_LLM_TIMEOUT_MS) || 20000 });
  }
  // cloud: только по явно заданным переменным окружения, по умолчанию выключен
  const provider = process.env.HC_CLOUD_PROVIDER;
  if (!provider) return null;
  const known: Record<string, { endpoint: string; apiKeyEnv: string }> = {
    openrouter: { endpoint: 'https://openrouter.ai/api/v1', apiKeyEnv: 'HC_CLOUD_API_KEY' },
    openai: { endpoint: 'https://api.openai.com/v1', apiKeyEnv: 'HC_CLOUD_API_KEY' },
  };
  const cfg = known[provider];
  if (!cfg) return null;
  return new CloudOpenAIAdapter(name || provider, { ...cfg, model: process.env.HC_CLOUD_MODEL || provider });
}

// ---------------- Агент: файловый обмен (подтверждённый механизм очереди) ----------------
export interface AgentAdapter {
  name: string;
  /** Поставить задачу в очередь агента. Возвращает путь файла задачи или null (очередь недоступна). */
  submit(task: { id: string; title: string; description: string; evidence: Record<string, unknown>; repro: string }): Promise<string | null>;
  /** Прочитать результат из done/, если агент его уже положил. */
  result(taskId: string): Promise<{ found: boolean; claimed_fixed?: boolean; diff?: string; notes?: string } | null>;
}

/**
 * FileInboxAgentAdapter — интеграция агента без API: очередь задач в project-health/agent-inbox
 * (pending/ → агенты разбирают → results кладут в done/<id>.json по PROTOCOL.md).
 * Никакой имитации: если каталог недоступен, submit возвращает null и задача остаётся в БД-очереди.
 */
export class FileInboxAgentAdapter implements AgentAdapter {
  name = 'file-inbox';
  async submit(task: { id: string; title: string; description: string; evidence: Record<string, unknown>; repro: string }): Promise<string | null> {
    try {
      const pending = join(INBOX_DIR, 'pending');
      mkdirSync(pending, { recursive: true });
      const file = join(pending, `${task.id}.json`);
      writeFileSync(file, JSON.stringify({
        ...task,
        evidence: JSON.parse(maskSensitive(JSON.stringify(task.evidence))),
        instructions: 'См. PROTOCOL.md: результат положить в done/<task-id>.json. Ключ claimed_fixed не является подтверждением — задачу закрывает только независимая проверка.',
      }, null, 2), { encoding: 'utf8' });
      await query(`insert into health.agent_audit(actor, action, task_id, payload_summary) values ($1,$2,$3,$4::jsonb)`,
        ['file-inbox-agent', 'task.submitted', task.id, JSON.stringify({ file: file.replace(`${PROJECT_ROOT}/`, '') })]);
      return file;
    } catch {
      return null;
    }
  }
  async result(taskId: string): Promise<{ found: boolean; claimed_fixed?: boolean; diff?: string; notes?: string } | null> {
    const done = join(INBOX_DIR, 'done');
    if (!existsSync(done)) return null;
    const file = join(done, `${taskId}.json`);
    if (!existsSync(file)) return null;
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return { found: true, notes: 'результат не читается (повреждён json)' }; }
  }
}

export function agentAdapter(): AgentAdapter { return new FileInboxAgentAdapter(); }

/** Анализ находки моделью (Уровень D). Возвращает строго структурированный ответ с фактами. */
export async function analyzeWithModel(kind: 'local_llm' | 'cloud_llm', finding: { title: string; module: string; evidence: Record<string, unknown> }): Promise<{ ok: boolean; analysis?: string; error?: string }> {
  const adapter = adapterFor(kind, kind);
  if (!adapter) return { ok: false, error: 'адаптер не настроен' };
  const available = await adapter.available();
  if (!available) return { ok: false, error: 'модель недоступна — проверочный контур работает без ИИ' };
  const system = 'Ты — ассистент инженера платформы Conditera. Анализируй только предоставленные факты. Формат ответа: ПРИЧИНА (вероятная), ФАКТЫ (что видно в данных), НЕИЗВЕСТНО (чего не хватает), УВЕРЕННОСТЬ (низкая/средняя/высокая), РЕКОМЕНДАЦИЯ. Не утверждай, что исправил что-либо. Финансовые факты подтверждает только бизнес-логика.';
  const out = await adapter.chat(system, `Находка: ${finding.title}\nМодуль: ${finding.module}\nДоказательства: ${JSON.stringify(finding.evidence).slice(0, 4000)}`);
  if (!out.ok) return out;
  await query(`insert into health.agent_audit(actor, action, payload_summary) values ($1,$2,$3::jsonb)`,
    [`${kind}:${adapter.name}`, 'finding.analyzed', JSON.stringify({ title: finding.title, model: kind })]);
  return { ok: true, analysis: out.text };
}

/** Инициализация инбокса агента (идемпотентно) */
export function ensureInbox(): boolean {
  try {
    const pending = join(INBOX_DIR, 'pending');
    const done = join(INBOX_DIR, 'done');
    mkdirSync(pending, { recursive: true });
    mkdirSync(done, { recursive: true });
    const proto = join(INBOX_DIR, 'PROTOCOL.md');
    if (!existsSync(proto)) {
      writeFileSync(proto, `# Протокол файлового обмена с агентом-разработчиком\n\n1. Задачи появляются в pending/<task-id>.json (описание, доказательства — замаскированы, repro).\n2. Агент изучает код репозитория, готовит изменение В СВОЕЙ ВЕТКЕ и кладёт результат в done/<task-id>.json:\n   { "claimed_fixed": true|false, "diff": "...", "notes": "...", "branch": "..." }.\n3. claimed_fixed НЕ закрывает задачу: статус resolved ставит только независимая повторная проверка (health-center runner, группа той же проверки).\n4. Запрещены агенту без явного разрешения владельца: push, merge, reset, удаление веток/данных, изменение основной БД, применение миграций, изменение финансовых правил.\n5. Каждое действие агента журналируется в health.agent_audit.\n`, { encoding: 'utf8' });
    }
    return true;
  } catch { return false; }
}
