# Чеклист курсовой: тема 48 «Обезличивание связанных таблиц с сохранением ссылок»

Студент: Самонин Артём Максимович, гр. 20391.
Нормативный документ: `файлы от преподавателя/Курсовая_работа_53_темы.docx` (ред. 3, приоритет №1).
ТЗ агента: `Промпт_агенту_Курсовая_ОС_Тема_48.md`. Комплект: `kit/` (распакован 2026-12-10).

Статусы: [ ] не сделано, [x] сделано и проверено, [~] в работе, [!] блокер.

## Этап 0 — инвентаризация [x] 2026-12-10
- [x] Список файлов проекта и материалов (проектного кода нет, папка содержала только материалы)
- [x] Основной DOCX прочитан целиком (767 стр. текста); тема 48 подтверждена распределением
- [x] ZIP распакован в `kit/`; DOCX в ZIP идентичен преподавательскому (SHA256 совпал)
- [x] fixtures/48 сверены с fixtures-manifest.json по SHA256 (users.csv, orders.csv — OK)
- [x] Изучены check-http.mjs, audit-linux.sh, templates/, demo/, web-starter/
- [x] Лекции 1–4 инвентаризованы, сценарии просмотрены обзорно (теория: CPU; память/виртуализация; процессы/IPC/файлы/права; сети/HTTP/SSH)
- [x] Версии: Node v24.18.0, npm 11.16.0, git 2.52.0, Python 3.14.2; node:sqlite работает
- [x] VirtualBox 7.2.4 есть; ВМ Debian-Docker (Debian 13, выключена); WSL Ubuntu-22.04 (stopped); Ubuntu 24.04 ISO нет
- [x] Отчёт и блокеры выданы пользователю

## Этап 1 — предметный модуль темы 48 + unit-тесты [x] 2026-12-10
- [x] git init, package.json, фиксация зависимостей (package-lock.json)
- [x] CSV-парсер (csv-parse, не split(',')): кавычки, запятые и переносы внутри полей, строгий UTF-8 (TextDecoder fatal)
- [x] Алгоритм: проверка заголовков/повторов колонок, уникальность users.uid, сортировка uid по кодовым точкам Unicode, псевдонимы u0001…, единое соответствие, REDACTED, замена uid в orders, oid/item без изменений
- [x] Ошибка при ссылке заказа на отсутствующего uid (без пропуска строки)
- [x] Проверка ordersPerUser до/после по всем записям
- [x] Соответствие и email не попадают в report.json, логи, HTTP, HTML (тесты на утечки)
- [x] report.json: количество пользователей и заказов + безопасные агрегаты
- [x] Unit-тесты: основной кейс fixtures/48 vs cases/48/expected.json — 20/20 pass (npm test, 2026-12-10)
- [x] Доп. кейсы: изменённый допустимый; отсутствующий uid; повтор uid; повторный запуск; пустые orders; кавычки/запятая/перенос в поле; битый UTF-8; неверные заголовки; пустой/повреждённый CSV; неверное число файлов
- [x] Правило сортировки зафиксировано в README и тестах (отдельный тест "2" vs "10": строковый порядок, "10" раньше "2" — техническое допущение)

