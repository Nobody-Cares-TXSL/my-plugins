# 组件要点与已知坑

> 从 SKILL.md 渐进披露，仅在需要了解某个组件的细节时按需阅读。
> 命令里的 `/实际路径/update-all` 替换为当前加载的技能目录绝对路径（Codex 环境下用技能入口文件的实际路径）。

## Claude Code / Codex 插件

- 按市场分组：先刷新一次市场目录，再更新该市场下的包。逐包 update 会让每个包各触发一次市场刷新。
- 刷新失败的市场会跳过更新并单独列出——拉不到版本号不等于已是最新。

| 端 | 刷新市场 | 更新包 |
|---|---|---|
| Claude Code | `claude plugin marketplace update <市场>` | `claude plugin update <包>@<市场>` |
| Codex | `codex plugin marketplace upgrade <市场>` | `codex plugin add <包>@<市场>`（无 update 子命令，重装即更新） |

- Codex 的市场在 `~/.codex/config.toml`：`source_type = "git"` 的是远程市场，须先 upgrade 刷新目录（`codex plugin add` **不会**自动刷新快照）；`source_type = "local"` 的是本地市场，跳过刷新。
- Codex 的启用状态读 `~/.codex/config.toml` 的 `[plugins."<包>@<市场>"]` 段（`enabled = true`），与 Claude Code 读 `settings.json` 的 `enabledPlugins` 不同。
- 市场源为 GitHub 时，Claude Code 用 SSH 克隆，走 `~/.ssh/config` 的 `ProxyCommand`（本机走 `ssh.github.com:443`）。代理未启动时全部市场刷新都会失败——脚本会先做 2 秒 TCP 预检并直接报错。

## omp

由 bun 全局安装（`@oh-my-pi/pi-coding-agent`），走自带 `omp update`；`--check` 只查不装。脚本已把 `~/.bun/bin` 补进 PATH。

## pi

`pi update` 默认只更新 pi 自身；`--all` 会连带更新已装扩展。本技能只做 self 更新，避免计划外改动扩展。
`pi update` 内部会 spawn npm，脚本已把 nvm 的 node bin 补进 PATH。

## npm 全局包

- 脚本先跑 `npm outdated -g`（实测 ~47s），然后**只对有更新的包逐个 `npm install -g <包>@<latest>`**。
- 不用 `npm update -g`：它会重算整棵依赖树（实测空跑 5 分钟、有更新时 11 分钟），且无法排除特定包。
- **全量更新，但跨大版本的不动**：比较 `Current` 与 `Latest` 的版本键（major>0 用 major，0.x 用 `0.minor`），不同就跳过并在输出里说明。`0.x` 的 minor 变更按破坏性对待，与仓库既有约定一致。
- `MISSING`（装了但缺版本号）或查不到 `Current` 的，没有旧版本可跨，直接安装——这同时修复残缺安装。
- 共享工具（`npm`、`pnpm`、`corepack`、`@openai/codex`）走 `--shared` 模式，由编排在三条 lane 结束后单独跑。原因：`pnpm` 正被 OpenDesign 构建使用、`codex` 正被更新插件使用，更新中替换二进制会互相干扰。该模式只查这四个包，约 1 秒。
- 单个包更新失败不中断流程，继续装其余包，最后以非零退出码报告。
- npm 11 起 install scripts 默认被沙箱拦截，脚本显式放行已知包的 `--allow-scripts`。
- 收尾会核对共享工具是否仍在大版本内（与更新前记录的值比对），跨出则钉回。

## pipx / uv tool

两个独立渠道：`uv tool list` 里的 harlequin、laya、paper-search-mcp 等不归 pipx 管，pipx 升级不到它们。
两个渠道都**不要**遍历 `~/.local/share/uv/tools/*/bin/`——那里混着每个工具的全部依赖可执行文件（python、tqdm、typer 等），会淹没有效信息。用 `uv tool list` 取工具级清单。

## agent-reach

- 全量流程由 `pipx upgrade-all` 覆盖 CLI，脚本加 `--skip-pipx` 只刷 skill（`agent-reach update --sync-only`）；单组件模式不加该参数，CLI 一起升。pipx 不是 no-op（实测 7.6s），重复升级是浪费。
- skill 刷新必须用上游自己的 `place_skill()`：它把 `{{VERSION}}` 和 `{{CHANNEL_TABLE}}` 渲染进去并建各 agent 的链接。手工 git clone + cp 拿到的是未渲染模板。
- `--sync-only` 只走 `manage.sync()`，不会触发 `manage.update()` 里的 pipx→uv 迁移。
- 已知限制：`sync()` 对每个已加频道用 `tools.ensure(..., upgrade=True)`，会**无条件重装**全部频道工具。当前本机 `channels` 为空不触发；一旦加了频道，每次全量都会重装所有工具。

## notebooklm

同理：全量由 `pipx upgrade-all` 覆盖，脚本 `--skip-pipx` 只做 `notebooklm skill install`；单组件模式才 `pipx upgrade`。pipx 非 no-op（实测 1.7–9.6s）。

## npx skills 管理的技能

- 脚本用 `npx -y skills@latest`，不依赖全局安装；`~/.agents/.skill-lock.json` 不存在时直接跳过（退出 0），不中断全量流程。
- 必须显式 `-g`：cwd 是 `$HOME` 时 `$HOME/.agents/skills` 会被 `hasProjectSkills()` 认成 project skills。
- 并发降为 2（`SKILLS_CLONE_CONCURRENCY`）：上游默认 4 路并发，走代理时握手容易被掐断报 `gnutls_handshake() failed`。降并发比事后重试更根本。
- 首轮失败降为单路并发整轮重跑一次。update 是幂等的，已最新的 skill 会被跳过，不必解析输出定位具体哪一项。
- 上游行为：stdin 非 TTY 时已删除的 skill 只提示不删除。

## OpenDesign

- 安全闸门：工作区不干净 / 无上游 / pull 失败 / 构建失败 → 停下报告，**绝不** stash/reset/clean/强制合并。
- 重启策略：仅当更新前服务在运行时才重启；原本未运行则只构建、不擅自拉起。
- **重跑安全性**：构建失败时旧服务已停、仓库已 pull 到新提交。脚本用状态文件（`$TMPDIR/update-all-opendesign.state`）记录「本次更新前是否在运行」，重跑时沿用该值并恢复服务。修好构建后直接重跑脚本即可，无需人工 tmux 起。
- 无新提交但生产不健康时：`was_running=1` 会继续构建并启动以恢复服务；`was_running=0` 只诊断不拉起。
- 启动需 15–25s 才就绪，脚本最多等约 40s 再判定健康。
