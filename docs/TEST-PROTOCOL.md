# Протокол испытаний filelab-48

Версии сред: локальная — Windows 11, Node v24.18.0, npm 11.16.0; целевая —
Ubuntu Server 24.04.5 LTS VM (VirtualBox 7.2.4), Node v24.22.2.
Версия приложения: 1.0.0 (`VERSION`, совпадает с `/api/health`).
Все времена UTC; ID заданий — фактические из прогонов.

Статусы: PASS / FAIL / NOT VERIFIED (с причиной).

## Локальные испытания (Windows, 2026-12-10, версия 1.0.0)

| № | Вход / параметры | ID задания | Ожидание | Факт | Свидетельство |
|---|---|---|---|---|---|
| L1 | fixtures/48 users+orders, params {} | a5117e65-1079-4123-8659-a8b2ca88a3ad | 202 → succeeded; артефакты по expected.json | PASS: transport + 13/13 смысловых | docs/evidence/local/report.json, semantic-verification.json |
| L2 | повторный запуск тех же входов | (второй job в L1-прогоне) | те же псевдонимы и байты | PASS | tests/integration.test.mjs, tests-local.txt |
| L3 | изменённый допустимый вход (доп. пользователи, сортировка ≠ порядок строк) | unit | псевдонимы по кодовым точкам | PASS | tests/anonymize48.test.mjs |
| L4 | заказ на отсутствующий uid | 55a867c6-842d-4164-9ca9-3a2dcffe84db (локальный демо-прогон) + HTTP-прогон | failed/unknown_user, results [] | PASS | docs/evidence/http-errors.json |
| L5 | повтор users.uid | HTTP-прогон | failed/duplicate_uid | PASS | docs/evidence/http-errors.json |
| L6 | битый UTF-8, неверные заголовки, пустой/битый CSV, не 2 файла, кавычки/переносы | unit | коды ошибок темы | PASS (20 unit) | tests-local.txt |
| L7 | неверный JSON params / непустые params / 0,1,3 файла | HTTP | 400 | PASS | http-errors.json |
| L8 | 11 MiB файл; 54 MiB сумма; 11 файлов | HTTP | 413 | PASS | http-errors.json |
| L9 | серия 4 заданий, MAX_CONCURRENT_JOBS=1, TEST_JOB_DELAY_MS=2500 (тестовый профиль) | d7faf500, bebc44d2, 2556c74f, 53f26b60 | max running = 1, FIFO | PASS: max=1; queue 103/2805/5501/8202 мс, processing ≈2570 мс | docs/evidence/series-max1.json |
| L10 | та же серия, MAX_CONCURRENT_JOBS=2 | ad56a27a, c38285a0, 1dd29fd9, 47b4bcdf | max running = 2, не 3 | PASS: max=2; пары стартуют вместе | docs/evidence/series-max2.json |
| L11 | тайм-аут: JOB_TIMEOUT_MS=1000 при задержке 5000 | интеграционный | failed/timeout | PASS | tests-local.txt |
| L12 | остановка worker: API принимает, очередь видна; старт продолжает | интеграционный | queued → succeeded | PASS | tests-local.txt |
| L13 | перезапуск только API при running | интеграционный | running не прерван, история на месте | PASS | tests-local.txt |
| L14 | авария worker (SIGKILL) при наблюдавшемся running | интеграционный | failed/interrupted после подтверждения смерти детей; очередь продолжается | PASS (дети умирают вместе с родителем: закрытие IPC; на VM также control-group — V4) | tests-local.txt |
| L15 | production игнорирует TEST_JOB_DELAY_MS | интеграционный | задержки нет | PASS | tests-local.txt |
| L16 | UI: выбор файлов, отправка формой, ID, детали, сводка, ссылки, reload, поиск | 7c993cfd-33ba-424e-957f-140788535ea3 | 8/8 браузерных проверок | PASS (Edge headless + CDP) | docs/evidence/ui/ui-browser-check.json, ui-after-browser-flow.png |
| L17 | path traversal сырыми HTTP-путями, выдача входов/служебных файлов | интеграционный | 404 | PASS | tests-local.txt |
| L18 | восстановление: явный результат подтверждения смерти, неподтверждённая смерть, PID reuse, идентичность по cmdline | точечные тесты (фейки + безобидный sleeper-процесс) | interrupted только после подтверждения; чужой PID не получает сигналов; цикл финализирует только подтверждённые | PASS (10 тестов) | tests-local.txt, tests/recovery.test.mjs |

Замеры времени (L9/L10): источник отметок — `createdAt/startedAt/finishedAt`
из `GET /api/jobs/:id` (часы сервера, UTC ISO 8601). Ожидание в очереди =
startedAt−createdAt; обработка = finishedAt−startedAt; общее =
finishedAt−createdAt. Полные таблицы и сэмплы состояний — в evidence-файлах.

