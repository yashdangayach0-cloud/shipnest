const express = require('express');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const db      = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();

function makeToken(user) {
  if (!process.env.JWT_SECRET) {
    const err = new Error('Server configuration error: JWT_SECRET is not set');
    err.status = 500;
    throw err;
  }
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

// ── POST /api/auth/register ────────────────────
router.post('/register', (req, res) => {
  const {
    name, email, password, phone, role,
    brand_name, store_name, business_category, address,
    instagram_url, whatsapp_url, shopify_url,
    pickup_address, city_pin, expected_orders_day, sku_count,
    packaging_pref, fragile_flag
  } = req.body;

  if (!name || !email || !password)
    return res.status(400).json({ error: 'Name, email and password are required' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters' });

  const userRole = role === 'customer' ? 'customer' : 'seller';
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) return res.status(409).json({ error: 'Email already registered' });

  const hash = bcrypt.hashSync(password, 10);
  const bname = brand_name || store_name || '';
  const result = db.prepare(`
    INSERT INTO users
      (name, email, phone, password, role, brand_name, business_category, address,
       instagram_url, whatsapp_url, shopify_url, pickup_address, city_pin,
       expected_orders_day, sku_count, packaging_pref, fragile_flag, onboarding_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    name, email.toLowerCase(), phone || '', hash, userRole, bname,
    business_category || '', address || '',
    instagram_url || '', whatsapp_url || '', shopify_url || '',
    pickup_address || '', city_pin || '',
    parseInt(expected_orders_day) || null, parseInt(sku_count) || null,
    packaging_pref || 'standard', fragile_flag ? 1 : 0,
    userRole === 'seller' ? 'pending_review' : 'active'
  );

  const user = { id: result.lastInsertRowid, name, email, role: userRole, brand_name: bname };
  res.json({ token: makeToken(user), user });
});

// ── POST /api/auth/login ───────────────────────
router.post('/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ error: 'Email and password are required' });

  if (email === process.env.ADMIN_EMAIL && password === process.env.ADMIN_PASSWORD) {
    const user = { id: 0, email, role: 'admin', name: 'Admin' };
    return res.json({ token: makeToken(user), user });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user) return res.status(401).json({ error: 'Invalid email or password' });

  const match = bcrypt.compareSync(password, user.password);
  if (!match) return res.status(401).json({ error: 'Invalid email or password' });

  const payload = {
    id: user.id, email: user.email, role: user.role, name: user.name,
    brand_name: user.brand_name, onboarding_status: user.onboarding_status
  };
  res.json({ token: makeToken(payload), user: payload });
});

// ── GET /api/auth/me ───────────────────────────
router.get('/me', auth, (req, res) => {
  if (req.user.role === 'admin')
    return res.json({ id: 0, name: 'Admin', email: req.user.email, role: 'admin' });
  const user = db.prepare(
    'SELECT id,name,email,role,brand_name,phone,onboarding_status,plan,plan_status,free_orders_used,created_at FROM users WHERE id = ?'
  ).get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

// ── PUT /api/auth/profile — seller updates profile
router.put('/profile', auth, (req, res) => {
  if (req.user.role !== 'seller')
    return res.status(403).json({ error: 'Sellers only' });
  const {
    name, phone, brand_name, business_category,
    instagram_url, whatsapp_url, shopify_url,
    pickup_address, city_pin, expected_orders_day,
    packaging_pref, fragile_flag
  } = req.body;
  db.prepare(`
    UPDATE users SET
      name=?, phone=?, brand_name=?, business_category=?,
      instagram_url=?, whatsapp_url=?, shopify_url=?,
      pickup_address=?, city_pin=?, expected_orders_day=?,
      packaging_pref=?, fragile_flag=?
    WHERE id=?
  `).run(
    name, phone, brand_name, business_category,
    instagram_url, whatsapp_url, shopify_url,
    pickup_address, city_pin, parseInt(expected_orders_day) || null,
    packaging_pref, fragile_flag ? 1 : 0,
    req.user.id
  );
  res.json({ message: 'Profile updated' });
});

module.exports = router;
