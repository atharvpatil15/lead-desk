import { readFileSync } from 'node:fs';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';

// Recreate an already deployed schema before testing an upgrade.
export function applyHistoricalMigration(db, name) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  db.exec(readFileSync(new URL('../server/migrations/' + name, import.meta.url), 'utf8'));
  db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(name, new Date().toISOString());
}

// Starts the API on a random port with an in-memory database by default.
export async function startTestServer({ clock, db = openDb(':memory:') } = {}) {
  migrate(db);
  const app = createApp({ db, mailer: createMailer(db, { delayMs: 5 }), clock });
  app.set('env', 'test');
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(path, { method = 'GET', body, userId } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(userId ? { 'x-user-id': String(userId) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  return { db, request, close: () => new Promise((r) => server.close(r)) };
}

export function addUser(db, { id, role, team }) {
  db.prepare('INSERT INTO users (id, name, email, role, team) VALUES (?, ?, ?, ?, ?)').run(
    id,
    `User ${id}`,
    `user${id}@test.example`,
    role,
    team,
  );
}
