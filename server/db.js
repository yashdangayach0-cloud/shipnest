const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/shipnest-data' : __dirname);
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'shipnest.db'));
try {
  db.pragma('journal_mode = WAL');
} catch {
  // Fallback if environment filesystem does not support WAL mode
}

db.exec(`
  -- ── Users ──────────────────────────────────────
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    email         TEXT    NOT NULL UNIQUE,
    phone         TEXT,
    password      TEXT    NOT NULL,
    role          TEXT    NOT NULL DEFAULT 'seller', -- 'seller' | 'admin' | 'customer'
    -- Seller profile fields
    brand_name    TEXT,
    legal_name    TEXT,
    business_category TEXT,
    instagram_url TEXT,
    whatsapp_url  TEXT,
    shopify_url   TEXT,
    pickup_address TEXT,
    city_pin      TEXT,
    expected_orders_day INTEGER,
    sku_count     INTEGER,
    packaging_pref TEXT DEFAULT 'standard', -- 'standard' | 'branded'
    fragile_flag  INTEGER DEFAULT 0,
    -- Onboarding state
    onboarding_status TEXT DEFAULT 'draft',
    -- 'draft' | 'otp_verified' | 'pending_review' | 'action_required' | 'active' | 'rejected' | 'suspended'
    onboarding_note TEXT,
    -- Plan
    plan          TEXT DEFAULT 'pay_as_you_go', -- 'starter' | 'growth' | 'scale' | 'pay_as_you_go'
    plan_status   TEXT DEFAULT 'trial',   -- 'trial' | 'active' | 'payment_failed' | 'past_due' | 'cancelled'
    free_orders_used INTEGER DEFAULT 0,   -- counts against first-20-free offer
    -- Customer fields
    address       TEXT,
    created_at    TEXT DEFAULT (datetime('now'))
  );

  -- ── Products / SKUs ────────────────────────────
  CREATE TABLE IF NOT EXISTS products (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id     INTEGER NOT NULL,
    name          TEXT    NOT NULL,
    sku           TEXT    NOT NULL,
    description   TEXT,
    category      TEXT,
    seller_price  REAL    NOT NULL,
    admin_price   REAL,
    weight_grams  INTEGER,
    fragile       INTEGER DEFAULT 0,
    image         TEXT,
    status        TEXT    DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
    reject_reason TEXT,
    created_at    TEXT DEFAULT (datetime('now')),
    updated_at    TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (seller_id) REFERENCES users(id)
  );

  -- ── Inventory ledger ───────────────────────────
  CREATE TABLE IF NOT EXISTS inventory (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id     INTEGER NOT NULL,
    product_id    INTEGER NOT NULL,
    qty_on_hand   INTEGER NOT NULL DEFAULT 0,
    qty_reserved  INTEGER NOT NULL DEFAULT 0,
    qty_damaged   INTEGER NOT NULL DEFAULT 0,
    qty_quarantine INTEGER NOT NULL DEFAULT 0,
    low_stock_threshold INTEGER DEFAULT 5,
    bin_location  TEXT,
    updated_at    TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (seller_id)  REFERENCES users(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  -- ── Inventory movements (audit trail) ──────────
  CREATE TABLE IF NOT EXISTS inventory_movements (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id     INTEGER NOT NULL,
    product_id    INTEGER NOT NULL,
    movement_type TEXT    NOT NULL,
    -- 'inbound' | 'order_reserved' | 'order_released' | 'order_dispatched'
    -- | 'return_restock' | 'adjustment' | 'damaged' | 'quarantine'
    qty_delta     INTEGER NOT NULL,
    reason        TEXT,
    actor         TEXT,
    reference_id  INTEGER, -- inbound_shipment_id or order_id
    created_at    TEXT DEFAULT (datetime('now'))
  );

  -- ── Inbound shipments ──────────────────────────
  CREATE TABLE IF NOT EXISTS inbound_shipments (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id     INTEGER NOT NULL,
    shipment_ref  TEXT,
    expected_date TEXT,
    delivery_method TEXT DEFAULT 'drop_off', -- 'drop_off' | 'collection'
    status        TEXT DEFAULT 'pending',
    -- 'pending' | 'in_transit' | 'received' | 'discrepancy' | 'closed'
    notes         TEXT,
    created_at    TEXT DEFAULT (datetime('now')),
    received_at   TEXT,
    FOREIGN KEY (seller_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS inbound_shipment_lines (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id   INTEGER NOT NULL,
    product_id    INTEGER NOT NULL,
    qty_expected  INTEGER NOT NULL,
    qty_received  INTEGER,
    condition     TEXT DEFAULT 'good', -- 'good' | 'damaged' | 'missing'
    notes         TEXT,
    FOREIGN KEY (shipment_id) REFERENCES inbound_shipments(id),
    FOREIGN KEY (product_id)  REFERENCES products(id)
  );

  -- ── Orders ─────────────────────────────────────
  CREATE TABLE IF NOT EXISTS orders (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id       INTEGER,     -- for seller-created orders
    customer_id     INTEGER,     -- for customer portal orders
    external_order_id TEXT,
    product_id      INTEGER NOT NULL,
    quantity        INTEGER NOT NULL DEFAULT 1,
    total_price     REAL    NOT NULL,
    -- Recipient info
    recipient_name  TEXT,
    recipient_phone TEXT,
    address         TEXT    NOT NULL,
    -- Fulfilment
    packaging_type  TEXT DEFAULT 'standard',
    courier_name    TEXT,
    awb_number      TEXT,
    tracking_url    TEXT,
    tracking_note   TEXT,
    -- Charges
    fulfilment_fee  REAL DEFAULT 0,
    packaging_fee   REAL DEFAULT 0,
    shipping_fee    REAL DEFAULT 0,
    -- Status lifecycle
    status          TEXT NOT NULL DEFAULT 'placed',
    -- 'placed'|'confirmed'|'processing'|'packed'|'label_generated'
    -- |'ready_for_pickup'|'dispatched'|'in_transit'|'delivered'
    -- |'exception'|'cancelled'|'returned'|'rto'
    placed_at       TEXT DEFAULT (datetime('now')),
    updated_at      TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (seller_id)   REFERENCES users(id),
    FOREIGN KEY (customer_id) REFERENCES users(id),
    FOREIGN KEY (product_id)  REFERENCES products(id)
  );

  -- ── Returns ────────────────────────────────────
  CREATE TABLE IF NOT EXISTS returns (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id        INTEGER NOT NULL,
    seller_id       INTEGER NOT NULL,
    reason          TEXT,
    return_tracking TEXT,
    condition       TEXT,  -- 'resellable'|'damaged'|'missing_parts'|'wrong_item'|'quarantine'
    decision        TEXT,  -- 'restock'|'hold'|'redispatch'|'dispose'
    status          TEXT DEFAULT 'requested',
    -- 'requested'|'in_transit'|'received_at_hub'|'inspection_pending'
    -- |'restock_approved'|'hold_damaged'|'redispatch_requested'|'closed'
    admin_notes     TEXT,
    handling_fee    REAL DEFAULT 0,
    created_at      TEXT DEFAULT (datetime('now')),
    updated_at      TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (order_id)  REFERENCES orders(id),
    FOREIGN KEY (seller_id) REFERENCES users(id)
  );

  -- ── Charges / invoices ─────────────────────────
  CREATE TABLE IF NOT EXISTS charges (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id     INTEGER NOT NULL,
    order_id      INTEGER,
    charge_type   TEXT NOT NULL,
    -- 'subscription'|'fulfilment'|'storage'|'packaging'|'courier'
    -- |'returns'|'special_handling'|'credit'|'adjustment'
    description   TEXT,
    quantity      REAL DEFAULT 1,
    unit_price    REAL NOT NULL,
    total         REAL NOT NULL,
    tax           REAL DEFAULT 0,
    billing_period TEXT,  -- 'YYYY-MM'
    invoice_id    INTEGER,
    created_at    TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (seller_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id     INTEGER NOT NULL,
    invoice_number TEXT   NOT NULL UNIQUE,
    billing_period TEXT   NOT NULL,
    subtotal      REAL   NOT NULL DEFAULT 0,
    tax           REAL   NOT NULL DEFAULT 0,
    total         REAL   NOT NULL DEFAULT 0,
    status        TEXT   DEFAULT 'unpaid', -- 'unpaid'|'paid'|'overdue'|'void'
    due_date      TEXT,
    paid_at       TEXT,
    notes         TEXT,
    created_at    TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (seller_id) REFERENCES users(id)
  );

  -- ── Feedback ───────────────────────────────────
  CREATE TABLE IF NOT EXISTS feedback (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    email       TEXT    NOT NULL,
    type        TEXT    NOT NULL DEFAULT 'customer',
    rating      INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
    comment     TEXT    NOT NULL,
    admin_reply TEXT,
    show_public INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT DEFAULT (datetime('now')),
    replied_at  TEXT
  );
`);

module.exports = db;
