/* Command Center — app.js
   Everything runs in the browser. Personal data is fetched as AES-GCM
   ciphertext (data.enc, screenshots/*.enc) and decrypted in memory only. */
(() => {
'use strict';

/* ------------------------------------------------------------------ helpers */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const enc = new TextEncoder();
const dec = new TextDecoder();
const DATA_URL = 'data.enc';
const PBKDF2_ITER = 600000;
const LOCK_AFTER_MS = 5 * 60 * 1000;
const OWNER_FALLBACK = 'Mohammad';
const APP_VERSION = '2.0.0';
const LS = { apps: 'cc.customApps', hidden: 'cc.hiddenApps', todo: 'cc.todoState', theme: 'cc.theme', previews: 'cc.previews', actions: 'cc.actions', notes: 'cc.notes', bio: 'cc.bio', userId: 'cc.userId', gemini: 'cc.openverseKey', model: 'cc.model' };
const SS_KEY = 'cc.session';

const state = { data: null, key: null, salt: null, passcode: null, urls: [], lastActivity: Date.now(), idleTimer: null, unlocked: false, shotsLoaded: false };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* cc-sec-helpers:start (cc-sec-2026-12-05) */
const safeUrl = u => { try { const x = new URL(String(u || ''), 'https://invalid.example/'); return /^https?:$/.test(x.protocol) && x.hostname !== 'invalid.example' ? x.href : '#'; } catch { return '#'; } };
const safeImg = u => { const v = String(u || ''); return /^assets\/[\w/.-]+\.(png|jpe?g|webp|svg)$/.test(v) || /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v) || /^blob:https?:\/\//.test(v) || /^https:\/\/[^\s"'<>]+$/.test(v) ? v : ''; };
/* cc-sec-helpers:end */
const lsGet = (k, fb) => { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch { return fb; } };
// Only keys that are part of the saved copy trigger a save (cc.syncSeen etc. used to start an endless save loop).
const SAVED_KEYS = new Set([LS.apps, LS.hidden, LS.todo, LS.actions, LS.notes, LS.theme, LS.previews, 'cc.printer']);
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } if (SAVED_KEYS.has(k)) scheduleSync(); };
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const hex = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array((s.match(/../g) || []).map(h => parseInt(h, 16)));
const b64u = u8 => btoa(Array.from(u8, c => String.fromCharCode(c)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));

let toastTimer;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms); }
window.ccToast = toast;

const money = (n, d = 2) => (n < 0 ? '-' : '') + '$' + Math.abs(+n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = n => (n >= 0 ? '+' : '') + (+n).toFixed(2) + '%';
const num = (n, d = 2) => (+n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

function parseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 23, 59); }
  const d = new Date(s); return isNaN(d) ? null : d;
}
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayDiff = d => Math.round((startOfDay(d) - startOfDay(new Date())) / 864e5);
function relDay(d) {
  const n = dayDiff(d);
  if (n < 0) return n === -1 ? 'Yesterday' : `${-n}d overdue`;
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n < 7) return d.toLocaleDateString('en-US', { weekday: 'long' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
const fmtDate = d => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const fmtTime = d => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function relTime(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const m = Math.round((Date.now() - d) / 60000);
  if (m < 2) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + fmtTime(d);
}
const isTouch = matchMedia('(hover: none)').matches;

/* ------------------------------------------------------------------- crypto */
function parseEnc(buf) {
  const u = new Uint8Array(buf);
  if (u.length < 48 || u[0] !== 0x43 || u[1] !== 0x43 || u[2] !== 0x45 || u[3] !== 0x31) throw new Error('Not an encrypted Command Center file');
  return { salt: u.slice(4, 20), iv: u.slice(20, 32), ct: u.slice(32) };
}
const keyCache = new Map();
async function deriveKey(passcode, salt) {
  const ck = hex(salt) + ':' + passcode;
  if (keyCache.has(ck)) return keyCache.get(ck);
  const base = await crypto.subtle.importKey('raw', enc.encode(passcode), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  keyCache.set(ck, key); return key;
}
const importRawKey = raw => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
async function decryptBuf(buf, key) { const { iv, ct } = parseEnc(buf); return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct); }

let encCache = null;
async function fetchEnc(force) {
  if (!encCache || force) {
    const r = await fetch(DATA_URL, { cache: 'no-store' });
    if (!r.ok) throw new Error('data.enc is missing — run ./publish.sh');
    encCache = await r.arrayBuffer();
  }
  return encCache;
}
async function keyForSalt(salt) {
  if (state.key && state.salt && hex(salt) === hex(state.salt)) return state.key;
  if (state.passcode) return deriveKey(state.passcode, salt);
  throw new Error('Locked');
}
async function decryptFile(path) {
  const r = await fetch(path, { cache: 'no-store' });
  if (!r.ok) throw new Error('Missing ' + path);
  const buf = await r.arrayBuffer();
  const { salt } = parseEnc(buf);
  const key = await keyForSalt(salt);
  return decryptBuf(buf, key);
}

/* ------------------------------------------------------------------ session */
async function saveSession(key, salt) {
  try { const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key)); sessionStorage.setItem(SS_KEY, JSON.stringify({ salt: hex(salt), key: hex(raw) })); } catch { /* ignore */ }
}
async function restoreSession() {
  let s; try { s = JSON.parse(sessionStorage.getItem(SS_KEY) || 'null'); } catch { s = null; }
  if (!s || !s.salt || !s.key) return false;
  const buf = await fetchEnc();
  const { salt } = parseEnc(buf);
  if (hex(salt) !== s.salt) return false;
  const key = await importRawKey(unhex(s.key));
  const plain = await decryptBuf(buf, key);
  state.key = key; state.salt = salt;
  onUnlocked(JSON.parse(dec.decode(plain)), true);
  return true;
}
async function unlockWithPasscode(code) {
  const buf = await fetchEnc();
  const { salt } = parseEnc(buf);
  const key = await deriveKey(code, salt);
  const plain = await decryptBuf(buf, key); // throws on a wrong passcode (GCM auth)
  state.key = key; state.salt = salt; state.passcode = code;
  await saveSession(key, salt);
  return JSON.parse(dec.decode(plain));
}

/* --------------------------------------------------------------- lock screen */
const lock = { code: '', busy: false, mode: 'unlock', resolve: null };
const lockEl = $('#lock'), dotsEl = $('#dots'), lockLabel = $('#lock-label'), lockHint = $('#lock-hint');
function renderDots() { dotsEl.innerHTML = Array.from({ length: 8 }, (_, i) => `<span class="${i < lock.code.length ? 'on' : ''}"></span>`).join(''); }
function tickClock() {
  const d = new Date();
  $('#lock-time').textContent = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/i, '');
  $('#lock-date').textContent = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}
function pressKey(k) {
  if (lock.busy || lock.code.length >= 8) return;
  lock.code += k; renderDots();
  if (lock.code.length === 8) setTimeout(submitCode, 80);
}
function delKey() { if (lock.busy) return; lock.code = lock.code.slice(0, -1); renderDots(); }
function lockFail(msg) {
  dotsEl.classList.add('shake');
  if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
  setTimeout(() => { dotsEl.classList.remove('shake'); lock.code = ''; renderDots(); if ($('#pin')) $('#pin').value = ''; lockLabel.textContent = msg || 'Wrong Passcode'; }, 480);
}
async function submitCode() {
  if (lock.busy || lock.code.length !== 8) return;
  lock.busy = true; lockLabel.textContent = 'Unlocking…';
  const code = lock.code;
  try {
    if (lock.mode === 'confirm') {            // re-enter passcode to enroll biometrics
      const buf = await fetchEnc(); const { salt } = parseEnc(buf);
      await decryptBuf(buf, await deriveKey(code, salt));
      state.passcode = code; lock.code = ''; renderDots(); lock.mode = 'unlock';
      hideLock(); lock.resolve && lock.resolve(code); lock.resolve = null;
    } else {
      const data = await unlockWithPasscode(code);
      onUnlocked(data);
    }
  } catch (e) {
    console.warn(e);
    lockFail(/missing|publish/.test(String(e.message)) ? 'No data yet — run ./publish.sh' : 'Wrong Passcode');
  } finally { lock.busy = false; }
}
function showLock(mode = 'unlock') {
  lock.mode = mode; lock.code = ''; renderDots(); if ($('#pin')) $('#pin').value = '';
  lockLabel.textContent = mode === 'confirm' ? 'Confirm Passcode' : 'Enter your 8-digit PIN';
  lockHint.textContent = '';
  lockEl.hidden = false; requestAnimationFrame(() => lockEl.classList.remove('hide'));
  document.body.classList.add('locked');
  refreshBioButtons();
}
function hideLock() {
  lockEl.classList.add('hide'); document.body.classList.remove('locked');
  setTimeout(() => { if (lockEl.classList.contains('hide')) lockEl.hidden = true; }, 600);
}
function askPasscode() { return new Promise(res => { lock.resolve = res; showLock('confirm'); }); }

const keypadEl = $('#keypad'); if (keypadEl) keypadEl.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.key != null) pressKey(b.dataset.key);
  else if (b.id === 'key-del') delKey();
  else if (b.id === 'key-bio') bioUnlock();
});
$('#bio-btn').addEventListener('click', bioUnlock);
document.addEventListener('keydown', e => {
  if (lockEl.hidden || lockEl.classList.contains('hide')) return;
  if (e.target && e.target.id === 'pin') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[0-9]$/.test(e.key)) { pressKey(e.key); flashKey(e.key); e.preventDefault(); }
  else if (e.key === 'Backspace') { delKey(); e.preventDefault(); }
  else if (e.key === 'Enter') { submitCode(); e.preventDefault(); }
  else if (e.key === 'Escape') { lock.code = ''; renderDots(); }
});
function flashKey(k) { const b = $(`#keypad button[data-key="${k}"]`); if (!b) return; b.classList.add('pressed'); setTimeout(() => b.classList.remove('pressed'), 120); }

/* -------------------------------------------------- Face ID / Touch ID (WebAuthn) */
const RP_ID = location.hostname;
const bioRec = () => lsGet(LS.bio, null);
let bioAvailable = false;
async function detectBio() {
  try { bioAvailable = !!(window.PublicKeyCredential && window.isSecureContext) && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); }
  catch { bioAvailable = false; }
  refreshBioButtons();
}
function refreshBioButtons() {
  const rec = bioRec();
  const ok = bioAvailable && rec && rec.wrapped && lock.mode === 'unlock';
  $('#key-bio').hidden = true; $('#bio-btn').hidden = false;
}
function userIdBytes() { let id = lsGet(LS.userId, null); if (!id) { id = b64u(rand(16)); lsSet(LS.userId, id); } return unb64u(id); }
async function hkdfKey(secret) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('cc-bio-wrap-v1'), info: enc.encode('passcode') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
function idb() { return new Promise((res, rej) => { const r = indexedDB.open('cc-keys', 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function localWrapKey(create) {
  const db = await idb();
  const get = () => new Promise((res, rej) => { const q = db.transaction('keys', 'readonly').objectStore('keys').get('wrap'); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); });
  let k = await get();
  if (!k && create) {
    k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await new Promise((res, rej) => { const tx = db.transaction('keys', 'readwrite'); tx.objectStore('keys').put(k, 'wrap'); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  }
  if (!k) throw new Error('This browser has no local biometric key. Enroll again.');
  return k;
}
// Step 1: create a platform passkey (Face ID / Touch ID) for this origin.
async function bioEnrollStep1() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: rand(32),
    rp: { name: 'Command Center', id: RP_ID },
    user: { id: userIdBytes(), name: 'mohammad', displayName: state.data?.owner?.name || OWNER_FALLBACK },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
    timeout: 60000, attestation: 'none', extensions: { prf: {} }
  } });
  const ext = (cred.getClientExtensionResults && cred.getClientExtensionResults()) || {};
  lsSet(LS.bio, { v: 1, credId: b64u(new Uint8Array(cred.rawId)), prfSalt: b64u(rand(32)), prfHint: ext.prf ? !!ext.prf.enabled : null, pending: true, enrolledAt: new Date().toISOString() });
}
// Step 2: evaluate the credential once (PRF) and wrap the passcode with the result.
async function bioEnrollStep2() {
  const rec = bioRec(); if (!rec) throw new Error('Start enrollment first');
  if (!state.passcode) await askPasscode();
  const prfSalt = unb64u(rec.prfSalt);
  let secret = null, assertion;
  try {
    assertion = await navigator.credentials.get({ publicKey: { challenge: rand(32), rpId: RP_ID, allowCredentials: [{ type: 'public-key', id: unb64u(rec.credId), transports: ['internal'] }], userVerification: 'required', timeout: 60000, extensions: { prf: { eval: { first: prfSalt } } } } });
    const r = assertion.getClientExtensionResults && assertion.getClientExtensionResults().prf;
    if (r && r.results && r.results.first) secret = new Uint8Array(r.results.first);
  } catch (e) { throw e; }
  const method = secret ? 'prf' : 'local';
  const wrapKey = secret ? await hkdfKey(secret) : await localWrapKey(true);
  const iv = rand(12);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, enc.encode(state.passcode)));
  lsSet(LS.bio, { ...rec, pending: false, method, iv: b64u(iv), wrapped: b64u(wrapped), confirmedAt: new Date().toISOString() });
  return method;
}
async function bioUnwrapPasscode() {
  const rec = bioRec(); if (rec && rec.pending && !rec.wrapped) throw new Error('setup not finished. Open Settings and press Enroll this device'); if (!rec || !rec.wrapped) throw new Error('not set up on this device. Open Settings and press Enroll this device');
  const opts = { challenge: rand(32), rpId: RP_ID, allowCredentials: [{ type: 'public-key', id: unb64u(rec.credId), transports: ['internal'] }], userVerification: 'required', timeout: 60000 };
  if (rec.method === 'prf') opts.extensions = { prf: { eval: { first: unb64u(rec.prfSalt) } } };
  const a = await navigator.credentials.get({ publicKey: opts });
  let wrapKey;
  if (rec.method === 'prf') {
    const r = a.getClientExtensionResults && a.getClientExtensionResults().prf;
    if (!r || !r.results || !r.results.first) throw new Error('This browser did not return the biometric key. Use the passcode.');
    wrapKey = await hkdfKey(new Uint8Array(r.results.first));
  } else wrapKey = await localWrapKey(false);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(rec.iv) }, wrapKey, unb64u(rec.wrapped));
  return dec.decode(plain);
}
function bioMsg(e) {
  const m = { NotAllowedError: 'Face ID / Touch ID was cancelled or timed out. Use your PIN.', SecurityError: 'This browser blocked biometrics for this site. Use your PIN.', NotSupportedError: 'This browser does not support Face ID / Touch ID here. Use your PIN.', InvalidStateError: 'No biometric key on this device yet. Enroll it in Settings, or use your PIN.', AbortError: 'Biometric check stopped. Use your PIN.' };
  if (e && m[e.name]) return m[e.name];
  return e && e.message ? 'Biometrics unavailable (' + String(e.message).slice(0, 80) + '). Use your PIN.' : 'Biometrics unavailable. Use your PIN.';
}
async function bioUnlock() {
  if (lock.busy) return;
  if (!bioAvailable) { lockHint.textContent = 'Face ID / Touch ID is not available in this browser. Use your PIN.'; return; }
  lock.busy = true; lockHint.textContent = ''; lockLabel.textContent = 'Face ID / Touch ID…';
  try {
    const code = await bioUnwrapPasscode();
    lockLabel.textContent = 'Unlocking…';
    const data = await unlockWithPasscode(code);
    onUnlocked(data);
  } catch (e) {
    console.warn(e);
    lockLabel.textContent = 'Enter your 8-digit PIN';
    lockHint.textContent = bioMsg(e);
  } finally { lock.busy = false; }
}

