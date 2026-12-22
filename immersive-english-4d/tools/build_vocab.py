#!/usr/bin/env python3
"""Build data/vocab.json from tools/vocab_source.txt (see header of the source for the format)."""
import json, re, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "vocab_source.txt"
REL = ROOT / "tools" / "related_forms.txt"
OUT = ROOT / "data" / "vocab.json"

def slug(s):
    s = s.lower().replace("'", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")

# Headwords changed after release: the word keeps its old id, so saved progress, the 3D object and
# tools/related_forms.txt still point to it.
KEEP_ID = {"fridge": "refrigerator", "remote": "remote-control", "throw pillow": "cushion", "go around in circles": "go-round-in-circles",
           "card reader": "card-machine"}

def main():
    words, room, level, errors = [], None, None, []
    for n, raw in enumerate(SRC.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.rstrip()
        if not line or line.startswith("# ") and not re.match(r"^# [1-4]$", line):
            continue
        if line.startswith("@ "):
            room = line[2:].strip(); continue
        m = re.match(r"^# ([1-4])$", line)
        if m:
            level = int(m.group(1)); continue
        parts = [p.strip() for p in line.split("|")]
        if len(parts) != 10:
            errors.append(f"line {n}: expected 10 fields, got {len(parts)}"); continue
        en, pt, ipa, pos, obj, alt, d, ex, col, note = parts
        exs = []
        for e in ex.split(" // "):
            if " ~ " not in e:
                errors.append(f"line {n}: example without ~: {e}"); continue
            a, b = e.split(" ~ ", 1)
            exs.append([a.strip(), b.strip()])
        w = {
            "id": KEEP_ID.get(en, slug(en)), "en": en, "pt": pt, "ipa": ipa, "pos": pos, "lv": level, "room": room,
            "obj": obj.rstrip("*~") or None,
            "alt": [a.strip() for a in alt.split(",") if a.strip()],
            "def": d, "ex": exs,
            "col": [c.strip() for c in col.split(";") if c.strip()],
        }
        if obj.endswith("*"):
            w["pic"] = False
        elif obj.endswith("~"):
            w["pic"] = "show"
        if note:
            if " ~ " in note:
                p, e = note.split(" ~ ", 1); w["note"] = [p.strip(), e.strip()]
            else:
                errors.append(f"line {n}: note without ~")
        words.append(w)
    # forms that look right but do not count as the word (tools/related_forms.txt)
    byid = {w["id"]: w for w in words}
    for n, raw in enumerate(REL.read_text(encoding="utf-8").splitlines(), 1):
        if not raw.strip() or raw.startswith("#"):
            continue
        parts = [p.strip() for p in raw.split("|")]
        if len(parts) != 4 or parts[2] not in ("g", "o", "b") or not parts[3]:
            errors.append(f"related_forms line {n}: expected  id | form | g, o or b | meaning"); continue
        wid, form, kind, gloss = parts
        w = byid.get(wid)
        if not w:
            errors.append(f"related_forms line {n}: no word {wid}"); continue
        if form.lower() in [a.lower() for a in w["alt"]] or form.lower() == w["en"].lower():
            errors.append(f"related_forms line {n}: {form} is also an accepted form of {wid}"); continue
        w.setdefault("rel", []).append([form, kind, gloss])
    ids = [w["id"] for w in words]
    dup = {i for i in ids if ids.count(i) > 1}
    if dup: errors.append(f"duplicate ids: {sorted(dup)}")
    if errors:
        print("\n".join(errors)); sys.exit(1)
    OUT.parent.mkdir(exist_ok=True)
    with OUT.open("w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(w, ensure_ascii=False, separators=(",", ":")) for w in words) + "\n]\n")
    by = {}
    for w in words:
        by.setdefault(w["room"], [0, 0, 0, 0])[w["lv"] - 1] += 1
    print(f"{len(words)} words -> {OUT.relative_to(ROOT)}")
    for r, c in by.items(): print(f"  {r:9s} {c}  = {sum(c)}")
    print("  levels", [sum(c[i] for c in by.values()) for i in range(4)])

main()
