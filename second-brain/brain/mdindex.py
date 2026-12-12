"""Geração dos índices em Markdown (blocos gerenciados; texto do usuário é preservado)."""
from __future__ import annotations

from collections import defaultdict

from .config import Config
from .index import Index
from .search import INACTIVE, TYPE_LABEL
from .textutil import today, truncate


def _link(doc: dict) -> str:
    rel = doc["path"][:-3] if doc["path"].endswith(".md") else doc["path"]
    return f"[[{rel}|{doc['title']}]]"


def _line(doc: dict, extra: str = "") -> str:
    out = f"- {_link(doc)}"
    if doc.get("status"):
        out += f" `{doc['status']}`"
    if extra:
        out += f" {extra}"
    if doc.get("summary") and doc["summary"] != doc["title"]:
        out += f" — {truncate(doc['summary'], 140)}"
    return out


def _header_text(title: str, intro: str) -> str:
    return f"---\ntype: system\ntags: [indice]\n---\n\n# {title}\n\n{intro}\n"


def regenerate(cfg: Config, index: Index) -> list:
    """Regenera índices e blocos automáticos dos projetos. Retorna arquivos alterados."""
    vault = index.vault
    changed = []
    docs = index.docs(order="updated DESC, title")
    by_type = defaultdict(list)
    for d in docs:
        by_type[d["type"]].append(d)
    projects = sorted(by_type.get("project", []), key=lambda d: d["title"].lower())
    active = lambda d: (d.get("status") or "").lower() not in INACTIVE

    def write(name: str, title: str, intro: str, block: str, content: str):
        path = vault.system / name
        if not path.exists():
            vault.write_text(path, _header_text(title, intro))
        if vault.update_block(path, block, content):
            changed.append(vault.rel(path))

    # ---------------------------------------------------------------- PROJECT-INDEX
    rows = ["| Projeto | Status | Stack | Atualizado | Decisões | Aprendizados |", "|---|---|---|---|---|---|"]
    for p in projects:
        slug = p.get("project") or p["meta"].get("slug")
        n_dec = sum(1 for d in by_type.get("decision", []) if slug in ([d.get("project")] + d["projects"]) and active(d))
        n_lrn = sum(1 for d in by_type.get("learning", []) if slug in ([d.get("project")] + d["projects"]) and active(d))
        stack = ", ".join(map(str, (p["meta"].get("stack") or [])[:5]))
        rows.append(f"| {_link(p)} | {p.get('status') or '-'} | {stack or '-'} | {p.get('updated') or '-'} | {n_dec} | {n_lrn} |")
    write("PROJECT-INDEX.md", "Índice de projetos",
          "Gerado automaticamente a partir de `01-PROJECTS/*/README.md`.", "projetos",
          "\n".join(rows) if projects else "_Nenhum projeto registrado ainda._")

    # ---------------------------------------------------------------- DECISIONS-INDEX
    decisions = by_type.get("decision", [])
    groups = defaultdict(list)
    for d in decisions:
        if active(d):
            groups[d.get("project") or "global"].append(d)
    lines = []
    for proj in sorted(groups, key=lambda k: (k != "global", k)):
        lines.append(f"\n### {'Globais' if proj == 'global' else proj}")
        lines += [_line(d, f"({d.get('updated')})") for d in groups[proj]]
    inactive = [d for d in decisions if not active(d)]
    if inactive:
        lines.append("\n### Substituídas / revertidas (histórico)")
        lines += [_line(d) for d in inactive[:50]]
    write("DECISIONS-INDEX.md", "Índice de decisões",
          "Decisões ativas por projeto. Decisões substituídas ficam no histórico abaixo.", "decisoes",
          "\n".join(lines).strip() or "_Nenhuma decisão registrada ainda._")

    # ---------------------------------------------------------------- PREFERENCES
    prefs = by_type.get("preference", [])
    conf = [d for d in prefs if d.get("status") == "confirmed"]
    cand = [d for d in prefs if d.get("status") == "candidate"]
    lines = ["### Confirmadas (o agente deve respeitar)"]
    lines += [_line(d, f"· evidências: {d['meta'].get('evidence', 1)}") for d in conf] or ["_nenhuma_"]
    lines += ["", "### Candidatas (aguardando mais evidências — não são regras ainda)"]
    lines += [_line(d, f"· evidências: {d['meta'].get('evidence', 1)}") for d in cand] or ["_nenhuma_"]
    write("PREFERENCES.md", "Preferências",
          "Preferências viram **confirmadas** quando o usuário as declara explicitamente ou quando "
          "aparecem em 2+ sessões independentes. Edite as notas em `04-PREFERENCES/`.", "preferencias",
          "\n".join(lines))

    # ---------------------------------------------------------------- KNOWLEDGE-INDEX
    lines = []
    know = [d for d in by_type.get("knowledge", []) if active(d)]
    by_domain = defaultdict(list)
    for d in know:
        by_domain[(d.get("domain") or "geral").upper()].append(d)
    if by_domain:
        lines.append("## Conhecimento por domínio")
        for dom in sorted(by_domain):
            lines.append(f"\n### {dom}")
            lines += [_line(d) for d in by_domain[dom]]
    for t, label in (("tool", "Ferramentas"), ("skill", "Skills"), ("workflow", "Workflows")):
        items = [d for d in by_type.get(t, []) if active(d)]
        if items:
            lines.append(f"\n## {label}")
            lines += [_line(d) for d in items]
    learnings = [d for d in by_type.get("learning", []) if active(d)]
    if learnings:
        lines.append("\n## Aprendizados recentes")
        lines += [_line(d, f"({d.get('project') or 'global'})") for d in learnings[:60]]
    write("KNOWLEDGE-INDEX.md", "Índice de conhecimento",
          "Conhecimento reutilizável, ferramentas, skills, workflows e aprendizados.", "conhecimento",
          "\n".join(lines).strip() or "_Nada registrado ainda._")

    # ---------------------------------------------------------------- MASTER-INDEX
    prefix = (vault.rel(vault.brain) + "/") if vault.brain != vault.root else ""
    counts = " · ".join(f"{TYPE_LABEL.get(t, t)}: {len(v)}" for t, v in sorted(by_type.items())
                        if t not in ("system", "template"))
    recent = [d for d in docs if d["type"] not in ("system", "template")][:15]
    content = (
        f"**Notas indexadas:** {len(docs)} · {counts}\n\n"
        f"- [[{prefix}00-SYSTEM/PROJECT-INDEX|Projetos]] · [[{prefix}00-SYSTEM/DECISIONS-INDEX|Decisões]] · "
        f"[[{prefix}00-SYSTEM/KNOWLEDGE-INDEX|Conhecimento]] · [[{prefix}00-SYSTEM/PREFERENCES|Preferências]] · "
        f"[[{prefix}00-SYSTEM/CHANGELOG|Histórico]]\n\n### Atualizado recentemente\n"
        + "\n".join(_line(d, f"({TYPE_LABEL.get(d['type'], d['type'])}, {d.get('updated') or '-'})") for d in recent)
    )
    write("MASTER-INDEX.md", "Índice mestre", "Ponto de entrada do Segundo Cérebro.", "mestre", content)

    # ---------------------------------------------------------------- blocos por projeto
    for p in projects:
        slug = p.get("project") or p["meta"].get("slug")
        mine = [d for d in docs if d["type"] in ("decision", "learning", "knowledge", "tool", "skill", "workflow", "preference")
                and slug in ([d.get("project")] + d["projects"])]
        dec = [d for d in mine if d["type"] == "decision"]
        rest = [d for d in mine if d["type"] != "decision"]
        stack = set(map(str, p["meta"].get("stack") or []))
        related = []
        for other in projects:
            if other is p:
                continue
            shared = stack & set(map(str, other["meta"].get("stack") or []))
            if shared:
                related.append(f"- {_link(other)} — stack em comum: {', '.join(sorted(shared))}")
        block = ["### Decisões"] + ([_line(d) for d in dec] or ["_nenhuma ainda_"])
        block += ["", "### Aprendizados e recursos"] + ([_line(d) for d in rest[:25]] or ["_nenhum ainda_"])
        if related:
            block += ["", "### Projetos relacionados (automático)"] + related[:10]
        path = vault.root / p["path"]
        data, body, safe = vault.read(path)
        new_body = vault.replace_block(body, "memoria", "\n".join(block))
        if new_body != body:
            text = path.read_text(encoding="utf-8")
            fm_end = len(text) - len(body)
            if vault.write_text(path, text[:fm_end] + new_body):
                changed.append(p["path"])

    for rel in changed:
        index.upsert_path(vault.root / rel)
    index.set_meta("md_generated", today())
    return changed
