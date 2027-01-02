#!/usr/bin/env bash
# Local compile check for the Android sources (the sandbox has no Android SDK / Gradle).
# Compiles app Java against the real android.jar (API 35) plus minimal stubs for Capacitor /
# androidx / R, so type and syntax errors surface before CI. Usage: scripts/check-java.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JDK="${JDK_HOME:-/tmp/jdk}"
AJ="${ANDROID_JAR:-/tmp/android35/android-35/android.jar}"
STUBS=/tmp/jstubs
if [ ! -x "$JDK/bin/javac" ]; then echo "no javac at $JDK — set JDK_HOME"; exit 2; fi
if [ ! -f "$AJ" ]; then echo "no android.jar at $AJ — set ANDROID_JAR"; exit 2; fi
rm -rf /tmp/jstubs-out /tmp/japp-out
mkdir -p /tmp/jstubs-out /tmp/japp-out
"$JDK/bin/javac" -Xlint:none -nowarn -d /tmp/jstubs-out -cp "$AJ" $(find "$STUBS" -name "*.java") >/dev/null 2>&1 || { echo "stub compile failed"; exit 1; }
set +e
OUT=$("$JDK/bin/javac" -Xlint:none -nowarn -d /tmp/japp-out -cp "/tmp/jstubs-out:$AJ" "$ROOT"/android/app/src/main/java/com/core/discipline/*.java 2>&1 | grep -v '^Note:' | grep -v '^Note')
set -e
if [ -n "$OUT" ]; then echo "$OUT" | head -40; echo "=== javac: FAILED ==="; exit 1; fi
echo "=== javac: OK ($(ls "$ROOT"/android/app/src/main/java/com/core/discipline/*.java | wc -l) files) ==="
