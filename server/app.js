import express from 'express';
import { createMailer } from './lib/mailer.js';
import { leadScope } from './lib/access.js';
import { runDigest } from './lib/digest.js';
import { istDay } from './lib/ist.js';
import { saveEnquiry } from './lib/enquiries.js';

const TEAMS = ['sales', 'accounts'];

export function createApp({ db, mailer = createMailer(db), clock = () => new Date() } = {}) {
  const app = express();
  app.use(express.json());

  function currentUser(req) {
    const id = Number(req.get('x-user-id'));
    if (!id) return null;
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
  }

  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    req.user = user;
    next();
  }

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/users', (req, res) => {
    res.json(db.prepare('SELECT id, name, role, team FROM users ORDER BY id').all());
  });

  // Public enquiry form.
  app.post('/api/leads', (req, res) => {
    const { name, email, phone, message, team, submission_id } = req.body ?? {};
    if (
      typeof name !== 'string' || !name.trim() ||
      typeof email !== 'string' || !email.includes('@') ||
      typeof message !== 'string' || !message.trim()
    ) {
      return res.status(400).json({ error: 'Name, a valid email and a message are required' });
    }
    if (phone != null && typeof phone !== 'string') {
      return res.status(400).json({ error: 'Invalid phone number' });
    }
    if (submission_id != null && (typeof submission_id !== 'string' || !submission_id.trim())) {
      return res.status(400).json({ error: 'Invalid submission ID' });
    }

    const result = saveEnquiry(db, mailer, {
      name: name.trim(),
      email: email.trim(),
      phone: phone ?? null,
      message: message.trim(),
      team: TEAMS.includes(team) ? team : 'sales',
      submissionId: submission_id ?? null,
    });
    if (!result) return res.status(409).json({ error: 'Submission ID already used for another enquiry' });
    res.status(result.created ? 201 : 200).json({ id: result.id });
  });

  app.get('/api/stats', (req, res) => {
    const { start, end } = istDay(clock());
    const stats = db
      .prepare('SELECT COUNT(*) AS leadsToday FROM leads WHERE created_at >= ? AND created_at < ?')
      .get(start.toISOString(), end.toISOString());
    res.json(stats);
  });

  app.get('/api/leads', requireUser, (req, res) => {
    const scope = leadScope(req.user);
    const leads = db
      .prepare(
        `SELECT leads.*, owner.name AS owner_name,
                (SELECT COUNT(*) FROM notes WHERE notes.lead_id = leads.id) AS notes_count
         FROM leads LEFT JOIN users AS owner ON owner.id = leads.owner_id
         WHERE ${scope.where} ORDER BY leads.created_at DESC`,
      )
      .all(...scope.params);
    res.json(leads);
  });

  function requireVisibleLead(req, res, next) {
    const scope = leadScope(req.user);
    const lead = db
      .prepare(`SELECT * FROM leads WHERE id = ? AND (${scope.where})`)
      .get(Number(req.params.id), ...scope.params);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    req.lead = lead;
    next();
  }

  app.get('/api/leads/:id', requireUser, requireVisibleLead, (req, res) => {
    const lead = req.lead;
    const notes = db
      .prepare(
        `SELECT notes.id, COALESCE(notes.content, notes.body) AS text, notes.created_at, users.name AS author
         FROM notes JOIN users ON users.id = notes.author_id
         WHERE notes.lead_id = ? ORDER BY notes.created_at`,
      )
      .all(lead.id);

    res.json({ ...lead, notes });
  });

  app.post('/api/leads/:id/notes', requireUser, requireVisibleLead, (req, res) => {
    const text = req.body?.text?.trim();
    if (!text) return res.status(400).json({ error: 'Note text is required' });

    const result = db
      .prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)')
      .run(req.lead.id, req.user.id, text, text);
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  // Called by the scheduler every morning at 9:00 AM IST.
  app.post('/api/internal/digest', async (req, res) => {
    if (req.get('x-user-id') !== undefined) {
      const user = currentUser(req);
      if (!user) return res.status(401).json({ error: 'Not signed in' });
      if (user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
      return res.json(await runDigest(db, mailer, clock()));
    }
    // The scheduler needs delivery confirmation only.
    const { date, count } = await runDigest(db, mailer, clock());
    res.json({ date, count });
  });

  return app;
}
