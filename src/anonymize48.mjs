// Topic 48: pseudonymization of linked CSV tables with referential integrity.
// Pure domain module: no HTTP, no filesystem, no logging.
// The uid -> alias mapping lives only in this function's memory and is never
// returned, logged or written to any artifact. This is educational
// pseudonymization, NOT full anonymization.
//
// Sorting rule (documented technical assumption, NOT a literal requirement of
// the assignment): original uid strings are ordered by Unicode code points
// (not UTF-16 code units, not numeric value, not locale). The assignment
// requires a deterministic, consistent uid -> alias mapping; the exact
// comparator is our documented choice (see README and the "2" vs "10" test).
// Aliases are u0001, u0002, ... in that order; the width grows past 9999.
//
// Documented behavior choices where the assignment is silent:
// - a header-only table (0 data rows) is valid for both roles;
// - uid/email/oid/item are exact strings: no trimming, no case folding,
//   empty strings are allowed (uniqueness of users.uid is still enforced);
// - a UTF-8 BOM is stripped by the decoder; invalid UTF-8 is rejected;
// - blank lines inside the CSV are rejected as malformed records;
// - header names and their order must match the role exactly;
// - error messages carry role names and 1-based data row numbers only,
//   never file content, uid values or emails.

import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';

export class TopicError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TopicError';
    this.code = code;
  }
}

const USERS_HEADER = ['uid', 'email'];
const ORDERS_HEADER = ['oid', 'uid', 'item'];

// Lexicographic comparison by Unicode code points. JS default string
// comparison uses UTF-16 code units, which orders U+10000 before U+FFFF;
// code point order is the opposite. Iterating a string yields code points.
export function compareCodePoints(a, b) {
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const ra = ia.next();
    const rb = ib.next();
    if (ra.done && rb.done) return 0;
    if (ra.done) return -1;
    if (rb.done) return 1;
    const ca = ra.value.codePointAt(0);
    const cb = rb.value.codePointAt(0);
    if (ca !== cb) return ca < cb ? -1 : 1;
  }
}

function decodeUtf8(content, role) {
  if (!(content instanceof Uint8Array)) {
    throw new TopicError('invalid_input', `${role}: content must be bytes`);
  }
  try {
    // fatal:true rejects invalid sequences; the BOM is stripped by default.
    return new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new TopicError('invalid_utf8', `${role}: input is not valid UTF-8`);
  }
}

function parseTable(text, role, expectedHeader) {
  let records;
  try {
    records = parse(text, {
      skip_empty_lines: false,
      relax_column_count: false,
      relax_quotes: false,
      trim: false,
    });
  } catch {
    // Never propagate parser messages: they may quote file content.
    throw new TopicError('invalid_csv', `${role}: malformed CSV (quoting, column count or blank line)`);
  }
  if (records.length === 0) {
    throw new TopicError('invalid_csv', `${role}: empty file, header row is required`);
  }
  const header = records[0];
  if (new Set(header).size !== header.length) {
    throw new TopicError('duplicate_column', `${role}: duplicate column names are forbidden`);
  }
  if (header.length !== expectedHeader.length || header.some((name, i) => name !== expectedHeader[i])) {
    throw new TopicError('invalid_header', `${role}: header must be exactly "${expectedHeader.join(',')}"`);
  }
  return records.slice(1);
}

// inputs: [{content: Uint8Array}, {content: Uint8Array}] in fixed role order:
// [0] users.csv (uid,email), [1] orders.csv (oid,uid,item).
// Returns {artifacts: [{name, data: Buffer}], report}. Throws TopicError.
export function anonymize48(inputs) {
  if (!Array.isArray(inputs) || inputs.length !== 2) {
    throw new TopicError('wrong_file_count', 'topic 48 requires exactly 2 files: users.csv then orders.csv');
  }
  const usersRows = parseTable(decodeUtf8(inputs[0].content, 'users.csv'), 'users.csv', USERS_HEADER);
  const ordersRows = parseTable(decodeUtf8(inputs[1].content, 'orders.csv'), 'orders.csv', ORDERS_HEADER);

  const seen = new Set();
  for (let i = 0; i < usersRows.length; i++) {
    const uid = usersRows[i][0];
    if (seen.has(uid)) {
      throw new TopicError('duplicate_uid', `users.csv: duplicate uid at data row ${i + 1}`);
    }
    seen.add(uid);
  }

  const sortedUids = [...seen].sort(compareCodePoints);
  const aliasByUid = new Map();
  sortedUids.forEach((uid, i) => aliasByUid.set(uid, 'u' + String(i + 1).padStart(4, '0')));

  const countBefore = new Map();
  for (let i = 0; i < ordersRows.length; i++) {
    const uid = ordersRows[i][1];
    if (!aliasByUid.has(uid)) {
      throw new TopicError('unknown_user', `orders.csv: data row ${i + 1} references a missing user`);
    }
    countBefore.set(uid, (countBefore.get(uid) ?? 0) + 1);
  }

  const usersOut = usersRows.map(([uid]) => [aliasByUid.get(uid), 'REDACTED']);
  const ordersOut = ordersRows.map(([oid, uid, item]) => [oid, aliasByUid.get(uid), item]);

  // Integrity check over ALL records: orders per user must survive the rewrite.
  const countAfter = new Map();
  for (const row of ordersOut) {
    countAfter.set(row[1], (countAfter.get(row[1]) ?? 0) + 1);
  }
  if (ordersOut.length !== ordersRows.length || usersOut.length !== usersRows.length) {
    throw new TopicError('integrity_check_failed', 'row count changed during transformation');
  }
  for (const [uid, alias] of aliasByUid) {
    if ((countBefore.get(uid) ?? 0) !== (countAfter.get(alias) ?? 0)) {
      throw new TopicError('integrity_check_failed', 'orders-per-user count changed during transformation');
    }
  }

  const report = {
    topic: '48',
    users: usersRows.length,
    orders: ordersRows.length,
    // Safe aggregate: counts in alias order u0001..uNNNN, no original ids.
    ordersPerUser: sortedUids.map((uid) => countAfter.get(aliasByUid.get(uid)) ?? 0),
    ordersPerUserPreserved: true,
  };

  const artifacts = [
    { name: 'users-anon.csv', data: Buffer.from(stringify(usersOut, { header: true, columns: USERS_HEADER }), 'utf8') },
    { name: 'orders-anon.csv', data: Buffer.from(stringify(ordersOut, { header: true, columns: ORDERS_HEADER }), 'utf8') },
    { name: 'report.json', data: Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8') },
  ];
  return { artifacts, report };
}
