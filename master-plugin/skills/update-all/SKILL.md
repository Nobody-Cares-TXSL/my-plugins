---
name: update-all
description: 全量或单项更新 Claude Code 和 Codex 插件、npm/pipx/uv tool 包、agent-reach、notebooklm、npx skills、opencode、omp、pi 等工具链；全量后同步 Obsidian 文档。传 finesse-term 时同步 prompt-optimize 内嵌技能的上游源码。传 add 加需求时按需求新增一个更新步骤。
argument-hint: [add <需求>|plugins|opencode|omp|pi|opendesign|agent-reach|notebooklm|skills|finesse-term|npm|pipx|uv|hard]
allowed-tools: Bash Read Edit Write AskUserQuestion TaskCreate TaskUpdate
---

# update-all — 工具链更新

更新本地开发工具链。无参数时全量更新（并发）并同步 Obsidian 文档；传组件名时只更新该组件；传 `add <需求>` 时按需求新增一个更新步骤。

## 参数解析

Claude Code 从 `$ARGUMENTS` 读取组件名，Codex 从用户消息读取。第一个词为可选的组件名或子命令：

- **无参数** → 全量流程
- **`add`** → 新增子命令，其余内容全是需求文本，见 [references/add-component.md](references/add-component.md)
- **合法组件名** → 单组件流程（只跑该组件脚本，跳过快照与文档）
- **未知组件名 / 多余参数** → 输出下方组件清单并终止，不回退全量

「资源锁」列决定新组件挂哪条 lane，`add` 会读它；现有行按各自实际约束填写。

| 组件名 | 脚本 | 更新内容 | 资源锁 |
|--------|------|---------|--------|
| `plugins` | `update-plugins.sh` | 已启用 Claude Code 与 Codex 插件 | `none` |
| `opencode` | `update-opencode.sh` | opencode CLI 二进制 | `none` |
| `omp` | `update-omp.sh` | omp（`@oh-my-pi/pi-coding-agent`，bun 全局，自更新） | `none` |
| `pi` | `update-pi.sh` | pi coding agent（自更新） | `none` |
| `opendesign` | `update-opendesign.sh` | OpenDesign 源码更新 + 生产构建/按需重启 | `exclusive` |
| `agent-reach` | `update-agent-reach.sh` | agent-reach CLI + skill | `pipx-venv` |
| `notebooklm` | `update-notebooklm.sh` | notebooklm CLI + skill | `pipx-venv` |
| `skills` | `update-agent-skills.sh` | `npx skills` 管理的 `~/.agents/skills` 技能 | `npm-cache` |
| `finesse-term` | `update-finesse-term.sh` | 同步 `~/plugins` 源码中的内嵌技能；已安装副本随 `prompt-optimize` 的市场版本更新 | `none` |
| `npm` | `update-npm.sh` | npm 全局包 | `npm-cache` |
| `pipx` | `update-pipx.sh` | pipx 安装的 CLI | `pipx-venv` |
| `uv` | `uv tool upgrade --all` | uv tool 安装的 CLI（harlequin、laya、paper-search-mcp 等） | `none` |
| `hard` | `check-hard-updates.sh` | 散装二进制（只检查，需手动安装） | `none` |

## 全量流程（无参数）

### 1. 跑编排脚本

```bash
bash "${CLAUDE_SKILL_DIR:-/实际路径/update-all}/scripts/update-all.sh"
```

用 `run_in_background: true` 执行——快网络约 **5 分钟**，慢代理网络下载步骤会拖长，可达 20+ 分钟。转后台不等于失败。

编排脚本内部按三条 lane 并发：pipx 系与各 CLI、npm 系、uv + OpenDesign。**pipx 三步必须串行**（共用同一批 venv），**npm 与 npx skills 必须串行**（共用 npm cache）。脚本会做代理预检、前后快照，并给出固定退出码。

若当前环境注册了 `TaskCreate`/`TaskUpdate`，创建一个任务并在其完成时更新状态；未注册则顺序执行并在结束时简报。两种方式结果等价。

### 2. 按退出码决定下一步

| 退出码 | 含义 | 动作 |
|---|---|---|
| 0 | 全部成功或无更新 | 继续第 3 步 |
| 1 | 有非关键组件失败 | 展示失败组件（输出里有清单）；**只对成功的组件**更新文档；简报注明失败项 |
| 2 | 关键失败（代理 / 快照 / OpenDesign） | **停止**。展示日志路径，不更新文档。OpenDesign 失败时说明「构建已中断，修好后重跑脚本会自动恢复服务」 |

脚本会打印 `SNAPSHOT_BEFORE` / `SNAPSHOT_AFTER` 两个路径，用它们做变更对比。

### 3. 散装二进制

```bash
bash "${CLAUDE_SKILL_DIR:-/实际路径/update-all}/scripts/check-hard-updates.sh"
```

只读扫描 + 查最新版 + AskUserQuestion 让用户勾选 + 下载到 `~/下载`，**由用户手动安装**。完整流程与五类更新方式见 [references/hard-binaries.md](references/hard-binaries.md)。

### 4. 更新 Obsidian 文档

基于两份快照的变更摘要，更新 `~/Project/obsidian/04 调研/工具栈/README.md`。字段细节与原则见 [references/obsidian-docs.md](references/obsidian-docs.md)。

### 5. 完成提示

```
全部更新完成！运行 /reload-plugins 使新版本生效。
```

## 单组件流程（传组件名）

只执行参数解析表中该组件对应的脚本：

```bash
bash "${CLAUDE_SKILL_DIR:-/实际路径/update-all}/scripts/<脚本>"
```

- **不做**版本快照、**不做**变更摘要对比、**不做** Obsidian 文档更新
- 完成后输出：`<组件名> 更新完成。`
- 若组件为 `plugins`，追加提示：`运行 /reload-plugins 使新版本生效。`
- 若组件为 `finesse-term`，报告同步后的上游提交和工作区路径。发布这项更新按仓库的 `prompt-optimize` 发版流程执行。

`agent-reach` 和 `notebooklm` 在单组件模式下会连 CLI 一起升（不带 `--skip-pipx`）；全量流程由编排脚本统一处理 pipx 重复升级。

## 参考

按需查阅，不必预先加载：

- [references/add-component.md](references/add-component.md) — `add` 子命令：判重叠、出计划、写入与验证
- [references/component-notes.md](references/component-notes.md) — 各组件的已知坑与实测数据
- [references/environment.md](references/environment.md) — nvm 懒加载、代理、超时表、终端文档边界
- [references/paths.md](references/paths.md) — 组件的配置路径与源仓库对照表
- [references/hard-binaries.md](references/hard-binaries.md) — 散装二进制的完整流程
- [references/obsidian-docs.md](references/obsidian-docs.md) — Obsidian 文档更新细则
