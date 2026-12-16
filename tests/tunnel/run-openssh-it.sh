#!/bin/bash
# Integration test for DSHTunnel OpenSSH backend against the local sshd.
set -euo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$DIR/../.." && pwd)"
CLASSES_DIR="$REPO_ROOT/android/app/build/tmp/kotlin-classes/debug"
TMP="$(mktemp -d /tmp/dsh-portal-openssh-it.XXXXXX)"
SSH_DIR="$TMP/ssh"
NATIVE_LIB_DIR="$TMP/native-lib"
AUTHORIZED_KEYS="${HOME}/.ssh/authorized_keys"
BACKUP_KEYS="$TMP/authorized_keys.bak"
SSH_PORT="${DSH_IT_SSH_PORT:-22}"
TARGET_HOST="127.0.0.1"
TARGET_PORT="${DSH_IT_TARGET_PORT:-3080}"
SSH_USER="${DSH_IT_SSH_USER:-$(id -un)}"
TIMEOUT_MS="${DSH_IT_CONNECT_TIMEOUT_MS:-15000}"

cleanup() {
  if [ -f "$BACKUP_KEYS" ]; then
    cp "$BACKUP_KEYS" "$AUTHORIZED_KEYS"
    chmod 600 "$AUTHORIZED_KEYS"
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

if [ ! -d "$CLASSES_DIR" ]; then
  echo "[openssh-it] ERROR: tunnel classes not found at $CLASSES_DIR — run ./gradlew :app:testDebugUnitTest first" >&2
  exit 1
fi

mkdir -p "$SSH_DIR" "$NATIVE_LIB_DIR" "$TMP/classes"
chmod 700 "$SSH_DIR"

ln -s "$(command -v ssh)" "$NATIVE_LIB_DIR/libdshssh.so"
ln -s "$(command -v ssh-keygen)" "$NATIVE_LIB_DIR/libdshssh-keygen.so"

# Generate Ed25519 keypair using ssh-keygen (simulating ensureKey before start)
ssh-keygen -q -t ed25519 -N "" -C "dsh-portal" -f "$SSH_DIR/id_ed25519"
chmod 600 "$SSH_DIR/id_ed25519"

if [ ! -f "$AUTHORIZED_KEYS" ]; then
  mkdir -p "${HOME}/.ssh"
  chmod 700 "${HOME}/.ssh"
  touch "$AUTHORIZED_KEYS"
  chmod 600 "$AUTHORIZED_KEYS"
fi
cp "$AUTHORIZED_KEYS" "$BACKUP_KEYS"
PUB_KEY="$(awk '{print $1" "$2}' "$SSH_DIR/id_ed25519.pub")"
printf 'restrict,port-forwarding,permitopen="%s:%s",from="127.0.0.1" %s dsh-portal-openssh-it\n' \
  "$TARGET_HOST" "$TARGET_PORT" "$PUB_KEY" >> "$AUTHORIZED_KEYS"
chmod 600 "$AUTHORIZED_KEYS"

JSCH="$(find "$HOME/.gradle/caches/modules-2" -name 'jsch-0.2.20.jar' 2>/dev/null | head -1)"
KOTLIN_STDLIB="$(find "$HOME/.gradle/caches/modules-2" -name 'kotlin-stdlib-1.9.25.jar' 2>/dev/null | head -1)"
if [ -z "$JSCH" ] || [ -z "$KOTLIN_STDLIB" ]; then
  echo "[openssh-it] ERROR: JSch or kotlin-stdlib jar not found in Gradle cache" >&2
  exit 1
fi

javac -encoding UTF-8 -cp "$CLASSES_DIR:$JSCH:$KOTLIN_STDLIB" -d "$TMP/classes" "$DIR/OpenSshItMain.java"
java -cp "$TMP/classes:$CLASSES_DIR:$JSCH:$KOTLIN_STDLIB" \
  "com.wintersold1er.dshportal.tunnel.OpenSshItMain" \
  "$SSH_USER" "$SSH_DIR" "$NATIVE_LIB_DIR" "$SSH_PORT" "$TIMEOUT_MS" "$TARGET_HOST" "$TARGET_PORT"

echo "[openssh-it] PASS"
