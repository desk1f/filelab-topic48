# HTTP API filelab-48

Базовый адрес на VM: `http://127.0.0.1/` через nginx (локально на Windows:
`http://127.0.0.1:3000/`). Все ответы JSON, `Cache-Control: no-store`.
Времена — UTC ISO 8601 с миллисекундами и `Z`; до события — `null`.

## GET /api/health

```json
{ "status": "ok", "version": "1.0.0", "topic": "48", "pid": 1234 }
```

`version` читается из файла `VERSION` рядом с кодом (`/opt/filelab/VERSION`
на VM) — тот же файл сверяет проверяющий.

## POST /api/jobs

`multipart/form-data`:
- `files` — повторяемое поле, для темы 48 ровно 2 файла в порядке ролей:
  сначала `users.csv` (`uid,email`), затем `orders.csv` (`oid,uid,item`);
- `params` — JSON-строка, для темы 48 `{}`.

Лимиты: 1–10 файлов вообще, ровно 2 для темы 48; ≤10 MiB на файл; ≤50 MiB
суммарно. Имена файлов — только подписи; пути строит сервер.
Отсутствующее поле `params` трактуется как `{}` (документированное допущение).
Присутствующее поле `params` обязано быть непустой JSON-строкой: пустая строка
`""` или значение только из пробелов отклоняется сервером с **400**
`invalid_params_json` и не приравнивается к отсутствующему полю; задание при
этом не создаётся, файлы и staging удаляются. Пустой (0 байт) файл принимается
транспортом, но задание завершается ошибкой `invalid_csv` — заголовок обязателен.

Успех — **202**:

```json
{ "id": "3c99bd47-13fa-4d79-80f5-d1acacde561f", "state": "queued",
  "createdAt": "2026-12-09T21:54:55.775Z" }
```

Ошибки:
- **400** `invalid_params_json`, `invalid_params`, `wrong_file_count`,
  `no_files`, `bad_upload`;
- **413** `file_too_large`, `total_too_large`, `too_many_files`.

```json
{ "error": { "code": "wrong_file_count",
             "message": "topic 48 requires exactly 2 files: users.csv then orders.csv" } }
```

Пример (PowerShell, компьютер проверяющего):

```powershell
curl.exe -s -X POST http://ADDRESS/api/jobs -F "params={}" `
  -F "files=@users.csv" -F "files=@orders.csv"
```

## GET /api/jobs

`{ "jobs": [ … ] }` — максимум 100 последних заданий в порядке принятия
(внутри страницы — от раннего к позднему). Сохраняется после перезапуска API.

## GET /api/jobs/:id

```json
{
  "id": "3c99bd47-13fa-4d79-80f5-d1acacde561f",
  "state": "succeeded",
  "createdAt": "2026-12-09T21:54:55.775Z",
  "startedAt": "2026-12-09T21:54:55.878Z",
  "finishedAt": "2026-12-09T21:54:55.961Z",
  "error": null,
  "results": [
    { "name": "users-anon.csv",  "size": 40,
      "url": "/api/jobs/3c99bd47-13fa-4d79-80f5-d1acacde561f/results/users-anon.csv" },
    { "name": "orders-anon.csv", "size": 46,
      "url": "/api/jobs/3c99bd47-13fa-4d79-80f5-d1acacde561f/results/orders-anon.csv" },
    { "name": "report.json",     "size": 122,
      "url": "/api/jobs/3c99bd47-13fa-4d79-80f5-d1acacde561f/results/report.json",
      "summary": { "users": 2, "orders": 3, "ordersPerUser": [2, 1],
                   "ordersPerUserPreserved": true } }
  ],
  "inputCount": 2,
  "inputBytes": 87
}
```

Неуспешное задание: `error: { "code": "unknown_user", "message": "orders.csv:
data row 2 references a missing user" }`, `results: []`.
Неизвестный ID — **404**.

## GET /api/jobs/:id/results/:name

Скачивание артефакта (`Content-Disposition: attachment`). Доступно только для
`succeeded` и только для имён из проверенного манифеста; прочие пути — **404**.
Входы, `meta.json`, SQLite и служебные файлы не отдаются никогда.

## Коды ошибок предметной обработки (в `error.code` задания)

`wrong_file_count`, `invalid_utf8`, `invalid_csv`, `duplicate_column`,
`invalid_header`, `duplicate_uid`, `unknown_user`, `integrity_check_failed`;
инфраструктурные: `timeout`, `interrupted`, `internal_error`.

Сообщения содержат только роль файла и номер строки данных — без содержимого
входов, исходных uid и email.
