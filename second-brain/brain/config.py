"""Configuração e caminhos do estado local (~/.second-brain)."""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path

DEFAULTS = {
    "version": 1,
    "vault_path": "",
    # Pasta do Segundo Cérebro dentro do vault ("" = raiz do vault).
    "brain_root": "",
    "language": "pt-BR",
    "context": {
        "session_max_chars": 9000,
        "prompt_max_chars": 3500,
        "prompt_max_results": 5,
        "min_coverage": 0.34,
    },
    "checkpoint": {
        # block = pede ao agente que avalie/registre memória antes de encerrar
        # remind = apenas mensagem; off = desativado
        "mode": "block",
        "min_tool_calls": 3,
    },
    "projects": {
        "auto_register": True,
        "ignore_paths": [],
        "journal_prompts": True,
    },
    "backup": {
        "daily_snapshot": True,
        "keep_snapshots": 14,
        "keep_versions_days": 90,
        "snapshot_max_file_mb": 25,
    },
    "index": {
        "exclude_dirs": [".obsidian", ".trash", ".git", "node_modules", ".venv", "09-TEMPLATES"],
        "max_file_kb": 768,
    },
}


def deep_merge(base: dict, override: dict) -> dict:
    out = copy.deepcopy(base)
    for key, value in (override or {}).items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = deep_merge(out[key], value)
        else:
            out[key] = value
    return out


def state_dir() -> Path:
    env = os.environ.get("SECOND_BRAIN_HOME")
    return Path(env).expanduser() if env else Path.home() / ".second-brain"


def config_file() -> Path:
    return state_dir() / "config.json"


class ConfigError(RuntimeError):
    pass


class Config:
    def __init__(self, data: dict, path: Path):
        self.data = deep_merge(DEFAULTS, data)
        self.path = path

    def get(self, dotted: str, default=None):
        node = self.data
        for part in dotted.split("."):
            if not isinstance(node, dict) or part not in node:
                return default
            node = node[part]
        return node

    @property
    def vault(self) -> Path:
        override = os.environ.get("SECOND_BRAIN_VAULT")
        raw = override or self.data.get("vault_path") or ""
        if not raw:
            raise ConfigError("vault_path não configurado — rode o instalador (install.py).")
        return Path(raw).expanduser().resolve()

    @property
    def brain_dir(self) -> Path:
        root = (self.data.get("brain_root") or "").strip("/\\")
        return self.vault / root if root else self.vault

    @property
    def home(self) -> Path:
        return self.path.parent

    def sub(self, name: str) -> Path:
        path = self.home / name
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def index_db(self) -> Path:
        return self.sub("index") / "index.sqlite"

    @property
    def logs_dir(self) -> Path:
        return self.sub("logs")

    @property
    def backups_dir(self) -> Path:
        return self.sub("backups")

    @property
    def sessions_dir(self) -> Path:
        return self.sub("sessions")

    @property
    def locks_dir(self) -> Path:
        return self.sub("locks")


def load_config() -> Config:
    path = config_file()
    data = {}
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise ConfigError(f"config.json inválido em {path}: {exc}") from exc
    return Config(data, path)


def save_config(data: dict) -> Path:
    path = config_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return path
