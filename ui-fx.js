/* Command Center UI effects (no dependencies):
   - UIFX.hold(button, onConfirm, { ms })  hold-to-confirm with a progress fill (used for anything that moves money)
   - [data-magnetic]                        important buttons lean toward the pointer
   - UIFX.menu(trigger, items)              origin-aware menu: grows out of the button that opened it
   Everything respects "reduce motion". */
(() => {
  'use strict';
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- hold to confirm ---------- */
  function hold(btn, onConfirm, opts = {}) {
    if (!btn || btn._holdBound) return;
    btn._holdBound = true;
    const ms = opts.ms || 900;
    btn.classList.add('hold-btn');
    if (!btn.querySelector('.hold-fill')) btn.insertAdjacentHTML('afterbegin', '<span class="hold-fill" aria-hidden="true"></span>');
    const label = btn.getAttribute('aria-label') || btn.textContent.trim();
    btn.setAttribute('aria-label', label + ' (press and hold)');
    if (!btn.title) btn.title = 'Press and hold to confirm';
    let t0 = 0, raf = 0, done = false;
    const set = p => btn.style.setProperty('--hold', p.toFixed(3));
    const stop = () => { cancelAnimationFrame(raf); raf = 0; if (!done) { btn.classList.remove('holding'); set(0); } };
    const tick = now => {
      const p = Math.min(1, (now - t0) / ms); set(p);
      if (p >= 1) { done = true; raf = 0; btn.classList.remove('holding'); btn.classList.add('held'); if (navigator.vibrate) navigator.vibrate(12); Promise.resolve(onConfirm()).finally(() => { setTimeout(() => { done = false; btn.classList.remove('held'); set(0); }, 600); }); return; }
      raf = requestAnimationFrame(tick);
    };
    const start = e => {
      if (btn.disabled || done || raf) return;
      if (e.type === 'pointerdown' && e.button !== 0) return;
      if (e.type === 'keydown') { if (e.key !== 'Enter' && e.key !== ' ') return; if (e.repeat) return; e.preventDefault(); }
      t0 = performance.now(); btn.classList.add('holding'); raf = requestAnimationFrame(tick);
      if (e.pointerId != null) try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    btn.addEventListener('pointerdown', start);
    btn.addEventListener('keydown', start);
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => btn.addEventListener(ev, stop));
    btn.addEventListener('keyup', e => { if (e.key === 'Enter' || e.key === ' ') stop(); });
    btn.addEventListener('click', e => { e.preventDefault(); });   // a quick click does nothing: it has to be held
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }

  /* ---------- magnetic buttons ---------- */
  const PULL = 0.28, MAX = 7, REACH = 36;
  document.addEventListener('pointermove', e => {
    if (reduce() || e.pointerType === 'touch') return;
    document.querySelectorAll('[data-magnetic]').forEach(b => {
      if (!b.isConnected || b.offsetParent === null) return;
      const r = b.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const dx = e.clientX - cx, dy = e.clientY - cy;
      const inside = Math.abs(dx) < r.width / 2 + REACH && Math.abs(dy) < r.height / 2 + REACH;
      if (inside) {
        const x = Math.max(-MAX, Math.min(MAX, dx * PULL)), y = Math.max(-MAX, Math.min(MAX, dy * PULL));
        b.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; b.classList.add('magnet-on');
      } else if (b.classList.contains('magnet-on')) { b.style.transform = ''; b.classList.remove('magnet-on'); }
    });
  }, { passive: true });

  /* ---------- origin-aware menu ---------- */
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    const { el, trigger } = openMenu; openMenu = null;
    trigger.setAttribute('aria-expanded', 'false');
    el.classList.remove('open'); el.classList.add('closing');
    setTimeout(() => el.remove(), reduce() ? 0 : 160);
  }
  function menu(trigger, items) {
    if (openMenu && openMenu.trigger === trigger) { closeMenu(); return; }
    closeMenu();
    const el = document.createElement('div');
    el.className = 'ofx-menu'; el.setAttribute('role', 'menu');
    items.forEach((it, i) => {
      if (it === '-') { el.insertAdjacentHTML('beforeend', '<div class="ofx-sep" role="separator"></div>'); return; }
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ofx-item' + (it.danger ? ' danger' : ''); b.setAttribute('role', 'menuitem');
      b.innerHTML = `<span class="ofx-ic" aria-hidden="true">${it.icon || ''}</span><span>${it.label}</span>${it.hint ? `<span class="ofx-hint">${it.hint}</span>` : ''}`;
      b.style.setProperty('--i', i);
      b.addEventListener('click', () => { closeMenu(); it.run(); });
      el.appendChild(b);
    });
    document.body.appendChild(el);
    // Place it under the trigger, inside the window, and grow it out of the trigger's center.
    const r = trigger.getBoundingClientRect(), m = el.getBoundingClientRect(), pad = 8;
    let left = Math.min(window.innerWidth - m.width - pad, Math.max(pad, r.right - m.width));
    let top = r.bottom + 8; if (top + m.height > window.innerHeight - pad) top = Math.max(pad, r.top - m.height - 8);
    el.style.left = left + 'px'; el.style.top = top + 'px';
    el.style.transformOrigin = `${(r.left + r.width / 2 - left).toFixed(0)}px ${(r.top + r.height / 2 - top).toFixed(0)}px`;
    trigger.setAttribute('aria-expanded', 'true');
    openMenu = { el, trigger };
    requestAnimationFrame(() => el.classList.add('open'));
    const first = el.querySelector('.ofx-item'); if (first) first.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', e => { if (openMenu && !openMenu.el.contains(e.target) && !openMenu.trigger.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', e => {
    if (!openMenu) return;
    if (e.key === 'Escape') { const t = openMenu.trigger; closeMenu(); t.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); const its = [...openMenu.el.querySelectorAll('.ofx-item')]; const i = its.indexOf(document.activeElement);
      its[(i + (e.key === 'ArrowDown' ? 1 : its.length - 1)) % its.length].focus();
    }
  });
  window.addEventListener('resize', closeMenu);

  window.UIFX = { hold, menu, closeMenu };
})();
