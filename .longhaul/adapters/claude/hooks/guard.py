#!/usr/bin/env python3
"""PreToolUse guard: workers must not write protected paths; nobody but a human edits SPEC.md and sources/.
Duplicated in scripts/verify (protected-paths) for harnesses without hooks.
Bash: workers and reviewers run nothing in the background (it outlives them and nobody reads it);
nobody removes Docker resources of other projects on a shared machine; with verify = "ci" nobody runs the heavy
([heavy] of .longhaul/verify.toml: Playwright, `scripts/verify --local`) outside CI — it goes to CI.
What counts is what a command runs: quoted text and the arguments of read-only commands do not.
A worker writes only inside its own worktree (of `.longhaul/` — only `.longhaul/tmp/`)."""
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(os.environ.get("CLAUDE_PROJECT_DIR", Path(__file__).resolve().parents[4]))
sys.path.insert(0, str(ROOT / "scripts"))
from lhlib import HUMAN_ONLY, project_conf, under, verify_mode, worker_may_not_write  # noqa: E402

data = json.load(sys.stdin)
if os.environ.get("LONGHAUL_HOOK_LOG"):
    with open(os.environ["LONGHAUL_HOOK_LOG"], "a") as f:
        f.write(json.dumps(data, ensure_ascii=False) + "\n")
inp = data.get("tool_input") or {}
role = data.get("agent_type") or ""
if not role and not os.environ.get("LONGHAUL_ROLE"):  # the lead acts: the board shows how long ago (wake.mjs)
    try:
        (ROOT / ".longhaul" / "tmp").mkdir(parents=True, exist_ok=True)
        (ROOT / ".longhaul" / "tmp" / "lead.active").touch()
    except OSError:
        pass


def deny(msg):
    print(f"Longhaul: {msg}", file=sys.stderr)
    sys.exit(2)


READ = (r"\s*(?:rtk\s+(?:proxy\s+)?)?(?:cat|head|tail|wc|ls|rg|grep|egrep|fgrep|find|tree|diff|cmp|stat|file|nl|uniq|cut|tr|jq|"
        r"read|sed\s+-n\s+[\d,$+;p]+(?!.*\s-)|git(?:\s+-C\s+\S+|\s+--no-pager)*\s+"
        r"(?:diff|log|show|blame|grep|status|ls-files|merge-base|rev-parse|add|commit|restore|checkout|rm|mv))(?=\s|$)")
READ_RUNS = r"\s--(?!no-pager\b)\S*(?:pre|program|bin|pager|exec|ext-diff)\b|\s-(?:exec|ok)|\s-\w*O"  # options that start a program
SED_PRINT = r"(?:(?:\d+|\$|/[^/\n]*/)(?:,(?:\+?\d+|\$|/[^/\n]*/))?p;?\s*)+"
QUOTED = (r"\\.|(?<![^\s;&|(])#[^\n]*|\$'(?:\\.|[^'\\])*'|'[^']*'|" r'"(?:\\.|[^"\\])*"')  # \x, comment, $'…', '…', "…"
SUBST = r"(?<!\\)\$\(([^()]*(?:\([^()]*\)[^()]*)*)\)|(?<!\\)`([^`]*)`"


def launched(cmd):
    """The text of a command that runs something: without quoted text and without read-only commands (`git diff -- e2e/x.ts`,
    `cat`, `sed -n 1,9p`); plus the bodies of `bash -c "…"`, `eval "…"` and `"$(…)"`. When in doubt (a pipe into something
    that is not read-only, a heredoc, an output file, an unclosed quote) nothing is left out as read-only."""
    quotes = []

    def mask(m):
        s = m[0]
        if s[0] in "\\#":
            return re.sub(r"['\"]", "", s)
        quotes.append(s)
        return "p" if re.fullmatch(SED_PRINT, s[1:-1]) else f"\0{len(quotes) - 1}\0"

    bare = re.sub(QUOTED, mask, cmd.replace("\0", "").replace("\\\n", " "), flags=re.S)
    body = [quotes[int(n)].lstrip("$")[1:-1] for n in
            re.findall(r"(?<![\w.-])(?:(?:ba|z|da)?sh\b[^\0;&|\n]*?\s-\w*c|eval)\s+\0(\d+)\0", bare)]
    for q in quotes:
        if q[0] == '"' and "<<" not in q:  # a heredoc in quotes is text: git commit -m "$(cat <<'EOF' …)"
            body += [a or b for a, b in re.findall(SUBST, q)]
    bare = re.sub(r"\d?>&\d|[&\d]?>>?\s*/dev/null", "", bare)
    parts = re.split(r"(\|\||&&|\|&?|[;&\n])", bare)
    seps, segs = ["", *parts[1::2]], parts[::2]
    reads = [bool(re.match(READ, s)) and not re.search(READ_RUNS, s)
             and not re.search(r"[`()<>]", re.sub(rf"\$\({READ}[^()`<>]*\)", "", s)) for s in segs]
    if re.search(r"['\"]|<<", bare) or any(sep in ("|", "|&") and not r for sep, r in zip(seps, reads)):
        reads = [False] * len(segs)
    text = "".join(sep + ("" if r else s) for sep, s, r in zip(seps, segs, reads))
    return "\n".join([re.sub(r"\0\d+\0", "''", text), *map(launched, body)])


