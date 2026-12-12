"""Linha de comando do Segundo Cérebro."""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
from pathlib import Path


def _utf8_stdio() -> None:
    for name in ("stdin", "stdout", "stderr"):
        stream = getattr(sys, name)
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except (ValueError, io.UnsupportedOperation):
                pass


def _ctx():
    from .config import load_config
    from .index import Index

    cfg = load_config()
    return cfg, Index(cfg)


def cmd_hook(args) -> int:
    from . import hooks

    sys.stdout.write(hooks.run(args.event, args.agent, sys.stdin.read()))
    return 0


def cmd_mcp(args) -> int:
    from . import mcp_server

    mcp_server.serve()
    return 0


def cmd_search(args) -> int:
    from . import search

    cfg, index = _ctx()
    index.refresh()
    results = search.search(cfg, index, args.query, project=args.project, types=[args.type] if args.type else None,
                            limit=args.limit, include_inactive=args.all, min_coverage=0.2)
    if args.json:
        print(json.dumps([{k: r[k] for k in ("path", "title", "type", "status", "project", "summary", "score")}
                          for r in results], ensure_ascii=False, indent=1))
    else:
        print("\n".join(search.describe(r, index.vault) + f"  [{r['score']}]" for r in results) or "Nada encontrado.")
    return 0


def cmd_context(args) -> int:
    from . import projects, search

    cfg, index = _ctx()
    index.refresh()
    info = projects.detect(cfg, args.cwd or os.getcwd())
    print(search.session_context(cfg, index, {"slug": info["slug"]} if info else None, "cli"))
    if args.task:
        text, _ = search.prompt_context(cfg, index, args.task, info["slug"] if info else None)
        print("\n" + (text or "_(nada específico para a tarefa)_"))
    return 0


def cmd_remember(args) -> int:
    from . import mdindex, memory, projects

    cfg, index = _ctx()
    content = sys.stdin.read() if args.content == "-" else args.content
    project = args.project
    if not project:
        info = projects.detect(cfg, os.getcwd())
        project = info["slug"] if info else None
    if project == "global":
        project = None
    try:
        result = memory.remember(cfg, index, type=args.type, title=args.title, content=content, project=project,
                                 tags=[t for t in (args.tags or "").split(",") if t], status=args.status,
                                 confidence=args.confidence, domain=args.domain, kind=args.kind, why=args.why,
                                 alternatives=args.alternative, consequences=args.consequences,
                                 supersedes=args.supersedes, user_confirmed=args.user_confirmed,
                                 source=args.source or os.environ.get("SECOND_BRAIN_AGENT", "cli"), cwd=os.getcwd())
    except memory.MemoryError_ as exc:
        print(f"Erro: {exc}", file=sys.stderr)
        return 2
    with index.vault.lock():
        mdindex.regenerate(cfg, index)
    print(json.dumps(result, ensure_ascii=False, indent=1))
    return 0


def cmd_deprecate(args) -> int:
    from . import mdindex, memory

    cfg, index = _ctx()
    index.refresh()
    print(json.dumps(memory.deprecate(cfg, index, args.path, args.reason, args.superseded_by), ensure_ascii=False))
    with index.vault.lock():
        mdindex.regenerate(cfg, index)
    return 0


def cmd_project(args) -> int:
    from . import mdindex, projects

    cfg, index = _ctx()
    index.refresh()
    if args.action == "register":
        info = projects.detect(cfg, args.path or os.getcwd())
        if not info:
            print("Nenhum projeto identificado nesse caminho.", file=sys.stderr)
            return 2
        slug, created = projects.ensure_registered(cfg, index, info)
        print(f"{'registrado' if created else 'já existia'}: {slug}")
    elif args.action == "scan":
        base = Path(args.path or os.getcwd()).expanduser()
        found = 0
        for child in sorted(p for p in base.iterdir() if p.is_dir() and not p.name.startswith(".")):
            info = projects.detect(cfg, child)
            if info and Path(info["root"]) == child.resolve():
                slug, created = projects.ensure_registered(cfg, index, info)
                found += 1
                print(f"{'+' if created else '='} {slug}  ({child})")
        print(f"{found} projeto(s) encontrados em {base}")
    elif args.action == "update":
        if not args.slug:
            print("informe --slug", file=sys.stderr)
            return 2
        print(json.dumps(projects.update_project(
            cfg, index, args.slug, status=args.status, summary=args.summary, next_steps=args.next,
            issues=args.issue, done=args.done, source="cli"), ensure_ascii=False))
    with index.vault.lock():
        mdindex.regenerate(cfg, index)
    return 0


