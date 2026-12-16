#!/bin/bash
# Integration test for DSHTunnel against the local sshd.
#
# What it does:
#   1. Generates a throwaway RSA keypair under a temp dir.
#   2. Backs up ~/.ssh/authorized_keys, appends ONE restricted key line
#      (port-forwarding to 127.0.0.1:<targetPort>, from 127.0.0.1).
#   3. Compiles + runs the JVM driver (ItMain) against the local sshd:
#        probe → trust (TOFU) → start (KEY auth) → HTTP GET / (expect 401)
#        → stop → assert port released → assert corrupted pin => HOST_KEY_MISMATCH
#        → assert wrong password => AUTH_FAILED
#      The driver also asserts that the tunnel listener is bound to 127.0.0.1
#      only (checked via `ss -tln` while the tunnel is up).
#   4. The EXIT trap restores the original authorized_keys and deletes
#      every temp file (keypair, compiled classes, logs).
#
# Usage:
#   tests/tunnel/run-it.sh
#
# Env overrides:
#   DSH_IT_SSH_PORT      sshd port (default 22)
#   DSH_IT_TARGET_PORT   port the tunnel forwards to (default 3080)
#   DSH_IT_SSH_USER      SSH user (default: current user)
#   DSH_IT_CONNECT_TIMEOUT_MS  connect timeout (default 15000)
set -euo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$DIR/../.." && pwd)"
CLASSES_DIR="$REPO_ROOT/android/app/build/tmp/kotlin-classes/debug"
TMP="$(mktemp -d /tmp/dsh-portal-it.XXXXXX)"
BACKUP_KEYS="$TMP/authorized_keys.bak"
KEY="$TMP/it-key"
SSH_PORT="${DSH_IT_SSH_PORT:-22}"
TARGET_HOST="127.0.0.1"
TARGET_PORT="${DSH_IT_TARGET_PORT:-3080}"
SSH_USER="${DSH_IT_SSH_USER:-$(whoami)}"
TIMEOUT_MS="${DSH_IT_CONNECT_TIMEOUT_MS:-15000}"
AUTHORIZED_KEYS="$HOME/.ssh/authorized_keys"

restore_and_cleanup() {
  if [ -f "$BACKUP_KEYS" ]; then
    cp --preserve=mode "$BACKUP_KEYS" "$AUTHORIZED_KEYS"
    chmod 600 "$AUTHORIZED_KEYS"
    echo "[it] authorized_keys restored"
  fi
  rm -rf "$TMP"
}
trap restore_and_cleanup EXIT

echo "[it] temp dir: $TMP"

if [ ! -d "$CLASSES_DIR" ]; then
  echo "[it] ERROR: tunnel classes not found at $CLASSES_DIR — run ./gradlew :app:assembleRelease (or compileDebugKotlin) first" >&2
  exit 1
fi

# ----- temp RSA keypair -----
ssh-keygen -q -t rsa -b 2048 -N "" -f "$KEY" -C "dsh-portal-test"
echo "[it] temp RSA keypair generated ($KEY)"

# ----- backup + install restricted key line -----
cp "$AUTHORIZED_KEYS" "$BACKUP_KEYS"
PUB="$(cat "$KEY.pub")"
PUB_KEY="$(awk '{print $1" "$2}' <<<"$PUB")"
if [ -z "$PUB_KEY" ]; then
  echo "[it] ERROR: could not parse public key from $KEY.pub" >&2
  exit 1
fi
printf 'restrict,port-forwarding,permitopen="%s:%s",from="127.0.0.1" %s dsh-portal-test\n' \
  "$TARGET_HOST" "$TARGET_PORT" "$PUB_KEY" >> "$AUTHORIZED_KEYS"
chmod 600 "$AUTHORIZED_KEYS"
echo "[it] restricted key installed in $AUTHORIZED_KEYS"

# ----- find JSch on the local Gradle cache -----
JSCH="$(find "$HOME/.gradle/caches/modules-2" -name 'jsch-0.2.20.jar' 2>/dev/null | head -1)"
if [ -z "$JSCH" ]; then
  echo "[it] ERROR: jsch-0.2.20.jar not found in the Gradle cache" >&2
  exit 1
fi
# Kotlin stdlib is required at runtime (Kotlin-compiled tunnel classes).
KOTLIN_STDLIB="$(find "$HOME/.gradle/caches/modules-2" -name 'kotlin-stdlib-1.9.25.jar' 2>/dev/null | head -1)"
if [ -z "$KOTLIN_STDLIB" ]; then
  echo "[it] ERROR: kotlin-stdlib-1.9.25.jar not found in the Gradle cache" >&2
  exit 1
fi

# ----- compile the driver -----
mkdir -p "$TMP/classes"
javac -encoding UTF-8 -cp "$CLASSES_DIR:$JSCH:$KOTLIN_STDLIB" -d "$TMP/classes" "$DIR/ItMain.java"
echo "[it] driver compiled"

# ----- run the tunnel -----
java -cp "$TMP/classes:$CLASSES_DIR:$JSCH:$KOTLIN_STDLIB" \
  "com.wintersold1er.dshportal.tunnel.ItMain" \
  "$SSH_USER" "$KEY" "$SSH_PORT" "$TIMEOUT_MS" "$TARGET_HOST" "$TARGET_PORT"

echo "[it] PASS"
