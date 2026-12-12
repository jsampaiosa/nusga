"""Recuperação contextual: busca ranqueada entre projetos e montagem de contexto."""
from __future__ import annotations

import math
import re
import sqlite3
from pathlib import Path

from .config import Config
from .index import Index
from .textutil import keywords, normalize, parse_date, today, truncate
from .vault import Vault

INACTIVE = {"outdated", "superseded", "reverted", "retired", "deprecated", "archived"}
STRONG = {("decision", "active"), ("preference", "confirmed"), ("learning", "confirmed")}
LOW_VALUE_TYPES = {"system", "template"}
TYPE_LABEL = {
    "decision": "decisão", "learning": "aprendizado", "preference": "preferência",
    "knowledge": "conhecimento", "tool": "ferramenta", "skill": "skill", "workflow": "workflow",
    "project": "projeto", "project-note": "nota de projeto", "inbox": "inbox", "note": "nota",
    "archived": "arquivo", "system": "sistema",
}


# ---------------------------------------------------------------------------- aliases
def load_aliases(vault: Vault) -> dict:
    """Lê 00-SYSTEM/ALIASES.md: linhas "- termo: sinônimo, sinônimo"."""
    path = vault.system / "ALIASES.md"
    groups = {}
    if not path.exists():
        return groups
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        match = re.match(r"^\s*[-*]\s*([^:]+):\s*(.+)$", line)
        if not match:
            continue
        terms = [match.group(1)] + match.group(2).split(",")
        normed = []
        for term in terms:
            t = " ".join(re.findall(r"[a-z0-9]+", normalize(term)))
            if t and t not in normed:
                normed.append(t)
        for t in normed:
            groups.setdefault(t, set()).update(normed)
    return groups


def _expand(terms: list, aliases: dict) -> list:
    groups = []
    for term in terms:
        variants = {term}
        if "-" in term or "." in term:  # "e-mail" -> "email" / "e mail"
            variants.add(re.sub(r"[-.]", "", term))
            variants.add(re.sub(r"[-.]", " ", term))
        for v in list(variants):
            variants.update(aliases.get(v, ()))
        # forma singular simples (pt/en): "automacoes" -> "automacao", "tests" -> "test"
        if len(term) > 4 and term.endswith("oes"):
            variants.add(term[:-3] + "ao")
        elif len(term) > 4 and term.endswith("s") and not term.endswith("ss"):
            variants.add(term[:-1])
        for v in list(variants):
            variants.update(aliases.get(v, ()))
        groups.append(sorted(variants, key=len))
    return groups


def _fts_term(variant: str) -> str:
    words = variant.split()
    phrase = " ".join(w.replace('"', "") for w in words)
    if not phrase:
        return ""
    if len(words) == 1 and len(phrase) >= 4:
        return f'"{phrase}"*'
    return f'"{phrase}"'


def _present(variant: str, haystack: str) -> bool:
    if " " in variant:
        return variant in haystack
    if len(variant) >= 4:
        return re.search(r"\b" + re.escape(variant), haystack) is not None
    return re.search(r"\b" + re.escape(variant) + r"\b", haystack) is not None


