#!/usr/bin/env bash
# update-plugins.sh — 更新所有已启用的 Claude Code 插件
#
# 市场模式下（多个插件来自同一个 Git 市场）逐个 update 会让每个包各触发一次市场刷新，
# 等于按包数重复拉取远程。这里先按市场分组：每个市场刷新一次，再更新该市场下的包。
set -euo pipefail

export http_proxy=http://127.0.0.1:7890
export https_proxy=http://127.0.0.1:7890

SETTINGS="$HOME/.claude/settings.json"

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
updated=0
current=0

while read -r market plugins; do
  [ -n "$market" ] || continue
  current=$((current + 1))
  echo ">>> [$current] 市场 $market：${plugins// /, }"

  # 先刷新市场目录。刷新失败时该市场的版本号不可信，跳过更新而不是把
  # "拉不到"当成"已是最新"——后者会让用户以为都更新成功了。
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
    fi
  done
  echo ""
done <<< "$BY_MARKET"

echo "--- Plugin update complete: $updated 个插件已处理 ---"
if [ ${#failed_markets[@]} -gt 0 ]; then
  echo "⚠️ ${#failed_markets[@]} 个市场刷新失败（更新已跳过）：${failed_markets[*]}"
  echo "   这些市场的版本号可能已过期，需要时手动执行 claude plugin marketplace update <市场>"
fi
