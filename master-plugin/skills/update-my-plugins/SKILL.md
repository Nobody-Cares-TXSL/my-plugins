---
name: update-my-plugins
description: 优化 my-plugins 中的技能或 Claude Code Mod，确认提交和推送后刷新目标插件
argument-hint: <技能或 Mod 名> <优化说明>
allowed-tools: Read Edit Write Bash AskUserQuestion
---

# update-my-plugins — 插件维护与发布

## 1. 定位工作仓库与目标

在 `/home/duan/plugins` 修改源码。先核对 `git remote get-url origin` 指向 `Nobody-Cares-TXSL/my-plugins`，记录 `git status --short` 中已有的改动。`~/.claude/plugins/marketplaces/my-plugins` 是市场安装副本。

从用户消息读取技能或 Mod 名和优化说明。Claude Code CLI 也可从 `$ARGUMENTS` 读取。目标或范围不清楚时，向用户确认。

查看根目录的 `CLAUDE.md` 及 `README.md`。按目标确定源码入口和发布包。

- 技能位于 `master-plugin/skills/<技能名>/SKILL.md`，发布包是 `master-plugin`。
- Mod 位于 `plugins/<Mod 名>/`，从该目录的 `hooks/hooks.json` 找入口，发布包名与 Mod 名一致。

准备修改前读完入口和相关文件。

## 2. 修改和验证

按用户指定范围修改目标插件，随改动同步受影响的脚本、参考资料、测试和文档。Mod 行为说明位于 `plugins/README.md`。运行与变更对应的检查。

发布已有插件的改动前，把目标插件清单里的 `version` 补丁版本号加一。双端插件同时更新该目录下的 `.claude-plugin/plugin.json` 和 `.codex-plugin/plugin.json`。

## 3. 确认并发布

读取工作仓库的 `master-plugin/skills/push/SKILL.md`，按其中的确认、精确暂存、提交和推送流程执行。用当前宿主的询问工具或对话向用户分别确认提交和推送。等推送成功后再刷新安装。

## 4. 刷新当前端已安装的目标插件

用 `claude plugin list` 或 `codex plugin list --marketplace my-plugins --json` 核对发布包是否已安装。发布包在当前端可用且已安装时，刷新它的安装。远程 Git 市场先刷新目录，本地市场直接使用已更新的工作副本。

- Claude Code：`claude plugin marketplace update my-plugins`，然后 `claude plugin update <发布包名>@my-plugins`。
- Codex：`codex plugin marketplace upgrade my-plugins`，然后 `codex plugin add <发布包名>@my-plugins`。

两端的市场都指向远程 Git 仓库 `Nobody-Cares-TXSL/my-plugins`，所以刷新前必须先刷新市场目录——直接 `plugin add` 拿的是旧快照。

Codex 侧的市场在 `~/.codex/config.toml` 里配置：

```toml
[marketplaces.my-plugins]
source_type = "git"
source = "https://github.com/Nobody-Cares-TXSL/my-plugins.git"
```

`source_type = "local"` 时代码取工作副本、不需要刷新目录，改成 `git` 后 `codex plugin marketplace upgrade` 才有意义。

### 核对落地：看 commit sha，不只看版本号

市场模式下 `claude plugin update` **只按版本号判定**，版本号没变就静默不重装。所以改了代码但漏 bump 版本号时，用户永远拿不到新副本，命令还会报「已是最新」。

刷新后核对 `~/.claude/plugins/installed_plugins.json` 里的 `gitCommitSha`：

```bash
python3 -c "
import json
d = json.load(open('$HOME/.claude/plugins/installed_plugins.json'))
for k, v in sorted(d['plugins'].items()):
    if k.endswith('@my-plugins'):
        print(k, v[0].get('version'), v[0].get('gitCommitSha', '')[:8])
"
```

sha 与本次提交的 hash 一致才算落地。不一致说明版本号没 bump 或更新没执行，补 bump 后重新发布。

从插件列表核对目标状态，抽查已加载副本包含改动。需要重开会话时告知用户。汇报改动、提交 hash、推送和刷新状态。
