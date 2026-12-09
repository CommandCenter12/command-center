#!/usr/bin/env node
/* school-sync.js — read Horizons Academy (and Livetop, once mapped) straight from the websites and merge into data.json.
   Logins come from the macOS Keychain (saved by the user with `security add-generic-password -s cc-horizons|cc-livetop ...`)
   or, if missing there, from the gitignored chmod-600 file .env.local (HORIZONS_EMAIL/HORIZONS_PASSWORD, LIVETOP_USER/LIVETOP_PASSWORD).
   Credentials are never printed, logged or written anywhere else.
   usage: node tools/school-sync.js [--dry-run]      → prints a JSON report on stdout (no secrets) */
'use strict';
const { execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..'); const DATA = path.join(ROOT, 'data.json'); const dry = process.argv.includes('--dry-run');
const TZ = 'Asia/Hebron'; const report = { ran_at: new Date().toISOString(), horizons: {}, livetop: {}, added: [], updated: [], removed: [] };

// ---- credentials --------------------------------------------------------------
function envLocal() { try { const f = path.join(ROOT, '.env.local'); const o = {}; for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/); if (m) o[m[1]] = m[2]; } return o; } catch { return {}; } }
function keychain(service) {
  try {
    const pw = execFileSync('security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\n$/, '');
    const meta = execFileSync('security', ['find-generic-password', '-s', service], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const acct = (meta.match(/"acct"<blob>="([^"]*)"/) || [])[1];
    return acct && pw ? { user: acct, pass: pw } : null;
  } catch { return null; }
}
function creds(service, uKey, pKey) { const k = keychain(service); if (k) return k; const e = envLocal(); return e[uKey] && e[pKey] ? { user: e[uKey], pass: e[pKey] } : null; }

// ---- helpers --------------------------------------------------------------------
const local = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(iso)).replace(' ', 'T');
const ymd = d => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(d);

// ---- Horizons Academy portal (JSON API behind fportal.horizons-pal.net) ----------
async function horizons() {
  const c = creds('cc-horizons', 'HORIZONS_EMAIL', 'HORIZONS_PASSWORD');
  if (!c) { report.horizons = { ok: false, reason: 'no saved login (Keychain item cc-horizons missing)' }; return null; }
  const B = 'https://fportal.horizons-pal.net/api/gateway/';
  const H = { accept: 'application/json', 'content-type': 'application/json', 'X-Frontend-Client': 'horizons-portal' };
  const lr = await fetch(B + 'authorization/api.v1/auth/login/', { method: 'POST', headers: H, body: JSON.stringify({ email: c.user.toLowerCase(), password: c.pass }) });
  if (!lr.ok) { report.horizons = { ok: false, reason: `login refused (HTTP ${lr.status})` }; return null; }
  const token = (await lr.json()).auth_token; if (!token) { report.horizons = { ok: false, reason: 'login gave no token' }; return null; }
  const set = (lr.headers.getSetCookie ? lr.headers.getSetCookie() : []).map(c => c.split(';')[0]).filter(c => !/^auth_v1=/.test(c));
  const AH = { ...H, cookie: [`auth_v1=${token}`, ...set].join('; ') }; // same as the portal itself: cookie auth, no Authorization header
  const get = async p => { const r = await fetch(B + p, { headers: AH }); if (!r.ok) throw new Error(`${p.split('?')[0]} → HTTP ${r.status}`); return r.json(); };
  const me = await get('authorization/api.v1/auth/users/me/');
  const from = ymd(new Date(Date.now() - 7 * 864e5)), to = ymd(new Date(Date.now() + 120 * 864e5));
  const events = [];
  for (const s of await get(`academic_affairs/api/v1/my_courses/calendar-schedule/?start_date=${from}&end_date=${to}`)) {
    const code = ((s.course && s.course.code) || 'hz').toLowerCase();
    events.push({ id: `hz-${code}-${s.date}`, title: s.title, course: s.course && s.course.name, start: local(s.start_datetime), end: local(s.end_datetime),
      location: s.slot_type === 'On-site' ? ((s.classroom && s.classroom.name) || 'Horizons Academy') : `${(s.classroom && s.classroom.name) || 'Horizons'} (Zoom)`,
      source: 'Horizons Academy', url: s.meeting_link || '', notes: [s.slot_type, s.teacher && `${s.teacher.first_name} ${s.teacher.last_name}`].filter(Boolean).join(' · ') });
  }
  for (const e of await get(`request/api/v1/calendar-events/?user=${me.id}&start_date=${from}&end_date=${to}&skip_event_type=individual_interview`).catch(() => [])) {
    const st = e.start_datetime || e.start || e.start_date, en = e.end_datetime || e.end || e.end_date; if (!st) continue;
    events.push({ id: `hz-ev-${e.id}`, title: e.title || e.name || 'Horizons event', start: /T/.test(st) ? local(st) : st, end: en ? (/T/.test(en) ? local(en) : en) : undefined, location: e.location || 'Horizons Academy', source: 'Horizons Academy', url: e.meeting_link || e.link || '' });
  }
  try { // one-on-one meetings
    const cap = await get('request/api/v1/one-on-one-capabilities/?contract_version=one-on-one-annual%2Fv1&role=student');
    for (const ctx of cap.contexts || []) {
      const b = await get(`request/api/v1/one-on-one-bookings/?plan=${ctx.plan_id}&page=1&page_size=100&contract_version=one-on-one-annual%2Fv1`);
      for (const m of b.results || []) { if (m.cancelled_at || /cancel/i.test(m.state || '') || ymd(new Date(m.start_at)) < from) continue;
        events.push({ id: `hz-1on1-${m.id}`, title: `Horizons one-on-one with ${m.leader_name || 'your leader'}`, start: local(m.start_at), end: local(m.end_at), location: m.location || 'Online', source: 'Horizons Academy', url: m.meeting_link || '' }); }
    }
  } catch (e) { report.horizons.one_on_one_error = String(e.message || e); }
  report.horizons = { ...report.horizons, ok: true, window: [from, to], items: events.length };
  return { events, from, to };
}

// ---- Livetop (secure.livetop.net, ASP.NET form login) -----------------------------
async function livetop() {
  const c = creds('cc-livetop', 'LIVETOP_USER', 'LIVETOP_PASSWORD');
  if (!c) { report.livetop = { ok: false, reason: 'no saved login (Keychain item cc-livetop missing)' }; return null; }
  const jar = new Map(); const keep = r => { for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i).trim(), kv.slice(i + 1)); } };
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const U = 'https://secure.livetop.net/PublicArea.aspx?ref=%2fa%2fPrivateArea%2fMDL_Action%2fDefault.aspx';
  let r = await fetch(U, { headers: { 'user-agent': 'Mozilla/5.0' } }); keep(r); const html = await r.text();
  const field = n => (html.match(new RegExp(`name="${n}"[^>]*value="([^"]*)"`)) || [])[1] || '';
  const body = new URLSearchParams({ __EVENTTARGET: '', __EVENTARGUMENT: '', __VIEWSTATE: field('__VIEWSTATE'), __VIEWSTATEGENERATOR: field('__VIEWSTATEGENERATOR'), __EVENTVALIDATION: field('__EVENTVALIDATION'), TG_TXT_UsernameBox: c.user, TG_TXT_Password: c.pass, TG_BTN_logButton: 'Login' });
  r = await fetch(U, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: ck(), 'user-agent': 'Mozilla/5.0' }, body }); keep(r);
  const after = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null; const text = after ? '' : await r.text();
  if (/captcha/i.test(text) && /<img[^>]*captcha|g-recaptcha|data-sitekey/i.test(text)) { report.livetop = { ok: false, reason: 'Livetop asked for a captcha; sign in once by hand' }; return null; }
  if (!after) { report.livetop = { ok: false, reason: 'login did not go through (wrong password or the page changed)' }; return null; }
  // Signed in: read every course's Tasks list (server-rendered table: Title+type | Course | Due dd/mm/yyyy | Status).
  const BASE = 'https://secure.livetop.net';
  const get = async u => { const x = await fetch(BASE + u, { headers: { cookie: ck(), 'user-agent': 'Mozilla/5.0' }, redirect: 'manual' }); keep(x); return x.status === 200 ? x.text() : ''; };
  // "All Tasks" across every course (the same table the site shows under My Backpack > All Tasks).
  const list = await parseLivetopTasks(['all'], async () => get('/PrivateArea/MDL_Action/Default.aspx?rid=243&ifrsafe=1'));
  report.livetop = { ok: true, items: list.length };
  return list;
}