## Этап 2 — инфраструктура (SQLite, API, worker) [x] 2026-12-10
- [x] SQLite-схема (node:sqlite), WAL/busy_timeout=5000, короткие транзакции (BEGIN IMMEDIATE при захвате)
- [x] server.mjs: GET /api/health (status ok, version из VERSION, topic "48"), POST /api/jobs (multipart files+params, 202/400/413), GET /api/jobs ({jobs:[…]} ≤100), GET /api/jobs/:id (404), GET /api/jobs/:id/results/:name (whitelist из манифеста)
- [x] Лимиты: 1–10 файлов (тема 48: ровно 2, роли по порядку), 10 MiB/файл, 50 MiB сумма; пути строит сервер, без path traversal (тесты сырыми HTTP-путями), без shell:true
- [x] Состояния queued/running/succeeded/failed; createdAt/startedAt/finishedAt (UTC ISO Z); атомарный захват, без двойного запуска; очередь по времени принятия + seq
- [x] MAX_CONCURRENT_JOBS конфигурируется; интеграционные тесты 1 и 2 (max running = 1 и = 2, FIFO)
- [x] worker.mjs: координатор + fork на задание, PID в журнале и БД, тайм-аут JOB_TIMEOUT_MS=120000 (тест с 1 с)
- [x] Восстановление: running → failed/interrupted после подтверждения смерти детей (SIGTERM→SIGKILL); перезапуск API не трогает running (тест); Windows: дети умирают вместе с родителем (IPC), Linux-орфаны проверяются на этапе 5
- [x] Результаты: tmp-файл → rename → манифест → проверка координатором → только потом succeeded
- [x] Журналы: accepted/started/succeeded/failed/recovery/timeout, без содержимого файлов и email
- [x] Интеграционные тесты: 9/9 pass (очередь, состояния, лимиты 400/413, независимость API/worker, stop/crash worker, тайм-аут, production игнорирует TEST_JOB_DELAY_MS); всего 29/29

## Этап 3 — веб-интерфейс [x] 2026-12-10
- [x] public/: выбор users.csv и orders.csv с ролями, отправка, ID, список/поиск заданий, статус, обновление (опрос 2.5 с + кнопка), ошибка, ссылки на результаты, сводка (кол-во пользователей/заказов, ordersPerUser); время с часовым поясом; deep-link #job=<id>
- [x] Восстановление истории после перезагрузки страницы с API; без innerHTML для недоверенных данных (textContent/createElement)
- [x] Реальная браузерная проверка Edge headless + CDP (scripts/ui-browser-check.mjs): 8/8 PASS — выбор файлов в input, отправка формой, ID, детали со сводкой и ссылками, восстановление после reload, поиск; свидетельства docs/evidence/ui/

