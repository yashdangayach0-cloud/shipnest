const path    = require('path');
const fs      = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors    = require('cors');
const { JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD } = require('./config');

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── API routes FIRST ───────────────────────────
app.use('/api/auth',      require('./routes/auth'));
app.use('/api/products',  require('./routes/products'));
app.use('/api/feedback',  require('./routes/feedback'));
app.use('/api/orders',    require('./routes/orders'));
app.use('/api/inventory', require('./routes/inventory'));
app.use('/api/inbound',   require('./routes/inbound'));
app.use('/api/returns',   require('./routes/returns'));
app.use('/api/billing',   require('./routes/billing'));

// ── Seller management (admin) ──────────────────
app.get('/api/sellers', (req, res) => {
  const db  = require('./db');
  const jwt = require('jsonwebtoken');
  const header = req.headers['authorization'];
  if (!header) return res.status(401).json({ error: 'No token' });
  try {
    const user = jwt.verify(header.replace('Bearer ',''), JWT_SECRET);
    if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const { status } = req.query;
    let sql = "SELECT id,name,email,phone,brand_name,business_category,onboarding_status,plan,plan_status,free_orders_used,created_at FROM users WHERE role='seller'";
    const params = [];
    if (status) { sql += ' AND onboarding_status=?'; params.push(status); }
    sql += ' ORDER BY created_at DESC';
    res.json(db.prepare(sql).all(...params));
  } catch { res.status(401).json({ error: 'Invalid token' }); }
});

app.patch('/api/sellers/:id/status', (req, res) => {
  const db  = require('./db');
  const jwt = require('jsonwebtoken');
  const header = req.headers['authorization'];
  if (!header) return res.status(401).json({ error: 'No token' });
  try {
    const user = jwt.verify(header.replace('Bearer ',''), JWT_SECRET);
    if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const { onboarding_status, onboarding_note, plan } = req.body;
    db.prepare('UPDATE users SET onboarding_status=?, onboarding_note=?, plan=? WHERE id=?')
      .run(onboarding_status, onboarding_note || null, plan || 'pay_as_you_go', req.params.id);
    res.json({ message: 'Seller status updated' });
  } catch { res.status(401).json({ error: 'Invalid token' }); }
});

// ── Health check ───────────────────────────────
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date() }));

// ── Static ─────────────────────────────────────
const dataDir = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/shipnest-data' : __dirname);
const uploadsDir = path.join(dataDir, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
app.use('/uploads', express.static(uploadsDir));

const rootDir = path.join(__dirname, '..');
const staticFiles = {
  '/': path.join(__dirname, '..', 'index.html'),
  '/index.html': path.join(__dirname, '..', 'index.html'),
  '/admin.html': path.join(__dirname, '..', 'admin.html'),
  '/customer.html': path.join(__dirname, '..', 'customer.html'),
  '/login.html': path.join(__dirname, '..', 'login.html'),
  '/seller.html': path.join(__dirname, '..', 'seller.html'),
  '/css/style.css': path.join(__dirname, '..', 'css', 'style.css'),
  '/js/main.js': path.join(__dirname, '..', 'js', 'main.js'),
  '/js/feedback.js': path.join(__dirname, '..', 'js', 'feedback.js'),
  '/assets/shipnest-logo.jpg': path.join(__dirname, '..', 'assets', 'shipnest-logo.jpg'),
};

Object.entries(staticFiles).forEach(([route, filePath]) => {
  app.get(route, (req, res) => res.sendFile(filePath));
});

app.use(express.static(rootDir));
app.get('/{*splat}', (req, res) => {
  if (path.extname(req.path)) return res.status(404).send('Not found');
  res.sendFile(path.join(__dirname, '..', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

if (!process.env.VERCEL && require.main === module) {
  const PORT = process.env.PORT || 3001;
  app.listen(PORT, () => {
    console.log(`\n🚀 ShipNest server  →  http://localhost:${PORT}`);
    console.log(`   Admin  →  ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}\n`);
  });
}

module.exports = app;
