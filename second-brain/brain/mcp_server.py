"""Servidor MCP (stdio, JSON-RPC 2.0) — o mesmo servidor atende Claude Code e Codex.

Implementação mínima do protocolo, sem dependências: initialize, ping, tools/list,
tools/call. Nada além de JSON-RPC é escrito no stdout.
"""
from __future__ import annotations

import json
import os
import sys
import time
import traceback

from . import __version__, memory, projects, safety, search
from .config import load_config
from .index import Index
from .vault import VaultError

SUPPORTED_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
INSTRUCTIONS = (
    "Segundo Cérebro do usuário (vault Obsidian compartilhado entre Claude Code e Codex). "
    "Use brain_search antes de reinventar soluções; registre aprendizados, decisões, preferências e "
    "recursos com valor futuro via brain_remember; atualize o estado do projeto com brain_project_update. "
    "Nunca registre segredos. Diferencie fatos, decisões, hipóteses e experimentos."
)

_TYPES = sorted(memory.TYPES)
TOOLS = [
    {
        "name": "brain_search",
        "description": "Busca no Segundo Cérebro (todos os projetos): decisões, aprendizados, preferências, conhecimento, ferramentas, skills, workflows e projetos. Retorna notas ranqueadas com caminho e resumo.",
        "inputSchema": {"type": "object", "properties": {
            "query": {"type": "string", "description": "O que procurar (linguagem natural ou palavras-chave)."},
            "project": {"type": "string", "description": "Slug do projeto para priorizar (opcional)."},
            "type": {"type": "string", "description": "Filtrar por tipo: " + ", ".join(_TYPES + ["project"])},
            "limit": {"type": "integer", "default": 8},
            "include_inactive": {"type": "boolean", "default": False, "description": "Incluir notas substituídas/desatualizadas."},
        }, "required": ["query"]},
        "annotations": {"readOnlyHint": True},
    },
    {
        "name": "brain_context",
        "description": "Monta o contexto do Segundo Cérebro para uma tarefa: estado do projeto atual, decisões ativas, preferências confirmadas e conhecimento relacionado de outros projetos.",
        "inputSchema": {"type": "object", "properties": {
            "task": {"type": "string", "description": "Descrição da tarefa (opcional)."},
            "project": {"type": "string", "description": "Slug do projeto (opcional; padrão = diretório atual)."},
        }},
        "annotations": {"readOnlyHint": True},
    },
    {
        "name": "brain_read",
        "description": "Lê uma nota do vault pelo caminho relativo (como aparece nos resultados, ex.: 03-DECISIONS/2026-01-01-x).",
        "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]},
        "annotations": {"readOnlyHint": True},
    },
    {
        "name": "brain_remember",
        "description": (
            "Registra memória com valor futuro no Segundo Cérebro (deduplica e funde automaticamente; remove segredos). "
            "Tipos: learning (aprendizado/solução/erro a evitar), decision (com why/alternatives/consequences), "
            "preference (do usuário; user_confirmed=true só se ele declarou explicitamente), knowledge (técnica, padrão, prompt, script, config; use domain e kind), "
            "tool, skill, workflow, inbox (captura incerta). Status: learning=confirmed|hypothesis|experimental|outdated; "
            "decision=active|proposed|superseded|reverted; preference=candidate|confirmed|retired; demais=active/confirmed|draft|deprecated/outdated."
        ),
        "inputSchema": {"type": "object", "properties": {
            "type": {"type": "string", "enum": _TYPES},
            "title": {"type": "string", "description": "Título curto e específico."},
            "content": {"type": "string", "description": "3–10 linhas autoexplicativas, em português."},
            "project": {"type": "string", "description": "Slug do projeto de origem (padrão = projeto do diretório atual; use 'global' para conhecimento geral)."},
            "tags": {"type": "array", "items": {"type": "string"}},
            "status": {"type": "string"},
            "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
            "domain": {"type": "string", "description": "Para knowledge: development, ai-agents, automation, data, marketing, design, business."},
            "kind": {"type": "string", "description": "Subtipo livre: technique, pattern, prompt, script, template, config, component, doc, bugfix..."},
            "why": {"type": "string", "description": "Justificativa (decisões)."},
            "alternatives": {"type": "array", "items": {"type": "string"}, "description": "Alternativas descartadas e por quê."},
            "consequences": {"type": "string"},
            "supersedes": {"type": "string", "description": "Caminho ou título da nota que esta substitui."},
            "user_confirmed": {"type": "boolean", "description": "true somente se o usuário declarou explicitamente (preferências)."},
        }, "required": ["type", "title", "content"]},
    },
    {
        "name": "brain_project_update",
        "description": "Atualiza o estado do projeto no Segundo Cérebro: status, resumo/objetivo, stack, próximas etapas, pendências e itens concluídos.",
        "inputSchema": {"type": "object", "properties": {
            "project": {"type": "string", "description": "Slug (padrão = projeto do diretório atual)."},
            "status": {"type": "string", "description": "active, paused, done, archived..."},
            "summary": {"type": "string"},
            "stack": {"type": "array", "items": {"type": "string"}},
            "next_steps": {"type": "array", "items": {"type": "string"}},
            "issues": {"type": "array", "items": {"type": "string"}},
            "done": {"type": "array", "items": {"type": "string"}},
        }},
    },
    {
        "name": "brain_deprecate",
        "description": "Marca uma nota como desatualizada/substituída/revertida (nada é apagado; o histórico é mantido).",
        "inputSchema": {"type": "object", "properties": {
            "path": {"type": "string", "description": "Caminho ou título da nota."},
            "reason": {"type": "string"},
            "superseded_by": {"type": "string"},
        }, "required": ["path", "reason"]},
    },
    {
        "name": "brain_status",
        "description": "Estatísticas e saúde do Segundo Cérebro (notas por tipo, projetos, último backup).",
        "inputSchema": {"type": "object", "properties": {}},
        "annotations": {"readOnlyHint": True},
    },
]


