"""Integridade (doctor), backups (snapshots e versões), restauração e status."""
from __future__ import annotations

import datetime as _dt
import json
import os
import re
import shutil
import sqlite3
import time
import zipfile
from collections import Counter
from pathlib import Path

from . import frontmatter, mdindex, safety
from .config import Config
from .index import Index
from .textutil import today
from .vault import Vault

_TMP_RE = re.compile(r"^\..+\.brain-tmp$")


# ---------------------------------------------------------------------------- status
def status_summary(cfg: Config, index: Index) -> str:
    rows = index.conn.execute("SELECT type, COUNT(*) FROM docs GROUP BY type ORDER BY 2 DESC").fetchall()
    snaps = sorted((cfg.backups_dir / "snapshots").glob("vault-*.zip")) if (cfg.backups_dir / "snapshots").exists() else []
    sessions = safety.read_jsonl(cfg.logs_dir / "sessions.jsonl", tail=5)
    lines = [
        f"Vault: {cfg.vault}",
        f"Pasta do Segundo Cérebro: {cfg.brain_dir}",
        f"Notas indexadas: {index.count()} (FTS5: {'sim' if index.has_fts else 'não'})",
        "Por tipo: " + ", ".join(f"{t}={n}" for t, n in rows),
        f"Último snapshot: {snaps[-1].name if snaps else 'nenhum'}",
        "Últimas sessões: " + ("; ".join(f"{s.get('date')} {s.get('agent')} {s.get('project') or '-'}" for s in sessions) or "nenhuma"),
    ]
    return "\n".join(lines)


# ---------------------------------------------------------------------------- backups
def snapshot(cfg: Config, if_due: bool = False) -> Path:
    marker = cfg.backups_dir / "last-snapshot.txt"
    if if_due and marker.exists() and marker.read_text().strip() == today():
        return None
    lock = safety.FileLock(cfg.locks_dir / "snapshot.lock", timeout=1, stale_after=3600)
    try:
        lock.acquire()
    except safety.LockTimeout:
        return None
    try:
        vault = cfg.vault
        dest_dir = cfg.backups_dir / "snapshots"
        dest_dir.mkdir(parents=True, exist_ok=True)
        stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
        dest = dest_dir / f"vault-{stamp}.zip"
        tmp = dest.with_suffix(".zip.partial")
        max_bytes = int(cfg.get("backup.snapshot_max_file_mb", 25)) * 1024 * 1024
        skipped = 0
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zf:
            for dirpath, dirnames, filenames in os.walk(vault):
                rel_dir = Path(dirpath).relative_to(vault)
                dirnames[:] = [d for d in dirnames if d not in (".trash", ".git", "node_modules")]
                for name in filenames:
                    full = Path(dirpath) / name
                    if _TMP_RE.match(name) or (rel_dir.parts[:1] == (".obsidian",) and name.startswith("workspace")):
                        continue
                    try:
                        if full.stat().st_size > max_bytes:
                            skipped += 1
                            continue
                        zf.write(full, (rel_dir / name).as_posix())
                    except OSError:
                        skipped += 1
        os.replace(tmp, dest)
        marker.write_text(today())
        keep = int(cfg.get("backup.keep_snapshots", 14))
        snaps = sorted(dest_dir.glob("vault-*.zip"))
        for old in snaps[:-keep] if keep > 0 else []:
            old.unlink(missing_ok=True)
        prune_versions(cfg)
        safety.log_event(cfg.home, "backup.snapshot", file=dest.name, skipped=skipped)
        return dest
    finally:
        lock.release()


def prune_versions(cfg: Config) -> int:
    days = int(cfg.get("backup.keep_versions_days", 90))
    root = cfg.backups_dir / "versions"
    if not root.exists():
        return 0
    limit = _dt.date.today() - _dt.timedelta(days=days)
    removed = 0
    for day_dir in root.iterdir():
        try:
            if day_dir.is_dir() and _dt.date.fromisoformat(day_dir.name) < limit:
                shutil.rmtree(day_dir)
                removed += 1
        except ValueError:
            continue
    return removed


def list_versions(cfg: Config, rel: str) -> list:
    root = cfg.backups_dir / "versions"
    rel = rel.replace("\\", "/")
    out = []
    if root.exists():
        for day_dir in sorted(root.iterdir()):
            target = day_dir / rel
            for cand in sorted(target.parent.glob(target.name + ".*.bak")) if target.parent.exists() else []:
                out.append(cand)
    return out


def restore(cfg: Config, rel: str, version: int = -1) -> Path:
    """Restaura uma versão anterior (a versão atual também vai para o backup)."""
    vault = Vault(cfg)
    target = vault.resolve(rel)
    versions = list_versions(cfg, vault.rel(target) if target.exists() else rel)
    if not versions:
        raise FileNotFoundError(f"nenhuma versão guardada para {rel}")
    chosen = versions[version]
    with vault.lock():
        vault.write_text(target, chosen.read_text(encoding="utf-8"))
    safety.log_event(cfg.home, "backup.restore", file=vault.rel(target), version=chosen.name)
    return chosen


