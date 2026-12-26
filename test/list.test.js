import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test('listing 300 leads uses one data query plus authentication and preserves related fields', async (t) => {
  const api = await startTestServer();
  t.after(api.close);
  const { db } = api;
  addUser(db, { id: 1, role: 'admin', team: 'sales' });
  const insert = db.prepare('INSERT INTO leads (name, email, message, owner_id, created_at) VALUES (?, ?, ?, ?, ?)');
  for (let i = 1; i <= 300; i++) {
    insert.run('Lead ' + i, 'a@test.example', 'Hi', i % 2 ? null : 1, new Date(i * 1000).toISOString());
  }
  db.exec("INSERT INTO notes (lead_id, author_id, body) VALUES (300, 1, 'A'), (300, 1, 'B'), (299, 1, 'C')");

  const queries = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = prepare(sql);
    for (const method of ['get', 'all']) {
      const execute = statement[method].bind(statement);
      statement[method] = (...params) => {
        queries.push(sql);
        return execute(...params);
      };
    }
    return statement;
  };
  const res = await api.request('/api/leads', { userId: 1 });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 300);
  assert.deepEqual(res.body.slice(0, 3).map((l) => [l.id, l.owner_name, l.notes_count]), [
    [300, 'User 1', 2],
    [299, null, 1],
    [298, 'User 1', 0],
  ]);
  assert.equal(queries.length, 2);
});
