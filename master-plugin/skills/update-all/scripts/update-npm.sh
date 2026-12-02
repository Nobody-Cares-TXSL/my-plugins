#!/usr/bin/env bash
# update-npm.sh — 更新 npm 全局包（全量更新，但跨大版本的不动）
#
# 用法：
#   update-npm.sh            更新普通全局包
#   update-npm.sh --shared   只更新共享工具（npm/pnpm/corepack/@openai/codex）
#
# 为什么分两趟：共享工具在编排时正被其他 lane 使用（pnpm 用于 OpenDesign 构建、
# codex 用于更新插件），更新中替换二进制会互相干扰。编排让普通包在 lane B 跑，
# 共享工具等所有 lane 结束后再跑。
#
# 不用 `npm update -g`：它会重算整棵依赖树（实测空跑 5 分钟、有更新时 11 分钟），
# 且无法排除特定包。这里只对有更新的包逐个安装。
set -euo pipefail

. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

setup_node_path
set_proxy
proxy_preflight || exit 2

# 共享工具：只在 --shared 模式下更新
SHARED_LIST="npm pnpm corepack @openai/codex"
SHARED_TOOLS=" $SHARED_LIST "

MODE=normal
[ "${1:-}" = "--shared" ] && MODE=shared

NPM_ROOT="$(npm root -g)"

# npm 11 起 install scripts 默认被沙箱拦截（allow-scripts），postinstall 不再自动执行。
# 下列包依赖 postinstall/install：pnpm/bun/corepack 生成 shim，
# better-sqlite3/koffi/node-pty 编译原生模块。不放行会留下"包在但不可用"的中间态。
ALLOW_SCRIPTS="pnpm,corepack,bun,core-js,better-sqlite3,@deepseek-ai/dsh-subprocess-local,koffi,node-pty,@google/genai,protobufjs"
npm_major=$(npm --version 2>/dev/null | cut -d. -f1)
case "$npm_major" in
  ''|*[!0-9]*) npm_major=0 ;;
esac
# 空数组在 set -u 下按 0 个参数展开，两句调用点共享同一份条件
NPM_ALLOW=()
if [ "$npm_major" -ge 11 ]; then
  NPM_ALLOW=(--allow-scripts="$ALLOW_SCRIPTS")
fi

# 版本比较键：major>0 用 major，0.x 用 "0.minor"。
# 0.x 的 minor 变更即破坏性，与 major 同等对待（与仓库既有约定一致）。
version_key() {
  local ver="$1" ma mi
  IFS=. read -r ma mi _ <<< "$ver"
  case "$ma" in ''|*[!0-9]*) return 1 ;; esac
  if [ "$ma" = 0 ]; then echo "0.$mi"; else echo "$ma"; fi
}

# 已安装版本（读 package.json，避免为每个包起一次 npm 进程）
installed_version() {
  sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$NPM_ROOT/$1/package.json" 2>/dev/null | head -1
}

# 记录更新前各大版本：后面「钉回」要和它比，而不是和当前版本比（那样恒真）
declare -A BEFORE_KEY=()
for tool in $SHARED_LIST; do
  v=$(installed_version "$tool" || true)
  [ -n "$v" ] && BEFORE_KEY[$tool]="$(version_key "$v" || true)"
done

echo "--- Updating npm global packages ($MODE) ---"

# 有更新时 npm outdated 也返回 1，所以先看输出，再看退出码；三种结果分开
rc=0
rc_update=0
updated=0
skipped_major=()

if [ "$MODE" = shared ]; then
  # 只查指定的几个包，约 1 秒（全量 outdated 要 47 秒）
  # shellcheck disable=SC2086
  outdated=$(timeout 120 npm outdated -g $SHARED_LIST 2>/dev/null) || rc=$?
else
  outdated=$(timeout 120 npm outdated -g 2>/dev/null) || rc=$?
fi

