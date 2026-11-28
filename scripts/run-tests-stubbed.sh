#!/usr/bin/env bash
# Full node:test suite. The headless-capture tests need stubbed native modules, which would clobber real
# installs, so run in a throwaway copy whose node_modules symlinks everything except the stubbed packages.
set -e
SRC="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"
(cd "$SRC" && tar cf - --exclude=./node_modules --exclude=./.git .) | (cd "$T" && tar xf -)
mkdir "$T/node_modules"
SK='^(react-native|expo-location|expo-task-manager|expo-notifications|expo-background-task|expo-media-library|expo-background-fetch|@react-native-async-storage)$'
for p in $(ls "$SRC/node_modules" | grep -v -E "$SK"); do ln -s "$SRC/node_modules/$p" "$T/node_modules/$p"; done
ln -s "$SRC/node_modules/.bin" "$T/node_modules/.bin" 2>/dev/null || true
(cd "$T" && bash scripts/setup-test-stubs.sh >/dev/null && npx tsx --test src/engine/__tests__/*.test.ts)
