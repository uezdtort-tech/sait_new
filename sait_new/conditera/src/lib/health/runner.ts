// Уровень E — исполнение: раннер запускает реестр проверок и сохраняет факты в health.*.
// Гарантии честности: результаты только реальные; повторный прогон группы не чаще MIN_INTERVAL_MS;
// каждая находка классифицируется детерминированно (diagnostics.ts); задача может стать resolved
// ТОЛЬКО после независимой повторной проверки (verifyTask), а не по заявлению ИИ/агента.
import { query, queryOne } from '@/lib/db';
import { CHECKS, type CheckDef, type CheckResult } from './checks';
import { classify, priorityOf } from './diagnostics';
import { maskSensitive } from './masking';
import { execSync } from 'node:child_process';

const MIN_INTERVAL_MS = 30_000;

function commitSha(): string | null {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: process.cwd(), encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

async function lastRunAt(): Promise<number | null> {
  const row = await queryOne<{ started_at: string }>('select started_at from health.runs order by started_at desc limit 1');
  return row ? new Date(row.started_at).getTime() : null;
}

export type RunOptions = { trigger: 'manual' | 'schedule' | 'ci' | 'post_fix' | 'startup'; groups?: string[]; includeHeavy?: boolean; checkIds?: string[] };

export async function runChecks(opts: RunOptions): Promise<{ runId: string; total: number; passed: number; failed: number; warned: number; skipped: number }> {
  const last = await lastRunAt();
  if (last && Date.now() - last < MIN_INTERVAL_MS && opts.trigger === 'manual') {
    throw Object.assign(new Error('Проверки запускались менее 30 секунд назад'), { code: 'HC_RATE' });
  }
  const sha = commitSha();
  const run = await queryOne<{ id: string }>(
    `insert into health.runs(trigger, commit_sha) values ($1,$2) returning id`, [opts.trigger, sha]
  );
  if (!run) throw new Error('health.runs: не удалось создать запись прогона');
  const runId = run.id;

  const selected: CheckDef[] = CHECKS.filter((c) =>
    (opts.checkIds ? opts.checkIds.includes(c.id) : (!opts.groups || opts.groups.includes(c.group)) && (opts.includeHeavy || !c.heavy))
  );
  const results: CheckResult[] = [];
  for (const def of selected) {
    try {
      const r = await def.fn({ commitSha: sha });
      results.push(r);
    } catch (e) {
      results.push({ check_id: def.id, group: def.group, status: 'fail', severity: 'major', module: 'health-center', message: `Проверка упала с исключением: ${(e as Error).message}`, duration_ms: 0, evidence: { error: maskSensitive(String((e as Error).stack ?? '').slice(0, 1000)) } });
    }
  }

  let passed = 0, failed = 0, warned = 0, skipped = 0;
  for (const r of results) {
    if (r.status === 'pass') passed++;
    else if (r.status === 'fail') failed++;
    else if (r.status === 'warn') warned++;
    else skipped++;
    await query(
      `insert into health.check_results(run_id, check_id, group_name, status, message, duration_ms, evidence, commit_sha)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
      [runId, r.check_id, r.group, r.status, r.message, r.duration_ms, JSON.stringify(r.evidence ?? {}), sha]
    );
    const finding = classify(r);
    if (finding) {
      // Дедупликация: открытая находка той же проверки обновляется, а не дублируется
      const open = await queryOne<{ id: string }>(
        `select id from health.findings where check_id = $1 and status in ('open','triaged') order by detected_at desc limit 1`, [r.check_id]
      );
      if (open) {
        await query(`update health.findings set run_id = $2, severity = $3, title = $4, impact = $5, repro = $6, evidence = $7::jsonb, detected_at = now() where id = $1`,
          [open.id, runId, finding.severity, finding.title, finding.impact, finding.repro, JSON.stringify(finding.evidence)]);
      } else {
        const f = await queryOne<{ id: string }>(
          `insert into health.findings(run_id, check_id, module, severity, title, impact, repro, evidence, detected_by)
           values ($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text,$8::jsonb,'deterministic') returning id`,
          [runId, finding.check_id, finding.module, finding.severity, finding.title, finding.impact, finding.repro, JSON.stringify(finding.evidence)]
        );
        if (f) {
          await query(
            `insert into health.tasks(finding_id, state, category, priority, component, description, evidence, discovered_by)
             values ($1::uuid,'detected',$2::text,$3::text,$4::text,$5::text,$6::jsonb,'health_check')`,
            [f.id, finding.module, priorityOf({ severity: finding.severity, module: finding.module }), finding.check_id, finding.title, JSON.stringify(finding.evidence)]
          );
        }
      }
    } else if (r.status === 'pass') {
      // Независимое подтверждение: проверка прошла → открытые находки закрываются
      await query(
        `update health.findings set status = 'resolved', resolved_at = now()
         where check_id = $1 and status in ('open','triaged')
         and exists (select 1 from health.tasks t where t.finding_id = health.findings.id and t.state = 'verification')`,
        [r.check_id]
      );
    }
  }

  const duration = Date.now() - new Date(await (await queryOne<{ started_at: string }>('select started_at from health.runs where id = $1', [runId]))!.started_at).getTime();
  await query(
    `update health.runs set finished_at = now(), total = $2, passed = $3, failed = $4, warned = $5, skipped = $6, duration_ms = $7,
     summary = $8::jsonb where id = $1`,
    [runId, results.length, passed, failed, warned, skipped, duration, JSON.stringify({ commit: sha, groups: [...new Set(results.map((r) => r.group))] })]
  );
  return { runId, total: results.length, passed, failed, warned, skipped };
}

export async function getState() {
  const run = await queryOne<Record<string, unknown>>(`select id, started_at, finished_at, trigger, commit_sha, total, passed, failed, warned, skipped, duration_ms, summary from health.runs order by started_at desc limit 1`);
  if (!run) return { run: null, checks: [], findings: [], tasks: [], adapters: [] };
  const checks = await query<Record<string, unknown>>(`select check_id, group_name, status, message, duration_ms, evidence, checked_at from health.check_results where run_id = $1 order by group_name, check_id`, [run.id]);
  const findings = await query<Record<string, unknown>>(`select id, check_id, module, severity, title, impact, repro, evidence, status, detected_at, resolved_at from health.findings order by detected_at desc limit 30`);
  const tasks = await query<Record<string, unknown>>(`select id, state, category, priority, component, description, proposed_fix, diff_text, test_result, history, assigned_agent, assigned_model, created_at, updated_at from health.tasks order by created_at desc limit 30`);
  const adapters = await query<Record<string, unknown>>(`select kind, name, enabled, mode, config, last_state, updated_at from health.adapter_config order by kind, name`);
  const runs = await query<Record<string, unknown>>(`select id, started_at, finished_at, trigger, commit_sha, total, passed, failed, warned, skipped, duration_ms from health.runs order by started_at desc limit 12`);
  return { run, runs, checks, findings, tasks, adapters };
}
