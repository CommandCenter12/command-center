#!/usr/bin/env node
/* daily-refresh.js — the daily clean-up for data.json, run by tools/daily-run.sh before publishing.
   1. Clears stale items: past assignments/events, old to-dos, expired alerts, a briefing that isn't from today,
      and old stock notes/catalysts/bot leftovers (Oct/Nov insider notes, scan rejects).
   2. Adds what this Mac can read on its own: open Apple Reminders and the next 7 days of Apple Calendar.
   3. Takes the trading bot's paper-portfolio data from bot.enc on the "status" branch (encrypted by the Mac mini),
      when it is there and newer than what data.json has.
   4. Rebuilds the briefing (text, top priorities, stock lines) from what is left, and writes daily-report.txt.
   Never prints the passcode, keys or anything from the Keychain.
   usage: node tools/daily-refresh.js [--dry-run] [--no-apple] */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'); const DATA = path.join(ROOT, 'data.json'); const REPORT = path.join(ROOT, 'daily-report.txt');
const DRY = process.argv.includes('--dry-run'); const NO_APPLE = process.argv.includes('--no-apple') || process.platform !== 'darwin';
const now = new Date(); const DAY = 864e5;
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayDiff = d => Math.round((startOfDay(d) - startOfDay(now)) / DAY);
const parse = s => { if (!s) return null; const d = new Date(s); return isNaN(d) ? null : d; };
const money = n => (n < 0 ? '-' : '') + '$' + Math.abs(+n || 0).toFixed(2);
const report = { removed: [], added: [], notes: [] };

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));

// ---------------------------------------------------------------- 1. clear stale items
function prune(key, keep, label) {
  const list = Array.isArray(data[key]) ? data[key] : []; const kept = list.filter(keep);
  const gone = list.length - kept.length; if (gone) report.removed.push(`${gone} ${label}`); data[key] = kept;
}
prune('assignments', a => a.status !== 'done' && !(parse(a.due) && dayDiff(parse(a.due)) < -1), 'past or finished assignment(s)');
prune('events', e => { const d = parse(e.end || e.start); return !(d && dayDiff(d) < 0); }, 'past event(s)');
prune('todos', t => !t.done && !(parse(t.due) && dayDiff(parse(t.due)) < -7), 'old or finished to-do(s)');
prune('alerts', a => !(a.expires && parse(a.expires) < now) && !(parse(a.due) && dayDiff(parse(a.due)) < 0), 'expired alert(s)');
prune('important', a => !(a.expires && parse(a.expires) < now) && !(parse(a.due) && dayDiff(parse(a.due)) < 0), 'expired important item(s)');

