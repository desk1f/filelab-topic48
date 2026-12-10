// Recovery helpers for the worker coordinator (topic 48).
//
// Contract (independent review fix, 2026-12-10):
// - a job left 'running' by a previous coordinator may be marked
//   failed/interrupted ONLY after the old child is CONFIRMED dead;
// - if death cannot be confirmed, the job stays 'running' and the caller
//   must not process the queue until a later retry confirms death;
// - before sending any signal on Linux (the deployment target), the PID is
//   re-identified via /proc/<pid>/cmdline: it must still be our runner for
//   this jobId. A reused PID belongs to an unrelated process — our old child
//   is already gone then, and the unrelated process is never signaled;
// - Windows has no /proc: identity cannot be verified there, the legacy
//   pid-based path is kept, and the residual PID-reuse risk stays documented
//   (single coordinator per host, recovery right at startup).

import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

// Returns 'match' (still our runner for this jobId), 'mismatch' (gone, or the
// PID was reused by another process) or 'unknown' (exists but identity is
// unreadable, e.g. EPERM). readFile is injectable for point tests.
export function childIdentity(pid, jobId, platform = process.platform, readFile = readFileSync) {
  if (platform !== 'linux') return 'match'; // documented Windows fallback
  let raw;
  try { raw = readFile(`/proc/${pid}/cmdline`, 'utf8'); }
  catch (err) { return err.code === 'ENOENT' ? 'mismatch' : 'unknown'; }
  const args = raw.split('\0').filter(Boolean);
  const ours = args.some((a) => a.endsWith('job-runner.mjs')) && args.includes(jobId);
  return ours ? 'match' : 'mismatch';
}

// Confirms the old child is gone. Returns an EXPLICIT boolean:
//   true  — confirmed dead (or the PID was reused: our child is gone, and the
//           unrelated process was never signaled);
//   false — NOT confirmed; the caller must keep the job 'running' and must
//           not process the queue.
// Dependencies are injectable so unsafe scenarios are tested with fakes,
// never with dangerous real processes.
export async function ensureChildDead(pid, jobId, opts = {}) {
  const {
    platform = process.platform,
    alive = pidAlive,
    identity = childIdentity,
    kill = (p, sig) => process.kill(p, sig),
    sleep = delay,
    onSignal = () => {},
  } = opts;

  if (!alive(pid)) return true; // already gone; also covers child_pid = null

  const ident = identity(pid, jobId, platform);
  if (ident === 'mismatch') return true; // PID reused — ours is gone; never signal
  if (ident === 'unknown') return !alive(pid); // cannot verify — never signal blindly

  onSignal('SIGTERM');
  try { kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);

  // Re-identify before escalating: the PID may have been reused meanwhile.
  if (alive(pid) && identity(pid, jobId, platform) !== 'mismatch') {
    onSignal('SIGKILL');
    try { kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    for (let i = 0; i < 30 && alive(pid); i++) await sleep(100);
  }

  if (!alive(pid)) return true;
  // Still alive: our child is confirmed gone only if the PID now belongs to
  // someone else; otherwise the result stays unconfirmed.
  return identity(pid, jobId, platform) === 'mismatch';
}

// Pure recovery loop: finalizes ONLY confirmed-dead rows and returns the
// number of unconfirmed rows (0 means the queue may be processed).
export async function recoverRunning(rows, ensureDead, onConfirmed, onUnconfirmed) {
  let unconfirmed = 0;
  for (const row of rows) {
    if (await ensureDead(row.child_pid, row.id)) onConfirmed(row);
    else { unconfirmed += 1; onUnconfirmed(row); }
  }
  return unconfirmed;
}
