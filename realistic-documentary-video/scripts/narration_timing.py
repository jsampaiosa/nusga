#!/usr/bin/env python3
"""Estima a duração da narração de um roteiro documental e aponta blocos densos demais.

Aceita três tipos de entrada:
  1. Storyboard CSV (colunas tc_in, tc_out, narracao; opcional: id, bloco, sequencia).
     Com a coluna 'bloco', planos consecutivos do mesmo bloco são somados num só trecho
     de narração (texto na primeira linha do bloco, demais linhas vazias).
  2. Roteiro A/V em Markdown com tabelas (coluna cujo título contém "narra" e,
     opcionalmente, coluna de tempo "Tempo" com intervalos como 00:06–00:14)
  3. Texto simples ou Markdown sem tabelas (estimativa total e por parágrafo)

Uso:
  python3 narration_timing.py storyboard.csv --estilo bbc
  python3 narration_timing.py roteiro-av.md --estilo cronologico
  python3 narration_timing.py narracao.txt --ppm 135

Estilos (palavras por minuto quando a voz fala; faixa de % do tempo com narração):
  bbc 110 ppm (40–65%) · natgeo 140 ppm (65–85%) · cronologico 138 ppm (80–90%) · short 160 ppm (85–95%)
Os valores são heurísticas de trabalho; calibre com uma leitura de teste.

Somente biblioteca padrão. Código de saída 1 se algum bloco estourar o tempo disponível.
"""
from __future__ import annotations

import argparse
import csv
import re
import sys
from pathlib import Path

ESTILOS = {
    "bbc": {"ppm": 110, "cobertura": (0.40, 0.65)},
    "natgeo": {"ppm": 140, "cobertura": (0.65, 0.85)},
    "cronologico": {"ppm": 138, "cobertura": (0.80, 0.90)},
    "short": {"ppm": 160, "cobertura": (0.85, 0.95)},
}

PAUSA_RE = re.compile(r"\[\s*pausa\s*([\d.,]+)\s*s?\s*\]", re.IGNORECASE)
COLCHETES_RE = re.compile(r"\[[^\]]*\]")          # [F07], [SOM: ...], [SOBE TRILHA]
PARENTESES_DIRECAO_RE = re.compile(r"\(\s*(?:tom\s*:|sem narra|sem voz|sil[êe]ncio)[^)]*\)", re.IGNORECASE)
PRONUNCIA_RE = re.compile(r"/[A-Za-zÀ-ÿ' ]*-[A-Za-zÀ-ÿ\-' ]*/")  # /pro-NÚN-cia/
MARKDOWN_RE = re.compile(r"[*_`#>]")
TC_RE = re.compile(r"(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)")


def tc_para_segundos(tc: str) -> float | None:
    """Converte mm:ss, hh:mm:ss ou com fração (.ms/,ms) em segundos."""
    if not tc:
        return None
    tc = tc.strip().replace(",", ".")
    partes = tc.split(":")
    try:
        nums = [float(p) for p in partes]
    except ValueError:
        return None
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    if len(nums) == 3:
        return nums[0] * 3600 + nums[1] * 60 + nums[2]
    return None


def fmt(seg: float) -> str:
    seg = max(0.0, seg)
    m, s = divmod(seg, 60)
    return f"{int(m):02d}:{s:04.1f}"


def analisar_texto(texto: str) -> tuple[float, float, str]:
    """Retorna (palavras_equivalentes, segundos_de_pausa, texto_limpo)."""
    pausas = sum(float(p.replace(",", ".")) for p in PAUSA_RE.findall(texto))
    limpo = PAUSA_RE.sub(" ", texto)
    limpo = COLCHETES_RE.sub(" ", limpo)
    limpo = PARENTESES_DIRECAO_RE.sub(" ", limpo)
    limpo = PRONUNCIA_RE.sub(" ", limpo)
    limpo = MARKDOWN_RE.sub(" ", limpo)
    tokens = [t for t in re.split(r"\s+", limpo) if re.search(r"\w", t)]
    palavras = 0.0
    for t in tokens:
        # Números lidos em voz alta ocupam mais de uma palavra ("4,5" = "quatro vírgula cinco").
        palavras += 2.0 if re.search(r"\d", t) else 1.0
    return palavras, pausas, " ".join(tokens)


