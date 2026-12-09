// Unit tests for the topic 48 domain module. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { anonymize48, compareCodePoints, TopicError } from '../src/anonymize48.mjs';

const KIT = new URL('../kit/', import.meta.url);
const fx = (name) => readFileSync(new URL(`fixtures/48/${name}`, KIT));
const expectedFacts = JSON.parse(readFileSync(new URL('cases/48/expected.json', KIT), 'utf8')).facts;

const buf = (s) => Buffer.from(s, 'utf8');
const run = (users, orders) => anonymize48([{ content: buf(users) }, { content: buf(orders) }]);
const runBuffers = (users, orders) => anonymize48([{ content: users }, { content: orders }]);
const artifact = (res, name) => res.artifacts.find((a) => a.name === name);
const text = (res, name) => artifact(res, name).data.toString('utf8');
const rows = (res, name) => parse(text(res, name), { skip_empty_lines: false });

function expectCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof TopicError, `expected TopicError, got ${err}`);
    assert.equal(err.code, code);
    return true;
  });
}

test('main fixture case matches expected.json facts and literal outputs', () => {
  const res = runBuffers(fx('users.csv'), fx('orders.csv'));
  assert.equal(text(res, 'users-anon.csv'), 'uid,email\nu0001,REDACTED\nu0002,REDACTED\n');
  assert.equal(text(res, 'orders-anon.csv'), 'oid,uid,item\nO1,u0001,x\nO2,u0001,y\nO3,u0002,z\n');
  const users = rows(res, 'users-anon.csv').slice(1);
  const orders = rows(res, 'orders-anon.csv').slice(1);
  assert.deepEqual(users.map((r) => r[0]), expectedFacts.userIds);
  assert.deepEqual(orders.map((r) => r[1]), expectedFacts.orderUserIds);
  assert.deepEqual(users.map((r) => r[1]), expectedFacts.emails);
  assert.deepEqual(res.report.ordersPerUser, expectedFacts.ordersPerUser);
  assert.equal(res.report.users, 2);
  assert.equal(res.report.orders, 3);
  assert.equal(res.report.ordersPerUserPreserved, true);
  assert.deepEqual(res.artifacts.map((a) => a.name), ['users-anon.csv', 'orders-anon.csv', 'report.json']);
});

test('rerun of identical inputs gives identical aliases and bytes', () => {
  const a = runBuffers(fx('users.csv'), fx('orders.csv'));
  const b = runBuffers(fx('users.csv'), fx('orders.csv'));
  for (const name of ['users-anon.csv', 'orders-anon.csv', 'report.json']) {
    assert.deepEqual(artifact(a, name).data, artifact(b, name).data);
  }
});

