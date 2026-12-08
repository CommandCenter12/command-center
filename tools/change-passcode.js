#!/usr/bin/env node
/* change-passcode.js: switch the site to a new passcode.
   Old passcode: the gitignored .passcode file (or CC_OLD_PASSCODE). New passcode: the Keychain item "cc-passcode".
   Re-encrypts data.enc (keeping copies saved from your phone) and screenshots/*.enc with the new passcode and a
   new salt, then deletes .passcode. Nothing is pushed: run tools/publish-data.sh or ./publish.sh after.
   Usage: node tools/change-passcode.js */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), ITER = 600000, P = f => path.join(ROOT, f);
const die = m => { console.error('change-passcode: ' + m); process.exit(1); };
const shape = v => `${v.length} character(s)${/^\d*$/.test(v) ? ', digits only' : ', includes non-digits'}`;

const oldPass = (process.env.CC_OLD_PASSCODE || (fs.existsSync(P('.passcode')) ? fs.readFileSync(P('.passcode'), 'utf8') : '')).trim();
let newPass = process.env.CC_PASSCODE || '';
if (!newPass) try { newPass = execFileSync('security', ['find-generic-password', '-s', 'cc-passcode', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
if (!/^\d{8}$/.test(oldPass)) die(oldPass ? `the old PIN in .passcode is ${shape(oldPass)}, expected 8 digits` : 'old passcode not found (.passcode)');
if (!newPass) die('no Keychain item cc-passcode found. Run: security add-generic-password -U -s cc-passcode -a command-center -w');
if (!/^\d{8}$/.test(newPass)) die(`the PIN saved in Keychain is ${shape(newPass)}; it must be exactly 8 digits. Save it again with: security add-generic-password -U -s cc-passcode -a command-center -w`);
if (newPass === oldPass) die('the PIN in Keychain is the same as the old one in .passcode; pick a different 8-digit PIN');

const open = (buf, key) => {
  if (buf.subarray(0, 4).toString() !== 'CCE1') throw new Error('bad magic');
  const iv = buf.subarray(20, 32), body = buf.subarray(32), d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(body.subarray(body.length - 16)); return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
};
const newSalt = crypto.randomBytes(16), newKey = crypto.pbkdf2Sync(newPass, newSalt, ITER, 32, 'sha256');
const seal = buf => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', newKey, iv); const ct = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([Buffer.from('CCE1'), newSalt, iv, ct, c.getAuthTag()]); };
const oldKeys = new Map();
const oldKeyFor = buf => { const s = buf.subarray(4, 20).toString('hex'); if (!oldKeys.has(s)) oldKeys.set(s, crypto.pbkdf2Sync(oldPass, Buffer.from(s, 'hex'), ITER, 32, 'sha256')); return oldKeys.get(s); };

const files = ['data.enc', ...(fs.existsSync(P('screenshots')) ? fs.readdirSync(P('screenshots')).filter(f => f.endsWith('.enc')).map(f => 'screenshots/' + f) : [])];
const out = [];
for (const f of files) {                                     // decrypt everything first, write nothing until all succeed
  const buf = fs.readFileSync(P(f));
  try { out.push([f, seal(open(buf, oldKeyFor(buf)))]); } catch { die(`could not open ${f} with the old passcode; nothing changed`); }
}
for (const [f, b] of out) fs.writeFileSync(P(f), b);
fs.writeFileSync(P('.salt'), newSalt.toString('hex') + '\n');
fs.rmSync(P('.passcode'), { force: true });
console.log(`✔ Re-encrypted ${out.length} file(s) with the new passcode and a new salt. .passcode deleted.`);
console.log('  Next: tools/publish-data.sh   (then unlock the site with the new passcode and re-enroll Face ID)');