def npm_bodies(cmd, cwd):
    """Bodies of the package.json scripts a command runs (`npm test`, `npm run -s e2e`, `pnpm e2e`), nested ones too:
    `npm test` may start Playwright."""
    f = Path(cwd) / "package.json"
    try:
        scripts = json.loads((f if f.is_file() else ROOT / "package.json").read_text()).get("scripts") or {}
    except (OSError, ValueError, AttributeError):
        return []
    out, todo = [], [cmd]
    while todo and len(out) < 20:
        for name in re.findall(r"\b(?:npm|pnpm|yarn)\s+(?:-\S+\s+)*(?:run(?:-script)?\s+(?:-\S+\s+)*)?([\w:.-]+)", todo.pop()):
            body = scripts.get("test" if name == "t" else name)
            if isinstance(body, str) and body not in out:
                out.append(body)
                todo.append(body)
    return out


def heavy(cmd, cwd):
    """Why a command is too heavy for this machine (verify = "ci", $CI unset), or None. Patterns: [heavy] of
    .longhaul/verify.toml, over what the command runs (`launched`)."""
    if os.environ.get("CI") or verify_mode() != "ci":
        return None
    bare = launched(cmd)
    if re.search(r"\bverify\b[^;&|\n]*\s--local\b", bare):
        return "`scripts/verify --local` — полный прогон для человека; тебе — `scripts/verify` (набор --fast)"
    conf = project_conf()[0].get("heavy") or {}
    text = "\n".join([bare, *npm_bodies(bare, cwd)])
    hit = next((p for p in conf.get("deny") or [] if re.search(p, text)), None)
    if not hit:
        return None
    serial = conf.get("serial") or ""
    if serial and re.search(serial, "\n".join([cmd, *npm_bodies(bare, cwd)])):
        if re.search(r"--workers[= ]1\b|(^|\s)-j ?1\b", cmd):
            return None
        return f"живые e2e (`{serial}`) — только по одному: добавь `--workers=1`"
    return f"`{hit}` (тяжёлое по [heavy] в .longhaul/verify.toml)"


if data.get("tool_name") == "Bash":
    cmd = inp.get("command") or ""
    why = heavy(cmd, data.get("cwd") or ROOT)
    if why:
        hint = (project_conf()[0].get("heavy") or {}).get("hint") or ""
        deny(f"{why}. Тяжёлое (браузеры, полный verify) — в CI, не на этой машине: push ветки и "
             f"`scripts/hydrate ci <sha>`{f', или `{hint}`' if hint else ''}. Человек в своём терминале может сам.")
    if role in ("worker", "reviewer") and inp.get("run_in_background"):
        deny("воркеру и ревьюеру фоновые команды запрещены: запусти в этом вызове и дождись (timeout до 10 мин).")
    if re.search(r"\bdocker\s+(system|volume|image|container|network|builder)\s+prune\b", cmd) or (
            re.search(r"\bdocker\s+(rm|rmi|kill|stop|volume\s+rm|network\s+rm)\b", cmd)
            and ROOT.name.lower() not in cmd.lower()):
        deny(f"Docker общий с другими проектами: удалять и останавливать можно только ресурсы `{ROOT.name}` "
             "(`docker compose ...` из папки проекта или имя с префиксом проекта).")
    sys.exit(0)

target = inp.get("file_path") or inp.get("notebook_path")
if not target:
    sys.exit(0)
p = Path(target)
p = p if p.is_absolute() else Path(data.get("cwd") or ROOT) / p
repo = next((d for d in [p.parent, *p.parent.parents] if (d / ".git").exists()), ROOT)
try:
    rel = p.resolve().relative_to(repo.resolve()).as_posix()
except ValueError:
    sys.exit(0)
own = None
if role == "worker" and data.get("cwd"):
    cwd = Path(data["cwd"]).resolve()
    own = next((d for d in [cwd, *cwd.parents] if (d / ".git").exists()), None)
    if own and own.resolve() != repo.resolve():
        deny(f"{p} — вне твоей рабочей папки {own}. Воркер читает и пишет только в своей worktree.")
if under(rel, HUMAN_ONLY):
    print(f"Longhaul: {rel} меняет только человек. Зафиксируй дыру в docs/spec/ASSUMPTIONS.md.", file=sys.stderr)
    sys.exit(2)
scratch = own and rel.startswith(".longhaul/tmp/")  # the worker's own temporary files, gitignored
if role in ("worker", "reviewer") and worker_may_not_write(rel) and not scratch:
    print(f"Longhaul: {rel} — защищённый путь, воркеру только чтение. Нужна правка — задача decision для лида.",
          file=sys.stderr)
    sys.exit(2)
sys.exit(0)
