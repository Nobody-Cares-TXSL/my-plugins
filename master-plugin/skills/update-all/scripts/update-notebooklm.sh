#!/usr/bin/env bash
# update-notebooklm.sh — 更新 notebooklm CLI 并同步 skill
#
# 用法：bash update-notebooklm.sh [--skip-pipx]
#   --skip-pipx  跳过 CLI 升级，只同步 skill。全量编排用：pipx upgrade-all 已覆盖
#                本包，再升一次是重复的网络往返（pipx 不是 no-op，实测 1.7-9.6s）。
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

set_proxy
set_pip_no_proxy
proxy_preflight || echo "  ⚠️  代理未监听，pip 走阿里云直连可能仍可用" >&2

SKIP_PIPX=0
[ "${1:-}" = "--skip-pipx" ] && SKIP_PIPX=1

echo "--- Updating notebooklm ---"
if [ "$SKIP_PIPX" = 1 ]; then
  echo "  CLI: 跳过（pipx 已由全量流程升级）"
else
  timeout 120 pipx upgrade notebooklm-py 2>&1
fi
timeout 120 notebooklm skill install 2>&1
echo ""
echo "--- notebooklm update complete ---"
