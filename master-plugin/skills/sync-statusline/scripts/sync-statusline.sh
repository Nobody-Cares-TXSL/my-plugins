#!/usr/bin/env bash
# sync-statusline.sh — 自动同步 ~/.claude/statusline.zsh 的斜杠命令速查行
#
# 原理：
#   命令名   扫描已启用插件的实际安装副本，读取 Mod 注册命令和 master-plugin 的技能
#   显示文本  人工维护（scripts/labels.txt 的「命令名<TAB>显示文本」映射表）
#   显示顺序  也由 labels.txt 的行序决定
#
# 用法：bash sync-statusline.sh [--dry-run]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LABELS="$SCRIPT_DIR/labels.txt"
STATUSLINE="$HOME/.claude/statusline.zsh"
SETTINGS="$HOME/.claude/settings.json"
CACHE="$HOME/.claude/plugins/cache"
INSTALLED="$HOME/.claude/plugins/installed_plugins.json"

DRY_RUN=0
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=1

for f in "$LABELS" "$STATUSLINE" "$SETTINGS"; do
    [[ -f "$f" ]] || { echo "缺少文件: $f" >&2; exit 1; }
done

# ---------- 1. 扫描命令名 ----------

detected=$(python3 - "$SETTINGS" "$CACHE" "$INSTALLED" "$SCRIPT_DIR/../.." <<'PYEOF'
import json, re, sys
from pathlib import Path

settings_path, cache_path, installed_path, local_skills = map(Path, sys.argv[1:])
enabled = json.loads(settings_path.read_text(encoding="utf-8")).get("enabledPlugins", {})

# hooks.json 的 modules 通常只指向一个统一入口（register.js），真正的 mod 在它的 import 里。
# 因此要顺着相对 import 递归，否则只能扫到入口文件自身注册的命令。
IMPORT_RE = re.compile(r"""^\s*import\s[^'"]*['"](\.{1,2}/[^'"]+)['"]""", re.M)
REGISTER_RE = re.compile(r"command\.register\(\s*\{(.*?)\}", re.S)
NAME_RE = re.compile(r"""name:\s*['"]([^'"]+)['"]""")

# 缓存目录按版本号并列（2.0.9 / 2.0.10 / 2.0.27 ...），字符串排序会把 2.0.10 排在
# 2.0.27 之后、2.0.9 之前，取到的往往是旧版本。权威来源是 installed_plugins.json 的
# installPath：它记录 CLI 实际加载的那一份。
installed = {}
try:
    for pid, entries in json.loads(installed_path.read_text(encoding="utf-8")).get("plugins", {}).items():
        for e in entries:
            p = e.get("installPath")
            if p:
                installed[pid] = Path(p)
except Exception:
    pass  # 读不到就退回扫缓存目录

mod_names, skill_names = set(), set()
for pid, is_enabled in enabled.items():
    if not is_enabled:
        continue
    name, _, market = pid.rpartition("@")
    root = installed.get(pid)
    if root is None:
        root = next(iter(sorted((cache_path / market / name).glob("*/"))), None)
    if root is None or not root.is_dir():
        continue
    if name == "master-plugin":
        skill_names.update(skill.parent.name for skill in (root / "skills").glob("*/SKILL.md"))
    hj = root / "hooks" / "hooks.json"
    if not hj.is_file():
        continue
    try:
        mods = json.loads(hj.read_text(encoding="utf-8")).get("modules")
    except Exception:
        continue
    if not mods:
        continue  # 不是 mod

    visited, queue = set(), [root / "hooks" / mp for mp in mods]
    while queue:
        src = queue.pop(0)
        if src in visited or not src.is_file():
            continue
        visited.add(src)
        text = src.read_text(encoding="utf-8")
        for m in REGISTER_RE.finditer(text):
            nm = NAME_RE.search(m.group(1))
            if nm:
                mod_names.add(nm.group(1))
        for rel in IMPORT_RE.findall(text):
            queue.append((src.parent / rel).resolve())
if not skill_names:
    skill_names.update(skill.parent.name for skill in local_skills.glob("*/SKILL.md"))
for name in sorted(mod_names):
    print(f"mod\t{name}")
for name in sorted(skill_names):
    print(f"skill\t{name}")
PYEOF
)

