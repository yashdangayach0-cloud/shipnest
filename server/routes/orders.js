const express = require('express');
const db      = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

const ORDER_STATUSES = ['placed','confirmed','packing','packed','dispatched','in_transit','delivered','returned'];

// ── POST /api/orders  — customer places order ──
router.post('/', auth, (req, res) => {
  if (req.user.role !== 'customer')
    return res.status(403).json({ error: 'Only customers can place orders' });

  const { product_id, quantity, address } = req.body;
  if (!product_id || !address)
    return res.status(400).json({ error: 'Product and delivery address are required' });

  const product = db.prepare("SELECT * FROM products WHERE id = ? AND status = 'approved'").get(product_id);
  if (!product) return res.status(404).json({ error: 'Product not found or not available' });

  const qty   = parseInt(quantity) || 1;
  const total = product.admin_price * qty;

  const result = db.prepare(
    'INSERT INTO orders (customer_id, product_id, quantity, total_price, address) VALUES (?, ?, ?, ?, ?)'
  ).run(req.user.id, product_id, qty, total, address);

  res.status(201).json({ id: result.lastInsertRowid, message: 'Order placed successfully!' });
});

// ── GET /api/orders/mine  — customer's own orders ──
router.get('/mine', auth, (req, res) => {
  if (req.user.role !== 'customer')
    return res.status(403).json({ error: 'Customers only' });

  const orders = db.prepare(`
    SELECT o.*, p.name as product_name, p.image as product_image,
           p.category, p.admin_price
    FROM orders o
    JOIN products p ON o.product_id = p.id
    WHERE o.customer_id = ?
    ORDER BY o.placed_at DESC
  `).all(req.user.id);

  res.json(orders);
});

// ── GET /api/orders/:id  — single order detail ──
router.get('/:id', auth, (req, res) => {
  const order = db.prepare(`
    SELECT o.*, p.name as product_name, p.image as product_image,
           p.category, p.admin_price,
           u.name as customer_name, u.email as customer_email, u.phone as customer_phone
    FROM orders o
    JOIN products p ON o.product_id = p.id
    JOIN users    u ON o.customer_id = u.id
    WHERE o.id = ?
  `).get(req.params.id);

  if (!order) return res.status(404).json({ error: 'Order not found' });

  // Customer can only see their own; admin sees all
  if (req.user.role === 'customer' && order.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Not your order' });

  res.json(order);
});

// ── GET /api/orders  — admin: all orders ──
router.get('/', auth, adminOnly, (req, res) => {
  const { status } = req.query;
  let sql = `
    SELECT o.*, p.name as product_name, p.image as product_image,
           u.name as customer_name, u.email as customer_email, u.phone as customer_phone
    FROM orders o
    JOIN products p ON o.product_id = p.id
    JOIN users    u ON o.customer_id = u.id
  `;
  const params = [];
  if (status) { sql += ' WHERE o.status = ?'; params.push(status); }
  sql += ' ORDER BY o.placed_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── PATCH /api/orders/:id/status  — admin advances status ──
router.patch('/:id/status', auth, adminOnly, (req, res) => {
  const { status, tracking_note } = req.body;
  if (!ORDER_STATUSES.includes(status))
    return res.status(400).json({ error: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });

  const order = db.prepare('SELECT id FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  db.prepare(`
    UPDATE orders SET status = ?, tracking_note = ?, updated_at = datetime('now') WHERE id = ?
  `).run(status, tracking_note || null, req.params.id);

  res.json({ message: `Order updated to ${status}` });
});

// ── GET /api/orders/admin/stats  — analytics ──
router.get('/admin/stats', auth, adminOnly, (req, res) => {
  const statuses = ORDER_STATUSES.reduce((acc, s) => {
    acc[s] = db.prepare(`SELECT COUNT(*) as c FROM orders WHERE status = ?`).get(s).c;
    return acc;
  }, {});

  const revenue = db.prepare(`SELECT COALESCE(SUM(total_price),0) as r FROM orders WHERE status != 'returned'`).get().r;
  const today   = db.prepare(`SELECT COUNT(*) as c FROM orders WHERE date(placed_at) = date('now')`).get().c;
  const total   = db.prepare(`SELECT COUNT(*) as c FROM orders`).get().c;

  // Last 7 days order counts
  const trend = db.prepare(`
    SELECT date(placed_at) as day, COUNT(*) as count
    FROM orders
    WHERE placed_at >= datetime('now', '-7 days')
    GROUP BY date(placed_at)
    ORDER BY day ASC
  `).all();

  res.json({ statuses, revenue, today, total, trend });
});

module.exports = router;
