#!/usr/bin/env bash
# update_scripts.test.sh — update-all 脚本行为回归测试
#
# 覆盖本次修复的两处：
#   1. enabledPlugins 只取值为 true 的插件（禁用插件不得被更新/误报为 enabled）
#   2. check-hard-updates.sh 下载失败时保留原有同名文件（不能先截断再失败）
#
# 用法：bash update_scripts.test.sh
set -uo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/updtest.XXXXXX")"
trap 'rm -rf "$TMP_ROOT"' EXIT

pass=0 fail=0
ok()   { pass=$((pass + 1)); echo "  ok  $1"; }
bad()  { fail=$((fail + 1)); echo "  FAIL $1"; [ -n "${2:-}" ] && echo "       $2"; }

# ---------- 1. enabledPlugins 布尔过滤 ----------

test_enabled_filter() {
  local name="enabledPlugins 只取 true"
  local home="$TMP_ROOT/home1"
  mkdir -p "$home/.claude"
  cat > "$home/.claude/settings.json" <<'EOF'
{"enabledPlugins":{"on-a@m":true,"off-b@m":false,"on-c@m":true,"weird@m":"yes"}}
EOF
  # 只验证 python 提取逻辑本身（不真跑 claude plugin update）
  local got
  got=$(HOME="$home" python3 -c "
import json
d = json.load(open('$home/.claude/settings.json'))
for k, v in d.get('enabledPlugins', {}).items():
    if v is True:
        print(k)
" | sort | tr '\n' ' ')
  [ "$got" = "on-a@m on-c@m " ] && ok "$name" || bad "$name" "得到: $got"
}

# 校验 update-plugins.sh 里确实用了布尔判断，而不是只读键名
test_script_uses_bool() {
  local name="update-plugins.sh 使用布尔判断"
  if grep -q 'if v is True' "$SCRIPTS_DIR/update-plugins.sh"; then
    ok "$name"
  else
    bad "$name" "未找到 'if v is True'"
  fi
}

test_snapshot_uses_bool() {
  local name="snapshot.sh 使用布尔判断"
  if grep -q 'if v is True' "$SCRIPTS_DIR/snapshot.sh"; then
    ok "$name"
  else
    bad "$name" "未找到 'if v is True'"
  fi
}

# ---------- 1b. 市场模式下按市场分组更新 ----------

# 逐包 update 会让每个包各触发一次市场刷新；市场模式必须先分组。
# 断言"先刷新市场、再更新包"的顺序存在。
test_plugins_groups_by_market() {
  local name="update-plugins.sh 按市场分组刷新"
  local s="$SCRIPTS_DIR/update-plugins.sh"
  if grep -q 'claude plugin marketplace update' "$s" \
     && grep -q 'claude plugin update' "$s" \
     && grep -q "rpartition('@')" "$s"; then
    ok "$name"
  else
    bad "$name" "缺少市场分组或刷新调用"
  fi
}

# 变量名 GROUPS 是 bash 内置的用户组数组，被覆盖后 read 会读到 gid 列表。
test_plugins_avoids_builtin_var() {
  local name="update-plugins.sh 不用内置变量 GROUPS"
  if grep -qE '^\s*GROUPS=' "$SCRIPTS_DIR/update-plugins.sh"; then
    bad "$name" "覆盖了 bash 内置数组 GROUPS"
  else
    ok "$name"
  fi
}

# 刷新失败必须报告，不能当成「已是最新」继续。
test_plugins_reports_refresh_failure() {
  local name="update-plugins.sh 报告市场刷新失败"
  local s="$SCRIPTS_DIR/update-plugins.sh"
  if grep -q '刷新失败' "$s" && grep -q 'failed_markets' "$s"; then
    ok "$name"
  else
    bad "$name" "未报告刷新失败"
  fi
}

# Codex 侧：行为验证——放一个假 codex 到 PATH 前面，脚本必须真的调到它，
# 且调的是 marketplace upgrade + plugin add。只断言字符串存在挡不住"分支被摘掉"。
test_plugins_handles_codex() {
  local name="update-plugins.sh 更新 Codex 侧插件"
  local home="$TMP_ROOT/home7"
  local bin="$home/bin"
  mkdir -p "$bin" "$home/.claude" "$home/.codex"
  # 记录被调用的参数
  cat > "$bin/codex" <<'STUB'
#!/usr/bin/env bash
echo "codex $*" >> "$CODEX_CALL_LOG"
echo "Installed plugin root: /fake"
STUB
  chmod +x "$bin/codex"
  # Claude 侧也要假的，否则会真的去更新
  cat > "$bin/claude" <<'STUB'
#!/usr/bin/env bash
echo "claude $*" >> "$CODEX_CALL_LOG"
echo "✔ already at the latest version (1.0.0)."
STUB
  chmod +x "$bin/claude"
  printf '{"enabledPlugins":{}}\n' > "$home/.claude/settings.json"
  printf '[plugins."demo@fake-mkt"]\nenabled = true\n' > "$home/.codex/config.toml"
  local log="$home/calls.log"
  : > "$log"
  CODEX_CALL_LOG="$log" HOME="$home" PATH="$bin:$PATH" \
    timeout 60 bash "$SCRIPTS_DIR/update-plugins.sh" >/dev/null 2>&1 || true
  if grep -q 'codex plugin marketplace upgrade fake-mkt' "$log" \
     && grep -q 'codex plugin add demo@fake-mkt' "$log"; then
    ok "$name"
  else
    bad "$name" "未调用 codex marketplace upgrade / plugin add，实际调用: $(tr '\n' '|' < "$log")"
  fi
}

# Codex 内置市场是 local 源，upgrade 必然失败——不能算作刷新失败
test_plugins_skips_local_codex_markets() {
  local name="update-plugins.sh 跳过 Codex 本地源市场"
  local s="$SCRIPTS_DIR/update-plugins.sh"
  if grep -q 'source_type' "$s" && grep -q 'source_type.*=.*git' "$s"; then
    ok "$name"
  else
    bad "$name" "未区分 git/local 源"
  fi
}

# codex 是 zsh 懒加载函数，脚本里必须用 env + PATH 注入调用。
# PATH 注入的具体实现已收敛到 _common.sh，两处都要检查。
test_plugins_uses_env_for_codex() {
  local name="update-plugins.sh 用 env 调 codex"
  local s="$SCRIPTS_DIR/update-plugins.sh" c="$SCRIPTS_DIR/_common.sh"
  if grep -q 'CODEX_RUN="env ' "$s" \
     && grep -q 'nvm/versions/node' "$c" \
     && grep -q 'setup_node_path' "$s"; then
    ok "$name"
  else
    bad "$name" "未用 env + PATH 注入"
  fi
}

# ---------- 2. 下载失败保留原文件 ----------

test_download_keeps_existing() {
  local name="下载失败时保留原有文件"
  local home="$TMP_ROOT/home2"
  mkdir -p "$home/下载"
  printf 'ORIGINAL-CONTENT' > "$home/下载/prog.tar.gz"
  # 起一个本地 HTTP 服务返回 404：curl -f 会判定失败，但连接是通的，
  # 这样才能复现"目标已被打开/截断后才失败"的场景（连不上时 curl 不会创建文件）
  local port
  port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
  # serve_forever + 后台超时自杀：curl 可能发多次请求（重试/探测），只 handle 一次会卡住
  timeout 20 python3 - "$port" <<'PY2' &
import http.server, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        # 声明 2MB 却只发 4KB 后断开：curl 会先把已收到的字节写进 -o 目标再报错，
        # 这正是"下载失败却毁掉原文件"的真实形态（404 页面不写盘，测不出来）
        self.send_response(200)
        self.send_header("Content-Length", str(2 * 1024 * 1024))
        self.end_headers()
        self.wfile.write(b"X" * 4096)
        self.wfile.flush()
        self.close_connection = True
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H) as s:
    s.serve_forever()
PY2
  local srv=$!
  sleep 1
  local out
  # 脚本内部会设 http_proxy，本地请求必须走 no_proxy，否则被代理转走
  out=$(HOME="$home" no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost" \
    timeout 30 bash "$SCRIPTS_DIR/check-hard-updates.sh" --download "http://127.0.0.1:$port/prog.tar.gz" "$home/.local/bin/prog" 2>&1 || true)
  kill "$srv" 2>/dev/null || true
  wait "$srv" 2>/dev/null || true
  local content
  content=$(cat "$home/下载/prog.tar.gz" 2>/dev/null)
  if [ "$content" = "ORIGINAL-CONTENT" ]; then
    ok "$name"
  else
    bad "$name" "原文件被改动，现在内容: '$content'"
  fi
  # 临时文件不应残留
  local leftovers
  leftovers=$(find "$home/下载" -name '.prog.tar.gz.*' 2>/dev/null | wc -l)
  if [ "$leftovers" -eq 0 ]; then
    ok "下载失败后无临时文件残留"
  else
    bad "下载失败后无临时文件残留" "残留 $leftovers 个"
  fi
}

# ---------- 3. 只读模式不创建下载目录 ----------

test_discover_is_readonly() {
  local name="discover 模式不创建 ~/下载"
  local home="$TMP_ROOT/home3"
  mkdir -p "$home"
  HOME="$home" bash "$SCRIPTS_DIR/check-hard-updates.sh" >/dev/null 2>&1 || true
  if [ ! -d "$home/下载" ]; then
    ok "$name"
  else
    bad "$name" "discover 创建了 ~/下载"
  fi
}

# ---------- 4. zip 安装命令带 sudo ----------

test_zip_sudo() {
  local name="zip 分支 unzip 带 sudo"
  if grep -q '\${sudo}unzip' "$SCRIPTS_DIR/check-hard-updates.sh"; then
    ok "$name"
  else
    bad "$name" "unzip 前缺少 sudo"
  fi
}

# ---------- 5. npx skills 更新脚本 ----------

# 无 lock 文件时应静默跳过（退出 0），不能报错中断全量流程
test_agent_skills_no_lock() {
  local name="update-agent-skills.sh 无 lock 时跳过"
  local home="$TMP_ROOT/home5"
  mkdir -p "$home"
  local out rc=0
  out=$(HOME="$home" bash "$SCRIPTS_DIR/update-agent-skills.sh" 2>&1) || rc=$?
  if [ "$rc" -eq 0 ] && echo "$out" | grep -q '未安装'; then
    ok "$name"
  else
    bad "$name" "退出码 $rc，输出: $out"
  fi
}

# 必须显式 -g：否则 cwd=$HOME 时 ~/.agents/skills 会被判成 project skills
test_agent_skills_uses_global_flag() {
  local name="update-agent-skills.sh 传 -g"
  if grep -q 'skills@latest update -g' "$SCRIPTS_DIR/update-agent-skills.sh"; then
    ok "$name"
  else
    bad "$name" "未找到 'skills@latest update -g'"
  fi
}

# 并发从源头限制，而不是事后解析输出重试。
# 上游默认 4 路并发（DEFAULT_FETCH_CONCURRENCY），走代理时握手易失败。
test_agent_skills_limits_concurrency() {
  local name="update-agent-skills.sh 限制并发数"
  if grep -q 'SKILLS_CLONE_CONCURRENCY' "$SCRIPTS_DIR/update-agent-skills.sh"; then
    ok "$name"
  else
    bad "$name" "未设置 SKILLS_CLONE_CONCURRENCY"
  fi
}

# 首轮失败时整轮重跑一次（降为单路并发），不解析输出定位具体技能
test_agent_skills_reruns_on_failure() {
  local name="首轮失败后降并发重跑"
  local s="$SCRIPTS_DIR/update-agent-skills.sh"
  # 降并发通过函数传参实现（_run_skills_update 1），不写成环境变量字面量
  if grep -q 'if \[ "\$rc" -ne 0 \]' "$s" \
     && grep -q '_run_skills_update 1' "$s"; then
    ok "$name"
  else
    bad "$name" "未找到失败重跑逻辑"
  fi
}

# ---------- 6. omp/pi 组件接入 ----------

test_omp_pi_wired() {
  local name="omp/pi 接入脚本与快照"
  if grep -q 'omp update' "$SCRIPTS_DIR/update-omp.sh" 2>/dev/null \
     && grep -q 'pi update' "$SCRIPTS_DIR/update-pi.sh" 2>/dev/null \
     && grep -q 'for c in omp pi' "$SCRIPTS_DIR/snapshot.sh"; then
    ok "$name"
  else
    bad "$name"
  fi
}

# ---------- 7. npm 11 allow-scripts ----------

test_npm_allow_scripts() {
  local name="update-npm.sh 适配 npm 11 allow-scripts"
  if grep -q 'allow-scripts=' "$SCRIPTS_DIR/update-npm.sh" \
     && grep -q 'NPM_ALLOW\[@\]' "$SCRIPTS_DIR/update-npm.sh"; then
    ok "$name"
  else
    bad "$name" "未找到 allow-scripts / npm_major"
  fi
}


# 逐包安装而非 npm update -g：后者重算整树（5-11 分钟）且会替换正在被使用的 pnpm/codex。
# 行为验证：假 npm 提供 outdated 表，断言只安装非共享的包、共享工具被跳过。
test_npm_installs_per_package() {
  local name="update-npm.sh 逐包安装并跳过共享工具"
  local home="$TMP_ROOT/home-npm"
  local bin="$home/bin" root="$home/root"
  mkdir -p "$bin" "$root"
  cat > "$bin/npm" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  --version) echo "11.5.0" ;;
  root) echo "$NPM_ROOT" ;;
  outdated)
    cat <<'TBL'
