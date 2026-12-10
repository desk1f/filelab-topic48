# Предварительная приёмка перед приглашением преподавателя

Дата: 2026-12-10 (UTC). Версия приложения: 1.0.0. Прогоны выполнены на
Git HEAD 09d7cc6; код не изменялся с коммита 3723c80 (09d7cc6 обновил
только карточку сдачи и чеклист). Отчёт и свидетельства приёмки добавлены
следующим коммитом; точный коммит архива сдачи и его SHA256 — в
templates/submission.txt.
Дополнение 2026-12-10 (финальный этап): после правки UI 413 (commit 4b469fb)
выполнены прицельные проверки по обратной связи преподавателя V11 (18/18) и
регресс UI 8/8; код VM обновлён install.sh, sha256 14 установленных файлов =
Git; финальная пояснительная записка DOCX собрана и проверена постранично
(§18). Сводка ниже учитывает дополнение.
Стенд: VM FileLab-Ubuntu-2404 (Ubuntu Server 24.04.5 LTS, Node v24.22.2,
VirtualBox NAT, пробросы только 127.0.0.1: 2222→22, 8080→80).
Хост: Windows 11, Node v24.18.0. Tailscale 1.106.4 только на VM,
узел filelab-48 = VM_TAILSCALE_IP (tailnet TAILNET_ACCOUNT).
Адреса частной инфраструктуры в отчёте и свидетельствах заменены
плейсхолдерами; фактические значения сообщаются проверяющему лично.

Ограничения соблюдены: приглашение преподавателю не отправлялось, ссылка
node sharing не создавалась, OpenWrt/firewall/настройки Tailscale/VirtualBox/
Windows не изменялись, публичный доступ к сайту не включался, парольный
root SSH не включался. Все результаты ниже — фактические прогоны,
свидетельства в `docs/evidence/pre-invitation/` и `docs/evidence/`.

## Сводка

| № | Проверка | Статус |
|---|---|---|
| 1 | Аудит VM: systemd, nginx, API, worker, SQLite, Tailscale, автозапуск | PASS |
| 2 | Функциональное испытание через веб-интерфейс (загрузка → принятие → worker → состояние → 3 результата) | PASS |
| 3 | Независимая смысловая сверка результатов с expected.json | PASS (13/13) |
| 4 | Негативные сценарии (файлы, ссылки, параметры, лимиты) | PASS (11/11) |
| 5 | HTTP-безопасность: служебные файлы, traversal, листинги | PASS (23/23) |
| 6 | API недоступен вне tailnet; лишние порты не опубликованы | PASS |
| 7 | Непривилегированный пользователь, права каталогов | PASS |
| 8 | SSH OpenWrt недоступен через Tailscale | PASS |
| 9 | Секреты не опубликованы (Git, HTTP, env) | PASS |
| 10 | SSH под ops | PASS |
| 11 | Доступность сервиса после перезагрузки VM | PASS |
| 12 | Локальные тесты после последних изменений | PASS (39/39) |
| 13 | Комплект kit: SHA256 по манифесту | PASS (100/100) |
| 14 | Архивы, Git HEAD, SHA256, соответствие кода на VM | PASS |
| 15 | Проверка через Tailscale с другого устройства (другая сеть) | PASS (сайт и задание с телефона через мобильный интернет; скачивание результатов с телефона не выполнялось) |
| 16 | Root SSH преподавателя (V10) | NOT VERIFIED |
| 17 | Оформление записки по принятому образцу (методички кафедры нет) | PASS (финальный DOCX 25 с., постраничная проверка; формальный ГОСТ не заявляется) |
| 18 | Прицельные проверки по обратной связи преподавателя (V11) | PASS (18/18) |

FAIL: нет.

## 1. Аудит VM — PASS

Свидетельства: `pre-invitation/vm-audit.txt` (kit/audit-linux.sh под root),
`pre-invitation/vm-extra.txt`.

- systemd: filelab-api, filelab-worker — active/running, enabled,
  User=filelab, Group=filelab, Restart=on-failure, KillMode=control-group,
  WorkingDirectory=/opt/filelab; nginx — active, enabled; ssh — active через
  ssh.socket (enabled), ssh.service disabled-but-triggered (штатная схема
  Ubuntu 24.04); tailscaled — active, enabled. Failed units: 0.
- nginx: `nginx -t` успешен; действующий сайт побайтово равен
  deploy/filelab.nginx: root /var/www/filelab, try_files =404, /api/ →
  proxy_pass http://127.0.0.1:3000, client_max_body_size 64m.
- API: /api/health = {"status":"ok","version":"1.0.0","topic":"48"};
  слушает только 127.0.0.1:3000 (ss -ltnp).
