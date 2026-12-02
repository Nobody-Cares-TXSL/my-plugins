#!/usr/bin/env bash
# docs_consistency.test.sh — 文档与实现一致性测试
#
# 这些漂移在历史上反复出现（内部矛盾、失效脚本引用、过时耗时数字），
# 用断言钉住，避免下次又改回去。
#
# 用法：bash docs_consistency.test.sh
set -uo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKILL_DIR="$(cd "$SCRIPTS_DIR/.." && pwd)"
REPO="$(git -C "$SKILL_DIR" rev-parse --show-toplevel 2>/dev/null || echo "")"
S="$SKILL_DIR/SKILL.md"

pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "  ok  $1"; }
bad() { fail=$((fail + 1)); echo "  FAIL $1"; [ -n "${2:-}" ] && echo "       $2"; }

# frontmatter 声明了实际会用到的工具
test_frontmatter_tools() {
  local name="frontmatter 声明了实际用到的工具"
  local fm
  fm=$(sed -n '/^---$/,/^---$/p' "$S" | head -20)
  local missing=""
  for t in Bash Read Edit Write AskUserQuestion TaskCreate TaskUpdate; do
    grep -q "$t" <<<"$fm" || missing="$missing $t"
  done
  if [ -z "$missing" ]; then
    ok "$name"
  else
    bad "$name" "缺:$missing"
  fi
}

# SKILL.md 内部不应同时出现两种关于日期字段的说法
test_no_date_field_contradiction() {
  local name="日期字段说法不矛盾"
  if grep -q '至少更新日期' "$S" && grep -q '不存在.*至少更新日期' "$S"; then
    bad "$name" "同时存在两种说法"
  else
    ok "$name"
  fi
}

# 不该引用已删除的脚本
test_no_deleted_script_refs() {
  local name="不引用已删除的脚本"
  local bads=""
  grep -rn 'update-opencli\.sh' "$SKILL_DIR" "$REPO/master-plugin/skills" 2>/dev/null \
    | grep -v 'test/' | grep -q . && bads="$bads update-opencli.sh"
  if [ -z "$bads" ]; then
    ok "$name"
  else
    bad "$name" "引用了:$bads"
  fi
}

# 实测耗时数字不能是旧的 14s
test_npm_outdated_timing_current() {
  local name="npm outdated 耗时是实测值（~47s）"
  if grep -q '~14s' "$S"; then
    bad "$name" "仍是旧的 ~14s"
  elif grep -q '47' "$SKILL_DIR/references/component-notes.md" 2>/dev/null \
       || grep -q '47' "$S"; then
    ok "$name"
  else
    bad "$name" "没找到实测耗时"
  fi
}

# SKILL.md 不应再保留 UPDATE_BEFORE 变量（快照是落盘文件）
test_no_update_before_var() {
  local name="不再引用不存在的 UPDATE_BEFORE 变量"
  if grep -q 'UPDATE_BEFORE' "$S"; then
    bad "$name" "仍写着 UPDATE_BEFORE"
  else
    ok "$name"
  fi
}

# 编排脚本与文档要对得上：SKILL.md 提到的退出码
test_exit_codes_documented() {
  local name="编排退出码 0/1/2 在文档里有说明"
  local s
  s=$(cat "$SCRIPTS_DIR/update-all.sh")
  local missing=""
  grep -q 'exit 0' <<<"$s" || missing="$missing exit0"
  grep -q 'exit 1' <<<"$s" || missing="$missing exit1"
  grep -q 'exit 2' <<<"$s" || missing="$missing exit2"
  for code in 0 1 2; do
    grep -q "| $code |" "$S" || missing="$missing doc:$code"
  done
  if [ -z "$missing" ]; then
    ok "$name"
  else
    bad "$name" "缺:$missing"
  fi
}

# SKILL.md 里的相对链接都要存在
test_reference_links_exist() {
  local name="SKILL.md 引用的 references 都存在"
  local missing=""
  while IFS= read -r t; do
    [ -f "$SKILL_DIR/$t" ] || missing="$missing $t"
  done < <(grep -oE '\]\(references/[^)]+\)' "$S" | sed 's/^](//; s/)$//')
  if [ -z "$missing" ]; then
    ok "$name"
  else
    bad "$name" "缺:$missing"
  fi
}

# 各脚本都引用了 _common.sh 而不是各自重复设代理
test_scripts_use_common() {
  local name="脚本统一 source _common.sh"
  local missing=""
  for f in "$SCRIPTS_DIR"/*.sh; do
    case "$(basename "$f")" in update-all.sh|_common.sh) continue ;; esac
    grep -q '_common.sh' "$f" || missing="$missing $(basename "$f")"
  done
  if [ -z "$missing" ]; then
    ok "$name"
  else
    bad "$name" "未引用:$missing"
  fi
}

# 脚本里不应再有裸的 http_proxy export（应走 set_proxy）
test_no_duplicate_proxy_setup() {
  local name="代理设置收敛到 _common.sh"
  local n
  # 前缀匹配，覆盖 `${http_proxy:-...}` 这类变体
  n=$(grep -l 'export http_proxy=' "$SCRIPTS_DIR"/*.sh 2>/dev/null | grep -v _common | wc -l)
  if [ "$n" -eq 0 ]; then
    ok "$name"
  else
    bad "$name" "还有 $n 个脚本各自设代理"
  fi
}

echo "--- 文档一致性测试 ---"
test_frontmatter_tools
test_no_date_field_contradiction
test_no_deleted_script_refs
test_npm_outdated_timing_current
test_no_update_before_var
test_exit_codes_documented
test_reference_links_exist
test_scripts_use_common
test_no_duplicate_proxy_setup

echo ""
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
