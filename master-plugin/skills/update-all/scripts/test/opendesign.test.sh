#!/usr/bin/env bash
# opendesign.test.sh — update-opendesign.sh 重跑安全测试
#
# 核心用例：构建失败时旧服务已停、仓库已 pull 到新提交。重跑时若重新探测
# 「当前是否在跑」，会得到 was_running=0 → 走「仅构建不启动」分支，
# 生产服务永远不恢复，必须人工 tmux 起。
# 修法是状态文件跨重跑保持「本次更新前是否在运行」。
#
# 用法：bash opendesign.test.sh
set -uo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/update-opendesign.sh"
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/odtest.XXXXXX")"
trap 'rm -rf "$TMP_ROOT"' EXIT

pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "  ok  $1"; }
bad() { fail=$((fail + 1)); echo "  FAIL $1"; [ -n "${2:-}" ] && echo "       $2"; }

# 搭一个假环境：临时 git 仓库 + 假的 tmux/ss/pgrep/curl/pnpm/git
# BUILD_FAIL=1 时 pnpm build 失败，模拟构建中断
make_fixture() {
  local home="$1"
  local repo="$home/open-design"
  mkdir -p "$home/bin" "$repo/apps/daemon/dist" "$repo/apps/web/out"

  # 假 git 仓库：有上游、有提交、pull 不改内容
  git -C "$repo" init -q -b main </dev/null 2>/dev/null
  git -C "$repo" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init 2>/dev/null
  git -C "$repo" remote add origin "$repo" 2>/dev/null
  git -C "$repo" push -q origin main </dev/null 2>/dev/null
  git -C "$repo" branch --set-upstream-to=origin/main main >/dev/null 2>&1
  touch "$repo/apps/daemon/dist/cli.js" "$repo/apps/web/out/index.html"
  # 构建产物必须已提交，否则 git status 视为工作区脏，安全闸门会拦下（那是对的）
  git -C "$repo" add -A </dev/null 2>/dev/null
  git -C "$repo" -c user.email=t@t -c user.name=t commit -q -m "artifacts" </dev/null 2>/dev/null

  # 假 pnpm：build 失败时 exit 1
  cat > "$home/bin/pnpm" <<'STUB'
#!/usr/bin/env bash
if [ "${BUILD_FAIL:-0}" = 1 ] && [[ "$*" == *build* ]]; then
  echo "build failed" >&2
  exit 1
fi
exit 0
STUB
  # 假 tmux：has-session 恒真（服务在跑），new-session 记录到文件
  cat > "$home/bin/tmux" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  has-session) exit 0 ;;
  new-session) echo "new-session" >> "$TMUX_LOG"; [ -n "$STARTED_MARKER" ] && : > "$STARTED_MARKER"; exit 0 ;;
  send-keys) exit 0 ;;
  kill-session) [ -n "$STOPPED_MARKER" ] && : > "$STOPPED_MARKER"; exit 0 ;;
esac
exit 0
STUB
  # 假 ss：端口在跑，但服务被停后（tmux kill-session 写过标记）就不占用了
  cat > "$home/bin/ss" <<'STUB'
#!/usr/bin/env bash
[ -f "$STOPPED_MARKER" ] && exit 0
echo "LISTEN 0 128 0.0.0.0:7456 0.0.0.0:*"
STUB
  # 假 pgrep：有进程
  cat > "$home/bin/pgrep" <<'STUB'
#!/usr/bin/env bash
echo "1234"
STUB
  # 假 curl：tmux new-session 之后健康检查才通过（服务真的起来了）
  cat > "$home/bin/curl" <<'STUB'
#!/usr/bin/env bash
[ -f "$STARTED_MARKER" ] || exit 1
if [[ "$*" == *"/api/health"* ]]; then echo "ok"; exit 0; fi
if [[ "$*" == *"%{http_code}"* ]]; then echo 200; exit 0; fi
exit 0
STUB
  chmod +x "$home"/bin/*
  # setup_node_path 会把 $HOME/.nvm/versions/node/*/bin 前置到 PATH。
  # fixture 把 HOME 指到临时目录，并在其中放一份假的 nvm bin，
  # 这样脚本里的 `env pnpm` 命中的是 fake 而不是真的 pnpm。
  mkdir -p "$home/.nvm/versions/node/v24.14.0/bin"
  cp "$home/bin/pnpm" "$home/.nvm/versions/node/v24.14.0/bin/pnpm"
  chmod +x "$home/.nvm/versions/node/v24.14.0/bin/pnpm"
  FIXTURE_REPO="$repo"
}

# ---------- 1. 构建失败后重跑，服务应被恢复 ----------

