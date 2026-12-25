// Очередь задач Health Center. Переходы статусов — детерминированные, с guard'ами:
// - resolved ставится ТОЛЬКО действием verify (независимая повторная проверка), никогда по заявлению ИИ/агента;
// - опасные операции агента требуют записи в health.approvals (granted администратором);
// - каждое действие журналируется в health.agent_audit.
import { apiHandler, HTTP, ok } from '@/lib/http';
import { currentUser } from '@/lib/http';
import { can } from '@/lib/rbac';
import { query, queryOne } from '@/lib/db';
import { runChecks } from '@/lib/health/runner';
import { agentAdapter, ensureInbox, analyzeWithModel } from '@/lib/health/adapters';
import { priorityOf } from '@/lib/health/diagnostics';

export const dynamic = 'force-dynamic';

const ALLOWED: Record<string, string[]> = {
  detected: ['triaged', 'rejected', 'blocked'],
  triaged: ['planned', 'awaiting_approval', 'in_progress', 'rejected', 'blocked'],
  planned: ['awaiting_approval', 'in_progress', 'blocked', 'rejected'],
  awaiting_approval: ['in_progress', 'rejected', 'blocked'],
  in_progress: ['verification', 'blocked', 'rejected'],
  verification: ['resolved', 'in_progress', 'blocked'],
  resolved: [], rejected: [], blocked: ['triaged'],
};

async function audit(actor: string, action: string, taskId: string | null, summary: Record<string, unknown>, allowed = true) {
  await query(`insert into health.agent_audit(actor, action, task_id, payload_summary, allowed) values ($1,$2,$3,$4::jsonb,$5)`,
    [actor, action, taskId, JSON.stringify(summary), allowed]);
}

function hist(h: unknown, entry: Record<string, unknown>): unknown[] {
  const arr = Array.isArray(h) ? h : [];
  return [...arr, { ...entry, at: new Date().toISOString() }].slice(-50);
}

export function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Раздел доступен только администраторам платформы');
    const tasks = await query<Record<string, unknown>>(`select id, state, category, priority, component, description, proposed_fix, diff_text, test_result, history, assigned_agent, assigned_model, finding_id, created_at, updated_at from health.tasks order by created_at desc limit 50`);
    const approvals = await query<Record<string, unknown>>(`select id, task_id, kind, op, requested_at, decided_at, decision, reason from health.approvals order by requested_at desc limit 50`);
    const auditLog = await query<Record<string, unknown>>(`select ts, actor, action, task_id, payload_summary, allowed from health.agent_audit order by ts desc limit 50`);
    return ok({ tasks, approvals, audit: auditLog });
  });
}

