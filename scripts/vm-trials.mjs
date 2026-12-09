// VM trials V2..V5 (independence, stop/crash recovery, concurrency series).
// RUN AS ROOT ON THE UBUNTU VM:  sudo /usr/local/bin/node scripts/vm-trials.mjs
// Uses systemctl against the real services and the nginx-fronted API.
// Evidence JSON files are written to OUT (default /home/ops/vm-evidence).
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = process.env.TRIAL_BASE || 'http://127.0.0.1';
const OUT = process.env.TRIAL_OUT || '/home/ops/vm-evidence';
const ENV_FILE = '/etc/filelab.env';
const DROPIN_DIR = '/etc/systemd/system/filelab-worker.service.d';
const DROPIN = path.join(DROPIN_DIR, 'test-delay.conf');
mkdirSync(OUT, { recursive: true });

const sh = (cmd) => execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// The trials restart the worker many times within seconds; clear systemd's
// start-rate-limit counter first, otherwise "Start request repeated too
// quickly" refuses the start after the crash test.
const systemctl = (args) => {
  if (/^(start|restart)\b/.test(args)) {
    try { sh('systemctl reset-failed filelab-worker.service'); } catch { /* not failed */ }
  }
  return sh(`systemctl ${args}`);
};
const api = async (p) => (await fetch(BASE + p)).json();
const FIXTURES = process.env.TRIAL_FIXTURES || '/home/ops/release/kit/fixtures/48';
const postJob = async () => {
  const form = new FormData();
  form.append('params', '{}');
  form.append('files', new Blob([readFileSync(path.join(FIXTURES, 'users.csv'))]), 'users.csv');
  form.append('files', new Blob([readFileSync(path.join(FIXTURES, 'orders.csv'))]), 'orders.csv');
  const res = await fetch(`${BASE}/api/jobs`, { method: 'POST', body: form });
  if (res.status !== 202) throw new Error(`POST ${res.status}`);
  return (await res.json()).id;
};
async function waitState(id, states, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await api(`/api/jobs/${id}`);
    if (states.includes(last.state)) return last;
    await delay(150);
  }
  throw new Error(`job ${id} stuck: ${JSON.stringify(last)}`);
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const ms = (a, b) => Date.parse(b) - Date.parse(a);
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const save = (file, obj) => writeFileSync(path.join(OUT, file), JSON.stringify(obj, null, 2) + '\n');

function setMax(n) {
  let env = readFileSync(ENV_FILE, 'utf8');
  env = env.replace(/^MAX_CONCURRENT_JOBS=.*$/m, `MAX_CONCURRENT_JOBS=${n}`);
  writeFileSync(ENV_FILE, env);
  systemctl('restart filelab-worker');
}
function installDropIn(delayMs) {
  // EnvironmentFile= overrides Environment= in systemd, so the test profile
  // switches the whole env file instead of adding Environment= lines.
  const prod = readFileSync(ENV_FILE, 'utf8');
  const testEnv = prod.replace(/^NODE_ENV=.*$/m, 'NODE_ENV=test') + `TEST_JOB_DELAY_MS=${delayMs}\n`;
  writeFileSync('/etc/filelab-test.env', testEnv);
  sh('chmod 600 /etc/filelab-test.env');
  mkdirSync(DROPIN_DIR, { recursive: true });
  writeFileSync(DROPIN, '[Service]\nEnvironmentFile=\nEnvironmentFile=/etc/filelab-test.env\n');
  systemctl('daemon-reload');
  systemctl('restart filelab-worker');
}
function removeDropIn() {
  if (existsSync(DROPIN)) {
    sh(`rm -f ${DROPIN}`);
    systemctl('daemon-reload');
    systemctl('restart filelab-worker');
  }
}
function childPidFromJournal(jobId) {
  const out = sh(`journalctl -u filelab-worker --no-pager -o cat | grep '"event":"job_started"' | grep '${jobId}' | tail -1`);
  return JSON.parse(out).childPid;
}