class ToolError(Exception):
    pass


def _agent() -> str:
    return os.environ.get("SECOND_BRAIN_AGENT", "agent")


def _current_project(cfg, explicit: str = None):
    if explicit:
        return None if explicit.strip().lower() == "global" else explicit.strip()
    info = projects.detect(cfg, os.getcwd())
    return info["slug"] if info else None


def call_tool(name: str, args: dict) -> str:
    cfg = load_config()
    index = Index(cfg)
    try:
        index.refresh()
        if name == "brain_search":
            results = search.search(cfg, index, args["query"], project=args.get("project") or _current_project(cfg),
                                    types=[args["type"]] if args.get("type") else None,
                                    limit=int(args.get("limit") or 8),
                                    include_inactive=bool(args.get("include_inactive")), min_coverage=0.2)
            if not results:
                return "Nenhuma nota relevante encontrada."
            return "\n".join(search.describe(r, index.vault) + f"  [score {r['score']}]" for r in results)
        if name == "brain_context":
            slug = args.get("project") or _current_project(cfg)
            text = search.session_context(cfg, index, {"slug": slug} if slug else None, _agent())
            if args.get("task"):
                extra, _ = search.prompt_context(cfg, index, args["task"], slug)
                text += "\n\n" + (extra or "_(nada específico encontrado para a tarefa)_")
            return text
        if name == "brain_read":
            path = index.vault.resolve(args["path"])
            if not path.exists():
                raise ToolError(f"nota não encontrada: {args['path']}")
            text = path.read_text(encoding="utf-8", errors="replace")
            return text if len(text) < 30000 else text[:30000] + "\n…(truncado)"
        if name == "brain_remember":
            project = _current_project(cfg, args.get("project"))
            result = memory.remember(
                cfg, index, type=args["type"], title=args["title"], content=args["content"], project=project,
                tags=args.get("tags"), status=args.get("status"), confidence=args.get("confidence") or "medium",
                domain=args.get("domain"), kind=args.get("kind"), why=args.get("why"),
                alternatives=args.get("alternatives"), consequences=args.get("consequences"),
                supersedes=args.get("supersedes"), user_confirmed=bool(args.get("user_confirmed")),
                source=_agent(), cwd=os.getcwd(),
            )
            _regen(cfg, index)
            return json.dumps(result, ensure_ascii=False)
        if name == "brain_project_update":
            slug = _current_project(cfg, args.get("project"))
            if not slug:
                raise ToolError("projeto não identificado: informe 'project'")
            info = projects.detect(cfg, os.getcwd())
            if info and info["slug"] == slug:
                projects.ensure_registered(cfg, index, info)
            result = projects.update_project(cfg, index, slug, status=args.get("status"), summary=args.get("summary"),
                                             next_steps=args.get("next_steps"), issues=args.get("issues"),
                                             done=args.get("done"), stack=args.get("stack"), source=_agent())
            safety.append_jsonl(cfg.logs_dir / "memory-ledger.jsonl", {
                "ts": time.time(), "action": "project_update", "type": "project",
                "path": result["readme"], "project": slug, "cwd": os.getcwd(), "source": _agent()})
            _regen(cfg, index)
            return json.dumps(result, ensure_ascii=False)
        if name == "brain_deprecate":
            result = memory.deprecate(cfg, index, args["path"], args.get("reason") or "", args.get("superseded_by"))
            _regen(cfg, index)
            return json.dumps(result, ensure_ascii=False)
        if name == "brain_status":
            from .maintenance import status_summary

            return status_summary(cfg, index)
        raise ToolError(f"ferramenta desconhecida: {name}")
    except (memory.MemoryError_, VaultError, KeyError) as exc:
        raise ToolError(str(exc)) from exc
    finally:
        index.close()


