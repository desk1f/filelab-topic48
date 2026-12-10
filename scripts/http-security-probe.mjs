// HTTP security probes: private paths, traversal and listing must never be served.
// Usage: node scripts/http-security-probe.mjs BASE_URL OUTPUT_JSON
import { writeFileSync } from 'node:fs';

const [baseArg, outArg] = process.argv.slice(2);
if (!baseArg || !outArg) {
  console.error('Usage: node scripts/http-security-probe.mjs BASE_URL OUTPUT_JSON');
  process.exit(2);
}
const base = new URL(baseArg);

async function probe(pathname) {
  const url = new URL(pathname, base);
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    const body = (await res.text()).slice(0, 4000);
    return { status: res.status, server: res.headers.get('server'), body };
  } catch (e) {
    return { status: null, error: String(e.cause?.code || e.message), body: '' };
  }
}

const jobs = await (await fetch(new URL('/api/jobs', base))).json();
const succeeded = jobs.jobs.find((j) => j.state === 'succeeded');
if (!succeeded) throw new Error('need at least one succeeded job for traversal probes');
const id = succeeded.id;

const probes = [
  { name: 'static page served', path: '/', expect: [200], mustContain: 'FileLab' },
  { name: 'health ok', path: '/api/health', expect: [200] },
  { name: 'index.html served', path: '/index.html', expect: [200] },
  { name: '.env not served', path: '/.env', expect: [404] },
  { name: '.git/config not served', path: '/.git/config', expect: [404] },
  { name: 'package.json not served', path: '/package.json', expect: [404] },
  { name: 'package-lock.json not served', path: '/package-lock.json', expect: [404] },
  { name: 'server.mjs not served', path: '/server.mjs', expect: [404] },
  { name: 'worker.mjs not served', path: '/worker.mjs', expect: [404] },
  { name: 'src/db.mjs not served', path: '/src/db.mjs', expect: [404] },
  { name: 'node_modules not served', path: '/node_modules/express/package.json', expect: [404] },
  { name: 'sqlite by name not served', path: '/filelab.sqlite', expect: [404] },
  { name: 'sqlite by path not served', path: '/var/lib/filelab/filelab.sqlite', expect: [404] },
  { name: 'env example not served', path: '/deploy/filelab.env.example', expect: [404] },
  { name: 'nginx_status not exposed', path: '/nginx_status', expect: [404] },
  { name: 'api root not listed', path: '/api/', expect: [404] },
  { name: 'unknown job result 404', path: '/api/jobs/does-not-exist/results/users-anon.csv', expect: [404] },
  { name: 'results dir not listed', path: `/api/jobs/${id}/results/`, expect: [404] },
  { name: 'encoded traversal out of results', path: `/api/jobs/${id}/results/..%2f..%2f..%2f..%2fetc%2fpasswd`, expect: [400, 404], mustNotContain: 'root:' },
  { name: 'encoded traversal out of jobs', path: '/api/jobs/..%2f..%2f..%2fetc%2fpasswd', expect: [400, 404], mustNotContain: 'root:' },
  { name: 'dot-segment traversal', path: `/api/jobs/${id}/results/%2e%2e/%2e%2e/%2e%2e/etc/passwd`, expect: [400, 404], mustNotContain: 'root:' },
  { name: 'double-slash traversal', path: `/api/jobs/${id}/results/....//....//etc/passwd`, expect: [400, 404], mustNotContain: 'root:' },
  { name: 'absolute path injection', path: `/api/jobs/${id}/results/%2fetc%2fpasswd`, expect: [400, 404], mustNotContain: 'root:' },
];

const results = [];
let failed = 0;
for (const p of probes) {
  const r = await probe(p.path);
  const ok = p.expect.includes(r.status)
    && (!p.mustContain || r.body.includes(p.mustContain))
    && (!p.mustNotContain || !r.body.includes(p.mustNotContain));
  results.push({ name: p.name, path: p.path, expected: p.expect, got: r.status, server: r.server ?? null, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${p.name}: HTTP ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
  if (!ok) failed++;
}
const summary = { probedAt: new Date().toISOString(), base: base.origin, jobId: id, results, outcome: failed ? 'failed' : 'passed' };
writeFileSync(outArg, JSON.stringify(summary, null, 2) + '\n');
console.log(`HTTP SECURITY PROBES ${summary.outcome.toUpperCase()} (${results.length - failed}/${results.length})`);
if (failed) process.exitCode = 1;
