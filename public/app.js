// FileLab topic 48 UI. Vanilla JS, no build step, no frameworks.
// All server/user data is inserted via textContent/createElement — never
// innerHTML — so untrusted strings cannot become markup.
'use strict';

const $ = (id) => document.getElementById(id);
const STATE_LABELS = {
  queued: 'в очереди',
  running: 'выполняется',
  succeeded: 'готово',
  failed: 'ошибка',
};
const POLL_MS = 2500;

let jobs = [];
let selectedId = null;
let pollTimer = null;

// ISO UTC -> local string WITH an explicit timezone designation.
function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', { timeZoneName: 'short' });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

async function api(path, options) {
  const res = await fetch(path, options);
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON response */ }
  return { status: res.status, body };
}

async function loadHealth() {
  try {
    const { status, body } = await api('/api/health');
    if (status === 200 && body && body.status === 'ok') {
      $('health').textContent = `сервер: ok · версия ${body.version} · тема ${body.topic}`;
      return;
    }
  } catch { /* fall through */ }
  $('health').textContent = 'сервер недоступен';
}

async function loadJobs() {
  try {
    const { status, body } = await api('/api/jobs');
    if (status === 200 && body && Array.isArray(body.jobs)) {
      jobs = body.jobs;
      renderJobs();
      if (selectedId) renderDetails();
    }
  } catch { /* keep the last known list; next poll retries */ }
}

function renderJobs() {
  const query = $('search').value.trim().toLowerCase();
  const container = $('jobs');
  container.replaceChildren();
  // Newest first for display; the API itself returns acceptance order.
  const visible = [...jobs].reverse().filter((j) =>
    !query || j.id.toLowerCase().includes(query) || j.state.toLowerCase().includes(query)
    || (STATE_LABELS[j.state] || '').includes(query));
  if (visible.length === 0) {
    container.appendChild(el('p', 'hint', jobs.length === 0 ? 'Заданий пока нет.' : 'Ничего не найдено.'));
    return;
  }
  for (const job of visible) {
    const card = el('div', 'job');
    card.tabIndex = 0;
    const top = el('div', 'job-top');
    top.appendChild(el('span', 'mono', job.id));
    top.appendChild(el('span', `badge ${job.state}`, STATE_LABELS[job.state] || job.state));
    card.appendChild(top);
    const meta = el('div', 'job-meta',
      `принято: ${fmtTime(job.createdAt)}` +
      (job.finishedAt ? ` · завершено: ${fmtTime(job.finishedAt)}` : '') +
      (job.error ? ` · код ошибки: ${job.error.code}` : ''));
    card.appendChild(meta);
    const open = () => { selectedId = job.id; renderDetails(); $('details-card').scrollIntoView({ behavior: 'smooth' }); };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    container.appendChild(card);
  }
}

