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
    const { spawn } = require('child_process');
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (!fs.existsSync(chrome)) { console.log('rh-shots: Google Chrome not found in /Applications'); process.exit(1); }
    console.log('A separate Chrome window is opening. Sign in to Robinhood there (you type everything), then quit that window with Cmd+Q.');
    const c = spawn(chrome, [`--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', '--new-window', 'https://robinhood.com/login'], { stdio: 'ignore' });
    await new Promise(r => c.on('exit', r)); console.log('rh-shots: sign-in window closed. Test with: node tools/rh-shots.js'); return;
  }
  const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: true, viewport: { width: 1360, height: 900 } });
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
