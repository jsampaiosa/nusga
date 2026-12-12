"""Identificação, registro e atualização de projetos."""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from . import safety
from .config import Config
from .index import Index
from .textutil import first_sentence, normalize, slugify, today, truncate

MARKERS = (
    ".git", "package.json", "pyproject.toml", "requirements.txt", "setup.py", "Cargo.toml", "go.mod",
    "composer.json", "Gemfile", "pom.xml", "build.gradle", "deno.json", "SKILL.md", "AGENTS.md",
    "CLAUDE.md", ".obsidian", "Dockerfile", "index.html", "wp-config.php",
)

_STACK_DEPS = {
    "next": "nextjs", "react": "react", "vue": "vue", "svelte": "svelte", "astro": "astro",
    "vite": "vite", "express": "express", "tailwindcss": "tailwind", "typescript": "typescript",
    "@anthropic-ai/sdk": "anthropic-sdk", "openai": "openai-sdk", "@supabase/supabase-js": "supabase",
    "firebase": "firebase", "prisma": "prisma", "stripe": "stripe", "resend": "resend",
    "nodemailer": "nodemailer", "playwright": "playwright", "puppeteer": "puppeteer",
    "django": "django", "flask": "flask", "fastapi": "fastapi", "pandas": "pandas", "numpy": "numpy",
    "scikit-learn": "scikit-learn", "matplotlib": "matplotlib", "streamlit": "streamlit",
    "anthropic": "anthropic-sdk", "langchain": "langchain", "selenium": "selenium",
    "requests": "requests", "pyautogui": "pyautogui", "sweetviz": "sweetviz", "xgboost": "xgboost",
}


def _git(root: Path, *args, timeout: float = 3.0):
    try:
        out = subprocess.run(
            ["git", "-C", str(root), *args], capture_output=True, text=True, timeout=timeout
        )
        return out.stdout.strip() if out.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


def clean_remote(url: str):
    if not url:
        return None
    url = re.sub(r"(?i)^(https?://)[^/@]+@", r"\1", url.strip())  # remove credenciais
    return url


def find_root(cwd: Path):
    cwd = Path(cwd).resolve()
    top = _git(cwd, "rev-parse", "--show-toplevel")
    if top:
        return Path(top).resolve()
    home = Path.home().resolve()
    for candidate in [cwd, *cwd.parents]:
        if candidate == home or candidate == candidate.parent:
            break
        if any((candidate / m).exists() for m in MARKERS):
            return candidate
    return None


def detect(cfg: Config, cwd) -> dict:
    """Identifica o projeto do diretório atual. Retorna None se não for projeto."""
    if not cwd:
        return None
    try:
        cwd = Path(cwd).resolve()
    except OSError:
        return None
    try:
        vault = cfg.vault
    except Exception:
        vault = None
    if vault and (cwd == vault or vault in cwd.parents):
        return {"slug": "second-brain", "name": "Segundo Cérebro", "root": str(vault), "remote": None}
    root = find_root(cwd)
    if root is None:
        return None
    home = Path.home().resolve()
    ignored = [Path(p).expanduser().resolve() for p in cfg.get("projects.ignore_paths", [])]
    ignored.append(cfg.home.resolve())
    if root == home or any(root == p or p in root.parents for p in ignored):
        return None
    remote = clean_remote(_git(root, "config", "--get", "remote.origin.url"))
    name = root.name
    if remote:
        tail = re.split(r"[/:]", remote.rstrip("/"))[-1]
        name = re.sub(r"\.git$", "", tail) or name
    return {"slug": slugify(name, 50), "name": name, "root": root.as_posix(), "remote": remote}