test('sorting is by code points, not input row order; extra user and orders', () => {
  const users = 'uid,email\nb,b@x.test\nA,a@x.test\n10,ten@x.test\n2,two@x.test\nz,z@x.test\n';
  const orders = 'oid,uid,item\nO1,b,i1\nO2,10,i2\nO3,A,i3\nO4,b,i4\nO5,z,i5\nO6,2,i6\nO7,10,i7\n';
  const res = run(users, orders);
  // code point order: "10" < "2" < "A" < "b" < "z"
  const usersOut = rows(res, 'users-anon.csv').slice(1);
  assert.deepEqual(usersOut.map((r) => r[0]), ['u0004', 'u0003', 'u0001', 'u0002', 'u0005']); // input row order kept
  const ordersOut = rows(res, 'orders-anon.csv').slice(1);
  assert.deepEqual(ordersOut.map((r) => r[1]), ['u0004', 'u0001', 'u0003', 'u0004', 'u0005', 'u0002', 'u0001']);
  assert.deepEqual(ordersOut.map((r) => r[0]), ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7']); // oid unchanged
  assert.deepEqual(ordersOut.map((r) => r[2]), ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7']); // item unchanged
  assert.deepEqual(res.report.ordersPerUser, [2, 1, 1, 2, 1]); // per alias u0001..u0005
});

// Dedicated test required by the assignment: pins the chosen sorting rule for
// "2" vs "10". Technical assumption (not teacher-mandated): uid is an arbitrary
// string, ordered by Unicode code points, so "10" < "2" (NOT numeric order).
test('sorting rule pinned for "2" and "10": string order, "10" before "2"', () => {
  const users = 'uid,email\n2,two@x.test\n10,ten@x.test\n';
  const orders = 'oid,uid,item\nO1,2,x\nO2,10,y\nO3,2,z\n';
  const res = run(users, orders);
  const usersOut = rows(res, 'users-anon.csv').slice(1);
  assert.deepEqual(usersOut.map((r) => r[0]), ['u0002', 'u0001']); // row order kept: 2 -> u0002, 10 -> u0001
  const ordersOut = rows(res, 'orders-anon.csv').slice(1);
  assert.deepEqual(ordersOut.map((r) => r[1]), ['u0002', 'u0001', 'u0002']);
  assert.deepEqual(res.report.ordersPerUser, [1, 2]); // u0001 (=10): 1 order, u0002 (=2): 2 orders
});

test('code point order differs from UTF-16 unit order (U+FFFF vs U+10000)', () => {
  assert.ok(compareCodePoints('￿', '\u{10000}') < 0);
  assert.ok('￿' > '\u{10000}'); // default JS comparison is the wrong one here
  const users = 'uid,email\n\u{10000},a@x.test\n￿,b@x.test\n';
  const orders = 'oid,uid,item\nO1,\u{10000},x\nO2,￿,y\n';
  const res = run(users, orders);
  const usersOut = rows(res, 'users-anon.csv').slice(1);
  assert.deepEqual(usersOut.map((r) => r[0]), ['u0002', 'u0001']);
  const ordersOut = rows(res, 'orders-anon.csv').slice(1);
  assert.deepEqual(ordersOut.map((r) => r[1]), ['u0002', 'u0001']);
});

test('order referencing a missing uid fails the whole job', () => {
  const users = 'uid,email\n10,a@x.test\n';
  const orders = 'oid,uid,item\nO1,10,x\nO2,99,y\n';
  expectCode(() => run(users, orders), 'unknown_user');
});

test('duplicate users.uid is rejected', () => {
  const users = 'uid,email\n10,a@x.test\n10,b@x.test\n';
  const orders = 'oid,uid,item\nO1,10,x\n';
  expectCode(() => run(users, orders), 'duplicate_uid');
});

test('header-only orders table is valid and yields zero counts', () => {
  const res = run('uid,email\n10,a@x.test\n20,b@x.test\n', 'oid,uid,item\n');
  assert.equal(res.report.orders, 0);
  assert.deepEqual(res.report.ordersPerUser, [0, 0]);
  assert.equal(text(res, 'orders-anon.csv'), 'oid,uid,item\n');
});

test('header-only users and orders tables are valid (documented choice)', () => {
  const res = run('uid,email\n', 'oid,uid,item\n');
  assert.equal(res.report.users, 0);
  assert.equal(res.report.orders, 0);
  assert.deepEqual(res.report.ordersPerUser, []);
  assert.equal(text(res, 'users-anon.csv'), 'uid,email\n');
});

test('quotes, comma and newline inside fields survive parsing and rewriting', () => {
  const users = 'uid,email\n10,"""last, first""@x.test"\n';
  const orders = 'oid,uid,item\n"O""1",10,"a,b\nc"\n';
  const res = run(users, orders);
  const ordersOut = rows(res, 'orders-anon.csv').slice(1);
  assert.deepEqual(ordersOut, [['O"1', 'u0001', 'a,b\nc']]);
  assert.equal(text(res, 'users-anon.csv'), 'uid,email\nu0001,REDACTED\n');
  // the rewritten item must be quoted again on output
  assert.ok(text(res, 'orders-anon.csv').includes('"a,b\nc"'));
});

test('invalid UTF-8 is rejected strictly', () => {
  const badUsers = Buffer.concat([buf('uid,email\n10,'), Buffer.from([0xff, 0xfe])]);
  expectCode(() => runBuffers(badUsers, buf('oid,uid,item\n')), 'invalid_utf8');
  const badOrders = Buffer.concat([buf('oid,uid,item\nO1,10,'), Buffer.from([0xc0, 0x80])]);
  expectCode(() => runBuffers(buf('uid,email\n10,a@x.test\n'), badOrders), 'invalid_utf8');
});

test('UTF-8 BOM is accepted and stripped', () => {
  const res = run('﻿uid,email\n10,a@x.test\n', 'oid,uid,item\nO1,10,x\n');
  assert.equal(text(res, 'users-anon.csv'), 'uid,email\nu0001,REDACTED\n');
});

test('wrong headers are rejected', () => {
  expectCode(() => run('uid,name\n10,a\n', 'oid,uid,item\n'), 'invalid_header');
  expectCode(() => run('email,uid\na@x.test,10\n', 'oid,uid,item\n'), 'invalid_header');
  expectCode(() => run('uid,email\n10,a@x.test\n', 'oid,uid\nO1,10\n'), 'invalid_header');
});

test('duplicate column names are rejected', () => {
  expectCode(() => run('uid,uid\n10,10\n', 'oid,uid,item\n'), 'duplicate_column');
  expectCode(() => run('uid,email\n10,a@x.test\n', 'oid,uid,uid\nO1,10,10\n'), 'duplicate_column');
});

test('empty and malformed CSV are rejected', () => {
  expectCode(() => run('', 'oid,uid,item\n'), 'invalid_csv');
  expectCode(() => run('uid,email\n', ''), 'invalid_csv');
  expectCode(() => run('uid,email\n10\n', 'oid,uid,item\n'), 'invalid_csv'); // ragged row
  expectCode(() => run('uid,email\n10,a@x.test,extra\n', 'oid,uid,item\n'), 'invalid_csv');
  expectCode(() => run('uid,email\n10,a@x.test\n\n20,b@x.test\n', 'oid,uid,item\n'), 'invalid_csv'); // blank line
  expectCode(() => run('uid,email\n10,"unterminated\n', 'oid,uid,item\n'), 'invalid_csv');
});

test('wrong number of input files is rejected', () => {
  expectCode(() => anonymize48([{ content: buf('uid,email\n') }]), 'wrong_file_count');
  expectCode(() => anonymize48([
    { content: buf('uid,email\n') },
    { content: buf('oid,uid,item\n') },
    { content: buf('x\n') },
  ]), 'wrong_file_count');
});

test('empty uid strings are allowed and unique (documented choice)', () => {
  const res = run('uid,email\n,a@x.test\n', 'oid,uid,item\nO1,,x\n');
  assert.equal(text(res, 'users-anon.csv'), 'uid,email\nu0001,REDACTED\n');
  assert.deepEqual(res.report.ordersPerUser, [1]);
});

test('no original emails, uids or mapping leak into artifacts or report', () => {
  const res = runBuffers(fx('users.csv'), fx('orders.csv'));
  const reportJson = text(res, 'report.json');
  const all = res.artifacts.map((a) => a.data.toString('utf8')).join('\n');
  for (const secret of ['one@example.test', 'two@example.test', 'REDACTED@example']) {
    assert.ok(!all.includes(secret), `artifact leak: ${secret}`);
  }
  assert.ok(!reportJson.includes('one@example.test'));
  assert.ok(!reportJson.includes('10'));
  assert.ok(!reportJson.includes('20'));
  assert.ok(!reportJson.toLowerCase().includes('mapping'));
  assert.ok(!('mapping' in res) && !('aliasByUid' in res));
});

test('error messages never contain uid values or file content', () => {
  try {
    run('uid,email\nsecret-uid-123,a@x.test\n', 'oid,uid,item\nO1,other-uid-456,x\n');
    assert.fail('expected unknown_user');
  } catch (err) {
    assert.equal(err.code, 'unknown_user');
    assert.ok(!err.message.includes('secret-uid-123'));
    assert.ok(!err.message.includes('other-uid-456'));
  }
  try {
    run('uid,email\nsecret-uid-123,a@x.test\nsecret-uid-123,b@x.test\n', 'oid,uid,item\n');
    assert.fail('expected duplicate_uid');
  } catch (err) {
    assert.equal(err.code, 'duplicate_uid');
    assert.ok(!err.message.includes('secret-uid-123'));
  }
});

test('integrity holds for a larger generated set (40 users, 200 orders)', () => {
  const uids = Array.from({ length: 40 }, (_, i) => `id${(i * 7) % 40}`);
  const users = 'uid,email\n' + uids.map((u, i) => `${u},user${i}@x.test`).join('\n') + '\n';
  const orderRows = Array.from({ length: 200 }, (_, i) => {
    const u = uids[(i * 13) % 40];
    return `O${i},${u},item${i}`;
  });
  const orders = 'oid,uid,item\n' + orderRows.join('\n') + '\n';
  const res = run(users, orders);
  // independent expectation: sort uids by code points in the test itself
  const sorted = [...uids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); // ASCII: same as code points
  const alias = new Map(sorted.map((u, i) => [u, 'u' + String(i + 1).padStart(4, '0')]));
  const expectedCounts = sorted.map((u) => orderRows.filter((r) => r.split(',')[1] === u).length);
  assert.deepEqual(res.report.ordersPerUser, expectedCounts);
  const ordersOut = rows(res, 'orders-anon.csv').slice(1);
  assert.equal(ordersOut.length, 200);
  ordersOut.forEach((row, i) => {
    const src = orderRows[i].split(',');
    assert.equal(row[0], src[0]);
    assert.equal(row[1], alias.get(src[1]));
    assert.equal(row[2], src[2]);
  });
  const usersOut = rows(res, 'users-anon.csv').slice(1);
  usersOut.forEach((row, i) => {
    assert.equal(row[0], alias.get(uids[i]));
    assert.equal(row[1], 'REDACTED');
  });
});
