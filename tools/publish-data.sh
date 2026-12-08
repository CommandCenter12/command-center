#!/usr/bin/env bash
# publish-data.sh: encrypt data.json + screenshots and push ONLY the ciphertext (data.enc, screenshots/*.enc).
# Safe to run unattended (the daily job calls it): it never stages app code or anything private,
# keeps the copy saved from your phone (--keep-sync), and skips cleanly when nothing changed.
# Usage: tools/publish-data.sh
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -f .passcode ] && ! security find-generic-password -s cc-passcode >/dev/null 2>&1; then echo "publish-data: no passcode in Keychain (cc-passcode) or .passcode, skipping"; exit 0; fi
[ -f data.json ] || { echo "publish-data: data.json missing, skipping"; exit 0; }
if ! git diff --cached --quiet; then echo "publish-data: something is already staged, not touching it"; exit 1; fi

# encrypt.js uses a fresh IV every time, so compare the inputs instead (hash kept inside .git, never committed).
STAMP_FILE="$(git rev-parse --git-dir)/cc-last-data-hash"
HASH="$( { cat data.json; ls -l screenshots 2>/dev/null; } | shasum -a 256 | cut -d' ' -f1)"
if [ "$(cat "$STAMP_FILE" 2>/dev/null)" = "$HASH" ]; then echo "publish-data: data.json unchanged since last publish"; exit 0; fi

for i in 1 2 3 4; do
  git checkout -q -- data.enc 2>/dev/null || true          # drop our own earlier attempt
  git pull -q --ff-only origin main || { echo "publish-data: main has local commits, not publishing"; exit 1; }
  node encrypt.js --keep-sync                              # latest phone-saved copy + new data
  git add -- data.enc
  shopt -s nullglob; ENC=(screenshots/*.enc); shopt -u nullglob
  [ ${#ENC[@]} -gt 0 ] && git add -A -- screenshots
  if git diff --cached --name-only | grep -Evq '^(data\.enc|screenshots/[^/]+\.enc)$'; then
    echo "publish-data: unexpected files staged, not publishing:"; git diff --cached --name-only; exit 1
  fi
  if git diff --cached --quiet; then echo "publish-data: nothing changed"; exit 0; fi
  git commit -q -m "Auto sync: $(date '+%Y-%m-%d %H:%M')"
  if git push -q origin HEAD:main; then echo "$HASH" > "$STAMP_FILE"; echo "publish-data: pushed"; exit 0; fi
  echo "publish-data: main moved (a save from another device?), redoing on top of it"
  git reset -q HEAD~1; sleep $((i * 5))                    # undo our commit, keep working files
done
echo "publish-data: push failed after 4 tries"; exit 1
