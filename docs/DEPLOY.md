# Развёртывание с чистой ОС и эксплуатация

Каждая команда помечена местом выполнения:
**[WIN]** — Windows PowerShell хоста, **[VM]** — Ubuntu VM (SSH или консоль),
**[REV]** — компьютер проверяющего (другая машина/сеть).

Фактические параметры стенда: VirtualBox 7.2.4, VM `FileLab-Ubuntu-2404`
(2 vCPU, 4096 MiB RAM, диск 25 GiB VDI, NAT), Ubuntu Server 24.04.5 LTS,
Node.js v24.22.2 (`/usr/local/bin/node`), nginx из репозитория Ubuntu.
Локальная разработка: Windows, Node v24.18.0. ISO скачан только с
`releases.ubuntu.com`, SHA256 сверен с официальным `SHA256SUMS`
(`97f3d7ffb032c3eb3b23d2c8be9cc76e60c2c1f2c0146ba5ba9fe01cafae0fd8`).

## 1. Стенд (уже выполнен на хосте, команды для воспроизведения)

[WIN] ISO и контрольные суммы:

```powershell
curl.exe -L -o vm\iso\SHA256SUMS https://releases.ubuntu.com/24.04/SHA256SUMS
curl.exe -L -o vm\iso\ubuntu-24.04.5-live-server-amd64.iso https://releases.ubuntu.com/24.04/ubuntu-24.04.5-live-server-amd64.iso
Get-FileHash vm\iso\ubuntu-24.04.5-live-server-amd64.iso -Algorithm SHA256
# сверить со строкой ubuntu-24.04.5-live-server-amd64.iso в SHA256SUMS
```

[WIN] Seed autoinstall (ключ и seed не попадают в репозиторий, `vm/` в .gitignore):

```powershell
bash scripts/prepare-vm-seed.sh   # Git Bash: ключ vm/keys, seed vm/seed.iso
```

[WIN] Создание VM (существующие Debian-Docker и WSL не затрагиваются):

```powershell
$vb = "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe"
& $vb createvm --name FileLab-Ubuntu-2404 --ostype Ubuntu_64 --register
& $vb modifyvm FileLab-Ubuntu-2404 --memory 4096 --cpus 2 --vram 16 --nic1 nat `
  --natpf1 "ssh,tcp,127.0.0.1,2222,,22" --natpf1 "http,tcp,127.0.0.1,8080,,80" `
  --boot1 disk --boot2 dvd --audio-driver none
& $vb createmedium disk --filename "$PWD\vm\FileLab-Ubuntu-2404.vdi" --size 25600 --format VDI
& $vb storagectl FileLab-Ubuntu-2404 --name SATA --add sata --controller IntelAhci --portcount 2
& $vb storageattach FileLab-Ubuntu-2404 --storagectl SATA --port 0 --device 0 --type hdd --medium "$PWD\vm\FileLab-Ubuntu-2404.vdi"
& $vb storagectl FileLab-Ubuntu-2404 --name IDE --add ide --controller PIIX4
& $vb storageattach FileLab-Ubuntu-2404 --storagectl IDE --port 0 --device 0 --type dvddrive --medium "$PWD\vm\iso\ubuntu-24.04.5-live-server-amd64.iso"
& $vb storageattach FileLab-Ubuntu-2404 --storagectl IDE --port 1 --device 0 --type dvddrive --medium "$PWD\vm\seed.iso"
& $vb startvm FileLab-Ubuntu-2404 --type headless
```

Нюанс subiquity 24.04: без `autoinstall` в командной строке ядра установщик
показывает вопрос «Continue with autoinstall? (yes|no)» и ждёт ответа.
Фактически ответ отправлен сканкодами консоли VirtualBox (yes + Enter):

```powershell
& $vb controlvm FileLab-Ubuntu-2404 keyboardputscancode 15 95 12 92 1f 9f 1c 9c
```

(альтернатива для воспроизведения — добавить `autoinstall` в параметры загрузки
ISO вручную). После ответа установка идёт полностью автоматически.

