#!/usr/bin/env python3
"""Instalador do Segundo Cérebro.

Uso:
    python3 install.py --diagnose                 # Fase 1: só leitura, mostra o ambiente
    python3 install.py --vault "/caminho/do/vault" # instala/atualiza (idempotente)
    python3 install.py --uninstall                # remove integrações (vault intacto)

Opções de instalação: --root SECOND-BRAIN | --root ""  ·  --agents auto|claude|codex|claude,codex  ·  --dry-run
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from brain.cli import main  # noqa: E402

if __name__ == "__main__":
    argv = sys.argv[1:]
    if "--diagnose" in argv:
        argv = ["diagnose"] + [a for a in argv if a != "--diagnose"]
    elif "--uninstall" in argv:
        argv = ["uninstall"] + [a for a in argv if a != "--uninstall"]
    else:
        argv = ["install"] + argv
    sys.exit(main(argv))
