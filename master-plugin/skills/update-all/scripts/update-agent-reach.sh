#!/usr/bin/env bash
# update-agent-reach.sh — 更新 agent-reach CLI 并刷新 skill
#
# 用法：bash update-agent-reach.sh [--skip-pipx]
#   --skip-pipx  跳过 CLI 升级，只刷 skill。全量编排用：pipx upgrade-all 已覆盖
#                本包，再升一次是重复的网络往返（pipx 不是 no-op，实测 7.6s）。
#                单组件模式不加该参数，保持原有的「连 CLI 一起升」行为。
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

set_proxy
set_pip_no_proxy
proxy_preflight || echo "  ⚠️  代理未监听，pip 走阿里云直连可能仍可用" >&2

SKIP_PIPX=0
[ "${1:-}" = "--skip-pipx" ] && SKIP_PIPX=1

# 更新 CLI
if [ "$SKIP_PIPX" = 1 ]; then
  echo "--- agent-reach CLI: 跳过（pipx 已由全量流程升级）---"
else
  echo "--- Updating agent-reach CLI ---"
  timeout 120 pipx upgrade agent-reach 2>&1
  echo ""
fi

# 刷新 skill
# 用上游自己的 place_skill()：它会把 {{VERSION}} 和 {{CHANNEL_TABLE}} 渲染进去，
# 并为各 agent 建链接。手工 git clone + cp 拿到的是未渲染模板（版本号是字面量
# "{{VERSION}}"），这正是此前本地副本坏掉的原因。
# --sync-only 只走 manage.sync()，不会触发 manage.update() 里的 pipx→uv 迁移。
echo "--- Refreshing agent-reach skill ---"
timeout 120 agent-reach update --sync-only 2>&1

echo ""
echo "--- agent-reach update complete ---"