/* Turn each course's Tasks table into assignments. Exported shape matches data.assignments. */
async function parseLivetopTasks(ids, fetchCourse) {
  // Tags are matched quote-aware (attributes such as onclick or tooltips can contain '>' or even HTML), then entities are
  // decoded; if anything tag-like is still left (double-escaped tooltips), keep only the text after the last '>'.
  const decode = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const strip = h => { let t = decode(h.replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g, ' ')); t = decode(t);
    if (/[<>]|onclick=|class="/i.test(t)) { const k = t.lastIndexOf('>'); const lead = (t.match(/^\s*(Exam|Assignment|Quiz|Homework|Task|Project)\b/i) || [])[1]; t = t.slice(k + 1).replace(/<[^>]*$/, ''); if (lead) t = `${t} ${lead}`; }
    return t.replace(/\s+/g, ' ').trim(); };
  const out = [];
  for (const id of ids) {
    const html = await fetchCourse(id); if (!html) continue;
    for (const tr of html.match(/<tr[\s\S]*?<\/tr>/g) || []) {
      const cells = (tr.match(/<td[\s\S]*?<\/td>/g) || []).map(strip);
      const di = cells.findIndex(c => /^\d{2}\/\d{2}\/\d{4}$/.test(c)); if (di < 2) continue;
      let title = cells[di - 2]; const course = cells[di - 1].replace(/\s*-\s*Grade\s*\w+$/i, ''); const [dd, mm, yy] = cells[di].split('/');
      const tm = title.match(/\s*(Exam|Assignment|Quiz|Homework|Task|Project)$/i); const type = tm ? tm[1] : 'Task'; if (tm) title = title.slice(0, tm.index).trim();
      const due = `${yy}-${mm}-${dd}`; const status = cells[di + 1] && cells[di + 1] !== '—' ? cells[di + 1] : '';
      const key = require('crypto').createHash('sha1').update(`${course}|${title}|${due}`).digest('hex').slice(0, 10);
      out.push({ id: `lt-${key}`, title, course, due, type, status, source: 'Livetop', url: 'https://secure.livetop.net/a/PrivateArea/MDL_Action/Default.aspx?rid=243',
        priority: /exam|midterm|final|test/i.test(`${type} ${title}`) ? 'high' : 'med' });
    }
  }
  return out;
}

