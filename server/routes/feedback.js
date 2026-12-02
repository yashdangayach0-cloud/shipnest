const express  = require('express');
const db       = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

// ── POST /api/feedback  (public — anyone submits) ─
router.post('/', (req, res) => {
  const { name, email, type, rating, comment } = req.body;

  if (!name || !email || !comment)
    return res.status(400).json({ error: 'Name, email and comment are required' });

  const r = parseInt(rating);
  if (isNaN(r) || r < 1 || r > 5)
    return res.status(400).json({ error: 'Rating must be between 1 and 5' });

  const allowed = ['customer', 'seller'];
  const feedType = allowed.includes(type) ? type : 'customer';

  db.prepare(
    'INSERT INTO feedback (name, email, type, rating, comment) VALUES (?, ?, ?, ?, ?)'
  ).run(name.trim(), email.toLowerCase().trim(), feedType, r, comment.trim());

  res.status(201).json({ message: 'Thank you for your feedback!' });
});

// ── GET /api/feedback/public  (landing page — replied + show_public only) ─
router.get('/public', (req, res) => {
  const rows = db.prepare(
    `SELECT id, name, type, rating, comment, admin_reply, created_at
     FROM feedback
     WHERE show_public = 1 AND admin_reply IS NOT NULL
     ORDER BY created_at DESC
     LIMIT 20`
  ).all();
  res.json(rows);
});

// ── GET /api/feedback/check?email=  (person checks if admin replied) ─
router.get('/check', (req, res) => {
  const { email } = req.query;
  if (!email) return res.status(400).json({ error: 'Email required' });
  const rows = db.prepare(
    `SELECT id, name, type, rating, comment, admin_reply, created_at, replied_at
     FROM feedback WHERE email = ? ORDER BY created_at DESC`
  ).all(email.toLowerCase().trim());
  res.json(rows);
});

// ── GET /api/feedback  (admin — all feedback) ─
router.get('/', auth, adminOnly, (req, res) => {
  const { replied } = req.query;
  let sql = 'SELECT * FROM feedback';
  const params = [];
  if (replied === 'yes')  { sql += ' WHERE admin_reply IS NOT NULL'; }
  if (replied === 'no')   { sql += ' WHERE admin_reply IS NULL'; }
  sql += ' ORDER BY created_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── GET /api/feedback/stats  (admin) ─
router.get('/stats', auth, adminOnly, (req, res) => {
  res.json({
    total:     db.prepare("SELECT COUNT(*) as c FROM feedback").get().c,
    pending:   db.prepare("SELECT COUNT(*) as c FROM feedback WHERE admin_reply IS NULL").get().c,
    replied:   db.prepare("SELECT COUNT(*) as c FROM feedback WHERE admin_reply IS NOT NULL").get().c,
    public:    db.prepare("SELECT COUNT(*) as c FROM feedback WHERE show_public = 1").get().c,
    avg:       db.prepare("SELECT ROUND(AVG(rating),1) as a FROM feedback").get().a || 0,
  });
});

// ── PATCH /api/feedback/:id/reply  (admin replies + toggles public) ─
router.patch('/:id/reply', auth, adminOnly, (req, res) => {
  const { admin_reply, show_public } = req.body;

  if (!admin_reply || !admin_reply.trim())
    return res.status(400).json({ error: 'Reply text is required' });

  const row = db.prepare('SELECT id FROM feedback WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Feedback not found' });

  db.prepare(
    `UPDATE feedback
     SET admin_reply = ?, show_public = ?, replied_at = datetime('now')
     WHERE id = ?`
  ).run(admin_reply.trim(), show_public ? 1 : 0, req.params.id);

  res.json({ message: 'Reply saved' });
});

// ── PATCH /api/feedback/:id/toggle-public  (admin toggles visibility) ─
router.patch('/:id/toggle-public', auth, adminOnly, (req, res) => {
  const row = db.prepare('SELECT id, show_public FROM feedback WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Feedback not found' });
  db.prepare('UPDATE feedback SET show_public = ? WHERE id = ?')
    .run(row.show_public ? 0 : 1, req.params.id);
  res.json({ show_public: !row.show_public });
});

// ── DELETE /api/feedback/:id  (admin deletes) ─
router.delete('/:id', auth, adminOnly, (req, res) => {
  db.prepare('DELETE FROM feedback WHERE id = ?').run(req.params.id);
  res.json({ message: 'Deleted' });
});

module.exports = router;
