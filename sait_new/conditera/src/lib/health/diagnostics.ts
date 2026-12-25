// Уровень C — диагностика: классификация находок по конституции и карте модулей.
// Детерминированно: сопоставление check_id → модуль, влияние, приоритет. Без ИИ.
import type { CheckResult } from './checks';
import type { FindingInsert } from './types';

const MODULE_BY_CHECK: Record<string, string> = {
  app_http: 'app', api_health: 'api', db_connect: 'db', pg_extensions: 'db', migrations_applied: 'db/migrations',
  worker_heartbeat: 'worker/outbox', transition_matrix: 'orders/state-machine', price_integrity: 'orders/pricing',
  settlement_match: 'payments/direct-settlement', server_side_pricing: 'orders/pricing', rls_enabled: 'security/rls',
  auth_required: 'security/auth', register_rate_limit: 'security/rate-limit', secrets_in_repo: 'security/hygiene',
  flow_invalid_transition: 'orders/state-machine', flow_order_visibility: 'security/isolation',
  flow_lifecycle: 'orders/lifecycle', perf_home: 'performance', ai_local_llm: 'ai/local-llm', agent_inbox: 'ai/agent-inbox',
};

const IMPACT_BY_GROUP: Record<string, string> = {
  technical: 'Покупатель и исполнитель не могут пользоваться сервисом.',
  consistency: 'Пользователь видит одну цену, сервер другую; риск неверных обязательств сторон.',
  flow: 'Сценарий покупки ломается у пользователя; риск недоступности ключевого пути.',
  security: 'Риск несанкционированного доступа к данным или действиям.',
  performance: 'Замедление сценариев, риск потери пользователя при ожидании.',
  ai: 'Влияет только на интеллектуальные подсказки; базовые проверки продолжают работать.',
};

export function classify(r: CheckResult): FindingInsert | null {
  if (r.status === 'pass' || r.status === 'skip') return null;
  const severity = r.severity ?? (r.status === 'warn' ? 'minor' : 'major');
  return {
    check_id: r.check_id,
    module: r.module ?? MODULE_BY_CHECK[r.check_id] ?? 'unknown',
    severity,
    title: `${r.message}`,
    impact: IMPACT_BY_GROUP[r.group] ?? 'Влияние требует уточнения при разборе.',
    repro: r.repro ?? `Запустить проверку ${r.check_id} (группа ${r.group}) в Центре качества.`,
    evidence: { ...r.evidence, duration_ms: r.duration_ms, group: r.group },
  };
}

/** Приоритет задачи: критические деньги/безопасность — p1, сценарии — p1/p2, прочее — p3 */
export function priorityOf(f: { severity: string; module: string }): 'p1' | 'p2' | 'p3' {
  if (f.severity === 'critical') return 'p1';
  if (f.module.startsWith('payments') || f.module.startsWith('orders') || f.severity === 'major') return 'p2';
  return 'p3';
}
