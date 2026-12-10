# Устройство системы (filelab-48)

## Компоненты и процессы

```
                        компьютер проверяющего / браузер
                                   │ HTTP :80
                                   ▼
                        ┌────────────────────┐
                        │  nginx (root)      │  /var/www/filelab — статика
                        │  reverse proxy     │  /api/ → 127.0.0.1:3000
                        └─────────┬──────────┘
                                  │
              ┌───────────────────▼───────────────────┐
              │ filelab-api.service (user filelab)    │
              │ server.mjs · Express 5 + Multer 2     │
              │ приём multipart, лимиты, запись в БД  │
              │ выдача статусов и результатов         │
              └───────────────────┬───────────────────┘
                                  │ SQLite (WAL, busy_timeout 5 s)
                                  │ /var/lib/filelab/filelab.sqlite
              ┌───────────────────▼───────────────────┐
              │ filelab-worker.service (user filelab) │
              │ worker.mjs — координатор очереди      │
              │ MAX_CONCURRENT_JOBS (1 или 2)         │
              │  ├─ fork src/job-runner.mjs (задание 1)│
              │  └─ fork src/job-runner.mjs (задание 2)│
              │     ребёнок: anonymize48 + артефакты  │
              └───────────────────────────────────────┘
```

- **nginx** — единственная точка входа снаружи: раздаёт `public/` из
  `/var/www/filelab` и проксирует `/api/` на Node `127.0.0.1:3000`.
  `client_max_body_size 64m` покрывает multipart-накладные расходы при
  предметном лимите 50 MiB.
- **filelab-api** (`server.mjs`) — HTTP API. Не обрабатывает файлы и не трогает
  выполняющиеся задания: перезапуск API не прерывает worker.
- **filelab-worker** (`worker.mjs`) — один процесс-координатор. Забирает
  задания короткой транзакцией SQLite и запускает **отдельный дочерний процесс**
  `src/job-runner.mjs` на каждое задание, не более `MAX_CONCURRENT_JOBS`
  одновременно. PID ребёнка пишется в БД и в журнал.
- **job-runner** — ребёнок координатора: читает входы из каталога задания,
  вызывает предметный модуль `src/anonymize48.mjs`, пишет артефакты.
- **SQLite** (`node:sqlite`, встроен в Node 24) — постоянное состояние заданий;
  переживает перезапуск API, worker и перезагрузку ОС.
- **Каталоги заданий** `/var/lib/filelab/jobs/<id>/`: `meta.json` (роли и
  подписи), `input/000N.bin` (входы под серверными именами), `results/`
  (финальные артефакты), `results.json` / `error.json` (внутренние манифесты).
  Входы и внутренние файлы не публикуются ни одним маршрутом.

## Поток одного задания

1. `POST /api/jobs` (multipart: повторяемое `files`, поле `params="{}"`).
   Multer стримит файлы во временный каталог `DATA_DIR/tmp/upload-<uuid>/`
   под серверными именами; лимиты 10 MiB/файл, 10 файлов, 50 MiB сумма.
2. Сервер проверяет `params` (для темы 48 ровно `{}`) и число файлов (ровно 2),
   создаёт каталог задания, переносит входы в `input/`, пишет `meta.json`,
   вставляет строку `queued` в SQLite. Ответ **202** `{id, state, createdAt}`.
   Журнал: `job_accepted`.
3. Координатор в цикле (200 мс) при свободном слоте выполняет
   `BEGIN IMMEDIATE; SELECT … queued ORDER BY created_at, seq LIMIT 1;
   UPDATE … running; COMMIT` — атомарный захват, двойной запуск невозможен.
   Журнал: `job_started` с PID ребёнка.
4. Ребёнок: строгий UTF-8 → CSV-парсер → проверки → сортировка uid по кодовым
   точкам → псевдонимы `u0001…` → замена в обеих таблицах → проверка
   ordersPerUser по всем строкам. Каждый артефакт: временный файл в
   `results/` → `rename` в финальное имя; манифест `results.json` — последним.
