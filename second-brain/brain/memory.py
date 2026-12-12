"""Registro de memória: criação de notas atômicas, deduplicação, promoção e substituição."""
from __future__ import annotations

import re
import time
from pathlib import Path

from . import safety
from .config import Config
from .index import Index
from .projects import append_changelog
from .textutil import first_sentence, jaccard, keywords, normalize, overlap, slugify, term_set, today, truncate
from .vault import DOMAINS

TYPES = {
    "learning": {"folder": "08-LEARNINGS", "dated": True, "prefix": "lrn",
                 "statuses": ["confirmed", "hypothesis", "experimental", "outdated"], "default": "confirmed"},
    "decision": {"folder": "03-DECISIONS", "dated": True, "prefix": "dec",
                 "statuses": ["active", "proposed", "superseded", "reverted"], "default": "active"},
    "preference": {"folder": "04-PREFERENCES", "dated": False, "prefix": "pref",
                   "statuses": ["confirmed", "candidate", "retired"], "default": "candidate"},
    "knowledge": {"folder": "02-KNOWLEDGE", "dated": False, "prefix": "know",
                  "statuses": ["confirmed", "draft", "outdated"], "default": "confirmed"},
    "tool": {"folder": "05-TOOLS", "dated": False, "prefix": "tool",
             "statuses": ["active", "evaluating", "deprecated"], "default": "active"},
    "skill": {"folder": "06-SKILLS", "dated": False, "prefix": "skill",
              "statuses": ["active", "draft", "deprecated"], "default": "active"},
    "workflow": {"folder": "07-WORKFLOWS", "dated": False, "prefix": "wf",
                 "statuses": ["active", "draft", "deprecated"], "default": "active"},
    "inbox": {"folder": "10-INBOX", "dated": True, "prefix": "inb",
              "statuses": ["new", "triaged"], "default": "new"},
}
INACTIVE_STATUS = {"learning": "outdated", "decision": "superseded", "preference": "retired",
                   "knowledge": "outdated", "tool": "deprecated", "skill": "deprecated",
                   "workflow": "deprecated", "inbox": "triaged"}
STATUS_ALIASES = {
    "fato": "confirmed", "fact": "confirmed", "confirmado": "confirmed", "confirmada": "confirmed",
    "definitiva": "active", "definitive": "active", "ativa": "active", "hipotese": "hypothesis",
    "hipótese": "hypothesis", "experimento": "experimental", "experiment": "experimental",
    "sugestao": "candidate", "sugestão": "candidate", "suggestion": "candidate", "proposta": "proposed",
    "desatualizado": "outdated", "obsoleto": "outdated", "deprecated": "deprecated",
}
PROMOTE_AT = 2  # evidências independentes para promover preferência candidata
_MIN_CONTENT = 12


class MemoryError_(ValueError):
    pass


def _norm_status(ntype: str, status) -> str:
    spec = TYPES[ntype]
    if not status:
        return spec["default"]
    s = STATUS_ALIASES.get(normalize(str(status)).strip(), normalize(str(status)).strip())
    if s not in spec["statuses"]:
        raise MemoryError_(f"status '{status}' inválido para {ntype}; use um de {spec['statuses']}")
    return s


def _domain_folder(domain: str) -> str:
    if not domain:
        return "DEVELOPMENT"
    d = slugify(domain).upper()
    aliases = {"DEV": "DEVELOPMENT", "DESENVOLVIMENTO": "DEVELOPMENT", "AI": "AI-AGENTS", "IA": "AI-AGENTS",
               "AGENTS": "AI-AGENTS", "AGENTES": "AI-AGENTS", "AUTOMACAO": "AUTOMATION",
               "DADOS": "DATA", "DATA-SCIENCE": "DATA", "NEGOCIOS": "BUSINESS"}
    d = aliases.get(d, d)
    return d if d in DOMAINS else d[:40]


def _unique_path(folder: Path, stem: str) -> Path:
    path = folder / f"{stem}.md"
    n = 2
    while path.exists():
        path = folder / f"{stem}-{n}.md"
        n += 1
    return path


def _core_text(body: str) -> str:
    """Corpo da nota sem as seções automáticas (relacionado/evidências)."""
    return re.split(r"\n## (?:Relacionado|Evidências)\b", body or "")[0]


