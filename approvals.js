/* Command Center: accept or decline the trading bot's trade proposals here, like the phone's Yes / No.
   Data: bot.enc (decrypted with the passcode) -> trading_bot.approvals = { mode, pending[], history[], reply{} }.
   A click sends the same Yes / No the phone sends (as an encrypted answer the Mac mini picks up), so the bot runs every
   one of its usual checks. The item leaves "Pending" at once and shows in "Past orders" with Undo while the
   bot allows it. Exposes window.BotApprovals = { render(el, tb) }. */
(() => {
  'use strict';
  const LS_KEY = 'cc.approvals.sent.v1';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => n == null || n === '' ? '—' : '$' + (+n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ms = t => t == null || t === '' ? NaN : typeof t === 'number' || /^\d+(\.\d+)?$/.test(String(t)) ? (+t < 1e12 ? +t * 1000 : +t) : Date.parse(t);
  const time = t => { const d = new Date(ms(t)); return isNaN(d) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  const load = () => { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; } };
  const save = o => { try { localStorage.setItem(LS_KEY, JSON.stringify(o)); } catch { /* private mode */ } };
  // #toast is also an element id, so window.toast can be that element: only call it if it's a function.
  const say = m => { const f = window.ccToast || window.toast; if (typeof f === 'function') { try { f(m); } catch { /* ignore */ } } else console.info(m); };
  const errors = {};          // id -> last send error, shown in the box until the next try
  const views = new Set();   // every place the box is shown (front page and the Portfolio window)
  const rerender = () => views.forEach(v => { if (v.isConnected) render(v, v._apTb); else views.delete(v); });

  // What this browser sent and the bot hasn't reported back yet (kept 2 days).
  function sentMap() {
    const o = load(), cut = Date.now() - 2 * 864e5;
    for (const k of Object.keys(o)) if (!o[k] || o[k].at < cut) delete o[k];
    return o;
  }

  function fill(tpl, item) {
    return String(tpl || '').replace(/\{id\}/g, item.id ?? '').replace(/\{nonce\}/g, item.nonce ?? '').replace(/\{ticker\}/g, item.ticker ?? '');
  }

  async function send(reply, item, decision) {
    if (!item.nonce) throw new Error('This order is too old to change here.');
    if (!window.ccSendBotAnswer) throw new Error('Reload the page and try again.');
    await window.ccSendBotAnswer({ nonce: item.nonce, id: item.id, answer: decision });
  }

  function row(x, extra) {
    return `<div class="ap-main"><b>${esc((x.side || 'buy').toUpperCase())} ${esc(x.qty)} ${esc(x.ticker)}</b>
      <span>limit ${money(x.limit)}${x.stop != null ? ` · stop ${money(x.stop)}` : ''}${x.target != null ? ` · target ${money(x.target)}` : ''}</span></div>${extra || ''}`;
  }

  function render(el, tb) {
    if (!el) return;
    el._apTb = tb; views.add(el);
    const a = (tb && tb.approvals) || null;
    if (!a) { el.hidden = true; el.innerHTML = ''; return; }
    const sent = sentMap();
    const hist = a.history || [];
    const seen = new Set(hist.map(h => h.id + ':' + h.decision));
    for (const [k, v] of Object.entries(sent)) if (seen.has(v.id + ':' + v.decision)) delete sent[k];   // the bot confirmed it
    // Sent more than 2 minutes ago and the bot still lists it as waiting: it didn't get through, so show it again.
    for (const [k, v] of Object.entries(sent)) {
      if (Date.now() - v.at > 120000 && (a.pending || []).some(p => p.id === v.id) && !hist.some(h => h.id === v.id && h.decision)) {
        delete sent[k]; errors[v.id] = "the bot didn't receive it. Hold Accept again.";
      }
    }
    save(sent);
    const now = Date.now();
    const pending = (a.pending || []).filter(p => !Object.values(sent).some(s => s.id === p.id) && !(p.expires && ms(p.expires) < now));
    const local = Object.values(sent).filter(s => !hist.some(h => h.id === s.id && h.decision === s.decision))
      .map(s => ({ ...s.item, id: s.id, decision: s.decision, decided_at: new Date(s.at).toISOString(), source: 'cc', state: 'sent', can_undo: false, waiting: true }));
    const past = local.concat(hist).slice(0, 30);
    const practice = a.mode !== 'live';
    el.hidden = false;
    el.innerHTML = `<div class="card-head"><span class="card-emoji">🧾</span><h2>Bot orders</h2>
        <span class="ap-mode ${practice ? 'practice' : 'live'}">${practice ? 'Practice' : 'Real money'}</span></div>
      <div class="ap-k">Pending</div>
      ${pending.length ? pending.map(p => `<div class="ap-item" data-id="${esc(p.id)}">${row(p, `<div class="ap-when">Proposed ${esc(time(p.created))}${p.expires ? ` · expires ${esc(time(p.expires))}` : ''}</div>`)}
        <div class="ap-btns"><button type="button" class="pill ap-yes" data-act="yes" data-hold data-magnetic data-id="${esc(p.id)}">Hold to accept</button>
        <button type="button" class="pill ap-no" data-act="no" data-id="${esc(p.id)}">Decline</button></div>${errors[p.id] ? `<div class="ap-err" role="alert">Couldn't send: ${esc(errors[p.id])}</div>` : ''}</div>`).join('')
        : '<p class="muted ap-empty">No orders waiting. New proposals show here and on your phone.</p>'}
      <details class="ap-past" ${past.length ? '' : 'hidden'}><summary>Past orders (${past.length})</summary>
      ${past.map(h => {
        const yes = h.decision === 'yes', none = !h.decision;
        const status = h.waiting ? 'sent, waiting for the bot' : [h.state, h.source === 'cc' ? 'from Command Center' : h.source === 'phone' ? 'from phone' : ''].filter(Boolean).join(' · ');
        const undo = h.can_undo && h.undo_decision && h.nonce && !Object.values(sent).some(s => s.id === h.id)
          ? `<button type="button" class="pill ap-undo" data-act="${esc(h.undo_decision)}" data-id="${esc(h.id)}" data-undo="1" data-hold>${h.undo_decision === 'no' ? 'Hold to undo (change to No)' : 'Hold to undo (change to Yes)'}</button>` : '';
        const editable = practice && h.nonce && !h.waiting && h.ticker;
        const ed = editable ? editForm(h) : '';
        const btns = [undo, editable ? `<button type="button" class="pill ap-edit-open" data-id="${esc(h.id)}">Edit order</button>` : ''].filter(Boolean).join('');
        return `<div class="ap-item past" data-id="${esc(h.id)}">${errors[h.id] ? `<div class="ap-err" role="alert">Couldn't send: ${esc(errors[h.id])}</div>` : ''}${row(h, `<div class="ap-when"><span class="tag ${none ? 'gray' : yes ? 'green' : 'red'}">${none ? 'No answer' : yes ? 'Accepted' : 'Declined'}</span> ${esc(time(h.decided_at || h.created))} · ${esc(status)}</div>`)}${btns ? `<div class="ap-btns">${btns}</div>` : ''}${ed}</div>`;
      }).join('')}</details>
      <p class="ap-note">${practice ? 'Practice mode: Accept makes a simulated trade. Nothing is sent to Robinhood.' : 'Real money: Accept places the order in your MCP account with the bot\'s usual checks.'}</p>`;
    el.querySelectorAll('.ap-edit-open').forEach(b => b.addEventListener('click', () => {
      const f = el.querySelector(`.ap-edit[data-id="${CSS.escape(b.dataset.id)}"]`); if (!f) return;
      f.hidden = !f.hidden; b.textContent = f.hidden ? 'Edit order' : 'Close';
      if (!f.hidden) f.querySelector('.ap-side').focus();
    }));
    el.querySelectorAll('.ap-edit').forEach(f => {
      const sideSel = f.querySelector('.ap-side'), go = f.querySelector('.ap-edit-send');
      const label = () => { go.textContent = `Hold to send ${sideSel.value === 'sell' ? 'sell' : 'buy'} order`; go.classList.toggle('ap-no', sideSel.value === 'sell'); go.classList.toggle('ap-yes', sideSel.value !== 'sell'); };
      sideSel.addEventListener('change', label); label();
      if (window.UIFX) window.UIFX.hold(go, () => sendEdit(f, a), { ms: 900 }); else go.addEventListener('click', () => sendEdit(f, a));
    });
    el.querySelectorAll('[data-act]').forEach(b => {
      if (b.hasAttribute('data-hold') && window.UIFX) window.UIFX.hold(b, () => act(b, a), { ms: 900 });   // money: press and hold
      else b.addEventListener('click', () => act(b, a));
    });
  }

  // Past order -> change it (for example buy -> sell) and send it to the bot as a new practice order.
  function editForm(h) {
    const side = (h.side || 'buy').toLowerCase();
    return `<div class="ap-edit" data-id="${esc(h.id)}" hidden>
      <label>Side <select class="ap-side"><option value="sell" ${side === 'buy' ? 'selected' : ''}>Sell</option><option value="buy" ${side === 'buy' ? '' : 'selected'}>Buy</option></select></label>
      <label>Shares <input class="ap-qty" type="number" min="1" step="1" inputmode="numeric" value="${esc(h.qty || 1)}"></label>
      <label>Limit $ <input class="ap-limit" type="number" min="0.01" step="0.01" inputmode="decimal" value="${esc(h.limit ?? '')}"></label>
      <button type="button" class="pill ap-edit-send" data-magnetic>Hold to send</button>
      <p class="ap-note">Sends a new practice order for ${esc(h.ticker)} with these details. The bot runs its usual checks and confirms on your phone.</p>
    </div>`;
  }

  async function sendEdit(f, a) {
    const id = f.dataset.id, btn = f.querySelector('.ap-edit-send');
    const item = (a.history || []).find(x => String(x.id) === id);
    if (!item) return;
    const side = f.querySelector('.ap-side').value === 'buy' ? 'buy' : 'sell';
    const qty = Math.floor(+f.querySelector('.ap-qty').value), limit = Math.round(+f.querySelector('.ap-limit').value * 100) / 100;
    delete errors[id];
    if (!(qty >= 1) || !(limit > 0)) { errors[id] = 'enter at least 1 share and a limit price above $0.'; rerender(); return; }
    btn.disabled = true;
    try {
      if (!item.nonce) throw new Error('This order is too old to change here.');
      if (!window.ccSendBotAnswer) throw new Error('Reload the page and try again.');
      await window.ccSendBotAnswer({ nonce: item.nonce, id: item.id, answer: 'edit', edit: { side, qty, limit, ticker: item.ticker } });
      say(`Sent: ${side} ${qty} ${item.ticker} at $${limit.toFixed(2)} (practice). The bot confirms on your phone in about 30 seconds.`);
      f.hidden = true; btn.disabled = false; rerender();
    } catch (e) {
      btn.disabled = false; errors[id] = e.message; rerender();
    }
  }

  async function act(btn, a) {
    const id = btn.dataset.id, decision = btn.dataset.act;
    const item = (a.pending || []).concat(a.history || []).find(x => String(x.id) === id);
    if (!item) return;
    btn.disabled = true; delete errors[id];
    try {
      await send(a.reply, item, decision);
      const o = sentMap(); o[id + ':' + decision] = { id, decision, at: Date.now(), item: { nonce: item.nonce, ticker: item.ticker, side: item.side, qty: item.qty, limit: item.limit, stop: item.stop, target: item.target } }; save(o);
      say(`${decision === 'yes' ? 'Accepted' : 'Declined'} ${item.ticker}. The bot confirms on your phone in about 30 seconds.`);
      rerender();
    } catch (e) {
      btn.disabled = false; errors[id] = e.message; rerender();
      say('Could not send: ' + e.message);
    }
  }

  window.BotApprovals = { render };
})();