# ---------------------------------------------------------------------------- busca
def search(cfg: Config, index: Index, query: str, *, project: str = None, types=None,
           limit: int = 8, exclude=(), include_inactive: bool = False, min_coverage: float = None,
           max_terms: int = 12) -> list:
    terms = keywords(query, max_terms=max_terms)
    if not terms:
        return []
    groups = _expand(terms, load_aliases(index.vault))
    types = set(types or [])
    exclude = set(exclude)
    if min_coverage is None:
        min_coverage = float(cfg.get("context.min_coverage", 0.34))

    if index.has_fts:
        match = " OR ".join(filter(None, (_fts_term(v) for g in groups for v in g)))
        try:
            candidates = index.fts(match, limit=80)
        except Exception:  # sintaxe FTS inesperada: cai para o modo simples
            candidates = _fallback_candidates(index, groups)
    else:
        candidates = _fallback_candidates(index, groups)

    if not candidates:
        return []
    # Peso de cada grupo de termos (IDF). Termos que não existem no vault não penalizam
    # a cobertura; termos raros valem mais que termos genéricos.
    total_docs = max(1, index.count())
    dfs = _group_df(index, groups, candidates)
    weights = [math.log(1 + total_docs / df) if df else 0.0 for df in dfs]
    present_weight = sum(weights)
    if present_weight <= 0:
        return []
    ranks = [-(c.get("rank") or 0.0) for c in candidates]
    top_rank = max(ranks) or 1.0
    today_date = parse_date(today())
    results = []
    for cand, rank in zip(candidates, ranks):
        if cand["path"] in exclude:
            continue
        if types and cand["type"] not in types:
            continue
        if not types and cand["type"] in LOW_VALUE_TYPES:
            continue
        status = (cand.get("status") or "").lower()
        if status in INACTIVE and not include_inactive:
            continue
        head = normalize(" ".join([cand["title"], " ".join(cand["tags"]), cand["summary"] or ""]))
        full = head + " " + normalize(cand.get("body") or "")
        hits = [i for i, g in enumerate(groups) if weights[i] and any(_present(v, full) for v in g)]
        head_hits = [i for i in hits if any(_present(v, head) for v in groups[i])]
        if not hits:
            continue
        coverage = sum(weights[i] for i in hits) / present_weight
        head_cov = sum(weights[i] for i in head_hits) / present_weight
        if coverage < min_coverage:
            continue
        if len(hits) < 2 and not head_hits:
            continue  # um único termo solto no corpo não basta
        score = 0.40 * (rank / top_rank if top_rank > 0 else 0) + 0.45 * coverage + 0.15 * head_cov
        if project and (cand["project"] == project or project in cand["projects"]):
            score *= 1.5
        if (cand["type"], status) in STRONG:
            score *= 1.2
        if cand["type"] in LOW_VALUE_TYPES:
            score *= 0.45
        if cand["type"] == "archived" or "/99-ARCHIVE/" in "/" + cand["path"]:
            score *= 0.5
        if status in INACTIVE:
            score *= 0.4
        if (cand.get("confidence") or "") == "low":
            score *= 0.85
        evidence = cand["meta"].get("evidence")
        if isinstance(evidence, int) and evidence >= 2:
            score *= 1.1
        updated = parse_date(cand.get("updated") or "")
        if updated and today_date:
            age = max(0, (today_date - updated).days)
            score *= 1 + 0.25 * math.exp(-age / 120)
        cand["score"] = round(score, 4)
        cand["coverage"] = round(coverage, 2)
        results.append(cand)
    results.sort(key=lambda d: d["score"], reverse=True)
    return results[:limit]


def _group_df(index: Index, groups: list, candidates: list) -> list:
    """Número de documentos do vault que contêm cada grupo de termos."""
    out = []
    for group in groups:
        df = None
        if index.has_fts:
            match = " OR ".join(filter(None, (_fts_term(v) for v in group)))
            try:
                df = index.conn.execute(
                    "SELECT COUNT(*) FROM fts JOIN docs d ON d.path = fts.path WHERE fts MATCH ? "
                    "AND d.type NOT IN ('system', 'template')", (match,)).fetchone()[0]
            except sqlite3.Error:
                df = None
        if df is None:
            df = sum(1 for c in candidates if c["type"] not in LOW_VALUE_TYPES and any(_present(v, normalize(
                " ".join([c["title"], " ".join(c["tags"]), c["summary"] or "", c.get("body") or ""]))) for v in group))
        out.append(df)
    return out


def _fallback_candidates(index: Index, groups: list) -> list:
    out = []
    for doc in index.docs():
        hay = normalize(" ".join([doc["title"], " ".join(doc["tags"]), doc["summary"] or "", doc["body"] or ""]))
        hits = sum(1 for g in groups if any(_present(v, hay) for v in g))
        if hits:
            doc["rank"] = -float(hits)
            doc["snip"] = ""
            out.append(doc)
    out.sort(key=lambda d: d["rank"])
    return out[:80]


