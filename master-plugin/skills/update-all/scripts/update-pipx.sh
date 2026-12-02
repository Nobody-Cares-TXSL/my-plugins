#!/usr/bin/env bash
# update-pipx.sh — 更新所有 pipx 安装的 CLI
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

set_proxy
set_pip_no_proxy

echo "--- Updating pipx packages ---"
timeout 600 pipx upgrade-all 2>&1
echo ""
echo "--- pipx update complete ---"