Package              Current  Wanted  Latest  Location  Depended by
pnpm                 12.23.0  12.25.1 12.25.1  node_modules/pnpm  global
@openai/codex        0.170.0  0.173.0 0.173.0  node_modules/@openai/codex  global
chrome-devtools-mcp  1.14.0   1.15.0  1.15.0   node_modules/chrome-devtools-mcp  global
TBL
    exit 1 ;;
  install) echo "install $*" >> "$INSTALL_LOG"; echo "added 1 package" ;;
esac
exit 0
STUB
  chmod +x "$bin/npm"
  for t in npm pnpm corepack; do mkdir -p "$root/$t"; echo '{"version":"11.0.0"}' > "$root/$t/package.json"; done
  local log="$home/install.log"; : > "$log"
  NPM_ROOT="$root" INSTALL_LOG="$log" HOME="$home" PATH="$bin:$PATH" \
    UPDATE_ALL_SKIP_PROXY_CHECK=1 timeout 60 bash "$SCRIPTS_DIR/update-npm.sh" >/dev/null 2>&1 || true
  if grep -q 'chrome-devtools-mcp@1.15.0' "$log" \
     && ! grep -q 'pnpm@' "$log" \
     && ! grep -q '@openai/codex@' "$log"; then
    ok "$name"
  else
    bad "$name" "实际安装: $(tr '\n' '|' < "$log")"
  fi
}