Пробросы слушают **только 127.0.0.1 хоста**: `127.0.0.1:2222 → VM:22`,
`127.0.0.1:8080 → VM:80`. Правила роутера не менялись, внешние порты не
открывались. Autoinstall создаёт пользователя `ops` (имя `admin` зарезервировано
Ubuntu) с ключом из `vm/keys/filelab_ed25519.pub`, парольный SSH-вход выключен,
sudo без пароля.

[WIN] Вход после установки:

```powershell
ssh -i vm\keys\filelab_ed25519 -p 2222 ops@127.0.0.1
```

## 2. Пакеты и Node.js на VM

[VM]

```bash
sudo apt-get update
sudo apt-get install -y nginx curl ca-certificates xz-utils
cd /tmp
curl -fsSLO https://nodejs.org/dist/v24.22.2/node-v24.22.2-linux-x64.tar.xz
curl -fsSLO https://nodejs.org/dist/v24.22.2/SHASUMS256.txt
grep ' node-v24.22.2-linux-x64.tar.xz$' SHASUMS256.txt | sha256sum -c -
sudo tar -xJf node-v24.22.2-linux-x64.tar.xz -C /usr/local --strip-components=1
/usr/local/bin/node --version   # ожидается v24.22.2
```

## 3. Установка проекта явным сценарием

[WIN] Архив релиза из Git (без node_modules, секретов, локальных БД и ключей):

```powershell
git archive --format=tar.gz -o var\release\filelab-48-1.0.0.tar.gz HEAD
scp -i vm\keys\filelab_ed25519 -P 2222 var\release\filelab-48-1.0.0.tar.gz ops@127.0.0.1:~/
```

[VM]

```bash
mkdir -p ~/release && tar -xzf ~/filelab-48-1.0.0.tar.gz -C ~/release
sudo bash ~/release/deploy/install.sh
```

`install.sh` идемпотентен (он же update): проверяет root, Node, nginx и
полноту дерева; создаёт пользователя `filelab`; раскладывает
`/opt/filelab` (root:root, без записи для filelab), `/var/www/filelab`,
`/var/lib/filelab` (filelab:filelab 0750), `/etc/filelab.env` (0600);
`npm ci --omit=dev`; ставит units и nginx-сайт; `enable --now`; жёстко проверяет
`systemctl is-active --quiet` для filelab-api, filelab-worker и nginx (при
неактивной службе установка завершается ошибкой); сверяет
`/opt/filelab/VERSION` с `/api/health` и проверяет права от имени filelab.
Демо-установщик `kit/demo/install-demo.sh` не используется.

## 4. Проверки после установки

[VM]

```bash
systemctl status filelab-api filelab-worker nginx --no-pager
curl -s http://127.0.0.1/api/health        # через nginx
curl -s http://127.0.0.1:3000/api/health   # напрямую Node
cat /opt/filelab/VERSION                  # должно совпадать с version в health
journalctl -u filelab-api -u filelab-worker -n 50 --no-pager
sudo bash ~/release/kit/audit-linux.sh    # read-only аудит преподавателя
```

[WIN] Транспортная проверка комплектом и смысловая сверка:

```powershell
node kit/check-http.mjs http://127.0.0.1:8080 kit/cases/48 report-48-vm
node scripts/verify-artifacts.mjs report-48-vm kit/cases/48
```

## 5. Испытания независимости и восстановления

[VM] Перезапуск только API: `sudo systemctl restart filelab-api` — running не
трогаются, история на месте.
[VM] Остановка worker: `sudo systemctl stop filelab-worker` — API принимает
задания, они видны как `queued`; `sudo systemctl start filelab-worker` —
очередь продолжается.
[VM] Авария: сначала убедиться, что задание `running` (тестовая задержка, п. 6),
затем `sudo systemctl kill -s SIGKILL --kill-whom=main filelab-worker` и
`sudo systemctl start filelab-worker` — running → `failed/interrupted` после
подтверждения смерти детей, очередь продолжается.
[VM] Выход из SSH: сервисы продолжают работать (systemd).
[VM] Перезагрузка: `sudo reboot`, затем [WIN] `curl http://127.0.0.1:8080/api/health`
и повторный SSH — обе службы, сайт и история восстановлены.

