"""Índice incremental do vault em SQLite (FTS5 quando disponível).

O índice é um cache: pode ser apagado e reconstruído a qualquer momento a partir
do vault. Se o banco estiver corrompido, ele é isolado e reconstruído.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from pathlib import Path

from . import frontmatter, safety
from .config import Config
from .textutil import first_sentence
from .vault import Vault, infer_project, infer_type

SCHEMA_VERSION = "3"
_TAG = re.compile(r"(?<![\w/&#`])#([A-Za-zÀ-ſ][\wÀ-ſ/\-]{1,40})")
_LINK = re.compile(r"\[\[([^\]|#]+)")
_H1 = re.compile(r"^#\s+(.+)$", re.M)
META_KEYS = ("paths", "remote", "stack", "slug", "kind", "evidence", "supersedes", "superseded_by")


def _as_list(value) -> list:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return [str(v) for v in value if v is not None and str(v).strip()]
    return [s.strip() for s in str(value).split(",") if s.strip()]


class Index:
    def __init__(self, cfg: Config, vault: Vault = None):
        self.cfg = cfg
        self.vault = vault or Vault(cfg)
        self.path = cfg.index_db
        self.conn = self._open()

    # ------------------------------------------------------------------ banco
    def _connect(self):
        conn = sqlite3.connect(str(self.path), timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=10000")
        try:
            conn.execute("PRAGMA journal_mode=WAL")
        except sqlite3.DatabaseError:
            pass
        return conn

    def _open(self):
        try:
            conn = self._connect()
            self._ensure_schema(conn)
            return conn
        except sqlite3.DatabaseError as exc:
            safety.log_error(self.cfg.home, "index.open", exc)
            self._quarantine()
            conn = self._connect()
            self._ensure_schema(conn)
            return conn

    def _quarantine(self):
        stamp = time.strftime("%Y%m%d-%H%M%S")
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(self.path) + suffix)
            if p.exists():
                try:
                    os.replace(p, Path(str(self.path) + suffix + f".corrupt-{stamp}"))
                except OSError:
                    p.unlink(missing_ok=True)

    def _ensure_schema(self, conn):
        conn.execute("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)")
        row = conn.execute("SELECT v FROM meta WHERE k='schema'").fetchone()
        vault_row = conn.execute("SELECT v FROM meta WHERE k='vault'").fetchone()
        if (row and row[0] != SCHEMA_VERSION) or (vault_row and vault_row[0] != str(self.cfg.vault)):
            conn.execute("DROP TABLE IF EXISTS docs")
            conn.execute("DROP TABLE IF EXISTS fts")
        conn.execute(
            """CREATE TABLE IF NOT EXISTS docs(
                path TEXT PRIMARY KEY, mtime REAL, size INTEGER, title TEXT, type TEXT,
                status TEXT, project TEXT, projects TEXT, tags TEXT, domain TEXT, summary TEXT,
                created TEXT, updated TEXT, confidence TEXT, nid TEXT, body TEXT, links TEXT,
                meta TEXT, fm_safe INTEGER)"""
        )
        try:
            conn.execute(
                "CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5("
                "path UNINDEXED, title, tags, summary, body, tokenize='unicode61 remove_diacritics 2')"
            )
            self.has_fts = True
        except sqlite3.OperationalError:
            self.has_fts = False
        conn.execute("INSERT OR REPLACE INTO meta VALUES('schema', ?)", (SCHEMA_VERSION,))
        conn.execute("INSERT OR REPLACE INTO meta VALUES('vault', ?)", (str(self.cfg.vault),))
        conn.commit()
        integrity = conn.execute("PRAGMA quick_check").fetchone()[0]
        if integrity != "ok":
            raise sqlite3.DatabaseError(f"quick_check: {integrity}")

    def close(self):
        try:
            self.conn.close()
        except sqlite3.Error:
            pass

    # ------------------------------------------------------------------ varredura
    def _iter_files(self):
        exclude = set(self.cfg.get("index.exclude_dirs", []))
        max_bytes = int(self.cfg.get("index.max_file_kb", 768)) * 1024
        root = self.vault.root
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if not d.startswith(".") and d not in exclude]
            for name in filenames:
                if not name.endswith(".md") or name.startswith("."):
                    continue
                full = Path(dirpath) / name
                try:
                    st = full.stat()
                except OSError:
                    continue
                if st.st_size > max_bytes:
                    continue
                yield full, st

    def refresh(self, full: bool = False) -> dict:
        stats = {"added": 0, "updated": 0, "removed": 0, "total": 0}
        known = {
            r["path"]: (r["mtime"], r["size"])
            for r in self.conn.execute("SELECT path, mtime, size FROM docs")
        }
        seen = set()
        for full_path, st in self._iter_files():
            rel = full_path.relative_to(self.vault.root).as_posix()
            seen.add(rel)
            prev = known.get(rel)
            if not full and prev and abs(prev[0] - st.st_mtime) < 1e-6 and prev[1] == st.st_size:
                continue
            try:
                self._upsert(rel, full_path, st)
            except (OSError, UnicodeDecodeError) as exc:
                safety.log_error(self.cfg.home, f"index.upsert {rel}", exc)
                continue
            stats["updated" if prev else "added"] += 1
        for rel in set(known) - seen:
            self._delete(rel)
            stats["removed"] += 1
        stats["total"] = len(seen)
        self.conn.commit()
        if stats["added"] or stats["updated"] or stats["removed"]:
            self.conn.execute("INSERT OR REPLACE INTO meta VALUES('changed', ?)", (str(time.time()),))
            self.conn.commit()
        return stats

    def upsert_path(self, path: Path) -> None:
        path = Path(path)
        rel = path.resolve().relative_to(self.vault.root).as_posix()
        if path.exists():
            self._upsert(rel, path, path.stat())
        else:
            self._delete(rel)
        self.conn.commit()

    def _delete(self, rel: str) -> None:
        self.conn.execute("DELETE FROM docs WHERE path=?", (rel,))
        if self.has_fts:
            self.conn.execute("DELETE FROM fts WHERE path=?", (rel,))

    def _upsert(self, rel: str, full_path: Path, st) -> None:
        text = full_path.read_text(encoding="utf-8", errors="replace")
        data, body, safe = frontmatter.read(text)
        brain_prefix = ""
        if self.vault.brain != self.vault.root:
            brain_prefix = self.vault.rel(self.vault.brain) + "/"
        h1 = _H1.search(body)
        title = str(data.get("title") or (h1.group(1).strip() if h1 else full_path.stem))
        ntype = str(data.get("type") or infer_type(rel, brain_prefix))
        project = data.get("project") or infer_project(rel, brain_prefix) or ""
        if ntype == "project" and data.get("slug"):
            project = data.get("slug")
        projects = _as_list(data.get("projects")) or ([str(project)] if project else [])
        tags = _as_list(data.get("tags"))
        for tag in _TAG.findall(body):
            if tag not in tags:
                tags.append(tag)
        summary = str(data.get("summary") or first_sentence(body) or "")
        links = sorted(set(m.strip() for m in _LINK.findall(body)))
        meta = {k: data.get(k) for k in META_KEYS if data.get(k) not in (None, "", [])}
        row = (
            rel, st.st_mtime, st.st_size, title, ntype, str(data.get("status") or ""),
            str(project), json.dumps(projects, ensure_ascii=False), json.dumps(tags, ensure_ascii=False),
            str(data.get("domain") or ""), summary, str(data.get("created") or ""),
            str(data.get("updated") or data.get("created") or ""), str(data.get("confidence") or ""),
            str(data.get("id") or ""), body[:40000], json.dumps(links, ensure_ascii=False),
            json.dumps(meta, ensure_ascii=False, default=str), 1 if safe else 0,
        )
        self.conn.execute(
            "INSERT OR REPLACE INTO docs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", row
        )
        if self.has_fts:
            self.conn.execute("DELETE FROM fts WHERE path=?", (rel,))
            self.conn.execute(
                "INSERT INTO fts(path, title, tags, summary, body) VALUES(?,?,?,?,?)",
                (rel, title, " ".join(tags), summary, body[:40000]),
            )

    # ------------------------------------------------------------------ consultas
    @staticmethod
    def row_to_doc(row) -> dict:
        doc = dict(row)
        for key in ("projects", "tags", "links"):
            try:
                doc[key] = json.loads(doc.get(key) or "[]")
            except ValueError:
                doc[key] = []
        try:
            doc["meta"] = json.loads(doc.get("meta") or "{}")
        except ValueError:
            doc["meta"] = {}
        return doc

    def docs(self, where: str = "1=1", params=(), order: str = "updated DESC", limit: int = 0) -> list:
        sql = f"SELECT * FROM docs WHERE {where} ORDER BY {order}"
        if limit:
            sql += f" LIMIT {int(limit)}"
        return [self.row_to_doc(r) for r in self.conn.execute(sql, params)]

    def get(self, rel: str):
        row = self.conn.execute("SELECT * FROM docs WHERE path=?", (rel,)).fetchone()
        return self.row_to_doc(row) if row else None

    def fts(self, match: str, limit: int = 60) -> list:
        sql = (
            "SELECT d.*, bm25(fts, 0.0, 6.0, 4.0, 3.0, 1.0) AS rank, "
            "snippet(fts, 4, '**', '**', '…', 18) AS snip "
            "FROM fts JOIN docs d ON d.path = fts.path WHERE fts MATCH ? ORDER BY rank LIMIT ?"
        )
        return [self.row_to_doc(r) for r in self.conn.execute(sql, (match, limit))]

    def count(self) -> int:
        return self.conn.execute("SELECT COUNT(*) FROM docs").fetchone()[0]

    def meta(self, key: str, default=None):
        row = self.conn.execute("SELECT v FROM meta WHERE k=?", (key,)).fetchone()
        return row[0] if row else default

    def set_meta(self, key: str, value: str) -> None:
        self.conn.execute("INSERT OR REPLACE INTO meta VALUES(?, ?)", (key, value))
        self.conn.commit()
