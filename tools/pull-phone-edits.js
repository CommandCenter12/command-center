#!/usr/bin/env node
/* pull-phone-edits.js — before an automatic publish, take the to-dos, goal and settings that a phone saved to GitHub
   (origin/main:data.enc, often "sync-wrapped" {sync, updated, data}) into the local data.json, so publishing never
   overwrites edits made on a phone. Everything else (school, stocks, guides) stays as the Mac has it.
   usage: node tools/pull-phone-edits.js   (run after `git fetch`) */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'); const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'); const read = f => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { return ''; } };
const kc = () => { try { return execFileSync('security', ['find-generic-password', '-s', 'cc-passcode', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const passcode = (process.env.CC_PASSCODE || kc() || read('.passcode')).trim();
let buf; try { buf = execFileSync('git', ['-C', ROOT, 'show', 'origin/main:data.enc'], { maxBuffer: 64 << 20 }); } catch { console.log('• no remote data.enc'); process.exit(0); }
if (buf.subarray(0, 4).toString() !== 'CCE1') { console.log('• remote data.enc not in CCE1 format; skipped'); process.exit(0); }
const key = crypto.pbkdf2Sync(passcode, buf.subarray(4, 20), 600000, 32, 'sha256');
const body = buf.subarray(32), d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(20, 32)); d.setAuthTag(body.subarray(body.length - 16));
let remote = JSON.parse(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString());
const remoteTime = remote.updated || remote.encrypted_at || remote.generated_at || ''; if (remote.data && remote.sync) remote = remote.data;
const local = JSON.parse(read('data.json'));
const localTime = local.encrypted_at || local.generated_at || '';
if (!(remoteTime > localTime)) { console.log('• phone copy is not newer; nothing to take'); process.exit(0); }
const took = [];
for (const k of ['todos', 'goal', 'settings']) if (k in remote && JSON.stringify(remote[k]) !== JSON.stringify(local[k])) { local[k] = remote[k]; took.push(k); }
if (local.settings) for (const k of ['gh_token', 'gemini_key', 'openverse_key']) delete local.settings[k];
fs.writeFileSync(path.join(ROOT, 'data.json'), JSON.stringify(local, null, 2) + '\n');
console.log(took.length ? `✔ took phone edits: ${took.join(', ')}` : '• phone copy had no new to-dos/goal/settings');
