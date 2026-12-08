/* Command Center: Robinhood-style bot portfolio card (no dependencies, no network calls).
   Reads only data.trading_bot (written locally by ~/trading-bot/auto/command_center.py):
     portfolio, history {24H,1D,1W,1M}, experiment, readiness, votes, bot_health
   Exposes window.BotPortfolio = { render(el, tb), answer(question, tb) }. */
(() => {
  'use strict';
  const GREEN = '#30d158', RED = '#ff453a', SPY = 'rgba(160,170,190,.9)';
  const TFS = ['24H', '1D', '1W', '1M'];
  const ui = { tf: '1D', spy: false };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n, d = 2) => (n < 0 ? '−' : '') + '$' + Math.abs(+n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = n => (n >= 0 ? '+' : '−') + money(Math.abs(n)).replace('−', '');
  const pct = n => n == null ? '—' : (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(2) + '%';
  const when = (t, tf) => { const d = new Date(t); return tf === '1W' || tf === '1M' ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }); };

  function chart(series, tf, showSpy) {
    const pts = (series && series.points) || [];
    if (pts.length < 2) return `<div class="bp-empty">Not enough data for ${esc(tf)} yet. Points are saved every 5 minutes during market hours.</div>`;
    const W = 640, H = 190, P = 8;
    const n = pts.length - 1;   // points are evenly spaced (like Robinhood): nights and weekends don't stretch the line
    const eq = pts.map(p => +p[1]);
    const base = eq[0], spy0 = (pts.find(p => p[2]) || [])[2];
    const spyLine = showSpy && spy0 ? pts.map(p => p[2] ? base * (p[2] / spy0) : null) : [];   // SPY scaled to the same start
    const all = eq.concat(spyLine.filter(v => v != null));
    let lo = Math.min(...all), hi = Math.max(...all);
    if (hi - lo < 0.01) { hi += 1; lo -= 1; }
    const x = i => P + (W - 2 * P) * (i / Math.max(n, 1));
    const y = v => P + (H - 2 * P) * (1 - (v - lo) / (hi - lo));
    const path = vals => vals.map((v, i) => v == null ? '' : `${i && vals[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const col = series.up ? GREEN : RED;
    return `<svg class="bp-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Portfolio ${esc(tf)} chart">
      <line x1="${P}" x2="${W - P}" y1="${y(base).toFixed(1)}" y2="${y(base).toFixed(1)}" stroke="rgba(255,255,255,.18)" stroke-dasharray="2 4"/>
      ${spyLine.length ? `<path d="${path(spyLine)}" fill="none" stroke="${SPY}" stroke-width="1.6" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>` : ''}
      <path d="${path(eq)}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <line class="bp-cursor" x1="0" x2="0" y1="0" y2="${H}" stroke="rgba(255,255,255,.35)" visibility="hidden"/>
      <circle class="bp-dot" r="4" fill="${col}" visibility="hidden"/>
    </svg>`;
  }

  function countdown(ex, rd) {
    ex = ex || {};
    const days = ex.days_left;
    const checks = ((rd && rd.checks) || []).map(c => `<li class="${c.ok ? 'ok' : 'no'}"><span>${c.ok ? '✓' : '✗'}</span> ${esc(c.name)} <b>${esc(c.value)}</b></li>`).join('');
    return `<div class="bp-row2">
      <div class="bp-count"><div class="bp-k">Experiment countdown</div>
        <div class="bp-big">${days == null ? '—' : esc(days)}<small>${days == null ? '' : days === 1 ? ' day left' : ' days left'}</small></div>
        <div class="bp-sub">${esc(ex.label || 'Set EXPERIMENT_END_DATE in auto/.env')}${ex.trading_days_left != null ? ` · ${esc(ex.trading_days_left)} trading days` : ''}</div></div>
      <div class="bp-ready"><div class="bp-k">Go-live readiness vs SPY</div>
        <div class="bp-verdict ${rd && rd.ready ? 'ok' : 'no'}">${esc(rd ? rd.verdict : 'No data yet')}</div>
        ${rd ? `<div class="bp-sub">Bot ${pct(rd.bot_return_pct)} vs SPY ${pct(rd.spy_return_pct)} · max drawdown ${pct(rd.bot_max_drawdown_pct)} vs ${pct(rd.spy_max_drawdown_pct)}</div>` : ''}
        <ul class="bp-checks">${checks}</ul>${rd ? `<div class="bp-note">${esc(rd.note || '')}</div>` : ''}</div></div>`;
  }

  function votes(list) {
    if (!list || !list.length) return '<p class="bp-sub">No committee votes yet.</p>';
    return `<ul class="bp-votes">${list.slice(0, 6).map(v => `<li><span class="bp-vt">${esc(String(v.at || '').slice(5, 16).replace('T', ' '))}</span>
      <b>${esc(v.ticker)}</b> <span class="bp-mode">${esc(v.mode)}</span> <span class="tag ${v.decision === 'BUY' || v.decision === 'Buy More' ? 'green' : /VETO|Cut/.test(v.decision) ? 'red' : 'gray'}">${esc(v.decision)}</span>
      <div class="bp-vv">${(v.votes || []).map(x => `<span title="${esc(x.rationale)}">${esc(x.investor)}: <b class="${x.vote === 'BUY' ? 'up' : x.vote === 'SELL' || x.veto ? 'down' : ''}">${esc(x.vote)}${x.veto ? ' (veto)' : ''}</b> ${Math.round((x.confidence || 0) * 100)}% — ${esc(x.rationale)}</span>`).join('')}</div></li>`).join('')}</ul>`;
  }

  /* SPY by itself (before the bot has data): points [[time, close], ...] per timeframe from the daily refresh. */
  function spyOnly(spy, tf) {
    const pts = ((spy && spy[tf]) || []).filter(p => p && p[1] != null);
    if (pts.length < 2) return `<svg class="bp-chart" viewBox="0 0 640 190" preserveAspectRatio="none" aria-label="Chart waiting for data"><line x1="8" x2="632" y1="95" y2="95" stroke="rgba(50,140,193,.35)" stroke-dasharray="3 5"/></svg>`;
    const W = 640, H = 190, P = 8, v = pts.map(p => +p[1]); let lo = Math.min(...v), hi = Math.max(...v); if (hi - lo < 0.01) { hi += 1; lo -= 1; }
    const x = i => P + (W - 2 * P) * (i / (pts.length - 1)), y = q => P + (H - 2 * P) * (1 - (q - lo) / (hi - lo));
    const ch = (v[v.length - 1] / v[0] - 1) * 100;
    return `<div class="bp-spy" style="margin:0 0 4px">SPY ${pct(ch)} · ${esc(tf)}</div><svg class="bp-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="SPY ${esc(tf)} chart">
      <line x1="${P}" x2="${W - P}" y1="${y(v[0]).toFixed(1)}" y2="${y(v[0]).toFixed(1)}" stroke="rgba(50,140,193,.25)" stroke-dasharray="2 4"/>
      <path d="${v.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q).toFixed(1)}`).join('')}" fill="none" stroke="${SPY}" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/></svg>`;
  }

  function render(el, tb, spy) {
    if (!el) return;
    if (!tb || !tb.portfolio) {
      // No paper data yet: still show the card's layout (chart frame, timeframes, countdown, go-live check).
      const start = new Date('2026-12-09T00:00:00'), end = new Date(start.getTime() + 30 * 864e5);
      const left = Math.min(30, Math.max(0, Math.ceil((end - Math.max(Date.now(), start.getTime())) / 864e5)));
      const ex = (tb && tb.experiment) || { days_left: left, label: `${Date.now() < start ? 'Starts tomorrow (Dec 9)' : '30-day paper test from Dec 9'} · ends ${end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` };
      el.innerHTML = `<div class="bp-card bp-wait" style="--bp:${GREEN}">
        <div class="bp-head"><div><div class="bp-k">Paper trading account</div><div class="bp-value">—</div>
          <div class="bp-change bp-sub">Waiting for the Mac mini's first portfolio sync</div></div>
          <div class="bp-side"><div>Cash <b>—</b></div><div>Overall <b>—</b></div><div>Est. today <b>—</b></div></div></div>
        <div class="bp-chartwrap">${spyOnly(spy, ui.tf)}</div>
        <div class="bp-tfs">${TFS.map(t => `<button type="button" data-tf="${t}" class="${t === ui.tf ? 'on' : ''}">${t}</button>`).join('')}<button type="button" class="bp-spybtn on" disabled>SPY</button></div>
        ${countdown(ex, (tb && tb.readiness) || { ready: false, verdict: 'Waiting for data', checks: [{ name: '30 days of paper trading', ok: false, value: `${30 - left}/30` }, { name: '30 trades, positive expectancy', ok: false, value: '—' }, { name: 'Beats SPY with smaller drawdown', ok: false, value: '—' }], note: 'Live buys stay off until every check passes.' })}
        <p class="bp-note">The gray line is SPY${spy && spy.as_of ? ' (updated ' + esc(new Date(spy.as_of).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + ')' : ''}. The bot's paper line joins it once the Mac mini publishes its first portfolio sync.</p></div>`;
      el.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => { ui.tf = b.dataset.tf; render(el, tb, spy); }));
      return;
    }
    const p = tb.portfolio, h = tb.history || {}, s = h[ui.tf] || { points: [], change: 0, change_pct: 0, up: true };
    const col = s.up ? GREEN : RED;
    const e = p.estimate_today || {};
    el.innerHTML = `<div class="bp-card" style="--bp:${col}">
      <div class="bp-head"><div><div class="bp-k">Bot portfolio (paper)</div>
        <div class="bp-value" data-v>${money(p.equity)}</div>
        <div class="bp-change" style="color:${col}" data-c>${signed(s.change)} (${pct(s.change_pct)}) <span>${esc(ui.tf === '24H' ? 'past 24 hours' : ui.tf === '1D' ? 'today' : ui.tf === '1W' ? 'past week' : 'past month')}</span></div>
        ${ui.spy ? `<div class="bp-spy">SPY ${pct(s.spy_change_pct)} same period</div>` : ''}</div>
        <div class="bp-side"><div>Cash <b>${money(p.cash)}</b></div><div>Overall <b class="${p.overall >= 0 ? 'up' : 'down'}">${signed(p.overall)} (${pct(p.overall_pct)})</b></div>
        <div title="${esc(e.formula || '')}">Est. today <b>${signed(e.value || 0)}</b> <span class="bp-est">estimate</span></div></div></div>
      <div class="bp-chartwrap">${chart(s, ui.tf, ui.spy)}</div>
      <div class="bp-tfs">${TFS.map(t => `<button type="button" class="${t === ui.tf ? 'on' : ''}" data-tf="${t}">${t}</button>`).join('')}
        <button type="button" class="bp-spybtn ${ui.spy ? 'on' : ''}" data-spy>SPY</button></div>
      ${countdown(tb.experiment, tb.readiness)}
      <div class="bp-pos"><div class="bp-k">Positions</div>${(p.positions || []).length ? (p.positions || []).map(x => `<div class="bp-kv"><span><b>${esc(x.ticker)}</b> ${esc(x.qty)} sh @ ${money(x.entry)}</span><span>${x.price != null ? money(x.price) : '—'} <b class="${(x.unrealized || 0) >= 0 ? 'up' : 'down'}">${signed(x.unrealized || 0)}</b> · stop ${money(x.stop)}</span></div>`).join('') : '<p class="bp-sub">No open positions.</p>'}</div>
      <div class="bp-pos"><div class="bp-k">3-investor committee votes</div>${votes(tb.votes)}</div>
      <p class="bp-note">P&amp;L is net of estimated slippage (${esc(p.slippage_bps)} bps a side). The estimate is not a forecast. ${tb.bot_health && tb.bot_health.last_tick ? 'Bot last ran ' + esc(new Date(tb.bot_health.last_tick).toLocaleString()) + '.' : ''}</p></div>`;
    el.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => { ui.tf = b.dataset.tf; render(el, tb, spy); }));
    el.querySelector('[data-spy]').addEventListener('click', () => { ui.spy = !ui.spy; render(el, tb, spy); });
    scrub(el, s, p);
  }

  // Robinhood-style scrubbing: drag/hover over the chart to read a point.
  function scrub(el, s, p) {
    const svg = el.querySelector('.bp-chart'); if (!svg) return;
    const pts = s.points, vEl = el.querySelector('[data-v]'), cEl = el.querySelector('[data-c]');
    const cur = svg.querySelector('.bp-cursor'), dot = svg.querySelector('.bp-dot');
    const n = pts.length - 1;
    const base = +pts[0][1];
    const eqs = pts.map(q => +q[1]); let lo = Math.min(...eqs), hi = Math.max(...eqs);
    const spy0 = (pts.find(q => q[2]) || [])[2];
    if (ui.spy && spy0) pts.forEach(q => { if (q[2]) { const v = base * q[2] / spy0; lo = Math.min(lo, v); hi = Math.max(hi, v); } });
    if (hi - lo < 0.01) { hi += 1; lo -= 1; }
    const move = ev => {
      const r = svg.getBoundingClientRect(); const fx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      const i = Math.round(fx * n);
      const v = +pts[i][1], X = 8 + 624 * (i / Math.max(n, 1)), Y = 8 + 174 * (1 - (v - lo) / (hi - lo));
      cur.setAttribute('x1', X); cur.setAttribute('x2', X); cur.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', X); dot.setAttribute('cy', Y); dot.setAttribute('visibility', 'visible');
      vEl.textContent = money(v); cEl.innerHTML = `${signed(v - base)} (${pct((v / base - 1) * 100)}) <span>${esc(when(pts[i][0], ui.tf))}</span>`;
    };
    const leave = () => { cur.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); vEl.textContent = money(p.equity);
      cEl.innerHTML = `${signed(s.change)} (${pct(s.change_pct)}) <span>${esc(ui.tf)}</span>`; };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerleave', leave);
  }

  // Instant /Ai answers for account questions (no AI call). Returns null when the AI is needed.
  function answer(q, tb) {
    if (!tb || !tb.portfolio) return null;
    const t = String(q).toLowerCase(), p = tb.portfolio, e = p.estimate_today || {}, st = p.stats || {};
    if (/estimat|expect|(make|made|earn).*today|projected/.test(t)) return `Estimated today: ${signed(e.value || 0)} (${e.label || 'estimate'}). Open positions ${signed(e.open_unrealized || 0)} + expected from new trades ${signed(e.expected_from_new_trades || 0)}.\nFormula: ${e.formula || ''}`;
    if (/\bup\b|\bdown\b|p&l|pnl|profit|return|how much.*(made|make)/.test(t)) return `Today: ${signed(p.today)} (${pct(p.today_pct)}). Overall: ${signed(p.overall)} (${pct(p.overall_pct)}) on ${money(p.budget, 0)}.\nRealized ${signed(p.realized)}, unrealized ${signed(p.unrealized)} (net of est. slippage).`;
    if (/position|holding/.test(t)) return (p.positions || []).length ? p.positions.map(x => `${x.ticker} ${x.qty} sh @ ${money(x.entry)}, now ${x.price != null ? money(x.price) : '—'} (${signed(x.unrealized || 0)}), stop ${money(x.stop)}`).join('\n') : 'No open positions.';
    if (/\bcash\b|buying power|balance/.test(t)) return `Cash ${money(p.cash)} of ${money(p.budget, 0)}. Equity ${money(p.equity)}.`;
    if (/vote|committee|investor/.test(t)) return (tb.votes || []).length ? tb.votes.slice(0, 3).map(v => `${v.ticker} ${v.mode}: ${v.decision} (${(v.votes || []).map(x => x.investor + ' ' + x.vote).join(', ')})`).join('\n') : 'No committee votes yet.';
    if (/days? (left|remain)|countdown|experiment|go.?live|real trading/.test(t)) return (tb.experiment || {}).label + (tb.readiness ? `\nGo-live readiness: ${tb.readiness.verdict}` : '');
    if (/recent trades|last trades|trade history/.test(t)) return (p.recent_trades || []).length ? p.recent_trades.slice(0, 5).map(r => `${r.ticker} ${signed(r.net_pl)} (${r.why}, ${String(r.closed).slice(0, 10)})`).join('\n') : 'No closed trades yet.';
    if (/win rate|average (gain|loss|win)/.test(t)) return st.trades ? `Last ${st.trades} trades: win rate ${Math.round(st.win_rate * 100)}%, avg win ${money(st.avg_win)}, avg loss ${money(st.avg_loss)}, expectancy ${money(st.expectancy)}/trade.` : 'No closed trades yet.';
    return null;
  }

  // Short account context for AI questions about trading (keeps the prompt small).
  function context(tb) {
    if (!tb || !tb.portfolio) return null;
    const p = tb.portfolio;
    return JSON.stringify({ equity: p.equity, cash: p.cash, today: p.today, today_pct: p.today_pct, overall: p.overall, overall_pct: p.overall_pct,
      estimate_today: p.estimate_today, stats: p.stats, positions: p.positions, recent_trades: (p.recent_trades || []).slice(0, 5),
      experiment: tb.experiment, readiness: tb.readiness && { verdict: tb.readiness.verdict, bot: tb.readiness.bot_return_pct, spy: tb.readiness.spy_return_pct },
      votes: (tb.votes || []).slice(0, 5).map(v => ({ t: v.ticker, m: v.mode, d: v.decision, v: (v.votes || []).map(x => x.investor + ':' + x.vote) })) });
  }

  window.BotPortfolio = { render, answer, context };
})();
