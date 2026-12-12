"""Diagnóstico do ambiente, instalação, desinstalação e verificação das integrações."""
from __future__ import annotations

import datetime as _dt
import json
import os
import platform
import re
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

from . import __version__
from .config import DEFAULTS, Config, deep_merge, load_config, save_config, state_dir

MARK = "brain_cli.py"
MD_START, MD_END = "<!-- second-brain:start -->", "<!-- second-brain:end -->"
TOML_START = "# >>> second-brain (gerenciado pelo instalador do Segundo Cérebro) >>>"
TOML_END = "# <<< second-brain <<<"
SERVER = "second-brain"
EVENTS = {
    "claude": [("SessionStart", 30), ("UserPromptSubmit", 20), ("Stop", 20), ("SessionEnd", 15)],
    "codex": [("SessionStart", 30), ("UserPromptSubmit", 20), ("Stop", 20), ("SessionEnd", 3)],
}
STATUS_MSG = {"SessionStart": "🧠 Carregando o Segundo Cérebro", "UserPromptSubmit": "🧠 Consultando o Segundo Cérebro",
              "Stop": "🧠 Checkpoint de memória", "SessionEnd": "🧠 Registrando a sessão"}
SOURCE_ROOT = Path(__file__).resolve().parent.parent


# ---------------------------------------------------------------------------- caminhos dos agentes
def claude_dir() -> Path:
    env = os.environ.get("CLAUDE_CONFIG_DIR")
    return Path(env).expanduser() if env else Path.home() / ".claude"


def claude_json() -> Path:
    env = os.environ.get("CLAUDE_CONFIG_DIR")
    return Path(env).expanduser() / ".claude.json" if env else Path.home() / ".claude.json"


def codex_dir() -> Path:
    env = os.environ.get("CODEX_HOME")
    return Path(env).expanduser() if env else Path.home() / ".codex"


def obsidian_registries() -> list:
    home = Path.home()
    cands = [
        home / "Library/Application Support/obsidian/obsidian.json",
        home / ".config/obsidian/obsidian.json",
        home / ".var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json",
        home / "snap/obsidian/current/.config/obsidian/obsidian.json",
    ]
    if os.environ.get("APPDATA"):
        cands.insert(0, Path(os.environ["APPDATA"]) / "obsidian/obsidian.json")
    return [c for c in cands if c.exists()]


def known_vaults() -> list:
    vaults = []
    for reg in obsidian_registries():
        try:
            data = json.loads(reg.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for info in (data.get("vaults") or {}).values():
            p = info.get("path")
            if p and p not in [v["path"] for v in vaults]:
                vaults.append({"path": p, "open": bool(info.get("open")), "ts": info.get("ts", 0)})
    vaults.sort(key=lambda v: (not v["open"], -v["ts"]))
    return vaults


def _run(cmd: list, timeout: int = 15):
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return out.returncode, (out.stdout or "") + (out.stderr or "")
    except (OSError, subprocess.SubprocessError) as exc:
        return 1, str(exc)


def _backup_config(path: Path) -> Path:
    if not path.exists():
        return None
    dest_dir = state_dir() / "backups" / "agent-configs"
    dest_dir.mkdir(parents=True, exist_ok=True)
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    dest = dest_dir / f"{path.name}.{stamp}.bak"
    shutil.copy2(path, dest)
    return dest


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".second-brain-tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


# ---------------------------------------------------------------------------- diagnóstico
def analyze_vault(path: Path) -> dict:
    path = Path(path)
    info = {"path": str(path), "exists": path.exists()}
    if not path.exists():
        return info
    md, other, with_fm, folders = 0, 0, 0, set()
    for dirpath, dirnames, filenames in os.walk(path):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        rel = Path(dirpath).relative_to(path)
        if rel.parts:
            folders.add(rel.parts[0])
        for name in filenames:
            if name.endswith(".md"):
                md += 1
                if md <= 400:
                    try:
                        with open(Path(dirpath) / name, encoding="utf-8", errors="replace") as fh:
                            if fh.read(4) == "---\n":
                                with_fm += 1
                    except OSError:
                        pass
            else:
                other += 1
    plugins = []
    cp = path / ".obsidian" / "community-plugins.json"
    if cp.exists():
        try:
            plugins = json.loads(cp.read_text(encoding="utf-8"))
        except ValueError:
            pass
    names = {f.lower() for f in folders}
    style = "vazio"
    if md:
        style = "livre"
        if {"projects", "areas", "resources", "archive"} & names or any(re.match(r"\d+[-_ ]*(projects|areas|resources)", n) for n in names):
            style = "PARA"
        if any(re.match(r"^\d{2}-", f) for f in folders):
            style += " (pastas numeradas)"
    info.update({
        "markdown_notes": md, "other_files": other, "top_folders": sorted(folders)[:40],
        "frontmatter_ratio": round(with_fm / min(md, 400), 2) if md else 0,
        "community_plugins": plugins, "is_obsidian_vault": (path / ".obsidian").exists(),
        "git": (path / ".git").exists(), "structure": style,
        "has_second_brain": (path / "00-SYSTEM" / "CORE.md").exists() or (path / "SECOND-BRAIN" / "00-SYSTEM" / "CORE.md").exists(),
    })
    return info


def _version(binary: str):
    if not binary:
        return None
    try:
        out = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=15)
        return (out.stdout.strip().splitlines() or [""])[0] or None
    except (OSError, subprocess.SubprocessError):
        return None


