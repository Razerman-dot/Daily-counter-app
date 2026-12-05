/**
 * Unit tests for the extension's shared rules. Run: node --test extension/tests
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// URL exists in every browser/extension context; the bare vm sandbox needs it passed in.
const ctx = { globalThis: {}, URL };
ctx.self = ctx.globalThis;
vm.runInNewContext(fs.readFileSync(new URL('../lib.js', import.meta.url), 'utf8'), ctx);
const L = ctx.self.DCLib;

test('normalizeSite cleans up whatever is pasted', () => {
  assert.equal(L.normalizeSite('https://jobs.smartrecruiters.com/oneclick-ui/company/x?y=1'), 'jobs.smartrecruiters.com');
  assert.equal(L.normalizeSite('www.Indeed.com'), 'indeed.com');
  assert.equal(L.normalizeSite('  linkedin.com/jobs  '), 'linkedin.com');
  assert.equal(L.normalizeSite('*.greenhouse.io'), 'greenhouse.io');
  assert.equal(L.normalizeSite('http://localhost:5181/page'), 'localhost');
  for (const bad of ['', 'not a site', 'http://', 'foo', '...']) assert.equal(L.normalizeSite(bad), '', bad);
});

test('originsFor covers the site and its subdomains', () => {
  assert.deepEqual([...L.originsFor('example.com')], ['*://*.example.com/*']);
});

test('normalizeApiBase requires https (except localhost)', () => {
  assert.equal(L.normalizeApiBase('https://daily-counter-app.vercel.app/'), 'https://daily-counter-app.vercel.app');
  assert.equal(L.normalizeApiBase('http://localhost:5181/x'), 'http://localhost:5181');
  assert.equal(L.normalizeApiBase('http://evil.example.com'), '');
  assert.equal(L.normalizeApiBase('nonsense'), '');
});

test('counting keys are recognised', () => {
  assert.ok(L.KEY_PATTERN.test(`dck_${'a'.repeat(32)}`));
  assert.ok(!L.KEY_PATTERN.test('dck_short'));
  assert.ok(!L.KEY_PATTERN.test(`xyz_${'a'.repeat(32)}`));
});

test('amountForText: exact (case/space-insensitive) by default', () => {
  const s = { countText: 'Submit application', undoText: 'Withdraw', matchContains: false };
  assert.equal(L.amountForText('  SUBMIT   application ', s), 1);
  assert.equal(L.amountForText('Submit application now', s), 0);
  assert.equal(L.amountForText('withdraw', s), -1);
  assert.equal(L.amountForText('Save job', s), 0);
  assert.equal(L.amountForText('', s), 0);
});

test('amountForText: "contains" mode, undo wins when both match', () => {
  const s = { countText: 'Mark as applied', undoText: 'Unmark as applied', matchContains: true };
  assert.equal(L.amountForText('✓ Mark as applied', s), 1);
  assert.equal(L.amountForText('Unmark as applied', s), -1);
});

test('no button text configured means website clicks never count', () => {
  assert.equal(L.amountForText('Mark as applied', { countText: '', undoText: '', matchContains: true }), 0);
});
