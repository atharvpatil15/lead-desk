import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { startTestServer, addUser, applyHistoricalMigration } from './helpers.js';

test('upgrading through 003 recovers old notes, preserves edited content and accepts new notes', async (t) => {
  const db = openDb();
  applyHistoricalMigration(db, '001_init.sql');
  applyHistoricalMigration(db, '002_notes.sql');
  addUser(db, { id: 1, role: 'admin', team: 'sales' });
  db.exec("INSERT INTO leads (name, email, message) VALUES ('A', 'a@test.example', 'Hello')");
  db.exec("INSERT INTO notes (lead_id, author_id, body) VALUES (1, 1, 'Original'), (1, 1, 'Old draft')");
  applyHistoricalMigration(db, '003_notes_content.sql');
  assert.equal(db.prepare('SELECT content FROM notes WHERE id = 1').get().content, null);
  db.exec("UPDATE notes SET content = 'Edited' WHERE id = 2");

  const api = await startTestServer({ db });
  t.after(api.close);
  const readNotes = async () => {
    const res = await api.request('/api/leads/1', { userId: 1 });
    assert.equal(res.status, 200);
    return res.body.notes.sort((a, b) => a.id - b.id).map((note) => note.text);
  };
  assert.deepEqual(await readNotes(), ['Original', 'Edited']);
  assert.equal(db.prepare('SELECT content FROM notes WHERE id = 1').get().content, 'Original');
  const created = await api.request('/api/leads/1/notes', { method: 'POST', userId: 1, body: { text: 'New' } });
  assert.equal(created.status, 201);
  assert.deepEqual(await readNotes(), ['Original', 'Edited', 'New']);
  db.exec("INSERT INTO notes (lead_id, author_id, body) VALUES (1, 1, 'Legacy writer')");
  assert.deepEqual(await readNotes(), ['Original', 'Edited', 'New', 'Legacy writer']);
});
