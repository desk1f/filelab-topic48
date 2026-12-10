# Предварительная приёмка перед приглашением преподавателя

Дата: 2026-12-10 (UTC). Версия приложения: 1.0.0. Прогоны выполнены на
Git HEAD 0d46a32; код не изменялся с коммита 6311e48 (0d46a32 обновил
только карточку сдачи и чеклист). Отчёт и свидетельства приёмки добавлены
следующим коммитом; точный коммит архива сдачи и его SHA256 — в
templates/submission.txt.
Стенд: VM FileLab-Ubuntu-2404 (Ubuntu Server 24.04.5 LTS, Node v24.22.2,
VirtualBox NAT, пробросы только 127.0.0.1: 2222→22, 8080→80).
Хост: Windows 11, Node v24.18.0. Tailscale 1.106.4 только на VM,
узел filelab-48 = VM_TAILSCALE_IP (tailnet TAILNET_ACCOUNT).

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
| 15 | Проверка через Tailscale с другого устройства (другая сеть) | NOT VERIFIED |
| 16 | Root SSH преподавателя (V10) | NOT VERIFIED |
| 17 | Оформление записки по методичке кафедры | NOT VERIFIED |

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
- Вне tailnet API недоступен: у хоста (он в другой tailnet desk1f@, не в
  TAILNET_ACCOUNT) нет маршрута к VM_TAILSCALE_IP; HTTP-запрос с хоста на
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
  6311e48 + GIT-STATE.txt, 357 файлов, без node_modules/секретов/БД/ключей,
  полное чтение CRC). Review-архив dist/filelab-topic48-review.zip: SHA256
  7c981fcb2a853133c3de2ad6259e24c7c3ae3df475b5b0329fde1420a0e6a953 —
  совпадает с зафиксированным; собран из HEAD 0d46a32.
- После добавления этого отчёта и свежих свидетельств архивы пересобираются
  по принятой конвенции (коммит документов → архив → коммит карточки);
  актуальные SHA256 — в templates/submission.txt и финальном отчёте.

## 15. Проверка с другого устройства — NOT VERIFIED

Причина: в tailnet TAILNET_ACCOUNT пока только один узел (VM). Проверки с самой
VM и с хоста (другой tailnet) внешними не считаются. Нужен телефон пользователя
через мобильный интернет или компьютер преподавателя после принятия приглашения.

### Инструкция: проверка с телефона через мобильный интернет (без Wi-Fi)

1. Выключи Wi-Fi на телефоне, включи мобильные данные (телефон должен быть
   в сети оператора, не в домашней сети).
2. Установи Tailscale: App Store / Google Play → «Tailscale».
3. Войди в ТОМ ЖЕ аккаунте, который использовался для узла filelab-48
   (TAILNET_ACCOUNT — тот способ входа, который ты выбрал при авторизации VM).
   Приглашение и node sharing для этого НЕ нужны: телефон станет вторым
   узлом той же приватной сети. Если на телефоне уже стоит Tailscale с
   личным аккаунтом (desk1f@) — выйди из него и войди в TAILNET_ACCOUNT
   (или используй другой телефон/профиль).
4. Включи соединение (тумблер Connected). Дождись статуса Active.
5. Открой в браузере телефона http://VM_TAILSCALE_IP/ — должна открыться
   страница FileLab со строкой состояния ok.
6. Проведи задание прямо с телефона: выбери users.csv и orders.csv
   (заранее сохрани их на телефон из kit/fixtures/48/), отправь, дождись
   «успешно», скачай все три результата и открой их.
7. Сообщи результат: открылся ли сайт, прошло ли задание, скачались ли
   файлы. При успехе V9 закрывается как PASS (внешняя сеть оператора).
8. После проверки Tailscale на телефоне можно выключить; аккаунт на VM
   от этого не зависит.

Если сайт не открывается: проверь, что Wi-Fi точно выключен, аккаунт тот же
(в приложении виден узел filelab-48), и сообщи текст ошибки — сниму
диагностику с VM (tailscale netcheck, журнал).

## 16–17. Оставшиеся блокеры — NOT VERIFIED

- V10 root SSH преподавателя: ожидается его публичный ключ (строка
  ssh-ed25519 AAAA…) + отдельное явное подтверждение пользователя;
  процедура scripts/vm-root-key.sh готова (добавление ключа,
  PermitRootLogin prohibit-password, sshd -t, проверка из второй сессии).
  Парольный root не включается. Текущий effective permitrootlogin —
  without-password (эквивалент prohibit-password), парольный вход выключен.
- Оформление пояснительной записки по методичке кафедры: методичка не
  предоставлена; записка — технический черновик MD+DOCX.

## Что осталось сделать (по порядку)

1. Пользователь: проверка с телефона по инструкции выше → закрыть V9.
2. Пользователь: передать публичный ключ преподавателя + подтверждение →
   применить vm-root-key.sh → закрыть V10.
3. Пользователь: создать node sharing в admin console и отправить ссылку
   преподавателю лично (после успешной предварительной приёмки).
4. Пользователь: методичка кафедры → финальное оформление записки.
5. Агент: после пунктов 1–2 обновить протокол/карточку и пересобрать архивы.