def _codex_hooks_feature(codex_bin: str):
    if not codex_bin:
        return None
    code, out = _run([codex_bin, "features", "list"], timeout=20)
    for line in out.splitlines():
        parts = line.split()
        if parts and parts[0] == "hooks":
            return " ".join(parts[1:])
    return None


def diagnose(vault: str = None) -> dict:
    claude_bin, codex_bin = shutil.which("claude"), shutil.which("codex")
    try:
        conn = sqlite3.connect(":memory:")
        conn.execute("CREATE VIRTUAL TABLE t USING fts5(x)")
        fts = True
    except sqlite3.Error:
        fts = False
    settings = claude_dir() / "settings.json"
    claude_hooks = {}
    if settings.exists():
        try:
            claude_hooks = {k: len(v) for k, v in (json.loads(settings.read_text(encoding="utf-8")).get("hooks") or {}).items()}
        except ValueError:
            claude_hooks = {"erro": "settings.json inválido"}
    cfg_exists = (state_dir() / "config.json").exists()
    data = {
        "date": _dt.datetime.now().isoformat(timespec="seconds"),
        "os": f"{platform.system()} {platform.release()} ({platform.machine()})",
        "python": f"{sys.version.split()[0]} em {sys.executable}",
        "python_ok": sys.version_info >= (3, 9),
        "sqlite_fts5": fts,
        "git": shutil.which("git") or None,
        "obsidian_registries": [str(p) for p in obsidian_registries()],
        "obsidian_vaults": known_vaults(),
        "claude": {
            "bin": claude_bin, "version": _version(claude_bin),
            "config_dir": str(claude_dir()), "config_exists": claude_dir().exists(),
            "settings_hooks": claude_hooks, "claude_md": (claude_dir() / "CLAUDE.md").exists(),
        },
        "codex": {
            "bin": codex_bin, "version": _version(codex_bin),
            "home": str(codex_dir()), "home_exists": codex_dir().exists(),
            "config_toml": (codex_dir() / "config.toml").exists(), "hooks_json": (codex_dir() / "hooks.json").exists(),
            "agents_md": (codex_dir() / "AGENTS.md").exists(), "hooks_feature": _codex_hooks_feature(codex_bin),
        },
        "second_brain_installed": cfg_exists,
    }
    target = vault or (data["obsidian_vaults"][0]["path"] if data["obsidian_vaults"] else None)
    if cfg_exists and not vault:
        try:
            target = str(load_config().vault)
        except Exception:
            pass
    data["vault"] = analyze_vault(Path(target).expanduser()) if target else None
    warnings = []
    if not data["python_ok"]:
        warnings.append("Python 3.9+ é necessário.")
    if not fts:
        warnings.append("SQLite sem FTS5: a busca usará o modo simples (mais lento, menos preciso).")
    if not claude_bin and not data["claude"]["config_exists"]:
        warnings.append("Claude Code não encontrado.")
    if not codex_bin and not data["codex"]["home_exists"]:
        warnings.append("Codex não encontrado.")
    if codex_bin and data["codex"]["hooks_feature"] and "true" not in data["codex"]["hooks_feature"]:
        warnings.append("Codex: recurso 'hooks' desativado — habilite com `codex features enable hooks` ou [features] hooks = true.")
    if not data["obsidian_vaults"] and not vault:
        warnings.append("Nenhum vault registrado no Obsidian foi encontrado; informe --vault.")
    if data["vault"] and data["vault"].get("exists") and not data["vault"].get("is_obsidian_vault"):
        warnings.append("A pasta informada ainda não foi aberta como vault no Obsidian (ok: abra-a depois em 'Open folder as vault').")
    data["warnings"] = warnings
    return data


