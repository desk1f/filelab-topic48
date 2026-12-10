// Targeted check of the teacher's remark (2026-12-10): an empty params field
// must be rejected by the SERVER with HTTP 400. Verifies against the deployed
// stand (default: VM nginx via the host forward):
//   E1) real fixture files over real HTTP multipart: params="" / "   " / "\t\n"
//       -> 400 invalid_params_json;
//   E2) malformed JSON and wrong JSON types -> 400, no silent defaults;
//   E3) the rejected requests create no job (API listing unchanged; on the VM
//       also direct SQLite COUNT and empty staging);
//   E4) absent params field -> 202 -> succeeded (documented assumption);
//   E5) real browser form: server 400 is shown as a readable error, no false
//       acceptance, no phantom job card, the form keeps the chosen files;
//   E6) the next correct job succeeds; all three artifacts download with
//       bytes matching the manifest.
// Real Edge headless + CDP. Usage: node scripts/empty-params-check.mjs [baseUrl]
import { spawn, execFile } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] || 'http://127.0.0.1:8080';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9225;
const OUT = path.join(ROOT, 'docs', 'evidence', 'empty-params');
mkdirSync(OUT, { recursive: true });

const USERS = path.join(ROOT, 'kit', 'fixtures', '48', 'users.csv');
const ORDERS = path.join(ROOT, 'kit', 'fixtures', '48', 'orders.csv');
const usersBytes = readFileSync(USERS);
const ordersBytes = readFileSync(ORDERS);

// Real multipart POST with the real fixture files (node:fetch FormData).
async function postMultipart(params, omit = false) {
  const form = new FormData();
  if (!omit) form.append('params', params);
  form.append('files', new Blob([usersBytes]), 'users.csv');
  form.append('files', new Blob([ordersBytes]), 'orders.csv');
  const res = await fetch(`${BASE}/api/jobs`, { method: 'POST', body: form });
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body };
}

async function jobCount() {
  return (await (await fetch(`${BASE}/api/jobs`)).json()).jobs.length;
}

async function waitFinal(id, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let job = null;
  while (Date.now() < deadline) {
    job = await (await fetch(`${BASE}/api/jobs/${id}`)).json();
    if (job.state === 'succeeded' || job.state === 'failed') return job;
    await delay(300);
  }
  return job;
}

