import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

async function fixture(t) {
  const api = await startTestServer({ clock: () => new Date('2026-05-02T09:00:00+05:30') });
  t.after(api.close);
  addUser(api.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(api.db, { id: 2, role: 'manager', team: 'sales' });
  addUser(api.db, { id: 3, role: 'member', team: 'sales' });
  addUser(api.db, { id: 4, role: 'manager', team: 'accounts' });
  const insert = api.db.prepare(
    "INSERT INTO leads (name, email, message, team, owner_id, created_at) VALUES ('A', 'a@test.example', 'Hi', ?, ?, '2026-05-01T12:00:00.000Z')",
  );
  insert.run('sales', 2);
  insert.run('sales', 3);
  insert.run('sales', null);
  insert.run('accounts', 4);
  return api;
}

const permissions = [[1, [1, 2, 3, 4]], [2, [1, 2, 3]], [3, [2, 3]], [4, [4]]];

test('lists respect admin, team and member ownership rules', async (t) => {
  const { request } = await fixture(t);
  for (const [userId, allowed] of permissions) {
    const res = await request('/api/leads', { userId });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((lead) => lead.id).sort(), allowed);
  }
});

for (const method of ['GET', 'POST']) {
  test(`${method} on a lead enforces the same scope as the list`, async (t) => {
    const { request, db } = await fixture(t);
    for (const [userId, allowed] of permissions) {
      for (const id of [1, 2, 3, 4, 99]) {
        const path = '/api/leads/' + id + (method === 'POST' ? '/notes' : '');
        const res = await request(path, { method, userId, body: method === 'POST' ? { text: 'Hi' } : undefined });
        assert.equal(res.status, allowed.includes(id) ? (method === 'POST' ? 201 : 200) : 404);
      }
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes').get().n, method === 'POST' ? 10 : 0);
  });
}

test('only admins receive the complete digest and the scheduler can still send it', async (t) => {
  const { request, db } = await fixture(t);
  const send = (userId) => request('/api/internal/digest', { method: 'POST', userId });
  assert.equal((await send(2)).status, 403);
  assert.equal((await send(3)).status, 403);
  assert.equal((await send(99)).status, 401);
  const scheduled = await send();
  assert.deepEqual(scheduled.body, { date: '2026-05-01', count: 4 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  assert.equal((await send(1)).body.leads.length, 4);
});