## Испытания на Ubuntu VM (2026-12-09/10 UTC, версия 1.0.0)

Выполнены после развёртывания install.sh; V10 remains NOT VERIFIED по
инфраструктурным причинам (см. строку); V9 закрыт внешней проверкой с телефона.

| № | Испытание | Ожидание | Факт | Свидетельство |
|---|---|---|---|---|
| V1 | check-http через nginx VM (127.0.0.1:8080) + смысловая сверка | transport passed + факты expected.json | PASS: transport_passed_semantic_review_required + 13/13 | docs/evidence/vm/report.json, semantic-verification.json |
| V2 | перезапуск только API при running (задержка 3000) | данные и worker сохраняются | PASS: mid=running, затем succeeded | docs/evidence/vm/v2-api-restart.json |
| V3 | остановка worker → очередь → старт | API принимает, queued видны, продолжить | PASS | docs/evidence/vm/v3-worker-stop.json |
| V4 | авария worker (SIGKILL main) при наблюдавшемся running | failed/interrupted после подтверждения смерти ребёнка; очередь продолжается | PASS: interrupted, ребёнок мёртв (orphanAliveAfterCrash=false; PID — в json), queued→succeeded; дети умирают вместе с координатором (control-group/IPC), восстановление подтверждает смерть с identity-проверкой PID | docs/evidence/vm/v4-worker-crash.json |
| V5 | серии 4 заданий на VM, лимиты 1 и 2, задержка 2500 (тестовый профиль через /etc/filelab-test.env) | max running 1 и 2 | PASS: observedMaxRunning 1 и 2, все succeeded | docs/evidence/vm/v5-series-max1.json, v5-series-max2.json |
| V6 | выход из SSH | сервисы работают | PASS: health ok после завершения SSH-сессий | журнал испытаний, curl 8080 |
| V7 | reboot ОС | службы, сайт, SSH, история восстановлены | PASS: boot -1/0 в journalctl, units enabled, 33 задания в истории, health ok, SSH работает (ssh.socket enabled, ssh.service disabled-but-triggered). Повторно 2026-12-10 после Tailscale: VM вернулась через 19 с, 5 служб active/enabled (включая tailscaled), IP VM_TAILSCALE_IP сохранён, история 64 задания, integrity_check=ok, сайт/health 200 | вывод uptime/is-enabled/jobs после reboot; docs/evidence/pre-invitation/reboot-check.txt, post-reboot-ssh.txt |
| V8 | audit-linux.sh под root | права, пользователь, порты, VERSION=health | PASS: User=filelab обеих служб, /opt root:root, /var/lib filelab:filelab 0750, Node 127.0.0.1:3000, nginx :80, VERSION 1.0.0 = health | docs/evidence/audit-linux-vm.txt |
| V9 | доступ к сайту и SSH с компьютера проверяющего | внешний адрес | PASS (сайт и полный цикл задания из внешней сети): 2026-12-10 iPhone через мобильный интернет, Tailscale-узел PHONE_TAILSCALE_IP, direct PHONE_PUBLIC_IP (P2P, не DERP); nginx: GET / 200, POST /api/jobs 202; задание 972d40b0-8800-4731-b0c4-f7b9ecdceb8e succeeded, 3 артефакта, сводка верна. Скачивание результатов с телефона не выполнялось (путь скачивания проверен через nginx локально); внешний SSH-вход — при подключении преподавателя (V10) | docs/evidence/pre-invitation/v9-phone-check.txt, docs/PRE-INVITATION-CHECK.md §15 |
| V10 | root SSH для преподавателя | вход под root | NOT VERIFIED: требуется публичный ключ преподавателя и явное подтверждение пользователя на изменение SSH; инструкция готова | docs/DEPLOY.md §7, docs/SSH-DEMO.md |
| V11 | прицельные проверки по обратной связи преподавателя: reload + повторное скачивание трёх результатов, закрытие страницы после принятия, 11 MiB через форму, 65 MiB (HTML 413 nginx), битый UTF-8 через форму, params unexpected/date, очистка staging и журнал без ПДн | понятные ошибки и восстановление истории; 400 на неизвестные params; 0 временных файлов и 0 ПДн в журнале | PASS 18/18 (Edge CDP против nginx VM, 2026-12-10, после правки UI 413 в commit 4b469fb); регресс UI 8/8; sha256 14 установленных файлов = Git | docs/evidence/teacher-feedback/report.json, tf-*.png, tf-vm-staging-journal.txt; docs/evidence/ui/; pre-invitation/code-hashes.json |

