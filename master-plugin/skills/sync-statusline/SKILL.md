---
name: sync-statusline
description: 按白名单同步 ~/.claude/statusline.zsh 的斜杠命令速查。默认保留 Skills 提示，常用 Mod 入口由 Powerline 提供。触发词：同步状态栏、statusline 命令、状态栏命令过期。
argument-hint: [无参数]
allowed-tools: Bash Read Edit
---

# sync-statusline — 状态栏命令同步

更新 `~/.claude/statusline.zsh` 的两组命令速查。默认显示 Skills 提示。优化和派发通过 Powerline 操作，词库用 `/prompts` 打开。

## 状态信息和可选速查

| 行 | 内容 | 本技能是否管 |
| --- | --- | --- |
| 1 | 模型 \| 上下文 \| 目录 | ❌（引擎的 stdin JSON） |
| 2 | 按白名单显示的 Mod 命令 | ✅ `# >>> sync-statusline: mods >>>` 标记之间 |
| 3 | 按白名单显示的技能命令 | ✅ `# >>> sync-statusline: plugin >>>` 标记之间 |

第 2 行用 ` | ` 分隔外部 Mod 和仓库内 Mod，两组分别由 `labels.txt` 的 `mods` 和 `ownmods` 分节配置。当前两组都留空，所以第 2 行为空串。

## 核心设计：分工

| 项 | 谁管 | 为什么 |
| --- | --- | --- |
| **命令名** | 脚本自动扫描 | 变更机械；源码里就有 |
| **显示文本** | 人工维护 `scripts/labels.txt` | 源码里的 `description` 是**写给模型读的英文长句**，不适合放状态栏，需润色成简短中文 |
| **显示顺序** | `labels.txt` 的行序 | 顺带解决排序 |
| **显示哪些** | `labels.txt` 即**白名单** | 未列出的命令**不显示**（想显示就补一行） |

> 白名单语义很重要：想隐藏某命令（如 `/push`、`/update-all`）只需**不写它**，不必改脚本。

## 命令名怎么扫

- **mod**（第 2 行）：读 `~/.claude/settings.json` 的 `enabledPlugins`（值为 `true` 才算启用），再按 `~/.claude/plugins/installed_plugins.json` 的 `installPath` 定位**实际加载的那份**插件目录（缓存下同一插件并存多个版本，按字符串排序会取到旧版），凡 `hooks/hooks.json` 含 `modules` 键的才是 mod，然后从 module 源码正则提取 `command.register({ name: '...' })` 的 name，并递归跟进其相对 `import`（入口通常只 import 各 mod）。
- **技能**（第 3 行）：从已启用的 `master-plugin` 安装目录查找 `skills/*/SKILL.md`。找不到安装目录里的技能时，扫描当前脚本所在的技能包；两处都找不到时保留原速查行。

## labels.txt 格式

```
# --- mods ---
files	/files [目录|文件]:项目文件浏览器
md	/md <路径>:md 阅读器

# --- ownmods ---
prompts	/prompts [关键词]:提示词库

# --- plugin ---
explain	/master-plugin:explain 解释选中代码
```

- 每行：`命令名<TAB>显示文本`（**制表符分隔，不是空格**）
- 分节标记决定命令归到哪一行：
  - `# --- mods ---` → 第 2 行前半（外部 mod）
  - `# --- ownmods ---` → 第 2 行后半（仓库内 Mod），与前半用 ` | ` 分隔
  - `# --- plugin ---` → 第 3 行（`master-plugin` 的技能）
- 行序 = 状态栏里的顺序
- `#` 开头为注释

## 执行

Claude Code 会在每次调用时提供 `${CLAUDE_SKILL_DIR}`。在 Codex 中，把示例中的 `/实际路径/sync-statusline` 替换成当前技能入口所在的绝对目录。

```bash
bash "${CLAUDE_SKILL_DIR:-/实际路径/sync-statusline}/scripts/sync-statusline.sh" --dry-run
bash "${CLAUDE_SKILL_DIR:-/实际路径/sync-statusline}/scripts/sync-statusline.sh"
```

脚本幂等：重复运行结果一致。写入前检查四个哨兵注释都在，缺任何一个就报错退出（不会静默改错位置）。

## 加新命令

1. 在 `labels.txt` 的对应分节里补一行 `命令名<TAB>显示文本`（想让它显示才要补）
2. 跑脚本

## 注意

- **不要手改** statusline.zsh 哨兵注释之间的行——会被下次运行覆盖
- 改 `labels.txt` 后**必须重跑脚本**，否则状态栏不更新
- 脚本只读插件源码，不执行任何 mod 代码