/* ------------------------------------------------------------------ unlock */
function onUnlocked(data, restored) {
  hydrateImages().catch(() => {}); pullRemote(false).catch(e => setSync('Cloud load skipped: ' + e.message));
  // The synced file wraps the app data as { sync, updated, ls, images, data }. Unwrap it, or the lists stay empty
  // whenever the cloud copy is not newer than this browser's last load.
  const unwrapped = data && data.sync !== undefined && data.data ? data.data : data;
  state.data = stripSecrets(unwrapped || {}); state.unlocked = true;
  hideLock();
  $('#app').hidden = false;
  renderAll(); loadLive();
  resetIdle();
  if (!restored) toast(`Welcome back, ${state.data.owner?.name || OWNER_FALLBACK}`);
}
function lockNow(reason) {
  state.urls.forEach(u => URL.revokeObjectURL(u)); state.urls = [];
  state.data = null; state.key = null; state.salt = null; state.passcode = null; state.unlocked = false; state.shotsLoaded = false; liveBot = null; renderApprovals();
  keyCache.clear();
  try { sessionStorage.removeItem(SS_KEY); } catch { /* ignore */ }
  $$('.sheet.open').forEach(s => closeSheet(s));
  hidePreview(); $('#lightbox').hidden = true;
  $('#app').hidden = true;
  $('#pane-shots').innerHTML = ''; $('#guide-view').innerHTML = '';
  showLock('unlock');
  if (reason) lockHint.textContent = reason;
}
function resetIdle() {
  state.lastActivity = Date.now();
  clearTimeout(state.idleTimer);
  if (state.unlocked) state.idleTimer = setTimeout(() => lockNow('Locked after 5 minutes of inactivity'), LOCK_AFTER_MS);
}
['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach(ev => document.addEventListener(ev, () => { if (state.unlocked) resetIdle(); }, { passive: true }));
let mmTick = 0; document.addEventListener('mousemove', () => { if (state.unlocked && Date.now() - mmTick > 5000) { mmTick = Date.now(); resetIdle(); } }, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.unlocked && Date.now() - state.lastActivity > LOCK_AFTER_MS) lockNow('Locked while you were away'); });
$('#btn-lock').addEventListener('click', () => lockNow());

/* ------------------------------------------------------------------- theme */
const mqLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const pref = lsGet(LS.theme, 'light');   // opens light unless you pick Dark or Auto in Settings (saved)
  const t = pref === 'dark' || pref === 'light' ? pref : (mqLight.matches ? 'light' : 'dark');
  document.documentElement.setAttribute('data-theme', t);
  $$('#theme-seg button').forEach(b => b.classList.toggle('active', b.dataset.theme === pref));
}
mqLight.addEventListener('change', applyTheme);
$('#btn-theme').addEventListener('click', () => { const cur = document.documentElement.getAttribute('data-theme'); lsSet(LS.theme, cur === 'dark' ? 'light' : 'dark'); applyTheme(); });
$('#theme-seg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; lsSet(LS.theme, b.dataset.theme); applyTheme(); });

/* ------------------------------------------------------------------ header */
const HOLIDAYS = new Set(['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']);
const EARLY_CLOSE = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);
function marketStatus() {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
  const t = (+p.hour % 24) * 60 + +p.minute, ymd = `${p.year}-${p.month}-${p.day}`;
  if (p.weekday === 'Sat' || p.weekday === 'Sun' || HOLIDAYS.has(ymd)) return { label: 'Market closed', cls: 'closed' };
  const close = EARLY_CLOSE.has(ymd) ? 13 * 60 : 16 * 60;
  if (t >= 240 && t < 570) return { label: 'Pre-market', cls: 'pre' };
  if (t >= 570 && t < close) return { label: 'Market open', cls: 'open' };
  if (t >= close && t < 1200) return { label: 'After hours', cls: 'after' };
  return { label: 'Market closed', cls: 'closed' };
}
function renderHeader() {
  const h = new Date().getHours();
  const g = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  $('#greeting').textContent = `${g}, ${state.data?.owner?.name || OWNER_FALLBACK}`;
  const d = new Date();
  $('#today').textContent = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const m = marketStatus(); const el = $('#market'); el.textContent = m.label; el.className = 'market ' + m.cls;
  $('#cal-dow').textContent = d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
  $('#cal-day').textContent = d.getDate();
}

