#!/usr/bin/env bash
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

repo="${UPDATE_ALL_PLUGIN_REPO:-$HOME/plugins}"
relative="plugins/prompt-optimize/skills/finesse-term"
target="$repo/$relative"
test -f "$repo/plugins/prompt-optimize/.claude-plugin/plugin.json"

set_proxy
proxy_preflight || exit 2
setup_node_path

temp_root="${TMPDIR:-$HOME/.cache/tmp}"
mkdir -p "$temp_root"
temp="$(mktemp -d "$temp_root/finesse-term.XXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
timeout 90 git clone --quiet --depth 1 --branch main https://github.com/mouse-lin/finesse-term.git "$temp/upstream"
skill="$temp/upstream/skills/finesse-term"
test -s "$skill/SKILL.md"
node --check "$skill/scripts/term.mjs"
cp "$temp/upstream/LICENSE" "$skill/LICENSE"
git -C "$temp/upstream" rev-parse HEAD > "$skill/UPSTREAM"
if diff -qr "$skill" "$target" >/dev/null 2>&1; then
  echo "finesse-term 源码已是最新（$(cat "$target/UPSTREAM")）。"
  exit 0
fi
changes="$(git -C "$repo" status --short --untracked-files=no -- "$relative")"
if [ -n "$changes" ]; then
  echo "finesse-term 有未提交的变更，请先处理后再更新。" >&2
  exit 1
fi
mkdir -p "$target"
rsync -a --delete -- "$skill/" "$target/"
echo "finesse-term 源码已同步到 $target（$(cat "$target/UPSTREAM")）。"
