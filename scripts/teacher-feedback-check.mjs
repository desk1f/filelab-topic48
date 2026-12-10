// Targeted pre-submission checks from the teacher's real feedback (2026-12):
//   1) page reload keeps history; all three results downloadable AFTER reload;
//      closing the page right after accept does not cancel the job;
//   2) >10 MiB file through the real browser form -> visible human-readable
//      limit text (API JSON 413);
//   3) >64 MiB body -> Nginx HTML 413 -> the page STILL shows a readable text;
//   4) broken UTF-8 through the browser -> failed/invalid_utf8, visible error,
//      no results; the next correct job succeeds;
//   5) params={"unexpected":...} and params={"date":"30.02.2026"} -> HTTP 400
//      as unknown parameters (topic 48 has no date fields, no calendar logic);
//      params={} passes.
// Real Edge headless + CDP against the deployed stand (default: VM nginx via
// the host forward). Usage: node scripts/teacher-feedback-check.mjs [baseUrl]
import { spawn, execFile } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] || 'http://127.0.0.1:8080';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9224;
const OUT = path.join(ROOT, 'docs', 'evidence', 'teacher-feedback');
const TMP = path.join(ROOT, 'var', 'teacher-feedback');
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });

const USERS = path.join(ROOT, 'kit', 'fixtures', '48', 'users.csv');
const ORDERS = path.join(ROOT, 'kit', 'fixtures', '48', 'orders.csv');

// Test inputs (generated, never committed).
const bigUsers = path.join(TMP, 'big-users-11mib.csv');
writeFileSync(bigUsers, Buffer.alloc(11 * 1024 * 1024, 97)); // 11 MiB > 10 MiB limit
const hugeUsers = path.join(TMP, 'huge-users-65mib.csv');
writeFileSync(hugeUsers, Buffer.alloc(65 * 1024 * 1024, 97)); // 65 MiB > nginx 64m
const badUtf8 = path.join(TMP, 'bad-utf8-users.csv');
writeFileSync(badUtf8, Buffer.concat([
  Buffer.from('uid,email\n10,a@x.test\n20,'),
  Buffer.from([0xff, 0xfe, 0x80]), // guaranteed invalid UTF-8 sequence
  Buffer.from('\n'),
]));

