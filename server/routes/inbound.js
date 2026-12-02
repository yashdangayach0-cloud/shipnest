const express = require('express');
const db      = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

// ── POST /api/inbound — seller creates inbound notice ──
router.post('/', auth, (req, res) => {
  if (req.user.role !== 'seller')
    return res.status(403).json({ error: 'Sellers only' });

  const { expected_date, delivery_method, notes, lines } = req.body;
  // lines = [{ product_id, qty_expected }]
  if (!lines || !lines.length)
    return res.status(400).json({ error: 'At least one product line is required' });

  const ref = 'SHP-' + Date.now();
  const result = db.prepare(`
    INSERT INTO inbound_shipments (seller_id, shipment_ref, expected_date, delivery_method, notes)
    VALUES (?,?,?,?,?)
  `).run(req.user.id, ref, expected_date || null, delivery_method || 'drop_off', notes || null);

  const sid = result.lastInsertRowid;
  for (const line of lines) {
    db.prepare('INSERT INTO inbound_shipment_lines (shipment_id, product_id, qty_expected) VALUES (?,?,?)')
      .run(sid, line.product_id, line.qty_expected);
  }
  res.status(201).json({ id: sid, shipment_ref: ref, message: 'Inbound shipment created' });
});

// ── GET /api/inbound — list shipments ──────────
router.get('/', auth, (req, res) => {
  const isAdmin = req.user.role === 'admin';
  let sql = `
    SELECT s.*, u.brand_name as seller_brand, u.name as seller_name
    FROM inbound_shipments s
    JOIN users u ON s.seller_id = u.id
  `;
  const params = [];
  if (!isAdmin) { sql += ' WHERE s.seller_id = ?'; params.push(req.user.id); }
  sql += ' ORDER BY s.created_at DESC';
  const shipments = db.prepare(sql).all(...params);

  // attach lines
  for (const s of shipments) {
    s.lines = db.prepare(`
      SELECT l.*, p.name as product_name, p.sku
      FROM inbound_shipment_lines l
      JOIN products p ON l.product_id = p.id
      WHERE l.shipment_id = ?
    `).all(s.id);
  }
  res.json(shipments);
});

// ── GET /api/inbound/:id ───────────────────────
router.get('/:id', auth, (req, res) => {
  const s = db.prepare(`
    SELECT s.*, u.brand_name as seller_brand, u.name as seller_name, u.email as seller_email
    FROM inbound_shipments s JOIN users u ON s.seller_id = u.id WHERE s.id = ?
  `).get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Shipment not found' });
  if (req.user.role !== 'admin' && s.seller_id !== req.user.id)
    return res.status(403).json({ error: 'Access denied' });
  s.lines = db.prepare(`
    SELECT l.*, p.name as product_name, p.sku, p.image
    FROM inbound_shipment_lines l JOIN products p ON l.product_id = p.id WHERE l.shipment_id = ?
  `).all(s.id);
  res.json(s);
});

// ── PATCH /api/inbound/:id/status — admin updates status ──
router.patch('/:id/status', auth, adminOnly, (req, res) => {
  const { status, notes } = req.body;
  const valid = ['pending','in_transit','received','discrepancy','closed'];
  if (!valid.includes(status))
    return res.status(400).json({ error: 'Invalid status' });
  db.prepare('UPDATE inbound_shipments SET status=?, notes=? WHERE id=?')
    .run(status, notes || null, req.params.id);
  res.json({ message: 'Status updated' });
});

module.exports = router;
