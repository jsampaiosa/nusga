"""Estrutura do vault, leitura/escrita segura de notas e blocos gerenciados."""
from __future__ import annotations

import re
import shutil
from pathlib import Path

from . import frontmatter, safety
from .config import Config
from .textutil import today

FOLDERS = {
    "system": "00-SYSTEM",
    "projects": "01-PROJECTS",
    "knowledge": "02-KNOWLEDGE",
    "decisions": "03-DECISIONS",
    "preferences": "04-PREFERENCES",
    "tools": "05-TOOLS",
    "skills": "06-SKILLS",
    "workflows": "07-WORKFLOWS",
    "learnings": "08-LEARNINGS",
    "templates": "09-TEMPLATES",
    "inbox": "10-INBOX",
    "archive": "99-ARCHIVE",
}

DOMAINS = ["DEVELOPMENT", "AI-AGENTS", "AUTOMATION", "DATA", "MARKETING", "DESIGN", "BUSINESS"]

# Pasta -> tipo inferido para notas sem "type" no frontmatter.
FOLDER_TYPES = {
    "00-SYSTEM": "system",
    "02-KNOWLEDGE": "knowledge",
    "03-DECISIONS": "decision",
    "04-PREFERENCES": "preference",
    "05-TOOLS": "tool",
    "06-SKILLS": "skill",
    "07-WORKFLOWS": "workflow",
    "08-LEARNINGS": "learning",
    "09-TEMPLATES": "template",
    "10-INBOX": "inbox",
    "99-ARCHIVE": "archived",
}

NOTE_ORDER = [
    "id", "type", "title", "summary", "status", "confidence", "kind", "domain", "project", "projects",
    "tags", "created", "updated", "source", "evidence", "supersedes", "superseded_by",
    "slug", "paths", "remote", "stack",
]

SKELETON = Path(__file__).parent / "skeleton"
_BLOCK = "<!-- brain:auto:{name} -->"
_BLOCK_END = "<!-- /brain:auto:{name} -->"


class VaultError(RuntimeError):
    pass


class Vault:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.root = cfg.vault
        self.brain = cfg.brain_dir

    # ------------------------------------------------------------------ caminhos
    def folder(self, key: str) -> Path:
        return self.brain / FOLDERS[key]

    @property
    def system(self) -> Path:
        return self.folder("system")

    def rel(self, path: Path) -> str:
        return Path(path).resolve().relative_to(self.root).as_posix()

    def resolve(self, rel_or_abs: str) -> Path:
        """Resolve um caminho garantindo que ele está dentro do vault."""
        raw = str(rel_or_abs).strip()
        if raw.startswith("[[") and raw.endswith("]]"):
            raw = raw[2:-2].split("|")[0]
        path = Path(raw)
        if not path.is_absolute():
            path = self.root / raw
        if path.suffix != ".md" and not path.exists():
            path = path.with_name(path.name + ".md")
        path = path.resolve()
        if path != self.root and self.root not in path.parents:
            raise VaultError(f"caminho fora do vault: {rel_or_abs}")
        return path

    def link(self, path: Path, title: str = None) -> str:
        rel = self.rel(path)
        if rel.endswith(".md"):
            rel = rel[:-3]
        return f"[[{rel}|{title}]]" if title else f"[[{rel}]]"

    def project_dir(self, slug: str) -> Path:
        return self.folder("projects") / slug

    def project_readme(self, slug: str) -> Path:
        return self.project_dir(slug) / "README.md"

    # ------------------------------------------------------------------ leitura/escrita
    def read(self, path: Path):
        text = Path(path).read_text(encoding="utf-8", errors="replace")
        return frontmatter.read(text)

    def write_text(self, path: Path, text: str) -> bool:
        return safety.atomic_write(
            Path(path), text, vault_root=self.root, backups_dir=self.cfg.backups_dir
        )

    def write_note(self, path: Path, data: dict, body: str) -> bool:
        return self.write_text(path, frontmatter.compose(data, body, NOTE_ORDER))

    def lock(self) -> safety.FileLock:
        return safety.FileLock(self.cfg.locks_dir / "vault.lock")

    # ------------------------------------------------------------------ blocos gerenciados
    @staticmethod
    def replace_block(text: str, name: str, content: str) -> str:
        start, end = _BLOCK.format(name=name), _BLOCK_END.format(name=name)
        block = f"{start}\n{content.rstrip()}\n{end}"
        pattern = re.compile(re.escape(start) + r"[\s\S]*?" + re.escape(end))
        if pattern.search(text):
            return pattern.sub(lambda _m: block, text, count=1)
        sep = "" if text.endswith("\n\n") else ("\n" if text.endswith("\n") else "\n\n")
        return f"{text}{sep}{block}\n"

    def update_block(self, path: Path, name: str, content: str) -> bool:
        path = Path(path)
        text = path.read_text(encoding="utf-8") if path.exists() else ""
        return self.write_text(path, self.replace_block(text, name, content))

    # ------------------------------------------------------------------ estrutura
    def scaffold(self) -> list:
        """Cria pastas e arquivos de sistema ausentes. Nunca sobrescreve nada."""
        created = []
        self.root.mkdir(parents=True, exist_ok=True)
        for key, name in FOLDERS.items():
            path = self.brain / name
            if not path.exists():
                path.mkdir(parents=True)
                created.append(self.rel(path) + "/")
        for domain in DOMAINS:
            path = self.folder("knowledge") / domain
            if not path.exists():
                path.mkdir(parents=True)
                created.append(self.rel(path) + "/")
        replacements = {
            "{{DATE}}": today(),
            "{{BRAIN}}": self.rel(self.brain) if self.brain != self.root else "",
            "{{BRAIN_PREFIX}}": (self.rel(self.brain) + "/") if self.brain != self.root else "",
            "{{STATE_DIR}}": str(self.cfg.home),
        }
        for src in sorted(SKELETON.rglob("*.md")):
            rel = src.relative_to(SKELETON)
            dest = self.brain / rel
            if dest.exists():
                continue
            text = src.read_text(encoding="utf-8")
            for key, value in replacements.items():
                text = text.replace(key, value)
            dest.parent.mkdir(parents=True, exist_ok=True)
            self.write_text(dest, text)
            created.append(self.rel(dest))
        return created

    def missing_system_files(self) -> list:
        missing = []
        for src in SKELETON.rglob("*.md"):
            dest = self.brain / src.relative_to(SKELETON)
            if not dest.exists():
                missing.append(str(src.relative_to(SKELETON)))
        return missing


def infer_type(rel_path: str, brain_prefix: str) -> str:
    rel = rel_path
    if brain_prefix and rel.startswith(brain_prefix):
        rel = rel[len(brain_prefix):]
    parts = rel.split("/")
    if parts[0] == "01-PROJECTS" and len(parts) >= 3:
        return "project" if parts[-1] == "README.md" and len(parts) == 3 else "project-note"
    return FOLDER_TYPES.get(parts[0], "note")


def infer_project(rel_path: str, brain_prefix: str):
    rel = rel_path[len(brain_prefix):] if brain_prefix and rel_path.startswith(brain_prefix) else rel_path
    parts = rel.split("/")
    if parts[0] == "01-PROJECTS" and len(parts) >= 3:
        return parts[1]
    return None


def copy_tree_safely(src: Path, dest: Path) -> None:
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(src, dest, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
