#!/usr/bin/env bash
# Real local Android build (v10): installs the Android command-line SDK under $ANDROID_HOME
# (default /tmp/android-sdk) if it is missing, then runs the project's Gradle wrapper to build a
# debug APK from the current web build. CI stays the release path; this is for verifying on a
# developer machine / sandbox that the Android project really compiles and packages.
#
#   ANDROID_HOME=/tmp/android-sdk JAVA_HOME=/tmp/jdk scripts/local-android-build.sh [assembleDebug|assembleRelease|lint]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID_HOME="${ANDROID_HOME:-/tmp/android-sdk}"
export ANDROID_HOME
export JAVA_HOME="${JAVA_HOME:-/tmp/jdk}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
TASK="${1:-assembleDebug}"

if [ ! -d "$ANDROID_HOME/cmdline-tools/latest" ]; then
  echo "== installing Android command-line tools to $ANDROID_HOME"
  mkdir -p "$ANDROID_HOME/cmdline-tools"
  curl -fsSL -o /tmp/cmdline-tools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
  rm -rf /tmp/cmdline-tools-unzip && mkdir -p /tmp/cmdline-tools-unzip
  unzip -q /tmp/cmdline-tools.zip -d /tmp/cmdline-tools-unzip
  mv /tmp/cmdline-tools-unzip/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest"
  rm -f /tmp/cmdline-tools.zip
fi

echo "== installing SDK packages"
yes | sdkmanager --licenses >/dev/null 2>&1 || true
sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0" >/dev/null

# The Android project is generated from the web build: copy the assets and the Capacitor plugins first
# (same step the CI runs before Gradle).
cd "$ROOT"
npm run build >/dev/null
npx cap sync android >/dev/null

cd "$ROOT/android"
echo "== gradle $TASK (this downloads Gradle 8.11.1 + AGP on the first run)"
# Some networks rate-limit Maven Central; Google's public mirror of it is tried first via an init script.
INIT=""
if [ -f /tmp/init.gradle ]; then INIT="--init-script /tmp/init.gradle"; fi
./gradlew --no-daemon --console=plain $INIT "$TASK"
APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
if [ -f "$APK" ]; then
  echo "== built: $APK ($(du -h "$APK" | cut -f1))"
else
  echo "== task finished (no debug apk at $APK)"
fi