const edge = spawn(EDGE, [
  '--headless', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${path.join(ROOT, 'var', 'edge-profile-tf')}`,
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

async function setInputs(usersFile, ordersFile) {
  const { root } = await send('DOM.getDocument', { depth: 1 });
  const u = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-users' });
  const o = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-orders' });
  await send('DOM.setFileInputFiles', { nodeId: u.nodeId, files: [usersFile] });
  await send('DOM.setFileInputFiles', { nodeId: o.nodeId, files: [ordersFile] });
}

async function submitForm() {
  await evaluate("document.getElementById('upload-form').requestSubmit()");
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

const evidence = { startedAt: new Date().toISOString(), base: BASE, checks: [], jobs: {} };
const check = (name, ok, detail) => {
  evidence.checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

try {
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

  // --- T1: submit, reload, re-open details, download all three results ------
  await setInputs(USERS, ORDERS);
  await submitForm();
  await waitPage("document.getElementById('submit-status').textContent.includes('Задание принято')");
  const id1 = (await evaluate("document.getElementById('submit-status').textContent")).match(/[0-9a-f-]{36}/)?.[0];
  evidence.jobs.reloadDownload = id1;
  const job1 = await waitFinal(id1);
  check('T1a browser job succeeded', job1?.state === 'succeeded', job1?.state);

  // API shape the UI relies on: { jobs: [...] }, state field.
  const shape = await evaluate(`(async () => {
    const r = await fetch('/api/jobs'); const b = await r.json();
    return { status: r.status, hasJobsArray: Array.isArray(b.jobs),
      statesAreStrings: (b.jobs || []).every(j => typeof j.state === 'string'),
      containsOurJob: (b.jobs || []).some(j => j.id === '${id1}') };
  })()`);
  check('T1b GET /api/jobs returns {jobs:[...]} with state', shape.status === 200 && shape.hasJobsArray && shape.statesAreStrings && shape.containsOurJob, JSON.stringify(shape));

  await send('Page.reload', {});
  await waitPage("document.readyState === 'complete'");
  await waitPage(`[...document.querySelectorAll('.job .mono')].some(n => n.textContent === '${id1}')`);
  check('T1c history restored after reload', true);
  await evaluate(`[...document.querySelectorAll('.job')].find(c => c.textContent.includes('${id1}')).click()`);
  await waitPage("!document.getElementById('details-card').hidden");
  await waitPage("document.querySelectorAll('#details-results a').length >= 3");
  const links = await evaluate("[...document.querySelectorAll('#details-results a')].map(a => a.getAttribute('href'))");
  // Real in-browser downloads AFTER reload: fetch each result, check bytes.
  const downloads = await evaluate(`(async () => {
    const out = [];
    for (const href of ${JSON.stringify(links)}) {
      const r = await fetch(href);
      const buf = await r.arrayBuffer();
      out.push({ href, status: r.status, bytes: buf.byteLength });
    }
    return out;
  })()`);
  const sizes = Object.fromEntries(job1.results.map((r) => [`/api/jobs/${id1}/results/${r.name}`, r.size]));
  const dlOk = downloads.length === 3 && downloads.every((d) => d.status === 200 && d.bytes === sizes[d.href]);
  check('T1d all three results downloadable after reload (bytes match manifest)', dlOk, JSON.stringify(downloads));
  await screenshot('tf-reload-details.png');

  // --- T2: closing the page right after accept does not cancel the job ------
  await setInputs(USERS, ORDERS);
  await submitForm();
  await waitPage("document.getElementById('submit-status').textContent.includes('Задание принято')");
  const id2 = (await evaluate("document.getElementById('submit-status').textContent")).match(/[0-9a-f-]{36}/)?.[0];
  evidence.jobs.closePage = id2;
  await send('Page.navigate', { url: 'about:blank' }); // page closed immediately
  const job2 = await waitFinal(id2);
  check('T2 job succeeds after the page was closed right after accept', job2?.state === 'succeeded', `${id2} ${job2?.state}`);

  // --- T3: 11 MiB file through the form -> readable API 413 text ------------
  await send('Page.navigate', { url: `${BASE}/` });
  await waitPage("document.readyState === 'complete' && !!document.getElementById('jobs')");
  await setInputs(bigUsers, ORDERS);
  await submitForm();
  await waitPage("document.getElementById('submit-status').textContent.includes('Отклонено')");
  const t3text = await evaluate("document.getElementById('submit-status').textContent");
  check('T3 11 MiB file rejected with readable limit text',
    t3text.includes('лимит') && t3text.includes('10 MiB') && t3text.includes('file_too_large'), t3text);
  await screenshot('tf-413-api.png');

  // --- T4: 65 MiB body -> Nginx HTML 413 -> still readable text -------------
  await setInputs(hugeUsers, ORDERS);
  await submitForm();
  await waitPage("document.getElementById('submit-status').textContent.includes('Отклонено')", 60000);
  const t4text = await evaluate("document.getElementById('submit-status').textContent");
  check('T4 Nginx HTML 413 shown as readable limit text',
    t4text.includes('лимит') && t4text.includes('Nginx'), t4text);
  await screenshot('tf-413-nginx.png');

  // Service still alive after both oversized uploads.
  const health = await (await fetch(`${BASE}/api/health`)).json();
  check('T4b service healthy after oversized uploads', health.status === 'ok', JSON.stringify(health));

  // --- T5: broken UTF-8 through the browser ---------------------------------
  await setInputs(badUtf8, ORDERS);
  await submitForm();
  await waitPage("document.getElementById('submit-status').textContent.includes('Задание принято')");
  const id5 = (await evaluate("document.getElementById('submit-status').textContent")).match(/[0-9a-f-]{36}/)?.[0];
  evidence.jobs.badUtf8 = id5;
  const job5 = await waitFinal(id5);
  check('T5a broken UTF-8 job failed with invalid_utf8',
    job5?.state === 'failed' && job5?.error?.code === 'invalid_utf8', `${job5?.state} ${job5?.error?.code}`);
  check('T5b failed job has no results', Array.isArray(job5?.results) && job5.results.length === 0, JSON.stringify(job5?.results));
  await waitPage(`[...document.querySelectorAll('.job .mono')].some(n => n.textContent === '${id5}')`);
  await evaluate(`[...document.querySelectorAll('.job')].find(c => c.textContent.includes('${id5}')).click()`);
  await waitPage("!document.getElementById('details-error').hidden");
  const errText = await evaluate("document.getElementById('details-error').textContent");
  const noLinks = await evaluate("document.querySelectorAll('#details-results a').length");
  check('T5c error visible to the user, no result links', errText.includes('invalid_utf8') && noLinks === 0, errText);
  await screenshot('tf-utf8-error.png');

  // Next correct job succeeds (service unaffected).
  await setInputs(USERS, ORDERS);
  await submitForm();
  await waitPage("document.getElementById('submit-status').textContent.includes('Задание принято')");
  const id6 = (await evaluate("document.getElementById('submit-status').textContent")).match(/[0-9a-f-]{36}/)?.[0];
  evidence.jobs.afterBadUtf8 = id6;
  const job6 = await waitFinal(id6);
  check('T5d next correct job succeeded', job6?.state === 'succeeded', job6?.state);

  // --- T6: unknown params and the "30 February" date string -----------------
  const paramProbe = await evaluate(`(async () => {
    const users = new File(['uid,email\\n10,a@x.test\\n20,b@x.test\\n'], 'users.csv', { type: 'text/csv' });
    const orders = new File(['oid,uid,item\\nO1,10,x\\nO2,10,y\\nO3,20,z\\n'], 'orders.csv', { type: 'text/csv' });
    const out = [];
    for (const p of ['{"unexpected":"value"}', '{"date":"30.02.2026"}', '{}']) {
      const fd = new FormData();
      fd.append('params', p);
      fd.append('files', users, 'users.csv');
      fd.append('files', orders, 'orders.csv');
      const r = await fetch('/api/jobs', { method: 'POST', body: fd });
      const b = await r.json().catch(() => null);
      out.push({ params: p, status: r.status, code: b && b.error ? b.error.code : null, id: b && b.id ? b.id : null });
    }
    return out;
  })()`);
  const [pUnk, pDate, pEmpty] = paramProbe;
  check('T6a params={"unexpected":...} -> 400 invalid_params', pUnk.status === 400 && pUnk.code === 'invalid_params', JSON.stringify(pUnk));
  check('T6b params={"date":"30.02.2026"} -> 400 as UNKNOWN PARAM (no calendar logic in topic 48)', pDate.status === 400 && pDate.code === 'invalid_params', JSON.stringify(pDate));
  check('T6c params={} accepted', pEmpty.status === 202 && !!pEmpty.id, JSON.stringify(pEmpty));
  if (pEmpty.id) {
    evidence.jobs.emptyParams = pEmpty.id;
    const j = await waitFinal(pEmpty.id);
    check('T6d empty-params job succeeded', j?.state === 'succeeded', j?.state);
  }

  // --- T7 (VM only): staging cleaned, journal has no personal data ----------
  if (BASE.includes(':8080')) {
    const sshArgs = ['-i', path.join(ROOT, 'vm', 'keys', 'filelab_ed25519'), '-p', '2222',
      '-o', 'StrictHostKeyChecking=accept-new', 'ops@127.0.0.1'];
    const cmd = [
      'echo "== staging files =="; sudo find /var/lib/filelab/tmp -type f 2>/dev/null | wc -l;',
      'echo "== staging dirs =="; sudo find /var/lib/filelab/tmp -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l;',
      `echo "== journal for ${id5} =="; sudo journalctl -u filelab-worker -u filelab-api --no-pager | grep '${id5}' | tail -n 12;`,
      'echo "== personal-data scan (expect 0) =="; sudo journalctl -u filelab-worker -u filelab-api --no-pager | grep -c "a@x.test" || true;',
    ].join(' ');
    const { stdout } = await execFileAsync('ssh', [...sshArgs, cmd], { timeout: 60000 });
    writeFileSync(path.join(OUT, 'tf-vm-staging-journal.txt'), stdout);
    const stagingFiles = Number(stdout.match(/== staging files ==\n(\d+)/)?.[1]);
    const stagingDirs = Number(stdout.match(/== staging dirs ==\n(\d+)/)?.[1]);
    const pdn = Number(stdout.match(/== personal-data scan \(expect 0\) ==\n(\d+)/)?.[1]);
    check('T7a upload staging cleaned on VM', stagingFiles === 0 && stagingDirs === 0, `files=${stagingFiles} dirs=${stagingDirs}`);
    check('T7b journal contains no input personal data', pdn === 0, `matches=${pdn}`);
    console.log(stdout);
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.outcome = process.exitCode ? 'failed' : 'passed';
  writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(`evidence: ${path.join(OUT, 'report.json')}`);
} catch (err) {
  console.error('teacher-feedback check error:', err.message);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  edge.kill();
}
