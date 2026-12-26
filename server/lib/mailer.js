// Enqueue synchronously when the outbox write must share a SQLite transaction.
export function createMailer(db, { delayMs = 25 } = {}) {
  function enqueue({ to, subject, body }) {
    db.prepare('INSERT INTO outbox (to_addr, subject, body) VALUES (?, ?, ?)').run(to, subject, body);
  }

  return {
    enqueue,
    async send(email) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      enqueue(email);
    },
  };
}
