// filelab worker coordinator (topic 48). Independent systemd service.
// One coordinator process claims queued jobs from SQLite in short transactions
// and spawns one child process (src/job-runner.mjs) per running job, up to
// MAX_CONCURRENT_JOBS (required modes: 1 and 2). Stopping the worker never
// blocks the API; stopping the API never interrupts running children.
//
// Recovery rule: at startup every job left in 'running' belongs to a previous
// coordinator instance. The coordinator confirms each old child is dead
// (identity-checked SIGTERM, then SIGKILL if needed) and ONLY then marks the
// job failed/interrupted. If death cannot be confirmed, the job stays
// 'running', queue processing is blocked, and recovery is retried every 5 s.
// Queued jobs are untouched. On Linux a PID-reuse guard re-identifies the
// child via /proc cmdline before any signal (src/recovery.mjs); on Windows
// the pid-based path is kept with the documented residual risk.
// In practice children usually die with the coordinator itself (systemd
// control-group kill when the unit fails; IPC channel closure for forked
// Node children), so recovery normally finds them already dead.
//
// TEST_JOB_DELAY_MS is honoured ONLY outside the production profile
// (NODE_ENV=production ignores it). It is never settable through HTTP params.
import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  openDb, claimNextJob, setChildPid, markSucceeded, markFailed, runningJobs,
} from './src/db.mjs';
import { jobDir, readVerifiedManifest, readRunnerError } from './src/job-store.mjs';
import { ensureChildDead, recoverRunning } from './src/recovery.mjs';
import { log } from './src/log.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(HERE, 'var', 'lib'));
const RUNNER = path.join(HERE, 'src', 'job-runner.mjs');