// Clean leftover HTML out of scraped titles, then drop duplicate Livetop assignments (same course, same due date, same words).
function cleanTitle(v) {
  let t = String(v ?? '');
  for (let k = 0; k < 2; k++) t = t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  if (/[<>]|onclick=|class="/i.test(t)) { const k = t.lastIndexOf('>'); if (k >= 0) t = t.slice(k + 1); t = t.replace(/<[^>]*$/, ''); }
  return t.replace(/\s+/g, ' ').trim();
}
{
  let fixed = 0;
  for (const key of ['assignments', 'events', 'todos', 'alerts', 'important']) for (const x of (Array.isArray(data[key]) ? data[key] : [])) {
    if (x && typeof x.title === 'string') { const c = cleanTitle(x.title); if (c !== x.title) { x.title = c; fixed++; } }
  }
  if (fixed) report.removed.push(`leftover HTML from ${fixed} title(s)`);
  const seen = new Map(); const before = (data.assignments || []).length;
  data.assignments = (data.assignments || []).filter(a => { const k = `${a.course || ''}|${String(a.due).slice(0, 10)}|${a.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`; if (seen.has(k)) { if (a.status === 'done') seen.get(k).status = 'done'; return false; } seen.set(k, a); return true; });
  if (data.assignments.length < before) report.removed.push(`${before - data.assignments.length} duplicate assignment(s)`);
}

const s = data.stocks || {};
const stockAge = parse(s.as_of) ? (now - parse(s.as_of)) / DAY : 999;
if (stockAge > 7) {
  let n = 0;
  if (s.notes) { delete s.notes; n++; }
  for (const r of [...(s.holdings || []), ...(s.watchlist || [])]) { if (r.catalysts && r.catalysts.length) { delete r.catalysts; n++; } if (r.plan) { delete r.plan; n++; } }
  if (n) report.removed.push(`${n} old stock note(s) (stock data is from ${String(s.as_of).slice(0, 10)})`);
}
const tb = data.trading_bot = data.trading_bot || {};
const tbAge = parse(tb.synced_at || tb.portfolio_synced_at) ? (now - parse(tb.synced_at || tb.portfolio_synced_at)) / DAY : 999;
if (tbAge > 7) for (const k of ['rejected', 'events', 'expectancy']) if (k in tb) { delete tb[k]; report.removed.push(`old bot ${k}`); }

// ---------------------------------------------------------------- 2. Apple Reminders + Calendar (read only)
function jxa(src, timeout = 25000) {
  return JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', '-e', src], { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] }) || 'null');
}
if (!NO_APPLE) {
  try {
    const rem = jxa(`const R=Application('Reminders');const out=[];R.lists().forEach(l=>{l.reminders.whose({completed:false})().slice(0,40).forEach(r=>{out.push({id:r.id(),title:r.name(),due:r.dueDate()?r.dueDate().toISOString():null,list:l.name()});});});JSON.stringify(out.slice(0,60));`);
    const keep = (data.todos || []).filter(t => t.source !== 'reminders');
    const fresh = (rem || []).filter(r => r.title).map(r => ({ id: 'rem-' + crypto.createHash('sha1').update(r.id).digest('hex').slice(0, 10), title: r.title, due: r.due, course: r.list, source: 'reminders' }));
    data.todos = [...keep, ...fresh]; report.added.push(`${fresh.length} open Apple Reminder(s)`);
  } catch (e) { report.notes.push('Apple Reminders did not answer (allow Terminal/cron to control Reminders in System Settings > Privacy > Automation)'); }
  try {
    const ev = jxa(`const C=Application('Calendar');const a=new Date();const b=new Date(a.getTime()+7*864e5);const out=[];C.calendars().forEach(c=>{try{c.events.whose({_and:[{startDate:{'>':a}},{startDate:{'<':b}}]})().slice(0,30).forEach(e=>out.push({uid:e.uid(),title:e.summary(),start:e.startDate().toISOString(),end:e.endDate().toISOString(),location:e.location()||'',cal:c.name()}));}catch(x){}});JSON.stringify(out.slice(0,60));`, 45000);
    const seen = new Set((data.events || []).map(e => (e.title || '') + '|' + String(e.start).slice(0, 16)));
    let n = 0;
    for (const e of ev || []) {
      const k = e.title + '|' + e.start.slice(0, 16); if (seen.has(k) || /hebrew/i.test(e.title)) continue;
      data.events.push({ id: 'cal-' + crypto.createHash('sha1').update(e.uid + e.start).digest('hex').slice(0, 10), title: e.title, start: e.start, end: e.end, location: e.location, source: 'calendar' }); seen.add(k); n++;
    }
    report.added.push(`${n} Apple Calendar event(s) for the next 7 days`);
  } catch (e) { report.notes.push('Apple Calendar did not answer in time'); }
}

// ---------------------------------------------------------------- 3. bot paper portfolio from the status branch
function passcode() {
  if (process.env.CC_PASSCODE) return process.env.CC_PASSCODE.trim();
  try { return execFileSync('security', ['find-generic-password', '-s', 'cc-passcode', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not on a Mac */ }
  try { return fs.readFileSync(path.join(ROOT, '.passcode'), 'utf8').trim(); } catch { return ''; }
}
function openEnc(buf, code) {
  if (buf.subarray(0, 4).toString() !== 'CCE1') throw new Error('not CCE1');
  const key = crypto.pbkdf2Sync(code, buf.subarray(4, 20), 600000, 32, 'sha256');
  const body = buf.subarray(32), d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(20, 32)); d.setAuthTag(body.subarray(body.length - 16));
  return JSON.parse(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString());
}
try {
  try { execFileSync('git', ['-C', ROOT, 'fetch', '-q', 'origin', 'status'], { stdio: 'ignore', timeout: 30000 }); } catch { /* offline: use what we have */ }
  const buf = execFileSync('git', ['-C', ROOT, 'show', 'origin/status:bot.enc'], { maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  const live = openEnc(buf, passcode());
  if ((live.portfolio_synced_at || '') > (tb.portfolio_synced_at || '')) { Object.assign(tb, live); report.added.push(`bot paper portfolio (${money(live.portfolio && live.portfolio.equity)}, synced ${String(live.portfolio_synced_at).slice(0, 16)})`); }
} catch { report.notes.push('No bot.enc on the status branch yet, so the paper-trading card keeps its last data'); }
try {
  const st = JSON.parse(execFileSync('git', ['-C', ROOT, 'show', 'origin/status:status.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  if (st.last_scan && (st.last_scan.at || '') > ((tb.last_scan || {}).at || '')) tb.last_scan = st.last_scan;
} catch { /* no heartbeat */ }

// ---------------------------------------------------------------- 3b. SPY benchmark for the chart (public market data)
async function spy() {
  const ranges = { '24H': ['1d', '5m'], '1D': ['1d', '5m'], '1W': ['5d', '30m'], '1M': ['1mo', '1d'] }; const out = { as_of: now.toISOString() };
  for (const [tf, [range, interval]] of Object.entries(ranges)) {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/SPY?range=${range}&interval=${interval}`, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = (await r.json()).chart.result[0]; const c = j.indicators.quote[0].close;
    out[tf] = j.timestamp.map((t, i) => [new Date(t * 1000).toISOString(), c[i] == null ? null : +c[i].toFixed(2)]).filter(p => p[1] != null);
  }
  return out;
}

// ---------------------------------------------------------------- 4. briefing, rebuilt every day
const upcoming = [...(data.assignments || []), ...(data.events || []).filter(e => /deadline|due|sign[- ]?up|form|regist/i.test(e.title || '')).map(e => ({ ...e, due: e.start }))]
  .filter(a => parse(a.due) && dayDiff(parse(a.due)) >= 0).sort((a, b) => parse(a.due) - parse(b.due));
const alerts = [...(data.alerts || []), ...(data.important || [])].sort((a, b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1));
const today = (data.events || []).filter(e => parse(e.start) && dayDiff(parse(e.start)) === 0);
const p = tb.portfolio;
const prios = [...new Set([...alerts.filter(a => a.priority === 'high').map(a => a.title), ...upcoming.slice(0, 3).map(a => `${a.title}${a.course ? ' (' + a.course + ')' : ''}`), ...(data.todos || []).filter(t => !t.done).map(t => t.title)])].slice(0, 3);
const soon = upcoming.filter(a => dayDiff(parse(a.due)) <= 3).length;
const text = [
  `${soon ? soon + ' deadline' + (soon > 1 ? 's' : '') + ' in the next 3 days' : 'No deadlines in the next 3 days'}${today.length ? `, ${today.length} event${today.length > 1 ? 's' : ''} today` : ''}.`,
  p ? `Paper portfolio ${money(p.equity)} (${p.today >= 0 ? '+' : ''}${money(p.today)} today, ${p.overall >= 0 ? '+' : ''}${money(p.overall)} overall).` : '',
  tb.last_scan && tb.last_scan.verdict ? `Last bot scan: ${tb.last_scan.verdict}.` : '',
].filter(Boolean).join(' ');
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
data.briefing = { date: ymd(now), text, priorities: prios, stock_items: [] };
data.generated_at = now.toISOString();

const linesBuild = () => [`Command Center daily refresh ${now.toLocaleString('en-US')}`,
  `- Briefing rebuilt: ${text}`,
  `- Top priorities: ${prios.join(' | ') || 'none'}`,
  `- Most Important: ${alerts.length} alert(s), ${upcoming.filter(a => dayDiff(parse(a.due)) <= 14).length} deadline(s) in 14 days, ${today.length} event(s) today`,
  `- To-Do: ${(data.todos || []).filter(t => !t.done).length} open`,
  ...report.removed.map(r => `- Cleared ${r}`), ...report.added.map(r => `- Added ${r}`), ...report.notes.map(r => `- Note: ${r}`)];
(async () => {
  try { data.market = data.market || {}; data.market.spy = await spy(); report.added.push(`SPY benchmark (${data.market.spy['1M'].length} daily closes)`); }
  catch (e) { report.notes.push('SPY data not available today (' + String(e.message || e).slice(0, 60) + ')'); }
  const lines = linesBuild();
  if (!DRY) { fs.writeFileSync(DATA, JSON.stringify(data, null, 2) + '\n'); fs.writeFileSync(REPORT, lines.join('\n') + '\n'); }
  console.log(lines.join('\n'));
})();
