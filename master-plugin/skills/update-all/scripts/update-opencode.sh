#!/usr/bin/env bash
# update-opencode.sh — 更新 opencode CLI
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

set_proxy

echo "=== 更新 opencode CLI ==="
if command -v opencode &>/dev/null; then
  proxy_preflight || exit 2
  echo "当前版本: $(opencode --version 2>&1 | head -1)"
  timeout 300 opencode upgrade --method curl 2>&1
  echo "更新后版本: $(opencode --version 2>&1 | head -1)"
else
  echo "opencode 未安装，跳过"
fi