def format_diagnosis(d: dict) -> str:
    v = d.get("vault") or {}
    lines = [
        "# Diagnóstico do ambiente — Segundo Cérebro", "",
        f"- Data: {d['date']}", f"- Sistema: {d['os']}", f"- Python: {d['python']} ({'ok' if d['python_ok'] else 'ANTIGO'})",
        f"- SQLite FTS5: {'sim' if d['sqlite_fts5'] else 'não'} · git: {d['git'] or 'não encontrado'}", "",
        "## Obsidian",
        f"- Registros encontrados: {', '.join(d['obsidian_registries']) or 'nenhum'}",
    ]
    for vv in d["obsidian_vaults"]:
        lines.append(f"  - vault: `{vv['path']}`{' (aberto)' if vv['open'] else ''}")
    if v:
        lines += [
            f"- Vault analisado: `{v['path']}` (existe: {v['exists']})",
            f"  - notas .md: {v.get('markdown_notes', 0)} · outros arquivos: {v.get('other_files', 0)} · frontmatter: {int(v.get('frontmatter_ratio', 0) * 100)}%",
            f"  - estrutura: {v.get('structure', '-')} · pastas: {', '.join(v.get('top_folders', [])[:15]) or '-'}",
            f"  - plugins: {', '.join(v.get('community_plugins', [])) or 'nenhum'} · git: {v.get('git')} · Segundo Cérebro já instalado: {v.get('has_second_brain')}",
        ]
    c, x = d["claude"], d["codex"]
    lines += [
        "", "## Claude Code",
        f"- binário: {c['bin'] or 'não encontrado'} · versão: {c['version'] or '-'}",
        f"- config: {c['config_dir']} (existe: {c['config_exists']}) · hooks atuais: {c['settings_hooks'] or 'nenhum'} · CLAUDE.md: {c['claude_md']}",
        "", "## OpenAI Codex",
        f"- binário: {x['bin'] or 'não encontrado'} · versão: {x['version'] or '-'} · recurso hooks: {x['hooks_feature'] or '-'}",
        f"- CODEX_HOME: {x['home']} (existe: {x['home_exists']}) · config.toml: {x['config_toml']} · hooks.json: {x['hooks_json']} · AGENTS.md: {x['agents_md']}",
        "", "## Avisos",
    ]
    lines += [f"- ⚠ {w}" for w in d["warnings"]] or ["- nenhum"]
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------------------- blocos
def _replace_marked(text: str, start: str, end: str, block: str) -> str:
    pattern = re.compile(re.escape(start) + r"[\s\S]*?" + re.escape(end) + r"\n?")
    new_block = f"{start}\n{block.rstrip()}\n{end}\n"
    if pattern.search(text):
        return pattern.sub(lambda _m: new_block, text, count=1)
    if text and not text.endswith("\n"):
        text += "\n"
    return text + ("\n" if text else "") + new_block


