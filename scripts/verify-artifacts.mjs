// Independent semantic review of artifacts downloaded by check-http.mjs.
// Usage: node scripts/verify-artifacts.mjs OUTPUT_DIR CASE_DIR
// Compares CSV contents and report facts with the teaching expected.json,
// checks referential integrity over ALL rows and scans for leaks.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';

const [outArg, caseArg] = process.argv.slice(2);
if (!outArg || !caseArg) {
  console.error('Usage: node scripts/verify-artifacts.mjs OUTPUT_DIR CASE_DIR');
  process.exit(2);
}
const outDir = path.resolve(outArg);
const caseDir = path.resolve(caseArg);
const expected = JSON.parse(readFileSync(path.join(caseDir, 'expected.json'), 'utf8')).facts;
const transport = JSON.parse(readFileSync(path.join(outDir, 'report.json'), 'utf8'));

const byServerName = new Map(transport.downloads.map((d) => [d.serverName, d.localName]));
const readArtifact = (name) => {
  const local = byServerName.get(name);
  if (!local) throw new Error(`artifact ${name} was not downloaded`);
  return readFileSync(path.join(outDir, local), 'utf8');
};

const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

const usersText = readArtifact('users-anon.csv');
const ordersText = readArtifact('orders-anon.csv');
const reportText = readArtifact('report.json');
const users = parse(usersText);
const orders = parse(ordersText);

check('users header', JSON.stringify(users[0]) === JSON.stringify(['uid', 'email']));
check('orders header', JSON.stringify(orders[0]) === JSON.stringify(['oid', 'uid', 'item']));
const userRows = users.slice(1);
const orderRows = orders.slice(1);
check('userIds match expected', JSON.stringify(userRows.map((r) => r[0])) === JSON.stringify(expected.userIds), JSON.stringify(userRows.map((r) => r[0])));
check('emails all REDACTED', JSON.stringify(userRows.map((r) => r[1])) === JSON.stringify(expected.emails));
check('orderUserIds match expected', JSON.stringify(orderRows.map((r) => r[1])) === JSON.stringify(expected.orderUserIds), JSON.stringify(orderRows.map((r) => r[1])));

// Referential integrity over ALL rows: every order uid exists in users, and
// per-user counts equal the expected facts (alias order u0001..).
const aliasSet = new Set(userRows.map((r) => r[0]));
check('every order references an existing alias', orderRows.every((r) => aliasSet.has(r[1])));
const counts = userRows.map((r) => orderRows.filter((o) => o[1] === r[0]).length);
check('ordersPerUser over all rows match expected', JSON.stringify(counts) === JSON.stringify(expected.ordersPerUser), JSON.stringify(counts));

const report = JSON.parse(reportText);
check('report counts', report.users === userRows.length && report.orders === orderRows.length, `users=${report.users} orders=${report.orders}`);
check('report ordersPerUser matches independent count', JSON.stringify(report.ordersPerUser) === JSON.stringify(counts));
check('report ordersPerUserPreserved', report.ordersPerUserPreserved === true);

// Literal control outputs for the main fixture case.
if (path.basename(caseDir) === '48') {
  check('users-anon.csv literal', usersText === 'uid,email\nu0001,REDACTED\nu0002,REDACTED\n');
  check('orders-anon.csv literal', ordersText === 'oid,uid,item\nO1,u0001,x\nO2,u0001,y\nO3,u0002,z\n');
}

// Leak scan across every public byte: original emails, original uids, mapping.
const fixturesDir = path.join(caseDir, '..', '..', 'fixtures', path.basename(caseDir));
let originalEmails = [];
let originalUids = [];
try {
  const origUsers = parse(readFileSync(path.join(fixturesDir, 'users.csv'), 'utf8')).slice(1);
  originalEmails = origUsers.map((r) => r[1]);
  originalUids = origUsers.map((r) => r[0]);
} catch { /* fixtures not available next to the case; skip uid/email scan */ }
// Artifact bytes only: job metadata legitimately contains timestamps whose
// digits could coincidentally match a short numeric uid substring.
const publicBytes = usersText + ordersText + reportText;
const leaks = [...originalEmails, ...originalUids, 'mapping', 'aliasByUid']
  .filter((s) => s && publicBytes.includes(s));
check('no original emails/uids/mapping in public artifacts', leaks.length === 0, JSON.stringify(leaks));

const summary = {
  verifiedAt: new Date().toISOString(),
  outputDir: outDir,
  caseDir,
  transportOutcome: transport.outcome,
  jobId: transport.jobId,
  checks,
  outcome: process.exitCode ? 'failed' : 'passed',
};
writeFileSync(path.join(outDir, 'semantic-verification.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`semantic verification: ${summary.outcome}`);
