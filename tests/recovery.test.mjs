// Point tests for worker recovery (independent review fix, 2026-12-10):
// explicit confirmation result, conditional interrupted finalization, and the
// PID-reuse identity guard. Unsafe scenarios use injected fakes — no dangerous
// real processes; the only real child is a harmless node sleeper spawned by
// this test itself and killed in finally.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { pidAlive, childIdentity, ensureChildDead, recoverRunning } from '../src/recovery.mjs';

const JOB = '11111111-2222-3333-4444-555555555555';
const noopSleep = async () => {};

function fakeKill() {
  const calls = [];
  return { calls, kill: (pid, sig) => { calls.push([pid, sig]); } };
}

test('recovery: already dead (or no pid) is confirmed without any signal', async () => {
  const { calls, kill } = fakeKill();
  assert.equal(await ensureChildDead(null, JOB, { alive: () => false, kill, sleep: noopSleep }), true);
  assert.equal(await ensureChildDead(0, JOB, { alive: () => false, kill, sleep: noopSleep }), true);
  assert.deepEqual(calls, []);
});

test('recovery: SIGTERM death returns explicit true, no SIGKILL', async () => {
  const { calls, kill } = fakeKill();
  let n = 0;
  const alive = () => ++n <= 2; // entry + one loop check alive, then dead
  const ok = await ensureChildDead(4242, JOB, {
    alive, identity: () => 'match', kill, sleep: noopSleep,
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [[4242, 'SIGTERM']]);
});

test('recovery: SIGKILL escalation after SIGTERM is confirmed', async () => {
  const { calls, kill } = fakeKill();
  let killed = false;
  const ok = await ensureChildDead(4242, JOB, {
    alive: () => !killed,
    identity: () => 'match',
    kill: (pid, sig) => { calls.push([pid, sig]); if (sig === 'SIGKILL') killed = true; },
    sleep: noopSleep,
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [[4242, 'SIGTERM'], [4242, 'SIGKILL']]);
});

test('recovery: unconfirmed death returns explicit false (job must stay running)', async () => {
  const { calls, kill } = fakeKill();
  const ok = await ensureChildDead(4242, JOB, {
    alive: () => true, identity: () => 'match', kill, sleep: noopSleep,
  });
  assert.equal(ok, false);
  assert.deepEqual(calls, [[4242, 'SIGTERM'], [4242, 'SIGKILL']]);
});

test('recovery: reused PID is never signaled and counts as gone', async () => {
  const { calls, kill } = fakeKill();
  const ok = await ensureChildDead(4242, JOB, {
    alive: () => true, identity: () => 'mismatch', kill, sleep: noopSleep,
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, []); // unrelated process must not receive any signal
});

test('recovery: unreadable identity is never signaled and stays unconfirmed', async () => {
  const { calls, kill } = fakeKill();
  const ok = await ensureChildDead(4242, JOB, {
    alive: () => true, identity: () => 'unknown', kill, sleep: noopSleep,
  });
  assert.equal(ok, false);
  assert.deepEqual(calls, []);
});

test('recovery: PID reused while waiting after SIGTERM — no SIGKILL to stranger', async () => {
  const { calls, kill } = fakeKill();
  let checks = 0;
  const ok = await ensureChildDead(4242, JOB, {
    alive: () => true, // PID stays alive...
    identity: () => (++checks <= 1 ? 'match' : 'mismatch'), // ...but becomes someone else
    kill, sleep: noopSleep,
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [[4242, 'SIGTERM']]);
});

test('childIdentity: linux cmdline matching and platform fallback', () => {
  const NUL = String.fromCharCode(0);
  const cmd = (...args) => args.join(NUL) + NUL;
  const runner = cmd('node', '/opt/filelab/src/job-runner.mjs', JOB);
  assert.equal(childIdentity(1, JOB, 'linux', () => runner), 'match');
  assert.equal(childIdentity(1, JOB, 'linux', () => cmd('node', 'src/job-runner.mjs', 'other-id')), 'mismatch');
  assert.equal(childIdentity(1, JOB, 'linux', () => cmd('node', '/usr/bin/sleep', '1000')), 'mismatch');
  assert.equal(childIdentity(1, JOB, 'linux', () => ''), 'mismatch'); // zombie/empty cmdline
  assert.equal(childIdentity(1, JOB, 'linux', () => { const e = new Error('gone'); e.code = 'ENOENT'; throw e; }), 'mismatch');
  assert.equal(childIdentity(1, JOB, 'linux', () => { const e = new Error('denied'); e.code = 'EPERM'; throw e; }), 'unknown');
  assert.equal(childIdentity(1, JOB, 'win32'), 'match'); // documented fallback: no /proc
});

test('recoverRunning: finalizes only confirmed rows, returns unconfirmed count', async () => {
  const rows = [{ id: 'a', child_pid: 1 }, { id: 'b', child_pid: 2 }, { id: 'c', child_pid: null }];
  const confirmed = [];
  const unconfirmed = [];
  const n = await recoverRunning(
    rows,
    async (pid) => pid !== 2,
    (r) => confirmed.push(r.id),
    (r) => unconfirmed.push(r.id),
  );
  assert.deepEqual(confirmed, ['a', 'c']);
  assert.deepEqual(unconfirmed, ['b']);
  assert.equal(n, 1);
});

test('recovery: real harmless child dies by SIGTERM and death is confirmed', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
  try {
    assert.ok(pidAlive(child.pid));
    // identity stub: the sleeper is not job-runner.mjs; this test checks the
    // real kill-and-confirm timing, the identity logic is covered above.
    const ok = await ensureChildDead(child.pid, JOB, { identity: () => 'match' });
    assert.equal(ok, true);
    assert.equal(pidAlive(child.pid), false);
  } finally {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
});