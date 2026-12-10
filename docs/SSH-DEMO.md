# Сценарий демонстрации для проверяющего (SSH + сайт)

Короткий маршрут проверки стенда. Места выполнения:
**[REV]** — компьютер проверяющего (другая сеть, Tailscale принят),
**[VM]** — Ubuntu VM внутри SSH-сессии, **[WIN]** — хост стенда (только для
справки, проверяющему не требуется).

Адреса узлов tailnet в командах заменены плейсхолдерами (`VM_TAILSCALE_IP`
и др.): фактический адрес узла сообщается проверяющему лично вместе с
приглашением node sharing.

Предусловия: приглашение node sharing принято (только узел filelab-48);
root SSH — временный парольный доступ (настроен 2026-12-10 по запросу
преподавателя, процедура и откат — `docs/DEPLOY.md` §7). Временный пароль
передаётся проверяющему лично пользователем, в репозитории его нет.
Значения из `/etc/filelab.env` не показывать и не скриншотить.

## 1. Вход и идентичность [REV]

```bash
ssh root@VM_TAILSCALE_IP          # порт 22, временный пароль (передан лично)
whoami                           # ожидается: root
cat /etc/os-release              # Ubuntu 24.04.5 LTS
```

## 2. Службы и процессы [VM]

```bash
systemctl status filelab-api filelab-worker nginx tailscaled --no-pager
systemctl is-enabled filelab-api filelab-worker nginx tailscaled
systemctl --failed               # ожидается пусто
ps -o user,pid,cmd -C node       # обе службы от filelab, не root
ss -lntup                        # nginx :80; node только 127.0.0.1:3000; sshd :22
```

## 3. Версия и здоровье [VM]

```bash
cat /opt/filelab/VERSION         # 1.0.0
curl -s http://127.0.0.1/api/health
# {"status":"ok","version":"1.0.0","topic":"48",...} — version совпадает с VERSION
sudo nginx -t
```

## 4. Права каталогов [VM]

```bash
ls -ld /opt/filelab /var/www/filelab /var/lib/filelab
ls -l /etc/filelab.env           # 0600 root:root; значения НЕ выводить
stat -c '%U %G %a %n' /opt/filelab /var/lib/filelab /var/www/filelab /etc/filelab.env
sudo -u filelab test -w /opt/filelab && echo WRITE || echo READ-ONLY   # READ-ONLY
sudo bash /opt/filelab/kit/audit-linux.sh   # read-only аудит комплекта
```

## 5. Журналы конкретного задания [VM]

Сначала создать задание через браузер (п. 7) или взять существующее:
`curl -s http://127.0.0.1/api/jobs | head -c 400`.

```bash
JOB=<id успешного задания>
journalctl -u filelab-api -u filelab-worker --no-pager | grep "$JOB"
# цепочка: job_accepted → job_started (childPid) → job_succeeded
BAD=<id неуспешного задания, например битый UTF-8>
journalctl -u filelab-api -u filelab-worker --no-pager | grep "$BAD"
# job_accepted → job_started → job_runner_failed/job_failed с кодом ошибки
ls /var/lib/filelab/jobs/$JOB/input /var/lib/filelab/jobs/$JOB/results
cat /var/lib/filelab/jobs/$JOB/results/report.json   # только агрегаты, без ПДн
```

Проследить ID: запись в SQLite (`state`, отметки UTC) → каталог input →
процесс childPid в журнале → results и манифест → состояние succeeded в
`GET /api/jobs/:id`. Персональных данных (email, исходные uid) в журналах и
report.json нет.

## 6. Очередь и устойчивость (по желанию) [VM]

```bash
sudo systemctl restart filelab-api     # running не прерываются
curl -s http://127.0.0.1/api/jobs | head -c 300
sqlite3 /var/lib/filelab/filelab.sqlite 'PRAGMA integrity_check;'   # ok
```

Остановку/аварию worker и перезагрузку демонстрировать только по согласованию
(испытания V2–V7 уже выполнены, свидетельства в docs/evidence/).

## 7. Контрольная обработка через браузер [REV]

1. Открыть `http://VM_TAILSCALE_IP/` — страница FileLab, строка здоровья ok.
2. Выбрать `users.csv` и `orders.csv` (контрольные: uid 10 и 20; заказы
   10, 10, 20), отправить.
3. Дождаться `готово`; открыть детали: сводка users=2, orders=3,
   ordersPerUser=[2,1], сохранено=да.
4. Скачать три результата; обновить страницу — история и ссылки на месте.
5. Негатив по желанию: файл >10 MiB → понятный текст лимита; битый UTF-8 →
   `ошибка` с кодом invalid_utf8 без результатов; пустой `params` → HTTP 400
   `invalid_params_json`, задание не создаётся:
   `curl -s -o /dev/null -w '%{http_code}\n' -X POST http://VM_TAILSCALE_IP/api/jobs -F 'params=' -F 'files=@users.csv' -F 'files=@orders.csv'` → 400.

## 8. Завершение

Выход из SSH не останавливает сервисы (systemd). Доступ проверяющего
отзывается удалением приглашённого узла и откатом временного парольного
root-доступа (`docs/DEPLOY.md` §7) по решению пользователя; откат
Tailscale — `docs/DEPLOY.md` §8.
