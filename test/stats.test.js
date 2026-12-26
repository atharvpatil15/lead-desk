import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('stats agree across instances and roll over at IST midnight without a write', async (t) => {
  let now = new Date('2026-05-10T23:59:59.999+05:30');
  const clock = () => now;
  const first = await startTestServer({ clock });
  t.after(first.close);
  const second = await startTestServer({ clock, db: first.db });
  t.after(second.close);
  const created = await first.request('/api/leads', {
    method: 'POST', body: { name: 'Sam', email: 'sam@test.example', message: 'Quote' },
  });
  assert.equal(created.status, 201);
  // SQLite's default timestamp uses the real clock, so set it to the fixture time.
  first.db.prepare('UPDATE leads SET created_at = ? WHERE id = ?').run(now.toISOString(), created.body.id);
  const count = async (app) => (await app.request('/api/stats')).body.leadsToday;
  assert.equal(await count(first), 1);
  assert.equal(await count(second), 1);
  const restarted = await startTestServer({ clock, db: first.db });
  t.after(restarted.close);
  assert.equal(await count(restarted), 1);
  now = new Date('2026-05-11T00:00:00+05:30');
  assert.equal(await count(first), 0);
  assert.equal(await count(second), 0);
});
