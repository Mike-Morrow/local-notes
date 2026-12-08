#!/bin/bash
# Compiles the small macOS helper that confirms it's you (Touch ID or your login password) before
# the desktop app reveals a secret. Needs Swift (Xcode or the Command Line Tools).
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=electron/native/auth.swift
OUT=electron/native/auth-helper
if [ "$OUT" -nt "$SRC" ]; then exit 0; fi
swiftc -O "$SRC" -o "$OUT"
echo "Built $OUT"