# 单个包失败不能让其余包被跳过，且最终退出码非零
test_npm_per_package_failure() {
  local name="update-npm.sh 单包失败继续装其余包并退出非零"
  local home="$TMP_ROOT/home-npm2"
  local bin="$home/bin" root="$home/root"
  mkdir -p "$bin" "$root"
  cat > "$bin/npm" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  --version) echo "11.5.0" ;;
  root) echo "$NPM_ROOT" ;;
  outdated)
    cat <<'TBL'
Package    Current  Wanted  Latest  Location  Depended by
pkg-a      1.0.0    1.1.0   1.1.0   node_modules/pkg-a  global
pkg-b      1.0.0    1.1.0   1.1.0   node_modules/pkg-b  global
TBL
    exit 1 ;;
  install) echo "install $*" >> "$INSTALL_LOG"; [[ "$*" == *pkg-a* ]] && exit 1; echo ok ;;
esac
exit 0
STUB
  chmod +x "$bin/npm"
  for t in npm pnpm corepack; do mkdir -p "$root/$t"; echo '{"version":"11.0.0"}' > "$root/$t/package.json"; done
  local log="$home/install.log"; : > "$log"
  local rc=0
  NPM_ROOT="$root" INSTALL_LOG="$log" HOME="$home" PATH="$bin:$PATH" \
    UPDATE_ALL_SKIP_PROXY_CHECK=1 timeout 60 bash "$SCRIPTS_DIR/update-npm.sh" >/dev/null 2>&1 || rc=$?
  if [ "$rc" -ne 0 ] && grep -q 'pkg-b' "$log"; then
    ok "$name"
  else
    bad "$name" "rc=$rc 安装记录: $(tr '\n' '|' < "$log")"
  fi
}