(async () => {
  const hz = await horizons().catch(e => { report.horizons = { ok: false, reason: String(e.message || e) }; return null; });
  const lt = await livetop().catch(e => { report.livetop = { ok: false, reason: String(e.message || e) }; return null; });
  if (lt) {
    const data = JSON.parse(fs.readFileSync(DATA, 'utf8')); const today = ymd(new Date());
    const before = new Map((data.assignments || []).filter(a => a.source === 'Livetop').map(a => [a.id, a]));
    // Livetop is the source of truth for its own items: keep past ones (daily-refresh clears them), replace the future ones.
    data.assignments = (data.assignments || []).filter(a => !(a.source === 'Livetop' && String(a.due).slice(0, 10) >= today));
    for (const a of lt) { const old = before.get(a.id); data.assignments.push(old ? { ...old, ...a, status: old.status === 'done' ? 'done' : a.status } : a); if (!old) report.added.push(`Livetop: ${a.title} (${a.course}) ${a.due}`); }
    for (const [id, a] of before) if (String(a.due).slice(0, 10) >= today && !lt.some(x => x.id === id)) report.removed.push(`Livetop: ${a.title} ${a.due}`);
    if (!dry) fs.writeFileSync(DATA, JSON.stringify(data, null, 2) + '\n');
  }
  if (hz) {
    const data = JSON.parse(fs.readFileSync(DATA, 'utf8')); data.events = data.events || [];
    const byId = new Map(data.events.map(e => [e.id, e])); const fresh = new Set(hz.events.map(e => e.id));
    for (const e of hz.events) { const old = byId.get(e.id); if (!old) { data.events.push(e); report.added.push(`${e.title} ${e.start}`); } else if (old.start !== e.start || old.url !== e.url || old.end !== e.end) { Object.assign(old, e); report.updated.push(`${e.title} ${e.start}`); } }
    const today = ymd(new Date());
    // Horizons items that are still in the future but no longer on the portal were cancelled or moved.
    data.events = data.events.filter(e => { const gone = e.source === 'Horizons Academy' && /^hz-/.test(e.id) && !e.manual && e.start.slice(0, 10) >= today && e.start.slice(0, 10) <= hz.to && !fresh.has(e.id); if (gone) report.removed.push(`${e.title} ${e.start}`); return !gone; });
    data.events.sort((a, b) => a.start.localeCompare(b.start));
    data.generated_at = new Date().toISOString();
    if (!dry) fs.writeFileSync(DATA, JSON.stringify(data, null, 2) + '\n');
  }
  console.log(JSON.stringify(report, null, 1));
})();
