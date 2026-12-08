#!/usr/bin/env node
/* rh-shots.js — daily Robinhood screenshots for the Portfolio > Screenshots tab (read only).
   Uses its own browser profile, so you sign in to Robinhood ONCE yourself:
       node tools/rh-shots.js login      (opens a normal Chrome window; sign in, finish 2-step, then quit it with Cmd+Q)
   Daily (called by tools/daily-run.sh):
       node tools/rh-shots.js            (headless; saves screenshots/rh-*.png, which encrypt.js turns into .enc)
   It only opens pages and takes pictures. It never types anything, never clicks order buttons, never stores a password.
   If the sign-in has expired it skips and says so in the daily report.
   Needs Playwright once: cd ~/Developer/ai-assistant && npm i --no-save playwright (uses your installed Google Chrome). */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..'); const OUT = path.join(ROOT, 'screenshots');
const PROFILE = path.join(os.homedir(), 'Library', 'Application Support', 'cc-robinhood-profile');
const LOGIN = process.argv[2] === 'login';
const PAGES = [
  { file: 'rh-portfolio.png', url: 'https://robinhood.com/', label: 'Portfolio & chart' },
  { file: 'rh-holdings.png', url: 'https://robinhood.com/account/investing', label: 'Holdings' },
];
let chromium; try { ({ chromium } = require('playwright')); } catch { console.log('rh-shots: Playwright not installed (npm i --no-save playwright), skipping'); process.exit(0); }

(async () => {
  fs.mkdirSync(PROFILE, { recursive: true, mode: 0o700 }); fs.mkdirSync(OUT, { recursive: true });
  if (LOGIN) {
    // Sign in with a normal Chrome window (not controlled by Playwright), so Robinhood's sign-in works like usual.
    const { execFileSync } = require('child_process');
    // `open -na` always starts a separate Chrome with this profile, even when your normal Chrome is already open.
    execFileSync('open', ['-na', 'Google Chrome', '--args', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', 'https://robinhood.com/login']);
    console.log('A separate Chrome window opened (its own profile). Sign in to Robinhood there yourself, including 2-step.');
    console.log('When you see your portfolio, quit THAT Chrome window with Cmd+Q, then test with: node tools/rh-shots.js');
    return;
  }
  let ctx;
  try { ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: true, viewport: { width: 1360, height: 900 } }); }
  catch (e) {
    if (/ProcessSingleton|SingletonLock|already in use/i.test(String(e.message))) { console.log('rh-shots: the Robinhood sign-in Chrome window is still open. Quit it with Cmd+Q (click that window first), then run again.'); process.exit(0); }
    console.log('rh-shots: ' + String(e.message || e).split('\n')[0]); process.exit(0);
  }
  const page = ctx.pages()[0] || await ctx.newPage();
  let saved = 0;
  try {
    for (const p of PAGES) {
      await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(6000);                                   // let charts and prices draw
      if (/\/login/.test(page.url())) { console.log('rh-shots: Robinhood sign-in expired; run: node tools/rh-shots.js login'); break; }
      await page.screenshot({ path: path.join(OUT, p.file), fullPage: false });
      saved++;
    }
  } catch (e) { console.log('rh-shots: ' + String(e.message || e).split('\n')[0]); }
  await ctx.close();
  console.log(`rh-shots: ${saved} screenshot(s) saved`);
})();