def find_duplicate(index: Index, ntype: str, title: str, content: str, project: str = None):
    """Procura nota equivalente já existente do mesmo tipo (fusão em vez de duplicata)."""
    title_terms = term_set(title, 20)
    content_terms = term_set(title + " " + content, 60)
    norm_title = " ".join(sorted(title_terms))
    candidates = {}
    query_terms = keywords(title + " " + content, 14)
    if index.has_fts and query_terms:
        match = " OR ".join(f'"{t}"' for t in query_terms)
        try:
            for doc in index.fts(match, limit=25):
                candidates[doc["path"]] = doc
        except Exception:
            pass
    for doc in index.docs("type=?", (ntype,), limit=500):
        if " ".join(sorted(term_set(doc["title"], 20))) == norm_title:
            candidates[doc["path"]] = doc
    best, best_score = None, 0.0
    for doc in candidates.values():
        if doc["type"] != ntype:
            continue
        if ntype == "decision" and project and doc.get("project") not in (project, "", "global") \
                and project not in doc.get("projects", []):
            continue  # decisões de projetos diferentes não se fundem
        other_title = term_set(doc["title"], 20)
        shared = len(title_terms & other_title)
        t_sim = max(jaccard(title_terms, other_title),
                    0.9 * overlap(title_terms, other_title) if shared >= 3 else 0.0)
        c_sim = jaccard(content_terms, term_set(doc["title"] + " " + _core_text(doc.get("body")), 80))
        same_title = bool(norm_title) and " ".join(sorted(other_title)) == norm_title
        if same_title or t_sim >= 0.6 or (t_sim >= 0.4 and c_sim >= 0.3) or c_sim >= 0.6:
            score = 1.0 if same_title else max(t_sim, c_sim)
            if score > best_score:
                best, best_score = doc, score
    return best


def _sections(why, alternatives, consequences) -> str:
    out = ""
    if why:
        out += f"\n## Por quê\n{why.strip()}\n"
    if alternatives:
        items = alternatives if isinstance(alternatives, list) else [alternatives]
        out += "\n## Alternativas descartadas\n" + "\n".join(f"- {a.strip()}" for a in items if str(a).strip()) + "\n"
    if consequences:
        out += f"\n## Consequências\n{consequences.strip()}\n"
    return out


def remember(cfg: Config, index: Index, *, type: str, title: str, content: str, project: str = None,
             tags=None, status: str = None, confidence: str = "medium", domain: str = None, kind: str = None,
             why: str = None, alternatives=None, consequences=None, supersedes: str = None,
             user_confirmed: bool = False, source: str = "agent", cwd: str = None) -> dict:
    vault = index.vault
    ntype = normalize(type or "").strip()
    ntype = {"aprendizado": "learning", "decisao": "decision", "preferencia": "preference",
             "conhecimento": "knowledge", "ferramenta": "tool", "padrao": "knowledge",
             "pattern": "knowledge", "resource": "knowledge", "recurso": "knowledge"}.get(ntype, ntype)
    if ntype not in TYPES:
        raise MemoryError_(f"tipo inválido '{type}'; use um de {sorted(TYPES)}")
    if not title or not title.strip():
        raise MemoryError_("título obrigatório")
    if confidence not in ("high", "medium", "low"):
        confidence = "medium"

    findings = []
    fields = {"title": title, "content": content or "", "why": why or "", "consequences": consequences or ""}
    for key, value in list(fields.items()):
        fields[key], found = safety.redact(value)
        findings += found
    alts = alternatives if isinstance(alternatives, list) else ([alternatives] if alternatives else [])
    alts = [safety.redact(str(a))[0] for a in alts]
    title, content = truncate(fields["title"], 140), fields["content"].strip()
    leftover = re.sub(r"\[REDACTED[^\]]*\]", "", content)
    if len(leftover.strip()) < _MIN_CONTENT:
        raise MemoryError_("conteúdo vazio ou composto apenas por segredos — nada registrado")

    status = _norm_status(ntype, status)
    if ntype == "preference" and user_confirmed:
        status = "confirmed"
    project = slugify(project, 50) if project else None
    tags = [slugify(t, 40) for t in (tags or []) if str(t).strip()]
    tags = list(dict.fromkeys(tags))[:12]
    summary = first_sentence(content, 220) or truncate(title, 220)
    evidence_line = f"- {today()} · {source}" + (f" · {project}" if project else "") + f": {truncate(summary, 160)}"

    with vault.lock():
        index.refresh()
        dup = find_duplicate(index, ntype, title, content, project)
        if dup:
            result = _merge(cfg, index, dup, content, project, tags, evidence_line, source, why, alts, consequences)
        else:
            result = _create(cfg, index, ntype, title, summary, content, status, confidence, project, tags,
                             domain, kind, source, fields["why"], alts, fields["consequences"], evidence_line)
        if supersedes:
            try:
                old = deprecate(cfg, index, supersedes, reason=f"substituída por {result['title']}",
                                superseded_by=result["path"], _locked=True)
                result["superseded"] = old["path"]
                _set_supersedes(index, result["path"], old["path"])
            except Exception as exc:  # não impede o registro principal
                result.setdefault("warnings", []).append(f"não foi possível substituir '{supersedes}': {exc}")
        safety.append_jsonl(cfg.logs_dir / "memory-ledger.jsonl", {
            "ts": time.time(), "date": today(), "action": result["action"], "type": ntype,
            "path": result["path"], "project": project or "", "cwd": str(cwd or ""), "source": source,
        })
    if findings:
        result["redacted"] = sorted(set(findings))
    safety.log_event(cfg.home, "memory." + result["action"], path=result["path"], type=ntype, source=source)
    return result


