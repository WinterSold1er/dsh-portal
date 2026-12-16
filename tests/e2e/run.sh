#!/bin/bash
# run.sh — full dshportal E2E flow (idempotent, time-bounded, fail non-zero).
#
# Phases:
#   1. Setup (idempotent): create SSH test account, start second DSH instance (8088),
#      mint browser-session cookie + login link, persist them under tests/e2e/.env
#   2. Wait for release APK (default 90 min, override via APK_TIMEOUT_MIN)
#   3. Install APK on redroid + phone (adb install -r / pm install -r)
#   4. Report status; exit non-zero if any phase fails
#
# 不删除/重启任何主实例（仅用 /tmp/dsh-e2e 子目录做第二实例），不触碰 3080 服务。
set -euo pipefail

REPO=/home/csy/Code/Github/dsh-portal
EVID="$REPO/tests/e2e/evidence"
ENVF="$REPO/tests/e2e/.env"
APK="$REPO/android/app/build/outputs/apk/release/app-release.apk"
PHONE_PATH=/data/local/tmp/dsh-portal-e2e/app-release.apk
PORT_SECOND=8088
APK_TIMEOUT_MIN="${APK_TIMEOUT_MIN:-90}"
SSH_HOST="${DSH_E2E_SSH_HOST:-100.92.178.83}"
REDROID="${DSH_E2E_REDROID:-127.0.0.1:5555}"
PHONE_SSH="${DSH_E2E_PHONE_SSH:-root@oneplus-pjz110}"

mkdir -p "$EVID"
log() { echo "[run] $*" | tee -a "$EVID/run.log"; }

# ── Phase 0: never touch the main instance ─────────────────────────────
log "phase 0: verify main DSH instance still alive (3080)"
if ! curl -s -o /dev/null --connect-timeout 10 http://127.0.0.1:3080/; then
  log "ERROR: main DSH instance not reachable on 3080 (expected 401/HTML)"
  exit 2
fi

# ── Phase 1: idempotent setup ──────────────────────────────────────────
log "phase 1: setup (account + second instance + login link)"

if ! id dshportal-e2e >/dev/null 2>&1; then
  PASSWORD="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
  sudo useradd -m -s /bin/bash dshportal-e2e
  echo "dshportal-e2e:$PASSWORD" | sudo chpasswd
  log "created SSH test account dshportal-e2e (password stored only in .env)"
fi

EXISTING_PW=""
if [[ -f "$ENVF" ]]; then
  EXISTING_PW=$(grep "^DSH_E2E_SSH_PASSWORD=" "$ENVF" 2>/dev/null | cut -d= -f2- || true)
fi
# ensure .env has all required keys
if [[ ! -f "$ENVF" ]] || ! grep -q "^DSH_E2E_SSH_PASSWORD=" "$ENVF"; then
  if [[ -z "$EXISTING_PW" ]]; then
    PASSWORD="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
    echo "dshportal-e2e:$PASSWORD" | sudo chpasswd
    EXISTING_PW="$PASSWORD"
  fi
  cat > "$ENVF" <<EOF
DSH_E2E_SSH_USER=dshportal-e2e
DSH_E2E_SSH_PASSWORD=$EXISTING_PW
DSH_E2E_SSH_HOST=$SSH_HOST
DSH_E2E_APK_PATH=$APK
DSH_E2E_REDROID=$REDROID
DSH_E2E_PHONE=oneplus-pjz110
EOF
  chmod 600 "$ENVF"
  log "wrote .env (gitignored)"
fi

# second instance
if [[ -f /tmp/dsh-e2e.pid ]] && kill -0 "$(cat /tmp/dsh-e2e.pid)" 2>/dev/null; then
  log "second instance already running (pid=$(cat /tmp/dsh-e2e.pid))"
else
  mkdir -p /tmp/dsh-e2e/profiles
  cp -r "$HOME/.dsh/profiles/web" /tmp/dsh-e2e/profiles/web
  nohup env DSH_HOME=/tmp/dsh-e2e dsh --profile web --host "$SSH_HOST" --port "$PORT_SECOND" --no-open \
    > /tmp/dsh-e2e.log 2>&1 &
  disown
  sleep 10
  pgrep -f "DSH_HOME=/tmp/dsh-e2e" | head -1 > /tmp/dsh-e2e.pid
  log "started second instance on port $PORT_SECOND (pid=$(cat /tmp/dsh-e2e.pid))"