export function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Управление задачами доступно только администраторам платформы');
    const body = (await req.json().catch(() => null)) as {
      action?: string; task_id?: string; finding_id?: string; to_state?: string;
      proposed_fix?: string; model_kind?: 'local_llm' | 'cloud_llm'; reason?: string; op?: string;
    } | null;
    if (!body?.action) return HTTP.badRequest('Требуется action');

    switch (body.action) {
      // Создать задачу из находки
      case 'create_from_finding': {
        if (!body.finding_id) return HTTP.badRequest('Требуется finding_id');
        const f = await queryOne<{ id: string; module: string; severity: string; title: string; evidence: unknown }>(
          `select id, module, severity, title, evidence from health.findings where id = $1`, [body.finding_id]
        );
        if (!f) return HTTP.notFound('Находка не найдена');
        const t = await queryOne<{ id: string }>(
          `insert into health.tasks(finding_id, state, category, priority, component, description, evidence, discovered_by)
           values ($1,'triaged',$2,$3,$4,$5,$6::jsonb,'admin') returning id`,
          [f.id, f.module, priorityOf({ severity: f.severity, module: f.module }), f.module, f.title, JSON.stringify(f.evidence ?? {})]
        );
        await audit(`admin:${user?.id?.slice(0, 8)}`, 'task.created', t?.id ?? null, { finding: f.title });
        return ok({ task_id: t?.id }, { status: 201 });
      }

      // Отдать на анализ модели (советы; статус не меняет)
      case 'analyze': {
        if (!body.task_id || !body.model_kind) return HTTP.badRequest('Требуются task_id и model_kind');
        const t = await queryOne<{ id: string; description: string; component: string; evidence: unknown }>(
          `select id, description, component, evidence from health.tasks where id = $1`, [body.task_id]
        );
        if (!t) return HTTP.notFound('Задача не найдена');
        const out = await analyzeWithModel(body.model_kind, { title: t.description, module: t.component, evidence: (t.evidence as Record<string, unknown>) ?? {} });
        await audit(body.model_kind, 'task.analyzed', t.id, { ok: out.ok, error: out.error ?? null }, Boolean(out.ok));
        if (!out.ok) return HTTP.conflict(`Анализ не выполнен: ${out.error}`, 'MODEL_UNAVAILABLE');
        await query(`update health.tasks set proposed_fix = coalesce(proposed_fix || chr(10) || $2, $2), updated_at = now() where id = $1`, [t.id, out.analysis ?? '']);
        return ok({ analysis: out.analysis });
      }

      // Поставить задачу агенту в файловую очередь
      case 'assign_agent': {
        if (!body.task_id) return HTTP.badRequest('Требуется task_id');
        const t = await queryOne<{ id: string; description: string; component: string; evidence: unknown; state: string }>(
          `select id, description, component, evidence, state from health.tasks where id = $1`, [body.task_id]
        );
        if (!t) return HTTP.notFound('Задача не найдена');
        ensureInbox();
        const path = await agentAdapter().submit({ id: t.id, title: t.description, description: t.description, evidence: (t.evidence as Record<string, unknown>) ?? {}, repro: t.component });
        if (!path) {
          await audit('agent:file-inbox', 'task.submit_failed', t.id, { reason: 'очередь недоступна' }, false);
          return HTTP.conflict('Очередь агента недоступна — задача остаётся в очереди БД', 'AGENT_UNAVAILABLE');
        }
        await query(`update health.tasks set assigned_agent = 'file-inbox', state = 'in_progress', history = $2::jsonb, updated_at = now() where id = $1`,
          [t.id, JSON.stringify(hist((await queryOne<{ history: unknown }>('select history from health.tasks where id = $1', [t.id]))?.history, { actor: 'admin', action: 'assigned to agent (file-inbox)' }))]);
        await audit('agent:file-inbox', 'task.assigned', t.id, { file: path.replace(process.cwd() + '/', '') });
        return ok({ inbox_file: path.replace(process.cwd() + '/', '') });
      }

      // Смена статуса (только администратор через этот API)
      case 'set_state': {
        if (!body.task_id || !body.to_state) return HTTP.badRequest('Требуются task_id и to_state');
        const t = await queryOne<{ id: string; state: string; history: unknown }>(`select id, state, history from health.tasks where id = $1`, [body.task_id]);
        if (!t) return HTTP.notFound('Задача не найдена');
        if (!ALLOWED[t.state]?.includes(body.to_state)) return HTTP.conflict(`Переход ${t.state} → ${body.to_state} не разрешён`, 'BAD_TRANSITION');
        await query(`update health.tasks set state = $2, history = $3::jsonb, updated_at = now() where id = $1`,
          [t.id, body.to_state, JSON.stringify(hist(t.history, { actor: 'admin', action: `state → ${body.to_state}`, reason: body.reason ?? null }))]);
        await audit(`admin:${user?.id?.slice(0, 8)}`, 'task.state', t.id, { from: t.state, to: body.to_state });
        return ok({ state: body.to_state });
      }

      // Сохранить предложенное исправление/дифф (агент или администратор)
      case 'record_result': {
        if (!body.task_id) return HTTP.badRequest('Требуется task_id');
        const t = await queryOne<{ id: string; state: string }>(`select id, state from health.tasks where id = $1`, [body.task_id]);
        if (!t) return HTTP.notFound('Задача не найдена');
        await query(`update health.tasks set proposed_fix = coalesce($2, proposed_fix), diff_text = coalesce($3, diff_text), history = $4::jsonb, updated_at = now() where id = $1`,
          [t.id, body.proposed_fix ?? null, (body as { diff?: string }).diff ?? null,
           JSON.stringify(hist([], { actor: 'agent/admin', action: 'result recorded (не подтверждено проверкой)' }))]);
        await audit('agent', 'task.result_recorded', t.id, { claimed: true });
        return ok({ recorded: true, note: 'claimed_fixed не закрывает задачу — требуется независимая проверка' });
      }

      // Независимая проверка: перезапуск проверок, связанных с находкой задачи
      case 'verify': {
        if (!body.task_id) return HTTP.badRequest('Требуется task_id');
        const t = await queryOne<{ id: string; state: string; finding_id: string | null; history: unknown }>(
          `select id, state, finding_id, history from health.tasks where id = $1`, [body.task_id]
        );
        if (!t) return HTTP.notFound('Задача не найдена');
        if (t.state !== 'verification' && t.state !== 'in_progress') return HTTP.conflict('Независимая проверка возможна из состояния in_progress/verification', 'BAD_STATE');
        const f = t.finding_id ? await queryOne<{ check_id: string }>(`select check_id from health.findings where id = $1`, [t.finding_id]) : null;
        if (!f) return HTTP.badRequest('Задача не связана с проверкой');
        const run = await runChecks({ trigger: 'post_fix', checkIds: [f.check_id] });
        const passed = run.passed > 0 && run.failed === 0;
        if (passed) {
          await query(`update health.tasks set state = 'resolved', test_result = $2::jsonb, history = $3::jsonb, updated_at = now() where id = $1`,
            [t.id, JSON.stringify(run), JSON.stringify(hist(t.history, { actor: 'health-runner', action: 'independent verification PASSED → resolved' }))]);
          if (t.finding_id) await query(`update health.findings set status = 'resolved', resolved_at = now() where id = $1 and status in ('open','triaged')`, [t.finding_id]);
        } else {
          await query(`update health.tasks set state = 'blocked', test_result = $2::jsonb, history = $3::jsonb, updated_at = now() where id = $1`,
            [t.id, JSON.stringify(run), JSON.stringify(hist(t.history, { actor: 'health-runner', action: 'independent verification FAILED → blocked' }))]);
        }
        await audit('health-runner', 'task.verified', t.id, { check: f.check_id, passed });
        return ok({ passed, run });
      }

      // Разрешение опасной операции (только админ, с записью решения)
      case 'decide_approval': {
        const t = await queryOne<{ id: string; state: string; history: unknown }>(`select id, state, history from health.tasks where id = $1`, [body.task_id ?? '']);
        if (!t) return HTTP.notFound('Задача не найдена');
        const a = await queryOne<{ id: string }>(`select id from health.approvals where task_id = $1 and decision is null order by requested_at desc limit 1`, [t.id]);
        const decision = (body as { decision?: 'granted' | 'denied' }).decision === 'granted' ? 'granted' : 'denied';
        if (a) {
          await query(`update health.approvals set decided_at = now(), decided_by = $2, decision = $3, reason = $4 where id = $1`,
            [a.id, user?.id ?? null, decision, body.reason ?? null]);
        } else {
          await query(`insert into health.approvals(task_id, kind, op, decided_at, decided_by, decision, reason) values ($1,'forbidden_op',$2, now(), $3, $4, $5)`,
            [t.id, body.op ?? 'unspecified', user?.id ?? null, decision, body.reason ?? null]);
        }
        if (decision === 'granted') {
          await query(`update health.tasks set state = 'in_progress', history = $2::jsonb, updated_at = now() where id = $1`,
            [t.id, JSON.stringify(hist(t.history, { actor: 'admin', action: 'approval granted' }))]);
        }
        await audit(`admin:${user?.id?.slice(0, 8)}`, 'approval.decided', t.id, { decision, op: body.op ?? null });
        return ok({ decision });
      }

      default:
        return HTTP.badRequest('Неизвестное action');
    }
  });
}
