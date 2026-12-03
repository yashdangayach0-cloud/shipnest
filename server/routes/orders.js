const express = require('express');
const db      = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

const ORDER_STATUSES = ['placed','confirmed','packing','packed','dispatched','in_transit','delivered','returned'];

// ── POST /api/orders  — customer or seller places/creates order ──
router.post('/', auth, (req, res) => {
  if (!['customer', 'seller'].includes(req.user.role))
    return res.status(403).json({ error: 'Only customers or sellers can create orders' });

  const { product_id, quantity, address, recipient_name, recipient_phone, packaging_type } = req.body;
  if (!product_id || !address)
    return res.status(400).json({ error: 'Product and delivery address are required' });

  const product = db.prepare("SELECT * FROM products WHERE id = ? AND status = 'approved'").get(product_id);
  if (!product) return res.status(404).json({ error: 'Product not found or not available' });

  if (req.user.role === 'seller' && product.seller_id !== req.user.id)
    return res.status(403).json({ error: 'You can only create fulfillment orders for your own approved products' });

  const qty = Math.max(1, parseInt(quantity) || 1);
  const unitPrice = product.admin_price || product.seller_price || 0;
  const total = unitPrice * qty;
  const pkgType = packaging_type === 'branded' ? 'branded' : 'standard';
  const fulfilmentFee = 30;
  const packagingFee  = pkgType === 'branded' ? 15 : 5;
  const shippingFee   = 45;

  const customerId = req.user.role === 'customer' ? req.user.id : null;
  const sellerId   = product.seller_id;

  const result = db.prepare(`
    INSERT INTO orders
      (seller_id, customer_id, product_id, quantity, total_price, recipient_name, recipient_phone, address, packaging_type, fulfilment_fee, packaging_fee, shipping_fee)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sellerId,
    customerId,
    product_id,
    qty,
    total,
    recipient_name || (req.user.role === 'customer' ? req.user.name : 'Customer'),
    recipient_phone || '',
    address,
    pkgType,
    fulfilmentFee,
    packagingFee,
    shippingFee
  );

  const orderId = result.lastInsertRowid;
  const period = new Date().toISOString().slice(0, 7);
  db.prepare(`
    INSERT INTO charges (seller_id, order_id, charge_type, description, quantity, unit_price, total, billing_period)
    VALUES (?, ?, 'fulfilment', ?, 1, ?, ?, ?)
  `).run(
    sellerId,
    orderId,
    `Fulfilment, ${pkgType} packaging & shipping for Order #${orderId}`,
    fulfilmentFee + packagingFee + shippingFee,
    fulfilmentFee + packagingFee + shippingFee,
    period
  );

  res.status(201).json({ id: orderId, message: 'Order created successfully!' });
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

// ── GET /api/orders/seller — seller's orders ────
router.get('/seller', auth, (req, res) => {
  if (req.user.role !== 'seller' && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Sellers only' });

  const { status } = req.query;
  let sql = `
    SELECT o.*, p.name as product_name, p.sku as product_sku, p.image as product_image,
           p.category, COALESCE(p.admin_price, p.seller_price) as unit_price,
           COALESCE(o.recipient_name, u.name) as customer_name,
           u.email as customer_email
    FROM orders o
    JOIN products p ON o.product_id = p.id
    LEFT JOIN users u ON o.customer_id = u.id
    WHERE (o.seller_id = ? OR p.seller_id = ?)
  `;
  const params = [req.user.id, req.user.id];
  if (status && status !== 'all') { sql += ' AND o.status = ?'; params.push(status); }
  sql += ' ORDER BY o.placed_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── GET /api/orders/seller/stats — seller analytics ──
router.get('/seller/stats', auth, (req, res) => {
  if (req.user.role !== 'seller' && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Sellers only' });

  const sid = req.user.id;
  const rows = db.prepare(`
    SELECT o.*, p.category
    FROM orders o
    JOIN products p ON o.product_id = p.id
    WHERE o.seller_id = ? OR p.seller_id = ?
  `).all(sid, sid);

  const statuses = ORDER_STATUSES.reduce((acc, s) => {
    acc[s] = rows.filter(r => r.status === s).length;
    return acc;
  }, {});

  const revenue = rows.filter(r => r.status !== 'returned').reduce((s, r) => s + (r.total_price || 0), 0);
  const fulfilmentCosts = rows.reduce((s, r) => s + (r.fulfilment_fee || 0) + (r.packaging_fee || 0) + (r.shipping_fee || 0), 0);

  const byCategoryMap = {};
  for (const r of rows) {
    const cat = r.category || 'Other';
    if (!byCategoryMap[cat]) byCategoryMap[cat] = { category: cat, count: 0, revenue: 0 };
    byCategoryMap[cat].count += 1;
    byCategoryMap[cat].revenue += r.total_price || 0;
  }

  res.json({
    total: rows.length,
    revenue,
    fulfilment_costs: fulfilmentCosts,
    avg_order_value: rows.length ? revenue / rows.length : 0,
    statuses,
    by_category: Object.values(byCategoryMap).sort((a, b) => b.revenue - a.revenue)
  });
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
  const orderFees = db.prepare(`SELECT COALESCE(SUM(fulfilment_fee + packaging_fee + shipping_fee), 0) as f FROM orders`).get().f;
  const chargeFees = db.prepare(`SELECT COALESCE(SUM(total), 0) as f FROM charges`).get().f;
  const fulfilment_costs = Math.max(orderFees, chargeFees);

  const by_category = db.prepare(`
    SELECT COALESCE(p.category, 'Other') as category,
           COUNT(o.id) as count,
           COALESCE(SUM(o.total_price), 0) as revenue
    FROM orders o
    JOIN products p ON o.product_id = p.id
    GROUP BY COALESCE(p.category, 'Other')
    ORDER BY revenue DESC
    LIMIT 6
  `).all();

  const allAddresses = db.prepare(`SELECT address FROM orders`).all();
  const locCounts = {};
  for (const row of allAddresses) {
    const parts = String(row.address || '').split(',').map(s => s.trim()).filter(Boolean);
    const loc = parts.length > 1 ? parts[parts.length - 1].replace(/\d+/g, '').trim() || parts[0] : (parts[0] || 'Delhi-NCR');
    const key = loc.slice(0, 22) || 'Delhi-NCR';
    locCounts[key] = (locCounts[key] || 0) + 1;
  }
  const top_locations = Object.entries(locCounts)
    .map(([location, count]) => ({ location, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // Last 7 days order counts
  const trend = db.prepare(`
    SELECT date(placed_at) as day, COUNT(*) as count, COALESCE(SUM(total_price), 0) as revenue
    FROM orders
    WHERE placed_at >= datetime('now', '-7 days')
    GROUP BY date(placed_at)
    ORDER BY day ASC
  `).all();

  res.json({
    statuses,
    revenue,
    today,
    total,
    avg_order_value: total ? revenue / total : 0,
    fulfilment_costs,
    by_category,
    top_locations,
    trend
  });
});

// ── PATCH /api/orders/batch-status — admin bulk update ──
router.patch('/batch-status', auth, adminOnly, (req, res) => {
  const { ids, status, tracking_note } = req.body;
  if (!Array.isArray(ids) || !ids.length)
    return res.status(400).json({ error: 'ids array is required' });
  if (!ORDER_STATUSES.includes(status))
    return res.status(400).json({ error: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });

  const stmt = db.prepare(`
    UPDATE orders SET status = ?, tracking_note = COALESCE(?, tracking_note), updated_at = datetime('now') WHERE id = ?
  `);
  const updateMany = db.transaction((orderIds) => {
    for (const id of orderIds) {
      stmt.run(status, tracking_note || null, id);
    }
  });
  updateMany(ids);

  res.json({ message: `Updated ${ids.length} order(s) to ${status}` });
});

// ── GET /api/orders/:id  — single order detail ──
router.get('/:id', auth, (req, res) => {
  const order = db.prepare(`
    SELECT o.*, p.name as product_name, p.sku as product_sku, p.image as product_image,
           p.category, COALESCE(p.admin_price, p.seller_price) as admin_price, p.seller_id as product_seller_id,
           COALESCE(o.recipient_name, u.name) as customer_name,
           u.email as customer_email,
           COALESCE(o.recipient_phone, u.phone) as customer_phone
    FROM orders o
    JOIN products p ON o.product_id = p.id
    LEFT JOIN users u ON o.customer_id = u.id
    WHERE o.id = ?
  `).get(req.params.id);

  if (!order) return res.status(404).json({ error: 'Order not found' });

  if (req.user.role === 'customer' && order.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Not your order' });
  if (req.user.role === 'seller' && order.seller_id !== req.user.id && order.product_seller_id !== req.user.id)
    return res.status(403).json({ error: 'Not your order' });

  res.json(order);
});

// ── GET /api/orders  — admin: all orders ──
router.get('/', auth, adminOnly, (req, res) => {
  const { status } = req.query;
  let sql = `
    SELECT o.*, p.name as product_name, p.sku as product_sku, p.image as product_image,
           COALESCE(o.recipient_name, u.name) as customer_name,
           u.email as customer_email,
           COALESCE(o.recipient_phone, u.phone) as customer_phone
    FROM orders o
    JOIN products p ON o.product_id = p.id
    LEFT JOIN users u ON o.customer_id = u.id
  `;
  const params = [];
  if (status) { sql += ' WHERE o.status = ?'; params.push(status); }
  sql += ' ORDER BY o.placed_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── PATCH /api/orders/:id/status  — admin advances status ──
router.patch('/:id/status', auth, adminOnly, (req, res) => {
  const { status, tracking_note, courier_name, awb_number } = req.body;
  if (!ORDER_STATUSES.includes(status))
    return res.status(400).json({ error: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });

  const order = db.prepare('SELECT id FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  db.prepare(`
    UPDATE orders
    SET status = ?,
        tracking_note = COALESCE(?, tracking_note),
        courier_name = COALESCE(?, courier_name),
        awb_number = COALESCE(?, awb_number),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(status, tracking_note || null, courier_name || null, awb_number || null, req.params.id);

  res.json({ message: `Order updated to ${status}` });
});

module.exports = router;
