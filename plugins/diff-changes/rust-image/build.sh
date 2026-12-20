#!/bin/sh
# Explicit build only. Never run by the plugin. Use a destination outside the
# reviewed project. Existing installations are never overwritten.
set -eu
test "$(uname -s)" = Linux || { echo 'Linux libpng16 only' >&2; exit 1; }
: "${1:?Usage: sh build.sh /absolute/trusted-directory/png-renderer}"
case "$1" in /*/png-renderer) ;; *) echo 'Need an absolute destination ending in /png-renderer' >&2; exit 2;; esac
d=$(dirname "$1")
test -d "$d" || { echo "Create the trusted destination directory first" >&2; exit 2; }
base=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
tmp=$(mktemp "$d/.changes-renderer.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
"${RUSTC:-rustc}" --edition=2021 -C opt-level=3 -C strip=symbols -C panic=abort -C link-arg=-l:libpng16.so.16 "$base/renderer.rs" -o "$tmp"
chmod 0755 "$tmp"
ln -T -- "$tmp" "$1"
