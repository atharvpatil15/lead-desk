export function saveEnquiry(db, mailer, { name, email, phone, message, team, submissionId }) {
  // No async work between BEGIN and COMMIT on the shared connection.
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare(
      `INSERT INTO leads (name, email, phone, message, team, submission_id)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(submission_id) DO NOTHING`,
    ).run(name, email, phone, message, team, submissionId);

    if (!result.changes) {
      const existing = db.prepare(
        `SELECT id FROM leads WHERE submission_id = ?
         AND name = ? AND email = ? AND phone IS ? AND message = ? AND team = ?`,
      ).get(submissionId, name, email, phone, message, team);
      db.exec('COMMIT');
      return existing ? { id: existing.id, created: false } : null;
    }

    mailer.enqueue({
      to: email,
      subject: 'Thanks for your enquiry',
      body: `Hi ${name}, thanks for getting in touch. Our ${team} team will reply shortly.`,
    });
    db.exec('COMMIT');
    return { id: Number(result.lastInsertRowid), created: true };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
