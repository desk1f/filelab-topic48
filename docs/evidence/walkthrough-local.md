# Разбор одного успешного и одного неуспешного задания (локальный прогон)

Среда: Windows 11, Node v24.18.0, версия приложения 1.0.0, 2026-12-10 (UTC).
Журналы сняты с фактических процессов: API pid 11712, координатор pid 37452.
Содержимое входов и email в журналах отсутствует by design.

## Успешное задание 37ce00f7-4bfb-4517-a91e-949865eec64a

Вход: `kit/fixtures/48/users.csv` + `orders.csv`, params `{}`.

Журнал API (`var/api-local.log`):

```json
{"time":"2026-12-09T22:34:47.911Z","event":"job_accepted","pid":11712,"job":"37ce00f7-4bfb-4517-a91e-949865eec64a","files":2,"bytes":87}
```

Журнал координатора и ребёнка (`var/worker-local.log`):

```json
{"time":"2026-12-09T22:34:47.928Z","event":"job_started","pid":37452,"job":"37ce00f7-4bfb-4517-a91e-949865eec64a","childPid":53864}
{"time":"2026-12-09T22:34:47.976Z","event":"job_runner_done","pid":53864,"job":"37ce00f7-4bfb-4517-a91e-949865eec64a","artifacts":3}
{"time":"2026-12-09T22:34:47.983Z","event":"job_succeeded","pid":37452,"job":"37ce00f7-4bfb-4517-a91e-949865eec64a","artifacts":3}
```

Итог `GET /api/jobs/37ce00f7-…`:

```json
{"state":"succeeded","createdAt":"2026-12-09T22:34:47.910Z","startedAt":"2026-12-09T22:34:47.922Z","finishedAt":"2026-12-09T22:34:47.983Z","error":null,
 "results":[{"name":"users-anon.csv","size":40},{"name":"orders-anon.csv","size":46},{"name":"report.json","size":122,"summary":{"users":2,"orders":3,"ordersPerUser":[2,1],"ordersPerUserPreserved":true}}]}
```

Хронология: accepted 22:34:47.911 → захват и started 47.922 (очередь 12 мс) →
ребёнок 53864 записал артефакты 47.976 → координатор проверил манифест и поставил
succeeded 47.983 (обработка 61 мс, общее 73 мс). Скачанные артефакты совпали с
`cases/48/expected.json` (смысловая сверка 13/13, см. semantic-verification.json).

## Неуспешное задание 3f225d0c-80b8-420c-b232-8864d506d8e2

Вход: users.csv из fixtures + orders.csv со строкой `O2,999,y` (uid 999
отсутствует в users), params `{}`.

```json
{"time":"2026-12-09T22:34:47.918Z","event":"job_accepted","pid":11712,"job":"3f225d0c-80b8-420c-b232-8864d506d8e2","files":2,"bytes":80}
{"time":"2026-12-09T22:34:48.161Z","event":"job_started","pid":37452,"job":"3f225d0c-80b8-420c-b232-8864d506d8e2","childPid":55004}
{"time":"2026-12-09T22:34:48.208Z","event":"job_runner_failed","pid":55004,"job":"3f225d0c-80b8-420c-b232-8864d506d8e2","code":"unknown_user"}
{"time":"2026-12-09T22:34:48.214Z","event":"job_failed","pid":37452,"job":"3f225d0c-80b8-420c-b232-8864d506d8e2","code":"unknown_user","exitCode":1,"signal":null}
```

Итог API:

```json
{"state":"failed","error":{"code":"unknown_user","message":"orders.csv: data row 2 references a missing user"},"results":[]}
```

Задание принято (202), ошибка предметной обработки обнаружена ребёнком на
строке данных 2, всё задание завершено ошибкой (строка не пропущена, псевдоним
неизвестному uid не создан), результаты не опубликованы. Сообщение ошибки не
содержит ни uid 999, ни содержимого файла.
