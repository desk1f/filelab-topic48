# filelab-48 — обезличивание связанных таблиц с сохранением ссылок

Курсовая работа по дисциплине «Операционные среды больших систем».
Самонин Артём Максимович, группа 20391, тема №48.
Версия приложения: **1.0.0** (файл `VERSION`; то же значение в `/api/health`).

Это **учебная псевдонимизация** с сохранением ссылочной целостности, а не
полная анонимизация: псевдонимы детерминированы, и по ним можно связать записи
одного пользователя между таблицами.

Среды: локальная разработка — Windows 11, Node v24.18.0, npm 11.16.0;
целевой стенд — Ubuntu Server 24.04.5 LTS в VirtualBox 7.2.4
(`FileLab-Ubuntu-2404`, 2 vCPU / 4096 MiB / 25 GiB, NAT), Node v24.22.2.

Быстрый старт локально:

```powershell
npm ci
npm test                 # 39 тестов: предметный модуль + инфраструктура + восстановление
node server.mjs          # API на 127.0.0.1:3000 (DATA_DIR по умолчанию var/lib)
node worker.mjs          # в другом терминале: координатор очереди
# страница: http://127.0.0.1:3000/
```

## 1. Устройство системы

Две независимые службы под непривилегированным пользователем `filelab`:
`filelab-api` (`server.mjs`, Express 5 + Multer 2) принимает multipart-задания,
ведёт состояние в SQLite и выдаёт результаты; `filelab-worker` (`worker.mjs`) —
координатор очереди, запускающий отдельный дочерний процесс
`src/job-runner.mjs` на каждое задание (не более `MAX_CONCURRENT_JOBS`,
обязательные режимы 1 и 2). nginx раздаёт страницу из `/var/www/filelab` и
проксирует `/api/` на `127.0.0.1:3000`. Предметный обработчик темы 48 —
чистый модуль `src/anonymize48.mjs`.

Поток задания: приём и лимиты → строка `queued` в SQLite → атомарный захват
короткой транзакцией → ребёнок обрабатывает и пишет артефакты
(временный файл → rename → манифест) → координатор проверяет манифест и ставит
`succeeded` → выдача по whitelist имён. Состояния `queued/running/succeeded/
failed`, отметки времени UTC ISO 8601. Восстановление: при старте worker
подтверждает смерть старых детей и переводит зависшие `running` в
`failed/interrupted`; очередь продолжается; перезапуск API чужую работу не
трогает; тайм-аут задания 120 с.

Подробно: схема компонентов, поток задания, схема SQLite, права —
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Контракт HTTP с примерами —
[`docs/API.md`](docs/API.md).

### Алгоритм темы 48

Вход — ровно два CSV в фиксированных ролях и порядке: `users.csv`
(`uid,email`), затем `orders.csv` (`oid,uid,item`); имена файлов — только
подписи. Обработка: строгий UTF-8 (BOM удаляется) → CSV-парсер `csv-parse`
(кавычки, запятые, переносы внутри полей) → проверка заголовков и запрета
повтора колонок → уникальность `users.uid` → сортировка исходных `uid` →
псевдонимы `u0001…` → замена uid в обеих таблицах по единому соответствию,
email → точная строка `REDACTED`, `oid`/`item` без изменений → ссылка на
отсутствующего пользователя = ошибка всего задания → проверка числа заказов
на каждого пользователя по всем записям.

**Техническое допущение о сортировке** (задание требует сортировку, но не
задаёт компаратор): `uid` трактуется как произвольная строка и сортируется по
кодовым точкам Unicode — не числовая, не локальная, не UTF-16-порядок.
Следствие: `"10"` идёт раньше `"2"`. Правило зафиксировано отдельным тестом
«sorting rule pinned for "2" and "10"» и тестом U+FFFF vs U+10000; результат не
зависит от порядка строк во входе и локали ОС.

Соответствие uid→псевдоним хранится только в памяти обработчика во время
задания и не попадает в артефакты, `report.json`, HTTP-ответы, HTML и журналы;
исходные email не журналируются. `report.json` содержит только безопасные
агрегаты: число пользователей, число заказов, `ordersPerUser` в порядке
псевдонимов, `ordersPerUserPreserved`.

Поведение там, где задание молчит (задокументировано и покрыто тестами):
таблица только с заголовком допустима для обеих ролей; пустые строки значений
допустимы (уникальность uid всё равно проверяется); значения не триммятся;
пустые строки внутри CSV и файл без заголовка — ошибка.

Коды ошибок темы: `wrong_file_count`, `invalid_utf8`, `invalid_csv`,
`duplicate_column`, `invalid_header`, `duplicate_uid`, `unknown_user`,
`integrity_check_failed`; инфраструктурные: `timeout`, `interrupted`,
`internal_error`.

### Граница библиотек и собственного кода

