# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

Claude Code 和 Codex 共用 `master-plugin` 技能包。Claude Code 市场在 `.claude-plugin/marketplace.json` 额外登记 `plugins/` 下可独立安装的 Mods。

## 仓库结构

目录树统一维护在 [README.md 的仓库结构章节](README.md#仓库结构)。

本仓库的可编辑工作副本是 `/home/duan/plugins`。`~/.claude/plugins/marketplaces/my-plugins` 是 `claude plugin` 克隆的只读市场副本，内容和这里几乎一致——不要在副本里改，改动不进提交且会被下次拉取覆盖。

## 常用命令

```bash
# 本地测试插件（无需安装）
claude --plugin-dir ./plugins/prompts

# 验证市场和单个插件
claude plugin validate .
claude plugin validate ./plugins/prompts --strict

# 跑仓库已有统一测试入口（Mod 测试 + 技能 Node/Shell 测试）
bash tests/run-all.sh

# diff-changes 的独立 Node 测试
node --test plugins/diff-changes/tools/*.test.mjs

# Claude Code 安装/更新一个插件
claude plugin marketplace add Nobody-Cares-TXSL/my-plugins
claude plugin install prompts@my-plugins
claude plugin update prompts@my-plugins

# Codex 安装通用技能包（市场为远程 Git 源）
codex plugin marketplace add Nobody-Cares-TXSL/my-plugins
codex plugin marketplace upgrade my-plugins
codex plugin add master-plugin@my-plugins
```

## 开发约定

- 发布前按改动更新受影响插件的 `version`。常规修复升补丁版，包拆分等不兼容变更可升主版本。双端插件同步更新两份清单；新插件从 `1.0.0` 开始。
- 通用技能放在 `master-plugin/skills/<name>/SKILL.md`。Claude Code Mods 放在 `plugins/<name>/`，入口在各自的 `hooks/hooks.json`。
- SKILL.md frontmatter 遵循 [Agent Skills 规范](https://agentskills.io/specification)：`name` 必填，只允许 `[a-z0-9-]` 且必须与目录名一致；`description` 必填；`allowed-tools` 用空格分隔字符串（不是 YAML 数组）；`compatibility` 声明环境依赖。`argument-hint` 是 Claude 专有扩展，Codex 会忽略，保留无妨
- Mod 测试放在所属插件的 `tests/*.test.ts`，用 `claude plugin test ./plugins/<name>` 执行。技能的 Node/Shell 测试留在 `skills/<name>/scripts/test/`。仓库根的 `tests/run-all.sh` 执行上述测试。`diff-changes` 的独立 Node 测试位于该插件的 `tools/*.test.mjs`，按上面的命令单独执行。
- Mod 想接入 Powerline，实现 `ui.render{component=powerlineSegments, plugin=<自己>}` 返回带底色的按钮分段即可；`prompt-band` 负责聚合与绘制分隔符，不参与各 Mod 的按钮内容
- push skill 依赖约定式提交规范（Conventional Commits），需用户两次确认（commit + push）
- update-all 的 shell 脚本位于 `master-plugin/skills/update-all/scripts/`，使用 `set -euo pipefail`。**例外**：编排脚本 `update-all.sh` 用 `set -uo pipefail`（不带 `-e`），这样单个 job 失败不会中断整轮，失败由退出码汇总。全量更新走它（三条 lane 并发，退出码 0/1/2），组件细节在 `master-plugin/skills/update-all/references/`。`/update-all add <需求>` 按需求新增一个更新步骤：先判与现有组件是否重叠，再出计划确认，最后一次性写入并实跑验证，规则见 `references/add-component.md`
- update-my-plugins 流程：优化技能 → 同步 CLAUDE.md/README.md → 提交前 bump 版本（随本次提交入库）→ push → 更新本地插件
- sync-statusline 的脚本与 `labels.txt` 位于 `master-plugin/skills/sync-statusline/scripts/`。新增要显示的命令时，在对应分组补 `<命令名><TAB><显示文本>` 映射。
- 所有需要网络的脚本设置 `http_proxy/https_proxy=http://127.0.0.1:7890`

## 外部工具链路径（update-all 维护）

| 组件 | 路径 | 更新方式 |
|------|------|---------|
| Claude Code 插件 | `~/.claude/settings.json` → `enabledPlugins` | `claude plugin update` |
| 插件安装信息 | `~/.claude/plugins/installed_plugins.json` | — |
| npx skills 管理的技能 | `~/.agents/skills/`（清单：`~/.agents/.skill-lock.json`） | `npx -y skills@latest update -g` |
| agent-reach skill | `~/.agents/skills/agent-reach/`（权威）；`~/.claude/skills/agent-reach` 为符号链接 | 全量由 `pipx upgrade-all` 覆盖 + `agent-reach update --sync-only` 刷 skill；单组件模式才 `pipx upgrade` |
| notebooklm | pipx venv + `~/.claude/skills/notebooklm/` | pipx upgrade + skill install |
| opencode CLI | `~/.opencode/bin/opencode` | `opencode upgrade --method curl` |
| omp CLI | `~/.bun/bin/omp`（bun 全局 `@oh-my-pi/pi-coding-agent`） | `omp update` |
| pi CLI | `~/.pi/agent/bin/pi`（`~/.local/bin/pi` 为符号链接） | `pi update` |
| OpenDesign | `/home/duan/Project/open-design`（生产 daemon `:7456`，tmux `opendesign-prod`） | `git pull` + `pnpm --filter @open-design/{daemon,web} build` |
| npm 全局包 | `~/.nvm/versions/node/*/lib/node_modules` | 逐包 `npm install -g <包>@<latest>`，跨大版本不动；共享工具由 `--shared` 在 lane 结束后更新 |
| pipx 包 | `~/.local/share/pipx/venvs` | `pipx upgrade-all` |
| uv tool 包 | `~/.local/share/uv/tools/`（命令软链在 `~/.local/bin/`） | `uv tool upgrade --all` |
| cargo 安装来源 | `~/.cargo/.crates.toml` | `registry+` 走 `cargo install`，`path+` 必须在源码目录 `cargo install --force --path .` |
