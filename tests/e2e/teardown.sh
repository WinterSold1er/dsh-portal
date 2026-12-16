#!/bin/bash
# teardown.sh — clean everything the e2e run created.
# Idempotent: safe to run multiple times. NEVER touches the main DSH instance (port 3080)
# or the unrelated service on port 8081.
set -uo pipefail
REPO=/home/csy/Code/Github/dsh-portal
LOG="$REPO/tests/e2e/evidence/teardown.log"
mkdir -p "$(dirname "$LOG")"

log() { echo "[teardown] $*" | tee -a "$LOG"; }

# 1) kill second DSH instance (only the one we started)
if [[ -f /tmp/dsh-e2e.pid ]]; then
  PID=$(cat /tmp/dsh-e2e.pid)
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null
    sleep 2
    if kill -0 "$PID" 2>/dev/null; then kill -9 "$PID" 2>/dev/null; fi
    log "killed second instance pid=$PID"
  else
    log "second instance already gone (pid=$PID)"
  fi
  rm -f /tmp/dsh-e2e.pid
fi
# fallback: kill any dsh web serving on the temp home
pids=$(pgrep -f "DSH_HOME=/tmp/dsh-e2e" 2>/dev/null || true)
if [[ -n "$pids" ]]; then
  kill $pids 2>/dev/null; sleep 1; kill -9 $pids 2>/dev/null
  log "killed fallback pids: $pids"
fi

# 2) delete test SSH account
if id dshportal-e2e >/dev/null 2>&1; then
  sudo userdel -r dshportal-e2e 2>&1 | tee -a "$LOG" && log "deleted test account dshportal-e2e"
else
  log "test account dshportal-e2e already absent"
fi

# 3) temporary files
rm -rf /tmp/dsh-e2e /tmp/dsh-e2e.log /tmp/cookie*.out /tmp/loginurl.out /tmp/view.xml /tmp/view-phone.xml /tmp/.cookie-tmp.keep /tmp/.cookie-tmp.out 2>/dev/null
log "cleaned temp files"

# 4) remove credential file (account deleted => creds invalid; don't keep stale secrets)
if [[ -f tests/e2e/.env ]]; then
  rm -f tests/e2e/.env
  log "removed tests/e2e/.env (credentials were per-test)"
fi

# 5) evidence dir is kept for audit (gitignored); it is not deleted
log "done"
exit 0
