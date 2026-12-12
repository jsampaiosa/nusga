"""Segurança: remoção de segredos, escrita atômica, backups de versão, locks e logs."""
from __future__ import annotations

import datetime as _dt
import json
import os
import re
import shutil
import tempfile
import time
import traceback
from pathlib import Path

# --------------------------------------------------------------------------- segredos

_SECRET_PATTERNS = [
    ("private_key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----")),
    ("anthropic_key", re.compile(r"\bsk-ant-[A-Za-z0-9_\-]{20,}")),
    ("openai_key", re.compile(r"\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_\-]{20,}")),
    ("stripe_key", re.compile(r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}")),
    ("github_token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}")),
    ("gitlab_token", re.compile(r"\bglpat-[A-Za-z0-9_\-]{20,}")),
    ("aws_access_key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b")),
    ("slack_token", re.compile(r"\bxox[abposr]-[A-Za-z0-9\-]{10,}")),
    ("huggingface_token", re.compile(r"\bhf_[A-Za-z0-9]{30,}")),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}")),
    ("bearer_token", re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=\-]{16,}")),
    ("url_credentials", re.compile(r"(?i)\b([a-z][a-z0-9+.\-]*://)[^\s/:@]+:[^\s/@]+@")),
]

# chave = valor (password=..., "api_key": "...", senha: ...)
_ASSIGNMENT = re.compile(
    r"""(?ix)
    (?P<key>\b[\w.\-]*(?:password|passwd|pwd|senha|secret|token|api[_\-]?key|apikey|access[_\-]?key|
        client[_\-]?secret|private[_\-]?key|auth[_\-]?key|credential)s?[\w.\-]*)
    (?P<sep>["']?\s*[:=]\s*["']?)
    (?P<val>[^\s"'`,;)}\]]{6,})
    """
)
_PLACEHOLDER = re.compile(r"(?i)^(\*+|x{4,}|<[^>]+>|\$\{?[A-Z_]+\}?|%[A-Z_]+%|your[_\-].*|seu[_\-].*|example.*|exemplo.*|changeme|redacted.*|\[redacted.*|process\.env\..*|os\.environ.*|env\(.*)$")


def redact(text: str):
    """Remove segredos. Retorna (texto_limpo, lista_de_tipos_encontrados)."""
    if not text:
        return text, []
    found = []

    for name, pattern in _SECRET_PATTERNS:
        def _sub(match, _name=name):
            found.append(_name)
            if _name == "url_credentials":
                return match.group(1) + "[REDACTED]@"
            return f"[REDACTED:{_name}]"

        text = pattern.sub(_sub, text)

    def _assign(match):
        value = match.group("val")
        if _PLACEHOLDER.match(value) or value.startswith("[REDACTED"):
            return match.group(0)
        found.append("credential_assignment")
        return match.group("key") + match.group("sep") + "[REDACTED]"

    text = _ASSIGNMENT.sub(_assign, text)
    return text, found


def scan_secrets(text: str) -> list:
    return redact(text)[1]


# --------------------------------------------------------------------------- logs

def _logs_dir(home: Path) -> Path:
    path = home / "logs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def log_event(home: Path, event: str, **fields) -> None:
    try:
        record = {"ts": _dt.datetime.now().isoformat(timespec="seconds"), "event": event}
        record.update(fields)
        path = _logs_dir(home) / "brain.log"
        _rotate(path)
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
    except OSError:
        pass


def log_error(home: Path, where: str, exc: BaseException) -> None:
    try:
        path = _logs_dir(home) / "errors.log"
        _rotate(path)
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(f"--- {_dt.datetime.now().isoformat(timespec='seconds')} [{where}] {exc!r}\n")
            fh.write("".join(traceback.format_exception(type(exc), exc, exc.__traceback__)))
    except OSError:
        pass


def _rotate(path: Path, max_bytes: int = 2_000_000) -> None:
    try:
        if path.exists() and path.stat().st_size > max_bytes:
            os.replace(path, path.with_suffix(path.suffix + ".1"))
    except OSError:
        pass


def append_jsonl(path: Path, record: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _rotate(path, 5_000_000)
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")


def read_jsonl(path: Path, tail: int = 0) -> list:
    if not path.exists():
        return []
    rows = []
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        lines = fh.readlines()
    for line in lines[-tail:] if tail else lines:
        try:
            rows.append(json.loads(line))
        except ValueError:
            continue
    return rows


# --------------------------------------------------------------------------- locks

class LockTimeout(RuntimeError):
    pass


class FileLock:
    """Lock entre processos baseado em arquivo (O_EXCL), com detecção de lock órfão.

    Reentrante dentro do mesmo processo.
    """

    _held = {}

    def __init__(self, path: Path, timeout: float = 20.0, stale_after: float = 120.0):
        self.path = Path(path)
        self.timeout = timeout
        self.stale_after = stale_after

    def _is_stale(self) -> bool:
        try:
            info = json.loads(self.path.read_text(encoding="utf-8") or "{}")
        except (OSError, ValueError):
            info = {}
        try:
            age = time.time() - self.path.stat().st_mtime
        except OSError:
            return False
        pid = info.get("pid")
        if pid and os.name == "posix":
            try:
                os.kill(int(pid), 0)
            except ProcessLookupError:
                return True
            except (PermissionError, ValueError, OSError):
                pass
        return age > self.stale_after

    def acquire(self) -> None:
        key = str(self.path)
        if FileLock._held.get(key):
            FileLock._held[key] += 1
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        deadline = time.time() + self.timeout
        while True:
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                with os.fdopen(fd, "w") as fh:
                    fh.write(json.dumps({"pid": os.getpid(), "ts": time.time()}))
                FileLock._held[key] = 1
                return
            except FileExistsError:
                if self._is_stale():
                    try:
                        os.remove(self.path)
                    except OSError:
                        pass
                    continue
                if time.time() > deadline:
                    raise LockTimeout(f"lock ocupado: {self.path}")
                time.sleep(0.05)

    def release(self) -> None:
        key = str(self.path)
        count = FileLock._held.get(key, 0)
        if count > 1:
            FileLock._held[key] = count - 1
            return
        FileLock._held.pop(key, None)
        try:
            os.remove(self.path)
        except OSError:
            pass

    def __enter__(self):
        self.acquire()
        return self

    def __exit__(self, *exc):
        self.release()


# --------------------------------------------------------------------------- escrita

def backup_version(path: Path, vault_root: Path, backups_dir: Path):
    """Guarda a versão atual de um arquivo antes de alterá-lo."""
    if not path.exists():
        return None
    try:
        rel = path.resolve().relative_to(vault_root.resolve())
    except ValueError:
        rel = Path(path.name)
    stamp = _dt.datetime.now().strftime("%H%M%S-%f")
    dest = backups_dir / "versions" / _dt.date.today().isoformat() / (str(rel) + f".{stamp}.bak")
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, dest)
    return dest


def atomic_write(path: Path, text: str, *, vault_root: Path = None, backups_dir: Path = None) -> bool:
    """Escreve de forma atômica (temp + os.replace). Retorna False se nada mudou.

    Se o arquivo existir e houver backups_dir, a versão anterior é preservada.
    """
    path = Path(path)
    if path.exists():
        try:
            if path.read_text(encoding="utf-8") == text:
                return False
        except (OSError, UnicodeDecodeError):
            pass
        if backups_dir is not None:
            backup_version(path, vault_root or path.parent, backups_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".brain-tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
    return True