def cmd_index(args) -> int:
    from . import mdindex

    cfg, index = _ctx()
    stats = index.refresh(full=args.full)
    with index.vault.lock():
        changed = mdindex.regenerate(cfg, index)
    print(json.dumps({"index": stats, "markdown_changed": changed}, ensure_ascii=False))
    return 0


def cmd_status(args) -> int:
    from .maintenance import status_summary

    cfg, index = _ctx()
    index.refresh()
    print(status_summary(cfg, index))
    return 0


def cmd_doctor(args) -> int:
    from .config import load_config
    from .maintenance import doctor

    report = doctor(load_config(), fix=args.fix)
    for level, msg in report:
        print(f"[{level}] {msg}")
    return 1 if any(level == "ERRO" for level, _ in report) else 0


def cmd_backup(args) -> int:
    from .config import load_config
    from .maintenance import snapshot

    path = snapshot(load_config(), if_due=args.if_due)
    if not args.quiet:
        print(path or "snapshot de hoje já existe")
    return 0


def cmd_restore(args) -> int:
    from .config import load_config
    from .maintenance import list_versions, restore

    cfg = load_config()
    if args.list:
        for i, p in enumerate(list_versions(cfg, args.path)):
            print(f"[{i}] {p}")
        return 0
    print(f"restaurado a partir de {restore(cfg, args.path, args.version)}")
    return 0


def cmd_diagnose(args) -> int:
    from .installer import diagnose, format_diagnosis

    data = diagnose(args.vault)
    print(json.dumps(data, ensure_ascii=False, indent=1) if args.json else format_diagnosis(data))
    return 0


def cmd_install(args) -> int:
    from .installer import install

    for line in install(vault=args.vault, root=args.root, agents=args.agents, dry_run=args.dry_run, python=args.python):
        print("• " + line)
    if not args.dry_run:
        from .selftest import run_selftest

        ok, lines = run_selftest()
        print("\nAutoteste:")
        print("\n".join(lines))
        print("\nPróximos passos:\n"
              "  1. Abra uma nova sessão do Claude Code em qualquer projeto: o contexto do Segundo Cérebro é injetado automaticamente.\n"
              "  2. No Codex, na primeira sessão, aprove os hooks novos quando ele pedir (revisão de confiança, feita uma única vez; também em /hooks).\n"
              "  3. Rode `doctor` de vez em quando (ou peça ao agente).")
        return 0 if ok else 1
    return 0


def cmd_uninstall(args) -> int:
    from .installer import uninstall

    for line in uninstall(purge=args.purge):
        print("• " + line)
    return 0