/* ------------------------------------------------------------- items / todo */
function allItems() {
  const d = state.data || {}; const items = [];
  (d.assignments || []).forEach(a => items.push({ ...cleanItem(a), kind: 'assignment', date: parseDate(a.due) }));
  (d.events || []).forEach(e => items.push({ ...cleanItem(e), kind: 'event', date: parseDate(e.start) }));
  return items.filter(i => i.date).sort((a, b) => a.date - b.date);
}
/* Scraped titles sometimes carry leftover HTML (e.g. Livetop's 'Exam</span>" class="tg-link" onclick=...>Title'). Keep only the readable text. */
function cleanTitle(v) {
  let t = String(v ?? '');
  for (let k = 0; k < 2; k++) t = t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  if (/[<>]|onclick=|class="/i.test(t)) { const k = t.lastIndexOf('>'); if (k >= 0) t = t.slice(k + 1); t = t.replace(/<[^>]*$/, ''); }
  return t.replace(/\s+/g, ' ').trim();
}
const cleanItem = x => (x && typeof x.title === 'string') ? { ...x, title: cleanTitle(x.title) } : x;
/* The same exam or deadline can arrive from several places (Livetop, the morning sync's alerts, Calendar).
   Two items on the same day whose titles say the same thing (ignoring dates, course in brackets, punctuation) are one item. */
const DUP_STOP = new Set(['the', 'a', 'an', 'for', 'of', 'to', 'on', 'in', 'deadline', 'due', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec']);
const dupWords = t => String(t || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !DUP_STOP.has(w) && !/^\d+(st|nd|rd|th)?$/.test(w));
const dupRank = i => (i.kind === 'assignment' || i.source === 'assignment') ? 0 : i.kind === 'event' ? 1 : 2;
function dedupeItems(list, dateOf) {
  const kept = [];
  for (const it of [...list].sort((a, b) => dupRank(a) - dupRank(b))) {
    const d = dateOf(it), day = d ? d.toDateString() : '', w = dupWords(it.title);
    const twin = kept.find(k => { if (k.id === it.id) return true; const kd = dateOf(k); if (!w.length || (kd ? kd.toDateString() : '') !== day) return false; const kw = dupWords(k.title); const [a, b] = w.length <= kw.length ? [w, kw] : [kw, w]; return a.length > 0 && a.every(x => b.includes(x)); });
    if (twin) { if (it.priority === 'high') twin.priority = 'high'; continue; }
    kept.push({ ...it });
  }
  return kept;
}
const prioClass = p => p === 'high' ? 'high' : p === 'low' ? 'low' : 'med';
function alertItems() {
  const d = state.data || {}; const now = Date.now();
  return [...(d.alerts || []), ...(d.important || [])].filter(x => x && x.title && (!x.expires || new Date(x.expires) > now))
    .map(x => ({ ...cleanItem(x), kind: x.kind || 'alert', date: parseDate(x.due || x.start) || new Date() }));
}
/* One action per item, chosen by what it really is: video call, form, schoolwork, or a plain deadline/event. */
const VIDEO_RE = /(^|\.)(zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com)\b/i;
const FORM_RE = /(forms\.gle|docs\.google\.com\/forms|forms\.office\.com|typeform\.com|jotform\.com|tally\.so|\/forms?\b)/i;
const WORK_RE = /\b(homework|hw|quiz|assignment|worksheet|exam|test|essay|project|lab|reading)\b/i;
function itemKind(i) {
  const url = typeof i.url === 'string' && /^https:\/\//.test(i.url) ? i.url : (typeof i.link === 'string' && /^https:\/\//.test(i.link) ? i.link : '');
  let host = '', hn = ''; try { if (url) { const u = new URL(url); hn = u.hostname; host = hn + u.pathname; } } catch { /* bad url */ }
  const text = `${i.title || ''} ${i.location || ''}`;
  if (hn && VIDEO_RE.test(hn)) return { type: 'video', url };
  if (FORM_RE.test(host) || /\b(form|sign[- ]?up|register|registration|rsvp)\b/i.test(text)) return { type: 'form', url };
  if (i.kind === 'assignment' || WORK_RE.test(text)) return { type: 'work', url };
  return { type: i.kind === 'event' ? 'event' : 'deadline', url };
}
function itemAction(i) {
  const k = itemKind(i); const link = (label, title) => `<a class="pill tiny" href="${esc(k.url)}" target="_blank" rel="noopener" title="${esc(title)}">${label}</a>`;
  const src = i.source && i.kind === 'alert' ? `<span class="tag gray">${esc(i.source)}</span>` : '';
  const gb = guideFor(i.id, i) ? `<button type="button" class="pill tiny" data-guide="${esc(i.id)}" title="Open the study guide">📘 Show study guide</button>` : '';
  if (k.type === 'video') return link('🎥 Join', 'Join the video call');
  if (k.type === 'form') return k.url ? link('📝 Open Form', 'Open the online form') : `<span class="tag gray" title="Online form">📝 Form</span>${src}`;
  if (k.type === 'work') return `${k.url ? link('📖 Open', 'Open the assignment') : ''}${gb}` || '<span class="tag gray">📖</span>';
  const icon = k.type === 'event' ? '📅' : '🚩';
  return `${k.url ? link(icon + ' Open', 'Open') : `<span class="tag gray" title="${k.type === 'event' ? 'Event' : 'Deadline'}">${icon}</span>`}${src}${gb}`;
}
function deadlineItems() {
  const ts = todoState();
  const fromEvents = allItems().filter(i => i.kind === 'event' && ['form', 'deadline'].includes(itemKind(i).type) || /\bdeadline\b|\bdue\b/i.test(i.kind === 'event' ? i.title || '' : ''));
  return dedupeItems([...allItems().filter(i => i.kind === 'assignment'), ...fromEvents, ...alertItems()]
    .filter(i => i.date && dayDiff(i.date) >= 0 && !ts.done[i.id] && i.status !== 'done'), i => i.date).sort((x, y) => x.date - y.date);
}
function renderImportant() {
  const ts = todoState();
  const dated = allItems().filter(i => (i.kind === 'event' ? dayDiff(i.date) >= 0 : dayDiff(i.date) >= 0 && dayDiff(i.date) <= 14) && !ts.done[i.id] && i.status !== 'done');
  const items = dedupeItems([...alertItems().filter(x => !ts.done[x.id]), ...dated], i => i.date).sort((x, y) => (x.priority === 'high' ? 0 : 1) - (y.priority === 'high' ? 0 : 1) || x.date - y.date).slice(0, 10);
  $('#imp-count').textContent = items.length ? `${items.length} upcoming` : '';
  $('#important-list').innerHTML = items.length ? items.map(i => {
    const n = dayDiff(i.date);
    const when = `<span class="when ${n <= 0 ? 'today' : n <= 2 ? 'soon' : ''}">${esc(relDay(i.date))}<br>${i.kind === 'event' ? esc(fmtTime(i.date)) : esc(i.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</span>`;
    const sub = [i.course, i.location, i.source].filter(Boolean).join(' · ');
    const act = itemAction(i);
    return `<li><span class="bar ${i.kind === 'event' ? 'event' : i.kind === 'alert' ? 'alert' : prioClass(i.priority)}"></span>${when}<div class="body"><div class="title">${esc(i.title)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div><div class="acts">${act}</div></li>`;
  }).join('') : '<li class="empty">Nothing urgent. Enjoy the calm ☀️</li>';
}
function todoState() { const s = lsGet(LS.todo, null); return s && typeof s === 'object' ? { done: s.done || {}, custom: s.custom || [], removed: s.removed || {} } : { done: {}, custom: [], removed: {} }; }
function allTodos() {
  const d = state.data || {}; const ts = todoState(); const base = [];
  (d.todos || []).forEach(t => base.push({ ...t, source: 'data' }));
  (d.assignments || []).forEach(a => { if (!(d.todos || []).some(t => t.id === a.id)) base.push({ id: a.id, title: a.title, due: a.due, priority: a.priority, course: a.course, kind: 'assignment', source: 'assignment', done: a.status === 'done' }); });
  [...(d.events || []).filter(e => ['form', 'deadline'].includes(itemKind(e).type) && /form|sign[- ]?up|regist|deadline|due/i.test(e.title || '')), ...(d.alerts || [])].forEach(e => { if (!base.some(t => t.id === e.id)) base.push({ id: e.id, title: e.title, due: e.due || e.start, priority: e.priority, course: e.source, source: 'deadline' }); });
  ts.custom.forEach(c => base.push({ ...c, source: 'custom' }));
  const weekAgo = Date.now() - 7 * 864e5, dayAgo = Date.now() - 864e5;
  return dedupeItems(base.map(cleanItem), t => parseDate(t.due)).filter(t => !ts.removed[t.id]).filter(t => { const dd = parseDate(t.due); if (t.source !== 'custom' && dd && dd < weekAgo) return false; const doneAt = ts.done[t.id]; return !(typeof doneAt === 'number' && doneAt < dayAgo); }).map(t => ({ ...t, done: !!ts.done[t.id] || t.done === true, dueDate: parseDate(t.due) }))
    .sort((a, b) => (a.done - b.done) || ((a.dueDate || 8.64e15) - (b.dueDate || 8.64e15)));
}
function renderTodo() {
  const todos = allTodos(); const open = todos.filter(t => !t.done).length;
  $('#todo-count').textContent = `${open} open`;
  $('#todo-list').innerHTML = todos.length ? todos.map((t, ti) => {
    const due = t.dueDate ? `<span class="${dayDiff(t.dueDate) < 0 && !t.done ? 'down' : ''}">${esc(relDay(t.dueDate))}</span>` : '';
    const sub = [t.course, due].filter(Boolean).join(' · ');
    const flag = t.priority === 'high' ? '<span class="flag" title="High priority">🚩</span>' : '';
    const guide = !t.done && guideFor(t.id, t) ? `<button type="button" class="pill tiny" data-guide="${esc(t.id)}">📘 Show study guide</button>` : '';
    return `<li class="${t.done ? 'done' : ''}" data-id="${esc(t.id)}"><button type="button" class="check ${t.done ? 'on' : ''}" aria-label="Toggle done">${t.done ? '✓' : ''}</button><div class="body"><div class="title">${esc(t.title)} ${flag}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="acts">${guide}<button type="button" class="cross" aria-label="Cross out" title="Cross out">✕</button><button type="button" class="trash liquid" aria-label="Delete this and its study guide" title="Hold to delete this and its study guide"><svg class="can" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><defs><clipPath id="cc-can-${ti}"><path d="M6.5 8h11l-1 12.2a1.6 1.6 0 0 1-1.6 1.3H9.1a1.6 1.6 0 0 1-1.6-1.3z"/></clipPath></defs><g clip-path="url(#cc-can-${ti})"><path class="liquid-wave" d="M0 0h48v40H0z"/></g><path d="M6.5 8h11l-1 12.2a1.6 1.6 0 0 1-1.6 1.3H9.1a1.6 1.6 0 0 1-1.6-1.3zM4.5 6h15M10 6V4.6c0-.6.4-1 1-1h2c.6 0 1 .4 1 1V6M10.3 11.5v6.5M13.7 11.5v6.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div></li>`;
  }).join('') : '<li class="empty">No reminders yet.</li>';
  bindTrash();
}
$('#todo-list').addEventListener('click', e => {
  const li = e.target.closest('li[data-id]'); if (!li) return;
  const id = li.dataset.id; const ts = todoState();
  if (e.target.closest('.check')) { if (ts.done[id]) delete ts.done[id]; else ts.done[id] = Date.now(); lsSet(LS.todo, ts); renderTodo(); renderImportant(); renderBriefing(); }
  else if (e.target.closest('.cross')) { ts.done[id] = Date.now(); lsSet(LS.todo, ts); renderTodo(); renderImportant(); renderBriefing(); }
  // .trash is press-and-hold (liquid fills the can), wired in bindTrash()
});
function bindTrash() {
  if (!window.UIFX) return;
  $$('#todo-list .trash.liquid').forEach(b => window.UIFX.hold(b, () => {
    const li = b.closest('li[data-id]'); if (!li) return;
    li.classList.add('melting');                       // the row drips away, then it's gone
    return new Promise(res => setTimeout(() => { deleteTodoAndGuide(li.dataset.id, true); res(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420));
  }, { ms: 1100 }));
}
function deleteTodoAndGuide(id, held) {
  if (!held && !confirm('Delete this and its study guide? This cannot be undone.')) return;
  const ts = todoState(); ts.removed[id] = true; ts.custom = ts.custom.filter(c => c.id !== id); lsSet(LS.todo, ts);
  if (state.data) {
    const before = (state.data.study_guides || []).length;
    state.data.study_guides = (state.data.study_guides || []).filter(g => g.assignment_id !== id && g.id !== id && g.todo_id !== id);
    if (state.data.study_guides.length !== before) scheduleSync();
  }
  renderTodo(); renderImportant(); renderBriefing(); renderGuides(); toast('Deleted');
}
function addTodo(title, due, priority) {
  if (!title) return;
  const ts = todoState();
  ts.custom.push({ id: 'c-' + Date.now().toString(36), title, due: due || null, priority: priority || 'med', created: new Date().toISOString() });
  lsSet(LS.todo, ts); renderTodo(); renderBriefing();
}
$('#todo-add').addEventListener('submit', e => { e.preventDefault(); const t = $('#todo-input').value.trim(); if (!t) return; addTodo(t, $('#todo-date').value || null); $('#todo-input').value = ''; $('#todo-date').value = ''; toast('Added to your list'); });
document.addEventListener('click', e => { const b = e.target.closest('[data-guide]'); if (b) { e.preventDefault(); requestStudyGuide(b.dataset.guide); } });

/* ---------------------------------------------------------------- briefing */
function briefingFresh(d) { const t = parseDate((d.briefing && d.briefing.date) || d.generated_at); return !!t && dayDiff(t) === 0; }
function autoBriefingText() {
  const ts = todoState(); const tb = bot() || {}; const p = tb.portfolio;
  const due = deadlineItems().filter(i => dayDiff(i.date) <= 3).length;
  const ev = allItems().filter(i => i.kind === 'event' && dayDiff(i.date) === 0).length;
  const parts = [`${due ? due + ' deadline' + (due > 1 ? 's' : '') + ' in the next 3 days' : 'No deadlines in the next 3 days'}${ev ? `, ${ev} event${ev > 1 ? 's' : ''} today` : ''}.`];
  if (p) parts.push(`Paper portfolio ${money(p.equity)} (${p.today >= 0 ? '+' : ''}${money(p.today)} today).`);
  const sc = (liveStatus && liveStatus.last_scan) || tb.last_scan; if (sc && sc.verdict) parts.push(`Last bot scan: ${sc.verdict}.`);
  return parts.join(' ');
}
const prioKey = t => String(t || '').toLowerCase().replace(/^\s*(due|today|reminder|deadline)\s*:\s*/, '').replace(/[^a-z0-9]+/g, ' ').trim();
const samePrio = (a, b) => { if (a === b) return true; const x = a.split(' '), y = b.split(' '); const [s1, l1] = x.length <= y.length ? [x, y] : [y, x]; return s1.length > 0 && s1.every(w => l1.includes(w)); };
function renderBriefing() {
  const d = state.data || {}; const fresh = briefingFresh(d); const b = fresh ? (d.briefing || {}) : {};
  $('#briefing-text').textContent = b.text || autoBriefingText();
  $('#briefing-time').textContent = fresh && d.generated_at ? 'Synced ' + relTime(d.generated_at) : 'Live summary';
  const ts = todoState();
  // Only things still due today or later: an item drops off once its day is over.
  const auto = [...deadlineItems().filter(i => i.priority === 'high' || dayDiff(i.date) <= 7).map(i => i.course && !String(i.title).toLowerCase().includes(String(i.course).toLowerCase().split(' ')[0]) ? `${i.title} (${i.course})` : i.title), ...allTodos().filter(t => !t.done && (!t.dueDate || dayDiff(t.dueDate) >= 0)).map(t => t.title)];
  const doneTitles = allTodos().filter(t => t.done).map(t => prioKey(t.title));
  const prios = [];
  for (const p of ((b.priorities && b.priorities.length) ? b.priorities : auto).map(String)) {
    const k = prioKey(p);
    if (!k || doneTitles.includes(k) || prios.some(q => samePrio(prioKey(q), k))) continue;   // "Due: midterm (Chem)" = "midterm (Chem)"
    prios.push(p); if (prios.length === 3) break;
  }
  $('#brief-priorities').innerHTML = prios.length ? prios.map((p, i) => `<li><span class="tag ${i === 0 ? 'red' : i === 1 ? 'orange' : 'blue'}">${i + 1}</span><span>${esc(p)}</span></li>`).join('') : '<li class="muted">Nothing queued</li>';
  const dl = deadlineItems().filter(i => dayDiff(i.date) <= 10).slice(0, 4);
  $('#brief-deadlines').innerHTML = dl.length ? dl.map(i => `<li><span class="tag ${dayDiff(i.date) <= 1 ? 'red' : dayDiff(i.date) <= 3 ? 'orange' : 'gray'}">${esc(relDay(i.date))}</span><span>${esc(i.title)}${i.course ? ` <span class="muted">· ${esc(i.course)}</span>` : ''}</span></li>`).join('') : '<li class="muted">No deadlines in the next 10 days</li>';
  const tbb = bot() || {}; const tp = tbb.portfolio;
  const st = (b.stock_items && b.stock_items.length) ? b.stock_items.map(s => `<li><span class="tag purple">${esc(s.ticker || '')}</span><span>${esc(s.text || s)}</span></li>`) : [
    ...(tp ? [`<li><span class="tag ${tp.today >= 0 ? 'green' : 'red'}">P&amp;L</span><span>Paper ${esc(money(tp.equity))} · ${tp.today >= 0 ? '+' : ''}${esc(money(tp.today))} today</span></li>`] : []),
    ...((tp && tp.positions) || []).slice(0, 2).map(x => `<li><span class="tag blue">${esc(x.ticker)}</span><span>${esc(String(x.qty))} sh · stop ${esc(money(x.stop))}</span></li>`),
    ...(tbb.watchlist || []).filter(w => w.day_change_pct != null && w.day_change_pct <= -2).slice(0, 2).map(w => `<li><span class="tag orange">${esc(w.ticker)}</span><span>${esc(pct(w.day_change_pct))} dip · committee check</span></li>`)];
  $('#brief-stocks').innerHTML = st.length ? st.join('') : '<li class="muted">No bot updates yet. Open Portfolio for the paper account.</li>';
}

/* -------------------------------------------------------------------- apps */
const SVG_DOCS = `<svg viewBox="0 0 48 48" width="34" height="34" aria-hidden="true"><path fill="#fff" d="M30 4H13a3 3 0 0 0-3 3v34a3 3 0 0 0 3 3h22a3 3 0 0 0 3-3V12z"/><path fill="#c6dafc" d="M30 4v8h8z"/><g fill="#4285f4"><rect x="16" y="22" width="16" height="2.4" rx="1.2"/><rect x="16" y="27" width="16" height="2.4" rx="1.2"/><rect x="16" y="32" width="11" height="2.4" rx="1.2"/></g></svg>`;
const SVG_DRIVE = `<svg viewBox="0 0 87.3 78" width="34" height="34" aria-hidden="true"><path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/><path d="M43.65 25L29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3L1.2 48.5C.4 49.9 0 51.45 0 53h27.5z" fill="#00ac47"/><path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75L86.1 57.5c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5z" fill="#ea4335"/><path d="M43.65 25L57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/><path d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/><path d="M73.4 26.5L60.7 4.5c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/></svg>`;
const DEFAULT_APPS = [
  { id: 'livetop', name: 'Livetop', url: 'https://secure.livetop.net/', icon: 'LT', bg: 'linear-gradient(145deg,#2f8bff,#0b3fb8)' },
  { id: 'gdocs', name: 'Google Docs', url: 'https://docs.google.com', svg: SVG_DOCS, bg: 'linear-gradient(145deg,#5a9bff,#2b6fe0)' },
  { id: 'gdrive', name: 'Google Drive', url: 'https://drive.google.com', svg: SVG_DRIVE, bg: 'linear-gradient(145deg,#ffffff,#e8edf5)' },
  { id: 'horizons', name: 'Horizons Academy', url: 'https://fportal.horizons-pal.net/requests/student/planned-courses/', icon: '🎓', bg: 'linear-gradient(145deg,#8e7bff,#3b22b5)' },
  { id: 'nayzak', name: 'Horizons Courses', url: 'https://nayzakcourses.net/my/', icon: '📚', bg: 'linear-gradient(145deg,#ffb340,#ff5e3a)' },
  { id: 'makerworld', name: 'MakerWorld', url: 'https://makerworld.com', icon: '🧩', bg: 'linear-gradient(145deg,#35e0a8,#0a9f6e)' },
  { id: 'hmh', name: 'HMH Ed', url: 'https://www.hmhco.com/ui/login/', icon: '📖', bg: 'linear-gradient(145deg,#ff5f7e,#b3123a)' },
  { id: 'flashforge', name: 'FlashForge AD5X', builtin: 'printer', icon: '🖨️', bg: 'linear-gradient(145deg,#4b5163,#15171f)' },
  { id: 'stocks', name: 'Robinhood Stocks', builtin: 'stocks', icon: '📈', bg: 'linear-gradient(145deg,#2c2c2e,#000)' },
  { id: 'guides', name: 'Study Guides', builtin: 'guides', icon: '📘', bg: 'linear-gradient(145deg,#6e6cff,#2d2b9a)' },
  { id: 'openverse', name: 'OpenVerse AI', url: 'https://commandcenter12.github.io/open-verse-ai/portal.html', icon: 'OV', bg: 'linear-gradient(145deg,#7b5cff,#2b1a8f)' },
  { id: 'hcb', name: 'HCB Bank', url: 'https://hcb.hackclub.com/', icon: 'HCB', bg: 'linear-gradient(145deg,#f2495f,#c81d3a)' },
  { id: 'fabricate', name: 'Fabricate', url: 'https://fabricate.hackclub.com/dashboard', icon: 'FB', bg: 'linear-gradient(145deg,#1f3a33,#10251f)' },
  { id: 'slack', name: 'Slack', url: 'https://slack.com/', icon: 'SL', bg: 'linear-gradient(145deg,#ffffff,#eef1f5)' },
  { id: 'hackclub', name: 'Hack Club', url: 'https://hackclub.com/programs', icon: 'HC', bg: 'linear-gradient(145deg,#ff8c37,#ec3750)' },
];
const LOGOS = { livetop: 'assets/logos/livetop.png', gdocs: 'assets/logos/google-docs.png', gdrive: 'assets/logos/google-drive.png', horizons: 'assets/logos/horizons-academy.png', nayzak: 'assets/logos/horizons-courses.png', makerworld: 'assets/logos/makerworld.png', hmh: 'assets/logos/hmh-ed.png', flashforge: 'assets/logos/flashforge.png', stocks: 'assets/logos/robinhood.png', hcb: 'assets/logos/hcb.png', fabricate: 'assets/logos/fabricate.png', slack: 'assets/logos/slack.png', hackclub: 'assets/logos/hackclub.png', openverse: 'assets/logos/openverse.svg' };
DEFAULT_APPS.forEach(x => { if (LOGOS[x.id]) x.image = LOGOS[x.id]; });
const DOCK_IDS = ['livetop', 'gdocs', 'stocks', 'guides', 'openverse'];
function allApps() {
  const hidden = new Set(lsGet(LS.hidden, []));
  const dataApps = (state.data && Array.isArray(state.data.apps) && state.data.apps.length) ? state.data.apps : null;
  // Saved app lists from older data still get any built-in apps added since (and their logos).
  const fromData = dataApps ? [...dataApps.map(a => (!a.image && LOGOS[a.id]) ? { ...a, image: LOGOS[a.id] } : a), ...DEFAULT_APPS.filter(d => !dataApps.some(a => a.id === d.id))] : DEFAULT_APPS;
  const custom = lsGet(LS.apps, []).map(a => ({ ...a, custom: true }));
  return [...fromData, ...custom].filter(a => !hidden.has(a.id));
}
const ICON_FALLBACK = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M8 12h8M12 8v8"/></svg>`;
function glyphHtml(a) {
  if (a.icon && /\p{Extended_Pictographic}/u.test(a.icon)) return `<span>${esc(a.icon)}</span>`;
  const t = String(a.icon || a.name || '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2);
  return t ? `<span class="glyph-text">${esc(t)}</span>` : ICON_FALLBACK;
}
function iconHtml(a0) {
  const a = Object.assign({}, a0, imgOf(a0) ? { image: imgOf(a0) } : {});
  const img = safeImg(a.image) || (/^https:\/\//.test(a.icon || '') ? a.icon : '');
  const svg = a.svg && [SVG_DOCS, SVG_DRIVE].includes(a.svg) ? a.svg : '';
  const bg = esc(a.bg || a.color || 'linear-gradient(145deg,#5aa9ff,#1f6fd6)');
  if (img) return `<div class="icon logo" style="background:#ffffff" data-bg="${bg}" data-glyph="${esc(encodeURIComponent(glyphHtml(a)))}"><img src="${esc(img)}" alt="" loading="lazy"></div>`;
  return `<div class="icon" style="background:${bg}">${svg || glyphHtml(a)}</div>`;
}
/* A logo that fails to load turns into the app's colored tile with its letters, never a blank square. */
document.addEventListener('error', e => {
  const im = e.target; if (!(im instanceof HTMLImageElement)) return; const box = im.closest('.icon'); if (!box) return;
  box.classList.remove('logo'); box.style.background = box.dataset.bg || 'linear-gradient(145deg,#5aa9ff,#1f6fd6)';
  box.innerHTML = box.dataset.glyph ? decodeURIComponent(box.dataset.glyph) : ICON_FALLBACK;
}, true);
function appHtml(a, inDock) {
  const href = a.builtin ? '#' : safeUrl(a.url);
  const badge = a.builtin ? '' : `<button type="button" class="pv-badge" data-pv="${esc(a.id)}" aria-label="Preview ${esc(a.name)}">👁</button>`;
  return `<a class="app-item ${a.custom ? 'custom' : ''}" href="${esc(href)}" ${a.builtin ? `data-builtin="${esc(a.builtin)}"` : 'target="_blank" rel="noopener"'} data-app="${esc(a.id)}" title="${esc(a.name)}">${badge}${iconHtml(a)}<span class="app-label">${esc(a.name)}</span></a>`;
}
function renderApps() {
  const apps = allApps();
  $('#app-grid').innerHTML = apps.map(a => appHtml(a)).join('');
  $('#dock').innerHTML = DOCK_IDS.map(id => apps.find(a => a.id === id)).filter(Boolean).map(a => appHtml(a, true)).join('');
}
function findApp(id) { return allApps().find(a => a.id === id); }
document.addEventListener('click', e => {
  const badge = e.target.closest('.pv-badge');
  if (badge) { e.preventDefault(); e.stopPropagation(); const a = findApp(badge.dataset.pv); if (a) showPreview(a, badge.closest('.app-item')); return; }
  const item = e.target.closest('.app-item');
  if (item && item.dataset.builtin) { e.preventDefault(); openBuiltin(item.dataset.builtin); return; }
  if (item && longPressed) { e.preventDefault(); longPressed = false; }
});
function openBuiltin(which) { if (which === 'stocks') openStocks(); else if (which === 'guides') openGuides(); else if (which === 'printer') $('#widget-printer').scrollIntoView({ behavior: 'smooth', block: 'center' }); }

/* -------------------------------------------------------------- previews */
const previewsOn = () => lsGet(LS.previews, true);
const thumbUrl = (url, bust) => `https://s0.wp.com/mshots/v1/${encodeURIComponent(url)}?w=640&h=400${bust ? `&_=${bust}` : ''}`;
const favUrl = url => { try { return `https://www.google.com/s2/favicons?domain=${new URL(url).hostname}&sz=64`; } catch { return ''; } };
const pv = $('#preview'); let pvApp = null, pvTimer = null, pvRetry = 0, hoverTimer = null, longPressed = false;
function showPreview(app, anchor) {
  if (!app || app.builtin) return;
  pvApp = app; pvRetry = 0;
  $('#pv-name').textContent = app.name;
  try { $('#pv-host').textContent = new URL(app.url).hostname; } catch { $('#pv-host').textContent = app.url; }
  $('#pv-favicon').src = favUrl(app.url);
  $('#pv-open').href = safeUrl(app.url);
  $('#pv-remove').hidden = !app.custom;
  pv.hidden = false;
  loadThumb(app.url, false);
  if (!isTouch && anchor) {
    const r = anchor.getBoundingClientRect(); const w = 340, h = 330; let left = r.left + r.width / 2 - w / 2, top = r.bottom + 10;
    left = Math.max(12, Math.min(innerWidth - w - 12, left));
    if (top + h > innerHeight - 20) top = Math.max(12, r.top - h - 10);
    pv.style.left = left + 'px'; pv.style.top = top + 'px'; pv.style.bottom = 'auto';
  }
}
function loadThumb(url, bust) {
  const img = $('#pv-img'), ld = $('#pv-loading'); clearTimeout(pvTimer);
  if (!previewsOn()) { img.removeAttribute('src'); ld.textContent = 'Live previews are off (Settings)'; ld.hidden = false; return; }
  ld.textContent = 'Loading preview…'; ld.hidden = false;
  img.onload = () => { ld.hidden = true; if (pvRetry < 2) { pvRetry++; pvTimer = setTimeout(() => { if (!pv.hidden && pvApp && pvApp.url === url) { const i2 = new Image(); i2.onload = () => { img.src = i2.src; }; i2.src = thumbUrl(url, Date.now()); } }, 4000); } };
  img.onerror = () => { ld.textContent = 'Preview unavailable'; };
  img.src = thumbUrl(url, bust ? Date.now() : '');
}
function hidePreview() { pv.hidden = true; pvApp = null; clearTimeout(pvTimer); }
$('#pv-close').addEventListener('click', hidePreview);
$('#pv-refresh').addEventListener('click', () => pvApp && loadThumb(pvApp.url, true));
$('#pv-remove').addEventListener('click', () => { if (!pvApp) return; lsSet(LS.apps, lsGet(LS.apps, []).filter(a => a.id !== pvApp.id)); hidePreview(); renderApps(); toast('App removed'); });
document.addEventListener('pointerdown', e => { if (!pv.hidden && !pv.contains(e.target) && !e.target.closest('.pv-badge')) hidePreview(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { hidePreview(); const s = $('.sheet.open'); if (s) closeSheet(s); $('#lightbox').hidden = true; } });
// Desktop hover previews
document.addEventListener('mouseover', e => {
  if (isTouch || !previewsOn()) return;
  const item = e.target.closest('.app-item'); if (!item || item.dataset.builtin) return;
  clearTimeout(hoverTimer); hoverTimer = setTimeout(() => { const a = findApp(item.dataset.app); if (a) showPreview(a, item); }, 500);
});
document.addEventListener('mouseout', e => { const item = e.target.closest('.app-item'); if (item) clearTimeout(hoverTimer); });
// Touch long-press previews
let lpTimer = null;
document.addEventListener('touchstart', e => { const item = e.target.closest('.app-item'); if (!item || item.dataset.builtin) return; lpTimer = setTimeout(() => { longPressed = true; const a = findApp(item.dataset.app); if (a) { showPreview(a, item); if (navigator.vibrate) navigator.vibrate(15); } }, 480); }, { passive: true });
['touchend', 'touchmove', 'touchcancel'].forEach(ev => document.addEventListener(ev, () => clearTimeout(lpTimer), { passive: true }));

/* ------------------------------------------------------------------ sheets */
function openSheet(el) { el.inert = false; el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); hidePreview(); }
function closeSheet(el) { if (el.contains(document.activeElement) && document.activeElement.blur) document.activeElement.blur(); el.inert = true; el.classList.remove('open'); el.setAttribute('aria-hidden', 'true'); }
$$('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(s); }));

/* ----------------------------------------------------------------- add app */
let aaImage = null;
$('#aa-file').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  if (!/^image\//.test(f.type)) { toast('Please choose an image file'); return; }
  const src = URL.createObjectURL(f); const img = new Image();
  img.onload = () => {
    const s = 128, c = document.createElement('canvas'); c.width = s; c.height = s;
    const x = c.getContext('2d'), k = Math.max(s / img.width, s / img.height), w = img.width * k, h = img.height * k;
    x.drawImage(img, (s - w) / 2, (s - h) / 2, w, h);
    aaImage = c.toDataURL('image/png');
    $('#aa-icon-preview').innerHTML = `<img src="${aaImage}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
    $('#aa-img-note').textContent = 'Using image: ' + f.name;
    URL.revokeObjectURL(src);
  };
  img.onerror = () => { toast('Could not read that image'); URL.revokeObjectURL(src); };
  img.src = src;
});
$('#btn-add-app').addEventListener('click', () => { $('#addapp-form').reset(); aaImage = null; $('#aa-img-note').textContent = 'No image chosen. The icon above is used.'; $('#aa-icon-preview').textContent = '📚'; $('#aa-icon-preview').style.background = '#5e5ce6'; $('#aa-thumb').removeAttribute('src'); openSheet($('#sheet-addapp')); setTimeout(() => $('#aa-name').focus(), 100); });
$('#aa-icon').addEventListener('input', e => { $('#aa-icon-preview').textContent = e.target.value.trim() || ($('#aa-name').value.trim().slice(0, 2) || '📚'); });
$('#aa-name').addEventListener('input', e => { if (!aaImage && !$('#aa-icon').value.trim()) $('#aa-icon-preview').textContent = e.target.value.trim().slice(0, 2) || '📚'; });
$('#aa-color').addEventListener('input', e => { $('#aa-icon-preview').style.background = e.target.value; });
let aaTimer; $('#aa-url').addEventListener('input', e => { clearTimeout(aaTimer); const v = e.target.value.trim(); if (!/^https?:\/\/\S+\.\S+/.test(v) || !previewsOn()) return; aaTimer = setTimeout(() => { $('#aa-thumb').src = thumbUrl(v); }, 700); });
$('#addapp-form').addEventListener('submit', e => {
  e.preventDefault();
  let url = $('#aa-url').value.trim(); if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const name = $('#aa-name').value.trim(); const icon = $('#aa-icon').value.trim() || name.slice(0, 2); const color = $('#aa-color').value;
  const apps = lsGet(LS.apps, []); const aid = 'u-' + Date.now().toString(36); if (aaImage) idbPut('img-' + aid, aaImage).catch(() => {}); apps.push({ id: aid, name, url, icon, imageKey: aaImage ? 'img-' + aid : undefined, bg: `linear-gradient(145deg, ${color}, ${shade(color, -35)})` }); lsSet(LS.apps, apps);
  closeSheet($('#sheet-addapp')); renderApps(); toast(`${name} added to your Home Screen`);
});
function shade(hexc, amt) { const n = parseInt(hexc.slice(1), 16); const c = v => Math.max(0, Math.min(255, v + amt)); return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => c(v).toString(16).padStart(2, '0')).join(''); }

/* ------------------------------------------------------------------ stocks */
const ACTIONS = ['AUTO', 'HOLDING', 'BUY SIGNAL', 'WATCHING', 'VETOED', 'TRIM'];
const actionColor = a => ({ 'BUY SIGNAL': 'green', 'BUY MORE': 'green', 'TRIM': 'red', 'VETOED': 'red', 'SET LIMIT ORDER': 'orange', 'HOLDING': 'blue', 'HOLD': 'blue', 'WATCHING': 'gray', 'WATCH': 'gray' }[a] || 'gray');
/* Live status from the trading bot: open position → HOLDING, latest committee vote → BUY SIGNAL / VETOED, otherwise WATCHING. */
function botActionFor(r) {
  const tb = bot() || {}; const t = String(r.ticker || '').toUpperCase();
  if (((tb.portfolio && tb.portfolio.positions) || []).some(p => String(p.ticker).toUpperCase() === t)) return 'HOLDING';
  if (r.held) return 'HOLDING';
  const v = (tb.votes || []).find(x => String(x.ticker).toUpperCase() === t);
  if (v && (v.veto || /VETO|CUT|REJECT/i.test(v.decision || ''))) return 'VETOED';
  if (v && /BUY/i.test(v.decision || '')) return 'BUY SIGNAL';
  const w = (tb.watchlist || []).find(x => String(x.ticker).toUpperCase() === t);
  if (w && /VETO|REJECT/i.test(w.status || '')) return 'VETOED';
  if (w && /BUY/i.test(w.status || '') && !/NO/i.test(w.status || '')) return 'BUY SIGNAL';
  if (r.held) return 'HOLDING';
  return 'WATCHING';
}
function stockRows() { const s = (state.data && state.data.stocks) || {}; return [...(s.holdings || []).map(h => ({ ...h, held: true })), ...(s.watchlist || [])]; }
function actionFor(r) { const o = lsGet(LS.actions, {}); const mine = o[r.ticker]; return mine && mine !== 'AUTO' && ACTIONS.includes(mine) ? mine : botActionFor(r); }
function noteFor(r) { const o = lsGet(LS.notes, {}); return o[r.ticker] != null ? o[r.ticker] : (r.plan || ''); }
function signalFor(r) {
  const L = r.levels || {}; const p = +r.price || 0; const parts = []; let cls = 'gray';
  if (L.sma50 && L.sma200) {
    if (p > L.sma50 && L.sma50 > L.sma200) { parts.push('Uptrend'); cls = 'green'; }
    else if (p < L.sma50 && p > L.sma200) { parts.push('Pullback'); cls = 'orange'; }
    else if (p < L.sma50 && p < L.sma200) { parts.push('Downtrend'); cls = 'red'; }
    else { parts.push('Mixed trend'); cls = 'gray'; }
  }
  if (L.rsi14 != null) { if (L.rsi14 >= 70) parts.push('overbought'); else if (L.rsi14 <= 30) parts.push('oversold'); }
  if (L.low20 && p <= L.low20 * 1.02) parts.push('at 20d support'); else if (L.high20 && p >= L.high20 * 0.98) parts.push('at 20d resistance');
  return { label: parts.join(' · ') || 'No data', cls };
}
function openStocks() { openSheet($('#sheet-stocks')); renderStocks(); switchTab('overview'); }
function switchTab(name) { $$('#stocks-tabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name)); $$('#sheet-stocks .tabpane').forEach(p => p.classList.toggle('active', p.dataset.pane === name)); if (name === 'shots') loadScreenshots(); }
$('#stocks-tabs').addEventListener('click', e => { const t = e.target.closest('.tab'); if (t) switchTab(t.dataset.tab); });
function renderStocks() {
  const s = (state.data && state.data.stocks) || {}; const sum = s.summary || {}; const tb = bot();
  const asof = [s.as_of, tb && tb.portfolio_synced_at, liveStatus && liveStatus.updated_at].filter(Boolean).sort().pop();
  $('#stocks-asof').textContent = asof ? 'As of ' + relTime(asof) : '';
  $('#pane-overview').innerHTML = `
    <section class="approvals ap-inline" id="bot-approvals-modal" hidden></section>
    <div id="bot-portfolio"></div>
    ${rhAccountHtml(sum, s)}
    <div class="ov-grid">
      <div class="box">${scanStatusHtml(tb)}${watchlistHtml(tb, s)}</div>
      <div class="box">${rulesHtml(tb)}</div>
    </div>
    <p class="disclaimer">Paper trading until the go-live check passes. Signals are mechanical, not investment advice.</p>`;
  if (window.BotApprovals) window.BotApprovals.render($('#bot-approvals-modal'), tb);
  if (window.BotPortfolio) window.BotPortfolio.render($('#bot-portfolio'), tb, spyData());
  renderHoldings();
}
/* Real Robinhood account: one quiet line instead of a wall of $0.00 tiles. */
function rhAccountHtml(sum, s) {
  const v = +sum.total_value || 0;
  if (!v) return `<div class="rh-line muted small">Robinhood account: ${money(0)} (not funded yet). The bot trades on paper above until go-live.</div>`;
  const day = sum.day_change != null ? ` · <span class="${sum.day_change >= 0 ? 'up' : 'down'}">${money(sum.day_change)} today</span>` : '';
  return `<div class="rh-line small">Robinhood account <b>${money(v)}</b>${day} · cash ${money(sum.cash || 0)}${s.as_of ? ` <span class="muted">· ${esc(relTime(s.as_of))}</span>` : ''}</div>`;
}
function scanStatusHtml(tb) {
  const st = liveStatus || {}; const sc = (tb && tb.last_scan && (!st.last_scan || (tb.last_scan.at || '') >= (st.last_scan.at || ''))) ? tb.last_scan : (st.last_scan || {});
  const up = st.updated_at ? (Date.now() - new Date(st.updated_at)) < 30 * 60e3 : null;
  const dot = up == null ? '' : `<span class="dot ${up ? 'ok' : 'bad'}"></span>${up ? 'Bot online' : 'Bot offline'} · `;
  const verdict = sc.verdict || '—'; const buying = /BUY/i.test(verdict) && !/NO TRADE/i.test(verdict);
  return `<h3>Scan status</h3><div class="scan-line"><span class="tag ${buying ? 'green' : 'gray'}">${esc(verdict)}</span>
    <span class="small muted">${dot}last scan ${sc.at ? esc(relTime(sc.at)) : esc([sc.date, sc.time_et && sc.time_et + ' ET'].filter(Boolean).join(' ') || 'not yet')} · scans 11:45 &amp; 1:30 PM ET</span></div>`;
}
function watchlistHtml(tb, s) {
  const list = (tb && tb.watchlist && tb.watchlist.length ? tb.watchlist : (s.watchlist || [])).slice(0, 10);
  if (!list.length) return '<p class="small muted">Watchlist is empty.</p>';
  return `<h3 style="margin-top:12px">Watchlist</h3><ul class="wl">${list.map(w => {
    const ch = w.day_change_pct; return `<li><b>${esc(w.ticker)}</b><span>${w.price != null ? money(w.price) : '—'}</span><span class="${ch == null ? 'muted' : ch >= 0 ? 'up' : 'down'}">${ch == null ? '' : pct(ch)}</span><span class="small muted">${esc(w.status || w.action || '')}</span></li>`; }).join('')}</ul>`;
}
const RULES = [
  ['Halal first', 'AAOIFI screen on every ticker (business, debt &lt; 30%, cash &lt; 30%, impure income &lt; 5%). Unverified = skip.'],
  ['$10 max risk', 'Position size is set so a stop-out loses $10 or less. No margin.'],
  ['3-Investor Committee', 'Buys need a unanimous 3/3 vote. The Risk Guardian can veto any trade.'],
  ['−2% Dip Analyzer', 'Looks at quality names that drop 2% or more and only buys a dip the committee approves.'],
  ['Broker-side stop-loss', 'Every position gets a stop held at the broker, so it protects even if the Mac is off.'],
];
function rulesHtml(tb) {
  const rules = (tb && Array.isArray(tb.rules) && tb.rules.length) ? tb.rules.map(r => [r.name, esc(r.text)]) : RULES;
  return `<h3>Rules</h3><ul class="rules">${rules.map(([k, v]) => `<li><b>${esc(k)}</b><span>${v}</span></li>`).join('')}</ul>`;
}
function renderHoldings() {
  const rows = stockRows();
  if (!rows.length) { $('#pane-holdings').innerHTML = '<p class="muted">No holdings or watchlist items yet.</p>'; return; }
  const body = rows.map(r => {
    const L = r.levels || {}; const sig = signalFor(r); const a = actionFor(r);
    const vs50 = L.sma50 ? ((r.price / L.sma50 - 1) * 100) : null; const vs200 = L.sma200 ? ((r.price / L.sma200 - 1) * 100) : null;
    const earnD = r.earnings && parseDate(r.earnings.date); const earn = earnD && dayDiff(earnD) >= 0 ? `${esc(r.earnings.date)}${r.earnings.timing ? ' ' + esc(r.earnings.timing.toUpperCase()) : ''}${r.earnings.verified === false ? ' <span class="muted">(est.)</span>' : ''}` : '—';
    const held = r.held ? `<div class="sub">${esc(num(r.shares, 4))} sh · avg ${money(r.avg_cost)}</div>` : '';
    return `<tr class="main" data-t="${esc(r.ticker)}"><td><span class="sym">${esc(r.ticker)}</span><span class="name">${esc(r.name || '')}</span>${held}</td>
      <td><b>${money(r.price)}</b><div class="sub ${r.day_change_pct >= 0 ? 'up' : 'down'}">${r.day_change_pct != null ? pct(r.day_change_pct) : ''}</div></td>
      <td>${vs50 != null ? `<span class="${vs50 >= 0 ? 'up' : 'down'}">${pct(vs50)}</span>` : '—'}<div class="sub">${vs200 != null ? `<span class="${vs200 >= 0 ? 'up' : 'down'}">${pct(vs200)}</span> vs 200d` : ''}</div></td>
      <td>${L.rsi14 != null ? num(L.rsi14, 0) : '—'}</td>
      <td><span class="tag ${sig.cls}">${esc(sig.label)}</span></td>
      <td>${(() => { const mine = (lsGet(LS.actions, {})[r.ticker]); const own = mine && mine !== 'AUTO' && ACTIONS.includes(mine); return `<span class="tag ${actionColor(a)}">${esc(a)}</span>${own ? ' <span class="small muted">(yours)</span>' : ' <span class="small muted">(bot)</span>'}<select class="action-select" data-act="${esc(r.ticker)}" aria-label="Override the action tag">${ACTIONS.map(x => `<option value="${x}" ${(own ? x === mine : x === 'AUTO') ? 'selected' : ''}>${x === 'AUTO' ? 'Auto (bot)' : x}</option>`).join('')}</select>`; })()}</td>
      <td class="small">${earn}</td></tr>
      <tr class="detail" data-for="${esc(r.ticker)}" hidden><td colspan="7">${detailHtml(r)}</td></tr>`;
  }).join('');
  $('#pane-holdings').innerHTML = `<div class="tbl-wrap"><table class="hold"><thead><tr><th>Ticker</th><th>Price</th><th>vs 50d</th><th>RSI 14</th><th>Signal</th><th>Action tag</th><th>Next earnings</th></tr></thead><tbody>${body}</tbody></table></div>
    <p class="disclaimer">Action tags come live from the bot and its 3-investor committee. Pick one to override it (saved and synced); choose Auto (bot) to go back. Tap a row for levels and your plan notes. Signals are mechanical, not advice.</p>`;
}
function detailHtml(r) {
  const L = r.levels || {}; const A = r.analyst || {}; const p = +r.price || 0;
  const kv = (k, v) => v == null || v === '' ? '' : `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  const up = A.target_mean ? ((A.target_mean / p - 1) * 100) : null;
  return `<div class="detail-grid">
    <div><h4>Technical levels</h4>${kv('20-day low / high', L.low20 ? `${money(L.low20)} / ${money(L.high20)}` : null)}${kv('60-day low / high', L.low60 ? `${money(L.low60)} / ${money(L.high60)}` : null)}${kv('52-week low / high', L.low52 ? `${money(L.low52)} / ${money(L.high52)}` : null)}${kv('50-day avg', L.sma50 ? money(L.sma50) : null)}${kv('200-day avg', L.sma200 ? money(L.sma200) : null)}${kv('ATR (14d)', L.atr14 ? money(L.atr14) : null)}${kv('Prev close', r.prev_close ? money(r.prev_close) : null)}</div>
    <div><h4>Analysts</h4>${kv('Buy / Hold / Sell', A.buy != null ? `${A.buy} / ${A.hold} / ${A.sell}` : null)}${kv('Avg target', A.target_mean ? `${money(A.target_mean)} <span class="${up >= 0 ? 'up' : 'down'}">(${pct(up)})</span>` : null)}${kv('Target range', A.target_low ? `${money(A.target_low)} – ${money(A.target_high)}` : null)}${kv('P/E', r.pe != null ? num(r.pe, 1) : null)}${kv('Market cap', r.market_cap ? fmtCap(r.market_cap) : null)}</div>
    <div><h4>Catalysts &amp; plan</h4>${(r.catalysts || []).length ? `<ul class="plain small">${r.catalysts.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : '<p class="muted small">No catalysts listed.</p>'}
      <textarea class="plan-note" data-note="${esc(r.ticker)}" placeholder="Your plan for ${esc(r.ticker)} (entry, target, stop)…">${esc(noteFor(r))}</textarea>
      <div class="form-actions"><a class="pill tiny" target="_blank" rel="noopener" href="https://robinhood.com/stocks/${esc(r.ticker)}">Open on Robinhood</a></div></div>
  </div>`;
}
/* Trading-bot alignment: rules and scans come from ~/trading-bot (CLAUDE.md + journal), synced into data.trading_bot. */
const BOT_RULES = { budget: 500, max_risk: 10, min_rr: 2, window_et: '11:30 AM – 2:30 PM ET' };
const bot = () => {
  const a = (state.data && state.data.trading_bot) || null, b = liveBot;
  if (!b) return a; if (!a) return b;
  return (b.portfolio_synced_at || '') > (a.portfolio_synced_at || '') ? { ...a, ...b } : a;
};
let liveStatus = null, liveBot = null;
/* Public heartbeat (status.json, no personal data) + optional encrypted bot.enc on the "status" branch. */
async function loadLive() {
  const { owner, repo } = syncRepo(); const base = `https://raw.githubusercontent.com/${owner}/${repo}/status/`;
  try { const r = await fetch(base + 'status.json?t=' + Date.now(), { cache: 'no-store' }); if (r.ok) liveStatus = await r.json(); } catch { /* offline */ }
  try {
    const r = await fetch(base + 'bot.enc?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) { const buf = await r.arrayBuffer(); const { salt } = parseEnc(buf); const key = await keyForSalt(salt); const prev = liveBot; liveBot = JSON.parse(dec.decode(await decryptBuf(buf, key)));
      if (JSON.stringify((prev && prev.screenshots) || []) !== JSON.stringify(liveBot.screenshots || [])) state.shotsLoaded = false; }
  } catch { /* not published yet, or other key */ }
  if (state.unlocked) { renderApprovals(); renderGoalWidget(); renderBriefing(); renderImportant(); if ($('#sheet-stocks').classList.contains('open')) renderStocks(); }
}
function fmtCap(n) { n = +n; if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T'; if (n >= 1e9) return '$' + (n / 1e9).toFixed(1) + 'B'; if (n >= 1e6) return '$' + (n / 1e6).toFixed(0) + 'M'; return money(n, 0); }
$('#pane-holdings').addEventListener('click', e => {
  if (e.target.closest('select, textarea, a, button')) { return; }
  const tr = e.target.closest('tr.main'); if (!tr) return;
  const d = $(`tr.detail[data-for="${tr.dataset.t}"]`); if (d) d.hidden = !d.hidden;
});
$('#pane-holdings').addEventListener('change', e => {
  if (e.target.matches('[data-act]')) { const o = lsGet(LS.actions, {}); o[e.target.dataset.act] = e.target.value; lsSet(LS.actions, o); renderBriefing(); toast(`${e.target.dataset.act}: ${e.target.value}`); }
});
$('#pane-holdings').addEventListener('input', e => { if (e.target.matches('[data-note]')) { const o = lsGet(LS.notes, {}); o[e.target.dataset.note] = e.target.value; lsSet(LS.notes, o); } });

async function loadScreenshots() {
  const pane = $('#pane-shots');
  // Screenshots come from the Mac mini (bot.enc -> screenshots, files on the "status" branch) when it has newer ones,
  // otherwise from the daily site data.
  const fromSite = (state.data && state.data.stocks && state.data.stocks.screenshots) || [];
  const tbs = (liveBot && liveBot.screenshots) || [];
  const newest = l => l.map(x => x.taken_at || '').sort().pop() || '';
  const { owner, repo } = syncRepo(); const statusBase = `https://raw.githubusercontent.com/${owner}/${repo}/status/`;
  const list = tbs.length && newest(tbs) >= newest(fromSite) ? tbs.map(x => ({ ...x, file: /^https:/.test(x.file) ? x.file : statusBase + String(x.file).replace(/^\/+/, '') + '?t=' + encodeURIComponent(x.taken_at || '') })) : fromSite;
  if (state.shotsLoaded) return;
  if (!list.length) { pane.innerHTML = '<p class="muted">No Robinhood screenshots yet. The Mac mini takes them every 30 minutes once you have signed in to Robinhood there one time.</p>'; return; }
  pane.innerHTML = `<div class="shots">${list.map((s, i) => `<figure class="shot" data-i="${i}"><img alt="${esc(s.label || 'Screenshot')}" id="shot-${i}"><figcaption class="cap"><b>${esc(s.label || s.file)}</b><span>${s.taken_at ? esc(relTime(s.taken_at)) : ''}</span></figcaption></figure>`).join('')}</div>`;
  state.shotsLoaded = true;
  for (const [i, s] of list.entries()) {
    try { const buf = await decryptFile(s.file); const url = URL.createObjectURL(new Blob([buf], { type: s.mime || 'image/png' })); state.urls.push(url); const img = $(`#shot-${i}`); if (img) { img.src = url; img.dataset.cap = `${s.label || ''} — ${s.taken_at ? new Date(s.taken_at).toLocaleString() : ''}`; } }
    catch (e) { console.warn(e); const img = $(`#shot-${i}`); if (img) img.alt = 'Could not decrypt ' + s.file; }
  }
}
$('#pane-shots').addEventListener('click', e => { const img = e.target.closest('img'); if (!img || !img.src) return; $('#lb-img').src = img.src; $('#lb-cap').textContent = img.dataset.cap || ''; $('#lightbox').hidden = false; });
$('#lightbox').addEventListener('click', () => { $('#lightbox').hidden = true; });

/* ------------------------------------------------------------ order ticket */
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast('Copied — paste it to Claude'); } catch { toast('Select the text and copy it manually'); } }

/* ------------------------------------------------------------ study guides */
function guides() { return (state.data && state.data.study_guides) || []; }
function openGuides(id) { openSheet($('#sheet-guides')); renderGuides(id); }
function renderGuides(activeId) {
  const g = guides(); const list = $('#guides-list');
  list.innerHTML = g.length ? g.map(x => `<li><button type="button" data-g="${esc(x.id)}" class="${x.id === activeId ? 'active' : ''}"><b>${esc(x.title)}</b><span>${esc([x.course, x.created_at ? new Date(x.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''].filter(Boolean).join(' · '))}</span></button></li>`).join('') : '<li class="muted small" style="padding:8px">No study guides yet. They appear automatically before each test.</li>';
  const active = g.find(x => x.id === activeId) || g[0];
  $('#guide-view').innerHTML = active ? guideHtml(active) : '<p class="muted">Pick a study guide on the left. New ones appear automatically before each test.</p>';
}
// A simple picture for each guide: the title in the middle, its key terms around it.
function guideArt(g) {
  const terms = (g.key_terms || []).slice(0, 6); if (!terms.length) return '';
  const W = 480, H = 300, cx = W / 2, cy = H / 2, R = 105;
  const nodes = terms.map((t, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / terms.length; return { x: cx + R * 1.35 * Math.cos(a), y: cy + R * Math.sin(a), label: t.term }; });
  const short = s => (s || '').length > 18 ? s.slice(0, 17) + '…' : (s || '');
  return `<figure class="guide-art"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Concept map for ${esc(g.title)}">
    ${nodes.map(n => `<line x1="${cx}" y1="${cy}" x2="${n.x.toFixed(1)}" y2="${n.y.toFixed(1)}" stroke="#8fd8ec" stroke-width="2"/>`).join('')}
    <circle cx="${cx}" cy="${cy}" r="48" fill="#0f4c5c"/>
    <text x="${cx}" y="${cy + 5}" text-anchor="middle" fill="#fff" font-size="13" font-weight="700">${esc(short(g.title))}</text>
    ${nodes.map(n => `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="34" fill="#e8f7fb" stroke="#328cc1" stroke-width="2"/><text x="${n.x.toFixed(1)}" y="${(n.y + 4).toFixed(1)}" text-anchor="middle" fill="#0f4c5c" font-size="11" font-weight="600">${esc(short(n.label))}</text>`).join('')}
  </svg><figcaption>Concept map: the main terms around the topic.</figcaption></figure>`;
}
// Study guide as a one-page "cheat sheet" (boxed panels, sticky note, diagrams), plus print buttons
// for the guide and for a separate question sheet with an answer key on its own page.
function guideDue(g) { const d = (g.match && g.match.due) || ''; return d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : ''; }
function guideSheet(g, forPrint) {
  const panel = (cls, title, inner) => inner ? `<section class="gs-panel ${cls}"><h3>${title}</h3>${inner}</section>` : '';
  const li = a => a.map(x => `<li>${esc(x)}</li>`).join('');
  const checklist = (g.checklist || []).length ? `<ul class="gs-check">${li(g.checklist)}</ul>` : '';
  const el5 = (g.el5 || []).map(s => `<p><b>${esc(s.title)}:</b> ${esc(s.text)}</p>`).join('');
  const terms = (g.key_terms || []).length ? `<dl class="gs-terms">${g.key_terms.map(t => `<div><dt>${esc(t.term)}</dt><dd>${esc(t.definition)}</dd></div>`).join('')}</dl>` : '';
  const figs = (g.figures || []).map(f => { const src = safeImg(f.src); return src ? `<figure class="gs-fig"><img src="${esc(src)}" alt="${esc(f.caption || '')}" loading="lazy"><figcaption>${esc(f.caption || '')}</figcaption></figure>` : ''; }).join('');
  const concepts = (g.concepts || []).length ? `<ul>${g.concepts.map(c => `<li>${c.heading ? `<b>${esc(c.heading)}:</b> ` : ''}${esc(c.text)}</li>`).join('')}</ul>` : '';
  const cmp = g.compare && (g.compare.rows || []).length ? `<table class="gs-table"><thead><tr><th>${esc(g.compare.left)}</th><th>${esc(g.compare.right)}</th></tr></thead><tbody>${g.compare.rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</tbody></table>` : '';
  const examples = (g.examples || []).map(x => `<div class="gs-ex"><b>${esc(x.title)}</b><ol class="gs-steps">${(x.steps || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol></div>`).join('');
  const noQuiz = /arabic/i.test(g.course || '');
  const practice = !forPrint && !noQuiz && (g.practice || []).length ? g.practice.map((q, i) => `<details><summary>${i + 1}. ${esc(q.q)}</summary><p>${esc(q.a)}</p></details>`).join('') : '';
  const must = (g.must_know || []).map(m => `<div class="gs-must-group"><h4>${esc(m.group)}</h4><ul>${li(m.items || [])}</ul></div>`).join('');
  const notes = `<section class="gs-panel gs-sticky"><h3>My Notes</h3><ul>${g.tips ? `<li>${esc(g.tips)}</li>` : ''}<li></li><li></li><li></li></ul></section>`;
  const meta = [g.course, guideDue(g) && 'Exam: ' + guideDue(g)].filter(Boolean).join(' · ');
  const tools = forPrint ? '' : `<div class="gs-tools"><button type="button" class="pill tiny" data-print-guide="${esc(g.id)}">🖨 Print guide</button>${!noQuiz && (g.practice || []).length ? `<button type="button" class="pill tiny" data-print-questions="${esc(g.id)}">🖨 Print questions</button>` : ''}</div>`;
  const old = (g.figures || []).length ? '' : (g.charts || []).map(svgBarChart).join('') + guideArt(g);
  return `<div class="gs">${tools}
    <header class="gs-head"><h2 class="gs-title">${esc(g.title)}</h2><div class="gs-meta">${esc(meta)}</div>${g.summary ? `<p class="gs-sum">${esc(g.summary)}</p>` : ''}</header>
    <div class="gs-grid">
      ${panel('gs-blue', '📝 What’s on the test', checklist)}
      ${panel('gs-green', '👶 Explain it simply', el5)}
      ${figs ? `<section class="gs-panel gs-wide gs-figs"><h3>🖼 Pictures that explain it</h3>${figs}</section>` : old}
      ${panel('gs-wide gs-plain', '🎯 Key terms', terms)}
      ${panel('gs-purple', '💡 Big ideas', concepts)}
      ${cmp ? panel('gs-plain', '⚖️ ' + esc(g.compare.title || 'Compare'), cmp) : ''}
      ${panel('gs-wide gs-orange', '✏️ Worked examples', examples)}
      ${practice ? panel('gs-wide gs-plain', '❓ Quick check (tap to see the answer)', practice) : ''}
      ${must ? `<section class="gs-panel gs-wide gs-must"><h3>⭐ Things to know before the test</h3><div class="gs-must-cols">${must}</div></section>` : ''}
      ${notes}
    </div>
    <footer class="gs-src">Source: ${esc(g.source || '')}</footer></div>`;
}
function guideHtml(g) { return guideSheet(g, false); }
function questionSheet(g) {
  const qs = g.practice || [];
  const meta = [g.course, guideDue(g) && 'Exam: ' + guideDue(g)].filter(Boolean).join(' · ');
  return `<div class="gs gs-q"><header class="gs-head"><h2 class="gs-title">Practice questions</h2><div class="gs-meta">${esc(g.title)}${meta ? ' · ' + esc(meta) : ''}</div><div class="gs-name">Name: ____________________ &nbsp; Date: __________ &nbsp; Score: ____ / ${qs.length}</div></header>
    <ol class="gs-qlist">${qs.map(q => `<li><p>${esc(q.q)}</p><div class="gs-lines"><span></span><span></span><span></span></div></li>`).join('')}</ol>
    <div class="gs-pagebreak"></div>
    <header class="gs-head"><h2 class="gs-title">Answer key</h2><div class="gs-meta">${esc(g.title)}</div></header>
    <ol class="gs-key">${qs.map(q => `<li><b>${esc(q.q)}</b><br>${esc(q.a)}</li>`).join('')}</ol></div>`;
}
// Print only the chosen sheet: fill #print-area, hide the app with print CSS, wait for the diagrams, print.
function printSheet(html) {
  let area = document.getElementById('print-area');
  if (!area) { area = document.createElement('div'); area.id = 'print-area'; document.body.appendChild(area); }
  area.innerHTML = html; document.documentElement.classList.add('printing');
  const imgs = [...area.querySelectorAll('img')].map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; })).filter(Boolean);
  const done = () => { document.documentElement.classList.remove('printing'); area.innerHTML = ''; };
  window.addEventListener('afterprint', done, { once: true });
  Promise.race([Promise.all(imgs), new Promise(r => setTimeout(r, 2500))]).then(() => setTimeout(() => window.print(), 50));
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-print-guide],[data-print-questions]'); if (!b) return;
  const id = b.dataset.printGuide || b.dataset.printQuestions; const g = guides().find(x => x.id === id); if (!g) return;
  printSheet(b.dataset.printGuide ? guideSheet(g, true) : questionSheet(g));
});
// Tap a diagram to see it full screen.
$('#guide-view').addEventListener('click', e => { const img = e.target.closest('.gs-fig img'); if (!img) return; $('#lb-img').src = img.src; $('#lb-cap').textContent = img.alt || ''; $('#lightbox').hidden = false; });
$('#guides-list').addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) renderGuides(b.dataset.g); });
// The morning sync writes guides by itself, so the button only shows when a guide exists.
function guideFor(id, item) {
  const a = ((state.data && state.data.assignments) || []).find(x => x.id === id) || allTodos().find(t => t.id === id) || item;
  if (!a) return null;
  const word = c => String(c || '').toLowerCase().replace(/\b(i|ii|iii|ap|modern)\b/g, ' ').trim().split(/\s+/)[0] || '#';
  const title = String(a.title || '').toLowerCase(); const due = String(a.due || '').slice(0, 10);
  // Same guide for the To-do item and the Most Important card: by id, else by course + exam date.
  const sameCourse = c => !!c && (String(c).toLowerCase() === String(a.course || '').toLowerCase() || title.includes(word(c)) || String(a.course || '').toLowerCase().includes(word(c)));
  const ad = parseDate(a.due || a.start || a.date), near = d => { const gd = parseDate(d); return !!(ad && gd) && Math.abs(gd - ad) <= 3 * 864e5; };
  const words = w => String(w || '').toLowerCase().match(/\b(midterm|final|exam|test|quiz|unit \d+|chapter \d+|lesson \d+)\b/g) || [];
  const tw = words(a.title);
  return guides().find(g => g.assignment_id === id || g.exam_id === id || g.todo_id === id)
    || guides().find(g => g.match && g.match.due === due && sameCourse(g.match.course))
    || guides().find(g => sameCourse((g.match && g.match.course) || g.course) && near((g.match && g.match.due) || g.due))
    || (tw.length ? guides().find(g => sameCourse((g.match && g.match.course) || g.course) && words(g.title).some(w => tw.includes(w))) : null)
    || null;
}
function requestStudyGuide(id) { const g = guideFor(id, [...((state.data && state.data.important) || []), ...((state.data && state.data.alerts) || [])].find(x => x.id === id)); if (g) openGuides(g.id); else toast('No study guide yet. The morning sync makes one before each test.'); }
function openCommand(text, title) { $('#cmd-desc').textContent = 'This page can\'t talk to Claude directly, so copy (or share) this message and paste it to Claude. Claude will do the work and publish the result back here.'; $('#cmd-title').textContent = title || 'Send to Claude'; $('#cmd-text').textContent = text; $('#cmd-share').hidden = !navigator.share; openSheet($('#sheet-cmd')); }
$('#cmd-copy').addEventListener('click', () => copyText($('#cmd-text').textContent));
$('#cmd-share').addEventListener('click', () => navigator.share({ title: 'For Claude', text: $('#cmd-text').textContent }).catch(() => {}));