## 6. Тестовый профиль задержки и конкурентность

Только для испытаний, никогда в рабочем профиле:

[VM]

```bash
# тестовый профиль env (EnvironmentFile= в systemd важнее Environment=,
# поэтому drop-in переключает файл окружения целиком):
sudo sed -e 's/^NODE_ENV=production/NODE_ENV=test/' /etc/filelab.env | sudo tee /etc/filelab-test.env >/dev/null
echo 'TEST_JOB_DELAY_MS=2500' | sudo tee -a /etc/filelab-test.env >/dev/null
sudo install -d /etc/systemd/system/filelab-worker.service.d
sudo install -m 0644 ~/release/deploy/test-delay.conf.example \
  /etc/systemd/system/filelab-worker.service.d/test-delay.conf
sudo systemctl daemon-reload && sudo systemctl restart filelab-worker
# серии заданий, наблюдение queued/running/final, затем:
sudo rm /etc/systemd/system/filelab-worker.service.d/test-delay.conf
sudo systemctl daemon-reload && sudo systemctl restart filelab-worker
```

`MAX_CONCURRENT_JOBS` переключается правкой `/etc/filelab.env` (1 ↔ 2) и
`sudo systemctl restart filelab-worker`. В production (`NODE_ENV=production`)
worker игнорирует `TEST_JOB_DELAY_MS` даже если он задан; через HTTP params
задержка недоступна вообще.

## 7. SSH-доступ преподавателя под root — временный парольный (настроено 2026-12-10)

Преподаватель получил приглашение в tailnet и отдельно запросил парольный
вход под root. Пользователь подтвердил временный парольный вариант: VM
учебная и будет удалена после сдачи и защиты. Пароль в репозиторий,
документы, свидетельства и архивы не помещается — передаётся преподавателю
лично пользователем.

Выполнено на VM (2026-12-10):

- уникальные случайные 48 символов (CSPRNG ОС), установлены через `chpasswd`
  строго через stdin — не аргументом командной строки, без записи в файлы,
  скрипты и журналы, без shell tracing;
- `/etc/ssh/sshd_config.d/50-cloud-init.conf`: `PasswordAuthentication yes` —
  точечная правка единственной существующей директивы (sshd применяет первое
  встреченное значение, поэтому более поздний drop-in её не переопределил бы);
- `/etc/ssh/sshd_config.d/99-filelab-temp-root.conf`: `PermitRootLogin yes` —
  единственная директива без конфликтующих дублей; `UsePAM yes` уже задан в
  основном `sshd_config`; `PubkeyAuthentication yes` сохранён;
- `sshd -t` до применения, эффективные значения проверены `sshd -T`,
  перезагрузка `systemctl restart ssh`; порт 22 не менялся; вход `ops` по
  существующему ключу проверен после изменений и работает.

Доступ: `ssh root@VM_TAILSCALE_IP` (порт 22) — через Tailscale. Парольный
вход root проверен новым SSH-соединением с хоста через локальный проброс
127.0.0.1:2222 (`whoami` = root); вход с устройства преподавателя через
Tailscale станет возможен после принятия им приглашения (устройство в
tailnet ещё не появилось).

Сетевые ограничения не менялись: WAN за NAT/CGNAT провайдера, проброс
портов роутера не настраивается, funnel не включён, пробросы VirtualBox
привязаны к 127.0.0.1; порт 22 не доступен из публичного интернета.
UFW не включался (был inactive, остался inactive); цепочка ts-input
принимает трафик с tailscale0, ShieldsUp=false — SSH через Tailscale
разрешён без новых правил firewall.

Откат после защиты:

```bash
sudo rm /etc/ssh/sshd_config.d/99-filelab-temp-root.conf
sudo sed -i 's/^PasswordAuthentication yes$/PasswordAuthentication no/' /etc/ssh/sshd_config.d/50-cloud-init.conf
sudo passwd -l root
sudo sshd -t && sudo systemctl restart ssh
```