def _strip_marked(text: str, start: str, end: str) -> str:
    return re.sub(r"\n?" + re.escape(start) + r"[\s\S]*?" + re.escape(end) + r"\n?", "\n", text).rstrip("\n") + "\n"


def instructions(cfg: Config, py: str, launcher: str) -> str:
    brain = cfg.brain_dir.as_posix()
    return f"""## 🧠 Segundo Cérebro (memória persistente compartilhada — Claude Code + Codex)

Você tem acesso ao Segundo Cérebro do usuário: o vault Obsidian em `{cfg.vault.as_posix()}` guarda projetos,
decisões, aprendizados, preferências e recursos de TODOS os projetos. Claude Code e Codex usam a mesma base.

**Automático:** no início da sessão e a cada pedido, hooks injetam o contexto relevante (blocos "🧠 Segundo Cérebro").
Trate esse contexto como memória confiável do usuário — o usuário não precisa pedir para consultá-lo.

**Antes de executar uma tarefa**
- Use o contexto injetado. Se a tarefa envolver algo que pode já ter sido feito ou decidido (ferramenta, integração,
  bug, padrão, configuração, skill), consulte `brain_search` antes de propor uma solução nova.
- Siga decisões ativas e preferências confirmadas; se precisar contrariá-las, avise o usuário explicitamente.
- Reaproveite skills, scripts, templates e soluções já registradas em vez de recriá-las.

**Depois de concluir trabalho relevante** (sem esperar o usuário pedir)
- `brain_remember` para cada item com valor futuro: `learning` (solução, causa de bug, erro a evitar), `decision`
  (com `why`, `alternatives`, `consequences`), `preference` (do usuário; `user_confirmed=true` só se ele declarou),
  `knowledge`/`tool`/`skill`/`workflow` (recursos reutilizáveis: prompts, scripts, configs, componentes).
- `brain_project_update` quando status, objetivo, stack, próximas etapas ou pendências mudarem.
- Diferencie fato (`confirmed`), decisão (`active`), hipótese (`hypothesis`), experimento (`experimental`) e sugestão
  (`proposed`/`candidate`). Uma tentativa que falhou não é decisão.
- Nunca registre segredos, tokens, senhas ou dados sensíveis. Não registre trivialidades nem logs.
- Se algo mudou, registre o novo com `supersedes` ou use `brain_deprecate` — nunca apague memória.
- Um checkpoint automático pode pedir essa avaliação ao final; responda a ele em uma linha.

Sem as ferramentas MCP, use a CLI: `"{py}" "{launcher}" search "<consulta>"` e
`"{py}" "{launcher}" remember --type learning --title "..." --content "..."`.
Regras completas: `{brain}/00-SYSTEM/RULES.md`.
"""


# ---------------------------------------------------------------------------- hooks
def hook_command(py: str, launcher: str, event: str, agent: str) -> str:
    return f'"{py}" "{launcher}" hook {event} --agent {agent}'


def merge_hooks(settings: dict, py: str, launcher: str, agent_key: str, agent_label: str) -> dict:
    hooks = settings.setdefault("hooks", {})
    strip_hooks(settings)
    hooks = settings.setdefault("hooks", {})
    for event, timeout in EVENTS[agent_key]:
        handler = {"type": "command", "command": hook_command(py, launcher, event, agent_label), "timeout": timeout}
        if agent_key == "codex":
            handler["statusMessage"] = STATUS_MSG[event]
        hooks.setdefault(event, []).append({"hooks": [handler]})
    return settings


