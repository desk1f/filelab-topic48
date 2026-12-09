// Real-browser UI check via Edge headless + Chrome DevTools Protocol.
// Not part of npm test (requires Edge on Windows). Run while the local API and
// worker are up:  node scripts/ui-browser-check.mjs [baseUrl]
// Verifies: file inputs accept the fixtures, the form submits a real job,
// the details panel shows results, and history survives a page reload.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9223;
const OUT = path.join(ROOT, 'docs', 'evidence', 'ui');
mkdirSync(OUT, { recursive: true });

const edge = spawn(EDGE, [
  '--headless', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${path.join(ROOT, 'var', 'edge-profile')}`,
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

async function waitPage(predicateExpr, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(predicateExpr)) return;
    await delay(200);
  }
  throw new Error(`page condition never became true: ${predicateExpr}`);
}

const evidence = { startedAt: new Date().toISOString(), base: BASE, checks: [] };
const check = (name, ok, detail) => {
  evidence.checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

try {
  // Wait for the DevTools endpoint.
  let targets = null;
  for (let i = 0; i < 50 && !targets; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    } catch { await delay(200); }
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
  check('page loads and health line shows ok', true);

  // Put real fixture files into the two role inputs.
  const { root } = await send('DOM.getDocument', { depth: 1 });
  const usersInput = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-users' });
  const ordersInput = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-orders' });
  await send('DOM.setFileInputFiles', {
    nodeId: usersInput.nodeId,
    files: [path.join(ROOT, 'kit', 'fixtures', '48', 'users.csv')],
  });
  await send('DOM.setFileInputFiles', {
    nodeId: ordersInput.nodeId,
    files: [path.join(ROOT, 'kit', 'fixtures', '48', 'orders.csv')],
  });
  const chosen = await evaluate("[document.getElementById('file-users').files[0]?.name, document.getElementById('file-orders').files[0]?.name]");
  check('both role inputs hold files', chosen[0] === 'users.csv' && chosen[1] === 'orders.csv', JSON.stringify(chosen));

  // Submit through the real form handler.
  await evaluate("document.getElementById('upload-form').requestSubmit()");
  await waitPage("document.getElementById('submit-status').textContent.includes('Задание принято')");
  const statusText = await evaluate("document.getElementById('submit-status').textContent");
  const jobId = statusText.match(/[0-9a-f-]{36}/)?.[0];
  check('form submit accepted, ID shown', !!jobId, statusText);

  // Wait for the job to finish, then open its details by clicking the card.
  const deadline = Date.now() + 30000;
  let job = null;
  while (Date.now() < deadline) {
    job = await (await fetch(`${BASE}/api/jobs/${jobId}`)).json();
    if (job.state === 'succeeded' || job.state === 'failed') break;
    await delay(300);
  }
  check('browser-submitted job succeeded', job?.state === 'succeeded', job?.state);
  await waitPage(`[...document.querySelectorAll('.job .mono')].some(n => n.textContent === '${jobId}')`);
  await evaluate(`[...document.querySelectorAll('.job')].find(c => c.textContent.includes('${jobId}')).click()`);
  await waitPage("!document.getElementById('details-card').hidden");
  // The UI cache refreshes by polling; wait until the succeeded state and its
  // result links are rendered in the details panel.
  await waitPage("document.querySelectorAll('#details-results a').length >= 3");
  const details = await evaluate("document.getElementById('details-card').innerText");
  check('details show summary and result links',
    details.includes('Сводка') && details.includes('users-anon.csv') && details.includes('orders-anon.csv') && details.includes('report.json'));
  const links = await evaluate("[...document.querySelectorAll('#details-results a')].map(a => a.getAttribute('href'))");
  check('result links point at this job', links.every((h) => h.startsWith(`/api/jobs/${jobId}/results/`)), JSON.stringify(links));

  // Reload: history and details must come back from the API, not browser memory.
  await send('Page.reload', {});
  await waitPage("document.readyState === 'complete'");
  await waitPage(`[...document.querySelectorAll('.job .mono')].some(n => n.textContent === '${jobId}')`);
  const countAfterReload = await evaluate("document.querySelectorAll('.job').length");
  check('history restored after reload', countAfterReload >= 1, `${countAfterReload} jobs rendered`);

  // Search filter.
  await evaluate("const s = document.getElementById('search'); s.value = 'failed'; s.dispatchEvent(new Event('input'));");
  const filtered = await evaluate("[...document.querySelectorAll('.job .badge')].map(b => b.textContent)");
  check('search filters by state', filtered.length >= 1 && filtered.every((t) => t === 'ошибка'), JSON.stringify(filtered));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, 'ui-after-browser-flow.png'), Buffer.from(shot.data, 'base64'));
  evidence.jobId = jobId;
  evidence.finishedAt = new Date().toISOString();
  evidence.outcome = process.exitCode ? 'failed' : 'passed';
  writeFileSync(path.join(OUT, 'ui-browser-check.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(`evidence: ${path.join(OUT, 'ui-browser-check.json')}`);
} catch (err) {
  console.error('UI browser check error:', err.message);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  edge.kill();
}
