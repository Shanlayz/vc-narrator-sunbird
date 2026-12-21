#!/usr/bin/env sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SOURCE="$ROOT/native/vc_narrator_speech.cpp"
OUTPUT="$ROOT/dist/vc-narrator-speech.dll"
mkdir -p "$ROOT/dist"

if command -v x86_64-w64-mingw32-g++ >/dev/null 2>&1; then
   x86_64-w64-mingw32-g++ -std=c++17 -O2 -DUNICODE -D_UNICODE \
      -shared -static -static-libgcc -static-libstdc++ \
      "$SOURCE" -o "$OUTPUT" -lsapi -lole32 -luuid
else
   if [ -n "${ZIG:-}" ]; then
      ZIG_BIN=$ZIG
   elif command -v zig >/dev/null 2>&1; then
      ZIG_BIN=zig
   else
      echo "Install x86_64-w64-mingw32-g++ or Zig, or set ZIG to a Zig executable." >&2
      exit 1
   fi
   "$ZIG_BIN" c++ -target x86_64-windows-gnu -std=c++17 -O2 \
      -DUNICODE -D_UNICODE -shared -static \
      "$SOURCE" -o "$OUTPUT" -lsapi -lole32 -luuid
fi

sha256sum "$OUTPUT" | cut -d' ' -f1 > "$ROOT/dist/vc-narrator-speech.sha256"
echo "Built $OUTPUT"
echo "SHA-256: $(cat "$ROOT/dist/vc-narrator-speech.sha256")"
