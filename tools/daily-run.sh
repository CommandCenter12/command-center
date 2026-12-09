#!/bin/bash
# Daily automatic run for the Command Center.
#  1. Apple Calendar sync (no Claude needed)
#  2. FlashForge printer reading over the home network (no Claude needed)
#  3. Claude runs the morning-sync skill for the parts that need it, WITHOUT publishing.
#  4. Horizons (+ Livetop once its login is in Keychain) straight from the websites.
#  5. daily-refresh.js clears stale items, reads Reminders/Calendar + bot data, rebuilds the briefing.
#  6. publish-data.sh pushes ONLY the encrypted data.enc (the owner turned daily publishing on 2026-12-08).
#  7. Report: daily-report.txt in this folder, a Mac notification, and a short phone push (counts only) if
#     the ntfy topic is saved in Keychain as cc-ntfy.
set -u
PROJECT="$HOME/Developer/ai-assistant"
LOG="$HOME/Library/Logs/command-center-morning.log"
cd "$PROJECT" || exit 1
mkdir -p "$(dirname "$LOG")"
exec >>"$LOG" 2>&1
echo "=== $(date '+%Y-%m-%d %H:%M:%S') daily run start"

# 1. Apple Calendar: dry run first, then the real sync (skips duplicates and the Hebrew class)
node tools/calendar-sync.js --dry-run || echo "calendar dry run failed"
node tools/calendar-sync.js || echo "calendar sync failed"

# 2. Printer: read status over the printer's TCP command port (IP and port in tools/printer.env)
if [ -f tools/printer.env ]; then
  if python3 tools/printer_status.py > /tmp/cc-printer-fragment.json 2>>"$LOG"; then
    node tools/merge-data.js /tmp/cc-printer-fragment.json && echo "printer updated"
  else
    echo "printer did not answer (kept last reading)"
  fi
else
  echo "tools/printer.env missing; skipping printer"
fi

# 3. Claude: Livetop, Horizons, Robinhood and the briefing. No publishing.
PROMPT='Run the morning-sync skill for the Command Center in this folder, but do NOT run publish.sh and do not ask questions. Skip any site that is not already signed in. Never submit a trade or a school task. Skip the Hebrew class. Save the 3-bullet briefing to morning-report.txt in this folder. Put time-sensitive school items (event sign-ups such as the Horizons winter event, exams, schedule changes) into data.json alerts as {id,title,source,due,priority}, and new tasks you find in Gmail into todos with source gmail. Remove items that are finished or past.'
claude -p "$PROMPT" \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Write" "Edit" "Bash(node *)" "Bash(python3 *)" "Skill" \
  || echo "claude run failed"

# 4. Sundays: Horizons + Livetop → Apple Calendar → publish the site, with a summary notification
if [ "$(date +%u)" = "7" ]; then bash tools/weekly-sync.sh || echo "weekly sync failed"; fi

# 5. School websites every day (Sunday's weekly sync above already did it)
if [ "$(date +%u)" != "7" ]; then node tools/school-sync.js >/tmp/cc-school.json 2>>"$LOG" || echo "school sync failed"; fi

# 5a. Exams: download each upcoming exam's study-guide files from Livetop (.study/livetop, gitignored), then let
#     Claude write or refresh the study guide for any exam that has none or whose teacher file changed (owner asked 2026-12-09).
node tools/livetop-exam.js --upcoming >/tmp/cc-exams.json 2>>"$LOG" || echo "exam materials failed"
NEED="$(node tools/guide-todo.js 2>>"$LOG")"
if [ -n "$NEED" ]; then
  GPROMPT="Write Command Center study guides for these upcoming exams, following tools/STUDY-GUIDE-FORMAT.md exactly (read it first). Exams: $NEED"
  claude -p "$GPROMPT" --permission-mode acceptEdits --allowedTools "Read" "Write" "Edit" "Bash(node *)" "Bash(python3 *)" || echo "study guide run failed"
fi

# 5b. Robinhood screenshots (read only, own browser profile; the owner asked for this on 2026-12-08)
SHOTS="$(node tools/rh-shots.js 2>&1 | tail -1)"; echo "$SHOTS"

# 6. Clear stale items, add Reminders/Calendar + bot data, rebuild the briefing
node tools/daily-refresh.js || echo "daily refresh failed"

# 7. Publish the encrypted data (ciphertext only)
PUB="published"
if [ -f tools/publish-data.sh ]; then bash tools/publish-data.sh || { PUB="publish FAILED"; echo "publish-data failed"; }; else PUB="publish skipped"; fi

# 8. Report back
{ echo "- Robinhood screenshots: ${SHOTS:-not run}"; echo "- Website: $PUB"; } >> daily-report.txt
SUM="$(node -e 'const d=require("./data.json");const p=(d.trading_bot||{}).portfolio;const n=(d.todos||[]).filter(t=>!t.done).length;const a=(d.alerts||[]).length;const dl=(d.assignments||[]).length;console.log(`${dl} deadline(s), ${a} alert(s), ${n} to-do(s)${p?", paper "+(p.today>=0?"+":"")+p.today.toFixed(2)+" today":""}`)' 2>/dev/null)"
osascript -e "display notification \"$SUM · $PUB\" with title \"Command Center updated\"" >/dev/null 2>&1 || true
TOPIC="$(security find-generic-password -s cc-ntfy -w 2>/dev/null || true)"
if [ -n "$TOPIC" ]; then curl -fsS -m 20 -H "Title: Command Center updated" --data-binary "$SUM · $PUB" "https://ntfy.sh/$TOPIC" >/dev/null 2>&1 || echo "ntfy failed"; fi
unset TOPIC

echo "=== $(date '+%Y-%m-%d %H:%M:%S') daily run end"