/* ------------------------------------------------------------- command bar */
function runCommand(raw) {
  const t = raw.trim(); if (!t) return; const l = t.toLowerCase(); let m;
  if ((m = t.match(/^(?:add|remind me to|todo:?|task:?)\s+(.+?)(?:\s+to my (?:list|to-?do(?: list)?|reminders|tasks))?\.?$/i))) { addTodo(cap(m[1].trim())); toast('Added to your list'); return; }
  if (/^(buy|sell)\b/.test(l)) { toast('The bot decides trades itself (Halal gate, $10 max risk, 3/3 committee). Asking OpenVerse AI instead.', 4200); askOpenVerse(t); return; }
  if (/^(make|create|give|write)( me)?( a| an)? (personal )?(test|quiz)\b/.test(l)) { generateTest(t.replace(/^(make|create|give|write)( me)?( a| an)? (personal )?(test|quiz)\b\s*(on|about|for)?\s*/i, '') || 'my recent class work'); return; }
  if (/study guide/.test(l)) { const c = guides().find(g => g.course && l.includes(g.course.toLowerCase())); openGuides(c ? c.id : undefined); return; }
  if ((m = l.match(/^(?:open|launch|go to)\s+(.+)/))) { const name = m[1].trim(); const a = allApps().find(x => x.name.toLowerCase().includes(name) || x.id === name); if (a) { if (a.builtin) openBuiltin(a.builtin); else window.open(safeUrl(a.url), '_blank', 'noopener'); return; } }
  if (/^(open\s+)?(stocks|portfolio|robinhood|paper)/.test(l)) { openStocks(); return; }
  if (/^lock/.test(l)) { lockNow(); return; }
  if ((m = l.match(/^(dark|light|auto) (?:mode|theme)/))) { lsSet(LS.theme, m[1]); applyTheme(); return; }
  if (/^(settings|preferences)/.test(l)) { openSettings(); return; }
  openCommand(t, 'Send to Claude');
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const HALAL_SCAN_CMD = 'Read ~/trading-bot/CLAUDE.md and journal/scans.md, then run the full pipeline: universe scan → Halal gate → chart → insiders/news → 3-question scorecard. Preview only, never place orders. Log it in the journal, then sync the result into the Command Center (data.trading_bot) and ask me before publishing.';
let aiModel = 'openverse';
const setModelUI = () => $$('#model-seg button').forEach(b => b.classList.toggle('active', b.dataset.model === aiModel));
setModelUI();
$('#model-seg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; aiModel = b.dataset.model; lsSet(LS.model, aiModel); setModelUI(); });
const TOOL_CMD = /^(run halal|halal|swing scan|buy|sell|add|remind|todo|task|open|launch|go to|lock|stocks|portfolio|robinhood|settings|preferences|dark|light|auto|make me a study guide|study guide|(make|create|give|write)( me)?( a| an)? (personal )?(test|quiz)\b)/i;
$('#cmdbar').addEventListener('submit', e => {
  e.preventDefault(); const v = $('#cmd-input').value.trim(); $('#cmd-input').value = '';
  if (!v) return;
  if (aiModel === 'openverse' && !TOOL_CMD.test(v)) askOpenVerse(v); else runCommand(v);
});
const OVA_URL = 'https://open-verse-ai.boukeilehm.workers.dev';
// Asks OpenVerse and returns its JSON answer (with the same retries as the question box).
async function ovaQuery(q) {
  const key = lsGet(LS.gemini, ''); if (!key) throw new Error('Add your OpenVerse AI key in Settings first');
  let r = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    r = await fetch(OVA_URL + '/v1/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key }, body: JSON.stringify({ question: q, top_k: 3 }) });
    if (r.status !== 429 && r.status !== 503) break;
    if (attempt < 3) await new Promise(res => setTimeout(res, ((+r.headers.get('Retry-After')) || (2 ** attempt)) * 1000));
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || r.statusText);
  return j;
}
// "make me a test on X": OpenVerse writes the questions, and the test is saved as a study guide.
async function generateTest(topic) {
  if (/arabic/i.test(topic)) { toast('Arabic tests are turned off'); return; }
  toast('Making your test with OpenVerse AI…', 10000);
  const prompt = `Write a 5-question multiple-choice test on: ${topic}. Reply with only JSON in this form: {"title":"short title","questions":[{"q":"question","choices":["A","B","C","D"],"answer":"the correct choice text","explain":"one sentence why"}]}. Use simple 9th-grade language.`;
  try {
    const j = await ovaQuery(prompt);
    const raw = String(j.answer || ''); const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
    const obj = JSON.parse(raw.slice(a, b + 1));
    const qs = (obj.questions || []).filter(q => q && q.q);
    if (!qs.length) throw new Error('no questions came back');
    const test = { id: 'test-' + Date.now().toString(36), title: obj.title || ('Test: ' + topic), course: 'Personal test', source: 'OpenVerse AI', created_at: new Date().toISOString(), summary: 'Make it yourself first, then open the answer.', key_terms: [], concepts: [], examples: [], practice: qs.map(q => ({ q: q.q, a: [...(q.choices || []).map((c, i) => String.fromCharCode(65 + i) + '. ' + c), '', 'Answer: ' + (q.answer || '') + (q.explain ? ' — ' + q.explain : '')].join('\n') })) };
    state.data = state.data || {}; state.data.study_guides = [test, ...((state.data.study_guides) || [])];
    scheduleSync(); renderGuides(test.id); openSheet($('#sheet-guides')); toast('Test ready');
  } catch (e) { toast('Could not make the test: ' + (e.message || e.name)); }
}
const BOT_Q = /\b(portfolio|p&l|pnl|profit|up today|down today|estimat|position|cash|vote|committee|investor|experiment|days left|win rate|trade|stop.?loss|spy)\b/i;
async function askOpenVerse(q) {
  // /Ai fast path: account questions are answered instantly from the synced bot data (no AI call).
  const local = window.BotPortfolio && window.BotPortfolio.answer(q, bot());
  if (local) {
    $('#cmd-title').textContent = 'Trading bot (instant)'; $('#cmd-desc').textContent = 'Question: ' + q;
    $('#cmd-text').textContent = local + '\n\nFrom your synced bot data. Estimates are not forecasts.';
    $('#cmd-share').hidden = !navigator.share; openSheet($('#sheet-cmd')); return;
  }
  const botCtx = BOT_Q.test(q) && window.BotPortfolio ? window.BotPortfolio.context(bot()) : null;
  const key = lsGet(LS.gemini, '');
  if (!key) { toast('Add your OpenVerse AI key in Settings first'); openSettings(); return; }
  toast('Asking OpenVerse AI…', 8000);
  try {
    let r = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      r = await fetch(OVA_URL + '/v1/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify(botCtx ? { question: q, top_k: 3, attachments: [{ name: 'trading_bot.json', text: botCtx }] } : { question: q, top_k: 3 })
      });
      // 429 = rate limit (Retry-After tells us how long), 503 = busy. Wait and retry.
      if (r.status !== 429 && r.status !== 503) break;
      if (attempt < 3) {
        const wait = (+r.headers.get('Retry-After')) || (2 ** attempt);
        toast('OpenVerse AI is busy. Retrying in ' + wait + 's…', 2000);
        await new Promise(res => setTimeout(res, wait * 1000));
      }
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || r.statusText);
    const lines = [j.answer || (j.general_unavailable ? 'No answer: ' + j.general_unavailable : 'No answer came back.')];
    if (j.confidence) lines.push('', 'Confidence: ' + j.confidence);
    if (Array.isArray(j.sources) && j.sources.length) lines.push('', 'Sources:', ...j.sources.map(s => '[' + s.ref + '] ' + s.title + (s.section ? ' — ' + s.section : '') + (s.url ? '\n' + s.url : '')));
    if (j.disclaimer) lines.push('', j.disclaimer);
    $('#cmd-title').textContent = 'OpenVerse AI'; $('#cmd-desc').textContent = 'Question: ' + q;
    $('#cmd-text').textContent = lines.join('\n'); $('#cmd-share').hidden = !navigator.share; openSheet($('#sheet-cmd'));
  } catch (e) {
    // Keep the error on screen (in the answer sheet) until the user closes it.
    $('#cmd-title').textContent = 'OpenVerse AI could not answer'; $('#cmd-desc').textContent = 'Question: ' + q;
    $('#cmd-text').textContent = e.message; $('#cmd-share').hidden = true; openSheet($('#sheet-cmd'));
  }
}
$('#printer-save').addEventListener('click', () => { lsSet(PRINTER_KEY, { ip: $('#printer-ip').value.trim(), check: $('#printer-check').value.trim(), filament: $('#printer-filament').value.trim() }); renderPrinter(); toast('Printer settings saved'); });
$('#openverse-save').addEventListener('click', () => { const k = $('#openverse-key').value.trim(); if (!k) return; lsSet(LS.gemini, k); $('#openverse-key').value = ''; toast('OpenVerse AI key saved in this browser'); });
$('#cmd-chips').addEventListener('click', e => { const c = e.target.closest('.chip'); if (c) runCommand(c.dataset.cmd); });
$('#goal-body').addEventListener('click', e => { if (e.target.closest('#pt-open')) openStocks(); });

