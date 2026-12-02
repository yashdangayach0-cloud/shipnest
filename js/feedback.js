/* ═══════════════════════════════════════════════
   ShipNest — feedback.js  (landing page)
   ═══════════════════════════════════════════════ */

const FB_API = '/api/feedback';
let selectedStar = 0;
let selectedType = 'customer';

// ── Load public testimonials ────────────────────
async function loadTestimonials() {
  const grid  = document.getElementById('testimonialsGrid');
  const empty = document.getElementById('testimonialsEmpty');
  if (!grid) return;

  try {
    const res  = await fetch(`${FB_API}/public`);
    const data = await res.json();

    // Always clear skeletons first
    grid.innerHTML = '';

    if (!data.length) {
      empty.style.display = 'block';
      return;
    }

    empty.style.display = 'none';
    grid.innerHTML = data.map(f => testiCardHTML(f)).join('');

    // Animate cards in
    grid.querySelectorAll('.testi-card').forEach((card, i) => {
      card.style.opacity    = '0';
      card.style.transform  = 'translateY(20px)';
      card.style.transition = `opacity 0.4s ease ${i * 80}ms, transform 0.4s ease ${i * 80}ms`;
      requestAnimationFrame(() => {
        card.style.opacity   = '1';
        card.style.transform = 'translateY(0)';
      });
    });

  } catch {
    // Server not running — replace skeletons with a subtle message
    grid.innerHTML = `
      <div style="grid-column:1/-1;text-align:center;padding:40px 20px;color:var(--text-dim);font-size:0.85rem;">
        Testimonials will appear here once the server is running.
      </div>`;
    empty.style.display = 'none';
  }
}

function testiCardHTML(f) {
  const stars = Array.from({ length: 5 }, (_, i) =>
    `<span style="color:${i < f.rating ? '#FF6B2B' : 'var(--border-2)'};">★</span>`
  ).join('');

  const typePill = f.type === 'seller'
    ? `<span class="testi-type seller">🏪 Seller</span>`
    : `<span class="testi-type customer">🛍️ Customer</span>`;

  const replyHTML = f.admin_reply
    ? `<div class="testi-reply"><span class="reply-label">ShipNest replied:</span><p>${escHtml(f.admin_reply)}</p></div>`
    : '';

  return `
    <div class="testi-card">
      <div class="testi-header">
        <div class="testi-avatar">${f.name[0].toUpperCase()}</div>
        <div>
          <div class="testi-name">${escHtml(f.name)}</div>
          <div class="testi-stars">${stars}</div>
        </div>
        ${typePill}
      </div>
      <p class="testi-comment">"${escHtml(f.comment)}"</p>
      ${replyHTML}
      <div class="testi-date">${formatDate(f.created_at)}</div>
    </div>`;
}

// ── Star picker ─────────────────────────────────
function setStar(val) {
  selectedStar = val;
  const labels = ['', 'Poor', 'Fair', 'Good', 'Great', 'Excellent'];
  document.getElementById('starLabel').textContent = labels[val];
  document.querySelectorAll('.star').forEach(s => {
    s.classList.toggle('active', parseInt(s.dataset.val) <= val);
  });
}

// Hover effect
document.querySelectorAll('.star').forEach(s => {
  s.addEventListener('mouseenter', () => {
    document.querySelectorAll('.star').forEach(x =>
      x.classList.toggle('hover', parseInt(x.dataset.val) <= parseInt(s.dataset.val))
    );
  });
  s.addEventListener('mouseleave', () => {
    document.querySelectorAll('.star').forEach(x => x.classList.remove('hover'));
  });
});

function setFbType(type) {
  selectedType = type;
  document.getElementById('fbTypeCustomer').classList.toggle('active', type === 'customer');
  document.getElementById('fbTypeSeller').classList.toggle('active', type === 'seller');
}

// ── Submit feedback ─────────────────────────────
async function submitFeedback() {
  const name    = document.getElementById('fbName').value.trim();
  const email   = document.getElementById('fbEmail').value.trim();
  const comment = document.getElementById('fbComment').value.trim();
  const errEl   = document.getElementById('fbError');
  const btn     = document.getElementById('fbBtn');
  errEl.textContent = ''; errEl.classList.remove('show');

  if (!name)        return showFbError('Please enter your name');
  if (!email)       return showFbError('Please enter your email');
  if (!selectedStar) return showFbError('Please select a star rating');
  if (!comment)     return showFbError('Please write a comment');

  btn.disabled = true; btn.textContent = 'Submitting…';
  try {
    const res  = await fetch(FB_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, type: selectedType, rating: selectedStar, comment })
    });
    const data = await res.json();
    if (!res.ok) return showFbError(data.error || 'Submission failed');
    // Show success state
    document.getElementById('fbFormWrap').style.display = 'none';
    document.getElementById('fbSuccess').style.display  = 'flex';
  } catch { showFbError('Server error — is the server running?'); }
  finally { btn.disabled = false; btn.textContent = 'Submit Feedback →'; }
}

function showFbError(msg) {
  const el = document.getElementById('fbError');
  el.textContent = msg; el.classList.add('show');
}

// ── Check reply by email ────────────────────────
async function checkReply() {
  const email  = document.getElementById('checkEmail').value.trim();
  const result = document.getElementById('checkResult');
  if (!email) { result.innerHTML = `<p class="check-err">Please enter your email address.</p>`; return; }

  result.innerHTML = `<p style="color:var(--text-dim);font-size:0.82rem;">Checking…</p>`;
  try {
    const res  = await fetch(`${FB_API}/check?email=${encodeURIComponent(email)}`);
    const data = await res.json();
    if (!data.length) {
      result.innerHTML = `<p class="check-err">No feedback found for this email.</p>`;
      return;
    }
    result.innerHTML = data.map(f => {
      const stars = Array.from({ length: 5 }, (_, i) =>
        `<span style="color:${i < f.rating ? '#FF6B2B' : 'var(--border-2)'};">★</span>`
      ).join('');
      const reply = f.admin_reply
        ? `<div class="check-reply"><strong>Admin replied:</strong><p>${escHtml(f.admin_reply)}</p><small>${formatDate(f.replied_at)}</small></div>`
        : `<div class="check-pending">⏳ Admin hasn't replied yet — check back soon.</div>`;
      return `
        <div class="check-item">
          <div class="check-item-stars">${stars}</div>
          <p class="check-item-comment">"${escHtml(f.comment)}"</p>
          <small style="color:var(--text-dim);">${formatDate(f.created_at)}</small>
          ${reply}
        </div>`;
    }).join('');
  } catch { result.innerHTML = `<p class="check-err">Server error.</p>`; }
}

// ── Helpers ─────────────────────────────────────
function escHtml(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function formatDate(str) {
  if (!str) return '';
  return new Date(str).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Init
loadTestimonials();
