#!/usr/bin/env node
/* livetop-exam.js: read Livetop exam/task detail pages (what the teacher says the test covers) and download their files.
   Signs in the same way as school-sync.js (Keychain cc-livetop, or .env.local). Credentials are never printed or saved.
   usage: node tools/livetop-exam.js 10827 11032 ...      (ExamIds)
          node tools/livetop-exam.js --upcoming            (every exam due today or later on the All Tasks page; used by daily-run.sh)
          node tools/livetop-exam.js --task 10688          (TaskId of an assignment)
   output: .study/livetop/<id>/page.txt, page.html and any attached files (gitignored). Prints a short JSON report. */
'use strict';
const { execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..'); const OUT = path.join(ROOT, '.study', 'livetop');
function keychain(service) {
  try {
    const pw = execFileSync('security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\n$/, '');
    const meta = execFileSync('security', ['find-generic-password', '-s', service], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const acct = (meta.match(/"acct"<blob>="([^"]*)"/) || [])[1];
    return acct && pw ? { user: acct, pass: pw } : null;
  } catch { return null; }
}
function envLocal() { try { const o = {}; for (const l of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/); if (m) o[m[1]] = m[2]; } return o; } catch { return {}; } }
const decode = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const toText = h => decode(h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

(async () => {
  const args = process.argv.slice(2); const task = args.includes('--task'); const ids = args.filter(a => /^\d+$/.test(a)); const upcoming = args.includes('--upcoming');
  let c = keychain('cc-livetop'); if (!c) { const e = envLocal(); if (e.LIVETOP_USER && e.LIVETOP_PASSWORD) c = { user: e.LIVETOP_USER, pass: e.LIVETOP_PASSWORD }; }
  if (!c) { console.log(JSON.stringify({ ok: false, reason: 'no saved Livetop login (Keychain cc-livetop)' })); process.exit(1); }
  const jar = new Map(); const keep = r => { for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i).trim(), kv.slice(i + 1)); } };
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const U = 'https://secure.livetop.net/PublicArea.aspx?ref=%2fa%2fPrivateArea%2fMDL_Action%2fDefault.aspx';
  let r = await fetch(U, { headers: { 'user-agent': 'Mozilla/5.0' } }); keep(r); const html = await r.text();
  const field = n => (html.match(new RegExp(`name="${n}"[^>]*value="([^"]*)"`)) || [])[1] || '';
  const body = new URLSearchParams({ __EVENTTARGET: '', __EVENTARGUMENT: '', __VIEWSTATE: field('__VIEWSTATE'), __VIEWSTATEGENERATOR: field('__VIEWSTATEGENERATOR'), __EVENTVALIDATION: field('__EVENTVALIDATION'), TG_TXT_UsernameBox: c.user, TG_TXT_Password: c.pass, TG_BTN_logButton: 'Login' });
  r = await fetch(U, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: ck(), 'user-agent': 'Mozilla/5.0' }, body }); keep(r);
  if (!(r.status >= 300 && r.status < 400)) { console.log(JSON.stringify({ ok: false, reason: 'login did not go through' })); process.exit(1); }
  const BASE = 'https://secure.livetop.net';
  const get = async (u, bin) => { const x = await fetch(u.startsWith('http') ? u : BASE + u, { headers: { cookie: ck(), 'user-agent': 'Mozilla/5.0' }, redirect: 'follow' }); keep(x); if (x.status !== 200) return null; return bin ? { buf: Buffer.from(await x.arrayBuffer()), type: x.headers.get('content-type') || '', disp: x.headers.get('content-disposition') || '' } : x.text(); };
  const report = []; const meta = {};
  if (upcoming) {
    // All Tasks table: each exam row links ViewExam.aspx?ExamId=N and has a dd/mm/yyyy due date.
    const all = await get('/PrivateArea/MDL_Action/Default.aspx?rid=243&ifrsafe=1') || '';
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Hebron' }).format(new Date());
    for (const tr of all.match(/<tr[\s\S]*?<\/tr>/g) || []) {
      const m = tr.match(/ViewExam\.aspx\?ExamId=(\d+)/); const d = tr.match(/(\d{2})\/(\d{2})\/(\d{4})/); if (!m || !d) continue;
      const due = `${d[3]}-${d[2]}-${d[1]}`; if (due < today) continue;
      const cells = (tr.match(/<td[\s\S]*?<\/td>/g) || []).map(toText);
      const title = toText((tr.match(/ViewExam[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '') || cells[0] || '';
      if (!ids.includes(m[1])) ids.push(m[1]); meta[m[1]] = { title: title.replace(/\s*Exam$/i, '').trim(), due, course: (cells.find(c => /Grade|\b9[A-Z]\b/.test(c)) || '').replace(/\s*-\s*Grade\s*\w+$/i, '') };
    }
  }
  for (const id of ids) {
    const page = task ? `/a/PrivateArea/MDL_Courses/Dialogs/SubmitHomework.aspx?TaskId=${id}` : `/a/PrivateArea/MDL_Courses/Dialogs/ViewExam.aspx?ExamId=${id}`;
    let h = await get(page.replace('/a/', '/')); if (!h || /TG_TXT_Password|tg-initurl/.test(h)) h = await get(page); // /a/ returns only the app shell
    const dir = path.join(OUT, String(id)); fs.mkdirSync(dir, { recursive: true });
    if (!h) { report.push({ id, ok: false }); continue; }
    fs.writeFileSync(path.join(dir, 'page.html'), h); const text = toText(h); fs.writeFileSync(path.join(dir, 'page.txt'), text);
    const links = [...new Set([...h.matchAll(/(?:href|src)\s*=\s*["']([^"']+)["']/gi)].map(m => decode(m[1])).filter(u => /download|\.pdf|\.docx?|\.pptx?|\.xlsx?|\.jpe?g|\.png|GetFile|Attachment|FileId/i.test(u) && !/\/(css|js|images?|App_Themes|TG_DesignObjects)\//i.test(u)))];
    // attachments live in a hidden JSON field (TG_HIDDEN_Files); download through GetFileAWSHandler like the web app does
    for (const m of h.matchAll(/name="[^"]*TG_HIDDEN_Files"[^>]*value="([^"]*)"/g)) {
      try { for (const a of JSON.parse(decode(m[1]))) if (a && a.S3FileKey) links.push(`/PrivateArea/MDL_FileSystem/GetFileAWSHandler.ashx?idwnl=1&awsk=${encodeURIComponent(a.S3FileKey)}&fname=${encodeURIComponent(a.FileID || 'file')}`); } catch {}
    }
    const files = [];
    for (const l of links.slice(0, 20)) {
      const u = l.startsWith('http') || l.startsWith('/') ? l : `/a/PrivateArea/MDL_Courses/Dialogs/${l}`;
      const f = await get(u, true).catch(() => null); if (!f || /text\/html/.test(f.type)) continue;
      let name = (f.disp.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i) || [])[1] || new URLSearchParams(u.split('?')[1] || '').get('fname') || path.basename(u.split('?')[0]) || 'file';
      name = decodeURIComponent(name).replace(/[\/\\:]/g, '_').slice(0, 120); fs.writeFileSync(path.join(dir, name), f.buf); files.push(name);
    }
    // Plain text of each file for the guide writer: .docx via textutil, .pdf via PDFKit (both built into macOS).
    const texts = [];
    for (const n of files) {
      const fp = path.join(dir, n); let t = '';
      try {
        if (/\.docx?$|\.rtf$/i.test(n)) t = execFileSync('textutil', ['-convert', 'txt', '-stdout', fp], { encoding: 'utf8', maxBuffer: 20e6 });
        else if (/\.pdf$/i.test(n)) t = execFileSync('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('PDFKit'); const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(${JSON.stringify(fp)})); d.isNil() ? '' : d.string.js`], { encoding: 'utf8', maxBuffer: 50e6 });
      } catch {}
      if (t.trim()) texts.push(`=== ${n}\n${t.trim()}`);
    }
    if (texts.length) fs.writeFileSync(path.join(dir, 'attachment.txt'), texts.join('\n\n'));
    report.push({ id, ok: true, ...(meta[id] || {}), chars: text.length, links: links.length, files });
  }
  if (upcoming) fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ updated_at: new Date().toISOString(), exams: report }, null, 1));
  console.log(JSON.stringify({ ok: true, out: '.study/livetop', report }, null, 1));
})().catch(e => { console.log(JSON.stringify({ ok: false, reason: String(e.message || e) })); process.exit(1); });
