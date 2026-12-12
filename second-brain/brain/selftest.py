"""Autoteste da instalação: executa os hooks e o MCP exatamente como os agentes fazem."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

from .config import load_config


def _launcher(cfg) -> Path:
    installed = cfg.home / "engine" / "brain_cli.py"
    return installed if installed.exists() else Path(__file__).resolve().parent.parent / "brain_cli.py"


def _hook(py, launcher, event, payload, agent="selftest"):
    proc = subprocess.run([py, str(launcher), "hook", event, "--agent", agent], input=payload,
                          capture_output=True, text=True, timeout=60, encoding="utf-8")
    return proc.returncode, proc.stdout, proc.stderr


def mcp_roundtrip(py, launcher, calls, env=None, cwd=None, timeout=60) -> list:
    msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize",
             "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "selftest", "version": "1"}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}]
    for i, (name, args) in enumerate(calls):
        msgs.append({"jsonrpc": "2.0", "id": 10 + i, "method": "tools/call", "params": {"name": name, "arguments": args}})
    stdin = "\n".join(json.dumps(m, ensure_ascii=False) for m in msgs) + "\n"
    proc = subprocess.run([py, str(launcher), "mcp"], input=stdin, capture_output=True, text=True, timeout=timeout,
                          encoding="utf-8", env={**os.environ, **(env or {})}, cwd=cwd)
    return [json.loads(l) for l in proc.stdout.splitlines() if l.strip()]


def run_selftest():
    cfg = load_config()
    py = cfg.get("python") or sys.executable
    launcher = _launcher(cfg)
    sid = f"selftest-{int(time.time())}"
    cwd = str(cfg.home)
    lines, ok = [], True

    def check(cond, label, detail=""):
        nonlocal ok
        ok = ok and bool(cond)
        lines.append(f"  [{'OK' if cond else 'FALHOU'}] {label}" + (f" — {detail}" if detail and not cond else ""))

    base = {"session_id": sid, "cwd": cwd, "transcript_path": None}
    code, out, err = _hook(py, launcher, "SessionStart", json.dumps({**base, "hook_event_name": "SessionStart", "source": "startup"}))
    try:
        ctx = json.loads(out)["hookSpecificOutput"]["additionalContext"]
    except (ValueError, KeyError, TypeError):
        ctx = ""
    check(code == 0 and "Segundo Cérebro" in ctx, "hook SessionStart injeta contexto", out[:200] + err[:200])
    code, out, err = _hook(py, launcher, "UserPromptSubmit",
                           json.dumps({**base, "hook_event_name": "UserPromptSubmit", "prompt": "regras de registro de decisões e preferências"}))
    check(code == 0 and (out == "" or "hookSpecificOutput" in json.loads(out)), "hook UserPromptSubmit responde", out[:200] + err[:200])
    code, out, err = _hook(py, launcher, "Stop", json.dumps({**base, "hook_event_name": "Stop", "stop_hook_active": False}))
    check(code == 0, "hook Stop responde", err[:200])
    code, out, err = _hook(py, launcher, "SessionEnd", json.dumps({**base, "hook_event_name": "SessionEnd", "reason": "other"}))
    check(code == 0, "hook SessionEnd responde", err[:200])
    code, out, err = _hook(py, launcher, "SessionStart", "{isto não é json")
    check(code == 0 and out == "", "hook com entrada inválida não quebra o agente", out[:100] + err[:100])
    try:
        replies = mcp_roundtrip(py, launcher, [("brain_status", {})], cwd=cwd)
        tools = next((r["result"]["tools"] for r in replies if r.get("id") == 2), [])
        status = next((r["result"] for r in replies if r.get("id") == 10), {})
        check(len(tools) >= 7, f"MCP: {len(tools)} ferramentas expostas")
        check(not status.get("isError") and "Notas indexadas" in status["content"][0]["text"], "MCP: brain_status")
    except Exception as exc:  # noqa: BLE001
        check(False, "MCP responde", repr(exc))
    try:
        (cfg.sessions_dir / f"{sid}.json").unlink()
    except OSError:
        pass
    return ok, lines