После независимого аудита (этап 7) VM-испытания V2–V5 перезапущены на обновлённом
коде; файлы V5 содержат абсолютные отметки createdAt/startedAt/finishedAt,
перекрытие независимо пересчитано координатором: 1 при лимите 1 и 2 при лимите 2.
Повторный локальный прогон после правок W2/W3: 29/29 (tests-local.txt).

После независимого обзора ChatGPT (2026-12-10, правки 58f6d08): полный локальный
прогон 39/39 (включая 10 точечных тестов восстановления, L18); VM обновлена
install.sh (INSTALL OK, жёсткий is-active gate); V1 перезапущен на обновлённой
VM — transport_passed_semantic_review_required + 13/13; V2–V5 перезапущены —
все PASS (в журнале worker_recovery_done {recovered:1, unconfirmed:0});
audit-linux.sh под root — OK; sha256 12 установленных файлов совпали с Git;
чистая npm ci на Node v24.22.2 — OK (75 пакетов).

Предварительная приёмка перед приглашением преподавателя (2026-12-10,
docs/PRE-INVITATION-CHECK.md): аудит VM (audit-linux.sh + nginx -t, sshd -T,
права, SQLite integrity, Tailscale prefs) — PASS; браузерный UI-прогон через
nginx 8/8 (задание c42bfa1b-ba53-4758-9e24-bd9e86496667); check-http + сверка
13/13 (задание 1eb2c7eb-176b-4933-9b17-be86600c58b6, три результата скачаны);
негативные сценарии 11/11; HTTP-безопасность 23/23
(scripts/http-security-probe.mjs); reboot PASS; npm test 39/39; kit 100/100;
sha256 14 установленных файлов = Git HEAD. Свидетельства:
docs/evidence/pre-invitation/. Внешняя проверка с другого устройства (V9)
закрыта 2026-12-10 (iPhone, мобильный интернет); root SSH преподавателя (V10)
остаётся NOT VERIFIED.

Прицельные проверки по реальной обратной связи преподавателя (V11,
2026-12-10): единственный подтверждённый дефект — при 413 от nginx (HTML, не
JSON) страница показывала только «HTTP 413»; исправлено в public/app.js
(commit 4b469fb): понятный текст лимита для любого 413. После правки:
npm test 39/39, update install.sh на VM (INSTALL OK), V11 18/18, регресс
UI 8/8, sha256 14 установленных файлов = Git HEAD. Дата «30 февраля»
проверена как неизвестный параметр params (400): календарная логика к
контракту темы № 48 неприменима и не реализована.

Разборы заданий с журналами на VM: `docs/evidence/walkthrough-vm.md`
(успешное bc9bc653…, неуспешное 4bf0777a…); локальные разборы:
`docs/evidence/walkthrough-local.md`.

## Разборы заданий с журналами

Один успешный и один неуспешный разбор (журналы accepted/started/succeeded или
failed) — в `docs/evidence/walkthrough-*.md` после VM-прогонов.

## Дополнение 2026-12-10 — замечание преподавателя: пустой params

Прежние этапы выше сохранены как хронология; результаты ниже актуальны после
коммита b59267b (исправление пустого params) и обновления VM штатным install.sh.

- npm ci + npm test: 40/40 PASS (39 прежних + 1 регрессионный тест пустого и
  пробельного params) — хост Node v24.18.0 (docs/evidence/tests-40-local.txt)
  и VM Node v24.22.2 (docs/evidence/tests-40-vm.txt).
- Поведение: присутствующее пустое/пробельное значение params → HTTP 400
  invalid_params_json; задание не создаётся (прямой COUNT SQLite = списку
  API), staging пуст, worker ничего не получает; полностью отсутствующее
  поле трактуется как {} по действующему контракту (docs/API.md), 202 →
  succeeded.
- Целевая проверка против nginx обновлённой VM (настоящие файлы через
  multipart + Edge CDP): все PASS, включая читаемую ошибку UI без ложного
  принятия и фантомных карточек, чистоту staging и побайтовое скачивание
  трёх артефактов контрольного задания (docs/evidence/empty-params/).
- База и задания VM сохранены при обновлении (79 строк до = 79 после);
  filelab-api, filelab-worker, nginx active; nginx -t OK;
  VERSION = /api/health = 1.0.0; sha256 /opt/filelab/server.mjs = локальному.
- Root SSH преподавателя: 2026-12-10 настроен временный парольный доступ
  (PermitRootLogin yes, PasswordAuthentication yes, UsePAM yes; ключи и
  вход ops сохранены; порт 22 не менялся). Парольный вход root проверен
  новым соединением через локальный проброс VirtualBox на хосте
  (whoami=root) — это не проверка с устройства преподавателя; удалённый
  вход через Tailscale с его устройства — NOT VERIFIED (устройство ещё не
  появилось в tailnet; приглашение отправлено и получено). Пароль в
  репозиторий не включается, передаётся преподавателю лично пользователем.
