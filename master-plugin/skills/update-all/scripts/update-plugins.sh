#!/usr/bin/env bash
# update-plugins.sh — 更新所有已启用的 Claude Code 和 Codex 插件
#
# 市场模式下（多个插件来自同一个 Git 市场）逐个 update 会让每个包各触发一次市场刷新，
# 等于按包数重复拉取远程。这里先按市场分组：每个市场刷新一次，再更新该市场下的包。
#
# 两端命令不同：
#   Claude Code: marketplace update <市场> + plugin update <包>@<市场>
#   Codex:       marketplace upgrade <市场> + plugin add <包>@<市场>（无 update 子命令，重装即更新）
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

set_proxy
proxy_preflight || exit 2

SETTINGS="$HOME/.claude/settings.json"
CODEX_CONFIG="$HOME/.codex/config.toml"

# codex 是 zsh 懒加载函数，脚本（非交互 shell）里调不到。
# 用 env 直接 exec PATH 中的二进制；PATH 里没有 node 时补最新 nvm 版本。
CODEX_BIN="$(command -v codex || true)"
if [ -z "$CODEX_BIN" ]; then
  setup_node_path
  CODEX_BIN="$(command -v codex || true)"
fi
CODEX_RUN=""
[ -n "$CODEX_BIN" ] && CODEX_RUN="env $CODEX_BIN"

echo "--- Updating enabled Claude Code plugins ---"

# 读取已启用插件，按市场分组
# enabledPlugins 的值是布尔状态，只取明确为 true 的；只读键名会把禁用的也更新一遍
# 变量名不用 GROUPS——那是 bash 内置的用户组数组
BY_MARKET=$(python3 -c "
import json
d = json.load(open('$SETTINGS'))
groups = {}
for k, v in d.get('enabledPlugins', {}).items():
    if v is True:
        name, _, market = k.rpartition('@')
        groups.setdefault(market, []).append(name)
for market, names in sorted(groups.items()):
    print(market, ' '.join(sorted(names)))
")

failed_markets=()
failed_plugins=0
updated=0
current=0

# 没装 Claude Code CLI 时跳过 Claude 段：否则每个市场都会报「刷新失败」，
# 把「客户端不存在」误报成「市场坏了」，噪音掩盖真实失败
CLAUDE_BIN="$(command -v claude || true)"

while read -r market plugins; do
  [ -n "$market" ] || continue
  current=$((current + 1))
  echo ">>> [$current] 市场 $market：${plugins// /, }"

  # 先刷新市场目录。刷新失败时该市场的版本号不可信，跳过更新而不是把
  # "拉不到"当成"已是最新"——后者会让用户以为都更新成功了。
  if [ -z "$CLAUDE_BIN" ]; then
    echo "  ⚠️ 未找到 claude 命令，跳过 Claude Code 侧插件更新"
    continue
  fi
  if ! out=$(timeout 180 claude plugin marketplace update "$market" 2>&1); then
    echo "  ⚠️ 市场 $market 刷新失败，跳过该市场的更新"
    echo "$out" | sed 's/^/     /' | tail -5
    failed_markets+=("$market")
    echo ""
    continue
  fi

  for plugin in $plugins; do
    if out=$(timeout 180 claude plugin update "$plugin@$market" 2>&1); then
      echo "$out" | grep -E 'updated from|already at the latest' | sed 's/^/  /' || true
      updated=$((updated + 1))
    else
      echo "  ✗ $plugin@$market 更新失败"
      echo "$out" | sed 's/^/     /' | tail -3
      failed_plugins=$((failed_plugins + 1))
    fi
  done
  echo ""
done <<< "$BY_MARKET"

# ---------- Codex 侧 ----------
# Codex 的启用状态在 config.toml 的 [plugins."<包>@<市场>"] 段里。
# 只更新已启用的；codex plugin 没有 update 子命令，用 add 重装达到更新效果。
CODEX_MARKETS=$(python3 -c "
import re
try:
    s = open('$CODEX_CONFIG', encoding='utf-8').read()
except OSError:
    raise SystemExit(0)
groups = {}
for m in re.finditer(r'\[plugins\.\"([^\"]+)\"\](.*?)(?=\n\[|\Z)', s, re.S):
    name, _, market = m.group(1).rpartition('@')
    if re.search(r'enabled\s*=\s*true', m.group(2)):
        groups.setdefault(market, []).append(name)
for market, names in sorted(groups.items()):
    print(market, ' '.join(sorted(names)))
")

if [ -z "$CODEX_MARKETS" ] || [ -z "$CODEX_RUN" ]; then
  echo ""
  echo "--- No enabled Codex plugins ---"
else
  echo ""
  echo "--- Updating enabled Codex plugins ---"
  while read -r market plugins; do
    [ -n "$market" ] || continue
    echo ">>> 市场 $market：${plugins// /, }"

    # 只有 Git 源的市场需要刷新目录。内置市场（openai-bundled 等）是本地源，
    # upgrade 对它们必然报 "not configured as a Git marketplace"，不算失败。
    source_type=$(python3 -c "import re
s = open('$CODEX_CONFIG', encoding='utf-8').read()
m = re.search(r'\[marketplaces\.${market//./\\.}\](.*?)(?=\n\[|\Z)', s, re.S)
print('local' if m and re.search(r'source_type\s*=\s*\"local\"', m.group(1)) else 'git')
" 2>/dev/null || echo "git")

    if [ "$source_type" = "git" ]; then
      if ! out=$(timeout 180 $CODEX_RUN plugin marketplace upgrade "$market" 2>&1); then
        echo "  ⚠️ 市场 $market 刷新失败，跳过该市场的更新"
        echo "$out" | sed 's/^/     /' | tail -3
        failed_markets+=("codex:$market")
        echo ""
        continue
      fi
    fi

    for plugin in $plugins; do
      if out=$(timeout 180 $CODEX_RUN plugin add "$plugin@$market" 2>&1); then
        echo "$out" | grep -E 'Installed plugin root|already installed' | sed 's/^/  /' || true
        updated=$((updated + 1))
      else
        echo "  ✗ $plugin@$market 更新失败"
        echo "$out" | sed 's/^/     /' | tail -3
        failed_plugins=$((failed_plugins + 1))
      fi
    done
    echo ""
  done <<< "$CODEX_MARKETS"
fi

echo "--- Plugin update complete: $updated 个插件已处理 ---"
if [ ${#failed_markets[@]} -gt 0 ]; then
  echo "⚠️ ${#failed_markets[@]} 个市场刷新失败（更新已跳过）：${failed_markets[*]}"
  echo "   这些市场的版本号可能已过期，需要时手动执行对应的 marketplace update/upgrade"
fi
if [ "$failed_plugins" -gt 0 ]; then
  echo "✗ $failed_plugins 个插件更新失败" >&2
fi
# 部分失败也要让调用方知道：全部成功才 exit 0
if [ ${#failed_markets[@]} -gt 0 ] || [ "$failed_plugins" -gt 0 ]; then
  exit 1
fi
