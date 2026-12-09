# Протокол испытаний filelab-48

Версии сред: локальная — Windows 11, Node v24.18.0, npm 11.16.0; целевая —
Ubuntu Server 24.04.5 LTS VM (VirtualBox 7.2.4), Node v24.22.2.
Версия приложения: 1.0.0 (`VERSION`, совпадает с `/api/health`).
Все времена UTC; ID заданий — фактические из прогонов.

Статусы: PASS / FAIL / NOT VERIFIED (с причиной).

## Локальные испытания (Windows, 2026-12-10, версия 1.0.0)

| № | Вход / параметры | ID задания | Ожидание | Факт | Свидетельство |
|---|---|---|---|---|---|
| L1 | fixtures/48 users+orders, params {} | a5117e65-1079-4123-8659-a8b2ca88a3ad | 202 → succeeded; артефакты по expected.json | PASS: transport + 13/13 смысловых | report-48-local/report.json, semantic-verification.json |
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
| L14 | авария worker (SIGKILL) при наблюдавшемся running | интеграционный | failed/interrupted после подтверждения смерти детей; очередь продолжается | PASS (Windows: дети умирают с родителем; Linux-орфаны — V4) | tests-local.txt |
| L15 | production игнорирует TEST_JOB_DELAY_MS | интеграционный | задержки нет | PASS | tests-local.txt |
| L16 | UI: выбор файлов, отправка формой, ID, детали, сводка, ссылки, reload, поиск | 7c993cfd-33ba-424e-957f-140788535ea3 | 8/8 браузерных проверок | PASS (Edge headless + CDP) | docs/evidence/ui/ui-browser-check.json, ui-after-browser-flow.png |
| L17 | path traversal сырыми HTTP-путями, выдача входов/служебных файлов | интеграционный | 404 | PASS | tests-local.txt |

Замеры времени (L9/L10): источник отметок — `createdAt/startedAt/finishedAt`
из `GET /api/jobs/:id` (часы сервера, UTC ISO 8601). Ожидание в очереди =
startedAt−createdAt; обработка = finishedAt−startedAt; общее =
finishedAt−createdAt. Полные таблицы и сэмплы состояний — в evidence-файлах.

## Испытания на Ubuntu VM (2026-12-10, версия 1.0.0)

Заполняются фактическими результатами после развёртывания; строки ниже
помечены по мере выполнения.

| № | Испытание | Ожидание | Факт | Свидетельство |
|---|---|---|---|---|
| V1 | check-http через nginx VM + смысловая сверка | transport passed + факты expected.json | NOT VERIFIED (развёртывание выполняется) | — |
| V2 | перезапуск только API | данные и worker сохраняются | NOT VERIFIED | — |
| V3 | остановка worker → очередь → старт | API принимает, queued видны, продолжить | NOT VERIFIED | — |
| V4 | авария worker при running (Linux-орфаны) | failed/interrupted, очередь продолжается | NOT VERIFIED | — |
| V5 | серии 1 и 2 на VM с тестовой задержкой | max running 1 и 2 | NOT VERIFIED | — |
| V6 | выход из SSH | сервисы работают | NOT VERIFIED | — |
| V7 | reboot ОС | службы, сайт, SSH, история восстановлены | NOT VERIFIED | — |
| V8 | audit-linux.sh под root | права, пользователь, порты, VERSION=health | NOT VERIFIED | — |
| V9 | доступ к сайту и SSH с компьютера проверяющего | внешний адрес | NOT VERIFIED: внешний доступ не настроен (решение пользователя: роутер/VPN/публичный IP); 127.0.0.1 и NAT-адрес не считаются | docs/DEPLOY.md §8 |
| V10 | root SSH для преподавателя | вход под root | NOT VERIFIED: требуется явное подтверждение пользователя на изменение SSH; инструкция готова | docs/DEPLOY.md §7 |

## Разборы заданий с журналами

Один успешный и один неуспешный разбор (журналы accepted/started/succeeded или
failed) — в `docs/evidence/walkthrough-*.md` после VM-прогонов.