function renderDetails() {
  const job = jobs.find((j) => j.id === selectedId);
  const card = $('details-card');
  if (!job) { card.hidden = true; return; }
  card.hidden = false;
  $('details-id').textContent = job.id;

  const fields = $('details-fields');
  fields.replaceChildren();
  const rows = [
    ['Состояние', STATE_LABELS[job.state] || job.state],
    ['Принято (createdAt)', fmtTime(job.createdAt)],
    ['Начато (startedAt)', fmtTime(job.startedAt)],
    ['Завершено (finishedAt)', fmtTime(job.finishedAt)],
    ['Файлов / байт', `${job.inputCount} / ${job.inputBytes}`],
  ];
  for (const [k, v] of rows) {
    fields.appendChild(el('dt', null, k));
    fields.appendChild(el('dd', null, v));
  }

  const errBox = $('details-error');
  if (job.error) {
    errBox.hidden = false;
    errBox.replaceChildren(
      el('strong', null, `Ошибка ${job.error.code}: `),
      document.createTextNode(job.error.message || ''),
    );
  } else {
    errBox.hidden = true;
    errBox.replaceChildren();
  }

  const resultsBox = $('details-results');
  resultsBox.replaceChildren();
  const summaryBox = $('details-summary');
  summaryBox.replaceChildren();
  summaryBox.hidden = true;

  if (job.state === 'succeeded' && Array.isArray(job.results)) {
    resultsBox.appendChild(el('h3', null, 'Результаты'));
    for (const r of job.results) {
      const a = el('a', null, `${r.name} (${r.size} Б)`);
      a.href = r.url;
      a.setAttribute('download', r.name);
      resultsBox.appendChild(a);
    }
    const reportResult = job.results.find((r) => r.name === 'report.json' && r.summary);
    if (reportResult) {
      const s = reportResult.summary;
      summaryBox.hidden = false;
      summaryBox.appendChild(el('h3', null, 'Сводка (безопасные агрегаты)'));
      const table = el('table', 'summary-table');
      const head = el('tr');
      for (const h of ['Пользователей', 'Заказов', 'Число заказов на пользователя сохранено']) head.appendChild(el('th', null, h));
      table.appendChild(head);
      const row = el('tr');
      row.appendChild(el('td', null, s.users));
      row.appendChild(el('td', null, s.orders));
      row.appendChild(el('td', null, s.ordersPerUserPreserved ? 'да' : 'НЕТ'));
      table.appendChild(row);
      summaryBox.appendChild(table);
      if (Array.isArray(s.ordersPerUser)) {
        summaryBox.appendChild(el('p', 'hint',
          `Заказов на пользователя (в порядке псевдонимов u0001…): ${s.ordersPerUser.join(', ')}`));
      }
    }
  }
}

async function submitJob(event) {
  event.preventDefault();
  const usersFile = $('file-users').files[0];
  const ordersFile = $('file-orders').files[0];
  const statusLine = $('submit-status');
  if (!usersFile || !ordersFile) {
    statusLine.textContent = 'Выберите оба файла: users.csv и orders.csv.';
    return;
  }
  const form = new FormData();
  form.append('params', '{}');
  // Fixed role order: users.csv first, orders.csv second — regardless of the
  // actual file names chosen by the user.
  form.append('files', usersFile, 'users.csv');
  form.append('files', ordersFile, 'orders.csv');
  $('submit-btn').disabled = true;
  statusLine.textContent = 'Отправка…';
  try {
    const { status, body } = await api('/api/jobs', { method: 'POST', body: form });
    if (status === 202 && body && body.id) {
      statusLine.textContent = `Задание принято: ${body.id} (состояние: ${STATE_LABELS[body.state] || body.state}).`;
      selectedId = body.id;
      $('upload-form').reset();
      await loadJobs();
      renderDetails();
    } else if (status === 413) {
      // Human-readable limit text even when the 413 comes from Nginx as HTML
      // (body is null then) — teacher feedback: the user must see why.
      const detail = body && body.error ? `${body.error.code}: ${body.error.message}` : 'HTTP 413, ответ Nginx';
      statusLine.textContent = `Отклонено: превышен лимит загрузки — не более 10 MiB на файл и 50 MiB суммарно (${detail}).`;
    } else {
      const msg = body && body.error ? `${body.error.code}: ${body.error.message}` : `HTTP ${status}`;
      statusLine.textContent = `Отклонено: ${msg}`;
    }
  } catch {
    statusLine.textContent = 'Сеть недоступна, задание не отправлено.';
  } finally {
    $('submit-btn').disabled = false;
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') loadJobs();
  }, POLL_MS);
}

$('upload-form').addEventListener('submit', submitJob);
$('refresh-btn').addEventListener('click', loadJobs);
$('search').addEventListener('input', renderJobs);

// Deep link: /#job=<id> opens that job's details (also used by UI checks).
const hashMatch = location.hash.match(/^#job=([A-Za-z0-9_-]{1,128})$/);
if (hashMatch) selectedId = hashMatch[1];

loadHealth();
loadJobs(); // history is restored from the API on every page load
startPolling();
