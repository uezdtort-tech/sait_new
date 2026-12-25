# project-health

Рабочие артефакты подсистемы Health & Development Center:
- `agent-inbox/` — файловая очередь задач локального агента (pending/ → done/), протокол в PROTOCOL.md;
- `reports/` — отчёты прогонов (заполняется CLI-раннером по необходимости).

Код подсистемы: `src/lib/health/`, API: `src/app/api/admin/health/`, интерфейс: `/admin/health`. См. docs/HEALTH-CENTER.md.
