#!/usr/bin/env node
/* guide-todo.js: which upcoming Livetop exams still need a study guide (or have newer teacher files than their guide)?
   Reads .study/livetop/index.json (written by livetop-exam.js --upcoming) and data.json. Prints a JSON array, or nothing. */
'use strict';
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..'); const DIR = path.join(ROOT, '.study', 'livetop');
let idx, data; try { idx = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')); data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8')); } catch { process.exit(0); }
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Hebron' }).format(new Date());
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const out = [];
for (const e of idx.exams || []) {
  if (!e.ok || !e.due || e.due < today) continue;
  const a = (data.assignments || []).find(x => x.due === e.due && (norm(x.title).includes(norm(e.title)) || norm(e.title).includes(norm(x.title))));
  const course = (a && a.course) || e.course || '';
  const g = (data.study_guides || []).find(x => x.exam_id === String(e.id) || (x.match && x.match.due === e.due && x.match.course === course));
  const att = path.join(DIR, String(e.id), 'attachment.txt'); const page = path.join(DIR, String(e.id), 'page.txt');
  const src = fs.existsSync(att) ? att : page; if (!fs.existsSync(src)) continue;
  const stale = g && fs.statSync(src).mtimeMs > Date.parse(g.updated_at || g.created_at || 0) + 60000 && fs.readFileSync(src, 'utf8') !== (g.source_text || null);
  if (!g || stale) out.push({ exam_id: String(e.id), title: e.title, course, due: e.due, assignment_id: a ? a.id : null, existing_guide: g ? g.id : null, teacher_file: path.relative(ROOT, src) });
}
if (out.length) console.log(JSON.stringify(out, null, 1));
