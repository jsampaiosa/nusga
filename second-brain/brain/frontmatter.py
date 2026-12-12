"""Frontmatter YAML (subconjunto seguro) sem dependências.

Suporta: escalares, strings com aspas, booleanos, null, inteiros, listas inline
([a, b]) e listas em bloco (- a). Qualquer construção fora desse subconjunto
(mapas aninhados, blocos | >, comentários) é preservada como texto bruto e marca
o frontmatter como "não seguro para reescrita": nesse caso o sistema nunca
reescreve o frontmatter daquela nota, apenas acrescenta conteúdo ao corpo.
"""
from __future__ import annotations

import re

_KEY = re.compile(r"^([A-Za-z0-9_][A-Za-z0-9_\-. ]*?)\s*:(?:\s+(.*))?$")
_NEEDS_QUOTE = re.compile(r"(^[\s\-?:,\[\]{}&*!|>'\"%@`#])|(:\s)|(\s#)|(\s$)|^$")
_PLAIN_SPECIAL = {"true", "false", "yes", "no", "null", "~", "on", "off"}


def split(text: str):
    """Retorna (frontmatter_text | None, body)."""
    if text.startswith("﻿"):
        text = text[1:]
    if not (text.startswith("---\n") or text.startswith("---\r\n")):
        return None, text
    lines = text.splitlines(keepends=True)
    for i in range(1, len(lines)):
        if lines[i].rstrip("\r\n") in ("---", "..."):
            fm = "".join(lines[1:i])
            body = "".join(lines[i + 1 :])
            return fm, body
    return None, text


def _scalar(raw: str):
    raw = raw.strip()
    if raw == "" or raw in ("~", "null", "Null", "NULL"):
        return None
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
        inner = raw[1:-1]
        if raw[0] == '"':
            inner = inner.replace('\\"', '"').replace("\\\\", "\\")
        else:
            inner = inner.replace("''", "'")
        return inner
    low = raw.lower()
    if low in ("true", "yes"):
        return True
    if low in ("false", "no"):
        return False
    if re.fullmatch(r"-?\d{1,12}", raw):
        return int(raw)
    return raw


def _split_inline_list(inner: str) -> list:
    items, buf, quote = [], "", None
    for ch in inner:
        if quote:
            buf += ch
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
            buf += ch
        elif ch == ",":
            items.append(buf)
            buf = ""
        else:
            buf += ch
    if buf.strip():
        items.append(buf)
    return [v for v in (_scalar(i) for i in items) if v is not None]


def parse(fm_text: str):
    """Retorna (dict, safe)."""
    data, safe = {}, True
    if fm_text is None:
        return data, True
    lines = fm_text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            i += 1
            continue
        if stripped.startswith("#") or line[:1] in (" ", "\t"):
            safe = False  # comentário ou indentação inesperada
            i += 1
            continue
        match = _KEY.match(line.rstrip())
        if not match:
            safe = False
            i += 1
            continue
        key, rest = match.group(1).strip(), (match.group(2) or "").strip()
        if rest in ("|", ">", "|-", ">-", "|+", ">+"):
            block = []
            i += 1
            while i < len(lines) and (lines[i].startswith((" ", "\t")) or not lines[i].strip()):
                block.append(lines[i].strip())
                i += 1
            data[key] = "\n".join(block).strip()
            safe = False
            continue
        if rest.startswith("[") and rest.endswith("]"):
            data[key] = _split_inline_list(rest[1:-1])
        elif rest.startswith("{"):
            data[key] = rest
            safe = False
        elif rest == "":
            items, j, nested = [], i + 1, False
            while j < len(lines):
                nxt = lines[j]
                if not nxt.strip():
                    j += 1
                    continue
                if re.match(r"^\s*-\s+", nxt) or nxt.strip() == "-":
                    items.append(_scalar(re.sub(r"^\s*-\s*", "", nxt)))
                    j += 1
                elif nxt.startswith((" ", "\t")):
                    nested = True
                    j += 1
                else:
                    break
            if nested:
                safe = False
            data[key] = [v for v in items if v is not None] if items else None
            i = j
            continue
        else:
            if " #" in rest and not rest.startswith(("'", '"')):
                safe = False
            data[key] = _scalar(rest)
        i += 1
    return data, safe


def _fmt(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    text = str(value).replace("\n", " ").strip()
    if (
        _NEEDS_QUOTE.search(text)
        or text.lower() in _PLAIN_SPECIAL
        or re.fullmatch(r"-?\d+(\.\d+)?", text)
        or "," in text
        or "[" in text
        or "]" in text
    ):
        return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return text


def dump(data: dict, order=None) -> str:
    keys = list(order or [])
    keys = [k for k in keys if k in data] + [k for k in data if k not in keys]
    out = []
    for key in keys:
        value = data[key]
        if isinstance(value, (list, tuple)):
            out.append(f"{key}: [" + ", ".join(_fmt(v) for v in value) + "]")
        else:
            rendered = _fmt(value)
            out.append(f"{key}: {rendered}" if rendered != "" else f"{key}:")
    return "\n".join(out) + "\n"


def read(text: str):
    """Retorna (data, body, safe)."""
    fm, body = split(text)
    data, safe = parse(fm)
    return data, body, safe


def compose(data: dict, body: str, order=None) -> str:
    body = body.lstrip("\n")
    return "---\n" + dump(data, order) + "---\n\n" + body
