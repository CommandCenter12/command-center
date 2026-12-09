#!/usr/bin/env node
// guide-image.js: make one study-guide picture with the OpenVerse image tool.
// Usage: node tools/guide-image.js <name> "<prompt>" [aspect]
// Reads the owner key from the Keychain item "openverse-owner" (memory only, never printed),
// saves assets/guides/<name>.jpg|.png and prints one JSON line. Exit 1 on failure.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const API = 'https://open-verse-ai.boukeilehm.workers.dev/v1/image';
const ASPECTS = new Set(['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16']);

function fail(reason, extra = {}) {
  console.log(JSON.stringify({ ok: false, reason, ...extra }));
  process.exit(1);
}

async function main() {
  const [name, prompt, aspect = '16:9'] = process.argv.slice(2);
  if (!name || !/^[a-z0-9-]+$/.test(name)) fail('name must match ^[a-z0-9-]+$');
  if (!prompt || prompt.trim().length < 3) fail('prompt missing');
  if (!ASPECTS.has(aspect)) fail(`aspect must be one of ${[...ASPECTS].join(', ')}`);

  let key;
  try {
    key = execFileSync('security', ['find-generic-password', '-s', 'openverse-owner', '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { fail('no openverse-owner key in Keychain'); }
  if (!key) fail('openverse-owner key is empty');

  let res;
  try {
    res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ prompt: prompt.trim(), aspect }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) { fail('request failed', { error: e.name }); }
  if (!res.ok) {
    let code;
    try { code = (await res.json())?.error?.code; } catch { /* ignore */ }
    fail('image tool error', { status: res.status, code });
  }
  let body;
  try { body = await res.json(); } catch { fail('bad JSON from image tool'); }
  const mime = body.mime || body.mime_type;
  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : null;
  if (!ext || typeof body.data !== 'string') fail('no image in response', { mime });

  const buf = Buffer.from(body.data, 'base64');
  if (buf.length < 1000) fail('image too small', { bytes: buf.length });
  const dir = path.join(__dirname, '..', 'assets', 'guides');
  fs.mkdirSync(dir, { recursive: true });
  for (const old of ['jpg', 'png']) {           // replace an earlier version of the same picture
    const p = path.join(dir, `${name}.${old}`);
    if (old !== ext && fs.existsSync(p)) fs.unlinkSync(p);
  }
  fs.writeFileSync(path.join(dir, `${name}.${ext}`), buf);
  console.log(JSON.stringify({ ok: true, src: `assets/guides/${name}.${ext}`, bytes: buf.length,
    provider: body.provider, model: body.model }));
}

main().catch((e) => fail('unexpected error', { error: e.name }));