# ---------------------------------------------------------------------------- doctor
def doctor(cfg: Config, fix: bool = False) -> list:
    """Verificação de integridade. Retorna lista de (nível, mensagem)."""
    report = []
    add = lambda level, msg: report.append((level, msg))
    try:
        vault = Vault(cfg)
    except Exception as exc:
        return [("ERRO", f"configuração inválida: {exc}")]
    if not vault.root.exists():
        return [("ERRO", f"vault não encontrado: {vault.root}")]
    add("OK", f"vault: {vault.root}")

    missing = vault.missing_system_files()
    if missing:
        if fix:
            vault.scaffold()
            add("CORRIGIDO", f"arquivos de sistema recriados: {', '.join(missing)}")
        else:
            add("AVISO", f"arquivos de sistema ausentes: {', '.join(missing)} (rode doctor --fix)")
    else:
        add("OK", "estrutura do Segundo Cérebro completa")

    # locks órfãos
    for lock in cfg.locks_dir.glob("*.lock"):
        fl = safety.FileLock(lock)
        if fl._is_stale():
            if fix:
                lock.unlink(missing_ok=True)
                add("CORRIGIDO", f"lock órfão removido: {lock.name}")
            else:
                add("AVISO", f"lock órfão: {lock.name}")

    # temporários de escritas interrompidas
    temps = [p for p in vault.root.rglob(".*.brain-tmp")]
    if temps:
        if fix:
            for p in temps:
                p.unlink(missing_ok=True)
            add("CORRIGIDO", f"{len(temps)} arquivo(s) temporário(s) de escrita interrompida removidos")
        else:
            add("AVISO", f"{len(temps)} temporário(s) de escrita interrompida (o original está íntegro)")

    # índice
    try:
        index = Index(cfg, vault)
        stats = index.refresh(full=fix)
        add("OK", f"índice: {index.count()} notas (FTS5: {'sim' if index.has_fts else 'não'}; {stats})")
    except sqlite3.DatabaseError as exc:
        add("ERRO", f"índice inacessível: {exc}")
        return report

    docs = index.docs()
    # frontmatter e ids
    unsafe = [d["path"] for d in docs if not d["fm_safe"] and d["type"] not in ("system", "template")
              and d["path"].startswith((vault.rel(vault.brain) + "/") if vault.brain != vault.root else "")]
    if unsafe:
        add("INFO", f"{len(unsafe)} nota(s) com frontmatter complexo (o sistema só acrescenta ao corpo delas)")
    ids = Counter(d["nid"] for d in docs if d.get("nid"))
    dups = [i for i, n in ids.items() if n > 1]
    if dups:
        add("AVISO", f"ids duplicados: {', '.join(dups[:10])}")
    # possíveis duplicatas por título
    titles = Counter((d["type"], " ".join(sorted(set(re.findall(r'[a-z0-9]+', d['title'].lower()))))) for d in docs
                     if d["type"] in ("decision", "learning", "preference", "knowledge"))
    near = [t for t, n in titles.items() if n > 1]
    if near:
        add("AVISO", f"{len(near)} possível(is) duplicata(s) por título: " + "; ".join(t[1] for t in near[:5]))
    else:
        add("OK", "nenhuma duplicata por título")

    # links quebrados (apenas notas do Segundo Cérebro)
    known = {d["path"][:-3].lower() for d in docs} | {Path(d["path"]).stem.lower() for d in docs}
    broken = 0
    for d in docs:
        for link in d["links"]:
            target = link.strip().lower()
            if target.endswith(".md"):
                target = target[:-3]
            if target and target not in known and Path(target).name not in known and not Path(target).suffix:
                broken += 1
    add("INFO" if broken else "OK", f"links internos não resolvidos: {broken} (podem ser notas ainda não criadas)")

    # segredos
    leaks = []
    for d in docs:
        found = safety.scan_secrets(d.get("body") or "")
        if found:
            leaks.append(f"{d['path']} ({', '.join(sorted(set(found)))})")
    if leaks:
        add("AVISO", f"possíveis segredos em {len(leaks)} nota(s): " + "; ".join(leaks[:5]))
    else:
        add("OK", "nenhum segredo detectado nas notas")

    # backups
    snaps = sorted((cfg.backups_dir / "snapshots").glob("vault-*.zip")) if (cfg.backups_dir / "snapshots").exists() else []
    if snaps:
        age = (time.time() - snaps[-1].stat().st_mtime) / 86400
        add("OK" if age < 3 else "AVISO", f"último snapshot: {snaps[-1].name} ({age:.1f} dias)")
        try:
            with zipfile.ZipFile(snaps[-1]) as zf:
                bad = zf.testzip()
            add("OK" if bad is None else "ERRO", "snapshot íntegro" if bad is None else f"snapshot corrompido: {bad}")
        except zipfile.BadZipFile as exc:
            add("ERRO", f"snapshot ilegível: {exc}")
    else:
        if fix:
            snap = snapshot(cfg)
            add("CORRIGIDO", f"snapshot criado: {snap.name if snap else '?'}")
        else:
            add("AVISO", "nenhum snapshot ainda (rode backup)")

    # erros recentes de hooks
    err_log = cfg.logs_dir / "errors.log"
    if err_log.exists() and time.time() - err_log.stat().st_mtime < 7 * 86400:
        n = err_log.read_text(encoding="utf-8", errors="replace").count("\n--- ") + 1
        add("AVISO", f"{n} erro(s) registrados em {err_log} nos últimos 7 dias")

    # integrações
    from .installer import integration_status

    for level, msg in integration_status(cfg):
        add(level, msg)

    if fix:
        with vault.lock():
            mdindex.regenerate(cfg, index)
        add("CORRIGIDO", "índices em Markdown regenerados")
    index.close()
    return report
