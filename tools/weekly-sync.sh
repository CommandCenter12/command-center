#!/bin/bash
# weekly-sync.sh — Horizons + Livetop → data.json → Apple Calendar → publish the encrypted site → summary.
# Run by daily-run.sh on Sundays, or by hand any time: bash tools/weekly-sync.sh
# Publishing is automatic here (the owner asked for it on 2026-12-07). Only data.enc is committed; code changes are never swept in.
set -u
PROJECT="$HOME/Developer/ai-assistant"; cd "$PROJECT" || exit 1
SUMMARY="$PROJECT/sync-summary.txt"; REPORT="$(mktemp)"; STAMP="$(date '+%Y-%m-%d %H:%M')"
say() { echo "$*" >>"$SUMMARY.tmp"; }
: >"$SUMMARY.tmp"; say "School sync $STAMP"

# 1. Sites → data.json
node tools/school-sync.js >"$REPORT" 2>>"$REPORT.err" || say "- school-sync crashed: $(tail -1 "$REPORT.err")"
node -e '
const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const s=x=>x.ok?`ok (${x.items||0} items)`:`FAILED: ${x.reason}`;
console.log(`- Horizons: ${s(r.horizons)}`);console.log(`- Livetop: ${s(r.livetop)}${r.livetop.note?" ("+r.livetop.note+")":""}`);
if(r.added.length)console.log(`- Added: ${r.added.join("; ")}`);if(r.updated.length)console.log(`- Changed: ${r.updated.join("; ")}`);
if(r.removed.length)console.log(`- Removed (no longer on Horizons): ${r.removed.join("; ")}`);' "$REPORT" >>"$SUMMARY.tmp" 2>/dev/null || say "- could not read the sync report"

# 1b. Gmail fallback for Horizons: only possible through Claude (the Mac has no Gmail login of its own).
if ! grep -q '"horizons": {[^}]*"ok": true' <(tr -d '\n' <"$REPORT") && command -v claude >/dev/null; then
  claude -p 'Horizons portal could not be read. Use Gmail (if connected) to find Horizons Academy session reminders, schedule changes, one-on-one confirmations and deadlines from the last 14 days, and add upcoming ones to data.json "events" with node tools/merge-data.js (ids hz-mail-<yyyy-mm-dd>-<slug>, source "Horizons Academy", Asia/Hebron local times, Zoom link in url). Do not publish. Print one line saying what you added, or that Gmail is not connected.' \
    --permission-mode acceptEdits --allowedTools "Read" "Write" "Bash(node *)" >>"$SUMMARY.tmp" 2>&1 || say "- Gmail fallback failed"
fi

# 2. Apple Calendar (skips duplicates)
CAL="$(node tools/calendar-sync.js 2>&1)"; say "- Apple Calendar: $(echo "$CAL" | grep -c '^+') new event(s)$(echo "$CAL" | grep -qi error && echo ', with errors')"

# 3. Publish only the encrypted data (publish-data.sh: Keychain passcode, keeps phone edits, ff-only pull, retries)
if [ -f tools/publish-data.sh ]; then
  if bash tools/publish-data.sh >>"$SUMMARY.log" 2>&1; then say "- Website: published"; else say "- Website: publish FAILED (see sync-summary.txt.log)"; fi
else say "- Website: not published (tools/publish-data.sh missing; run git pull --ff-only)"; fi

mv "$SUMMARY.tmp" "$SUMMARY"; cat "$SUMMARY"
# 4. Tell the owner
osascript -e "display notification \"$(sed -n '2,4p' "$SUMMARY" | tr '\n"' ' ' | cut -c1-200)\" with title \"Command Center school sync\"" >/dev/null 2>&1 || true
rm -f "$REPORT" "$REPORT.err"
