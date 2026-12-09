// Records real HTTP error-path responses as evidence (assignment test #3/#4).
// Usage: node scripts/http-errors-evidence.mjs [baseUrl]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const OUT = path.join(ROOT, 'docs', 'evidence');
mkdirSync(OUT, { recursive: true });
const USERS = readFileSync(path.join(ROOT, 'kit', 'fixtures', '48', 'users.csv'));
const ORDERS = readFileSync(path.join(ROOT, 'kit', 'fixtures', '48', 'orders.csv'));

async function post(files, params = '{}') {
  const form = new FormData();
  form.append('params', params);
  for (const f of files) form.append('files', new Blob([f.content]), f.name);
  const res = await fetch(`${BASE}/api/jobs`, { method: 'POST', body: form });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const cases = [];
const record = async (name, expected, fn) => {
  const got = await fn();
  const ok = got.status === expected;
  cases.push({ name, expectedStatus: expected, ...got, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: HTTP ${got.status} ${JSON.stringify(got.body?.error ?? got.body?.state ?? '')}`);
  if (!ok) process.exitCode = 1;
  return got;
};

await record('invalid params JSON -> 400', 400, () => post([{ name: 'users.csv', content: USERS }, { name: 'orders.csv', content: ORDERS }], '{bad'));
await record('non-empty params for topic 48 -> 400', 400, () => post([{ name: 'users.csv', content: USERS }, { name: 'orders.csv', content: ORDERS }], '{"mode":"x"}'));
await record('one file instead of two -> 400', 400, () => post([{ name: 'users.csv', content: USERS }]));
await record('three files -> 400', 400, () => post([{ name: 'users.csv', content: USERS }, { name: 'orders.csv', content: ORDERS }, { name: 'x.csv', content: Buffer.from('a\n') }]));
await record('no files -> 400', 400, () => post([]));
await record('11 MiB file -> 413', 413, () => post([{ name: 'users.csv', content: Buffer.alloc(11 * 1024 * 1024, 97) }, { name: 'orders.csv', content: ORDERS }]));
await record('54 MiB total -> 413', 413, () => post(Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.csv`, content: Buffer.alloc(9 * 1024 * 1024, 97) }))));

const bad = await record('order references missing uid -> accepted then failed', 202, () => post([
  { name: 'users.csv', content: USERS },
  { name: 'orders.csv', content: Buffer.from('oid,uid,item\nO1,10,x\nO2,999,y\n') },
]));
let failedJob = null;
if (bad.body?.id) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    failedJob = await (await fetch(`${BASE}/api/jobs/${bad.body.id}`)).json();
    if (failedJob.state === 'failed') break;
    await delay(200);
  }
  const ok = failedJob?.state === 'failed' && failedJob.error?.code === 'unknown_user' && failedJob.results.length === 0;
  cases.push({ name: 'missing-uid job ends failed/unknown_user with no results', ok, job: failedJob });
  console.log(`${ok ? 'PASS' : 'FAIL'} missing-uid job: ${failedJob?.state} ${failedJob?.error?.code}`);
  if (!ok) process.exitCode = 1;
}

const dup = await record('duplicate users.uid -> accepted then failed', 202, () => post([
  { name: 'users.csv', content: Buffer.from('uid,email\n10,a@x.test\n10,b@x.test\n') },
  { name: 'orders.csv', content: ORDERS },
]));
if (dup.body?.id) {
  const deadline = Date.now() + 20000;
  let j = null;
  while (Date.now() < deadline) {
    j = await (await fetch(`${BASE}/api/jobs/${dup.body.id}`)).json();
    if (j.state === 'failed') break;
    await delay(200);
  }
  const ok = j?.state === 'failed' && j.error?.code === 'duplicate_uid';
  cases.push({ name: 'duplicate-uid job ends failed/duplicate_uid', ok, job: j });
  console.log(`${ok ? 'PASS' : 'FAIL'} duplicate-uid job: ${j?.state} ${j?.error?.code}`);
  if (!ok) process.exitCode = 1;
}

writeFileSync(path.join(OUT, 'http-errors.json'), JSON.stringify({
  recordedAt: new Date().toISOString(), base: BASE, cases,
  outcome: process.exitCode ? 'failed' : 'passed',
}, null, 2) + '\n');
console.log(process.exitCode ? 'HTTP ERRORS EVIDENCE FAILED' : 'HTTP ERRORS EVIDENCE PASSED');
