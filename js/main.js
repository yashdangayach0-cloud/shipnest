/* ═══════════════════════════════════════════════
   ShipNest — main.js
   ═══════════════════════════════════════════════ */

// ── Nav: scroll state + burger menu ────────────
const nav    = document.getElementById('nav');
const burger = document.getElementById('burger');
const menu   = document.getElementById('mobileMenu');

window.addEventListener('scroll', () => {
  nav.classList.toggle('scrolled', window.scrollY > 20);
});

burger.addEventListener('click', () => {
  menu.classList.toggle('open');
  const isOpen = menu.classList.contains('open');
  burger.setAttribute('aria-expanded', isOpen);
  // Animate burger to X
  const spans = burger.querySelectorAll('span');
  if (isOpen) {
    spans[0].style.transform = 'translateY(7px) rotate(45deg)';
    spans[1].style.opacity   = '0';
    spans[2].style.transform = 'translateY(-7px) rotate(-45deg)';
  } else {
    spans[0].style.transform = '';
    spans[1].style.opacity   = '';
    spans[2].style.transform = '';
  }
});

// Close mobile menu on nav link click
menu.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', () => {
    menu.classList.remove('open');
    const spans = burger.querySelectorAll('span');
    spans[0].style.transform = '';
    spans[1].style.opacity   = '';
    spans[2].style.transform = '';
  });
});

// ── Scroll-triggered fade-up animations ────────
const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add('visible');
      observer.unobserve(entry.target);
    }
  });
}, { threshold: 0.12 });

document.querySelectorAll(
  '.step-card, .flow-step, .plan-card, ' +
  '.roadmap-card, .ladder-step, .econ__breakdown, ' +
  '.econ__projection, .who__persona, .who__categories, ' +
  '.dash__mockup, .problem__callout, .pipeline, ' +
  '.comp__table, .market__rings, .kpi-card'
).forEach(el => {
  el.classList.add('fade-up');
  observer.observe(el);
});

// Stagger children inside grids
document.querySelectorAll(
  '.steps-grid, .roadmap__grid, .pricing__grid, .how__flow, .dash__kpi-row'
).forEach(parent => {
  parent.querySelectorAll(':scope > *').forEach((child, i) => {
    child.style.transitionDelay = `${i * 80}ms`;
  });
});

// ── Active nav link highlighting ────────────────
const sections = document.querySelectorAll('section[id]');
const navLinks  = document.querySelectorAll('.nav__links a');

const sectionObserver = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      const id = entry.target.getAttribute('id');
      navLinks.forEach(link => {
        link.style.color = link.getAttribute('href') === `#${id}`
          ? 'var(--text)'
          : '';
      });
    }
  });
}, { rootMargin: '-40% 0px -55% 0px' });

sections.forEach(s => sectionObserver.observe(s));

// ── CTA form submission ─────────────────────────
const form = document.getElementById('ctaForm');
if (form) {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.textContent = '🎉 You\'re on the list! We\'ll WhatsApp you within 24 hrs.';
    btn.style.background = 'linear-gradient(135deg, #22C55E, #16A34A)';
    btn.style.boxShadow  = '0 4px 20px rgba(34,197,94,0.4)';
    btn.disabled = true;
    form.querySelectorAll('input, select').forEach(el => el.disabled = true);
  });
}

// ── Smooth scroll for anchor links ─────────────
document.querySelectorAll('a[href^="#"]').forEach(a => {
  a.addEventListener('click', (e) => {
    const target = document.querySelector(a.getAttribute('href'));
    if (target) {
      e.preventDefault();
      const offset = 72; // nav height
      const top = target.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({ top, behavior: 'smooth' });
    }
  });
});

// ── Pipe step hover effect ──────────────────────
document.querySelectorAll('.pipe-step').forEach(step => {
  step.addEventListener('mouseenter', () => {
    step.style.borderColor = 'var(--orange)';
    step.style.color       = 'var(--text)';
    step.style.transform   = 'translateY(-3px)';
  });
  step.addEventListener('mouseleave', () => {
    step.style.borderColor = '';
    step.style.color       = '';
    step.style.transform   = '';
  });
});

// ── Counter animation for hero stats ───────────
function animateCounter(el, target, suffix = '') {
  const isRange = typeof target === 'string' && target.includes('–');
  if (isRange) return; // skip range values, display as-is

  let start = 0;
  const duration = 1800;
  const step = (timestamp) => {
    if (!start) start = timestamp;
    const progress = Math.min((timestamp - start) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.floor(eased * target) + suffix;
    if (progress < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const heroObserver = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      const nums = entry.target.querySelectorAll('.stat__num');
      nums.forEach(num => {
        const raw = num.textContent.trim();
        if (raw === '12') animateCounter(num, 12);
        // leave "2–3 hrs" and "₹30" as-is
      });
      heroObserver.unobserve(entry.target);
    }
  });
}, { threshold: 0.5 });

const heroStats = document.querySelector('.hero__stats');
if (heroStats) heroObserver.observe(heroStats);
