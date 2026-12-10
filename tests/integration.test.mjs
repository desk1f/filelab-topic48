// Integration tests: real API + worker processes over HTTP with a temporary
// DATA_DIR. Run: npm test  (node:test runs top-level tests sequentially).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parse } from 'csv-parse/sync';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(ROOT, 'kit');
const fx = (name) => readFileSync(path.join(KIT, 'fixtures', '48', name));
const expectedFacts = JSON.parse(readFileSync(path.join(KIT, 'cases', '48', 'expected.json'), 'utf8')).facts;
const USERS = fx('users.csv');
const ORDERS = fx('orders.csv');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function startProc(script, env) {
  const proc = spawn(process.execPath, [path.join(ROOT, script)], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: 'test', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = [];
  let stderr = '';
  proc.stdout.on('data', (d) => {
    for (const line of d.toString('utf8').split('\n')) if (line.trim()) lines.push(line);
  });
  proc.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
  const exited = new Promise((resolve) => proc.on('exit', (code, signal) => resolve({ code, signal })));
  return { proc, lines, stderr: () => stderr, exited };
}

async function waitApi(base, api) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (api.proc.exitCode !== null) throw new Error(`API exited early: ${api.stderr()}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return await res.json();
    } catch { /* not up yet */ }
    await delay(100);
  }
  throw new Error(`API did not start: ${api.stderr()}`);
}

async function waitWorkerLine(worker, event) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (worker.lines.some((l) => l.includes(`"event":"${event}"`))) return;
    if (worker.proc.exitCode !== null) throw new Error(`worker exited early: ${worker.stderr()}`);
    await delay(100);
  }
  throw new Error(`worker never logged ${event}: ${worker.stderr()}`);
}

async function stopProc(p, signal = 'SIGTERM') {
  if (p.proc.exitCode !== null || p.proc.signalCode !== null) return;
  p.proc.kill(signal);
  const timer = setTimeout(() => { try { p.proc.kill('SIGKILL'); } catch { /* gone */ } }, 8000);
  await p.exited;
  clearTimeout(timer);
}

async function makeHarness({ workerEnv = {}, apiEnv = {}, withWorker = true } = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'filelab-test-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let api = startProc('server.mjs', { DATA_DIR: dataDir, HOST: '127.0.0.1', PORT: String(port), ...apiEnv });
  const health = await waitApi(base, api);
  let worker = null;
  if (withWorker) {
    worker = startProc('worker.mjs', { DATA_DIR: dataDir, ...workerEnv });
    await waitWorkerLine(worker, 'worker_started');
  }
  return {
    dataDir, base, api, worker, health,
    async restartApi() {
      await stopProc(api);
      api = startProc('server.mjs', { DATA_DIR: dataDir, HOST: '127.0.0.1', PORT: String(port), ...apiEnv });
      await waitApi(base, api);
      this.api = api;
    },
    async startWorker(env = workerEnv) {
      worker = startProc('worker.mjs', { DATA_DIR: dataDir, ...env });
      await waitWorkerLine(worker, 'worker_started');
      this.worker = worker;
    },
    async cleanup() {
      await Promise.all([stopProc(api), worker ? stopProc(worker) : Promise.resolve()]);
      // Give orphaned runners a moment, then remove the temp tree.
      await delay(200);
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* Windows file locks */ }
    },
  };
}

async function postJob(base, files, params = '{}', omitParams = false) {
  const form = new FormData();
  if (!omitParams) form.append('params', params);
  for (const f of files) form.append('files', new Blob([f.content]), f.name);
  const res = await fetch(`${base}/api/jobs`, { method: 'POST', body: form });
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body };
}

const goodFiles = [
  { name: 'users.csv', content: USERS },
  { name: 'orders.csv', content: ORDERS },
];

async function getJob(base, id) {
  const res = await fetch(`${base}/api/jobs/${id}`);
  return { status: res.status, body: await res.json() };
}

async function waitState(base, id, states, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const { body } = await getJob(base, id);
    last = body;
    if (states.includes(body.state)) return body;
    await delay(100);
  }
  throw new Error(`job ${id} never reached ${states}: ${JSON.stringify(last)}`);
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

test('API + worker: health, main case, semantic artifacts, listing, downloads', async () => {
  const h = await makeHarness();
  try {
    assert.equal(h.health.status, 'ok');
    assert.equal(h.health.topic, '48');
    assert.equal(typeof h.health.version, 'string');
    assert.ok(h.health.version.length > 0);
    assert.equal(h.health.version, readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim());

    const { status, body } = await postJob(h.base, goodFiles);
    assert.equal(status, 202);
    assert.match(body.id, /^[A-Za-z0-9_-]{1,128}$/);
    assert.ok(['queued', 'running', 'succeeded'].includes(body.state));

    const job = await waitState(h.base, body.id, ['succeeded']);
    assert.equal(job.error, null);
    assert.ok(Date.parse(job.createdAt) <= Date.parse(job.startedAt));
    assert.ok(Date.parse(job.startedAt) <= Date.parse(job.finishedAt));
    assert.ok(job.createdAt.endsWith('Z') && job.startedAt.endsWith('Z') && job.finishedAt.endsWith('Z'));
    assert.deepEqual(job.results.map((r) => r.name), ['users-anon.csv', 'orders-anon.csv', 'report.json']);

    // Independent semantic review of the downloaded artifacts.
    const downloaded = {};
    for (const r of job.results) {
      assert.ok(r.url.startsWith(`/api/jobs/${job.id}/results/`));
      assert.ok(Number.isSafeInteger(r.size) && r.size > 0);
      const res = await fetch(h.base + r.url);
      assert.equal(res.status, 200);
      const data = Buffer.from(await res.arrayBuffer());
      assert.equal(data.length, r.size);
      downloaded[r.name] = data;
    }
    assert.equal(downloaded['users-anon.csv'].toString('utf8'), 'uid,email\nu0001,REDACTED\nu0002,REDACTED\n');
    assert.equal(downloaded['orders-anon.csv'].toString('utf8'), 'oid,uid,item\nO1,u0001,x\nO2,u0001,y\nO3,u0002,z\n');
    const usersRows = parse(downloaded['users-anon.csv'].toString('utf8')).slice(1);
    const ordersRows = parse(downloaded['orders-anon.csv'].toString('utf8')).slice(1);
    assert.deepEqual(usersRows.map((r) => r[0]), expectedFacts.userIds);
    assert.deepEqual(usersRows.map((r) => r[1]), expectedFacts.emails);
    assert.deepEqual(ordersRows.map((r) => r[1]), expectedFacts.orderUserIds);
    const report = JSON.parse(downloaded['report.json'].toString('utf8'));
    assert.deepEqual(report.ordersPerUser, expectedFacts.ordersPerUser);
    assert.equal(report.users, 2);
    assert.equal(report.orders, 3);
    // No mapping / original emails / original uids anywhere public.
    const allPublic = Object.values(downloaded).map((b) => b.toString('utf8')).join('\n') + JSON.stringify(job);
    for (const secret of ['one@example.test', 'two@example.test', 'mapping']) {
      assert.ok(!allPublic.includes(secret), `public leak: ${secret}`);
    }
    const reportResult = job.results.find((r) => r.name === 'report.json');
    assert.equal(reportResult.summary.users, 2);
    assert.equal(reportResult.summary.ordersPerUserPreserved, true);

    // Rerun of identical inputs over HTTP gives identical artifact bytes.
    const second = await postJob(h.base, goodFiles);
    const job2 = await waitState(h.base, second.body.id, ['succeeded']);
    for (const r of job2.results) {
      const data = Buffer.from(await (await fetch(h.base + r.url)).arrayBuffer());
      assert.deepEqual(data, downloaded[r.name]);
    }

    const listing = await (await fetch(`${h.base}/api/jobs`)).json();
    assert.ok(Array.isArray(listing.jobs));
    assert.ok(listing.jobs.length >= 2 && listing.jobs.length <= 100);
    const times = listing.jobs.map((j) => Date.parse(j.createdAt));
    assert.deepEqual(times, [...times].sort((a, b) => a - b)); // acceptance order
  } finally { await h.cleanup(); }
});

test('API: validation, limits and traversal defenses', async () => {
  const h = await makeHarness();
  try {
    // Bad params.
    assert.equal((await postJob(h.base, goodFiles, '{oops')).status, 400);
    assert.equal((await postJob(h.base, goodFiles, '{"x":1}')).status, 400);
    assert.equal((await postJob(h.base, goodFiles, '[]')).status, 400);
    // Wrong file counts for topic 48.
    assert.equal((await postJob(h.base, [goodFiles[0]])).status, 400);
    assert.equal((await postJob(h.base, [...goodFiles, { name: 'extra.csv', content: Buffer.from('x\n') }])).status, 400);
    assert.equal((await postJob(h.base, [])).status, 400);
    // Per-file limit: 11 MiB > 10 MiB.
    const big = Buffer.alloc(11 * 1024 * 1024, 0x61);
    const bigRes = await postJob(h.base, [{ name: 'users.csv', content: big }, goodFiles[1]]);
    assert.equal(bigRes.status, 413);
    // Total limit: 6 x 9 MiB = 54 MiB > 50 MiB (each file within its own limit).
    const nine = Buffer.alloc(9 * 1024 * 1024, 0x61);
    const many = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.csv`, content: nine }));
    assert.equal((await postJob(h.base, many)).status, 413);
    // File-count limit: 11 files.
    const eleven = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.csv`, content: Buffer.from('uid,email\n') }));
    assert.equal((await postJob(h.base, eleven)).status, 413);

    // A failing job: unknown uid reference.
    const bad = await postJob(h.base, [
      { name: 'users.csv', content: USERS },
      { name: 'orders.csv', content: Buffer.from('oid,uid,item\nO1,10,x\nO2,999,y\n') },
    ]);
    assert.equal(bad.status, 202);
    const failed = await waitState(h.base, bad.body.id, ['failed']);
    assert.equal(failed.error.code, 'unknown_user');
    assert.deepEqual(failed.results, []);
    assert.ok(failed.finishedAt);
    assert.ok(!failed.error.message.includes('999'));
    // Results of a failed job are not published.
    assert.equal((await fetch(`${h.base}/api/jobs/${failed.id}/results/report.json`)).status, 404);

    // Traversal and unknown names. Raw HTTP paths: fetch() would normalize
    // dot segments on the client before the server ever sees them.
    const ok = await postJob(h.base, goodFiles);
    const good = await waitState(h.base, ok.body.id, ['succeeded']);
    const rawStatus = (rawPath) => new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port: new URL(h.base).port, path: rawPath }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
    });
    for (const name of ['..%2fmeta.json', '..%2f..%2ffilelab.sqlite', 'meta.json', 'nope.csv']) {
      assert.equal(await rawStatus(`/api/jobs/${good.id}/results/${name}`), 404, `traversal ${name} must 404`);
    }
    assert.equal(await rawStatus(`/api/jobs/${good.id}/results/../meta.json`), 404);
    assert.equal(await rawStatus(`/api/jobs/${good.id}/results/..%2finput%2f0001.bin`), 404);
    assert.equal((await fetch(`${h.base}/api/jobs/does-not-exist`)).status, 404);
    assert.equal((await fetch(`${h.base}/api/jobs/${good.id}/results/`)).status, 404);
    // Input files are never served.
    assert.equal((await fetch(`${h.base}/api/jobs/${good.id}/input/0001.bin`)).status, 404);
  } finally { await h.cleanup(); }
});

// Teacher feedback (2026-12-10): an empty params field must be rejected by the
// SERVER with HTTP 400 — never silently treated as the documented absent-field
// default {}. Real fixture files over real HTTP multipart; after every 400 the
// SQLite row count, job directories, staging and the worker must be untouched.
test('empty/whitespace params: 400, no SQLite row, no staging, worker idle', async () => {
  const h = await makeHarness();
  try {
    // Direct read-only count of the SQLite table itself (not only the API view).
    const sqliteCount = () => {
      const db = new DatabaseSync(path.join(h.dataDir, 'filelab.sqlite'), { readOnly: true });
      try { return db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n; } finally { db.close(); }
    };
    const tmpEntries = () => (existsSync(path.join(h.dataDir, 'tmp')) ? readdirSync(path.join(h.dataDir, 'tmp')) : []);
    const jobDirs = () => (existsSync(path.join(h.dataDir, 'jobs')) ? readdirSync(path.join(h.dataDir, 'jobs')) : []);
    const workerStarted = () => h.worker.lines.filter((l) => l.includes('"event":"job_started"')).length;
    assert.equal(sqliteCount(), 0);

    // Empty string and whitespace-only values: HTTP 400 from the server.
    for (const bad of ['', '   ', '\t\n ']) {
      const res = await postJob(h.base, goodFiles, bad);
      assert.equal(res.status, 400, `params=${JSON.stringify(bad)} must be 400`);
      assert.equal(res.body.error.code, 'invalid_params_json');
    }
    // Malformed JSON and wrong JSON types are still rejected, no silent defaults.
    for (const bad of ['{oops', 'null', '42', '"text"', '[]', '{"x":1}']) {
      const res = await postJob(h.base, goodFiles, bad);
      assert.equal(res.status, 400, `params=${bad} must be 400`);
      assert.ok(['invalid_params_json', 'invalid_params'].includes(res.body.error.code));
    }

    // Nothing was created: no SQLite row, no job directory, no staging leftovers.
    assert.equal(sqliteCount(), 0);
    assert.deepEqual(jobDirs(), []);
    assert.deepEqual(tmpEntries(), []);
    // The worker never received a job; the API never logged an acceptance.
    assert.equal(workerStarted(), 0);
    assert.ok(!h.api.lines.some((l) => l.includes('"event":"job_accepted"')));
    assert.deepEqual((await (await fetch(`${h.base}/api/jobs`)).json()).jobs, []);

    // The documented absent-field assumption still holds: no params -> {}.
    const absent = await postJob(h.base, goodFiles, '{}', true);
    assert.equal(absent.status, 202);
    const doneAbsent = await waitState(h.base, absent.body.id, ['succeeded']);
    assert.equal(doneAbsent.error, null);

    // A correct explicit {} request still succeeds end-to-end.
    const ok = await postJob(h.base, goodFiles, '{}');
    assert.equal(ok.status, 202);
    const done = await waitState(h.base, ok.body.id, ['succeeded']);
    assert.deepEqual(done.results.map((r) => r.name), ['users-anon.csv', 'orders-anon.csv', 'report.json']);
    assert.equal(sqliteCount(), 2);
    assert.deepEqual(tmpEntries(), []);
    // Exactly the two accepted jobs reached the worker — none of the rejected ones.
    assert.equal(workerStarted(), 2);
  } finally { await h.cleanup(); }
});

test('worker stop: API keeps accepting and showing the queue; start resumes it', async () => {
  const h = await makeHarness();
  try {
    await stopProc(h.worker);
    const { status, body } = await postJob(h.base, goodFiles);
    assert.equal(status, 202);
    await delay(700);
    const queued = await getJob(h.base, body.id);
    assert.equal(queued.body.state, 'queued');
    assert.equal(queued.body.startedAt, null);
    assert.equal(queued.body.finishedAt, null);
    assert.equal(queued.body.error, null);
    assert.deepEqual(queued.body.results, []);
    const listing = await (await fetch(`${h.base}/api/jobs`)).json();
    assert.ok(listing.jobs.some((j) => j.id === body.id && j.state === 'queued'));
    await h.startWorker();
    const done = await waitState(h.base, body.id, ['succeeded']);
    assert.equal(done.error, null);
  } finally { await h.cleanup(); }
});

test('API restart does not interrupt a running worker job; history persists', async () => {
  const h = await makeHarness({ workerEnv: { TEST_JOB_DELAY_MS: '2500' } });
  try {
    const { body } = await postJob(h.base, goodFiles);
    await waitState(h.base, body.id, ['running']);
    await h.restartApi(); // only the API goes down
    const stillRunning = await getJob(h.base, body.id);
    assert.ok(['running', 'succeeded'].includes(stillRunning.body.state));
    assert.notEqual(stillRunning.body.state, 'failed');
    const done = await waitState(h.base, body.id, ['succeeded']);
    assert.equal(done.error, null);
    // History survives the API restart (SQLite, not browser memory).
    const listing = await (await fetch(`${h.base}/api/jobs`)).json();
    assert.ok(listing.jobs.some((j) => j.id === body.id && j.state === 'succeeded'));
  } finally { await h.cleanup(); }
});

test('worker crash: running -> failed/interrupted after child confirmed dead; queue resumes', async () => {
  const h = await makeHarness({ workerEnv: { TEST_JOB_DELAY_MS: '4000', MAX_CONCURRENT_JOBS: '1' } });
  try {
    const j1 = await postJob(h.base, goodFiles);
    const j2 = await postJob(h.base, goodFiles);
    const running = await waitState(h.base, j1.body.id, ['running']);
    assert.equal(running.state, 'running'); // running was really observed
    const queued2 = await getJob(h.base, j2.body.id);
    assert.equal(queued2.body.state, 'queued');
    // Find the orphan child's PID from the coordinator log.
    const startedLine = h.worker.lines.find((l) => l.includes('"event":"job_started"') && l.includes(j1.body.id));
    const childPid = JSON.parse(startedLine).childPid;
    assert.ok(pidAlive(childPid));
    await stopProc(h.worker, 'SIGKILL'); // crash: children may be orphaned
    await delay(300);
    // Forked Node children usually die with the parent (IPC channel closure;
    // under systemd also the control-group kill). Whether a survivor remains
    // is platform/runtime dependent — recovery must handle both cases, so we
    // only record it here and assert death after recovery below.
    const orphanAliveAfterCrash = pidAlive(childPid);
    await h.startWorker({ TEST_JOB_DELAY_MS: '4000', MAX_CONCURRENT_JOBS: '1' });
    const interrupted = await waitState(h.base, j1.body.id, ['failed']);
    assert.equal(interrupted.error.code, 'interrupted');
    assert.ok(interrupted.finishedAt);
    assert.deepEqual(interrupted.results, []);
    // The old child was confirmed dead during recovery.
    const deadline = Date.now() + 5000;
    while (pidAlive(childPid) && Date.now() < deadline) await delay(100);
    assert.ok(!pidAlive(childPid), `recovery must terminate the old child (aliveAfterCrash=${orphanAliveAfterCrash})`);
    // The queued job continues after recovery.
    const done2 = await waitState(h.base, j2.body.id, ['succeeded']);
    assert.equal(done2.error, null);
  } finally { await h.cleanup(); }
});

async function concurrencySeries(h, count) {
  const ids = [];
  for (let i = 0; i < count; i++) ids.push((await postJob(h.base, goodFiles)).body.id);
  const deadline = Date.now() + 60_000;
  let maxRunning = 0;
  const samples = [];
  while (Date.now() < deadline) {
    const listing = await (await fetch(`${h.base}/api/jobs`)).json();
    const mine = listing.jobs.filter((j) => ids.includes(j.id));
    const running = mine.filter((j) => j.state === 'running').length;
    maxRunning = Math.max(maxRunning, running);
    samples.push({ time: new Date().toISOString(), running, states: mine.map((j) => j.state) });
    if (mine.every((j) => ['succeeded', 'failed'].includes(j.state))) {
      return { ids, maxRunning, jobs: mine, samples };
    }
    await delay(100);
  }
  throw new Error('series did not finish');
}

test('MAX_CONCURRENT_JOBS=1: never more than one running, FIFO by acceptance', async () => {
  const h = await makeHarness({ workerEnv: { MAX_CONCURRENT_JOBS: '1', TEST_JOB_DELAY_MS: '1200' } });
  try {
    const { ids, maxRunning, jobs } = await concurrencySeries(h, 4);
    assert.equal(maxRunning, 1);
    assert.ok(jobs.every((j) => j.state === 'succeeded'));
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const started = ids.map((id) => Date.parse(byId.get(id).startedAt));
    assert.deepEqual(started, [...started].sort((a, b) => a - b)); // FIFO
    // Queue wait is observable: later jobs start after earlier ones finish.
    for (let i = 1; i < ids.length; i++) {
      assert.ok(Date.parse(byId.get(ids[i]).startedAt) >= Date.parse(byId.get(ids[i - 1]).finishedAt));
    }
  } finally { await h.cleanup(); }
});

test('MAX_CONCURRENT_JOBS=2: two run simultaneously, never three', async () => {
  const h = await makeHarness({ workerEnv: { MAX_CONCURRENT_JOBS: '2', TEST_JOB_DELAY_MS: '1500' } });
  try {
    const { maxRunning, jobs } = await concurrencySeries(h, 4);
    assert.ok(maxRunning <= 2, `observed ${maxRunning} running`);
    assert.equal(maxRunning, 2, 'with 4 delayed jobs and limit 2, two must overlap');
    assert.ok(jobs.every((j) => j.state === 'succeeded'));
  } finally { await h.cleanup(); }
});

test('job timeout kills the child and records a clear error', async () => {
  const h = await makeHarness({ workerEnv: { JOB_TIMEOUT_MS: '1000', TEST_JOB_DELAY_MS: '5000' } });
  try {
    const { body } = await postJob(h.base, goodFiles);
    const failed = await waitState(h.base, body.id, ['failed']);
    assert.equal(failed.error.code, 'timeout');
    assert.deepEqual(failed.results, []);
    // The coordinator keeps working after a timeout.
    const next = await postJob(h.base, goodFiles);
    // Same delay would time out again; that is expected and consistent.
    const failed2 = await waitState(h.base, next.body.id, ['failed']);
    assert.equal(failed2.error.code, 'timeout');
  } finally { await h.cleanup(); }
});

test('production profile ignores TEST_JOB_DELAY_MS', async () => {
  const h = await makeHarness({
    workerEnv: { NODE_ENV: 'production', TEST_JOB_DELAY_MS: '5000' },
    apiEnv: { NODE_ENV: 'production' },
  });
  try {
    const t0 = Date.now();
    const { body } = await postJob(h.base, goodFiles);
    const done = await waitState(h.base, body.id, ['succeeded']);
    assert.ok(Date.now() - t0 < 4000, 'production must not apply the test delay');
    assert.equal(done.error, null);
    const startedLine = h.worker.lines.find((l) => l.includes('"event":"worker_started"'));
    assert.equal(JSON.parse(startedLine).testDelayMs, 0);
  } finally { await h.cleanup(); }
});