## Этап 4 — локальное тестирование [x] 2026-12-10
- [x] Все unit + интеграционные тесты зелёные: 29/29 (docs/evidence/tests-local.txt)
- [x] Полный HTTP-путь локально: node kit/check-http.mjs http://127.0.0.1:3000 kit/cases/48 report-48-local → transport_passed_semantic_review_required
- [x] Независимая смысловая сверка: scripts/verify-artifacts.mjs → 13/13 PASS (report-48-local/semantic-verification.json)
- [x] Серия 4 задания, лимиты 1 и 2, TEST_JOB_DELAY_MS=2500 (тестовый профиль): maxRunning 1 и 2, FIFO; замеры queue/processing/total по createdAt/startedAt/finishedAt (docs/evidence/series-max1.json, series-max2.json)
- [x] Ошибочные входы через HTTP: 400/413/failed (docs/evidence/http-errors.json, 11/11 PASS)
- [x] npm test исправлен на glob tests/*.test.mjs (иначе runner подхватывал scripts/*-test.mjs как тест и заводил второй координатор)

## Этап 5 — Linux-развёртывание [x] 2026-12-10 (SSH root и внешний доступ — блокеры [!] ниже)
- [x] Ubuntu Server 24.04.5 LTS VM: ISO скачан с releases.ubuntu.com, SHA256 сверен с официальным SHA256SUMS; VM FileLab-Ubuntu-2404 (2 vCPU/4096 MiB/25 GiB, NAT, пробросы только 127.0.0.1: 2222→22, 8080→80); autoinstall seed (CIDATA), ключ vm/keys (не в репо); установка запущена headless
- [x] Node v24.22.2 на VM (tarball nodejs.org, SHASUMS256 сверен), nginx, openssh; персистентный journal
- [x] Пользователь filelab; /opt/filelab root:root без записи для filelab (проверено su от filelab), /var/www/filelab, /var/lib/filelab 0750, /etc/filelab.env 0600
- [x] deploy/: units, nginx, env-пример, test-delay drop-in (EnvironmentFile-переключение), install.sh идемпотентный с проверками, VERSION=1.0.0=health
- [x] enable+start, journalctl, проверка после выхода из SSH (V6 PASS)
- [x] Испытания на VM: V2 перезапуск API отдельно; V3 stop worker → очередь → start; V4 авария (running наблюдался) → interrupted; V5 серии 1/2; V7 reboot → всё восстановилось (33 задания, units enabled, ssh.socket)
- [x] audit-linux.sh под root: docs/evidence/audit-linux-vm.txt (User=filelab, порты, VERSION=health, журнал непуст)
- [!] SSH root для преподавателя: только с согласования пользователя (инструкция docs/DEPLOY.md §7 готова, sshd -t описан) — НЕ выполнялось
- [!] Внешний доступ преподавателя (VPN/Tailscale/проброс роутера) — решение пользователя; 127.0.0.1 и 10.0.2.15 не считаются — НЕ настроено

## Этап 6 — документация и комплект сдачи [~]
- [x] README: устройство системы; развёртывание с чистой ОС; эксплуатация и диагностика; выполненные испытания (4 раздела)
- [x] Схема архитектуры и поток задания; API с примерами; схема SQLite; алгоритм темы 48; ошибки и восстановление; граница библиотеки/собственный код (docs/ARCHITECTURE.md, docs/API.md)
- [x] Таблица испытаний: L1–L18 + V1–V9, V11 PASS, V10 NOT VERIFIED с причиной (docs/TEST-PROTOCOL.md); разборы с журналами: walkthrough-local.md, walkthrough-vm.md
- [x] templates/submission.txt заполнен без секретов, неизвестное помечено «не настроено»; commit c03d9f6 + SHA256 архива 0364545e…
- [x] Архив исходников var/release/filelab-48-1.0.0-src.tar.gz (git archive, без node_modules/секретов/БД/ключей)
- [x] Итоговый список PASS / FAIL / NOT VERIFIED: docs/FINAL-STATUS.md
- [x] Чистый прогон по README в свежем клоне: 29/29 + check-http + сверка (docs/evidence/clean-run/); сверка хэшей установленного кода с исходниками (update install.sh)
- [x] Пояснительная записка ФИНАЛЬНАЯ: docs/Пояснительная_записка_Самонин_Тема_48.docx (25 с., титул по принятому образцу, оглавление с реальными номерами, 8 таблиц, 2 рисунка; постраничная визуальная проверка); редактируемая версия docs/EXPLANATORY-NOTE.md; генератор scripts/make-note-docx.py; черновик сохранён в истории Git
- [x] Методичка кафедры: пользователь подтвердил, что её нет; оформление воспроизводит принятый преподавателем образец одногруппника (тема 45) без копирования содержания; соответствие формальному ГОСТ не заявляется

## Этап 7 — независимый аудит [x] 2026-12-10
- [x] Ровно один дочерний агент, мандат только чтение + точечные проверки; отчёт 10 PASS / 5 WARNING / 5 NOT VERIFIED / 0 FAIL
- [x] Каждое замечание проверено самостоятельно: W2, W3 подтверждены и исправлены (runner jobId regex; финализация при error форка); W4 исправлен (полные отметки в V5, независимый пересчёт перекрытия 1 и 2); W1, W5 приняты как неблокирующие; N1–N3, N5 закрыты собственными проверками; N4 — блокер пользователя
- [x] Точечные повторные прогоны: npm test 29/29 после правок; VM V2–V5 перезапущены, все PASS; второй аудитор не запускался
- [x] Итог зафиксирован: docs/FINAL-STATUS.md (раздел «Этап 7»)

## Внешняя независимая проверка ChatGPT — 2026-12-10
- [x] Сверка мастер-промпта с репозиторием: независимый дочерний аудит уже выполнен (этап 7, commit 37a8e51); второй аудитор не запускался (запрет мастер-промпта)
- [x] Свидетельства VM-испытаний V2–V5 добавлены в Git (gitignore `vm/` → `/vm/`); TEST-PROTOCOL, walkthrough-vm и записка согласованы с перегенерированными evidence (PID ребёнка 2155, пути docs/evidence/)
- [x] Review-архив для ChatGPT: `dist/filelab-topic48-review.zip` (git archive HEAD + GIT-STATE.txt; без node_modules, ключей, БД, дисков VM); целостность проверена, SHA256 — в отчёте
- [x] Заключение ChatGPT получено 2026-12-10; все замечания проверены и подтверждённые исправлены (раздел ниже)
- [x] Окончательный архив сдачи: var/release/filelab-48-1.0.0-src.tar.gz (git archive 6311e48 + GIT-STATE.txt), SHA256 f30f81d5…; пересобран после сетевых работ

## Исправления по обзору ChatGPT — 2026-12-10 (commit e69d6d2)
- [x] Замечания 1–4, 6 проверены по коду, подтверждены и исправлены точечно: src/recovery.mjs + worker.mjs (подтверждённая смерть, блокировка очереди, identity-защита PID на Linux), install.sh (is-active gate), .gitignore + application.log, package-lock.json 1.0.0, комментарий о сортировке
- [x] 10 точечных тестов восстановления (фейки + безобидный sleeper, без опасных процессов); полный npm test 39/39 (tests-local.txt)
- [x] kit: все 100 SHA256 по fixtures-manifest.json совпали; application.log отслеживается Git
- [x] VM: install.sh обновлён (INSTALL OK, gate пройден); V2–V5 перезапущены — все PASS; в журнале worker_recovery_done {recovered:1, unconfirmed:0}
- [x] VM: чистая npm ci на Node v24.22.2 — OK (75 пакетов); негативная проверка is-active gate — OK; audit-linux.sh под root — OK; sha256 12 установленных файлов совпали с Git
- [x] V1 (check-http + сверка) на обновлённой VM — transport passed + 13/13 (docs/evidence/vm/)
- [x] Замечание 5: карточка сдачи обновлена (commit 49cdf7e, SHA256 9615aa10…), финальный архив пересобран и проверен; review-архив dist/filelab-topic48-review.zip пересобран из финального HEAD
- [x] Сетевая часть (замечание 7): диагностика OpenWrt выполнена (read-only), план Tailscale утверждён и реализован; роутер не изменялся

## Внешний доступ — Tailscale (план утверждён пользователем 2026-12-10)
- [x] Диагностика OpenWrt (read-only): Xiaomi AX3000T, 25.12.5; WAN WAN_CGNAT_IP/24 за NAT провайдера, IPv6 нет; проброс на роутере не даст внешнего доступа; роутер НЕ изменялся
- [x] План утверждён: Tailscale только на VM; роутер/firewall/VirtualBox/Windows не меняются; сайт и SSH только в tailnet
- [x] Tailscale 1.106.4 установлен на VM (официальный apt-репозиторий), tailscaled enabled
- [x] Логин узла filelab-48 выполнен пользователем: Tailscale IP VM_TAILSCALE_IP, tailscaled active/enabled; с самой VM сайт 200, /api/health 1.0.0, TCP 22 доступен (не внешняя проверка); netcheck: UDP есть, DERP доступен
- [~] Приглашение преподавателю (node sharing): ОТЛОЖЕНО пользователем до проверки отчёта приёмки; шаги выданы (admin/machines → Share); внешняя проверка V9 уже выполнена с телефона через мобильный интернет — PASS (docs/PRE-INVITATION-CHECK.md §15)
- [ ] Root SSH преподавателя: ждём публичный ключ + отдельное подтверждение (V10)
- [x] Документы/архив обновлены после сетевых работ (commit 6311e48, архив пересобран)

## Предварительная приёмка перед приглашением — 2026-12-10 (docs/PRE-INVITATION-CHECK.md)
- [x] Аудит VM (audit-linux.sh + доп. проверки): systemd/nginx/API/worker/SQLite/Tailscale/автозапуск — PASS (docs/evidence/pre-invitation/vm-audit.txt, vm-extra.txt)
- [x] Функциональное испытание через веб-интерфейс: Edge CDP 8/8 (задание c42bfa1b…), check-http через nginx + независимая сверка 13/13 (задание 1eb2c7eb…, три результата скачаны)
- [x] Негативные сценарии 11/11 (http-errors.json перезаписан свежим прогоном)
- [x] HTTP-безопасность 23/23 (scripts/http-security-probe.mjs): служебные файлы/БД/traversal/листинги не выдаются
- [x] Изоляция: API вне tailnet недоступен; TCP-«успех» с хоста — перехват провайдерским CGNAT (контрольный тест CGNAT_CONTROL_IP, cgnat-control.txt); пробросы только 127.0.0.1; роутер не изменялся
- [x] filelab без sudo, права каталогов, env 600; секретов в Git нет; парольный SSH выключен; root лабораторным ключом заблокирован forced-command
- [x] SSH ops — PASS; reboot VM — PASS (19 с, все службы enabled/active, tailscale IP сохранён, история 64 задания, integrity ok)
- [x] npm test 39/39; kit 100/100 SHA256; sha256 14 установленных файлов = Git HEAD; SHA256 архивов совпали с карточкой
- [x] Проверка с телефона через мобильный интернет (V9) — PASS 2026-12-10: iPhone, узел PHONE_TAILSCALE_IP, direct PHONE_PUBLIC_IP (P2P), сайт 200, POST 202, задание 972d40b0… succeeded (docs/evidence/pre-invitation/v9-phone-check.txt); скачивание результатов с телефона не выполнялось — путь проверен локально через nginx
- [ ] Node sharing преподавателю — только после проверки отчёта приёмки пользователем

## Финальный этап по мастер-промпту с принятым образцом — 2026-12-10
- [x] Прицельные проверки по обратной связи преподавателя (V11): 18/18 через Edge CDP против nginx VM (reload + скачивание трёх результатов, закрытие страницы, 11 MiB, 65 MiB HTML-413 nginx, битый UTF-8, params unexpected/date, staging и журнал без ПДн)
- [x] Единственный подтверждённый дефект исправлен точечно: public/app.js — понятный текст лимита при любом 413 (commit 009e61f); npm test 39/39; VM обновлена install.sh; регресс UI 8/8; sha256 14 файлов = Git
- [x] docs/DEFENSE-NOTES.md (14 пунктов к защите) и docs/SSH-DEMO.md (сценарий демонстрации проверяющему)
- [x] Финальная записка DOCX собрана и проверена постранично (Word → PDF → PNG, 25 страниц); оглавление обновлено в Word, номера реальные
- [x] README/FINAL-STATUS/TEST-PROTOCOL/PRE-INVITATION-CHECK/DEPLOY согласованы с новым состоянием; парольный вариант root SSH убран из DEPLOY §7 (политика: только ключ)
- [x] Карточка сдачи и архивы пересобраны после финальных документов: финальный архив — git archive коммита финальных документов + GIT-STATE.txt; точные commit и SHA256 — в templates/submission.txt (коммит карточки следует сразу за архивацией)

## Публикация на GitHub — 2026-12-10
- [x] Репозиторий desk1f/filelab-topic48, ветка main, приватный; описание заполнено; push проверен через удалённый GitHub (tree, README, DOCX blob sha = локальному)
- [x] npm ci (0 уязвимостей) + npm test 39/39 перед публикацией; финальный DOCX открывается (OOXML, 20 entries, word/document.xml)
- [x] Проверка секретов по дереву и всей истории Git: паролей, приватных ключей, токенов нет; рабочие мастер-промпты убраны из индекса и остались только локально
- [x] Адреса частной инфраструктуры (tailnet IP/DNS/аккаунт, WAN/LAN домашней сети, публичный IP телефона) заменены плейсхолдерами в документах и свидетельствах; фактические значения — docs/local/INFRA-VALUES.md (вне Git); финальный DOCX сохранён в принятом виде, история не переписывалась (сохранены SHA карточки сдачи)
- [x] Лицензия не добавлена: индивидуальный учебный проект, основания нет
- [ ] Видимость для преподавателя: репозиторий приватный; для ссылки преподавателю нужно сделать его публичным после проверки содержимого пользователем либо выдать ему доступ

## Блокеры на 2026-12-10 (текущие)
1. Публичный SSH-ключ преподавателя не получен → `scripts/vm-root-key.sh` подготовлен, но не применяется; V10 NOT VERIFIED.
2. Приглашение преподавателю (node sharing) не создано — ожидает проверки отчёта приёмки пользователем и его решения (V9 уже PASS с телефона).