# Разбор одного успешного и одного неуспешного задания на Ubuntu VM

Среда: Ubuntu Server 24.04.5 LTS (VM FileLab-Ubuntu-2404), Node v24.22.2,
версия приложения 1.0.0, 2026-12-09/10 (UTC). Журнал: journald,
`journalctl -u filelab-api -u filelab-worker -o cat` (фрагмент снят под root,
полный файл — `docs/evidence/vm/walkthrough-journal.txt`). API pid 632, координатор pid 633.

## Успешное задание bc9bc653-8f3e-42da-b54e-0e24a77dd52a

Вход: fixtures/48 users.csv + orders.csv через nginx (`http://127.0.0.1:8080`),
params `{}`.

```json
{"time":"2026-12-09T23:14:36.019Z","event":"job_accepted","pid":632,"job":"bc9bc653-8f3e-42da-b54e-0e24a77dd52a","files":2,"bytes":87}
{"time":"2026-12-09T23:14:36.203Z","event":"job_started","pid":633,"job":"bc9bc653-8f3e-42da-b54e-0e24a77dd52a","childPid":1141}
{"time":"2026-12-09T23:14:36.260Z","event":"job_runner_done","pid":1141,"job":"bc9bc653-8f3e-42da-b54e-0e24a77dd52a","artifacts":3}
{"time":"2026-12-09T23:14:36.265Z","event":"job_succeeded","pid":633,"job":"bc9bc653-8f3e-42da-b54e-0e24a77dd52a","artifacts":3}
```

Очередь 184 мс (accepted 36.019 → started 36.203), обработка 62 мс
(started 36.203 → finished 36.265), общее 246 мс. Артефакты скачаны и сверены
с expected.json (V1, 13/13).

## Неуспешное задание 4bf0777a-a006-4632-b97e-c0249cf03a4c

Вход: users.csv из fixtures + orders.csv со строкой `O2,999,y`.

```json
{"time":"2026-12-09T23:14:36.028Z","event":"job_accepted","pid":632,"job":"4bf0777a-a006-4632-b97e-c0249cf03a4c","files":2,"bytes":80}
{"time":"2026-12-09T23:14:36.403Z","event":"job_started","pid":633,"job":"4bf0777a-a006-4632-b97e-c0249cf03a4c","childPid":1148}
{"time":"2026-12-09T23:14:36.440Z","event":"job_runner_failed","pid":1148,"job":"4bf0777a-a006-4632-b97e-c0249cf03a4c","code":"unknown_user"}
{"time":"2026-12-09T23:14:36.445Z","event":"job_failed","pid":633,"job":"4bf0777a-a006-4632-b97e-c0249cf03a4c","code":"unknown_user","exitCode":1,"signal":null}
```

Задание принято, ребёнок 1148 обнаружил ссылку на отсутствующего пользователя
на строке данных 2 и завершился с кодом 1; координатор поставил `failed`
с `error.code=unknown_user`, результаты не опубликованы. В журнале нет ни
исходных uid, ни email, ни содержимого файлов.

Дополнительно: разбор прерванного задания (код `interrupted`) после аварии
worker — в `docs/evidence/vm/v4-worker-crash.json` (running наблюдался, PID
ребёнка указан в json; после перезапуска координатора задание
failed/interrupted только после подтверждённой смерти ребёнка, очередь
продолжена).
