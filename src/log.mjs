// Structured JSON-line logging to stdout (captured by journald on Linux).
// NEVER pass file contents, emails, original uids or the alias mapping here.
export function log(event, fields = {}) {
  const record = { time: new Date().toISOString(), event, pid: process.pid, ...fields };
  process.stdout.write(JSON.stringify(record) + '\n');
}
