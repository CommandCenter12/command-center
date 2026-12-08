#!/usr/bin/env node
/* seal-bot-status.js — for the Mac mini: encrypt the trading bot's portfolio-card JSON as bot.enc, with the same
   passcode and salt as data.enc, so the site (and the MacBook's daily refresh) can read it from the "status" branch.
   Passcode: Keychain item cc-passcode (or CC_PASSCODE). Salt: the site's public .salt. Nothing secret is printed.
   usage: node tools/seal-bot-status.js <trading_bot.json> <out/bot.enc> [path/to/.salt]
   The JSON is the payload of ~/trading-bot/auto/command_center.py (portfolio, history, experiment, readiness,
   votes, bot_health, portfolio_synced_at, optionally watchlist + last_scan). */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'); const { execFileSync } = require('child_process');
const [src, out, saltPath = path.join(__dirname, '..', '.salt')] = process.argv.slice(2);
if (!src || !out) { console.error('usage: node tools/seal-bot-status.js <trading_bot.json> <bot.enc> [.salt]'); process.exit(2); }
let code = process.env.CC_PASSCODE || '';
if (!code) try { code = execFileSync('security', ['find-generic-password', '-s', 'cc-passcode', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* none */ }
code = code.trim(); if (!code) { console.error('seal-bot-status: no passcode in Keychain (cc-passcode)'); process.exit(1); }
const salt = Buffer.from(fs.readFileSync(saltPath, 'utf8').trim(), 'hex'); if (salt.length !== 16) { console.error('seal-bot-status: bad .salt'); process.exit(1); }
const ALLOWED = ['portfolio', 'history', 'experiment', 'readiness', 'votes', 'bot_health', 'portfolio_synced_at', 'watchlist', 'last_scan', 'rules'];
const raw = JSON.parse(fs.readFileSync(src, 'utf8')); const body = {}; for (const k of ALLOWED) if (k in raw) body[k] = raw[k];
const key = crypto.pbkdf2Sync(code, salt, 600000, 32, 'sha256'); const iv = crypto.randomBytes(12);
const c = crypto.createCipheriv('aes-256-gcm', key, iv); const ct = Buffer.concat([c.update(JSON.stringify(body)), c.final()]);
fs.writeFileSync(out, Buffer.concat([Buffer.from('CCE1'), salt, iv, ct, c.getAuthTag()]));
console.log(`✔ sealed ${Object.keys(body).length} field(s) → ${out}`);
