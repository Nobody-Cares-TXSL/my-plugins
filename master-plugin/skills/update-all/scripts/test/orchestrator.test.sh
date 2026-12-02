#!/usr/bin/env bash
# orchestrator.test.sh — update-all.sh 编排行为测试
#
# 核心用例：
#   1. 三条 lane 的并发顺序正确（pipx 三步串行、npm→skills 串行）
#   2. 同一时刻并发不超过 3
#   3. 退出码语义：0 全成功 / 1 非关键失败 / 2 关键失败
#   4. before 快照最先、after 快照最后
#
# 用法：bash orchestrator.test.sh
set -uo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/update-all.sh"
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/orchtest.XXXXXX")"
trap 'rm -rf "$TMP_ROOT"' EXIT


pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "  ok  $1"; }
bad() { fail=$((fail + 1)); echo "  FAIL $1"; [ -n "${2:-}" ] && echo "       $2"; }

# 搭一个假脚本目录：每个脚本记录自己的起止时刻与并发计数
make_fixture() {
  local dir="$1"
  mkdir -p "$dir"
  local name
  for name in snapshot update-pipx update-agent-reach update-notebooklm update-plugins \
              update-opencode update-omp update-pi update-npm update-agent-skills update-opendesign; do
    # 用引号 heredoc（'STUB'）阻止生成时展开，所有变量都在脚本运行时才取。
    # 脚本名通过 $2 传入（编排调用时带上），避免生成期展开。
    cat > "$dir/$name.sh" <<'STUB'
#!/usr/bin/env bash
NAME="${UPDATE_ALL_JOB_NAME:-unknown}"
if [ "${1:-}" = "before" ] || [ "${1:-}" = "after" ]; then
  echo "$NAME ${1:-} $(date +%s.%N)" >> "$TRACE_LOG"
  exit 0
fi
echo "start $NAME $(date +%s.%N)" >> "$TRACE_LOG"
echo "running $NAME" >> "$CONCURRENCY_LOG"
sleep 0.3
echo "end $NAME $(date +%s.%N)" >> "$TRACE_LOG"
echo "done $NAME" >> "$CONCURRENCY_LOG"
exit $(cat "$FAIL_MARK_DIR/fail-$NAME" 2>/dev/null || echo 0)
STUB
    chmod +x "$dir/$name.sh"
  done
  # uv 没有脚本，编排里直接调 uv tool upgrade
  cat > "$dir/uv" <<'STUB'
#!/usr/bin/env bash
echo "start uv $(date +%s.%N)" >> "$TRACE_LOG"
sleep 0.3
echo "end uv $(date +%s.%N)" >> "$TRACE_LOG"
exit ${FAIL_uv:-0}
STUB
  chmod +x "$dir/uv"
}

run_orchestrator() {
  local dir="$1" home="$2" fail_job="${3:-}"
  local trace="$home/trace.log" conc="$home/conc.log"
  : > "$trace"; : > "$conc"
  # 失败标记放在本次运行的独立目录里：并发跑两个测试进程时不能共用
  FAIL_MARK_DIR="$home/fail-marks"
  mkdir -p "$FAIL_MARK_DIR"
  rm -f "$FAIL_MARK_DIR"/fail-*
  # 失败标记要在清理之后写
  [ -n "$fail_job" ] && echo 1 > "$FAIL_MARK_DIR/fail-$fail_job"
  # 用 PATH 里的假脚本替换真脚本：把 SCRIPT_DIR 指向 fixture
  # 编排脚本用的是自己的目录，所以这里复制一份编排到 fixture 里
  cp "$SCRIPT" "$dir/update-all.sh"
  # _common.sh 也要在
  cp "$(dirname "$SCRIPT")/_common.sh" "$dir/_common.sh"
  TRACE_LOG="$trace" CONCURRENCY_LOG="$conc" FAIL_MARK_DIR="$FAIL_MARK_DIR" \
    UPDATE_ALL_SKIP_PROXY_CHECK=1 HOME="$home" PATH="$dir:$PATH" \
    timeout 120 bash "$dir/update-all.sh" 2>&1
  return $?
}