def _create(cfg, index, ntype, title, summary, content, status, confidence, project, tags, domain, kind,
            source, why, alts, consequences, evidence_line) -> dict:
    vault = index.vault
    spec = TYPES[ntype]
    folder = vault.brain / spec["folder"]
    if ntype == "knowledge":
        folder = folder / _domain_folder(domain)
    folder.mkdir(parents=True, exist_ok=True)
    slug = slugify(title, 60)
    stem = f"{today()}-{slug}" if spec["dated"] else slug
    path = _unique_path(folder, stem)
    nid = f"{spec['prefix']}-{today().replace('-', '')}-{slug[:40]}"
    if index.conn.execute("SELECT 1 FROM docs WHERE nid=?", (nid,)).fetchone():
        nid += "-" + path.stem[-4:]
    data = {
        "id": nid, "type": ntype, "title": title, "summary": summary, "status": status,
        "confidence": confidence, "project": project or "global", "projects": [project] if project else [],
        "tags": tags, "created": today(), "updated": today(), "source": source, "evidence": 1,
    }
    if kind:
        data["kind"] = slugify(kind, 30)
    if ntype == "knowledge" or domain:
        data["domain"] = _domain_folder(domain).lower()
    body = f"# {title}\n\n{content.strip()}\n" + _sections(why, alts, consequences)
    if project:
        body += f"\n## Relacionado\n- Projeto: {vault.link(vault.project_readme(project), project)}\n"
    body += f"\n## Evidências\n{evidence_line}\n"
    vault.write_note(path, data, body)
    index.upsert_path(path)
    append_changelog(vault, f"{ntype} criada: {vault.link(path, title)} ({status}, {source})")
    return {"action": "created", "path": vault.rel(path), "title": title, "type": ntype, "status": status}