def ler_csv(caminho: Path) -> list[dict]:
    with caminho.open(newline="", encoding="utf-8-sig") as f:
        leitor = csv.DictReader(f)
        campos = [c.strip().lower() for c in (leitor.fieldnames or [])]
        if "narracao" not in campos:
            sys.exit("Erro: o CSV precisa da coluna 'narracao' (e de preferência tc_in, tc_out).")
        blocos = []
        for i, linha in enumerate(leitor, start=1):
            linha = {(k or "").strip().lower(): (v or "").strip() for k, v in linha.items()}
            ini, fim = tc_para_segundos(linha.get("tc_in", "")), tc_para_segundos(linha.get("tc_out", ""))
            blocos.append({
                "id": linha.get("id") or f"linha {i}",
                "bloco": linha.get("bloco", ""),
                "grupo": linha.get("sequencia", ""),
                "texto": linha.get("narracao", ""),
                "slot": (fim - ini) if (ini is not None and fim is not None) else None,
            })
    return agrupar_por_bloco(blocos)


def agrupar_por_bloco(linhas: list[dict]) -> list[dict]:
    """Storyboards têm uma linha por PLANO; a narração costuma cobrir vários planos.
    Linhas consecutivas com o mesmo valor na coluna 'bloco' são somadas num único trecho
    de narração (escreva o texto na primeira linha do bloco e deixe as demais vazias)."""
    if not any(l.get("bloco") for l in linhas):
        return linhas
    agrupados: list[dict] = []
    for l in linhas:
        chave = l.get("bloco") or None
        if agrupados and chave and agrupados[-1]["id"] == chave:
            atual = agrupados[-1]
            atual["texto"] = " ".join(t for t in (atual["texto"], l["texto"]) if t)
            if atual["slot"] is not None and l["slot"] is not None:
                atual["slot"] += l["slot"]
            else:
                atual["slot"] = None
            atual["planos"] += 1
        else:
            agrupados.append({**l, "id": chave or l["id"], "planos": 1})
    for a in agrupados:
        if a.get("planos", 1) > 1:
            a["id"] = f"{a['id']} ({a['planos']} planos)"
    return agrupados


def ler_markdown_tabelas(texto: str) -> list[dict]:
    blocos: list[dict] = []
    linhas = texto.splitlines()
    i = 0
    grupo = ""
    while i < len(linhas):
        linha = linhas[i]
        if linha.lstrip().startswith("#"):
            grupo = linha.strip("# ").strip()
        if linha.strip().startswith("|") and i + 1 < len(linhas) and re.match(r"^\s*\|?\s*:?-{3,}", linhas[i + 1]):
            cab = [c.strip().lower() for c in linha.strip().strip("|").split("|")]
            col_narr = next((j for j, c in enumerate(cab) if "narra" in c), None)
            col_tempo = next((j for j, c in enumerate(cab) if re.search(r"tempo|^tc|timecode", c)), None)
            col_id = 0
            i += 2
            while i < len(linhas) and linhas[i].strip().startswith("|"):
                cel = [c.strip() for c in linhas[i].strip().strip("|").split("|")]
                if col_narr is not None and col_narr < len(cel):
                    slot = None
                    if col_tempo is not None and col_tempo < len(cel):
                        tcs = TC_RE.findall(cel[col_tempo])
                        if len(tcs) >= 2:
                            a, b = tc_para_segundos(tcs[0]), tc_para_segundos(tcs[1])
                            if a is not None and b is not None:
                                slot = b - a
                    blocos.append({"id": cel[col_id] if cel else "?", "grupo": grupo,
                                   "texto": cel[col_narr], "slot": slot})
                i += 1
            continue
        i += 1
    return blocos