if [ -n "$outdated" ]; then
  echo "$outdated" | sed 's/^/  /'
  if [ "${#NPM_ALLOW[@]}" -gt 0 ]; then
    echo "  npm $npm_major：显式放行已知包的 install scripts"
  fi

  # 表格列：Package Current Wanted Latest Location Depended-by
  while read -r pkg cur wanted latest; do
    [ -n "$pkg" ] || continue

    # 普通模式跳过共享工具，共享模式只处理共享工具
    case "$SHARED_TOOLS" in *" $pkg "*) is_shared=1 ;; *) is_shared=0 ;; esac
    if [ "$MODE" = shared ] && [ "$is_shared" = 0 ]; then continue; fi
    if [ "$MODE" = normal ] && [ "$is_shared" = 1 ]; then continue; fi

    [ -n "$latest" ] || { echo "  ⚠️  $pkg 查不到最新版，跳过"; continue; }

    # 目标版本：优先 Latest；Latest 跨大版本时退到 Wanted（同大版本内的最高版）；
    # 两者都跨才跳过。这样「全量更新」不会因为 Latest 跨版本而白白停在旧版。
    target="$latest"
    if [ -n "$cur" ] && [ "$cur" != "MISSING" ]; then
      ck=$(version_key "$cur") || ck=""
      lk=$(version_key "$latest") || lk=""
      if [ -n "$ck" ] && [ -n "$lk" ] && [ "$ck" != "$lk" ]; then
        wk=""
        if [ -n "$wanted" ]; then wk=$(version_key "$wanted") || wk=""; fi
        if [ -n "$wk" ] && [ "$wk" = "$ck" ]; then
          echo "  ⏭  $pkg $cur → $latest 跨大版本，改升同版本内的 $wanted"
          target="$wanted"
        else
          echo "  ⏭  $pkg $cur → $latest 跨大版本，跳过"
          skipped_major+=("$pkg($cur→$latest)")
          continue
        fi
      fi
    fi

    echo "  ⬆  $pkg → $target"
    local_out=""
    # 失败不中断：继续装下一个包，最后统一以非零退出码报告
    if local_out=$(timeout 300 npm install -g "$pkg@$target" "${NPM_ALLOW[@]}" 2>&1); then
      printf '%s\n' "$local_out" | tail -2 | sed 's/^/     /'
      updated=$((updated + 1))
    else
      printf '%s\n' "$local_out" | tail -5 | sed 's/^/     /'
      echo "  ⚠️  $pkg 更新失败，继续处理其余包"
      rc_update=1
    fi
  done <<< "$(printf '%s\n' "$outdated" | awk 'NR > 1 { print $1, $2, $3, $4 }')"

  echo "  ✅ 共更新 $updated 个包"
  if [ ${#skipped_major[@]} -gt 0 ]; then
    echo "  ⏭  跨大版本跳过 ${#skipped_major[@]} 个：${skipped_major[*]}"
  fi
elif [ "$rc" -eq 0 ]; then
  echo "  ✅ 全部已是最新，跳过安装"
else
  echo "  ⚠️  npm outdated 检查失败（退出码 $rc），未执行更新，请检查网络后重试"
  rc_update=1
fi
echo ""

# 安全网：确认共享工具没有被依赖升级带上大版本。
# 必须比对「更新前」记下的 key，不能拿当前版本和自己比（那样恒真，永远发现不了变化）。
echo "--- 确认开发工具链大版本 ---"
for tool in $SHARED_LIST; do
  before="${BEFORE_KEY[$tool]:-}"
  [ -n "$before" ] || continue
  cur=$(installed_version "$tool")
  [ -n "$cur" ] || continue
  now=$(version_key "$cur") || continue
  if [ "$now" = "$before" ]; then
    echo "  ✅ $tool $cur"
  else
    echo "  ⚠️  $tool $cur 跨出原大版本，钉回 $before.x"
    timeout 300 npm install -g "$tool@^$before" "${NPM_ALLOW[@]}" 2>&1 | tail -3
  fi
done

echo ""
echo "--- npm update complete ($MODE) ---"
# 更新/检查失败要让调用方知道：编排脚本按退出码决定是否算成功
[ "$rc_update" -eq 0 ] || exit 1
