const express = require('express');
const db      = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

const RETURN_STATUSES = ['requested','in_transit','received_at_hub','inspection_pending','restock_approved','hold_damaged','redispatch_requested','closed'];

// ── POST /api/returns — create return ─────────
router.post('/', auth, (req, res) => {
  const { order_id, reason, return_tracking } = req.body;
  if (!order_id) return res.status(400).json({ error: 'order_id required' });

  const order = db.prepare('SELECT o.*, p.seller_id as product_seller_id FROM orders o JOIN products p ON o.product_id = p.id WHERE o.id=?').get(order_id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  if (req.user.role === 'customer' && order.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Not your order' });

  const seller_id = order.seller_id || order.product_seller_id || req.user.id;

  const result = db.prepare(`
    INSERT INTO returns (order_id, seller_id, reason, return_tracking)
    VALUES (?,?,?,?)
  `).run(order_id, seller_id, reason || null, return_tracking || null);

  db.prepare(`UPDATE orders SET status='returned', tracking_note=?, updated_at=datetime('now') WHERE id=?`)
    .run(reason ? `Return requested: ${reason}` : 'Return requested', order_id);

  res.status(201).json({ id: result.lastInsertRowid, message: 'Return requested' });
});

// ── GET /api/returns ───────────────────────────
router.get('/', auth, (req, res) => {
  const isAdmin = req.user.role === 'admin';
  let sql = `
    SELECT r.*, o.product_id, o.quantity, o.total_price, o.address, o.customer_id,
           p.name as product_name, p.sku,
           u.brand_name as seller_brand
    FROM returns r
    JOIN orders   o ON r.order_id  = o.id
    JOIN products p ON o.product_id = p.id
    JOIN users    u ON r.seller_id  = u.id
  `;
  const params = [];
  if (req.user.role === 'customer') { sql += ' WHERE o.customer_id = ?'; params.push(req.user.id); }
  else if (!isAdmin) { sql += ' WHERE r.seller_id = ?'; params.push(req.user.id); }
  sql += ' ORDER BY r.created_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── PATCH /api/returns/:id — admin updates return ──
router.patch('/:id', auth, adminOnly, (req, res) => {
  const { status, condition, decision, admin_notes, handling_fee } = req.body;
  if (status && !RETURN_STATUSES.includes(status))
    return res.status(400).json({ error: 'Invalid status' });

  const ret = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id);
  if (!ret) return res.status(404).json({ error: 'Return not found' });

  db.prepare(`
    UPDATE returns SET status=?, condition=?, decision=?, admin_notes=?, handling_fee=?, updated_at=datetime('now')
    WHERE id=?
  `).run(
    status || ret.status, condition || ret.condition,
    decision || ret.decision, admin_notes || ret.admin_notes,
    handling_fee ?? ret.handling_fee, req.params.id
  );

  // If restock approved — add back to inventory
  if (decision === 'restock' && status === 'restock_approved') {
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(ret.order_id);
    if (order) {
      db.prepare('UPDATE inventory SET qty_on_hand=qty_on_hand+?, updated_at=datetime("now") WHERE seller_id=? AND product_id=?')
        .run(order.quantity, order.seller_id || ret.seller_id, order.product_id);
      db.prepare(`INSERT INTO inventory_movements (seller_id, product_id, movement_type, qty_delta, reason, actor, reference_id) VALUES (?,?,?,?,?,?,?)`)
        .run(ret.seller_id, order.product_id, 'return_restock', order.quantity, 'Return restocked', 'admin', ret.id);
    }
  }

  res.json({ message: 'Return updated' });
});

// ── GET /api/returns/stats ─────────────────────
router.get('/stats', auth, adminOnly, (req, res) => {
  const stats = {};
  for (const s of RETURN_STATUSES) {
    stats[s] = db.prepare(`SELECT COUNT(*) as c FROM returns WHERE status=?`).get(s).c;
  }
  res.json({ statuses: stats, total: db.prepare('SELECT COUNT(*) as c FROM returns').get().c });
});

module.exports = router;