# ---------- 7b. 跨大版本不更新 ----------

# 通用 fixture：给定 outdated 表，跑 update-npm.sh，输出安装记录
_run_npm_case() {
  local home="$1" table="$2"; shift 2
  local bin="$home/bin" root="$home/root"
  mkdir -p "$bin" "$root"
  cat > "$bin/npm" <<STUB
#!/usr/bin/env bash
case "\$1" in
  --version) echo "11.5.0" ;;
  root) echo "\$NPM_ROOT" ;;
  outdated) cat <<'TBL'
$table
TBL
    exit 1 ;;
  install) echo "install \$*" >> "\$INSTALL_LOG"; echo "added 1 package" ;;
esac
exit 0
STUB
  chmod +x "$bin/npm"
  local t
  for t in npm pnpm corepack; do mkdir -p "$root/$t"; echo '{"version":"11.0.0"}' > "$root/$t/package.json"; done
  : > "$home/install.log"
  NPM_ROOT="$root" INSTALL_LOG="$home/install.log" HOME="$home" PATH="$bin:$PATH" \
    UPDATE_ALL_SKIP_PROXY_CHECK=1 timeout 60 bash "$SCRIPTS_DIR/update-npm.sh" "$@" >/dev/null 2>&1 || true
}

test_npm_skips_major_bump() {
  local name="跨大版本跳过、同大版本安装"
  local home="$TMP_ROOT/home-nm-major"; mkdir -p "$home"
  _run_npm_case "$home" "Package  Current  Wanted  Latest  Location  Depended by
pkg-major  1.0.0    2.0.0   2.0.0   node_modules/pkg-major  global
pkg-minor  1.0.0    1.2.0   1.2.0   node_modules/pkg-minor  global"
  local log="$home/install.log"
  if grep -q 'pkg-minor@1.2.0' "$log" && ! grep -q 'pkg-major@' "$log"; then
    ok "$name"
  else
    bad "$name" "安装记录: $(tr '\n' '|' < "$log")"
  fi
}