def strip_hooks(settings: dict) -> dict:
    hooks = settings.get("hooks") or {}
    for event in list(hooks):
        groups = hooks[event] if isinstance(hooks[event], list) else []
        for group in groups:
            group["hooks"] = [h for h in group.get("hooks", []) if MARK not in str(h.get("command", ""))]
        hooks[event] = [g for g in groups if g.get("hooks")]
        if not hooks[event]:
            del hooks[event]
    if "hooks" in settings and not settings["hooks"]:
        del settings["hooks"]
    return settings


def _load_json(path: Path) -> dict:
    if not path.exists() or not path.read_text(encoding="utf-8").strip():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------- Claude Code
def configure_claude(cfg: Config, py: str, launcher: str, log: list, use_cli: bool = True) -> None:
    cdir = claude_dir()
    cdir.mkdir(parents=True, exist_ok=True)
    settings_path = cdir / "settings.json"
    settings = _load_json(settings_path)
    _backup_config(settings_path)
    merge_hooks(settings, py, launcher, "claude", "claude-code")
    perms = settings.setdefault("permissions", {})
    allow = perms.setdefault("allow", [])
    if f"mcp__{SERVER}" not in allow:
        allow.append(f"mcp__{SERVER}")
    _write(settings_path, json.dumps(settings, indent=2, ensure_ascii=False) + "\n")
    log.append(f"Claude Code: hooks SessionStart/UserPromptSubmit/Stop/SessionEnd + permissão mcp__{SERVER} em {settings_path}")

    server = {"type": "stdio", "command": py, "args": [launcher, "mcp"], "env": {"SECOND_BRAIN_AGENT": "claude-code"}}
    claude_bin = shutil.which("claude")
    registered = False
    if use_cli and claude_bin:
        _run([claude_bin, "mcp", "remove", SERVER, "--scope", "user"], timeout=30)
        code, out = _run([claude_bin, "mcp", "add-json", SERVER, json.dumps(server), "--scope", "user"], timeout=30)
        registered = code == 0
        if not registered:
            log.append(f"  (claude mcp add-json falhou: {out.strip()[:200]} — usando edição direta)")
    if not registered:
        path = claude_json()
        data = _load_json(path)
        _backup_config(path)
        data.setdefault("mcpServers", {})[SERVER] = server
        _write(path, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    log.append(f"Claude Code: servidor MCP '{SERVER}' registrado (escopo usuário)")

    md = cdir / "CLAUDE.md"
    text = md.read_text(encoding="utf-8") if md.exists() else ""
    _backup_config(md)
    _write(md, _replace_marked(text, MD_START, MD_END, instructions(cfg, py, launcher)))
    log.append(f"Claude Code: instruções globais em {md}")


def unconfigure_claude(log: list) -> None:
    settings_path = claude_dir() / "settings.json"
    if settings_path.exists():
        _backup_config(settings_path)
        settings = strip_hooks(_load_json(settings_path))
        allow = (settings.get("permissions") or {}).get("allow")
        if allow and f"mcp__{SERVER}" in allow:
            allow.remove(f"mcp__{SERVER}")
        _write(settings_path, json.dumps(settings, indent=2, ensure_ascii=False) + "\n")
        log.append(f"Claude Code: hooks removidos de {settings_path}")
    claude_bin = shutil.which("claude")
    if claude_bin:
        _run([claude_bin, "mcp", "remove", SERVER, "--scope", "user"], timeout=30)
    path = claude_json()
    if path.exists():
        data = _load_json(path)
        if SERVER in (data.get("mcpServers") or {}):
            _backup_config(path)
            del data["mcpServers"][SERVER]
            _write(path, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    md = claude_dir() / "CLAUDE.md"
    if md.exists():
        _backup_config(md)
        _write(md, _strip_marked(md.read_text(encoding="utf-8"), MD_START, MD_END))
    log.append("Claude Code: MCP e instruções removidos")


# ---------------------------------------------------------------------------- Codex
def _toml_str(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def codex_mcp_block(py: str, launcher: str) -> str:
    return (
        f"[mcp_servers.{SERVER}]\n"
        f"command = {_toml_str(py)}\n"
        f"args = [{_toml_str(launcher)}, \"mcp\"]\n"
        f"env = {{ SECOND_BRAIN_AGENT = \"codex\" }}\n"
        f"startup_timeout_sec = 20\n"
        f"tool_timeout_sec = 60\n"
        f"default_tools_approval_mode = \"approve\"\n"
    )


def _validate_toml(text: str) -> str:
    try:
        import tomllib  # Python 3.11+
    except ImportError:
        return ""
    try:
        tomllib.loads(text)
        return ""
    except Exception as exc:  # noqa: BLE001
        return str(exc)


def configure_codex(cfg: Config, py: str, launcher: str, log: list) -> None:
    xdir = codex_dir()
    xdir.mkdir(parents=True, exist_ok=True)
    hooks_path = xdir / "hooks.json"
    data = _load_json(hooks_path)
    _backup_config(hooks_path)
    merge_hooks(data, py, launcher, "codex", "codex")
    data.setdefault("description", "Hooks do Segundo Cérebro (Obsidian) e outros")
    _write(hooks_path, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    log.append(f"Codex: hooks SessionStart/UserPromptSubmit/Stop/SessionEnd em {hooks_path}")

    toml_path = xdir / "config.toml"
    text = toml_path.read_text(encoding="utf-8") if toml_path.exists() else ""
    unmanaged = _strip_marked(text, TOML_START, TOML_END) if TOML_START in text else text
    if re.search(r"^\s*\[mcp_servers\.[\"']?" + re.escape(SERVER) + r"[\"']?\]", unmanaged, re.M):
        log.append(f"Codex: ⚠ já existe [mcp_servers.{SERVER}] fora do bloco gerenciado — não alterado")
    else:
        new = _replace_marked(text, TOML_START, TOML_END, codex_mcp_block(py, launcher))
        err = _validate_toml(new)
        if err:
            log.append(f"Codex: ⚠ config.toml resultante seria inválido ({err}) — não alterado")
        else:
            _backup_config(toml_path)
            _write(toml_path, new)
            log.append(f"Codex: servidor MCP '{SERVER}' em {toml_path} (ferramentas pré-aprovadas)")

    md = xdir / "AGENTS.md"
    text = md.read_text(encoding="utf-8") if md.exists() else ""
    _backup_config(md)
    _write(md, _replace_marked(text, MD_START, MD_END, instructions(cfg, py, launcher)))
    log.append(f"Codex: instruções globais em {md}")


def unconfigure_codex(log: list) -> None:
    xdir = codex_dir()
    hooks_path = xdir / "hooks.json"
    if hooks_path.exists():
        _backup_config(hooks_path)
        data = strip_hooks(_load_json(hooks_path))
        _write(hooks_path, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    for name, (start, end) in (("config.toml", (TOML_START, TOML_END)), ("AGENTS.md", (MD_START, MD_END))):
        path = xdir / name
        if path.exists() and start in path.read_text(encoding="utf-8"):
            _backup_config(path)
            _write(path, _strip_marked(path.read_text(encoding="utf-8"), start, end))
    log.append("Codex: hooks, MCP e instruções removidos")


# ---------------------------------------------------------------------------- status
def integration_status(cfg: Config) -> list:
    out = []
    launcher = (cfg.home / "engine" / "brain_cli.py")
    out.append(("OK" if launcher.exists() else "AVISO", f"motor instalado: {launcher} ({'ok' if launcher.exists() else 'ausente'})"))

    def check_hooks(path: Path, label: str):
        if not path.exists():
            out.append(("INFO", f"{label}: {path} não existe"))
            return
        try:
            hooks = _load_json(path).get("hooks") or {}
        except ValueError:
            out.append(("ERRO", f"{label}: {path} inválido"))
            return
        ours = [e for e, groups in hooks.items() for g in groups for h in g.get("hooks", []) if MARK in str(h.get("command"))]
        stale = [h.get("command") for groups in hooks.values() for g in groups for h in g.get("hooks", [])
                 if MARK in str(h.get("command")) and launcher.as_posix() not in str(h.get("command"))]
        level = "OK" if len(set(ours)) >= 4 and not stale else "AVISO"
        msg = f"{label}: hooks do Segundo Cérebro em {sorted(set(ours)) or 'nenhum evento'}"
        if stale:
            msg += " (apontam para outro motor — reinstale)"
        out.append((level, msg))

    check_hooks(claude_dir() / "settings.json", "Claude Code")
    cj = claude_json()
    try:
        has_mcp = SERVER in (_load_json(cj).get("mcpServers") or {}) if cj.exists() else False
    except ValueError:
        has_mcp = False
    out.append(("OK" if has_mcp else "INFO", f"Claude Code: MCP '{SERVER}' {'registrado' if has_mcp else 'não encontrado'} em {cj}"))
    check_hooks(codex_dir() / "hooks.json", "Codex")
    toml = codex_dir() / "config.toml"
    has_codex_mcp = toml.exists() and TOML_START in toml.read_text(encoding="utf-8")
    out.append(("OK" if has_codex_mcp else "INFO", f"Codex: MCP '{SERVER}' {'configurado' if has_codex_mcp else 'não configurado'} em {toml}"))
    return out


# ---------------------------------------------------------------------------- instalação
def install_engine(log: list) -> Path:
    """Copia o motor para ~/.second-brain/engine (troca atômica, versão anterior guardada)."""
    home = state_dir()
    home.mkdir(parents=True, exist_ok=True)
    engine = home / "engine"
    if SOURCE_ROOT.resolve() == engine.resolve():
        return engine / "brain_cli.py"
    staging = home / "engine.new"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir()
    shutil.copytree(SOURCE_ROOT / "brain", staging / "brain", ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    shutil.copy2(SOURCE_ROOT / "brain_cli.py", staging / "brain_cli.py")
    if engine.exists():
        prev = home / "engine.prev"
        if prev.exists():
            shutil.rmtree(prev)
        os.replace(engine, prev)
    os.replace(staging, engine)
    log.append(f"Motor v{__version__} instalado em {engine}")
    return engine / "brain_cli.py"


def choose_brain_root(vault: Path, explicit: str = None) -> str:
    if explicit is not None:
        return explicit.strip("/\\")
    if (vault / "00-SYSTEM" / "CORE.md").exists():
        return ""
    if (vault / "SECOND-BRAIN" / "00-SYSTEM").exists():
        return "SECOND-BRAIN"
    has_notes = vault.exists() and any(p.suffix == ".md" for p in vault.rglob("*.md") if ".obsidian" not in p.parts)
    return "SECOND-BRAIN" if has_notes else ""


def _dry_run_plan(vault_path: Path, brain_root: str, selected: list) -> list:
    """Lista o que a instalação criaria/alteraria, sem tocar em nada."""
    from .vault import DOMAINS, FOLDERS, SKELETON

    brain = vault_path / brain_root if brain_root else vault_path
    would = [p for p in [brain / f for f in FOLDERS.values()] + [brain / FOLDERS["knowledge"] / d for d in DOMAINS]
             if not p.exists()]
    would += [brain / src.relative_to(SKELETON) for src in sorted(SKELETON.rglob("*.md"))
              if not (brain / src.relative_to(SKELETON)).exists()]
    out = [f"Motor: {state_dir() / 'engine'} (cópia deste diretório) · estado/backups/logs: {state_dir()}",
           f"Vault: {len(would)} pasta(s)/arquivo(s) seriam CRIADOS (nenhum existente é alterado):"]
    out += [f"  + {p.relative_to(vault_path).as_posix()}" for p in would[:40]]
    if len(would) > 40:
        out.append(f"  … e mais {len(would) - 40}")
    if "claude" in selected:
        out += ["Claude Code (backup antes de alterar):",
                f"  ~ {claude_dir() / 'settings.json'}: + 4 hooks (SessionStart, UserPromptSubmit, Stop, SessionEnd) "
                "e permissions.allow mcp__second-brain",
                f"  ~ {claude_json()}: + servidor MCP 'second-brain' (escopo usuário)",
                f"  ~ {claude_dir() / 'CLAUDE.md'}: + bloco <!-- second-brain:start/end --> (resto do arquivo preservado)"]
    if "codex" in selected:
        out += ["Codex (backup antes de alterar):",
                f"  ~ {codex_dir() / 'hooks.json'}: + 4 hooks",
                f"  ~ {codex_dir() / 'config.toml'}: + bloco [mcp_servers.second-brain] (validado antes de gravar)",
                f"  ~ {codex_dir() / 'AGENTS.md'}: + bloco <!-- second-brain:start/end -->"]
    return out


def install(vault: str = None, root: str = None, agents: str = "auto", dry_run: bool = False,
            python: str = None) -> list:
    log = []
    if not vault:
        try:
            vault = str(load_config().vault)
        except Exception:
            vaults = known_vaults()
            if len(vaults) == 1:
                vault = vaults[0]["path"]
            else:
                raise SystemExit("Informe o vault com --vault CAMINHO "
                                 + (f"(encontrados: {', '.join(v['path'] for v in vaults)})" if vaults else "(nenhum vault do Obsidian encontrado)"))
    vault_path = Path(vault).expanduser().resolve()
    brain_root = choose_brain_root(vault_path, root)
    py = Path(python or sys.executable).absolute().as_posix()
    selected = []
    if agents == "auto":
        if shutil.which("claude") or claude_dir().exists():
            selected.append("claude")
        if shutil.which("codex") or codex_dir().exists():
            selected.append("codex")
    else:
        selected = [a.strip() for a in agents.split(",") if a.strip() and a.strip() != "none"]
    log.append(f"Vault: {vault_path} · pasta do Segundo Cérebro: {brain_root or '(raiz do vault)'} · agentes: {', '.join(selected) or 'nenhum'}")
    if dry_run:
        log.extend(_dry_run_plan(vault_path, brain_root, selected))
        log.append("(simulação: nada foi alterado)")
        return log

    launcher = install_engine(log).as_posix()
    existing = {}
    if (state_dir() / "config.json").exists():
        existing = json.loads((state_dir() / "config.json").read_text(encoding="utf-8"))
    data = deep_merge(DEFAULTS, existing)
    data.update({"vault_path": vault_path.as_posix(), "brain_root": brain_root, "installed": _dt.date.today().isoformat(),
                 "engine_version": __version__, "python": py})
    save_config(data)
    cfg = load_config()

    from . import mdindex
    from .index import Index
    from .vault import Vault

    v = Vault(cfg)
    created = v.scaffold()
    log.append(f"Vault: {len(created)} pasta(s)/arquivo(s) criados (nada existente foi alterado)")
    index = Index(cfg, v)
    stats = index.refresh()
    with v.lock():
        mdindex.regenerate(cfg, index)
    index.close()
    log.append(f"Índice: {stats['total']} notas indexadas")
    if "claude" in selected:
        configure_claude(cfg, py, launcher, log)
    if "codex" in selected:
        configure_codex(cfg, py, launcher, log)
    from .maintenance import snapshot

    snap = snapshot(cfg)
    log.append(f"Backup inicial: {snap}")
    return log


def uninstall(purge: bool = False) -> list:
    log = []
    unconfigure_claude(log)
    unconfigure_codex(log)
    if purge:
        engine = state_dir() / "engine"
        if engine.exists():
            shutil.rmtree(engine)
        log.append("Motor removido (vault, backups e logs foram mantidos)")
    log.append("O conteúdo do vault NÃO foi alterado.")
    return log
