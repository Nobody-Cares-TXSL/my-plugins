# 关键路径

> 从 SKILL.md 渐进披露。配置/数据路径与源仓库对照表，用于排查「更新了但配置没变」这类问题。
>
> **本文是权威来源**（技能可独立安装，必须自带）。本仓库的 `CLAUDE.md` 有一条精简版供开发时查阅，改路径时以本文为准并同步那边。

| 组件 | 配置/数据路径 | 源仓库 / 更新方式 |
|------|-------------|--------|
| 已启用插件列表 | `~/.claude/settings.json` → `enabledPlugins` | — |
| 插件安装信息 | `~/.claude/plugins/installed_plugins.json` | — |
| Codex 插件启用状态 | `~/.codex/config.toml` → `[plugins."<包>@<市场>"]` | — |
| Codex 市场配置 | `~/.codex/config.toml` → `[marketplaces.<名>]` | `source_type = "git"` 远程 / `"local"` 本地 |
| npx skills 管理的技能 | `~/.agents/skills/`（清单：`~/.agents/.skill-lock.json`） | `mattpocock/skills`、`affaan-m/ECC`、`github/awesome-copilot` 等 |
| agent-reach skill | `~/.agents/skills/agent-reach/`（权威）；`~/.claude/skills/agent-reach` 为符号链接 | `Panniantong/Agent-Reach` → `agent_reach/skill/` |
| notebooklm skill | pipx venv + `~/.claude/skills/notebooklm/` | `teng-lin/notebooklm-py` PyPI |
| opencode CLI | `~/.opencode/bin/opencode` | `opencode upgrade --method curl` |
| omp CLI | `~/.bun/bin/omp` → bun 全局 `@oh-my-pi/pi-coding-agent` | `omp update` |
| pi CLI | `~/.pi/agent/bin/pi`（`~/.local/bin/pi` 为符号链接） | `pi update` |
| OpenDesign | `/home/duan/Project/open-design`（生产 daemon `:7456`，tmux `opendesign-prod`） | `git pull` + `pnpm --filter @open-design/{daemon,web} build` |
| npm 全局包 | `~/.nvm/versions/node/*/lib/node_modules` | 只对有更新的包逐个 `npm install -g <包>@<latest>`，跨大版本的不动；共享工具（npm/pnpm/corepack/@openai/codex）由 `--shared` 模式在 lane 结束后单独更新 |
| pipx CLI | `~/.local/share/pipx/venvs/` | `pipx upgrade-all` |
| uv tool CLI | `~/.local/share/uv/tools/`（命令软链在 `~/.local/bin/`） | `uv tool upgrade --all` |
| cargo 安装来源 | `~/.cargo/.crates.toml` | 判定 `registry+`（crates.io）还是 `path+`（本地源码） |