# ---------------------------------------------------------------------------- formatação
def describe(doc: dict, vault: Vault, with_snippet: bool = True) -> str:
    rel = doc["path"][:-3] if doc["path"].endswith(".md") else doc["path"]
    bits = [TYPE_LABEL.get(doc["type"], doc["type"])]
    if doc.get("status"):
        bits.append(doc["status"])
    if doc.get("project"):
        bits.append(f"projeto {doc['project']}")
    line = f"- [[{rel}|{doc['title']}]] ({' · '.join(bits)})"
    text = doc.get("summary") or ""
    if with_snippet and doc.get("snip") and not text:
        text = re.sub(r"\[\[([^\]|]+\|)?([^\]]+)\]\]", r"\2", doc["snip"])
        text = re.sub(r"(^|\s)#{1,6}\s", " ", text)
    if text and normalize(text) != normalize(doc["title"]):
        line += f" — {truncate(text, 240)}"
    return line


def _section(body: str, name: str) -> str:
    m = re.search(rf"^## {re.escape(name)}[ \t]*\n(.*?)(?=^## |\Z)", body or "", re.M | re.S)
    return m.group(1).strip() if m else ""


def details(doc: dict, max_len: int = 360) -> str:
    """Linha extra com o que o resumo não mostra: resto do conteúdo, por quê, alternativas descartadas."""
    body = doc.get("body") or ""
    main = re.split(r"^## ", body, maxsplit=1, flags=re.M)[0]
    text = " ".join(l.strip() for l in main.splitlines() if l.strip() and not l.lstrip().startswith("#"))
    text = re.sub(r"\[\[([^\]|]+\|)?([^\]]+)\]\]", r"\2", text)
    summary = (doc.get("summary") or "").rstrip("…").strip()
    if summary and normalize(text[:len(summary)]) == normalize(summary):
        text = text[len(summary):].strip()
    parts = [truncate(text, 200)] if len(text) > 15 else []
    if doc.get("type") == "decision":
        why = " ".join(_section(body, "Por quê").split())
        alts = [re.sub(r"^[-*+]\s+", "", l).strip() for l in _section(body, "Alternativas descartadas").splitlines()]
        alts = [a for a in alts if a]
        if why:
            parts.append("por quê: " + truncate(why, 140))
        if alts:
            parts.append("descartado: " + truncate("; ".join(alts), 160))
    return ("  ↳ " + truncate(" · ".join(parts), max_len)) if parts else ""


def _fit(lines: list, max_chars: int) -> str:
    out, size = [], 0
    for line in lines:
        if size + len(line) + 1 > max_chars:
            out.append("- … (contexto truncado; use brain_search para mais)")
            break
        out.append(line)
        size += len(line) + 1
    return "\n".join(out)


def _project_tasks(vault: Vault, slug: str, max_items: int = 6) -> list:
    path = vault.project_dir(slug) / "TASKS.md"
    if not path.exists():
        return []
    items = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        match = re.match(r"^\s*[-*]\s+\[ \]\s+(.+)$", line)
        if match:
            items.append(match.group(1).strip())
    return items[:max_items]