def ler_texto_simples(texto: str) -> list[dict]:
    paragrafos = [p.strip() for p in re.split(r"\n\s*\n", texto) if p.strip()]
    return [{"id": f"§{n}", "grupo": "", "texto": p, "slot": None} for n, p in enumerate(paragrafos, start=1)
            if not p.lstrip().startswith("#")]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("arquivo", type=Path)
    ap.add_argument("--estilo", choices=sorted(ESTILOS), default="natgeo")
    ap.add_argument("--ppm", type=float, help="palavras por minuto (sobrepõe o estilo)")
    ap.add_argument("--limite-apertado", type=float, default=0.90,
                    help="fração do tempo disponível a partir da qual o bloco é 'apertado' (padrão 0.90)")
    args = ap.parse_args()

    if not args.arquivo.exists():
        sys.exit(f"Erro: arquivo não encontrado: {args.arquivo}")
    estilo = ESTILOS[args.estilo]
    ppm = args.ppm or estilo["ppm"]

    if args.arquivo.suffix.lower() == ".csv":
        blocos = ler_csv(args.arquivo)
    else:
        texto = args.arquivo.read_text(encoding="utf-8")
        blocos = ler_markdown_tabelas(texto) or ler_texto_simples(texto)

    if not blocos:
        sys.exit("Nenhum bloco de narração encontrado.")

    print(f"# Tempo de narração — {args.arquivo.name}")
    print(f"Estilo: {args.estilo} · {ppm:.0f} palavras/min · números contam como 2 palavras · pausas marcadas somadas\n")
    print("| Bloco | Palavras | Fala (s) | Pausas (s) | Total (s) | Disponível (s) | Uso | Status |")
    print("|---|---|---|---|---|---|---|---|")

    total_fala = total_pausa = total_slot = 0.0
    estouros = apertados = 0
    tem_slot = False
    for b in blocos:
        palavras, pausas, _ = analisar_texto(b["texto"])
        fala = palavras / ppm * 60
        total = fala + pausas
        total_fala += fala
        total_pausa += pausas
        slot = b["slot"]
        uso_txt, status = "—", ("sem narração" if palavras == 0 else "")
        if slot is not None and slot > 0:
            tem_slot = True
            total_slot += slot
            uso = total / slot
            uso_txt = f"{uso:.0%}"
            if palavras and uso > 1.0:
                status = f"ESTOURA: corte ≈{int((total - slot) / 60 * ppm) + 1} palavra(s)"
                estouros += 1
            elif palavras and uso > args.limite_apertado:
                status = "apertado"
                apertados += 1
            elif palavras:
                status = "ok"
        slot_txt = f"{slot:.1f}" if slot is not None else "—"
        print(f"| {b['id']} | {palavras:.0f} | {fala:.1f} | {pausas:.1f} | {total:.1f} | {slot_txt} | {uso_txt} | {status} |")

    print("\n## Resumo")
    print(f"- Fala estimada: {fmt(total_fala)} (+ {total_pausa:.1f} s de pausas marcadas)")
    if tem_slot and total_slot > 0:
        cobertura = total_fala / total_slot
        lo, hi = estilo["cobertura"]
        print(f"- Tempo total dos blocos: {fmt(total_slot)}")
        print(f"- Tempo com narração: {cobertura:.0%} (faixa de referência para '{args.estilo}': {lo:.0%}–{hi:.0%})")
        if cobertura > hi:
            print("  → Narração densa para o estilo: corte texto e deixe a imagem e o som respirarem.")
        elif cobertura < lo:
            print("  → Narração esparsa para o estilo: confira se o espectador tem contexto suficiente.")
        print(f"- Blocos que estouram: {estouros} · apertados: {apertados}")
    else:
        print("- Sem tempos por bloco: informe tc_in/tc_out (CSV) ou uma coluna 'Tempo' (Markdown) para checar cada bloco.")
    print("\nHeurística: calibre com uma leitura de teste ou com a voz sintética escolhida.")
    return 1 if estouros else 0


if __name__ == "__main__":
    sys.exit(main())