function intEnv(name, fallback, min, max) {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
const MAX_CONCURRENT_JOBS = intEnv('MAX_CONCURRENT_JOBS', 1, 1, 8);
const JOB_TIMEOUT_MS = intEnv('JOB_TIMEOUT_MS', 120_000, 1_000, 600_000);
const POLL_MS = intEnv('WORKER_POLL_MS', 200, 50, 5_000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const TEST_JOB_DELAY_MS = IS_PRODUCTION ? 0 : intEnv('TEST_JOB_DELAY_MS', 0, 0, 30_000);

const db = openDb(DATA_DIR);
const children = new Map(); // jobId -> { proc, timer, timedOut }
let stopping = false;
let recoveryComplete = false;
let recoveryRetry = null;

// Marks interrupted ONLY rows whose old child is confirmed dead. Returns true
// when nothing is left unconfirmed; otherwise the queue must stay blocked.
async function recover() {
  const rows = runningJobs(db);
  const unconfirmed = await recoverRunning(
    rows,
    (pid, jobId) => ensureChildDead(pid, jobId, {
      onSignal: (signal) => log('worker_recovery_kill', { job: jobId, childPid: pid, signal }),
    }),
    (row) => {
      markFailed(db, row.id, 'interrupted', 'worker restarted; the previous run was interrupted');
      log('worker_recovery', { job: row.id, childPid: row.child_pid ?? null, result: 'interrupted' });
    },
    (row) => log('worker_recovery_unconfirmed', { job: row.id, childPid: row.child_pid ?? null }),
  );
  if (rows.length > 0) {
    log('worker_recovery_done', { recovered: rows.length - unconfirmed, unconfirmed });
  }
  return unconfirmed === 0;
}

function finishFromManifest(jobId) {
  const dir = jobDir(DATA_DIR, jobId);
  const manifest = readVerifiedManifest(dir);
  if (!manifest) {
    markFailed(db, jobId, 'internal_error', 'runner exited without a verified result manifest');
    log('job_failed', { job: jobId, code: 'internal_error' });
    return;
  }
  markSucceeded(db, jobId, JSON.stringify(manifest.results), JSON.stringify(manifest.summary ?? null));
  log('job_succeeded', { job: jobId, artifacts: manifest.results.length });
}

function spawnChild(jobId) {
  let proc;
  try {
    proc = fork(RUNNER, [jobId], {
      env: {
        ...process.env,
        DATA_DIR,
        NODE_ENV: process.env.NODE_ENV || 'development',
        TEST_JOB_DELAY_MS: String(TEST_JOB_DELAY_MS),
      },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
  } catch (err) {
    markFailed(db, jobId, 'internal_error', 'could not spawn the job runner');
    log('job_failed', { job: jobId, code: 'internal_error', reason: 'spawn_failed' });
    return;
  }
  const entry = { proc, timedOut: false, timer: null };
  children.set(jobId, entry);
  setChildPid(db, jobId, proc.pid);
  log('job_started', { job: jobId, childPid: proc.pid });

  entry.timer = setTimeout(() => {
    entry.timedOut = true;
    log('job_timeout', { job: jobId, childPid: proc.pid, limitMs: JOB_TIMEOUT_MS });
    try { proc.kill('SIGTERM'); } catch { /* gone */ }
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* gone */ } }, 3000).unref();
  }, JOB_TIMEOUT_MS);

  proc.on('exit', (code, signal) => {
    clearTimeout(entry.timer);
    // Record the final state BEFORE freeing the concurrency slot, so the next
    // job's startedAt can never precede this job's finishedAt.
    if (stopping) {
      // Graceful shutdown: the child is confirmed dead here, so record the
      // interruption immediately; queued jobs stay queued for the next start.
      markFailed(db, jobId, 'interrupted', 'worker stopped while the job was running');
      log('job_failed', { job: jobId, code: 'interrupted', reason: 'worker_stopping' });
    } else if (entry.timedOut) {
      markFailed(db, jobId, 'timeout', `job exceeded the ${JOB_TIMEOUT_MS} ms time limit`);
      log('job_failed', { job: jobId, code: 'timeout' });
    } else if (code === 0) {
      finishFromManifest(jobId);
    } else {
      const runnerError = readRunnerError(jobDir(DATA_DIR, jobId));
      const err = runnerError ?? { code: 'internal_error', message: 'runner exited unexpectedly' };
      markFailed(db, jobId, err.code, err.message);
      log('job_failed', { job: jobId, code: err.code, exitCode: code, signal: signal ?? null });
    }
    children.delete(jobId);
  });
  proc.on('error', (err) => {
    log('job_spawn_error', { job: jobId, name: err.name });
    // 'exit' may never fire after a spawn/kill error; finalize the job here
    // so a slot and a 'running' row cannot be stuck until the timeout.
    if (children.has(jobId)) {
      clearTimeout(entry.timer);
      const code = entry.timedOut ? 'timeout' : 'internal_error';
      const message = entry.timedOut ? `job exceeded the ${JOB_TIMEOUT_MS} ms time limit` : 'runner process error';
      markFailed(db, jobId, code, message);
      log('job_failed', { job: jobId, code, reason: 'process_error' });
      children.delete(jobId);
    }
  });
}

function tick() {
  if (stopping || !recoveryComplete) return;
  while (children.size < MAX_CONCURRENT_JOBS) {
    let jobId;
    try {
      jobId = claimNextJob(db); // short transaction, closed before processing
    } catch (err) {
      log('worker_claim_error', { name: err.name }); // e.g. SQLITE_BUSY after timeout
      return;
    }
    if (!jobId) return;
    spawnChild(jobId);
  }
}

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  log('worker_stopping', { signal, running: children.size });
  clearInterval(pollTimer);
  if (recoveryRetry) clearInterval(recoveryRetry);
  for (const [jobId, entry] of children) {
    try { entry.proc.kill('SIGTERM'); } catch { /* gone */ }
  }
  const deadline = Date.now() + 8000;
  while (children.size > 0 && Date.now() < deadline) await delay(100);
  for (const [, entry] of children) {
    try { entry.proc.kill('SIGKILL'); } catch { /* gone */ }
  }
  await delay(300);
  process.exit(0);
}

log('worker_started', {
  maxConcurrentJobs: MAX_CONCURRENT_JOBS,
  jobTimeoutMs: JOB_TIMEOUT_MS,
  testDelayMs: TEST_JOB_DELAY_MS,
  production: IS_PRODUCTION,
  dataDir: DATA_DIR,
});
recoveryComplete = await recover();
if (!recoveryComplete) {
  log('worker_recovery_blocked', { note: 'queue processing postponed until old children are confirmed dead' });
  recoveryRetry = setInterval(async () => {
    if (stopping) { clearInterval(recoveryRetry); return; }
    if (await recover()) {
      recoveryComplete = true;
      clearInterval(recoveryRetry);
      recoveryRetry = null;
      log('worker_recovery_unblocked', {});
      tick();
    }
  }, 5000);
}
const pollTimer = setInterval(tick, POLL_MS);
tick();

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => { shutdown(signal); });
}
