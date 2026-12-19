#!/usr/bin/env bash
# update-all.sh — 全量更新编排：并发跑各组件，前后快照，固定退出码
#
# 用法：bash update-all.sh
#
# 为什么有编排脚本而不是让 agent 依次发十几条命令：
#   1. pipx venv 共享（upgrade-all 与 agent-reach/notebooklm 的 pipx upgrade
#      操作同一批 venv），npm cache 共享（npm update 与 npx skills）——
#      这些是硬约束，写在代码里是确定性守卫，写在 SKILL.md 里 agent 会漂移。
#   2. 失败语义固定：0 全成功 / 1 有非关键失败 / 2 关键失败，agent 不必
#      逐步判断「这步失败要不要继续」。
#   3. 一次后台调用，避开十几次前台 600s 超时。
#
# 并发结构（三条 lane，同一时刻最多 3 个网络操作）：
#   Lane A  pipx upgrade-all → agent-reach --skip-pipx → notebooklm --skip-pipx
#            → plugins → opencode → omp → pi          （pipx 三步必须串行）
#   Lane B  npm outdated/update → npx skills            （npm cache 共享，必须串行）
#   Lane C  uv tool upgrade → opendesign                 （动生产服务，独占）
#
# 不在编排里做的：散装二进制（要 AskUserQuestion 人工选）、Obsidian 文档更新
# （是 LLM 行为），两者仍由 agent 接手。
set -uo pipefail   # 不用 -e：单个 job 失败不能中断整轮

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/_common.sh"

set_proxy

RUN_ID="${UPDATE_ALL_RUN_ID:-$(date +%Y%m%d-%H%M%S)-$$}"
RUN_DIR="${TMPDIR:-$HOME/.cache/tmp}/update-all-$RUN_ID"
LOG_DIR="$RUN_DIR/logs"
mkdir -p "$LOG_DIR"

# 每个 job 的总兜底超时；内部各命令还有更细的 timeout
JOB_TIMEOUT="${UPDATE_ALL_JOB_TIMEOUT:-1800}"

export UPDATE_ALL_RUN_ID="$RUN_ID"

# 唯一的账本：name / rc / critical / log，一行一个 job。
# lane 在子 shell 里跑，所以结果必须落文件而不是变量。
run_job() {
  local name="$1" critical="$2"; shift 2
  local log="$LOG_DIR/$name.log" rc=0
  # 脚本名走环境变量，不占参数位——真实脚本的 $1 是自己的开关（如 --skip-pipx）
  UPDATE_ALL_JOB_NAME="$name" timeout "$JOB_TIMEOUT" "$@" >"$log" 2>&1 || rc=$?
  local mark="OK"
  [ "$rc" -eq 0 ] || mark="FAIL($rc)"
  printf '%s\t%s\t%s\t%s\n' "$name" "$rc" "$critical" "$log" >> "$RUN_DIR/results.tsv"
  echo "  [$mark] $name"
  return "$rc"
}

# 关键 job：失败即整体 exit 2
run_critical() { local name="$1"; shift; run_job "$name" 1 "$@"; }
# 非关键 job：失败只记录，整体 exit 1
run_optional() { local name="$1"; shift; run_job "$name" 0 "$@"; }

echo "=== 全量更新编排 (run $RUN_ID) ==="
echo "日志目录：$LOG_DIR"
echo ""

# 代理预检：不通就别开始逐个超时
if ! proxy_preflight; then
  echo "✗ 代理未监听，全量更新中止" >&2
  exit 2
fi

# 前置快照：失败就不启动任何 lane
if ! run_critical snapshot-before bash "$SCRIPT_DIR/snapshot.sh" before; then
  echo "✗ 前置快照失败，中止" >&2
  exit 2
fi