const edge = spawn(EDGE, [
  '--headless', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${path.join(ROOT, 'var', 'edge-profile-ep')}`,
  '--window-size=1280,1700',
  'about:blank',
], { stdio: 'ignore' });

let ws;
let nextId = 1;
const pending = new Map();

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(`page eval failed: ${JSON.stringify(exceptionDetails)}`);
  return result.value;
}

async function waitPage(predicateExpr, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(predicateExpr)) return;
    await delay(200);
  }
  throw new Error(`page condition never became true: ${predicateExpr}`);
}

async function screenshot(name) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, name), Buffer.from(shot.data, 'base64'));
}

async function setInputs() {
  const { root } = await send('DOM.getDocument', { depth: 1 });
  const u = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-users' });
  const o = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-orders' });
  await send('DOM.setFileInputFiles', { nodeId: u.nodeId, files: [USERS] });
  await send('DOM.setFileInputFiles', { nodeId: o.nodeId, files: [ORDERS] });
}

const evidence = { startedAt: new Date().toISOString(), base: BASE, checks: [], jobs: {} };
const check = (name, ok, detail) => {
  evidence.checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

try {
  // --- E1/E2: server-side validation over real HTTP multipart ---------------
  const countBefore = await jobCount();
  const probes = [];
  for (const p of ['', '   ', '\t\n ']) {
    const r = await postMultipart(p);
    probes.push({ params: JSON.stringify(p), ...r });
    check(`E1 params=${JSON.stringify(p)} -> 400 invalid_params_json`,
      r.status === 400 && r.body?.error?.code === 'invalid_params_json', JSON.stringify(r.body));
  }
  for (const p of ['{oops', 'null', '42', '"text"', '[]', '{"x":1}']) {
    const r = await postMultipart(p);
    probes.push({ params: p, status: r.status, code: r.body?.error?.code ?? null });
    check(`E2 params=${p} -> 400`,
      r.status === 400 && ['invalid_params_json', 'invalid_params'].includes(r.body?.error?.code),
      JSON.stringify(r.body));
  }
  evidence.probes = probes;

  // --- E3: no job created by the rejected requests ---------------------------
  const countAfter = await jobCount();
  check('E3a API job listing unchanged after all rejected requests', countAfter === countBefore,
    `before=${countBefore} after=${countAfter}`);

  // --- E4: absent field is the documented {} default -> succeeded ------------
  const absent = await postMultipart(null, true);
  check('E4a absent params field -> 202 (documented assumption)', absent.status === 202 && !!absent.body?.id,
    JSON.stringify(absent.body));
  if (absent.body?.id) {
    evidence.jobs.absentParams = absent.body.id;
    const j = await waitFinal(absent.body.id);
    check('E4b absent-params job succeeded', j?.state === 'succeeded', j?.state);
  }

  // --- Browser part -----------------------------------------------------------
  let targets = null;
  for (let i = 0; i < 50 && !targets; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); }
    catch { await delay(200); }
  }
  if (!targets) throw new Error('Edge DevTools endpoint never came up');
  const page = targets.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  await send('Page.enable');
  await send('DOM.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: `${BASE}/` });
  await waitPage("document.readyState === 'complete' && !!document.getElementById('jobs')");
  await waitPage("document.getElementById('health').textContent.includes('ok')");

  // --- E5: the real form meets a real server 400 ------------------------------
  // The UI itself always sends params={}; to exercise its 400 handling the
  // outgoing FormData params value is replaced in the page before the real
  // fetch — the server response is a genuine HTTP 400, not a mock.
  await setInputs();
  const cardsBefore = await evaluate("document.querySelectorAll('.job').length");
  await evaluate(`(() => {
    window.__origFetch = window.fetch;
    window.__forceParams = '';
    window.fetch = function (input, init) {
      if (init && init.method === 'POST' && init.body instanceof FormData && String(input).includes('/api/jobs')) {
        const fd = new FormData();
        for (const [k, v] of init.body.entries()) fd.append(k, k === 'params' ? window.__forceParams : v);
        init = Object.assign({}, init, { body: fd });
      }
      return window.__origFetch(input, init);
    };
  })()`);
  for (const [label, value] of [['empty string', ''], ['whitespace', '   ']]) {
    await evaluate(`window.__forceParams = ${JSON.stringify(value)}`);
    await evaluate("document.getElementById('upload-form').requestSubmit()");
    await waitPage("document.getElementById('submit-status').textContent.includes('Отклонено')");
    const text = await evaluate("document.getElementById('submit-status').textContent");
    check(`E5a UI shows readable rejection (${label})`,
      text.includes('Отклонено') && text.includes('invalid_params_json') && !text.includes('принято'), text);
    await delay(3000); // let the polling refresh run: no phantom job may appear
    const cardsNow = await evaluate("document.querySelectorAll('.job').length");
    const keptFiles = await evaluate("!!document.getElementById('file-users').files[0] && !!document.getElementById('file-orders').files[0]");
    check(`E5b no phantom job card, form keeps files (${label})`,
      cardsNow === cardsBefore && keptFiles, `cards=${cardsNow} keptFiles=${keptFiles}`);
  }
  await screenshot('ep-ui-error.png');
  await evaluate("window.fetch = window.__origFetch");

  // --- E6: the next correct job succeeds; artifacts download ------------------
  await evaluate("document.getElementById('upload-form').requestSubmit()");
  await waitPage("document.getElementById('submit-status').textContent.includes('Задание принято')");
  const okText = await evaluate("document.getElementById('submit-status').textContent");
  const okId = okText.match(/[0-9a-f-]{36}/)?.[0];
  evidence.jobs.correctAfterError = okId;
  check('E6a correct submit accepted after the errors', !!okId, okText);
  const okJob = await waitFinal(okId);
  check('E6b correct job succeeded', okJob?.state === 'succeeded', okJob?.state);
  await waitPage(`[...document.querySelectorAll('.job .mono')].some(n => n.textContent === '${okId}')`);
  await evaluate(`[...document.querySelectorAll('.job')].find(c => c.textContent.includes('${okId}')).click()`);
  await waitPage("document.querySelectorAll('#details-results a').length >= 3");
  const links = await evaluate("[...document.querySelectorAll('#details-results a')].map(a => a.getAttribute('href'))");
  const downloads = await evaluate(`(async () => {
    const out = [];
    for (const href of ${JSON.stringify(links)}) {
      const r = await fetch(href);
      const buf = await r.arrayBuffer();
      out.push({ href, status: r.status, bytes: buf.byteLength });
    }
    return out;
  })()`);
  const sizes = Object.fromEntries(okJob.results.map((r) => [`/api/jobs/${okId}/results/${r.name}`, r.size]));
  const dlOk = downloads.length === 3 && downloads.every((d) => d.status === 200 && d.bytes === sizes[d.href]);
  check('E6c all three artifacts downloadable, bytes match manifest', dlOk, JSON.stringify(downloads));
  await screenshot('ep-ui-success.png');

  // --- E3b (VM only): direct SQLite count and staging via SSH -----------------
  if (BASE.includes(':8080')) {
    const sshArgs = ['-i', path.join(ROOT, 'vm', 'keys', 'filelab_ed25519'), '-p', '2222',
      '-o', 'StrictHostKeyChecking=accept-new', 'ops@127.0.0.1'];
    const cmd = [
      'echo "== staging files =="; sudo find /var/lib/filelab/tmp -type f 2>/dev/null | wc -l;',
      'echo "== staging dirs =="; sudo find /var/lib/filelab/tmp -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l;',
      'echo "== sqlite rows =="; sudo /usr/local/bin/node -e "const{DatabaseSync}=require(\'node:sqlite\');const db=new DatabaseSync(\'/var/lib/filelab/filelab.sqlite\',{readOnly:true});console.log(db.prepare(\'SELECT COUNT(*) n FROM jobs\').get().n);db.close();" 2>/dev/null;',
    ].join(' ');
    const { stdout } = await execFileAsync('ssh', [...sshArgs, cmd], { timeout: 60000 });
    writeFileSync(path.join(OUT, 'ep-vm-staging-sqlite.txt'), stdout);
    const stagingFiles = Number(stdout.match(/== staging files ==\n(\d+)/)?.[1]);
    const stagingDirs = Number(stdout.match(/== staging dirs ==\n(\d+)/)?.[1]);
    const sqliteRows = Number(stdout.match(/== sqlite rows ==\n(\d+)/)?.[1]);
    const apiCount = await jobCount();
    check('E3c VM staging empty after rejected uploads', stagingFiles === 0 && stagingDirs === 0,
      `files=${stagingFiles} dirs=${stagingDirs}`);
    check('E3d VM SQLite row count equals API listing (no hidden/rejected rows)',
      Number.isInteger(sqliteRows) && sqliteRows === apiCount, `sqlite=${sqliteRows} api=${apiCount}`);
    console.log(stdout);
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.outcome = process.exitCode ? 'failed' : 'passed';
  writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(`evidence: ${path.join(OUT, 'report.json')}`);
} catch (err) {
  console.error('empty-params check error:', err.message);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  edge.kill();
}