test_npm_treats_zero_minor_as_breaking() {
  local name="0.x 的 minor 变更按破坏性跳过"
  local home="$TMP_ROOT/home-nm-zero"; mkdir -p "$home"
  _run_npm_case "$home" "Package  Current  Wanted  Latest  Location  Depended by
pkg-zero  0.1.0    0.2.0   0.2.0   node_modules/pkg-zero  global"
  if ! grep -q 'pkg-zero@' "$home/install.log"; then
    ok "$name"
  else
    bad "$name" "不该安装: $(tr '\n' '|' < "$home/install.log")"
  fi
}

test_npm_installs_missing() {
  local name="MISSING 状态直接安装"
  local home="$TMP_ROOT/home-nm-missing"; mkdir -p "$home"
  _run_npm_case "$home" "Package  Current  Wanted  Latest  Location  Depended by
pkg-miss  MISSING  1.2.3   1.2.3   node_modules/pkg-miss  global"
  if grep -q 'pkg-miss@1.2.3' "$home/install.log"; then
    ok "$name"
  else
    bad "$name" "未安装: $(tr '\n' '|' < "$home/install.log")"
  fi
}

test_npm_shared_mode_only_shared() {
  local name="--shared 模式只处理共享工具"
  local home="$TMP_ROOT/home-nm-shared"; mkdir -p "$home"
  _run_npm_case "$home" "Package  Current  Wanted  Latest  Location  Depended by
pnpm     12.23.0  12.25.1 12.25.1  node_modules/pnpm  global
pkg-other 1.0.0   1.1.0   1.1.0   node_modules/pkg-other  global" --shared
  local log="$home/install.log"
  if grep -q 'pnpm@12.25.1' "$log" && ! grep -q 'pkg-other' "$log"; then
    ok "$name"
  else
    bad "$name" "安装记录: $(tr '\n' '|' < "$log")"
  fi
}


# Latest 跨大版本但 Wanted 同大版本时，升到 Wanted 而不是放弃更新
test_npm_falls_back_to_wanted() {
  local name="Latest 跨大版本时退到 Wanted"
  local home="$TMP_ROOT/home-nm-wanted"; mkdir -p "$home"
  _run_npm_case "$home" "Package  Current  Wanted  Latest  Location  Depended by
pkg-fb    1.2.0    1.9.0   2.0.0   node_modules/pkg-fb  global"
  if grep -q 'pkg-fb@1.9.0' "$home/install.log" && ! grep -q 'pkg-fb@2.0.0' "$home/install.log"; then
    ok "$name"
  else
    bad "$name" "安装记录: $(tr '\n' '|' < "$home/install.log")"
  fi
}