mod_cmds=$(awk -F '\t' '$1 == "mod" { print $2 }' <<<"$detected")
plugin_cmds=$(awk -F '\t' '$1 == "skill" { print $2 }' <<<"$detected")

# ---------- 2. 按 labels.txt 的分节与行序生成两行 ----------
# labels.txt 用 "# --- mods ---" / "# --- ownmods ---" / "# --- plugin ---" 标记分节，
# 节内行序即状态栏里的顺序。
#   mods    外部 mod 的命令   -> 第 2 行前半
#   ownmods 仓库内 Mod 的命令     -> 第 2 行后半，与前半之间用 " | " 分隔
#   plugin  master-plugin 的技能 -> 第 3 行

build_line() {
    local detected="$1" section="$2"
    local out="" cur="" c label
    # 先按 labels.txt 顺序输出本节的条目（仅当该命令确实被检测到）
    while IFS=$'\t' read -r c label; do
        case "$c" in
            "# --- mods ---")    cur=mods;    continue ;;
            "# --- ownmods ---") cur=ownmods; continue ;;
            "# --- plugin ---")  cur=plugin;  continue ;;
            \#*) continue ;;
        esac
        [[ -z "$c" || "$cur" != "$section" ]] && continue
        grep -qxF "$c" <<<"$detected" || continue
        out="${out:+$out · }$label"
    done < "$LABELS"
    # labels.txt 即白名单：未列出的命令不显示（想显示就补一行）
    printf '%s' "$out"
}

line2=$(build_line "$mod_cmds" mods)
ownmods_line=$(build_line "$mod_cmds" ownmods)
[[ -n "$ownmods_line" ]] && line2="${line2:+$line2 | }$ownmods_line"
line3=$(build_line "$plugin_cmds" plugin)

# ---------- 3. 写回 statusline.zsh（哨兵注释之间替换） ----------

BEGIN_MODS="# >>> sync-statusline: mods >>>"
END_MODS="# <<< sync-statusline: mods <<<"
BEGIN_PLUGIN="# >>> sync-statusline: plugin >>>"
END_PLUGIN="# <<< sync-statusline: plugin <<<"

for marker in "$BEGIN_MODS" "$END_MODS" "$BEGIN_PLUGIN" "$END_PLUGIN"; do
    grep -qF "$marker" "$STATUSLINE" || {
        echo "哨兵注释缺失: $marker" >&2
        echo "请先在 statusline.zsh 里给第 2、3 行加上成对标记。" >&2
        exit 1
    }
done

echo "第 2 行: $line2"
if [[ -n "$plugin_cmds" ]]; then
    echo "第 3 行: $line3"
else
    echo "第 3 行: 未找到技能，保留原内容"
fi

if (( DRY_RUN )); then
    echo "（--dry-run：未写入）"
    exit 0
fi

tmp=$(mktemp)
awk -v bm="$BEGIN_MODS" -v em="$END_MODS" -v bp="$BEGIN_PLUGIN" -v ep="$END_PLUGIN" -v l2="$line2" -v l3="$line3" -v skills="$plugin_cmds" '
    $0 == bm { print; print "local line2=\"" l2 "\""; skip=1; next }
    $0 == em { skip=0 }
    $0 == bp && skills != "" { print; print "local line3=\"" l3 "\""; skip=1; next }
    $0 == ep { skip=0 }
    !skip { print }
' "$STATUSLINE" > "$tmp"

mv "$tmp" "$STATUSLINE"
echo "已写入 $STATUSLINE"
