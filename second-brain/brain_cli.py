#!/usr/bin/env python3
"""Ponto de entrada do Segundo Cérebro (usado pelos hooks, pelo MCP e pela linha de comando)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from brain.cli import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