try {
  // V2: restart ONLY the API while a job is running.
  installDropIn(3000);
  const v2id = await postJob();
  await waitState(v2id, ['running']);
  systemctl('restart filelab-api');
  await delay(500);
  const v2mid = await api(`/api/jobs/${v2id}`);
  const v2done = await waitState(v2id, ['succeeded']);
  record('V2 API restart does not interrupt running job', v2done.state === 'succeeded' && ['running', 'succeeded'].includes(v2mid.state), `mid=${v2mid.state}`);
  save('v2-api-restart.json', { jobId: v2id, midState: v2mid.state, final: v2done });

  // V3: stop worker, API keeps accepting and showing queue, start resumes.
  removeDropIn();
  systemctl('stop filelab-worker');
  const v3id = await postJob();
  await delay(1000);
  const v3queued = await api(`/api/jobs/${v3id}`);
  const listing = await api('/api/jobs');
  systemctl('start filelab-worker');
  const v3done = await waitState(v3id, ['succeeded']);
  record('V3 worker stop: queue visible via API, resumes on start',
    v3queued.state === 'queued' && listing.jobs.some((j) => j.id === v3id) && v3done.state === 'succeeded');
  save('v3-worker-stop.json', { jobId: v3id, queued: v3queued, final: v3done });

  // V4: crash worker while running observed; orphan child confirmed dead.
  installDropIn(5000);
  setMax(1);
  const c1 = await postJob();
  const c2 = await postJob();
  await waitState(c1, ['running']);
  const c2q = await api(`/api/jobs/${c2}`);
  const orphanPid = childPidFromJournal(c1);
  systemctl('kill -s SIGKILL --kill-whom=main filelab-worker');
  await delay(700);
  const orphanAliveAfterCrash = pidAlive(orphanPid);
  systemctl('start filelab-worker');
  const c1final = await waitState(c1, ['failed']);
  const c2final = await waitState(c2, ['succeeded']);
  let orphanDead = !pidAlive(orphanPid);
  const deadline = Date.now() + 5000;
  while (!orphanDead && Date.now() < deadline) { await delay(100); orphanDead = !pidAlive(orphanPid); }
  record('V4 crash: running -> interrupted, old child confirmed dead, queue resumes',
    c1final.error?.code === 'interrupted' && c2q.state === 'queued' && c2final.state === 'succeeded' && orphanDead,
    `childAliveAfterCrash=${orphanAliveAfterCrash} (children die with the coordinator: systemd control-group kill on failure / IPC closure; recovery confirms death either way)`);
  save('v4-worker-crash.json', { running: c1, queued: c2q, orphanPid, orphanAliveAfterCrash, interrupted: c1final, resumed: c2final });

  // V5: series of 4 at MAX 1 and 2 with the test delay.
  for (const max of [1, 2]) {
    setMax(max);
    installDropIn(2500);
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await postJob());
    let maxRunning = 0;
    const samples = [];
    let finals = null;
    const dl = Date.now() + 90000;
    while (Date.now() < dl) {
      const { jobs } = await api('/api/jobs');
      const mine = jobs.filter((j) => ids.includes(j.id));
      const running = mine.filter((j) => j.state === 'running').length;
      maxRunning = Math.max(maxRunning, running);
      samples.push({ time: new Date().toISOString(), running, states: mine.map((j) => `${j.id.slice(0, 8)}:${j.state}`) });
      if (mine.length === 4 && mine.every((j) => ['succeeded', 'failed'].includes(j.state))) { finals = mine; break; }
      await delay(120);
    }
    const timings = ids.map((id) => {
      const j = finals.find((x) => x.id === id);
      return {
        id, state: j.state,
        createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt,
        queueWaitMs: ms(j.createdAt, j.startedAt), processingMs: ms(j.startedAt, j.finishedAt), totalMs: ms(j.createdAt, j.finishedAt),
      };
    });
    const ok = finals && maxRunning <= max && (max === 1 ? maxRunning === 1 : maxRunning === 2) && finals.every((j) => j.state === 'succeeded');
    record(`V5 series MAX=${max}: observed max running ${maxRunning}`, ok);
    save(`v5-series-max${max}.json`, {
      measuredAt: new Date().toISOString(),
      seriesSize: 4,
      allSucceeded: finals.every((j) => j.state === 'succeeded'),
      timestampSource: 'job.createdAt/startedAt/finishedAt from GET /api/jobs (VM clock, UTC ISO 8601)',
      maxConcurrentJobs: max, observedMaxRunning: maxRunning, timings, samples,
    });
  }

  // Restore production profile.
  removeDropIn();
  setMax(1);
  const health = await api('/api/health');
  record('production profile restored', health.status === 'ok');
  save('summary.json', { finishedAt: new Date().toISOString(), results, outcome: results.every((r) => r.ok) ? 'passed' : 'failed' });
  console.log(results.every((r) => r.ok) ? 'VM TRIALS PASSED' : 'VM TRIALS FAILED');
  if (!results.every((r) => r.ok)) process.exitCode = 1;
} catch (err) {
  console.error('VM trials error:', err.message);
  removeDropIn();
  process.exitCode = 1;
}