def detect_stack(root: Path) -> list:
    root = Path(root)
    stack = []

    def add(tag):
        if tag not in stack:
            stack.append(tag)

    try:
        pkg = root / "package.json"
        if pkg.exists():
            add("node")
            data = json.loads(pkg.read_text(encoding="utf-8", errors="replace") or "{}")
            deps = {**data.get("dependencies", {}), **data.get("devDependencies", {})}
            for dep in deps:
                if dep in _STACK_DEPS:
                    add(_STACK_DEPS[dep])
        reqs = ""
        for name in ("requirements.txt", "pyproject.toml", "setup.py", "Pipfile"):
            if (root / name).exists():
                add("python")
                reqs += normalize((root / name).read_text(encoding="utf-8", errors="replace"))[:20000]
        for dep, tag in _STACK_DEPS.items():
            if reqs and re.search(r"(^|[\s\"'\[])" + re.escape(dep) + r"([\s=<>~!\"'\],;]|$)", reqs, re.M):
                add(tag)
        names = {p.name for p in root.iterdir()} if root.is_dir() else set()
        files = list(root.glob("*.ipynb"))[:1]
        if files:
            add("jupyter")
            add("python")
        for marker, tag in (("Cargo.toml", "rust"), ("go.mod", "go"), ("composer.json", "php"),
                            ("Gemfile", "ruby"), ("Dockerfile", "docker"), ("wp-config.php", "wordpress"),
                            ("SKILL.md", "claude-skill"), (".obsidian", "obsidian"),
                            ("index.html", "static-site")):
            if marker in names:
                add(tag)
        if (root / ".claude" / "skills").exists() or (root / "skills").exists():
            add("skills")
    except (OSError, ValueError):
        pass
    return stack[:15]


def readme_summary(root: Path) -> str:
    for name in ("README.md", "readme.md", "README.MD", "README"):
        path = Path(root) / name
        if path.exists():
            text = path.read_text(encoding="utf-8", errors="replace")[:6000]
            text = re.sub(r"<[^>]+>", " ", text)
            clean, _ = safety.redact(first_sentence(text, 300))
            return clean
    return ""


def _readme_body(info: dict, summary: str) -> str:
    return f"""# {info['name']}

## Objetivo
{summary or '_(a preencher — os agentes atualizam via brain_project_update)_'}

## Estado atual
<!-- brain:auto:estado -->
- Status: active · atualizado em {today()}
<!-- /brain:auto:estado -->

## Estrutura e dependências importantes
_(a preencher)_

## Relação com outros projetos
_(a preencher)_

## Notas livres
_(espaço seu — o sistema nunca altera texto fora dos blocos `brain:auto`)_
"""


def find_registered(index: Index, info: dict):
    """Procura o README de projeto já registrado (por caminho, remote ou slug)."""
    for doc in index.docs("type='project'"):
        meta = doc.get("meta") or {}
        paths = meta.get("paths") or []
        if isinstance(paths, str):
            paths = [paths]
        if info.get("root") in paths:
            return doc
        if info.get("remote") and meta.get("remote") == info.get("remote"):
            return doc
    readme = index.vault.project_readme(info["slug"])
    if readme.exists():
        return index.get(index.vault.rel(readme)) or {"path": index.vault.rel(readme), "project": info["slug"]}
    return None


def ensure_registered(cfg: Config, index: Index, info: dict) -> tuple:
    """Garante que o projeto existe no vault. Retorna (slug, criado: bool)."""
    vault = index.vault
    with vault.lock():
        existing = find_registered(index, info)
        if existing:
            slug = existing.get("project") or info["slug"]
            path = vault.root / existing["path"]
            data, body, safe = vault.read(path)
            paths = data.get("paths") or []
            if isinstance(paths, str):
                paths = [paths]
            if safe and info.get("root") and info["root"] not in paths:
                data["paths"] = paths + [info["root"]]
                data["updated"] = today()
                vault.write_note(path, data, body)
                index.upsert_path(path)
            return slug, False
        slug = info["slug"]
        readme = vault.project_readme(slug)
        root = Path(info["root"]) if info.get("root") else None
        stack = detect_stack(root) if root and root.exists() else []
        summary = readme_summary(root) if root and root.exists() else ""
        data = {
            "id": f"proj-{slug}", "type": "project", "title": info.get("name") or slug,
            "summary": truncate(summary, 280) if summary else "", "status": "active",
            "slug": slug, "paths": [info["root"]] if info.get("root") else [],
            "remote": info.get("remote") or "", "stack": stack,
            "tags": ["projeto"] + stack[:6], "created": today(), "updated": today(),
        }
        vault.write_note(readme, data, _readme_body(info, summary))
        index.upsert_path(readme)
        safety.log_event(cfg.home, "project.registered", slug=slug, root=info.get("root"))
        append_changelog(vault, f"Projeto registrado: {vault.link(readme, slug)}")
        return slug, True


