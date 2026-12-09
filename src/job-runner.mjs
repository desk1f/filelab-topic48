// Child process: processes exactly one job, then exits.
// Spawned by worker.mjs (the queue coordinator) via fork().
// Reads inputs from the job directory, runs the topic 48 module, writes each
// artifact to a temporary file first, renames it to the final name, and only
// then writes the internal manifest. The coordinator marks the job succeeded
// only after verifying that manifest. Nothing here is served over HTTP.
// The uid->alias mapping exists only inside anonymize48() memory.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { anonymize48, TopicError } from './anonymize48.mjs';
import { JOB_ID_RE } from './job-store.mjs';
import { log } from './log.mjs';

const jobId = process.argv[2];
const dataDir = process.env.DATA_DIR;
// Defense-in-depth: the id normally comes from the coordinator's DB row
// (server-generated UUID), but never build a path from an unchecked string.
if (!jobId || !JOB_ID_RE.test(jobId) || !dataDir) {
  log('runner_misconfigured');
  process.exit(2);
}
const dir = path.join(dataDir, 'jobs', jobId);

function fail(code, message) {
  try {
    writeFileSync(path.join(dir, 'error.json'), JSON.stringify({ code, message }) + '\n');
  } catch { /* the coordinator falls back to internal_error */ }
  log('job_runner_failed', { job: jobId, code });
  process.exit(1);
}

try {
  const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const inputs = meta.files.map((f) => ({ content: readFileSync(path.join(dir, f.stored)) }));

  // Test-profile-only artificial delay. The coordinator passes this value
  // ONLY when NODE_ENV !== 'production'; it is never settable via HTTP params.
  const testDelay = Number(process.env.TEST_JOB_DELAY_MS || 0);
  if (Number.isFinite(testDelay) && testDelay > 0) await delay(testDelay);

  const { artifacts, report } = anonymize48(inputs);

  mkdirSync(path.join(dir, 'results'), { recursive: true });
  const results = [];
  for (const artifact of artifacts) {
    const finalPath = path.join(dir, 'results', artifact.name);
    const tmpPath = path.join(dir, 'results', `.tmp-${artifact.name}-${randomUUID()}`);
    writeFileSync(tmpPath, artifact.data); // write fully completes before rename
    renameSync(tmpPath, finalPath);        // atomic publication of one artifact
    results.push({ name: artifact.name, size: artifact.data.length });
  }
  // Manifest is written LAST, after every artifact reached its final name.
  writeFileSync(path.join(dir, 'results.json'), JSON.stringify({
    results,
    summary: {
      users: report.users,
      orders: report.orders,
      ordersPerUser: report.ordersPerUser,
      ordersPerUserPreserved: report.ordersPerUserPreserved,
    },
  }, null, 2) + '\n');
  log('job_runner_done', { job: jobId, artifacts: results.length });
  process.exit(0);
} catch (err) {
  if (err instanceof TopicError) {
    // TopicError messages carry only role names and row numbers, never content.
    fail(err.code, err.message);
  } else {
    fail('internal_error', 'internal processing error');
  }
}
