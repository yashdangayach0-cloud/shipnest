const express = require('express');
const db      = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

function getOrCreateInventory(seller_id, product_id) {
  let inv = db.prepare('SELECT * FROM inventory WHERE seller_id=? AND product_id=?').get(seller_id, product_id);
  if (!inv) {
    db.prepare('INSERT INTO inventory (seller_id, product_id) VALUES (?,?)').run(seller_id, product_id);
    inv = db.prepare('SELECT * FROM inventory WHERE seller_id=? AND product_id=?').get(seller_id, product_id);
  }
  return inv;
}

function logMovement(seller_id, product_id, type, delta, reason, actor, ref_id) {
  db.prepare(`
    INSERT INTO inventory_movements (seller_id, product_id, movement_type, qty_delta, reason, actor, reference_id)
    VALUES (?,?,?,?,?,?,?)
  `).run(seller_id, product_id, type, delta, reason || null, actor || null, ref_id || null);
}

// ── GET /api/inventory  — seller's inventory ──
router.get('/', auth, (req, res) => {
  const sid = req.user.role === 'admin' ? null : req.user.id;
  let sql = `
    SELECT p.id as product_id, p.seller_id, p.name, p.sku, p.category, p.image, p.seller_price, p.admin_price,
           COALESCE(i.qty_on_hand, 0) as qty_on_hand,
           COALESCE(i.qty_reserved, 0) as qty_reserved,
           COALESCE(i.qty_damaged, 0) as qty_damaged,
           COALESCE(i.qty_quarantine, 0) as qty_quarantine,
           COALESCE(i.low_stock_threshold, 5) as low_stock_threshold,
           COALESCE(i.bin_location, 'Hub-A1') as bin_location,
           i.updated_at,
           u.brand_name as seller_brand
    FROM products p
    LEFT JOIN inventory i ON i.product_id = p.id AND i.seller_id = p.seller_id
    JOIN users u ON p.seller_id = u.id
    WHERE p.status = 'approved'
  `;
  const params = [];
  if (sid) { sql += ' AND p.seller_id = ?'; params.push(sid); }
  sql += ' ORDER BY p.name ASC';
  res.json(db.prepare(sql).all(...params));
});

// ── GET /api/inventory/movements — audit trail ─
router.get('/movements', auth, (req, res) => {
  const sid = req.user.role === 'admin' ? null : req.user.id;
  let sql = `
    SELECT m.*, p.name as product_name, p.sku
    FROM inventory_movements m
    JOIN products p ON m.product_id = p.id
  `;
  const params = [];
  if (sid) { sql += ' WHERE m.seller_id = ?'; params.push(sid); }
  sql += ' ORDER BY m.created_at DESC LIMIT 100';
  res.json(db.prepare(sql).all(...params));
});

// ── POST /api/inventory/adjust — admin adjusts stock ──
router.post('/adjust', auth, adminOnly, (req, res) => {
  const { seller_id, product_id, qty_delta, type, reason } = req.body;
  if (!seller_id || !product_id || qty_delta === undefined)
    return res.status(400).json({ error: 'seller_id, product_id and qty_delta are required' });

  const inv = getOrCreateInventory(seller_id, product_id);
  const newQty = inv.qty_on_hand + parseInt(qty_delta);
  if (newQty < 0) return res.status(400).json({ error: 'Adjustment would result in negative stock' });

  db.prepare('UPDATE inventory SET qty_on_hand=?, updated_at=datetime("now") WHERE seller_id=? AND product_id=?')
    .run(newQty, seller_id, product_id);
  logMovement(seller_id, product_id, type || 'adjustment', parseInt(qty_delta), reason, 'admin', null);
  res.json({ message: 'Stock adjusted', new_qty: newQty });
});

// ── POST /api/inventory/receive — admin receives inbound shipment ──
router.post('/receive', auth, adminOnly, (req, res) => {
  const { shipment_id, lines } = req.body;
  // lines = [{ product_id, qty_received, condition, notes }]
  if (!shipment_id || !lines || !lines.length)
    return res.status(400).json({ error: 'shipment_id and lines required' });

  const shipment = db.prepare('SELECT * FROM inbound_shipments WHERE id=?').get(shipment_id);
  if (!shipment) return res.status(404).json({ error: 'Shipment not found' });

  let hasDiscrepancy = false;

  db.transaction(() => {
    for (const line of lines) {
      const { product_id, qty_received, condition, notes } = line;
      const expected = db.prepare(
        'SELECT qty_expected FROM inbound_shipment_lines WHERE shipment_id=? AND product_id=?'
      ).get(shipment_id, product_id);

      if (expected && expected.qty_expected !== qty_received) hasDiscrepancy = true;

      db.prepare(`
        UPDATE inbound_shipment_lines SET qty_received=?, condition=?, notes=? WHERE shipment_id=? AND product_id=?
      `).run(qty_received, condition || 'good', notes || null, shipment_id, product_id);

      const inv = getOrCreateInventory(shipment.seller_id, product_id);
      if (condition === 'damaged') {
        db.prepare('UPDATE inventory SET qty_damaged=qty_damaged+?, updated_at=datetime("now") WHERE seller_id=? AND product_id=?')
          .run(qty_received, shipment.seller_id, product_id);
        logMovement(shipment.seller_id, product_id, 'damaged', qty_received, 'Received damaged', 'admin', shipment_id);
      } else {
        db.prepare('UPDATE inventory SET qty_on_hand=qty_on_hand+?, updated_at=datetime("now") WHERE seller_id=? AND product_id=?')
          .run(qty_received, shipment.seller_id, product_id);
        logMovement(shipment.seller_id, product_id, 'inbound', qty_received, 'Received from inbound', 'admin', shipment_id);
      }
    }
    const newStatus = hasDiscrepancy ? 'discrepancy' : 'received';
    db.prepare('UPDATE inbound_shipments SET status=?, received_at=datetime("now") WHERE id=?')
      .run(newStatus, shipment_id);
  })();

  res.json({ message: hasDiscrepancy ? 'Received with discrepancies' : 'Received successfully' });
});

module.exports = router;
module.exports.getOrCreateInventory = getOrCreateInventory;
module.exports.logMovement          = logMovement;
