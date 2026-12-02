#!/usr/bin/env bash
# _common.sh — update-all 各脚本共享的环境设置
#
# 只放「会变的东西」（代理地址、node 路径）和需要统一语义的检查（代理预检）。
# 各脚本的更新命令序列、进度输出、Python 解析各不相同，不在这里抽象。

# 代理地址：所有需要联网的脚本共用，改地址只改这一处
set_proxy() {
  export http_proxy="${UPDATE_ALL_PROXY:-http://127.0.0.1:7890}"
  export https_proxy="$http_proxy"
}

# pip 走国内源（阿里云），不能经代理，否则 SSL 中断
set_pip_no_proxy() {
  export no_proxy="mirrors.aliyun.com,localhost,127.0.0.1"
  export NO_PROXY="$no_proxy"
}

# nvm 管理的 node 不在默认 PATH，取最新版本补进去。
# 不用 source nvm.sh：它要 0.8s，而这里只是把 node 的 bin 目录前置。
setup_node_path() {
  local b
  b="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1 || true)"
  [ -n "$b" ] && export PATH="$b:$PATH"
  return 0
}

# 代理预检：只做 TCP 端口检查。
# 不做 HTTP 出口探测——GitHub 市场走 SSH（~/.ssh/config 的 ProxyCommand），
# HTTP 探测通过不代表 SSH 握手能成。端口通但 SSH 失败时，由调用方查 ~/.ssh/config。
proxy_preflight() {
  [ "${UPDATE_ALL_PROXY_CHECKED:-0}" = 1 ] && return 0
  [ "${UPDATE_ALL_SKIP_PROXY_CHECK:-0}" = 1 ] && return 0
  local proxy="${UPDATE_ALL_PROXY:-http://127.0.0.1:7890}"
  local hp="${proxy#*://}"
  hp="${hp%%/*}"
  local host="${hp%:*}" port="${hp##*:}"
  if ! timeout 2 bash -c "exec 3<>/dev/tcp/$host/$port" 2>/dev/null; then
    echo "✗ 代理 $proxy 未监听。网络步骤会逐个超时（市场 180s、下载 600s）。" >&2
    echo "  请先启动代理；确实不需要代理时设 UPDATE_ALL_SKIP_PROXY_CHECK=1。" >&2
    return 1
  fi
  export UPDATE_ALL_PROXY_CHECKED=1
  return 0
}
