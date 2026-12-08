#!/bin/bash
# rh-refresh.sh: every 30 minutes (launchd job com.commandcenter.rh-shots), take fresh Robinhood screenshots
# of the Individual and MCP accounts (read only) and publish them encrypted (tools/publish-data.sh).
# Never overlaps itself, skips while the daily run is busy, and gives up quietly when the sign-in
# Chrome window is open or the sign-in has expired. Log: ~/Library/Logs/command-center-rh.log
set -u
PROJECT="$HOME/Developer/ai-assistant"
LOG="$HOME/Library/Logs/command-center-rh.log"
cd "$PROJECT" || exit 1
mkdir -p "$(dirname "$LOG")"
exec >>"$LOG" 2>&1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
# Run a command with a time limit (seconds) so nothing can hang.
limit() { local s="$1"; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }

LOCK="$(git rev-parse --git-dir)/cc-rh-refresh.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  # A lock older than 20 minutes is left over from a crash.
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +20 2>/dev/null)" ]; then rmdir "$LOCK" 2>/dev/null; mkdir "$LOCK" 2>/dev/null || exit 0
  else echo "$(date '+%F %T') previous refresh still running, skipping"; exit 0; fi
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

if pgrep -f "tools/daily-run.sh" >/dev/null 2>&1; then echo "$(date '+%F %T') daily run is busy, skipping"; exit 0; fi

echo "=== $(date '+%F %T') refresh start"
SHOTS="$(limit 300 node tools/rh-shots.js 2>&1)"; echo "$SHOTS"
case "$SHOTS" in
  *"0 screenshot(s) saved"*|*"sign-in expired"*|*"still open"*) echo "no new screenshots, not publishing"; exit 0 ;;
esac
limit 240 bash tools/publish-data.sh || echo "publish-data failed"
echo "=== $(date '+%F %T') refresh end"
