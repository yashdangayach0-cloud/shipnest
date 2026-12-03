const express    = require('express');
const multer     = require('multer');
const path       = require('path');
const fs         = require('fs');
const db         = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

const router = express.Router();

// ── Multer config ──────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const baseDir = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/shipnest-data' : path.join(__dirname, '..'));
    const dir = path.join(baseDir, 'uploads/products');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `product_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files allowed'));
  }
});

// ── GET /api/products (public — approved only) ─
router.get('/', (req, res) => {
  const { category, search } = req.query;
  let sql = `
    SELECT p.*, u.name as seller_name, u.brand_name as store_name
    FROM products p
    JOIN users u ON p.seller_id = u.id
    WHERE p.status = 'approved'
  `;
  const params = [];
  if (category) { sql += ' AND p.category = ?'; params.push(category); }
  if (search)   { sql += ' AND (p.name LIKE ? OR p.description LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
  sql += ' ORDER BY p.updated_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── GET /api/products/seller — seller's own products
router.get('/seller', auth, (req, res) => {
  const products = db.prepare(
    'SELECT * FROM products WHERE seller_id = ? ORDER BY created_at DESC'
  ).all(req.user.id);
  res.json(products);
});

// ── GET /api/products/admin — all products for admin
router.get('/admin', auth, adminOnly, (req, res) => {
  const { status } = req.query;
  let sql = `
    SELECT p.*, u.name as seller_name, u.brand_name as store_name, u.email as seller_email
    FROM products p
    JOIN users u ON p.seller_id = u.id
  `;
  const params = [];
  if (status) { sql += ' WHERE p.status = ?'; params.push(status); }
  sql += ' ORDER BY p.created_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// ── GET /api/products/:id ──────────────────────
router.get('/:id', (req, res) => {
  const p = db.prepare(`
    SELECT p.*, u.name as seller_name, u.brand_name as store_name
    FROM products p JOIN users u ON p.seller_id = u.id
    WHERE p.id = ?
  `).get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Product not found' });
  res.json(p);
});

// ── POST /api/products — seller submits product ─
router.post('/', auth, upload.single('image'), (req, res) => {
  const { name, description, category, seller_price } = req.body;

  if (!name || !seller_price)
    return res.status(400).json({ error: 'Product name and price are required' });

  const price = parseFloat(seller_price);
  if (isNaN(price) || price <= 0)
    return res.status(400).json({ error: 'Invalid price' });

  const image = req.file ? req.file.filename : null;
  const sku = (req.body.sku && req.body.sku.trim()) || `SKU-${Date.now().toString(36).toUpperCase()}`;

  const result = db.prepare(
    'INSERT INTO products (seller_id, name, sku, description, category, seller_price, image) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(req.user.id, name, sku, description || '', category || 'Other', price, image);

  res.status(201).json({ id: result.lastInsertRowid, message: 'Product submitted for review' });
});

// ── PUT /api/products/:id — seller edits pending product
router.put('/:id', auth, upload.single('image'), (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  if (product.seller_id !== req.user.id) return res.status(403).json({ error: 'Not your product' });
  if (product.status === 'approved') return res.status(400).json({ error: 'Cannot edit an approved product' });

  const { name, description, category, seller_price } = req.body;
  const image = req.file ? req.file.filename : product.image;

  db.prepare(`
    UPDATE products SET name=?, description=?, category=?, seller_price=?, image=?, status='pending', updated_at=datetime('now')
    WHERE id=?
  `).run(name || product.name, description ?? product.description, category || product.category,
         parseFloat(seller_price) || product.seller_price, image, req.params.id);

  res.json({ message: 'Product updated and resubmitted for review' });
});

// ── DELETE /api/products/:id — seller deletes own product
router.delete('/:id', auth, (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });

  // Admin can delete any; seller can only delete their own
  if (req.user.role !== 'admin' && product.seller_id !== req.user.id)
    return res.status(403).json({ error: 'Not your product' });

  db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  res.json({ message: 'Product deleted' });
});

// ── PATCH /api/products/:id/review — admin approves/rejects
router.patch('/:id/review', auth, adminOnly, (req, res) => {
  const { status, admin_price, reject_reason } = req.body;

  if (!['approved', 'rejected'].includes(status))
    return res.status(400).json({ error: 'Status must be approved or rejected' });

  if (status === 'approved' && (!admin_price || isNaN(parseFloat(admin_price))))
    return res.status(400).json({ error: 'Admin price is required when approving' });

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });

  db.prepare(`
    UPDATE products SET status=?, admin_price=?, reject_reason=?, updated_at=datetime('now')
    WHERE id=?
  `).run(status, status === 'approved' ? parseFloat(admin_price) : null, reject_reason || null, req.params.id);

  res.json({ message: `Product ${status}` });
});

// ── GET /api/products/admin/stats ─────────────
router.get('/admin/stats', auth, adminOnly, (req, res) => {
  const stats = {
    total:    db.prepare("SELECT COUNT(*) as c FROM products").get().c,
    pending:  db.prepare("SELECT COUNT(*) as c FROM products WHERE status='pending'").get().c,
    approved: db.prepare("SELECT COUNT(*) as c FROM products WHERE status='approved'").get().c,
    rejected: db.prepare("SELECT COUNT(*) as c FROM products WHERE status='rejected'").get().c,
    sellers:  db.prepare("SELECT COUNT(*) as c FROM users WHERE role='seller'").get().c,
  };
  res.json(stats);
});

module.exports = router;
