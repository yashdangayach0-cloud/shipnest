const express = require('express');
const db      = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

function nextInvoiceNumber() {
  const last = db.prepare("SELECT invoice_number FROM invoices ORDER BY id DESC LIMIT 1").get();
  if (!last) return 'INV-0001';
  const n = parseInt(last.invoice_number.split('-')[1] || '0') + 1;
  return 'INV-' + String(n).padStart(4, '0');
}

// ── GET /api/billing/charges — seller's charges ──
router.get('/charges', auth, (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const { seller_id, period } = req.query;
  let sql = 'SELECT * FROM charges WHERE 1=1';
  const params = [];
  if (!isAdmin) { sql += ' AND seller_id=?'; params.push(req.user.id); }
  else if (seller_id) { sql += ' AND seller_id=?'; params.push(seller_id); }
  if (period) { sql += ' AND billing_period=?'; params.push(period); }
  sql += ' ORDER BY created_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── POST /api/billing/charges — admin adds a charge ──
router.post('/charges', auth, adminOnly, (req, res) => {
  const { seller_id, order_id, charge_type, description, quantity, unit_price, tax, billing_period } = req.body;
  if (!seller_id || !charge_type || unit_price === undefined)
    return res.status(400).json({ error: 'seller_id, charge_type and unit_price required' });
  const qty   = parseFloat(quantity) || 1;
  const total = qty * parseFloat(unit_price);
  db.prepare(`
    INSERT INTO charges (seller_id, order_id, charge_type, description, quantity, unit_price, total, tax, billing_period)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).run(seller_id, order_id || null, charge_type, description || '', qty, parseFloat(unit_price), total, parseFloat(tax)||0, billing_period || null);
  res.status(201).json({ message: 'Charge recorded' });
});

// ── GET /api/billing/invoices ──────────────────
router.get('/invoices', auth, (req, res) => {
  const isAdmin = req.user.role === 'admin';
  let sql = `SELECT i.*, u.brand_name as seller_brand, u.email as seller_email FROM invoices i JOIN users u ON i.seller_id = u.id WHERE 1=1`;
  const params = [];
  if (!isAdmin) { sql += ' AND i.seller_id=?'; params.push(req.user.id); }
  sql += ' ORDER BY i.created_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── POST /api/billing/invoices — admin generates invoice ──
router.post('/invoices', auth, adminOnly, (req, res) => {
  const { seller_id, billing_period, notes } = req.body;
  if (!seller_id || !billing_period)
    return res.status(400).json({ error: 'seller_id and billing_period required' });

  // Sum uninvoiced charges for this seller/period
  const charges = db.prepare(
    "SELECT * FROM charges WHERE seller_id=? AND billing_period=? AND invoice_id IS NULL"
  ).all(seller_id, billing_period);

  if (!charges.length)
    return res.status(400).json({ error: 'No uninvoiced charges for this period' });

  const subtotal = charges.reduce((s,c) => s + c.total, 0);
  const tax      = charges.reduce((s,c) => s + (c.tax || 0), 0);
  const total    = subtotal + tax;
  const inv_num  = nextInvoiceNumber();

  const result = db.prepare(`
    INSERT INTO invoices (seller_id, invoice_number, billing_period, subtotal, tax, total, notes, due_date)
    VALUES (?,?,?,?,?,?,?, date('now','+15 days'))
  `).run(seller_id, inv_num, billing_period, subtotal, tax, total, notes || null);

  db.prepare('UPDATE charges SET invoice_id=? WHERE seller_id=? AND billing_period=? AND invoice_id IS NULL')
    .run(result.lastInsertRowid, seller_id, billing_period);

  res.status(201).json({ id: result.lastInsertRowid, invoice_number: inv_num, total });
});

// ── PATCH /api/billing/invoices/:id — mark paid ──
router.patch('/invoices/:id', auth, adminOnly, (req, res) => {
  const { status, notes } = req.body;
  const paid_at = status === 'paid' ? "datetime('now')" : null;
  db.prepare(`UPDATE invoices SET status=?, notes=?, paid_at=${paid_at ? paid_at : 'paid_at'} WHERE id=?`)
    .run(status, notes || null, req.params.id);
  res.json({ message: 'Invoice updated' });
});

// ── GET /api/billing/summary — running cost ledger ──
router.get('/summary', auth, (req, res) => {
  const sid = req.user.role === 'admin' ? req.query.seller_id : req.user.id;
  if (!sid) return res.status(400).json({ error: 'seller_id required' });

  const byType = db.prepare(`
    SELECT charge_type, SUM(total) as total FROM charges WHERE seller_id=? GROUP BY charge_type
  `).all(sid);

  const totalSpend = byType.reduce((s,r) => s + r.total, 0);
  const unpaidInvoices = db.prepare("SELECT SUM(total) as t FROM invoices WHERE seller_id=? AND status='unpaid'").get(sid);

  res.json({ by_type: byType, total_spend: totalSpend, unpaid: unpaidInvoices?.t || 0 });
});

module.exports = router;