5. Координатор по exit-коду ребёнка проверяет манифест (имена, наличие,
   размеры) и только затем короткой транзакцией ставит `succeeded`
   (`finishedAt`, results, summary). Журнал: `job_succeeded`.
   При ошибке темы — `failed` с кодом из `error.json` (`unknown_user`,
   `duplicate_uid`, …). Журнал: `job_failed`.
6. `GET /api/jobs/:id` отдаёт состояние и ссылки;
   `GET /api/jobs/:id/results/:name` — скачивание по whitelist из манифеста.
   UI опрашивает список каждые 2.5 с и восстанавливает историю после
   перезагрузки страницы.

## Состояния и отказоустойчивость

| Событие | Поведение |
|---|---|
| Перезапуск только API | задания и worker не затрагиваются; история из SQLite |
| Остановка worker (SIGTERM) | координатор завершает детей, пишет им `failed/interrupted`; `queued` остаются в очереди; API принимает и показывает очередь |
| Авария worker (SIGKILL main) | на старте координатор подтверждает смерть каждого старого ребёнка (на Linux — identity-проверка PID по /proc cmdline перед любым сигналом, SIGTERM→SIGKILL) и только затем `failed/interrupted`; если смерть не подтверждена — задание остаётся `running`, очередь блокируется, восстановление повторяется каждые 5 с; после подтверждения очередь продолжается |
| Тайм-аут задания | `JOB_TIMEOUT_MS` (по умолчанию 120000): ребёнок SIGTERM→SIGKILL, `failed/timeout` |
| Перезагрузка ОС | systemd `enable` поднимает обе службы; nginx и SSH тоже; история на диске |

Незавершённый результат недоступен как готовый: публикация только после
`rename` всех артефактов и проверки манифеста координатором; маршрут выдачи
требует `state='succeeded'` и точного имени из манифеста.

## Схема SQLite

```sql
CREATE TABLE jobs (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,  -- стабильный порядок
  id            TEXT NOT NULL UNIQUE,               -- UUID, [A-Za-z0-9_-]{1,128}
  state         TEXT NOT NULL CHECK (state IN ('queued','running','succeeded','failed')),
  created_at    TEXT NOT NULL,                      -- UTC ISO 8601 (ms, Z)
  started_at    TEXT,                               -- null до запуска
  finished_at   TEXT,                               -- null до завершения
  error_code    TEXT,                               -- null при успехе
  error_message TEXT,
  results_json  TEXT,                               -- [{name,size}] после успеха
  summary_json  TEXT,                               -- безопасные агрегаты
  child_pid     INTEGER,                            -- PID ребёнка while running
  params_json   TEXT NOT NULL DEFAULT '{}',
  input_count   INTEGER NOT NULL DEFAULT 0,
  input_bytes   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_jobs_state ON jobs(state, seq);
PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;
```

Все переходы состояния — короткие транзакции; транзакция никогда не открыта
во время обработки файлов. Захват — `BEGIN IMMEDIATE` + повторная проверка
`state='queued'` в UPDATE.

## Права и разграничение

- Код и конфигурация `/opt/filelab` — `root:root`, службы читают, но не пишут.
- Данные `/var/lib/filelab` — `filelab:filelab` 0750.
- Статика `/var/www/filelab` — `root:root`, nginx читает.
- `/etc/filelab.env` — `root:root` 0600, читает systemd до сброса привилегий.
- Обе службы: `User=filelab`, `NoNewPrivileges`, `ProtectSystem=strict`,
  `ReadWritePaths=/var/lib/filelab`, `ProtectHome`, `PrivateTmp`.
- root — только администрирование и доступ преподавателя.

## Граница библиотек и собственного кода

- Сторонние: `express` (HTTP), `multer` (multipart), `csv-parse`/`csv-stringify`
  (разбор/запись CSV), `node:sqlite` (встроенный драйвер БД), nginx/systemd/OS.
- Собственные: алгоритм темы 48 и проверки целостности, очередь и атомарный
  захват, координатор с лимитом конкурентности и тайм-аутами, восстановление
  после аварий, файловая модель и безопасная публикация результатов,
  лимиты и валидация HTTP, UI, install/update-сценарий и документация.
