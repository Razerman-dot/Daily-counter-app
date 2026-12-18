/**
 * Full database backup in one encrypted file.
 *
 * File: "DCBK1" | salt(16) | iv(12) | AES-256-GCM(gzip(lines)) | tag(16)
 * The key comes from BACKUP_PASSWORD (scrypt). Lines are Extended JSON: a
 * header, every document as {c, d}, then a footer with totals. A wrong
 * password, a changed byte or a cut-off file all fail to open.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { mongo } from 'mongoose';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const scrypt = promisify(crypto.scrypt);
const { EJSON } = mongo.BSON;

const MAGIC = Buffer.from('DCBK1');
export const COLLECTIONS = ['users', 'counters', 'dailycounts'];
// One-time links and tap ids are short-lived; no reason to keep them.
const LEAVE_OUT = { users: { resetTokens: 0, verifyTokenHash: 0, verifyTokenExpires: 0 }, counters: {}, dailycounts: { ops: 0 } };

export function checkPassword(password) {
  if (!password || password.length < 16) throw new Error('BACKUP_PASSWORD must be at least 16 characters.');
}
const keyFrom = (password, salt) => scrypt(password, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export const totalsOf = (docs) => ({
  users: docs.users.length,
  counters: docs.counters.length,
  days: docs.dailycounts.length,
  counted: docs.dailycounts.reduce((s, d) => s + d.count, 0),
});

export async function readDatabase(db) {
  const docs = {};
  for (const c of COLLECTIONS) docs[c] = await db.collection(c).find({}, { projection: LEAVE_OUT[c] }).sort({ _id: 1 }).toArray();
  return docs;
}

export async function seal(docs, password) {
  checkPassword(password);
  const lines = [{ app: 'daily-counter', full: 1, at: new Date().toISOString() }];
  for (const c of COLLECTIONS) for (const d of docs[c]) lines.push({ c, d });
  lines.push({ end: totalsOf(docs) });
  const body = await gzip(lines.map((l) => EJSON.stringify(l, { relaxed: false })).join('\n'));
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', await keyFrom(password, salt), iv);
  return Buffer.concat([MAGIC, salt, iv, cipher.update(body), cipher.final(), cipher.getAuthTag()]);
}

export async function open(file, password) {
  checkPassword(password);
  if (file.length < 50 || !file.subarray(0, 5).equals(MAGIC)) throw new Error('This is not a Daily Counter backup file.');
  const d = crypto.createDecipheriv('aes-256-gcm', await keyFrom(password, file.subarray(5, 21)), file.subarray(21, 33));
  d.setAuthTag(file.subarray(-16));
  let body;
  try {
    body = Buffer.concat([d.update(file.subarray(33, -16)), d.final()]);
  } catch {
    throw new Error('Could not open the backup: wrong password, or the file is damaged.');
  }
  const lines = (await gunzip(body)).toString('utf8').split('\n').map((l) => EJSON.parse(l, { relaxed: false }));
  const docs = Object.fromEntries(COLLECTIONS.map((c) => [c, []]));
  for (const l of lines.slice(1, -1)) docs[l.c].push(EJSON.deserialize(EJSON.serialize(l.d)));
  const totals = totalsOf(docs);
  const end = EJSON.deserialize(EJSON.serialize(lines.at(-1).end ?? {}));
  if (JSON.stringify(totals) !== JSON.stringify(end)) throw new Error('The backup is incomplete.');
  return { at: lines[0].at, docs, totals };
}

/**
 * Put documents back. Refuses a database that already has users, unless
 * `missingOnly`: then only documents that no longer exist are added.
 */
export async function restoreInto(db, docs, { missingOnly = false } = {}) {
  if (!missingOnly && (await db.collection('users').countDocuments()) > 0) {
    throw new Error('That database already has users. Use --missing-only to add back only what is gone.');
  }
  const added = {};
  for (const c of COLLECTIONS) {
    added[c] = 0;
    for (let i = 0; i < docs[c].length; i += 1000) {
      const ops = docs[c].slice(i, i + 1000).map((d) => ({ updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true } }));
      try {
        added[c] += (await db.collection(c).bulkWrite(ops, { ordered: false })).upsertedCount;
      } catch (err) {
        // The same day/email exists under a new id: what is there now wins.
        if (err.code !== 11000) throw err;
        added[c] += err.result?.upsertedCount ?? 0;
      }
    }
  }
  return added;
}

export async function withDb(uri, fn) {
  if (!uri) throw new Error('The database address is missing.');
  const client = new mongo.MongoClient(uri, { serverSelectionTimeoutMS: 20_000 });
  try {
    await client.connect();
    return await fn(client.db());
  } finally {
    await client.close();
  }
}

export const readFile = (p) => fs.readFile(p);
export const writeFile = (p, b) => fs.writeFile(p, b, { mode: 0o600 });