def _regen(cfg, index) -> None:
    from . import mdindex

    try:
        with index.vault.lock():
            mdindex.regenerate(cfg, index)
    except Exception as exc:  # índices são derivados: falha não invalida o registro
        safety.log_error(cfg.home, "mcp.regen", exc)


def _respond(msg_id, result=None, error=None) -> None:
    payload = {"jsonrpc": "2.0", "id": msg_id}
    if error is not None:
        payload["error"] = error
    else:
        payload["result"] = result
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(message: dict):
    method = message.get("method")
    msg_id = message.get("id")
    params = message.get("params") or {}
    if method == "initialize":
        requested = params.get("protocolVersion")
        version = requested if requested in SUPPORTED_VERSIONS else SUPPORTED_VERSIONS[0]
        return {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "second-brain", "version": __version__},
            "instructions": INSTRUCTIONS,
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        name = params.get("name")
        try:
            text = call_tool(name, params.get("arguments") or {})
            return {"content": [{"type": "text", "text": text}], "isError": False}
        except ToolError as exc:
            return {"content": [{"type": "text", "text": f"Erro: {exc}"}], "isError": True}
    if method in ("resources/list", "prompts/list"):
        return {"resources": []} if method == "resources/list" else {"prompts": []}
    if msg_id is None:
        return None  # notificação
    raise LookupError(method)


def serve() -> None:
    home = None
    try:
        home = load_config().home
    except Exception:
        pass
    if home:
        safety.log_event(home, "mcp.start", agent=_agent(), cwd=os.getcwd(), pid=os.getpid())
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError:
            _respond(None, error={"code": -32700, "message": "Parse error"})
            continue
        messages = message if isinstance(message, list) else [message]
        for msg in messages:
            msg_id = msg.get("id")
            try:
                result = handle(msg)
                if msg_id is not None and result is not None:
                    _respond(msg_id, result)
                if home and msg.get("method") in ("initialize", "tools/list", "tools/call"):
                    safety.log_event(home, "mcp." + msg["method"], agent=_agent(),
                                     tool=(msg.get("params") or {}).get("name"))
            except LookupError:
                if msg_id is not None:
                    _respond(msg_id, error={"code": -32601, "message": f"Method not found: {msg.get('method')}"})
            except Exception as exc:
                if home:
                    safety.log_error(home, "mcp", exc)
                if msg_id is not None:
                    _respond(msg_id, error={"code": -32603, "message": f"Internal error: {exc}",
                                            "data": traceback.format_exc()[-800:]})