def session_context(cfg: Config, index: Index, project: dict = None, agent: str = "") -> str:
    """Contexto injetado no início de cada sessão."""
    vault = index.vault
    max_chars = int(cfg.get("context.session_max_chars", 9000))
    lines = ["# 🧠 Segundo Cérebro — contexto automático",
             f"Vault: `{vault.root}` · Agente: {agent or 'desconhecido'} · Data: {today()}"]
    slug = project.get("slug") if project else None
    seen = set()

    if slug:
        readme_rel = vault.rel(vault.project_readme(slug))
        doc = index.get(readme_rel) or {}
        meta = doc.get("meta") or {}
        lines += ["", f"## Projeto atual: [[{readme_rel[:-3]}|{doc.get('title') or slug}]]"]
        if doc.get("status"):
            lines.append(f"- Status: {doc['status']}")
        if doc.get("summary"):
            lines.append(f"- Resumo: {truncate(doc['summary'], 300)}")
        stack = meta.get("stack") or []
        if stack:
            lines.append("- Stack: " + ", ".join(map(str, stack)))
        tasks = _project_tasks(vault, slug)
        if tasks:
            lines.append("- Próximas etapas / pendências:")
            lines += [f"  - [ ] {truncate(t, 160)}" for t in tasks]
        proj_docs = [d for d in index.docs("(project=? OR projects LIKE ?) AND type IN ('decision','learning','knowledge','tool','skill','workflow')",
                                           (slug, f'%"{slug}"%'), limit=40)
                     if (d.get("status") or "").lower() not in INACTIVE]
        decisions = [d for d in proj_docs if d["type"] == "decision"][:6]
        learnings = [d for d in proj_docs if d["type"] != "decision"][:6]
        if decisions:
            lines.append("")
            lines.append("### Decisões ativas deste projeto")
            lines += [describe(d, vault, False) for d in decisions]
        if learnings:
            lines.append("")
            lines.append("### Aprendizados e recursos deste projeto")
            lines += [describe(d, vault, False) for d in learnings]
        seen.update(d["path"] for d in decisions + learnings)
        seen.add(readme_rel)

    prefs = [d for d in index.docs("type='preference' AND status='confirmed'", limit=12)]
    if prefs:
        lines += ["", "## Preferências confirmadas (respeitar sempre)"]
        lines += [describe(d, vault, False) for d in prefs]
        seen.update(d["path"] for d in prefs)

    global_dec = [d for d in index.docs("type='decision' AND status='active' AND (project='' OR project='global')", limit=8)]
    global_dec = [d for d in global_dec if d["path"] not in seen]
    if global_dec:
        lines += ["", "## Decisões globais ativas"]
        lines += [describe(d, vault, False) for d in global_dec]
        seen.update(d["path"] for d in global_dec)

    if slug:
        readme = index.get(vault.rel(vault.project_readme(slug))) or {}
        stack = (readme.get("meta") or {}).get("stack") or []
        query = " ".join(map(str, stack)) + " " + (readme.get("summary") or "")
        related = [d for d in search(cfg, index, query, limit=12, exclude=seen, min_coverage=0.15)
                   if d.get("project") != slug and d["type"] not in ("project", "system", "template", "inbox")][:5]
        if related:
            lines += ["", "## Conhecimento relacionado de outros projetos"]
            lines += [describe(d, vault) for d in related]
            seen.update(d["path"] for d in related)

    inbox = index.docs("type='inbox' AND (status='' OR status='new')", limit=50)
    if inbox:
        lines += ["", f"## Inbox: {len(inbox)} item(ns) aguardando triagem em `10-INBOX` "
                      "(classifique quando houver oportunidade: brain_remember + brain_deprecate)."]

    lines += [
        "",
        "## Como usar esta memória",
        "- O contexto relevante para cada pedido do usuário é injetado automaticamente; para ir além use a ferramenta MCP `brain_search` (ou `brain_read` para abrir uma nota).",
        "- Respeite decisões ativas e preferências confirmadas; se a tarefa conflitar com alguma, avise o usuário antes de seguir.",
        "- Ao concluir trabalho relevante, registre aprendizados/decisões/preferências com `brain_remember` e o estado do projeto com `brain_project_update` (regras: 00-SYSTEM/RULES.md).",
    ]
    return _fit(lines, max_chars)


def prompt_context(cfg: Config, index: Index, prompt: str, project: str = None, exclude=()) -> tuple:
    """Contexto específico para o pedido do usuário. Retorna (texto, paths)."""
    limit = int(cfg.get("context.prompt_max_results", 5))
    max_chars = int(cfg.get("context.prompt_max_chars", 3500))
    if len(keywords(prompt)) < 2:
        return "", []
    results = search(cfg, index, prompt[:2000], project=project, limit=limit + 4, exclude=exclude)
    results = [r for r in results if r["type"] not in ("system", "template")][:limit]
    if not results:
        return "", []
    lines = ["## 🧠 Segundo Cérebro — memória relacionada a este pedido",
             "(recuperado automaticamente do vault; abra a nota com brain_read se precisar do detalhe)"]
    for pos, r in enumerate(results):
        lines.append(describe(r, index.vault))
        if pos < 3 and r["type"] in ("decision", "learning", "preference", "knowledge", "workflow"):
            extra = details(r)
            if extra:
                lines.append(extra)
    conflicts = [r for r in results if r["type"] == "decision" and r.get("status") == "active"]
    if conflicts:
        lines.append("⚠ Há decisão ativa relacionada: siga-a ou explique ao usuário por que divergir.")
    return _fit(lines, max_chars), [r["path"] for r in results]
