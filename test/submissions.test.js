import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { startTestServer, applyHistoricalMigration } from './helpers.js';

const enquiry = { name: 'A', email: 'a@test.example', message: 'Hello', submission_id: 'form-1' };
const submit = (api, body = enquiry) => api.request('/api/leads', { method: 'POST', body });
const counts = (db) => [
  db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
  db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n,
];

test('concurrent submissions across connections and later retries create one lead and one email', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  const path = join(dir, 'shared.db');
  const first = await startTestServer({ db: openDb(path) });
  const second = await startTestServer({ db: openDb(path) });
  t.after(async () => {
    await Promise.all([first.close(), second.close()]);
    first.db.close();
    second.db.close();
    rmSync(dir, { recursive: true });
  });
  const results = await Promise.all([submit(first), submit(second), submit(first)]);
  results.push(await submit(second));
  assert.deepEqual(counts(first.db), [1, 1]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 201]);
  assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
  assert.equal((await submit(first, { ...enquiry, message: 'Changed' })).status, 409);
  assert.deepEqual(counts(first.db), [1, 1]);
});

test('distinct IDs and independent legacy enquiries remain separate', async (t) => {
  const api = await startTestServer();
  t.after(api.close);
  for (const submission_id of ['one', 'two', undefined, undefined]) {
    assert.equal((await submit(api, { ...enquiry, submission_id })).status, 201);
  }
  assert.deepEqual(counts(api.db), [4, 4]);
  for (const submission_id of ['  ', 7, {}]) {
    assert.equal((await submit(api, { ...enquiry, submission_id })).status, 400);
  }
  assert.deepEqual(counts(api.db), [4, 4]);
});

test('upgrading with historical duplicates preserves rows and replays the first lead', async (t) => {
  const db = openDb();
  applyHistoricalMigration(db, '001_init.sql');
  const insert = db.prepare('INSERT INTO leads (name, email, message, submission_id) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 2; i++) insert.run('A', 'a@test.example', 'Hello', 'form-1');
  const api = await startTestServer({ db });
  t.after(api.close);
  const res = await submit(api);
  assert.deepEqual(counts(db), [2, 0]);
  assert.equal(res.body.id, 1);
  assert.equal(db.prepare('SELECT submission_id FROM duplicate_submission_keys WHERE lead_id = 2').get().submission_id, 'form-1');
});

test('a failed outbox insert rolls back the lead and permits a retry', async (t) => {
  const api = await startTestServer();
  t.after(api.close);
  api.db.exec("CREATE TRIGGER fail_mail BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT, 'mail failed'); END");
  assert.equal((await submit(api)).status, 500);
  assert.deepEqual(counts(api.db), [0, 0]);
  api.db.exec('DROP TRIGGER fail_mail');
  assert.equal((await submit(api)).status, 201);
  assert.deepEqual(counts(api.db), [1, 1]);
});
