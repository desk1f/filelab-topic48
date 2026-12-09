// Concurrency series with timing measurements (assignment test #5).
// Spawns its OWN worker coordinator against the running local API, so stop any
// other worker first: two coordinators on one DATA_DIR are not allowed.
// Usage: node scripts/series-test.mjs [baseUrl] [dataDir]
// The artificial delay comes from TEST_JOB_DELAY_MS in the TEST profile only
// (NODE_ENV=test); production ignores it (covered by an integration test).
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const DATA_DIR = process.argv[3] || path.join(ROOT, 'var', 'lib');
const DELAY_MS = 2500; // test-profile-only delay, 2..3 s per the assignment
const SERIES = 4;
const OUT = path.join(ROOT, 'docs', 'evidence');
mkdirSync(OUT, { recursive: true });

const USERS = readFileSync(path.join(ROOT, 'kit', 'fixtures', '48', 'users.csv'));
const ORDERS = readFileSync(path.join(ROOT, 'kit', 'fixtures', '48', 'orders.csv'));

function startWorker(max) {
  const proc = spawn(process.execPath, [path.join(ROOT, 'worker.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      DATA_DIR,
      NODE_ENV: 'test',
      MAX_CONCURRENT_JOBS: String(max),
      TEST_JOB_DELAY_MS: String(DELAY_MS),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = [];
  proc.stdout.on('data', (d) => lines.push(...d.toString().split('\n').filter(Boolean)));
  proc.stderr.on('data', (d) => lines.push(...d.toString().split('\n').filter(Boolean)));
  return { proc, lines };
}

async function waitLine(w, event) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (w.lines.some((l) => l.includes(`"event":"${event}"`))) return;
    await delay(100);
  }
  throw new Error(`worker never logged ${event}`);
}

async function stopWorker(w) {
  w.proc.kill('SIGTERM');
  const deadline = Date.now() + 10000;
  while (w.proc.exitCode === null && Date.now() < deadline) await delay(100);
  if (w.proc.exitCode === null) w.proc.kill('SIGKILL');
}

async function postJob() {
  const form = new FormData();
  form.append('params', '{}');
  form.append('files', new Blob([USERS]), 'users.csv');
  form.append('files', new Blob([ORDERS]), 'orders.csv');
  const res = await fetch(`${BASE}/api/jobs`, { method: 'POST', body: form });
  if (res.status !== 202) throw new Error(`POST failed: ${res.status}`);
  return (await res.json()).id;
}

const ms = (a, b) => Date.parse(b) - Date.parse(a);

async function runSeries(max) {
  const w = startWorker(max);
  await waitLine(w, 'worker_started');
  const ids = [];
  for (let i = 0; i < SERIES; i++) ids.push(await postJob());
  const samples = [];
  let maxRunning = 0;
  const deadline = Date.now() + 120000;
  let finalJobs = null;
  while (Date.now() < deadline) {
    const { jobs } = await (await fetch(`${BASE}/api/jobs`)).json();
    const mine = jobs.filter((j) => ids.includes(j.id));
    const running = mine.filter((j) => j.state === 'running').length;
    maxRunning = Math.max(maxRunning, running);
    samples.push({
      time: new Date().toISOString(),
      running,
      queued: mine.filter((j) => j.state === 'queued').length,
      states: mine.map((j) => `${j.id.slice(0, 8)}:${j.state}`),
    });
    if (mine.length === SERIES && mine.every((j) => ['succeeded', 'failed'].includes(j.state))) {
      finalJobs = mine;
      break;
    }
    await delay(100);
  }
  await stopWorker(w);
  if (!finalJobs) throw new Error('series did not finish');
  const byId = new Map(finalJobs.map((j) => [j.id, j]));
  const timings = ids.map((id) => {
    const j = byId.get(id);
    return {
      id,
      state: j.state,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      queueWaitMs: ms(j.createdAt, j.startedAt),
      processingMs: ms(j.startedAt, j.finishedAt),
      totalMs: ms(j.createdAt, j.finishedAt),
    };
  });
  const evidence = {
    measuredAt: new Date().toISOString(),
    base: BASE,
    maxConcurrentJobs: max,
    testJobDelayMs: DELAY_MS,
    profile: 'test (NODE_ENV=test); production ignores TEST_JOB_DELAY_MS',
    timestampSource: 'job.createdAt / startedAt / finishedAt from GET /api/jobs/:id (UTC ISO 8601, server clock)',
    seriesSize: SERIES,
    observedMaxRunning: maxRunning,
    allSucceeded: finalJobs.every((j) => j.state === 'succeeded'),
    timings,
    samples,
    workerLog: w.lines,
  };
  const file = path.join(OUT, `series-max${max}.json`);
  writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`MAX=${max}: observedMaxRunning=${maxRunning} allSucceeded=${evidence.allSucceeded}`);
  for (const t of timings) {
    console.log(`  ${t.id.slice(0, 8)} queue=${t.queueWaitMs}ms processing=${t.processingMs}ms total=${t.totalMs}ms`);
  }
  console.log(`  evidence: ${file}`);
  if (maxRunning > max || !evidence.allSucceeded) process.exitCode = 1;
  if (max === 2 && maxRunning < 2) {
    console.log('  WARNING: limit 2 never showed two simultaneous jobs');
    process.exitCode = 1;
  }
}

await runSeries(1);
await runSeries(2);
console.log(process.exitCode ? 'SERIES FAILED' : 'SERIES PASSED');