/* ---------------------------------------------------------------- settings */
function openSettings() { openSheet($('#sheet-settings')); renderSettings(); }
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-menu').addEventListener('click', e => window.UIFX && window.UIFX.menu(e.currentTarget, [
  { icon: '📈', label: 'Portfolio', run: () => { const c = document.querySelector('[data-cmd="Open portfolio"]'); if (c) c.click(); } },
  { icon: '🌓', label: 'Light / dark', run: () => $('#btn-theme').click() },
  { icon: '⚙️', label: 'Settings', run: () => openSettings() },
  '-',
  { icon: '🔒', label: 'Lock now', danger: true, run: () => $('#btn-lock').click() },
]));
function renderSettings() {
  applyTheme(); const pc = printerCfg(); $('#printer-ip').value = pc.ip || ''; $('#printer-check').value = pc.check || ''; $('#printer-filament').value = pc.filament || '';
  $('#set-previews').checked = previewsOn();
  const rec = bioRec(); const st = $('#bio-status'); const en = $('#bio-enroll'); const rm = $('#bio-remove');
  if (!bioAvailable) { st.textContent = !window.isSecureContext ? 'Biometrics need HTTPS (works on the GitHub Pages site).' : 'No Face ID / Touch ID authenticator found on this device/browser.'; en.hidden = true; rm.hidden = !rec; }
  else if (rec && rec.wrapped) { st.textContent = `Enrolled on this device ${new Date(rec.confirmedAt || rec.enrolledAt).toLocaleDateString()} · ${rec.method === 'prf' ? 'hardware-bound key (PRF)' : 'device-bound key'}.`; en.hidden = true; rm.hidden = false; }
  else if (rec && rec.pending) { st.textContent = 'Passkey created. Confirm once with Face ID / Touch ID to finish.'; en.hidden = false; en.textContent = 'Confirm with Face ID / Touch ID'; rm.hidden = false; }
  else { st.textContent = 'Not enrolled on this device. Enroll once to unlock with Face ID / Touch ID.'; en.hidden = false; en.textContent = 'Enroll this device'; rm.hidden = true; }
  $('#build-info').textContent = `Command Center v${APP_VERSION}${state.data && state.data.generated_at ? ' · data synced ' + new Date(state.data.generated_at).toLocaleString() : ''}`;
}
$('#bio-enroll').addEventListener('click', async () => {
  const rec = bioRec();
  try {
    if (!rec || !rec.pending) await bioEnrollStep1();
    const method = await bioEnrollStep2(); renderSettings(); refreshBioButtons();
    toast(method === 'prf' ? 'Face ID / Touch ID enabled (hardware-bound)' : 'Face ID / Touch ID enabled');
  } catch (e) { console.warn(e); toast(e.name === 'NotAllowedError' ? 'Cancelled' : 'Could not enroll: ' + (e.message || e.name)); }
});
$('#bio-remove').addEventListener('click', () => { localStorage.removeItem(LS.bio); renderSettings(); refreshBioButtons(); toast('Biometric unlock removed from this device'); });
$('#set-previews').addEventListener('change', e => lsSet(LS.previews, e.target.checked));
$('#set-reset').addEventListener('click', () => { [LS.apps, LS.hidden, LS.todo, LS.actions, LS.notes].forEach(k => localStorage.removeItem(k)); renderAll(); closeSheet($('#sheet-settings')); toast('Local apps, tasks and tags reset'); });