# ---------- 8. 下载后冒烟测试 ----------

test_download_verify() {
  local name="check-hard-updates.sh 下载后验证"
  if grep -q '^verify_download()' "$SCRIPTS_DIR/check-hard-updates.sh" \
     && grep -q 'verify_download "\$dest"' "$SCRIPTS_DIR/check-hard-updates.sh"; then
    ok "$name"
  else
    bad "$name" "verify_download 未定义或 download_url 未调用"
  fi
}

# ---------- 9. 下载后冒烟测试行为（非字符串断言） ----------

# 直下二进制由 curl 落盘为 0644；脚本必须补执行位后才能跑 --version。
# 用一个返回 "1.2.3" 的可执行脚本冒充二进制，驱动 verify_download 的完整路径。
test_download_verify_behavior() {
  local name="直下二进制冒烟测试（补执行位）"
  local home="$TMP_ROOT/home6"
  mkdir -p "$home"
  local port
  port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
  timeout 30 python3 - "$port" <<'PY3' &
import http.server, socketserver, sys
BODY = b"#!/bin/sh\necho 1.2.3\n# " + b"x" * 1200 + b"\n"
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", str(len(BODY)))
        self.end_headers()
        self.wfile.write(BODY)
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H) as s:
    s.serve_forever()
PY3
  local srv=$!
  sleep 1
  local out
  out=$(HOME="$home" no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost" \
    timeout 30 bash "$SCRIPTS_DIR/check-hard-updates.sh" --download "http://127.0.0.1:$port/prog" "$home/bin/prog" 2>&1 || true)
  kill "$srv" 2>/dev/null || true
  wait "$srv" 2>/dev/null || true
  if echo "$out" | grep -q '可运行性: ✓ 1.2.3'; then
    ok "$name"
  else
    bad "$name" "输出: $out"
  fi
}


# ---------- 9b. 嵌套 tar 安装命令 ----------

