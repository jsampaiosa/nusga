"""Hooks de ciclo de vida — o mesmo código atende Claude Code e Codex.

Ambos enviam JSON pelo stdin (session_id, cwd, transcript_path, hook_event_name, ...)
e aceitam JSON no stdout (hookSpecificOutput.additionalContext / decision=block).
Regra de ouro: um hook NUNCA pode quebrar o agente. Qualquer erro é logado e o
hook termina com saída vazia e código 0.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from . import mdindex, projects, safety, search
from .config import Config, load_config
from .index import Index
from .textutil import today, truncate

CHECKPOINT_PROMPT = """🧠 Checkpoint automático do Segundo Cérebro (não é uma mensagem do usuário).
Antes de encerrar, avalie o trabalho feito desde o último checkpoint:
1. Houve algo com valor FUTURO? — aprendizado/solução/causa de bug/erro a evitar; decisão técnica (com justificativa e alternativas); preferência do usuário; recurso reutilizável (prompt, script, config, skill, workflow); ou mudança de status/próximas etapas do projeto.
2. Se sim, registre cada item com a ferramenta MCP `brain_remember` (e `brain_project_update` para status/próximas etapas/pendências). Seja conciso (3–10 linhas), use o status correto (tentativa/experimento ≠ decisão; sugestão ≠ preferência confirmada) e nunca inclua segredos.
3. Se não houver nada com valor futuro, não registre nada.
Depois responda apenas com uma linha: "🧠 Memória: <o que foi registrado | nada a registrar>" — sem repetir a resposta anterior."""

PREFERENCE_HINT = (
    "🧠 Nota do Segundo Cérebro: a mensagem do usuário parece declarar uma preferência ou decisão "
    "duradoura. Se for o caso, registre-a com `brain_remember` (type=preference com user_confirmed=true "
    "quando ele declarou explicitamente; type=decision com justificativa quando for uma decisão)."
)
_PREF_RE = re.compile(
    r"(?i)\b(prefiro|eu gosto de|gosto que|sempre (?:use|usa|utilize|fa[cç]a|coloque|mantenha)|"
    r"nunca (?:use|usa|utilize|fa[cç]a|coloque)|n[aã]o (?:quero|gosto)|a partir de agora|de agora em diante|"
    r"daqui (?:pra|para) frente|o padr[aã]o (?:[eé]|ser[aá])|lembre(?:-se)? (?:que|de)|decidi(?:mos)?|"
    r"vamos padronizar|i prefer|always use|never use|from now on|don'?t ever|remember that|we decided)\b"
)
MUTATING_TOOLS = {"Edit", "Write", "MultiEdit", "NotebookEdit", "Bash", "PowerShell", "shell",
                  "exec_command", "apply_patch", "local_shell", "write_stdin", "container.exec"}
_TOOL_ITEM_TYPES = ("tool_use", "function_call", "custom_tool_call", "local_shell_call")
_SKIP_KEYS = {"attachment", "systemPrompt", "tools", "toolUseResult", "base_instructions"}


# ---------------------------------------------------------------------------- estado de sessão
def _sid(payload: dict) -> str:
    raw = str(payload.get("session_id") or payload.get("thread_id") or "sem-sessao")
    return re.sub(r"[^A-Za-z0-9_.-]", "_", raw)[:120]


def _state_path(cfg: Config, payload: dict) -> Path:
    return cfg.sessions_dir / f"{_sid(payload)}.json"


def load_state(cfg: Config, payload: dict) -> dict:
    path = _state_path(cfg, payload)
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
    return {}


def save_state(cfg: Config, payload: dict, state: dict) -> None:
    path = _state_path(cfg, payload)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def fingerprint(root) -> str:
    """Impressão digital do estado de trabalho do repositório (sensível a edições)."""
    if not root:
        return None
    root = Path(root)
    try:
        out = subprocess.run(["git", "-C", str(root), "status", "--porcelain"], capture_output=True,
                             text=True, timeout=4)
        if out.returncode != 0:
            return None
        head = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True,
                              text=True, timeout=3).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None
    h = hashlib.sha1(head.encode())
    for line in out.stdout.splitlines()[:400]:
        h.update(line.encode("utf-8", "replace"))
        rel = line[3:].split(" -> ")[-1].strip().strip('"')
        try:
            st = (root / rel).stat()
            h.update(f"{st.st_mtime_ns}:{st.st_size}".encode())
        except OSError:
            pass
    return h.hexdigest()


def _transcript_size(payload: dict) -> int:
    path = payload.get("transcript_path")
    try:
        return Path(path).stat().st_size if path else 0
    except OSError:
        return 0


def _count_tool_items(obj) -> int:
    count, stack = 0, [obj]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            kind = node.get("type")
            if kind in _TOOL_ITEM_TYPES and (kind == "local_shell_call" or node.get("name") in MUTATING_TOOLS):
                count += 1
                continue
            for key, value in node.items():
                if key not in _SKIP_KEYS and isinstance(value, (dict, list)):
                    stack.append(value)
        elif isinstance(node, list):
            stack.extend(node)
    return count


def count_mutating_tools(payload: dict, offset: int) -> int:
    """Conta chamadas reais de ferramentas que alteram estado no transcript (Claude ou Codex)."""
    path = payload.get("transcript_path")
    if not path:
        return 0
    try:
        with open(path, "rb") as fh:
            size = fh.seek(0, 2)
            start = offset if 0 <= offset <= size else 0
            start = max(start, size - 8_000_000)
            fh.seek(start)
            chunk = fh.read().decode("utf-8", "replace")
    except OSError:
        return 0
    total = 0
    for line in chunk.splitlines():
        if not any(t in line for t in _TOOL_ITEM_TYPES):
            continue
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if isinstance(record, dict) and (record.get("type") == "attachment" or "attachment" in record):
            continue
        total += _count_tool_items(record)
    return total


def _project_root(state: dict, payload: dict):
    return state.get("root") or payload.get("cwd")


def _new_state(cfg: Config, index: Index, payload: dict, agent: str, register: bool = True) -> dict:
    cwd = payload.get("cwd") or os.getcwd()
    info = projects.detect(cfg, cwd)
    slug, created = None, False
    if info:
        if register and cfg.get("projects.auto_register", True):
            slug, created = projects.ensure_registered(cfg, index, info)
        else:
            slug = info["slug"]
    return {
        "agent": agent, "cwd": cwd, "project": slug, "root": info["root"] if info else None,
        "started": time.time(), "date": today(), "baseline_at": time.time(),
        "fp": fingerprint(info["root"]) if info else None, "offset": _transcript_size(payload),
        "injected": [], "prompts": [], "checkpoints": 0, "project_created": created,
    }


# ---------------------------------------------------------------------------- eventos
def on_session_start(cfg: Config, payload: dict, agent: str):
    index = Index(cfg)
    try:
        stats = index.refresh()
        state = load_state(cfg, payload)
        if not state or payload.get("source") in (None, "startup", "clear"):
            state = _new_state(cfg, index, payload, agent)
        state["agent"] = agent
        if stats["added"] or stats["updated"] or stats["removed"] or state.get("project_created") \
                or index.meta("md_generated") != today():
            try:
                with index.vault.lock():
                    mdindex.regenerate(cfg, index)
            except safety.LockTimeout:
                pass
        project = {"slug": state["project"]} if state.get("project") else None
        ctx = search.session_context(cfg, index, project, agent)
        state["injected"] = []
        save_state(cfg, payload, state)
        _maybe_snapshot(cfg)
        safety.log_event(cfg.home, "hook.session_start", agent=agent, project=state.get("project"),
                         source=payload.get("source"), chars=len(ctx), index=stats)
        return {"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": ctx}}
    finally:
        index.close()


def on_user_prompt(cfg: Config, payload: dict, agent: str):
    prompt = str(payload.get("prompt") or "")
    index = Index(cfg)
    try:
        state = load_state(cfg, payload) or _new_state(cfg, index, payload, agent)
        if cfg.get("projects.journal_prompts", True) and len(state.get("prompts", [])) < 5 and prompt.strip():
            clean, _ = safety.redact(prompt)
            state.setdefault("prompts", []).append(truncate(clean, 160))
        ctx, paths = search.prompt_context(cfg, index, prompt, state.get("project"),
                                           exclude=state.get("injected", []))
        state["injected"] = list(dict.fromkeys(state.get("injected", []) + paths))[-200:]
        parts = [p for p in (ctx, PREFERENCE_HINT if _PREF_RE.search(prompt) else "") if p]
        save_state(cfg, payload, state)
        safety.log_event(cfg.home, "hook.user_prompt", agent=agent, project=state.get("project"),
                         results=len(paths), preference_hint=bool(len(parts) > (1 if ctx else 0)))
        if not parts:
            return None
        return {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit",
                                       "additionalContext": "\n\n".join(parts)}}
    finally:
        index.close()


def memory_written_since(cfg: Config, since: float, project: str, cwd: str) -> int:
    rows = safety.read_jsonl(cfg.logs_dir / "memory-ledger.jsonl", tail=300)
    n = 0
    for row in rows:
        if row.get("ts", 0) < since:
            continue
        if project and row.get("project") == project:
            n += 1
        elif cwd and row.get("cwd") and (row["cwd"] == cwd or row["cwd"].startswith(str(cwd).rstrip("/") + "/")):
            n += 1
    return n


def on_stop(cfg: Config, payload: dict, agent: str):
    mode = cfg.get("checkpoint.mode", "block")
    if mode == "off":
        return None
    state = load_state(cfg, payload)
    if not state:
        index = Index(cfg)
        try:
            state = _new_state(cfg, index, payload, agent, register=False)
        finally:
            index.close()
        save_state(cfg, payload, state)
        return None
    now = time.time()
    root = _project_root(state, payload)

    def reset():
        state["baseline_at"] = now
        state["fp"] = fingerprint(state.get("root")) if state.get("root") else state.get("fp")
        state["offset"] = _transcript_size(payload)
        save_state(cfg, payload, state)

    if payload.get("stop_hook_active"):
        reset()
        return None
    fp = fingerprint(state.get("root")) if state.get("root") else None
    tools = count_mutating_tools(payload, int(state.get("offset", 0)))
    changed = fp is not None and state.get("fp") is not None and fp != state.get("fp")
    worked = changed or tools >= int(cfg.get("checkpoint.min_tool_calls", 3))
    wrote = memory_written_since(cfg, float(state.get("baseline_at", 0)), state.get("project"), root)
    safety.log_event(cfg.home, "hook.stop", agent=agent, project=state.get("project"), changed=changed,
                     tools=tools, wrote=wrote)
    if wrote or not worked:
        if wrote:
            reset()
        return None
    state["checkpoints"] = int(state.get("checkpoints", 0)) + 1
    reset()
    if mode == "block":
        return {"decision": "block", "reason": CHECKPOINT_PROMPT}
    return {"systemMessage": "🧠 Segundo Cérebro: houve trabalho nesta sessão e nada foi registrado ainda."}


def on_session_end(cfg: Config, payload: dict, agent: str):
    state = load_state(cfg, payload)
    if not state:
        return None
    rows = safety.read_jsonl(cfg.logs_dir / "memory-ledger.jsonl", tail=500)
    written = [r for r in rows if r.get("ts", 0) >= state.get("started", 0)
               and (r.get("project") == state.get("project") or r.get("cwd") == state.get("cwd"))]
    record = {
        "ts": time.time(), "date": today(), "agent": agent, "session": _sid(payload),
        "project": state.get("project"), "cwd": state.get("cwd"), "prompts": state.get("prompts", [])[:3],
        "checkpoints": state.get("checkpoints", 0), "memories": len(written),
        "duration_min": round((time.time() - state.get("started", time.time())) / 60, 1),
        "reason": payload.get("reason"),
    }
    safety.append_jsonl(cfg.logs_dir / "sessions.jsonl", record)
    slug = state.get("project")
    if slug and cfg.get("projects.journal_prompts", True):
        _update_activity(cfg, slug)
    _cleanup_states(cfg)
    safety.log_event(cfg.home, "hook.session_end", agent=agent, project=slug, memories=len(written))
    return None


def _update_activity(cfg: Config, slug: str) -> None:
    from .vault import Vault

    vault = Vault(cfg)
    readme = vault.project_readme(slug)
    if not readme.exists():
        return
    sessions = [r for r in safety.read_jsonl(cfg.logs_dir / "sessions.jsonl", tail=800) if r.get("project") == slug]
    lines = []
    for r in reversed(sessions[-8:]):
        prompt = r.get("prompts", [""])[0] if r.get("prompts") else ""
        line = f"- {r.get('date')} · {r.get('agent')} · {r.get('memories', 0)} memória(s)"
        if prompt:
            line += f" — “{truncate(prompt, 110)}”"
        lines.append(line)
    try:
        lock = safety.FileLock(cfg.locks_dir / "vault.lock", timeout=1.5)
        with lock:
            text = readme.read_text(encoding="utf-8")
            new = vault.replace_block(text, "atividade", "### Atividade recente (automático)\n" + "\n".join(lines))
            vault.write_text(readme, new)
    except safety.LockTimeout:
        pass


def _cleanup_states(cfg: Config, days: int = 7) -> None:
    limit = time.time() - days * 86400
    for path in cfg.sessions_dir.glob("*.json"):
        try:
            if path.stat().st_mtime < limit:
                path.unlink()
        except OSError:
            pass


def _maybe_snapshot(cfg: Config) -> None:
    if not cfg.get("backup.daily_snapshot", True):
        return
    marker = cfg.backups_dir / "last-snapshot.txt"
    try:
        if marker.exists() and marker.read_text().strip() == today():
            return
    except OSError:
        pass
    launcher = Path(__file__).resolve().parent.parent / "brain_cli.py"
    if not launcher.exists():
        return
    kwargs = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        kwargs["creationflags"] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    try:
        subprocess.Popen([sys.executable, str(launcher), "backup", "--if-due", "--quiet"], **kwargs)
    except OSError:
        pass


HANDLERS = {
    "SessionStart": on_session_start,
    "UserPromptSubmit": on_user_prompt,
    "Stop": on_stop,
    "SessionEnd": on_session_end,
}


def run(event: str, agent: str, stdin_text: str) -> str:
    """Executa um hook e devolve o texto para o stdout (vazio = nada a fazer)."""
    home = None
    try:
        cfg = load_config()
        home = cfg.home
        try:
            payload = json.loads(stdin_text) if stdin_text and stdin_text.strip() else {}
        except ValueError:
            safety.log_event(home, "hook.invalid_input", hook=event, agent=agent, size=len(stdin_text or ""))
            return ""
        if not isinstance(payload, dict):
            return ""
        event = event or payload.get("hook_event_name", "")
        if os.environ.get("SECOND_BRAIN_DISABLE") == "1":
            return ""
        handler = HANDLERS.get(event)
        if not handler:
            return ""
        out = handler(cfg, payload, agent)
        return json.dumps(out, ensure_ascii=False) if out else ""
    except Exception as exc:  # nunca quebrar o agente
        try:
            from .config import state_dir

            safety.log_error(home or state_dir(), f"hook.{event}.{agent}", exc)
        except Exception:
            pass
        return ""