/* ------------------------------------------------------------------ render */
const PRINTER_KEY = 'cc.printer';
function printerCfg() { return lsGet(PRINTER_KEY, { ip: '', check: '' }); }
let liveP = null;
async function pollPrinter() {
  const cfg = printerCfg(); if (!cfg.ip) return;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    // The printer is reached through the bridge running on this Mac (tools/printer-bridge.py, port 8765).
    const r = await fetch('http://localhost:8765/', { signal: ctl.signal, cache: 'no-store' }); clearTimeout(t);
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { /* not JSON */ }
    if (j) {
      liveP = { status: j.status || j.state, job: j.job || j.filename || j.job_name, progress: j.progress ?? j.percent, layer: j.layer, layers: j.layers, elapsed_s: j.elapsed_s, total_s: j.total_s, left_s: j.left_s, nozzle_c: j.nozzle_temp ?? j.nozzle, nozzle_target_c: j.nozzle_target ?? j.nozzle_target_temp, bed_c: j.bed_temp ?? j.bed, bed_target_c: j.bed_target ?? j.bed_target_temp, filament: j.filament || j.material, as_of: new Date().toISOString() };
      renderPrinterStats(); $('#printer-msg').textContent = 'Live reading from ' + cfg.ip;
    } else $('#printer-msg').textContent = 'Bridge answered, but not with JSON. Raw reply: ' + txt.slice(0, 120);
  } catch (e) { $('#printer-msg').textContent = `No live reading. Make sure the printer is on and the Mac's printer bridge is running (tools/printer-bridge.py).`; }
}
/* ------------------------------------------------ Mac mini status (heartbeat) */
// Public, non-sensitive heartbeat pushed by ~/trading-bot/scripts/mac_mini_heartbeat.py to the
// `status` branch every 10 minutes and after each scan. No decryption needed.
const MAC_STATUS_URL = 'https://raw.githubusercontent.com/CommandCenter12/command-center/status/status.json';
const MAC_ONLINE_MIN = 20, MAC_STALE_MIN = 60;
let macStatus = null, macError = null, macFetchedAt = 0;
function macState(s) {
  if (!s || !s.updated_at) return { key: 'unknown', label: 'No heartbeat yet' };
  const mins = (Date.now() - Date.parse(s.updated_at)) / 60000;
  if (!(mins >= -5)) return { key: 'unknown', label: 'Unknown' };
  if (mins <= MAC_ONLINE_MIN) return { key: 'online', label: 'Online' };
  if (mins <= MAC_STALE_MIN) return { key: 'stale', label: 'Stale' };
  return { key: 'offline', label: 'Offline' };
}
async function fetchMacStatus() {
  try {
    const r = await fetch(MAC_STATUS_URL + '?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
    if (r.status === 404) { macStatus = null; macError = null; }
    else if (!r.ok) throw new Error('HTTP ' + r.status);
    else { macStatus = await r.json(); macError = null; }
  } catch (e) { macError = e.message || 'unreachable'; }
  macFetchedAt = Date.now();
  renderMacStatus();
}
function renderMacStatus() {
  if (!$('#mac-body')) return;
  if (!macFetchedAt) { $('#mac-asof').textContent = 'Checking…'; $('#mac-body').innerHTML = ''; fetchMacStatus(); return; }
  const s = macStatus, st = macState(s), scan = s && s.last_scan;
  $('#mac-asof').textContent = s && s.updated_at ? 'Heartbeat ' + relTime(s.updated_at) : (macError ? 'Could not load status' : 'Waiting for first heartbeat');
  $('#mac-body').innerHTML =
    `<div class="mac-status ${st.key}"><span class="mac-dot" aria-hidden="true"></span><span class="mac-label">${esc(st.label)}</span>` +
    `<span class="muted small">${s ? esc(s.device || 'Mac') + (s.uptime_hours != null ? ' · up ' + esc(s.uptime_hours) + ' h' : '') : ''}</span></div>` +
    `<div class="p-grid">
      <div class="stat"><div class="k">Last heartbeat</div><div class="v" style="font-size:16px">${s && s.updated_at ? esc(new Date(s.updated_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) : '—'}</div><div class="d">${s ? esc(s.trigger || '') : ''}</div></div>
      <div class="stat"><div class="k">Last scan</div><div class="v" style="font-size:16px">${scan ? esc(scan.time_et + ' ET') : '—'}</div><div class="d">${scan ? esc(scan.at ? relTime(scan.at) : scan.date) : 'No scan logged'}</div></div>
      <div class="stat"><div class="k">Scan result</div><div class="v" style="font-size:15px;font-weight:700">${scan ? esc(scan.verdict) : '—'}</div></div>
    </div>` +
    (macError ? `<p class="muted small" style="margin:8px 0 0">Status check failed (${esc(macError)}). Showing the last known state.</p>` : '') +
    `<p class="muted small" style="margin:8px 0 0">Online = heartbeat within ${MAC_ONLINE_MIN} min · Stale = within ${MAC_STALE_MIN} min · Offline = older.</p>`;
}
setInterval(() => { if (state.unlocked) fetchMacStatus(); }, 60000);

function renderPrinter() {
  const cfg = printerCfg(); const p = (state.data && state.data.printer) || {};
  if (!cfg.ip) {
    $('#printer-asof').textContent = 'Not connected';
    $('#printer-body').innerHTML = '<div class="stat" style="text-align:center;padding:18px"><div class="v" style="font-size:18px">Not Connected</div><div class="d">Enter Printer IP in Settings</div></div><p id="printer-msg" class="muted small"></p>';
    return;
  }
  renderPrinterStats(p);
  pollPrinter();
}
function renderPrinterStats() {
  const p = liveP || (state.data && state.data.printer) || {};
  const known = !!p.status && p.status !== 'unknown';
  $('#printer-asof').textContent = p.as_of ? 'Read ' + relTime(p.as_of) : 'Waiting for reading';
  const v = (x, f) => (x == null || x === '' ? '—' : f ? f(x) : esc(x));
  const pct = Math.max(0, Math.min(100, +p.progress || 0));
  const st = String(p.status || '').toLowerCase();
  const active = known && (st === 'printing' || st === 'building' || st === 'paused');
  const label = { printing: 'Printing', building: 'Printing', paused: 'Paused', idle: 'Idle', ready: 'Idle', completed: 'Finished', cancel_build: 'Cancelled', cancelled: 'Cancelled', error: 'Error' }[st] || (known ? st.charAt(0).toUpperCase() + st.slice(1) : null);
  // Materials only, no duplicates: "PETG, PLA"
  // The printer doesn't report loaded filament; use the print file's materials, else what you set in Settings.
  const matSrc = p.filament || printerCfg().filament || '';
  const mats = matSrc ? [...new Set(String(matSrc).split(/[,/;+\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean))].join(', ') : null;
  const keep = [...document.querySelectorAll('#printer-body .scroll-x')].map(e => e.scrollLeft);   // re-render every 15 s keeps your scroll spot
  const dur = s => { if (s == null || !isFinite(s)) return '—'; const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
  $('#printer-body').innerHTML = '<p id="printer-msg" class="muted small" style="margin:0 0 6px"></p>' + (known ? '' : '<p class="muted small" style="margin:0 0 6px">No live reading yet. The printer is on your home Wi-Fi, so /morning-sync reads it from your Mac and publishes the numbers here.</p>') +
    `<div class="p-grid">
      <div class="stat"><div class="k">Printer status</div><div class="v" style="font-size:18px">${v(label)}</div></div>
      <div class="stat"><div class="k">Current job</div><div class="v scroll-x" style="font-size:15px;font-weight:700" title="${esc(p.job || '')}">${v(p.job)}</div></div>
      <div class="stat"><div class="k">Nozzle</div><div class="v">${v(p.nozzle_c, x => x + ' °C')}</div><div class="d">target ${v(p.nozzle_target_c, x => x + ' °C')}</div></div>
      <div class="stat"><div class="k">Bed</div><div class="v">${v(p.bed_c, x => x + ' °C')}</div><div class="d">target ${v(p.bed_target_c, x => x + ' °C')}</div></div>
      <div class="stat"><div class="k">Filament</div><div class="v scroll-x" style="font-size:18px">${v(mats)}</div><div class="d">${p.filament ? 'from the print file' : mats ? 'set in Settings' : 'Add it in Settings'}</div></div>
    </div>
    <div class="p-progress small muted"><span>Progress ${active ? pct + '%' : '—'}${active && p.layers ? ` · layer ${esc(p.layer)}/${esc(p.layers)}` : ''}</span>${active ? `<span>Total ${dur(p.total_s)} · Left ${p.left_s == null ? 'estimating…' : dur(p.left_s)}</span>` : ''}</div>
    <div class="bar-track"><div class="bar-fill" style="width:${active ? pct : 0}%"></div></div>
    <div class="form-actions" style="margin-top:12px">${printerControls(p, known)}</div>`;
  document.querySelectorAll('#printer-body .scroll-x').forEach((e, i) => { e.scrollLeft = keep[i] || 0; });
}
// Pause / resume / cancel. They only work through the Mac's printer bridge, so they show only when a live reading exists.
function printerControls(p, known) {
  if (!known || !liveP) return '';
  if (p.status === 'printing') return '<button type="button" class="pill" data-printer="pause">Pause print</button><button type="button" class="pill danger" data-printer="cancel">Cancel print</button>';
  if (p.status === 'paused') return '<button type="button" class="pill accent" data-printer="resume">Resume print</button><button type="button" class="pill danger" data-printer="cancel">Cancel print</button>';
  return '';
}
// Mouse wheel / trackpad: scrolling up-down over a long job name or filament list moves it sideways.
$('#printer-body').addEventListener('wheel', e => {
  const el = e.target.closest('.scroll-x'); if (!el || el.scrollWidth <= el.clientWidth) return;
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); }
}, { passive: false });
$('#printer-body').addEventListener('click', async e => {
  const b = e.target.closest('[data-printer]'); if (!b) return;
  const act = b.dataset.printer;
  if (act === 'cancel' && !confirm('Cancel this print? The printer stops and the job cannot be resumed.')) return;
  b.disabled = true;
  try {
    const r = await fetch(`http://localhost:8765/${act}${act === 'cancel' ? '?confirm=yes' : ''}`, { method: 'POST', cache: 'no-store', headers: { 'X-CC': '1' } });
    const j = await r.json();
    toast(j.ok ? `Printer: ${act} sent` : 'Printer did not respond: ' + (j.error || 'unknown error'));
  } catch (err) { toast('Printer bridge is not running on this Mac'); }
  finally { b.disabled = false; pollPrinter(); }
});
const spyData = () => (state.data && state.data.market && state.data.market.spy) || null;
function renderGoalWidget() {
  const body = $('#goal-body');
  if (!body.querySelector('#bot-portfolio-front')) body.innerHTML = '<div id="bot-portfolio-front"></div><div class="form-actions" style="justify-content:flex-end;margin-top:8px"><button type="button" class="pill accent" id="pt-open">Open Portfolio</button></div>';
  if (window.BotPortfolio) window.BotPortfolio.render($('#bot-portfolio-front'), bot(), spyData());
}
function renderApprovals() { if (window.BotApprovals) window.BotApprovals.render($('#bot-approvals'), state.unlocked ? bot() : null); }
function renderAll() { renderApprovals(); renderGoalWidget(); renderPrinter(); renderMacStatus(); renderHeader(); renderBriefing(); renderImportant(); renderTodo(); renderApps(); if ($('#sheet-stocks').classList.contains('open')) renderStocks(); }
setInterval(() => { tickClock(); if (state.unlocked) renderHeader(); }, 15000);

const pinEl = $('#pin');
pinEl.addEventListener('input', () => { const v = pinEl.value.replace(/\D/g, '').slice(0, 8); pinEl.value = v; lock.code = v; renderDots(); if (v.length === 8) setTimeout(submitCode, 120); });
pinEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitCode(); } });
$('#lock-submit').addEventListener('click', submitCode);