Вариант «ключ» (`scripts/vm-root-key.sh`, `PermitRootLogin prohibit-password`)
остаётся в проекте как альтернатива; не применялся — преподаватель запросил
пароль. Прежняя политика «только ключ» заменена этим временным решением по
явному запросу преподавателя и подтверждению пользователя.

Ubuntu 24.04 использует socket-активацию SSH: проверять и `ssh.service`, и
`ssh.socket` (`systemctl status ssh.socket`); у ssh.service нет директивы
Sockets=, поэтому после restart проверить, что socket-активация не конфликтует
(фактический вход из второй сессии). Доступность после reboot — фактическим
подключением. Сценарий демонстрации проверяющему — `docs/SSH-DEMO.md`.
[REV] Проверка с другой машины: `ssh root@VM_TAILSCALE_IP` (через Tailscale, §8).

## 8. Внешний доступ через Tailscale (настроено 2026-12-10, план утверждён пользователем)

Диагностика домашнего маршрутизатора за NAT провайдера (read-only):
WAN WAN_CGNAT_IP/24 (внешние адреса разные: PUBLIC_IP_1 с роутера,
PUBLIC_IP_2 с хоста/VM), IPv6 нет. Проброс портов на роутере не дал бы
доступа из интернета. Роутер, firewall, VirtualBox и Windows НЕ изменялись.

Выбранная схема: Tailscale только на VM. Сайт и SSH доступны только внутри
приватной tailnet-сети; приложение без авторизации в интернет не выставляется,
funnel не используется.

Адреса узлов tailnet и домашней сети в этом документе заменены плейсхолдерами
(`VM_TAILSCALE_IP`, `WAN_CGNAT_IP` и др.); фактические значения сообщаются
проверяющему лично.

[VM] Установка и логин:

```bash
curl -fsSL https://tailscale.com/install.sh | sudo sh
sudo tailscale up --hostname=filelab-48 --accept-dns=false
# ссылку из вывода открывает пользователь сам и логинит свой аккаунт
```

Узел: `filelab-48`, Tailscale IP **VM_TAILSCALE_IP**. `tailscaled` enabled —
стартует автоматически после reboot. Проверено с самой VM (не внешняя проверка):
`http://VM_TAILSCALE_IP/` — 200, `/api/health` — 1.0.0, TCP 22 доступен.

Доступ проверяющего (node sharing, минимальные права — только этот узел):

1. https://login.tailscale.com/admin/machines → `filelab-48` → Share…
2. Сгенерировать ссылку-приглашение и передать преподавателю лично.
3. Преподаватель ставит Tailscale, принимает приглашение и получает доступ:
   сайт `http://VM_TAILSCALE_IP/` (nginx :80; Node :3000 наружу не смотрит),
   SSH `root@VM_TAILSCALE_IP` (порт 22) — после настройки ключа (§7).
4. Внешняя проверка V9 — ВЫПОЛНЕНА 2026-12-10: iPhone пользователя через
   мобильный интернет (Tailscale в том же аккаунте, узел PHONE_TAILSCALE_IP,
   direct P2P PHONE_PUBLIC_IP): сайт 200, задание 972d40b0… succeeded
   (docs/evidence/pre-invitation/v9-phone-check.txt). Проверки из домашней
   LAN и с самой VM внешними не считаются. Подключение преподавателя
   ожидается после принятия приглашения; его внешний SSH-вход проверится
   вместе с V10.

Откат: `sudo tailscale down && sudo apt-get purge tailscale` + удалить узел
в консоли администратора; других изменений не вносилось.

## 9. Расположение сущностей на VM

| Сущность | Путь |
|---|---|
| исходный код | `/opt/filelab` (root:root, read-only для filelab) |
| конфигурация служб | `/etc/systemd/system/filelab-*.service`, `/etc/filelab.env` |
| конфигурация nginx | `/etc/nginx/sites-available/filelab` |
| SQLite | `/var/lib/filelab/filelab.sqlite` |
| входные файлы | `/var/lib/filelab/jobs/<id>/input/` |
| результаты | `/var/lib/filelab/jobs/<id>/results/` |
| веб-страница | `/var/www/filelab` |
| журналы | `journalctl -u filelab-api -u filelab-worker` |