# ---------- Lane A：pipx 系 + 插件 + 各 CLI ----------
lane_a() {
  # pipx 三步必须串行：upgrade-all 与两个单包 upgrade 操作同一批 venv
  run_optional pipx       bash "$SCRIPT_DIR/update-pipx.sh"
  run_optional reach      bash "$SCRIPT_DIR/update-agent-reach.sh" --skip-pipx
  run_optional notebook   bash "$SCRIPT_DIR/update-notebooklm.sh" --skip-pipx
  run_optional plugins    bash "$SCRIPT_DIR/update-plugins.sh"
  run_optional opencode   bash "$SCRIPT_DIR/update-opencode.sh"
  run_optional omp        bash "$SCRIPT_DIR/update-omp.sh"
  run_optional pi         bash "$SCRIPT_DIR/update-pi.sh"
}

# ---------- Lane B：npm 系 ----------
lane_b() {
  # npm 与 npx skills 共用 npm cache，必须串行
  run_optional npm    bash "$SCRIPT_DIR/update-npm.sh"
  run_optional skills bash "$SCRIPT_DIR/update-agent-skills.sh"
}

# ---------- Lane C：uv + OpenDesign ----------
lane_c() {
  # 不加内层 timeout：laya 依赖 torch/cuda ~2.5GB，600s 会误杀；由外层 JOB_TIMEOUT 兜底
  run_optional uv uv tool upgrade --all
  run_critical opendesign bash "$SCRIPT_DIR/update-opendesign.sh"
}

lane_a &
p1=$!
lane_b &
p2=$!
lane_c &
p3=$!
wait "$p1" "$p2" "$p3"

# 共享工具（npm/pnpm/corepack/@openai/codex）放到这里更新：
# lane A 用 codex、lane C 用 pnpm 构建 OpenDesign，更新中替换二进制会互相干扰。
# 现在三条 lane 都已结束，无竞态。只查这几个包约 1 秒，不会重跑全量 outdated。
run_optional npm-shared bash "$SCRIPT_DIR/update-npm.sh" --shared

# 后置快照
run_critical snapshot-after bash "$SCRIPT_DIR/snapshot.sh" after

# ---------- 摘要 ----------
echo ""
echo "=== 结果 ==="
if [ -f "$RUN_DIR/results.tsv" ]; then
  while IFS=$'\t' read -r name rc critical log; do
    [ "$rc" = 0 ] && echo "  ✅ $name" || echo "  ✗ $name (rc=$rc)  $log"
  done < "$RUN_DIR/results.tsv"
fi

# 用本次 run id 拼路径，不用 `ls -t` 找最新——并发跑两次全量时那会取到别人的快照
SNAP_DIR="${TMPDIR:-$HOME/.cache/tmp}"
SNAP_BEFORE="$SNAP_DIR/update-all-snapshot-before-$RUN_ID.txt"
SNAP_AFTER="$SNAP_DIR/update-all-snapshot-after-$RUN_ID.txt"
echo ""
echo "SNAPSHOT_BEFORE=$SNAP_BEFORE"
echo "SNAPSHOT_AFTER=$SNAP_AFTER"
echo "RUN_DIR=$RUN_DIR"

critical_failed=$(awk -F'\t' '$2 != 0 && $3 == 1 {print $1}' "$RUN_DIR/results.tsv" 2>/dev/null | tr '\n' ' ')
if [ -n "$critical_failed" ]; then
  echo ""
  echo "✗ 关键步骤失败（代理 / 快照 / OpenDesign）：$critical_failed" >&2
  echo "   不要更新文档，先看日志" >&2
  exit 2
fi
failed_jobs=$(awk -F'\t' '$2 != 0 && $3 == 0 {print $1}' "$RUN_DIR/results.tsv" 2>/dev/null | tr '\n' ' ')
if [ -n "$failed_jobs" ]; then
  echo ""
  echo "⚠️ 非关键步骤失败：$failed_jobs" >&2
  echo "   这些组件未更新；其余组件的文档可以更新" >&2
  exit 1
fi

echo ""
echo "--- 全量更新完成 ---"
exit 0