Сторонние: `express`, `multer`, `csv-parse`, `csv-stringify`, встроенный
`node:sqlite`, nginx/systemd/ОС. Собственные: алгоритм темы 48 и проверки
целостности, очередь и атомарный захват, координатор с лимитом конкурентности
и тайм-аутами, восстановление после аварий, файловая модель и безопасная
публикация результатов, лимиты и валидация HTTP, UI, install/update-сценарий,
испытательные скрипты и документация.

## 2. Развёртывание с чистой ОС

Полная пошаговая инструкция с указанием, где выполняется каждая команда
(Windows PowerShell / Ubuntu VM / компьютер проверяющего) —
[`docs/DEPLOY.md`](docs/DEPLOY.md). Кратко:

1. [WIN] ISO Ubuntu 24.04.5 только с releases.ubuntu.com, SHA256 сверен с
   официальным SHA256SUMS; seed autoinstall (`scripts/prepare-vm-seed.sh`);
   VM в VirtualBox с NAT и пробросами **только на 127.0.0.1** (2222→22, 8080→80).
2. [VM] `apt-get install nginx …`; Node **v24.22.2** официальным tarball в
   `/usr/local` с проверкой SHASUMS256.
3. [WIN→VM] релизный архив `git archive … HEAD` (без node_modules, секретов,
   локальных БД и ключей) → `scp` → [VM] `sudo bash deploy/install.sh`.
   Сценарий идемпотентен (он же update): пользователь `filelab`,
   `/opt/filelab` root:root без записи для службы, `/var/lib/filelab`
   filelab:filelab, `/var/www/filelab`, `/etc/filelab.env` 0600,
   `npm ci --omit=dev`, units + nginx, `enable --now`, сверка
   `/opt/filelab/VERSION` с `/api/health`, проверка прав от имени filelab.
   Демо-установщик комплекта не используется.

## 3. Эксплуатация и диагностика

- Службы: `systemctl status filelab-api filelab-worker nginx`;
  журналы: `journalctl -u filelab-api -u filelab-worker -f` (события
  `job_accepted/started/succeeded/failed`, `worker_recovery`, `job_timeout`;
  в записи — ID, время, PID ребёнка; без содержимого входов и email).
- Конфигурация: `/etc/filelab.env` (`MAX_CONCURRENT_JOBS`, `JOB_TIMEOUT_MS`,
  `DATA_DIR`, `HOST`, `PORT`); переключение 1↔2 — правка файла и
  `systemctl restart filelab-worker`.
- Тестовая задержка только тестовым профилем: drop-in
  `deploy/test-delay.conf.example` (`NODE_ENV=test`, `TEST_JOB_DELAY_MS`);
  в production игнорируется, через HTTP params недоступна; после испытаний
  drop-in удаляется.
- Расположение: код `/opt/filelab`, конфигурация `/etc/systemd/system/…` и
  `/etc/filelab.env`, SQLite `/var/lib/filelab/filelab.sqlite`, входы
  `/var/lib/filelab/jobs/<id>/input/`, результаты `…/results/`, страница
  `/var/www/filelab`.
- Read-only аудит стенда: `sudo bash kit/audit-linux.sh`.
- Диагностика задания: `GET /api/jobs/:id` (состояние, отметки, error,
  results), UI-страница с поиском и сводкой.

## 4. Выполненные испытания

Протокол с датами, версиями, входами, ID заданий и свидетельствами —
[`docs/TEST-PROTOCOL.md`](docs/TEST-PROTOCOL.md); фактические выводы —
`docs/evidence/`. Локально (2026-12-10, v1.0.0): 39/39 тестов; check-http —
transport passed; смысловая сверка артефактов — 13/13; серии 4 заданий при
лимите 1 и 2 — max running 1 и 2 с замерами очереди/обработки/общего времени;
ошибочные входы — 11/11; браузерная проверка UI — 8/8. На Ubuntu VM
(v24.22.2): V1 check-http + сверка 13/13; V2 перезапуск только API; V3 stop
worker → очередь → start; V4 авария worker → interrupted; V5 серии 1 и 2;
V6 выход из SSH; V7 reboot (история 33+ задания, units enabled); V8 аудит
под root; чистый прогон по README в свежем клоне — PASS; update через
install.sh с совпадением хэшей кода. Итоговый список —
[`docs/FINAL-STATUS.md`](docs/FINAL-STATUS.md). Невыполненные пункты помечены
NOT VERIFIED с причиной (внешний доступ и root SSH требуют решения/подтверждения
пользователя; методичка кафедры отсутствует).

Карточка сдачи: [`templates/submission.txt`](templates/submission.txt).
Пояснительная записка (технический черновик до методички):
[`docs/EXPLANATORY-NOTE.md`](docs/EXPLANATORY-NOTE.md).
Чеклист этапов: [`CHECKLIST.md`](CHECKLIST.md).