def append_changelog(vault, line: str) -> None:
    path = vault.system / "CHANGELOG.md"
    text = path.read_text(encoding="utf-8") if path.exists() else "# Histórico de alterações\n\n"
    if not text.endswith("\n"):
        text += "\n"
    text += f"- {today()} · {line}\n"
    vault.write_text(path, text)


def _merge_checklist(text: str, section: str, items: list, checked: bool = False) -> str:
    header = f"## {section}"
    if header not in text:
        text = text.rstrip("\n") + f"\n\n{header}\n"
    head, _, rest = text.partition(header)
    nxt = re.search(r"\n## ", rest)
    block, tail = (rest[: nxt.start()], rest[nxt.start():]) if nxt else (rest, "")
    existing = {normalize(re.sub(r"^\s*[-*]\s+\[[ xX]\]\s+", "", l)).strip() for l in block.splitlines() if l.strip()}
    mark = "x" if checked else " "
    for item in items:
        item = item.strip()
        if item and normalize(item) not in existing:
            suffix = f" ✅ {today()}" if checked else ""
            block = block.rstrip("\n") + f"\n- [{mark}] {item}{suffix}"
            existing.add(normalize(item))
    return head + header + block.rstrip("\n") + "\n" + tail


def update_project(cfg: Config, index: Index, slug: str, *, status=None, summary=None,
                   next_steps=None, issues=None, done=None, stack=None, source="agent") -> dict:
    vault = index.vault
    readme = vault.project_readme(slug)
    changes = []
    with vault.lock():
        if not readme.exists():
            ensure_registered(cfg, index, {"slug": slug, "name": slug, "root": None, "remote": None})
        data, body, safe = vault.read(readme)
        if safe:
            if status:
                data["status"] = status
                changes.append(f"status={status}")
            if summary:
                clean, _ = safety.redact(summary)
                data["summary"] = truncate(clean, 280)
                changes.append("resumo")
            if stack:
                merged = list(dict.fromkeys([*(data.get("stack") or []), *stack]))
                data["stack"] = merged
                changes.append("stack")
            data["updated"] = today()
            body = vault.replace_block(
                body, "estado",
                f"- Status: {data.get('status', 'active')} · atualizado em {today()} ({source})"
                + (f"\n- {data['summary']}" if data.get("summary") else ""),
            )
            vault.write_note(readme, data, body)
        tasks_path = vault.project_dir(slug) / "TASKS.md"
        if next_steps or issues or done:
            text = tasks_path.read_text(encoding="utf-8") if tasks_path.exists() else (
                f"---\ntype: project-note\nproject: {slug}\ntags: [tarefas]\n---\n\n# Tarefas — {slug}\n"
            )
            clean = lambda xs: [safety.redact(x)[0] for x in (xs or [])]
            if next_steps:
                text = _merge_checklist(text, "Próximas etapas", clean(next_steps))
                changes.append(f"{len(next_steps)} próxima(s) etapa(s)")
            if issues:
                text = _merge_checklist(text, "Problemas pendentes", clean(issues))
                changes.append(f"{len(issues)} pendência(s)")
            if done:
                for item in clean(done):
                    pattern = re.compile(r"^(\s*[-*]\s+)\[ \](\s+" + re.escape(item.strip()) + r".*)$", re.M | re.I)
                    text, n = pattern.subn(lambda m: f"{m.group(1)}[x]{m.group(2)} ✅ {today()}", text)
                    if not n:
                        text = _merge_checklist(text, "Concluído", [item], checked=True)
                changes.append(f"{len(done)} concluída(s)")
            vault.write_text(tasks_path, text)
            index.upsert_path(tasks_path)
        index.upsert_path(readme)
    safety.log_event(cfg.home, "project.updated", slug=slug, changes=changes)
    return {"project": slug, "changes": changes, "readme": vault.rel(readme)}