# 官方 release 常把二进制放在顶层目录内；安装命令必须带 --strip-components，
# 否则 `tar -C dir <name>` 报"归档中找不到"。
test_tar_install_command_nested() {
  local name="嵌套 tar 生成 --strip-components 安装命令"
  local home="$TMP_ROOT/home7"
  mkdir -p "$home/serve" "$home/src/nested-1.0" "$home/src2" "$home/bin"
  # 超过脚本的 1KB 下限，否则会被当成异常下载丢弃；必须用不可压缩数据，
  # 重复字符压完只剩百来字节，仍会被下限拦下
  local pad
  pad=$(head -c 3000 /dev/urandom | base64 -w0)
  printf '#!/bin/sh\necho 1.0.0\n# %s\n' "$pad" > "$home/src/nested-1.0/nestedbin"
  printf '#!/bin/sh\necho 1.0.0\n# %s\n' "$pad" > "$home/src2/rootbin"
  chmod +x "$home/src/nested-1.0/nestedbin" "$home/src2/rootbin"
  tar -czf "$home/serve/nested.tar.gz" -C "$home/src" nested-1.0/nestedbin
  tar -czf "$home/serve/root.tar.gz" -C "$home/src2" rootbin
  local port
  port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
  timeout 20 python3 -m http.server "$port" --bind 127.0.0.1 --directory "$home/serve" >/dev/null 2>&1 &
  local srv=$!
  sleep 1
  local out_nested out_root
  out_nested=$(HOME="$home" no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost" \
    timeout 30 bash "$SCRIPTS_DIR/check-hard-updates.sh" --download "http://127.0.0.1:$port/nested.tar.gz" "$home/bin/nestedbin" 2>&1 || true)
  out_root=$(HOME="$home" no_proxy="127.0.0.1,localhost" NO_PROXY="127.0.0.1,localhost" \
    timeout 30 bash "$SCRIPTS_DIR/check-hard-updates.sh" --download "http://127.0.0.1:$port/root.tar.gz" "$home/bin/rootbin" 2>&1 || true)
  kill "$srv" 2>/dev/null || true
  wait "$srv" 2>/dev/null || true
  if echo "$out_nested" | grep -q -- '--strip-components=1 nested-1.0/nestedbin'; then
    ok "$name"
  else
    bad "$name" "输出: $out_nested"
  fi
  if echo "$out_root" | grep -q 'tar -xzf ~/下载/root.tar.gz -C .*bin rootbin' \
     && ! echo "$out_root" | grep -q -- '--strip-components'; then
    ok "根目录 tar 不添加 --strip-components"
  else
    bad "根目录 tar 不添加 --strip-components" "输出: $out_root"
  fi
}

# ---------- 9c. 只读扫描退出码 ----------

# 扫描成功必须返回 0；循环末行的条件判断曾把 1 泄漏成退出码。
test_discover_exit_code() {
  local name="只读扫描成功返回 0"
  local home="$TMP_ROOT/home8"
  mkdir -p "$home"
  HOME="$home" bash "$SCRIPTS_DIR/check-hard-updates.sh" >/dev/null 2>&1
  local rc=$?
  [ "$rc" -eq 0 ] && ok "$name" || bad "$name" "退出码 $rc"
}

# ---------- 10. --skip-pipx 跳过重复的 pipx 升级 ----------

# 全量流程里 pipx upgrade-all 已覆盖 agent-reach/notebooklm，再升一次是重复网络往返。
test_skip_pipx_flag() {
  local name="--skip-pipx 时不调 pipx，只刷 skill"
  local home="$TMP_ROOT/home10"
  local bin="$home/bin"
  mkdir -p "$bin"
  cat > "$bin/pipx" <<'STUB'
#!/usr/bin/env bash
echo "pipx $*" >> "$CALL_LOG"
STUB
  cat > "$bin/agent-reach" <<'STUB'
#!/usr/bin/env bash
echo "agent-reach $*" >> "$CALL_LOG"
STUB
  chmod +x "$bin/pipx" "$bin/agent-reach"
  local log="$home/calls.log"
  : > "$log"
  CALL_LOG="$log" HOME="$home" PATH="$bin:$PATH" UPDATE_ALL_SKIP_PROXY_CHECK=1 \
    timeout 30 bash "$SCRIPTS_DIR/update-agent-reach.sh" --skip-pipx >/dev/null 2>&1 || true
  if ! grep -q '^pipx ' "$log" && grep -q 'agent-reach update --sync-only' "$log"; then
    ok "$name"
  else
    bad "$name" "实际调用: $(tr '\n' '|' < "$log")"
  fi
}

# 不带参数时保持原行为：CLI 一起升
test_no_skip_pipx_by_default() {
  local name="不带参数时仍执行 pipx upgrade"
  local home="$TMP_ROOT/home11"
  local bin="$home/bin"
  mkdir -p "$bin"
  cat > "$bin/pipx" <<'STUB'
#!/usr/bin/env bash
echo "pipx $*" >> "$CALL_LOG"
STUB
  cat > "$bin/agent-reach" <<'STUB'
#!/usr/bin/env bash
echo "agent-reach $*" >> "$CALL_LOG"
STUB
  chmod +x "$bin/pipx" "$bin/agent-reach"
  local log="$home/calls.log"
  : > "$log"
  CALL_LOG="$log" HOME="$home" PATH="$bin:$PATH" UPDATE_ALL_SKIP_PROXY_CHECK=1 \
    timeout 30 bash "$SCRIPTS_DIR/update-agent-reach.sh" >/dev/null 2>&1 || true
  if grep -q 'pipx upgrade agent-reach' "$log"; then
    ok "$name"
  else
    bad "$name" "实际调用: $(tr '\n' '|' < "$log")"
  fi
}

# ---------- 11. snapshot 只调一次 pipx ----------

test_snapshot_calls_pipx_once() {
  local name="snapshot.sh 只调一次 pipx list"
  local home="$TMP_ROOT/home12"
  local bin="$home/bin"
  mkdir -p "$bin" "$home/.claude"
  cat > "$bin/pipx" <<'STUB'
#!/usr/bin/env bash
echo "call" >> "$PIPX_COUNT"
echo "agent-reach 1.6.1"
echo "notebooklm-py 0.8.6"
STUB
  chmod +x "$bin/pipx"
  local cnt="$home/pipx.count"
  : > "$cnt"
  PIPX_COUNT="$cnt" HOME="$home" PATH="$bin:$PATH" TMPDIR="$home" \
    timeout 60 bash "$SCRIPTS_DIR/snapshot.sh" before >/dev/null 2>&1 || true
  local n; n=$(wc -l < "$cnt")
  if [ "$n" = "1" ]; then
    ok "$name"
  else
    bad "$name" "被调用 $n 次，期望 1"
  fi
}

# ---------- 12. 代理预检 ----------

test_proxy_preflight_fails_fast() {
  local name="代理未监听时预检快速失败"
  local out rc=0
  out=$(UPDATE_ALL_PROXY="http://127.0.0.1:59991" timeout 10 bash -c \
    ". '$SCRIPTS_DIR/_common.sh'; set_proxy; proxy_preflight" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ] && grep -q '未监听' <<<"$out"; then
    ok "$name"
  else
    bad "$name" "rc=$rc 输出: $out"
  fi
}

test_proxy_preflight_passes_when_listening() {
  local name="代理在监听时预检通过"
  # 用 python 起一个临时 TCP server 占端口
  local port
  port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
  timeout 20 python3 -c "
import socket, sys
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(('127.0.0.1', $port)); s.listen(1)
import time; time.sleep(8)
" &
  local srv=$!
  sleep 1
  local rc=0
  UPDATE_ALL_PROXY="http://127.0.0.1:$port" timeout 10 bash -c \
    ". '$SCRIPTS_DIR/_common.sh'; set_proxy; proxy_preflight" >/dev/null 2>&1 || rc=$?
  kill "$srv" 2>/dev/null || true
  wait "$srv" 2>/dev/null || true
  if [ "$rc" -eq 0 ]; then
    ok "$name"
  else
    bad "$name" "rc=$rc"
  fi
}

# ---------- 13. 网络命令都有 timeout ----------

test_network_commands_have_timeout() {
  local name="网络命令都包了 timeout"
  local missing=""
  # 形如 "  cmd args" 且是网络类命令的调用点
  while IFS= read -r spec; do
    local file="${spec%%:*}" pattern="${spec#*:}"
    if ! grep -qE "$pattern" "$SCRIPTS_DIR/$file"; then
      missing="$missing $file($pattern)"
    fi
  done <<'SPECS'
update-npm.sh:timeout 120 npm outdated
update-npm.sh:timeout 300 npm install -g
update-pipx.sh:timeout 600 pipx upgrade-all
update-agent-reach.sh:timeout 120 pipx upgrade agent-reach
update-agent-reach.sh:timeout 120 agent-reach update
update-notebooklm.sh:timeout 120 pipx upgrade notebooklm-py
update-notebooklm.sh:timeout 120 notebooklm skill install
update-agent-skills.sh:timeout 300 npx -y skills@latest
update-opencode.sh:timeout 300 opencode upgrade
update-omp.sh:timeout 300 omp update
update-pi.sh:timeout 300 pi update
update-opendesign.sh:timeout 180 git -c http.version
update-opendesign.sh:timeout 600 env pnpm install
update-opendesign.sh:timeout 600 env pnpm --filter
SPECS
  if [ -z "$missing" ]; then
    ok "$name"
  else
    bad "$name" "缺少:$missing"
  fi
}

echo "--- update-all 脚本测试 ---"
test_enabled_filter
test_script_uses_bool
test_snapshot_uses_bool
test_plugins_groups_by_market
test_plugins_avoids_builtin_var
test_plugins_reports_refresh_failure
test_plugins_handles_codex
test_plugins_skips_local_codex_markets
test_plugins_uses_env_for_codex
test_skip_pipx_flag
test_no_skip_pipx_by_default
test_snapshot_calls_pipx_once
test_proxy_preflight_fails_fast
test_proxy_preflight_passes_when_listening
test_network_commands_have_timeout
test_download_keeps_existing
test_discover_is_readonly
test_zip_sudo
test_agent_skills_no_lock
test_agent_skills_uses_global_flag
test_agent_skills_limits_concurrency
test_agent_skills_reruns_on_failure
test_omp_pi_wired
test_npm_allow_scripts
test_npm_installs_per_package
test_npm_per_package_failure
test_npm_skips_major_bump
test_npm_treats_zero_minor_as_breaking
test_npm_installs_missing
test_npm_shared_mode_only_shared
test_npm_falls_back_to_wanted
test_download_verify
test_download_verify_behavior
test_tar_install_command_nested
test_discover_exit_code

echo ""
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
