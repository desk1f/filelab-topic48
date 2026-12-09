// SQLite persistence for jobs. Built-in node:sqlite (synchronous API).
// WAL + busy_timeout allow the API and the worker coordinator to share the
// database file safely. All state changes are short transactions; no
// transaction is ever held open while files are processed.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const JOB_STATES = ['queued', 'running', 'succeeded', 'failed'];

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'filelab.sqlite'));
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      seq           INTEGER PRIMARY KEY AUTOINCREMENT,
      id            TEXT NOT NULL UNIQUE,
      state         TEXT NOT NULL CHECK (state IN ('queued','running','succeeded','failed')),
      created_at    TEXT NOT NULL,
      started_at    TEXT,
      finished_at   TEXT,
      error_code    TEXT,
      error_message TEXT,
      results_json  TEXT,
      summary_json  TEXT,
      child_pid     INTEGER,
      params_json   TEXT NOT NULL DEFAULT '{}',
      input_count   INTEGER NOT NULL DEFAULT 0,
      input_bytes   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state, seq);
  `);
  return db;
}

export function nowIso() {
  return new Date().toISOString(); // always UTC, ISO 8601 with milliseconds and Z
}

// Insert a freshly accepted job. Short implicit transaction.
export function insertJob(db, { id, createdAt, paramsJson, inputCount, inputBytes }) {
  db.prepare(`
    INSERT INTO jobs (id, state, created_at, params_json, input_count, input_bytes)
    VALUES (?, 'queued', ?, ?, ?, ?)
  `).run(id, createdAt, paramsJson, inputCount, inputBytes);
}

// Atomically claim the oldest queued job (acceptance time, stable seq tiebreak).
// BEGIN IMMEDIATE takes the write lock up front so two coordinators can never
// claim the same row; the UPDATE re-checks state inside the same transaction.
// Returns the job id or null. The transaction is closed before any processing.
export function claimNextJob(db) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const row = db.prepare(`
      SELECT id FROM jobs WHERE state = 'queued' ORDER BY created_at, seq LIMIT 1
    `).get();
    if (!row) {
      db.exec('COMMIT;');
      return null;
    }
    const res = db.prepare(`
      UPDATE jobs SET state = 'running', started_at = ?, child_pid = NULL
      WHERE id = ? AND state = 'queued'
    `).run(nowIso(), row.id);
    db.exec('COMMIT;');
    return res.changes === 1 ? row.id : null;
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch { /* already rolled back */ }
    throw err;
  }
}

export function setChildPid(db, id, pid) {
  db.prepare(`UPDATE jobs SET child_pid = ? WHERE id = ? AND state = 'running'`).run(pid, id);
}

// Final transitions only from 'running' so a stale writer can never overwrite
// a finished job. results/summary are JSON strings produced by the coordinator.
export function markSucceeded(db, id, resultsJson, summaryJson) {
  const res = db.prepare(`
    UPDATE jobs SET state = 'succeeded', finished_at = ?, error_code = NULL,
      error_message = NULL, results_json = ?, summary_json = ?, child_pid = NULL
    WHERE id = ? AND state = 'running'
  `).run(nowIso(), resultsJson, summaryJson, id);
  return res.changes === 1;
}

export function markFailed(db, id, code, message) {
  const res = db.prepare(`
    UPDATE jobs SET state = 'failed', finished_at = ?, error_code = ?,
      error_message = ?, child_pid = NULL
    WHERE id = ? AND state = 'running'
  `).run(nowIso(), code, message, id);
  return res.changes === 1;
}

export function getJob(db, id) {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) ?? null;
}

// Newest <=100 jobs returned in acceptance order (oldest first within the page).
export function listJobs(db, limit = 100) {
  const rows = db.prepare('SELECT * FROM jobs ORDER BY seq DESC LIMIT ?').all(limit);
  return rows.reverse();
}

export function runningJobs(db) {
  return db.prepare(`SELECT id, child_pid FROM jobs WHERE state = 'running'`).all();
}

// Public JSON shape of a job. Results are published only for succeeded jobs.
export function jobToJson(row) {
  let results = [];
  if (row.state === 'succeeded' && row.results_json) {
    const stored = JSON.parse(row.results_json);
    const summary = row.summary_json ? JSON.parse(row.summary_json) : null;
    results = stored.map((r) => ({
      name: r.name,
      size: r.size,
      url: `/api/jobs/${row.id}/results/${encodeURIComponent(r.name)}`,
      ...(r.name === 'report.json' && summary ? { summary } : {}),
    }));
  }
  return {
    id: row.id,
    state: row.state,
    createdAt: row.created_at,
    startedAt: row.started_at ?? null,
    finishedAt: row.finished_at ?? null,
    error: row.error_code ? { code: row.error_code, message: row.error_message } : null,
    results,
    inputCount: row.input_count,
    inputBytes: row.input_bytes,
  };
}
