#!/usr/bin/env node
/* rh-shots.js — daily Robinhood screenshots for the Portfolio > Screenshots tab (read only).
   Uses its own browser profile, so you sign in to Robinhood ONCE yourself:
       node tools/rh-shots.js login      (opens a normal Chrome window; sign in, finish 2-step, then quit it with Cmd+Q)
   Daily (called by tools/daily-run.sh):
       node tools/rh-shots.js            (headless; saves screenshots/rh-*.png, which encrypt.js turns into .enc)
   It only opens pages, picks each account (Individual, MCP) in Robinhood's account switcher, closes popups and takes pictures.
   It never types anything, never clicks order buttons, never stores a password or an account number.
   If the sign-in has expired it skips and says so in the daily report.
   Needs Playwright once: cd ~/Developer/ai-assistant && npm i --no-save playwright (uses your installed Google Chrome). */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..'); const OUT = path.join(ROOT, 'screenshots');
const PROFILE = path.join(os.homedir(), 'Library', 'Application Support', 'cc-robinhood-profile');
const LOGIN = process.argv[2] === 'login';
// Each account is picked by its name in Robinhood's own account switcher (Account > Investing), never by number.
// Picking an account there also switches the home page, so every account is selected right before its shots.
const ACCOUNTS = [
  { name: 'Individual investing', home: 'Individual', files: { holdings: 'rh-holdings.png', portfolio: 'rh-portfolio.png' } },
  { name: 'MCP', home: 'MCP', files: { holdings: 'rh-mcp-holdings.png', portfolio: 'rh-mcp-portfolio.png' } },
];
const INVESTING = 'https://robinhood.com/account/investing', HOME = 'https://robinhood.com/';
// Close Robinhood's dismissible popups (e.g. "New: Keyboard Shortcuts") so they don't cover the numbers.
// Only clicks a close/dismiss-type button inside a popup; never anything that mentions buy/sell/order/trade.
const UNSAFE = /buy|sell|order|trade|submit|confirm|review|transfer|deposit|withdraw|cancel/i;
const CLOSE = /^(close|dismiss|got it|not now|no thanks|maybe later|x|×)$/i;
async function dismissPopups(page) {
  for (let round = 0; round < 3; round++) {
    let clicked = false;
    try {
      clicked = await page.evaluate(({ unsafe, close }) => {
        const U = new RegExp(unsafe, 'i'), C = new RegExp(close, 'i');
        const nameOf = b => (b.getAttribute('aria-label') || b.textContent || '').trim();
        const okBtn = b => { const n = nameOf(b); return b.offsetParent !== null && !U.test(n) && (C.test(n) || /close|dismiss/i.test(b.getAttribute('aria-label') || '') || (n === '' && b.querySelector('svg'))); };
        // 1. The "Keyboard Shortcuts" tip: walk up from its heading to the first box holding a close button.
        const tip = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,span,div')].find(el => el.children.length === 0 && /keyboard shortcuts/i.test(el.textContent));
        for (let el = tip, i = 0; el && i < 6; el = el.parentElement, i++) {
          const b = [...el.querySelectorAll('button,[role="button"]')].find(okBtn);
          if (b) { b.click(); return true; }
        }
        // 2. Any other dialog/popover with a clearly named close button.
        for (const box of document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')) {
          const b = [...box.querySelectorAll('button,[role="button"]')].find(x => { const n = nameOf(x); return !U.test(n) && (C.test(n) || /close|dismiss/i.test(x.getAttribute('aria-label') || '')); });
          if (b) { b.click(); return true; }
        }
        return false;
      }, { unsafe: UNSAFE.source, close: CLOSE.source });
    } catch {}
    if (!clicked) break;
    await page.waitForTimeout(500);
  }
  try { await page.keyboard.press('Escape'); } catch {}
  await page.waitForTimeout(500);
}

// Open the account switcher on the Investing page and choose `name`. Returns true when the switcher shows it.
async function selectAccount(page, name) {
  // The switcher is the combobox button showing an account name (the search bar is a combobox too).
  const names = new RegExp('^\\s*(' + ACCOUNTS.map(a => a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + '|Roth IRA)\\s*$');
  const box = page.locator('button[role="combobox"]').filter({ hasText: names }).first();
  const shown = async () => ((await box.textContent({ timeout: 5000 }).catch(() => '')) || '').trim();
  if (await shown() === name) return true;
  await box.click({ timeout: 5000 });
  await page.waitForTimeout(800);
  await page.getByText(name, { exact: true }).last().click({ timeout: 5000 });   // an account row in the menu, nothing else
  await page.waitForTimeout(4000);
  return (await shown()) === name;
}
// The home page's big heading names the account it shows ("Individual", "MCP").
async function homeShows(page, home) {
  return page.evaluate(h => [...document.querySelectorAll('h1,h2,button,span,div')].some(e => e.children.length <= 1 && e.textContent.trim() === h && e.getBoundingClientRect().top < 220), home).catch(() => false);
}
const expired = page => /\/login/.test(page.url());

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
  let saved = 0; const missed = [];
  try {
    for (const a of ACCOUNTS) {
      await page.goto(INVESTING, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(6000);                                   // let prices draw
      if (expired(page)) { console.log('rh-shots: Robinhood sign-in expired; run: node tools/rh-shots.js login'); break; }
      await dismissPopups(page);
      if (!(await selectAccount(page, a.name).catch(() => false))) { missed.push(`${a.home}: could not select the account`); continue; }
      await dismissPopups(page);
      await page.screenshot({ path: path.join(OUT, a.files.holdings), fullPage: false }); saved++;

      await page.goto(HOME, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(6000);                                   // let the chart draw
      if (expired(page)) { console.log('rh-shots: Robinhood sign-in expired; run: node tools/rh-shots.js login'); break; }
      await dismissPopups(page);
      if (!(await homeShows(page, a.home))) { missed.push(`${a.home}: home page showed another account, portfolio shot skipped`); continue; }
      await page.screenshot({ path: path.join(OUT, a.files.portfolio), fullPage: false }); saved++;
    }
    // Leave the profile on the first account, like before.
    await page.goto(INVESTING, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(4000);
    if (!expired(page)) await selectAccount(page, ACCOUNTS[0].name).catch(() => {});
  } catch (e) { console.log('rh-shots: ' + String(e.message || e).split('\n')[0]); }
  await ctx.close();
  for (const m of missed) console.log('rh-shots: ' + m);
  console.log(`rh-shots: ${saved} screenshot(s) saved`);
})();