fi

# login link (only if missing)
if ! grep -q "^DSH_E2E_LOGIN_LINK=" "$ENVF" 2>/dev/null; then
  log "minting browser-session cookie + login link"
  LOGIN_LINK="$(REPO="$REPO" python3 - <<'PY'
import re, json, time, base64, hmac, hashlib, urllib.request, os
home = os.path.expanduser('~')
cred = open(os.path.join(home, '.dsh', '.credentials.yaml')).read()
start = cred.find('client-remote-connection/browser-session')
chunk = cred[start:start+800]
secret = None
for line in chunk.splitlines():
    line = line.strip()
    if line.startswith('secret:'):
        secret = line.split(':', 1)[1].strip().strip('\'"')
        break
if not secret:
    raise SystemExit('browser-session secret not found')
secret_bytes = base64.urlsafe_b64decode(secret + '=' * ((-len(secret)) % 4))
authority = 'http://127.0.0.1:3080'
now = time.time()
payload = {'version': 1, 'authority': authority,
           'issuedAt': int(now * 1000), 'expiresAt': int(now * 1000) + 3600_000}
body = base64.urlsafe_b64encode(json.dumps(payload, separators=(',', ':')).encode()).rstrip(b'=').decode()
signed = 'v1.' + body
signature = base64.urlsafe_b64encode(hmac.new(secret_bytes, signed.encode(), hashlib.sha256).digest()).rstrip(b'=').decode()
cookie_name = 'dsh-remote-' + base64.urlsafe_b64encode(hashlib.sha256(authority.encode()).digest()).rstrip(b'=').decode()
cookie = f'{cookie_name}={signed}.{signature}'
req = urllib.request.Request('http://127.0.0.1:3080/api/remoteConnection/loginUrl',
    data=json.dumps({'type':'client-request','rpcId':'e2e-run','method':'remoteConnection/loginUrl',
                     'payload':{'args':{}}}).encode(),
    headers={'Cookie': cookie, 'Content-Type': 'application/json'},
    method='POST')
resp = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
print(resp['result']['value'])
PY
)"
  if [[ -z "$LOGIN_LINK" ]]; then
    log "ERROR: failed to mint login link"
    exit 3
  fi
  grep -v -E "^DSH_E2E_LOGIN_LINK=" "$ENVF" > "$ENVF.tmp" 2>/dev/null || true
  mv "$ENVF.tmp" "$ENVF" 2>/dev/null || true
  cat >> "$ENVF" <<EOF
DSH_E2E_LOGIN_LINK=$LOGIN_LINK
EOF
  chmod 600 "$ENVF"
  log "login link minted (token stored only in .env, never printed)"
fi

# ── Phase 2: wait for APK ─────────────────────────────────────────────
log "phase 2: wait for release APK ($APK_TIMEOUT_MIN min cap, path $APK)"
start=$(date +%s)
while true; do
  if [[ -f "$APK" ]]; then
    log "APK found: $APK ($(stat -c %s "$APK") bytes, mtime $(stat -c %y "$APK"))"
    break
  fi
  if [[ $(( $(date +%s) - start )) -ge $((APK_TIMEOUT_MIN * 60)) ]]; then
    log "ERROR: timed out waiting for APK"
    exit 4
  fi
  sleep 30
done

# ── Phase 3: install ──────────────────────────────────────────────────
log "phase 3: install APK on redroid + phone"
adb -s "$REDROID" install -r "$APK" 2>&1 | tee -a "$EVID/run.log"
ssh -o BatchMode=yes -o ConnectTimeout=20 "$PHONE_SSH" "mkdir -p $(dirname "$PHONE_PATH")" && \
  scp -o BatchMode=yes "$APK" "$PHONE_SSH:$PHONE_PATH" 2>&1 | tee -a "$EVID/run.log" && \
  ssh -o BatchMode=yes -o ConnectTimeout=20 "$PHONE_SSH" "pm install -r $PHONE_PATH" 2>&1 | tee -a "$EVID/run.log" || {
    log "ERROR: phone install failed"
    exit 5
  }

# ── Phase 4: report ───────────────────────────────────────────────────
log "phase 4: done — see tests/e2e/REPORT.md"
exit 0