# ---------- 1-4. 全成功场景（跑一次编排，断言 5 个性质） ----------
# 这 5 条断言都基于同一份全成功运行结果，合并后只跑一次编排，
# 整套测试从 ~17s 降到 ~6s。失败场景（rc=1/2、快照中止）各自独立。
test_happy_path() {
  local home="$TMP_ROOT/h1"; mkdir -p "$home"
  local dir="$home/scripts"; make_fixture "$dir"
  local out
  out=$(run_orchestrator "$dir" "$home" 2>&1)
  local rc=$?
  local trace="$home/trace.log"

  # 1. before 最先、after 最后
  local first last
  first=$(head -1 "$trace" | awk '{print $2}')
  last=$(tail -1 "$trace" | awk '{print $2}')
  if [ "$first" = "before" ] && [ "$last" = "after" ]; then
    ok "before 快照最先、after 快照最后"
  else
    bad "before 快照最先、after 快照最后" "first=$first last=$last"
  fi

  # 2. pipx 三步串行、npm→skills 串行
  local pipx_end reach_start npm_end skills_start
  pipx_end=$(grep -E '^end pipx ' "$trace" | head -1 | awk '{print $3}')
  reach_start=$(grep -E '^start reach ' "$trace" | head -1 | awk '{print $3}')
  npm_end=$(grep -E '^end npm ' "$trace" | head -1 | awk '{print $3}')
  skills_start=$(grep -E '^start skills ' "$trace" | head -1 | awk '{print $3}')
  if [ -n "$pipx_end" ] && [ -n "$reach_start" ] \
     && awk "BEGIN{exit !($pipx_end <= $reach_start)}" \
     && [ -n "$npm_end" ] && [ -n "$skills_start" ] \
     && awk "BEGIN{exit !($npm_end <= $skills_start)}"; then
    ok "pipx 三步串行、npm→skills 串行"
  else
    bad "pipx 三步串行、npm→skills 串行" "pipx_end=$pipx_end reach_start=$reach_start npm_end=$npm_end skills_start=$skills_start"
  fi

  # 3. 并发不超过 3
  local max
  max=$(awk '/^running /{c++; if(c>m)m=c} /^done /{c--} END{print m+0}' "$home/conc.log")
  if [ "$max" -le 3 ] && [ "$max" -ge 2 ]; then
    ok "同一时刻并发不超过 3（实测峰值 $max）"
  else
    bad "同一时刻并发不超过 3" "峰值 $max（期望 2-3）"
  fi

  # 4. 退出码 0
  if [ "$rc" -eq 0 ]; then
    ok "全部成功时退出码 0"
  else
    bad "全部成功时退出码 0" "rc=$rc"
  fi

  # 5. 打印快照路径
  if grep -q 'SNAPSHOT_BEFORE=' <<<"$out" && grep -q 'SNAPSHOT_AFTER=' <<<"$out"; then
    ok "输出 SNAPSHOT_BEFORE / SNAPSHOT_AFTER 路径"
  else
    bad "输出 SNAPSHOT_BEFORE / SNAPSHOT_AFTER 路径" "输出里没有快照路径"
  fi
}

# ---------- 5. 退出码：非关键失败 = 1 ----------
test_exit_one_on_optional_failure() {
  local name="非关键步骤失败时退出码 1"
  local home="$TMP_ROOT/h5"; mkdir -p "$home"
  local dir="$home/scripts"; make_fixture "$dir"
  local out
  out=$(run_orchestrator "$dir" "$home" omp 2>&1)
  local rc=$?
  if [ "$rc" -eq 1 ]; then
    ok "$name"
  else
    bad "$name" "rc=$rc（期望 1）"
  fi
}

# ---------- 6. 退出码：关键失败 = 2 ----------
test_exit_two_on_critical_failure() {
  local name="关键步骤失败时退出码 2"
  local home="$TMP_ROOT/h6"; mkdir -p "$home"
  local dir="$home/scripts"; make_fixture "$dir"
  run_orchestrator "$dir" "$home" opendesign >/dev/null 2>&1
  local rc=$?
  if [ "$rc" -eq 2 ]; then
    ok "$name"
  else
    bad "$name" "rc=$rc（期望 2）"
  fi
}

# ---------- 7. 前置快照失败时不启动 lane ----------
test_abort_on_snapshot_failure() {
  local name="前置快照失败时不启动任何组件"
  local home="$TMP_ROOT/h7"; mkdir -p "$home"
  local dir="$home/scripts"; make_fixture "$dir"
  # 让 snapshot before 失败
  cat > "$dir/snapshot.sh" <<'STUB'
#!/usr/bin/env bash
if [ "${1:-}" = "before" ]; then echo "boom" >&2; exit 3; fi
exit 0
STUB
  chmod +x "$dir/snapshot.sh"
  run_orchestrator "$dir" "$home" >/dev/null 2>&1
  local rc=$?
  local started
  started=$(grep -c '^start ' "$home/trace.log" 2>/dev/null | head -1); started=${started:-0}
  if [ "$rc" -eq 2 ] && [ "$started" -eq 0 ]; then
    ok "$name"
  else
    bad "$name" "rc=$rc 启动了 $started 个组件（期望 0）"
  fi
}

echo "--- 编排脚本测试 ---"
test_happy_path
test_exit_one_on_optional_failure
test_exit_two_on_critical_failure
test_abort_on_snapshot_failure

echo ""
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