def _merge(cfg, index, dup, content, project, tags, evidence_line, source, why, alts, consequences) -> dict:
    vault = index.vault
    path = vault.root / dup["path"]
    data, body, safe = vault.read(path)
    title = data.get("title") or dup["title"]
    existing_terms = term_set(body, 200)
    new_terms = term_set(content, 80)
    novelty = len(new_terms - existing_terms) / max(1, len(new_terms))
    promoted = False
    if "## Evidências" not in body:
        body = body.rstrip("\n") + "\n\n## Evidências\n"
    already = evidence_line.split(":")[0] in body  # mesma data/fonte/projeto
    if novelty >= 0.35:
        update = f"\n### Atualização {today()} ({source})\n{content.strip()}\n" + _sections(why, alts, consequences)
        head, _, tail = body.partition("## Evidências")
        body = head.rstrip("\n") + "\n" + update + "\n## Evidências" + tail
    if not already:
        body = body.rstrip("\n") + "\n" + evidence_line + "\n"
    if safe:
        if not already:
            data["evidence"] = int(data.get("evidence") or 1) + 1
        data["updated"] = today()
        projects = list(data.get("projects") or [])
        if project and project not in projects:
            data["projects"] = projects + [project]
        if tags:
            data["tags"] = list(dict.fromkeys([*(data.get("tags") or []), *tags]))[:15]
        if data.get("type") == "preference" and data.get("status") == "candidate" \
                and int(data.get("evidence") or 1) >= PROMOTE_AT:
            data["status"] = "confirmed"
            promoted = True
        vault.write_note(path, data, body)
    else:
        vault.write_text(path, path.read_text(encoding="utf-8").rstrip("\n") + "\n" + evidence_line + "\n")
    index.upsert_path(path)
    if promoted:
        append_changelog(vault, f"preferência promovida a confirmada (evidências: {data.get('evidence')}): {vault.link(path, title)}")
    elif novelty >= 0.35:
        append_changelog(vault, f"{dup['type']} atualizada: {vault.link(path, title)} ({source})")
    return {"action": "merged", "path": dup["path"], "title": title, "type": dup["type"],
            "status": data.get("status", dup.get("status")), "evidence": data.get("evidence"),
            "promoted": promoted, "novel_content_added": novelty >= 0.35}


def _resolve_note(index: Index, ref: str) -> Path:
    vault = index.vault
    try:
        path = vault.resolve(ref)
        if path.exists():
            return path
    except Exception:
        pass
    norm = " ".join(keywords(ref, 30))
    for doc in index.docs():
        if doc["title"] == ref or (norm and " ".join(keywords(doc["title"], 30)) == norm) or doc.get("nid") == ref:
            return vault.root / doc["path"]
    raise MemoryError_(f"nota não encontrada: {ref}")


def _set_supersedes(index: Index, new_rel: str, old_rel: str) -> None:
    vault = index.vault
    path = vault.root / new_rel
    data, body, safe = vault.read(path)
    if safe:
        old = old_rel[:-3] if old_rel.endswith(".md") else old_rel
        data["supersedes"] = [f"[[{old}]]"]
        vault.write_note(path, data, body)
        index.upsert_path(path)


def deprecate(cfg: Config, index: Index, ref: str, reason: str, superseded_by: str = None,
              _locked: bool = False) -> dict:
    vault = index.vault
    lock = vault.lock()
    lock.acquire()
    try:
        path = _resolve_note(index, ref)
        data, body, safe = vault.read(path)
        ntype = data.get("type") or (index.get(vault.rel(path)) or {}).get("type", "note")
        new_status = INACTIVE_STATUS.get(ntype, "outdated")
        reason_clean, _ = safety.redact(reason or "")
        note = f"\n> [!warning] {new_status.upper()} em {today()}: {reason_clean}"
        if superseded_by:
            target = superseded_by[:-3] if superseded_by.endswith(".md") else superseded_by
            note += f" → [[{target}]]"
        if safe:
            data["status"] = new_status
            data["updated"] = today()
            if superseded_by:
                data["superseded_by"] = f"[[{superseded_by[:-3] if superseded_by.endswith('.md') else superseded_by}]]"
            title_match = re.search(r"^# .+$", body, re.M)
            if title_match:
                body = body[: title_match.end()] + "\n" + note + "\n" + body[title_match.end():]
            else:
                body = note.lstrip("\n") + "\n\n" + body
            vault.write_note(path, data, body)
        else:
            vault.write_text(path, path.read_text(encoding="utf-8").rstrip("\n") + "\n" + note + "\n")
        index.upsert_path(path)
        append_changelog(vault, f"{ntype} marcada como {new_status}: {vault.link(path, data.get('title'))} — {truncate(reason_clean, 120)}")
        safety.log_event(cfg.home, "memory.deprecated", path=vault.rel(path), status=new_status)
        return {"action": "deprecated", "path": vault.rel(path), "status": new_status}
    finally:
        lock.release()