- Worker: журнал worker_started {maxConcurrentJobs:1, jobTimeoutMs:120000,
  testDelayMs:0, production:true} — боевой профиль; recovery-события без
  неподтверждённых смертей (unconfirmed:0).
- SQLite: /var/lib/filelab/filelab.sqlite, integrity_check=ok, journal_mode=wal,
  64 задания (56 succeeded, 8 failed — учебные негативные прогоны).
- Tailscale: 1.106.4, Self=filelab-48 (VM_TAILSCALE_IP), Peer count 0,
  AdvertiseRoutes=null, RouteAll=false, ExitNode нет, Health пуст.
- Порты VM: 22 (sshd), 80 (nginx), 3000 и 53 — только loopback, служебные
  порты tailscaled на tailscale0. Иных слушателей нет.

## 2–3. Функциональное испытание через веб-интерфейс — PASS

Свидетельства: `docs/evidence/ui/ui-browser-check.json` + скриншот,
`pre-invitation/http-48/report.json`, `pre-invitation/http-48/semantic-verification.json`.

- Реальный браузер (Edge headless + CDP, scripts/ui-browser-check.mjs,
  http://127.0.0.1:8080): 8/8 PASS — выбор users.csv и orders.csv в ролевые
  input, отправка формой, «Задание принято» с ID
  c42bfa1b-ba53-4758-9e24-bd9e86496667, задание succeeded, детали со сводкой
  и тремя ссылками на результаты, история после reload (64 задания), поиск.
- Полный HTTP-путь (kit/check-http.mjs через nginx): задание
  1eb2c7eb-176b-4933-9b17-be86600c58b6, 202 → queued → running → succeeded,
  скачаны все три результата (users-anon.csv 40 Б, orders-anon.csv 46 Б,
  report.json 122 Б), размеры и SHA256 зафиксированы в report.json.
- Независимая сверка (scripts/verify-artifacts.mjs) с kit/cases/48/expected.json:
  13/13 PASS — заголовки, псевдонимы u0001/u0002, emails REDACTED, ссылки
  заказов, ordersPerUser [2,1] по всем строкам, литеральные контрольные байты,
  отсутствие исходных email/uid/mapping в публичных артефактах.

## 4. Негативные сценарии — PASS (11/11)

Свидетельство: `docs/evidence/http-errors.json` (перезаписан свежим прогоном
через nginx VM). Битый JSON params → 400; непустые params темы 48 → 400;
0/1/3 файла → 400; 11 MiB файл → 413; 54 MiB сумма → 413; заказ на
отсутствующий uid → 202, затем failed/unknown_user без результатов;
повтор users.uid → failed/duplicate_uid.

## 5–9. Безопасность — PASS

- HTTP-зонды (scripts/http-security-probe.mjs, 23/23,
  `pre-invitation/http-security.json`): /.env, /.git/config, package.json,
  package-lock.json, server.mjs, worker.mjs, src/db.mjs, node_modules,
  filelab.sqlite (по имени и по пути), deploy/filelab.env.example,
  /nginx_status, /api/ — все 404; листинг результатов и неизвестное задание —
  404; traversal сырыми кодированными путями (..%2f, %2e%2e, ....//,
  абсолютный путь) — 400/404, содержимое /etc/passwd не выдаётся.
- Вне tailnet API недоступен: у хоста (он подключён к другой tailnet-сети,
  не к TAILNET_ACCOUNT) нет маршрута к VM_TAILSCALE_IP; HTTP-запрос с хоста на
  http://VM_TAILSCALE_IP/api/health не проходит. ВАЖНО: голый TCP-connect с
  хоста на VM_TAILSCALE_IP:80 «успешен» — это перехват провайдерским CGNAT
  (диапазон 100.64/10): контрольный тест с соседним неиспользуемым адресом
  CGNAT_CONTROL_IP ведёт себя идентично (TCP open, HTTP обрыв). Ответчик —
  оборудование провайдера, не VM (`pre-invitation/cgnat-control.txt`).
  VM снаружи не имеет ни публичного IP, ни пробросов на роутере.
- Пробросы VirtualBox привязаны только к 127.0.0.1 (2222→22, 8080→80);
  nic2–nic8 отсутствуют; иных сетевых путей к VM из LAN нет.
- Пользователь filelab: системный (uid 999), sudo запрещён («not allowed to
  run sudo»), shell nologin; /opt/filelab и /var/www/filelab — root:root 755
  (запись для filelab отсутствует), /var/lib/filelab — filelab:filelab 750,
  filelab.sqlite — 640, /etc/filelab.env — 600 root:root.
- SSH OpenWrt через Tailscale недоступен: роутер не является узлом tailnet,
  VM не анонсирует маршрутов (AdvertiseRoutes=null), subnet-маршрутизации
  нет; приглашённое устройство получает только сам узел filelab-48.
  Роутер не изменялся: повторная read-only диагностика совпала с исходной
  по всем секциям конфигурации (firewall/dropbear/network/dhcp uci, nft
  ruleset без счётчиков трафика, интерфейсы, маршруты; VPN-процессов нет) —
  `pre-invitation/router-unchanged.txt`.
- Секреты: в отслеживаемых Git-файлах нет приватных ключей и присваиваний
  PASSWORD/SECRET/TOKEN/API_KEY (сканирование всего дерева); /etc/filelab.env
  содержит только NODE_ENV, HOST, PORT, DATA_DIR, MAX_CONCURRENT_JOBS,
  JOB_TIMEOUT_MS (имена ключей проверены, значения не печатались);
  sshd: passwordauthentication no, kbdinteractiveauthentication no,
  permitemptypasswords no, permitrootlogin without-password.
- Root SSH текущим лабораторным ключом невозможен: запись в
  /root/.ssh/authorized_keys ограничена forced-command и no-port-forwarding
  (`pre-invitation/root-key-state.txt`, `post-reboot-ssh.txt` — попытка входа
  отклонена). Управление — только ops + sudo. Ключ преподавателя будет
  добавлен отдельной строкой после получения и подтверждения (V10).

## 10–11. SSH ops и перезагрузка — PASS

Свидетельства: `pre-invitation/reboot-check.txt`, `pre-invitation/post-reboot-ssh.txt`.

- ops входит по ключу (vm/keys/filelab_ed25519, не в Git), sudo NOPASSWD.
- Перезагрузка VM (явно запрошена пользователем): SSH вернулся через 19 с;
  filelab-api, filelab-worker, nginx, tailscaled, ssh — active и enabled;
  tailscale сохранил IP VM_TAILSCALE_IP; worker стартовал в production-профиле;
  failed units 0; сайт и /api/health через 127.0.0.1:8080 — 200; история
  64 задания сохранена; integrity_check=ok после reboot.

## 12–14. Тесты, комплект, архивы — PASS

- npm test на хосте после всех изменений: 39/39
  (`pre-invitation/tests-local.txt`).
- kit/fixtures-manifest.json: 100/100 SHA256 и размеров совпали.
- Установленный на VM код = Git HEAD: sha256 14 файлов (server.mjs,
  worker.mjs, VERSION, package.json, package-lock.json, 6×src/*.mjs,
  3×public/*) — 14/14 PASS (`pre-invitation/code-hashes.json`).
- Архив сдачи var/release/filelab-48-1.0.0-src.tar.gz: SHA256
  f30f81d5a3b66349a97f1c63b803f82b88e36c4a19b719f581af9429a5362e07 —
  совпадает с карточкой сдачи; состав проверен при сборке (git archive
  3723c80 + GIT-STATE.txt, 357 файлов, без node_modules/секретов/БД/ключей,
  полное чтение CRC). Review-архив dist/filelab-topic48-review.zip: SHA256
  7c981fcb2a853133c3de2ad6259e24c7c3ae3df475b5b0329fde1420a0e6a953 —
  совпадает с зафиксированным; собран из HEAD 09d7cc6.
- После добавления этого отчёта и свежих свидетельств архивы пересобираются
  по принятой конвенции (коммит документов → архив → коммит карточки);
  актуальные SHA256 — в templates/submission.txt и финальном отчёте.

## 15. Проверка с другого устройства — PASS (V9)

Выполнена пользователем 2026-12-10 ~09:08–09:12 UTC с iPhone через мобильный
интернет (Wi-Fi выключен), Tailscale в аккаунте TAILNET_ACCOUNT — приглашение и
node sharing не потребовались (телефон стал вторым узлом той же сети).
Свидетельство: `pre-invitation/v9-phone-check.txt`.

- Узел телефона: iphone-13-pro = PHONE_TAILSCALE_IP, соединение DIRECT
  PHONE_PUBLIC_IP:6520 (мобильный оператор, P2P без DERP) — настоящая
  внешняя сеть, не LAN.
- nginx access.log VM: 09:08:45 GET / → 200 (страница FileLab открылась),
  GET /api/health → 200, 09:10:45 POST /api/jobs → 202 с IP PHONE_TAILSCALE_IP
  (iPhone Safari).
- Задание 972d40b0-8800-4731-b0c4-f7b9ecdceb8e: accepted 09:10:45.351,
  succeeded 09:10:45.606, 2 файла 87 Б (fixtures/48), 3 артефакта,
  сводка users=2 orders=3 ordersPerUser=[2,1] preserved=true.
- Пользователь подтвердил: сайт открылся, задание прошло. Скачивание трёх
  результатов с телефона не выполнялось (в access.log нет GET results с
  IP телефона) — путь скачивания проверен через тот же nginx локально
  (пункты 2–3, 23/23 зондов). Внешний SSH-вход проверяющим будет проверен
  при подключении преподавателя (V10).
- После проверки Tailscale на телефоне выключен (узел offline); узел VM
  от этого не зависит.

## 16. Оставшиеся блокеры — NOT VERIFIED

- V10 root SSH преподавателя: ожидается его публичный ключ (строка
  ssh-ed25519 AAAA…) + отдельное явное подтверждение пользователя;
  процедура scripts/vm-root-key.sh готова (добавление ключа,
  PermitRootLogin prohibit-password, sshd -t, проверка из второй сессии).
  Парольный root не включается. Текущий effective permitrootlogin —
  without-password (эквивалент prohibit-password), парольный вход выключен.
- Скачивание результатов и SSH-вход с устройства преподавателя: появятся
  после принятия приглашения и настройки его ключа.

## 18. Дополнение финального этапа (2026-12-10) — PASS

- Обратная связь преподавателя закрыта прицельными проверками V11 через
  настоящий браузер против nginx VM: 18/18 (docs/evidence/teacher-feedback/).
  Единственный подтверждённый дефект — «HTTP 413» без текста при HTML-413
  nginx — исправлен в public/app.js (commit 4b469fb); после правки npm test
  39/39, update install.sh (INSTALL OK), регресс UI 8/8, sha256 14 файлов = Git.
- Дата «30 февраля»: проверена как неизвестный параметр params → 400;
  календарная логика к контракту темы № 48 неприменима и не реализована.
- Пояснительная записка: финальный DOCX
  docs/Пояснительная_записка_Самонин_Тема_48.docx (25 страниц: титул по
  принятому образцу, оглавление с реальными номерами страниц, 8 таблиц,
  2 рисунка, приложения А–Г). Все страницы проверены визуально после
  последнего изменения (Word → PDF → PNG). Редактируемая версия —
  docs/EXPLANATORY-NOTE.md; прежний черновик сохранён в истории Git.
  Методички кафедры нет (подтверждено пользователем): оформление
  воспроизводит принятый преподавателем образец одногруппника, соответствие
  формальному ГОСТ не заявляется.
- Добавлены docs/DEFENSE-NOTES.md и docs/SSH-DEMO.md; парольный вариант
  root SSH убран из docs/DEPLOY.md §7 (политика: только ключ).

## Что осталось сделать (по порядку)

1. ~~Проверка с телефона~~ — выполнено 2026-12-10, V9 PASS (пункт 15).
2. Пользователь: проверить этот отчёт и дать добро на приглашение.
3. Пользователь: создать node sharing в admin console и отправить ссылку
   преподавателю лично.
4. Пользователь: передать публичный ключ преподавателя + отдельное
   подтверждение → применить vm-root-key.sh → закрыть V10 (вход root
   проверяется из второй сессии, в идеале — с устройства преподавателя).
5. ~~Методичка кафедры~~ — подтверждено отсутствие; записка оформлена по
   принятому образцу и проверена постранично (§18).

## Дополнение 2026-12-10 (после замечаний преподавателя) — статус блокеров

Этот отчёт — снимок предварительной приёмки до приглашения; задним числом
не переписывается. Актуальное состояние:

- Приглашение node sharing создано, отправлено и получено преподавателем;
  его устройство ещё не появилось в tailnet — сайт и SSH с его устройства
  проверятся после принятия приглашения.
- V10: по запросу преподавателя с подтверждением пользователя настроен
  временный парольный root-доступ вместо ключа (PermitRootLogin yes,
  PasswordAuthentication yes, UsePAM yes; аутентификация по ключам и вход
  ops сохранены; процедура и откат — docs/DEPLOY.md §7). Парольный вход
  root проверен через локальный проброс VirtualBox на хосте (whoami=root);
  удалённый вход с устройства преподавателя через Tailscale — NOT VERIFIED.
  Пароль передаётся преподавателю лично пользователем, в репозиторий не
  включается.
- Замечание о пустом params исправлено (commit b59267b): присутствующее
  пустое/пробельное значение → HTTP 400, отсутствующее поле → {} по
  действующему контракту; npm test 40/40 (хост и VM), VM обновлена
  install.sh, целевая проверка против nginx — все PASS
  (docs/evidence/empty-params/).