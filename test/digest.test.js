import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

for (const zone of ['UTC', 'Asia/Kolkata']) {
  test(`digest includes exactly the previous IST day on a ${zone} host`, async (t) => {
    const original = process.env.TZ;
    process.env.TZ = zone;
    t.after(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });
    const clock = () => new Date('2026-01-01T09:00:00+05:30');
    const api = await startTestServer({ clock });
    t.after(api.close);
    addUser(api.db, { id: 1, role: 'admin', team: 'sales' });
    const insert = api.db.prepare('INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)');
    for (const [name, time] of [
      ['Before', '2025-12-30T18:29:59.999Z'],
      ['Start', '2025-12-30T18:30:00.000Z'],
      ['Late', '2025-12-31T18:29:59.999Z'],
      ['After', '2025-12-31T18:30:00.000Z'],
    ]) {
      insert.run(name, 'person@test.example', 'Hello', time);
    }

    const res = await api.request('/api/internal/digest', { method: 'POST', userId: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.body.date, '2025-12-31');
    assert.deepEqual(res.body.leads.map((lead) => lead.name), ['Start', 'Late']);
    assert.equal(res.body.count, 2);
    const emails = api.db.prepare('SELECT body FROM outbox').all();
    assert.equal(emails.length, 1);
    assert.match(emails[0].body, /Start[\s\S]*Late/);
    assert.doesNotMatch(emails[0].body, /Before|After/);
  });
}
