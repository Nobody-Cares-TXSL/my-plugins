#!/usr/bin/env bash
# update-pi.sh — 更新 pi（pi coding agent，自更新）
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

set_proxy
# `pi update` 内部会 spawn npm；npm 是 nvm 管理的，必须把对应 node bin 补进 PATH
setup_node_path
export PATH="$HOME/.local/bin:$PATH"

echo "--- Updating pi ---"
if ! command -v pi >/dev/null 2>&1; then
  echo "  pi 未安装，跳过"
  exit 0
fi
proxy_preflight || exit 2
# 默认目标是 self（只更新 pi 本身）并打印版本；--all 会连带更新已装扩展
timeout 300 pi update 2>&1
echo ""
echo "--- pi update complete ---"