def cmd_selftest(args) -> int:
    from .selftest import run_selftest

    ok, lines = run_selftest()
    print("\n".join(lines))
    return 0 if ok else 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="brain", description="Segundo Cérebro — memória compartilhada Claude Code + Codex")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("hook", help="(uso interno) executa um hook lendo JSON do stdin")
    s.add_argument("event")
    s.add_argument("--agent", default="agent")
    s.set_defaults(func=cmd_hook)

    s = sub.add_parser("mcp", help="(uso interno) servidor MCP via stdio")
    s.set_defaults(func=cmd_mcp)

    s = sub.add_parser("search", help="busca no vault")
    s.add_argument("query")
    s.add_argument("--project")
    s.add_argument("--type")
    s.add_argument("--limit", type=int, default=8)
    s.add_argument("--all", action="store_true", help="inclui notas inativas")
    s.add_argument("--json", action="store_true")
    s.set_defaults(func=cmd_search)

    s = sub.add_parser("context", help="mostra o contexto que seria injetado")
    s.add_argument("--cwd")
    s.add_argument("--task")
    s.set_defaults(func=cmd_context)

    s = sub.add_parser("remember", help="registra uma memória")
    s.add_argument("--type", required=True)
    s.add_argument("--title", required=True)
    s.add_argument("--content", required=True, help="texto ou '-' para ler do stdin")
    s.add_argument("--project")
    s.add_argument("--tags")
    s.add_argument("--status")
    s.add_argument("--confidence", default="medium", choices=["high", "medium", "low"])
    s.add_argument("--domain")
    s.add_argument("--kind")
    s.add_argument("--why")
    s.add_argument("--alternative", action="append")
    s.add_argument("--consequences")
    s.add_argument("--supersedes")
    s.add_argument("--user-confirmed", action="store_true")
    s.add_argument("--source")
    s.set_defaults(func=cmd_remember)

    s = sub.add_parser("deprecate", help="marca nota como desatualizada/substituída")
    s.add_argument("path")
    s.add_argument("--reason", required=True)
    s.add_argument("--superseded-by")
    s.set_defaults(func=cmd_deprecate)

    s = sub.add_parser("project", help="registrar / varrer / atualizar projetos")
    s.add_argument("action", choices=["register", "scan", "update"])
    s.add_argument("path", nargs="?")
    s.add_argument("--slug")
    s.add_argument("--status")
    s.add_argument("--summary")
    s.add_argument("--next", action="append")
    s.add_argument("--issue", action="append")
    s.add_argument("--done", action="append")
    s.set_defaults(func=cmd_project)

    s = sub.add_parser("index", help="atualiza o índice e os índices Markdown")
    s.add_argument("--full", action="store_true")
    s.set_defaults(func=cmd_index)

    sub.add_parser("status", help="estatísticas").set_defaults(func=cmd_status)

    s = sub.add_parser("doctor", help="verificação de integridade")
    s.add_argument("--fix", action="store_true")
    s.set_defaults(func=cmd_doctor)

    s = sub.add_parser("backup", help="snapshot zip do vault")
    s.add_argument("--if-due", action="store_true")
    s.add_argument("--quiet", action="store_true")
    s.set_defaults(func=cmd_backup)

    s = sub.add_parser("restore", help="restaura versão anterior de uma nota")
    s.add_argument("path")
    s.add_argument("--list", action="store_true")
    s.add_argument("--version", type=int, default=-1)
    s.set_defaults(func=cmd_restore)

    s = sub.add_parser("diagnose", help="diagnóstico do ambiente (somente leitura)")
    s.add_argument("--vault")
    s.add_argument("--json", action="store_true")
    s.set_defaults(func=cmd_diagnose)

    s = sub.add_parser("install", help="instala/atualiza (idempotente)")
    s.add_argument("--vault")
    s.add_argument("--root", help="pasta do Segundo Cérebro dentro do vault ('' = raiz)")
    s.add_argument("--agents", default="auto", help="auto | claude | codex | claude,codex | none")
    s.add_argument("--python", help="interpretador a usar nos hooks (padrão: o atual)")
    s.add_argument("--dry-run", action="store_true")
    s.set_defaults(func=cmd_install)

    s = sub.add_parser("uninstall", help="remove integrações (não altera o vault)")
    s.add_argument("--purge", action="store_true", help="também remove o motor")
    s.set_defaults(func=cmd_uninstall)

    sub.add_parser("selftest", help="testa hooks e MCP com a instalação atual").set_defaults(func=cmd_selftest)
    return p


def main(argv=None) -> int:
    _utf8_stdio()
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except KeyboardInterrupt:
        return 130
    except Exception as exc:
        if args.cmd in ("hook",):
            return 0
        from .config import ConfigError

        if isinstance(exc, ConfigError):
            print(f"Erro de configuração: {exc}", file=sys.stderr)
            return 2
        raise