test_rerun_restores_service() {
  local name="构建失败后重跑会恢复服务（状态文件跨重跑保持 was_running）"
  local home="$TMP_ROOT/h1"
  mkdir -p "$home"
  local repo
  make_fixture "$home"
  repo="$FIXTURE_REPO"
  local log="$home/tmux.log"
  : > "$log"
  local state="$home/update-all-opendesign.state"
  local stopped="$home/stopped.marker"
  local started="$home/started.marker"

  # 第一轮：构建失败
  BUILD_FAIL=1 HOME="$home" TMUX_LOG="$log" STOPPED_MARKER="$stopped" STARTED_MARKER="$started" PATH="$home/bin:$PATH" \
    OPENDESIGN_REPO="$repo" OPENDESIGN_PORT=7456 OPENDESIGN_TMUX_SESSION=prod \
    TMPDIR="$home" timeout 60 bash "$SCRIPT" >/dev/null 2>&1
  local rc1=$?

  # 状态文件应存在且记录 was_running=1
  # 状态文件只在「原本在跑」时创建，存在即表示 was_running=1
  if [ -f "$state" ]; then
    ok "$name（状态文件已创建，表示 was_running=1）"
  else
    bad "$name" "构建失败后状态文件不存在（第一轮 rc=$rc1）"
    return
  fi

  # 第二轮：构建成功，必须启动服务
  local out2
  out2=$(BUILD_FAIL=0 HOME="$home" TMUX_LOG="$log" STOPPED_MARKER="$stopped" STARTED_MARKER="$started" PATH="$home/bin:$PATH" \
    OPENDESIGN_REPO="$repo" OPENDESIGN_PORT=7456 OPENDESIGN_TMUX_SESSION=prod \
    TMPDIR="$home" timeout 60 bash "$SCRIPT" 2>&1)
  if grep -q 'new-session' "$log"; then
    ok "重跑后服务被启动（tmux new-session 被调用）"
  else
    bad "重跑后服务被启动（tmux new-session 被调用）" "tmux 日志: $(cat "$log")"
  fi

  # 成功后状态文件应清理
  if [ ! -f "$state" ]; then
    ok "成功后状态文件被清理"
  else
    bad "成功后状态文件被清理" "文件仍在"
  fi
}

# ---------- 2. 服务原本没跑时不擅自拉起 ----------

test_does_not_start_when_not_running() {
  local name="服务原本未运行时不擅自拉起"
  local home="$TMP_ROOT/h2"
  mkdir -p "$home"
  local repo
  make_fixture "$home"
  repo="$FIXTURE_REPO"
  local log="$home/tmux.log"
  local stopped="$home/stopped.marker"
  local started="$home/started.marker"
  : > "$log"
  # 假 tmux 改成「会话不存在」
  cat > "$home/bin/tmux" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  has-session) exit 1 ;;
  new-session) echo "new-session" >> "$TMUX_LOG"; [ -n "$STARTED_MARKER" ] && : > "$STARTED_MARKER"; exit 0 ;;
esac
exit 0
STUB
  chmod +x "$home/bin/tmux"
  # 假 ss：端口没在跑
  cat > "$home/bin/ss" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
  # 假 pgrep：无进程
  cat > "$home/bin/pgrep" <<'STUB'
#!/usr/bin/env bash
exit 1
STUB
  chmod +x "$home/bin/ss" "$home/bin/pgrep"

  BUILD_FAIL=0 HOME="$home" TMUX_LOG="$log" STOPPED_MARKER="$stopped" STARTED_MARKER="$started" PATH="$home/bin:$PATH" \
    OPENDESIGN_REPO="$repo" OPENDESIGN_PORT=7456 OPENDESIGN_TMUX_SESSION=prod \
    TMPDIR="$home" timeout 60 bash "$SCRIPT" >/dev/null 2>&1
  if ! grep -q 'new-session' "$log"; then
    ok "$name"
  else
    bad "$name" "不该启动却被启动了"
  fi
}

# ---------- 3. 安全闸门不受影响 ----------

test_dirty_worktree_stops() {
  local name="工作区脏时仍停下（不 stash/reset）"
  local home="$TMP_ROOT/h3"
  mkdir -p "$home"
  local repo
  make_fixture "$home"
  repo="$FIXTURE_REPO"
  echo "dirty" > "$repo/untracked.txt"
  local out
  out=$(BUILD_FAIL=0 HOME="$home" TMUX_LOG="$home/tmux.log" PATH="$home/bin:$PATH" \
    OPENDESIGN_REPO="$repo" OPENDESIGN_PORT=7456 OPENDESIGN_TMUX_SESSION=prod \
    TMPDIR="$home" timeout 60 bash "$SCRIPT" 2>&1)
  if grep -q '工作区不干净' <<<"$out"; then
    ok "$name"
  else
    bad "$name" "输出: $(tail -3 <<<"$out")"
  fi
  # 脏工作区时不该写状态文件（文件名是固定的 update-all-opendesign.state）
  if [ ! -f "$home/update-all-opendesign.state" ]; then
    ok "工作区脏时不写状态文件"
  else
    bad "工作区脏时不写状态文件" "文件已写"
  fi
}

echo "--- update-opendesign 测试 ---"
test_rerun_restores_service
test_does_not_start_when_not_running
test_dirty_worktree_stops

echo ""
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
