# 环境注意事项

> 从 SKILL.md 渐进披露，仅在需要了解环境依赖时按需阅读。

## nvm 懒加载函数

`~/.zshrc` 把 node/npm/npx/mcporter/xreach/codex/codebuddy/agent-reach 包成懒加载函数。Bash tool 的 shell 快照里函数定义残缺，直接调用会报 `command not found: _nvm_lazy_run`。

用 `env <cmd>` 直接 exec PATH 中的二进制即可。若 PATH 中没有 nvm 的 node，先补：

```bash
export PATH="$(ls -d "$HOME"/.nvm/versions/node/*/bin | sort -V | tail -1):$PATH"
```

脚本内部是 bash，不加载 zsh 函数，不受此影响；此规则只针对 Bash tool 里直接手敲的命令。

## 代理

所有需要联网的脚本用 `http_proxy=http://127.0.0.1:7890`（`https_proxy` 同）。

- **代理未启动时**，网络步骤会逐个超时（市场 180s、下载 600s）。走代理的脚本在联网前做 2 秒 TCP 预检，不通就直接报错退出。例外：`update-pipx.sh` 走阿里云直连（`no_proxy`），不做预检。
- GitHub 市场走 SSH 克隆，SSH 走 `~/.ssh/config` 的 `ProxyCommand`（本机走 `ssh.github.com:443` + `nc -X 5`）。端口通不代表 SSH 握手能成——预检只验端口，握手失败时查 `~/.ssh/config`。
- pip 走国内源（阿里云），不能经代理，否则 SSL 中断。相关脚本设了 `no_proxy`。
- 确实不需要代理时设 `UPDATE_ALL_SKIP_PROXY_CHECK=1` 跳过预检。

## 超时

各脚本的联网命令都包了 `timeout`，具体数值写在命令旁边（脚本内注释），编排脚本另有一层 1800s 的 job 级兜底。

网络卡住时命令会自己超时退出，不会挂到外层 1800s 被杀留下中间状态。

## 与终端环境文档的职责边界

`04 调研/工具栈/终端环境/`（14 份文档）记录的是另一组工具：Yazi、tmux、Starship、lazygit、Alacritty、ueberzugpp 等。

- 这些工具的版本**会**出现在 `check-hard-updates.sh` 结果里，可照常更新。
- 但它们**不在** `snapshot.sh` 采集范围内，所以不会进变更摘要。
- 本技能**不自动修改**终端环境文档。更新了这些工具之后，需要按该目录的 `CLAUDE.md` 规则手工同步，或明确告知用户「终端环境文档未更新」。