/* ------------------------------------------------- persistent storage & sync */
const SYNC = { token: 'cc.ghToken', seen: 'cc.syncSeen' };
// API keys and tokens are per-device only (localStorage). They are never written into data.enc,
// because data.enc is public ciphertext guarded by an 8-digit PIN.
const SECRET_SETTINGS = ['gh_token', 'gemini_key', 'openverse_key'];
function stripSecrets(d) {
  if (d && d.settings) { const s = { ...d.settings }; SECRET_SETTINGS.forEach(k => delete s[k]); return { ...d, settings: s }; }
  return d;
}
const imgCache = new Map();
const imgOf = a => a.image || (a.imageKey && imgCache.get(a.imageKey)) || null;
function idbAssets() { return new Promise((res, rej) => { const r = indexedDB.open('cc-assets', 1); r.onupgradeneeded = () => r.result.createObjectStore('img'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbPut(k, v) { const db = await idbAssets(); return new Promise((res, rej) => { const tx = db.transaction('img', 'readwrite'); tx.objectStore('img').put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function idbGet(k) { const db = await idbAssets(); return new Promise((res, rej) => { const q = db.transaction('img', 'readonly').objectStore('img').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); }); }
async function hydrateImages() {
  for (const x of allApps()) if (x.imageKey && !imgCache.has(x.imageKey)) { const v = await idbGet(x.imageKey); if (v) imgCache.set(x.imageKey, v); }
  renderApps();
}
const setSync = msg => { const el = $('#sync-status'); if (el) el.textContent = msg; };
const syncRepo = () => ({ owner: location.hostname.split('.')[0], repo: location.pathname.split('/').filter(Boolean)[0] || 'command-center' });
const bytesToB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const b64ToBytes = b => Uint8Array.from(atob(b.replace(/\s/g, '')), c => c.charCodeAt(0));
function snapshotLS() {
  const o = {}; [LS.apps, LS.hidden, LS.todo, LS.actions, LS.notes, LS.theme, LS.previews, 'cc.printer'].forEach(k => { const v = localStorage.getItem(k); if (v != null) o[k] = v; });
  return o;
}
async function snapshotImages() {
  const out = {}; for (const x of lsGet(LS.apps, [])) if (x.imageKey) { const v = await idbGet(x.imageKey); if (v) out[x.imageKey] = v; }
  return out;
}
async function sealState(obj) {
  const iv = rand(12); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, state.key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(32 + ct.length); out.set(enc.encode('CCE1'), 0); out.set(state.salt, 4); out.set(iv, 20); out.set(ct, 32); return out;
}
/* Bot orders: Accept / Decline go to the Mac mini as an encrypted file on the "bot-inbox" branch (ntfy.sh refuses
   posts from web pages). Only files that decrypt with the passcode count; the bot re-checks the nonce like a phone reply. */
window.ccSendBotAnswer = async ans => {
  const tok = lsGet(SYNC.token, ''); if (!tok) throw new Error('add your GitHub token in Settings first (the same one that saves your to-dos)');
  if (!state.key) throw new Error('unlock first');
  const { owner, repo } = syncRepo(); const at = new Date().toISOString();
  const kind = ans.answer === 'yes' ? 'yes' : ans.answer === 'edit' ? 'edit' : 'no';
  const name = `answers/${String(ans.nonce).replace(/[^\w-]/g, '')}-${kind}-${Date.now()}.enc`;
  // The file holds the sealed bytes as base64 TEXT: GitHub can mistake a small binary file for UTF-16 and rewrite it.
  const sealed = bytesToB64(await sealState({ nonce: ans.nonce, id: ans.id, answer: kind, at, source: 'cc', ...(kind === 'edit' ? { edit: ans.edit } : {}) }));
  const bytes = enc.encode('CCB64:' + sealed + '\n');
  const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${name}`, { method: 'PUT',
    headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Bot answer', content: bytesToB64(bytes), branch: 'bot-inbox' }) });
  if (!r.ok) throw new Error(r.status === 404 || r.status === 422 ? 'the bot inbox is not set up yet' : ghErr(r.status));
};
let syncTimer = null, pushing = false;
function scheduleSync() {
  if (!state.unlocked || !lsGet(SYNC.token, '')) return;
  clearTimeout(syncTimer); syncTimer = setTimeout(() => { syncTimer = null; pushRemote().catch(e => setSync('Auto-save failed: ' + e.message)); }, 3000);
}
async function pushRemote(attempt = 1) {
  const tok = lsGet(SYNC.token, ''); if (!tok) throw new Error('add a GitHub token in Settings');
  if (!state.key) throw new Error('unlock first');
  if (pushing) return; pushing = true;
  try {
    const { owner, repo } = syncRepo(); const api = `https://api.github.com/repos/${owner}/${repo}/contents/data.enc`;
    const h = { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
    setSync('Saving to GitHub…');
    const g = await fetch(api, { headers: h, cache: 'no-store' });
    if (!g.ok && g.status !== 404) throw new Error(ghErr(g.status));
    const gj = g.ok ? await g.json() : null, sha = gj ? gj.sha : undefined;
    // If the passcode was changed elsewhere, this tab still holds the old key: never overwrite the new copy with it.
    if (gj && gj.content) { const rs = b64ToBytes(gj.content).subarray(4, 20); if (hex(rs) !== hex(state.salt)) { lockNow('Your passcode was changed. Unlock with the new one.'); throw new Error('passcode changed'); } }
    const updated = new Date().toISOString();
    const bytes = await sealState({ sync: true, updated, ls: snapshotLS(), images: await snapshotImages(), data: stripSecrets(state.data) });
    const p = await fetch(api, { method: 'PUT', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Save: ' + updated.slice(0, 16).replace('T', ' '), content: bytesToB64(bytes), sha, branch: 'main' }) });
    if (p.status === 409 && attempt < 4) { pushing = false; setSync('Save conflict, retrying…'); await new Promise(r => setTimeout(r, 900 * attempt)); return pushRemote(attempt + 1); }
    if (p.status === 409) throw new Error('GitHub kept changing. Try again in a moment.');
    if (!p.ok) throw new Error(ghErr(p.status));
    lsSet(SYNC.seen, updated); setSync('Saved to GitHub at ' + new Date().toLocaleTimeString());
  } finally { pushing = false; }
}
async function pullRemote(force) {
  if (!location.hostname.endsWith('.github.io')) return false;
  const buf = await fetchRemoteBuf(); if (!buf) return false;
  lastRemoteSig = await bufSig(buf);
  if (!state.key) return false;
  const { salt } = parseEnc(buf); if (hex(salt) !== hex(state.salt)) return false;
  const remote = JSON.parse(dec.decode(await decryptBuf(buf, state.key)));
  if (!remote.sync) return false;                       // plain publish.sh copy, nothing to merge
  const seen = lsGet(SYNC.seen, ''); if (!force && seen && remote.updated <= seen) return false;
  // Keys are per-device: never take one from a saved copy (older copies may still carry them).
  const SYNC_KEYS = [LS.apps, LS.hidden, LS.todo, LS.actions, LS.notes, LS.theme, LS.previews, 'cc.printer'];
  Object.entries(remote.ls || {}).forEach(([k, v]) => { if (SYNC_KEYS.includes(k) && typeof v === 'string') localStorage.setItem(k, v); });
  for (const [k, v] of Object.entries(remote.images || {})) if (/^img-[\w-]+$/.test(k) && safeImg(v).startsWith('data:image/')) await idbPut(k, v);
  state.data = stripSecrets(remote.data || state.data); lsSet(SYNC.seen, remote.updated);
  imgCache.clear(); renderAll(); await hydrateImages();
  setSync('Loaded latest saved copy from GitHub'); return true;
}
// Latest data.enc: through the GitHub API when this device has a token (no CDN delay), else from Pages.
async function fetchRemoteBuf() {
  if (!location.hostname.endsWith('.github.io')) return null;
  const tok = lsGet(SYNC.token, ''); const { owner, repo } = syncRepo();
  if (tok) {
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/data.enc`, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    return r.ok ? b64ToBytes((await r.json()).content).buffer : null;
  }
  const r = await fetch(`https://${owner}.github.io/${repo}/data.enc?t=${Date.now()}`, { cache: 'no-store' });
  return r.ok ? r.arrayBuffer() : null;
}
const bufSig = async buf => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)));
let lastRemoteSig = '', refreshing = false;
/* --------------------------------------------- auto refresh (no reload needed) */
// While the app is unlocked and on screen, check for a newer data.enc every 2 minutes and whenever the tab
// comes back into view. A new copy (a Claude sync, the daily job, or a save from another device) is
// decrypted and shown in place. Skipped while this device has an unsaved edit waiting to upload.
const REFRESH_MS = 2 * 60 * 1000;
async function refreshRemote() {
  if (refreshing || !state.unlocked || !state.key || pushing || syncTimer || document.visibilityState !== 'visible') return;
  refreshing = true;
  try {
    const buf = await fetchRemoteBuf(); if (!buf) return;
    const sig = await bufSig(buf); if (sig === lastRemoteSig) return;
    const { salt } = parseEnc(buf); if (hex(salt) !== hex(state.salt)) { lockNow('Your passcode was changed. Unlock with the new one.'); return; }
    const remote = JSON.parse(dec.decode(await decryptBuf(buf, state.key)));
    if (pushing || syncTimer) return;                                            // an edit started meanwhile
    lastRemoteSig = sig; encCache = buf;
    if (remote.sync) { await pullRemote(false); }
    else { state.data = stripSecrets(remote); renderAll(); setSync('Updated from GitHub at ' + new Date().toLocaleTimeString()); }
  } catch (e) { console.warn('auto refresh', e); }
  finally { refreshing = false; }
}
setInterval(refreshRemote, REFRESH_MS);
setInterval(() => { if (state.unlocked) loadLive(); }, 60 * 1000);   // every minute, so new bot orders show up quickly
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.unlocked) return;
  refreshRemote(); fetchMacStatus(); checkAppUpdate();
});
// New app code (app.js / index.html / styles.css) is picked up without a manual reload. The session key is in
// sessionStorage, so the reload keeps you unlocked. It waits until you have been idle for a minute.
let appVersion = '', appChangedAt = 0;
async function checkAppUpdate() {
  try {
    const sigs = await Promise.all(['app.js', 'index.html', 'styles.css'].map(async f => {
      const r = await fetch(`${f}?v=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
      return r.ok ? (r.headers.get('etag') || r.headers.get('last-modified') || '') : '';
    }));
    const v = sigs.join('|'); if (!v.replace(/\|/g, '')) return;
    if (!appVersion) { appVersion = v; return; }
    if (v === appVersion) { appChangedAt = 0; return; }
    // Pages' CDN can serve the old file for up to 10 minutes, so wait that long before reloading.
    if (!appChangedAt) appChangedAt = Date.now();
    if (Date.now() - appChangedAt > 11 * 60000 && !pushing && !syncTimer && Date.now() - state.lastActivity > 60000) location.reload();
  } catch { /* offline: try again later */ }
}
checkAppUpdate(); setInterval(checkAppUpdate, 3 * 60 * 1000);

$('#sync-save').addEventListener('click', async () => {
  const t = $('#sync-token').value.trim(); if (t) { lsSet(SYNC.token, t); $('#sync-token').value = ''; }
  if (!lsGet(SYNC.token, '')) { setSync('Paste a GitHub token first'); return; }
  try { await pushRemote(); toast('Saved forever. It will load on all your devices.'); } catch (e) { setSync('Save failed: ' + e.message); }
});
$('#sync-forget').addEventListener('click', () => { localStorage.removeItem(SYNC.token); setSync('Token removed from this browser'); });

/* ------------------------------------------------ charts, calendar export, printer */
function svgBarChart(c) {
  const W = 560, H = 260, P = 40, max = Math.max(...c.values.map(Math.abs)) || 1, bw = (W - 2 * P) / c.labels.length;
  const bars = c.values.map((v, i) => {
    const h = (Math.abs(v) / max) * (H - 2 * P), x = P + i * bw + bw * 0.15, y = H - P - h;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" rx="6" fill="${i % 2 ? '#328cc1' : '#0f4c5c'}"/><text x="${(x + bw * 0.35).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="12" fill="#0f4c5c">${esc(v)}</text><text x="${(x + bw * 0.35).toFixed(1)}" y="${H - P + 18}" text-anchor="middle" font-size="12" fill="#5e6e72">${esc(c.labels[i])}</text>`;
  }).join('');
  return `<figure class="chart"><figcaption>${esc(c.title)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.title)}"><line x1="${P}" y1="${H - P}" x2="${W - P}" y2="${H - P}" stroke="#e0e6ed"/>${bars}</svg></figure>`;
}
const icsStamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
function icsDate(d, allDay) { const p = n => String(n).padStart(2, '0'); const day = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`; return allDay ? day : `${day}T${p(d.getHours())}${p(d.getMinutes())}00`; }
const icsText = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function buildICS() {
  const stamp = icsStamp(new Date()); const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Command Center//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Mohammad'];
  for (const i of allItems()) {
    const allDay = i.kind === 'assignment', s = i.date;
    const e = allDay ? new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1) : (i.end ? parseDate(i.end) : new Date(s.getTime() + 3600e3));
    L.push('BEGIN:VEVENT', `UID:${icsText(i.id)}@command-center`, `DTSTAMP:${stamp}`,
      allDay ? `DTSTART;VALUE=DATE:${icsDate(s, true)}` : `DTSTART:${icsDate(s, false)}`,
      allDay ? `DTEND;VALUE=DATE:${icsDate(e, true)}` : `DTEND:${icsDate(e, false)}`,
      `SUMMARY:${icsText((allDay ? 'Due: ' : '') + i.title)}`,
      `DESCRIPTION:${icsText([i.course, i.teacher, i.notes].filter(Boolean).join('\n'))}`, 'END:VEVENT');
  }
  L.push('END:VCALENDAR'); return L.join('\r\n');
}
$('#ics-export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([buildICS()], { type: 'text/calendar' }));
  const a = document.createElement('a'); a.href = url; a.download = 'command-center-mohammad.ics'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000); toast('Calendar file downloaded. Open it to add to Mohammad.');
});
setInterval(() => { if (state.unlocked && printerCfg().ip) pollPrinter(); }, 15000);

/* -------------------------------------------------------------------- init */
function ghErr(s) { if (s === 401 || s === 403) return 'token rejected (' + s + '). Create a new fine-grained token with Contents: Read and write for this repository, then paste it in Settings'; if (s === 404) return 'repository or file not found (404)'; return 'GitHub error ' + s; }
async function init() {
  $$('.sheet').forEach(s => { s.inert = true; });
  applyTheme(); tickClock(); renderDots(); document.body.classList.add('locked');
  if ('serviceWorker' in navigator && window.isSecureContext && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  await detectBio();
  try { if (await restoreSession()) return; } catch (e) { console.warn('session restore failed', e); try { sessionStorage.removeItem(SS_KEY); } catch {} }
  showLock('unlock');
}
init();

/* ------------------------------------------------ collapsible sections */
const FOLD_KEY = 'cc.folded';
function initFolds() {
  const folded = new Set(lsGet(FOLD_KEY, []) || []);
  document.querySelectorAll('.widget').forEach(w => {
    const head = w.querySelector(':scope > .widget-head'); if (!head || !w.id) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'fold'; btn.setAttribute('aria-label', 'Collapse or open this section');
    const paint = f => { w.classList.toggle('collapsed', f); btn.textContent = f ? '▸' : '▾'; btn.setAttribute('aria-expanded', String(!f)); };
    paint(folded.has(w.id));
    btn.addEventListener('click', () => {
      const f = !w.classList.contains('collapsed'); paint(f);
      const set = new Set(lsGet(FOLD_KEY, []) || []); if (f) set.add(w.id); else set.delete(w.id); lsSet(FOLD_KEY, [...set]);
    });
    head.appendChild(btn);
  });
}
initFolds();
})();
