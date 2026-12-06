#!/usr/bin/env python3
"""Valida o storyboard de um documentário realista (templates/storyboard.csv).

Verifica:
  - colunas obrigatórias e timecodes (mm:ss, hh:mm:ss, com fração opcional);
  - continuidade (buracos e sobreposições entre planos consecutivos);
  - procedência P1–P6 em todos os planos;
  - rótulo na tela em todo plano P5/P6;
  - fonte e licença para material real e científico (P1–P3);
  - fonte dos dados para gráficos e mapas (P4);
  - o mesmo visual ou URL reutilizado em pontos diferentes do vídeo;
  - proporção do tempo de tela por nível de procedência e teto de reconstrução;
  - duração média de plano em relação ao formato.

Uso:
  python3 storyboard_check.py storyboard.csv
  python3 storyboard_check.py storyboard.csv --formato short --teto-ia 0.3

Somente biblioteca padrão. Código de saída 1 se houver erros bloqueantes.
"""
from __future__ import annotations

import argparse
import csv
import sys
from collections import defaultdict
from pathlib import Path

OBRIGATORIAS = ["id", "tc_in", "tc_out", "narracao", "visual", "procedencia", "fonte", "licenca", "status", "rotulo_tela"]
NIVEIS = ["P1", "P2", "P3", "P4", "P5", "P6"]
DESCRICAO = {
    "P1": "registro autêntico do próprio assunto",
    "P2": "registro autêntico representativo",
    "P3": "dado científico visualizado",
    "P4": "gráfico, mapa ou diagrama editorial",
    "P5": "reconstrução baseada em evidências",
    "P6": "ilustração especulativa",
}
STATUS_PENDENTES = {"a pesquisar", "a buscar", "pendente", "licenciamento pendente", "a produzir", "a gerar", "rascunho"}
PLANO_MEDIO = {"short": (1.2, 3.5), "youtube": (2.5, 7.0), "minidoc": (3.0, 9.0), "longo": (4.0, 12.0)}
VAZIOS = {"", "-", "—", "n/a", "na"}


def tc_para_segundos(tc: str) -> float | None:
    if not tc:
        return None
    partes = tc.strip().replace(",", ".").split(":")
    try:
        nums = [float(p) for p in partes]
    except ValueError:
        return None
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    if len(nums) == 3:
        return nums[0] * 3600 + nums[1] * 60 + nums[2]
    return None


def vazio(valor: str) -> bool:
    return (valor or "").strip().lower() in VAZIOS or (valor or "").strip().startswith("[")


def fmt(seg: float) -> str:
    m, s = divmod(max(0.0, seg), 60)
    return f"{int(m):02d}:{s:04.1f}"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("arquivo", type=Path)
    ap.add_argument("--formato", choices=sorted(PLANO_MEDIO), default="youtube")
    ap.add_argument("--teto-ia", type=float, default=0.5,
                    help="fração máxima do tempo em P5+P6 antes de alertar (padrão 0.5; alerta, não regra)")
    ap.add_argument("--tolerancia", type=float, default=0.05,
                    help="segundos de tolerância para buracos/sobreposições (padrão 0.05)")
    args = ap.parse_args()

    if not args.arquivo.exists():
        sys.exit(f"Erro: arquivo não encontrado: {args.arquivo}")

    with args.arquivo.open(newline="", encoding="utf-8-sig") as f:
        leitor = csv.DictReader(f)
        cab = [(c or "").strip().lower() for c in (leitor.fieldnames or [])]
        linhas = [{(k or "").strip().lower(): (v or "").strip() for k, v in l.items()} for l in leitor]

    erros: list[str] = []
    alertas: list[str] = []

    faltando = [c for c in OBRIGATORIAS if c not in cab]
    if faltando:
        print(f"# Storyboard — {args.arquivo.name}\n")
        print(f"ERRO: colunas obrigatórias ausentes: {', '.join(faltando)}")
        print("Use templates/storyboard.csv como base.")
        return 1

    tempo_por_nivel: dict[str, float] = defaultdict(float)
    uso_visual: dict[str, list[str]] = defaultdict(list)
    uso_url: dict[str, list[str]] = defaultdict(list)
    duracoes: list[float] = []
    anterior_fim: float | None = None
    anterior_id = ""
    sem_tc = 0

    for n, l in enumerate(linhas, start=1):
        pid = l.get("id") or f"linha {n + 1}"
        ini, fim = tc_para_segundos(l.get("tc_in", "")), tc_para_segundos(l.get("tc_out", ""))
        nivel = l.get("procedencia", "").upper().replace(" ", "")[:2]
        status = l.get("status", "").lower()
        pendente = status in STATUS_PENDENTES

        # Timecodes e continuidade
        dur = 0.0
        if ini is None or fim is None:
            sem_tc += 1
            erros.append(f"{pid}: timecode inválido ou ausente (tc_in='{l.get('tc_in')}', tc_out='{l.get('tc_out')}').")
        elif fim <= ini:
            erros.append(f"{pid}: tc_out ({l.get('tc_out')}) não é maior que tc_in ({l.get('tc_in')}).")
        else:
            dur = fim - ini
            duracoes.append(dur)
            if anterior_fim is not None:
                delta = ini - anterior_fim
                if delta > args.tolerancia:
                    alertas.append(f"{pid}: buraco de {delta:.2f} s depois de {anterior_id}.")
                elif delta < -args.tolerancia:
                    alertas.append(f"{pid}: sobrepõe {anterior_id} em {-delta:.2f} s (intencional? ex.: fusão).")
            anterior_fim, anterior_id = fim, pid

        # Procedência
        if nivel not in NIVEIS:
            erros.append(f"{pid}: procedência ausente ou inválida ('{l.get('procedencia')}'). Use P1–P6.")
        else:
            tempo_por_nivel[nivel] += dur
            if nivel in ("P5", "P6") and vazio(l.get("rotulo_tela", "")):
                erros.append(f"{pid}: {nivel} sem rótulo na tela (ex.: 'Reconstrução artística' / 'Concepção artística').")
            if nivel in ("P1", "P2", "P3"):
                sem_fonte = vazio(l.get("fonte", "")) and vazio(l.get("url", ""))
                sem_lic = vazio(l.get("licenca", ""))
                if sem_fonte or sem_lic:
                    falta = " e ".join(x for x, c in (("fonte", sem_fonte), ("licença", sem_lic)) if c)
                    msg = f"{pid}: {nivel} sem {falta}."
                    (alertas if pendente else erros).append(msg + (" (pendente)" if pendente else ""))
            if nivel == "P4" and vazio(l.get("fonte", "")):
                alertas.append(f"{pid}: P4 (gráfico/mapa) sem a fonte dos dados.")
            if nivel == "P2" and not vazio(l.get("rotulo_tela", "")) and "ilustrativ" not in l.get("rotulo_tela", "").lower():
                alertas.append(f"{pid}: P2 com rótulo '{l.get('rotulo_tela')}': confira se o rótulo está correto.")

        if pendente:
            alertas.append(f"{pid}: status '{l.get('status')}' — resolver antes do corte final.")

        visual = l.get("visual", "").strip().lower()
        if visual and not visual.startswith("["):
            uso_visual[visual].append(pid)
        url = l.get("url", "").strip()
        if url and not url.startswith("[") and url not in ("https://...", "http://..."):
            uso_url[url].append(pid)

    # Reutilização de imagens
    for chave, ids in list(uso_visual.items()) + list(uso_url.items()):
        if len(ids) > 1:
            alertas.append(f"Mesmo visual/URL em {', '.join(ids)}: só repita se a narração tratar do mesmo fato.")

    total = sum(duracoes)
    print(f"# Storyboard — {args.arquivo.name}\n")
    print(f"Planos: {len(linhas)} · Duração total: {fmt(total)} · Formato: {args.formato}\n")

    print("## Tempo de tela por procedência\n")
    print("| Nível | Descrição | Tempo | % |")
    print("|---|---|---|---|")
    for nv in NIVEIS:
        t = tempo_por_nivel.get(nv, 0.0)
        pct = (t / total) if total else 0
        print(f"| {nv} | {DESCRICAO[nv]} | {fmt(t)} | {pct:.0%} |")
    ia = tempo_por_nivel.get("P5", 0.0) + tempo_por_nivel.get("P6", 0.0)
    real = tempo_por_nivel.get("P1", 0.0) + tempo_por_nivel.get("P2", 0.0) + tempo_por_nivel.get("P3", 0.0)
    if total:
        print(f"\nReal/científico (P1–P3): {real / total:.0%} · Reconstrução/especulação (P5–P6): {ia / total:.0%}")
        if ia / total > args.teto_ia:
            alertas.append(f"P5+P6 ocupam {ia / total:.0%} do tempo (teto configurado: {args.teto_ia:.0%}). "
                           "Procure mais material real ou reduza reconstruções, a menos que o tema exija (tempo profundo, Antiguidade).")

    if duracoes:
        media = total / len(duracoes)
        lo, hi = PLANO_MEDIO[args.formato]
        print(f"Duração média de plano: {media:.1f} s (referência '{args.formato}': {lo}–{hi} s)")
        if media < lo:
            alertas.append(f"Planos curtos para o formato (média {media:.1f} s): risco de estímulo sem respiro.")
        elif media > hi:
            alertas.append(f"Planos longos para o formato (média {media:.1f} s): confira o ritmo.")

    print(f"\n## Erros bloqueantes ({len(erros)})\n")
    print("\n".join(f"- {e}" for e in erros) if erros else "- Nenhum.")
    print(f"\n## Alertas ({len(alertas)})\n")
    print("\n".join(f"- {a}" for a in alertas) if alertas else "- Nenhum.")
    print("\nLembrete: o script confere a estrutura do storyboard; precisão factual, artefatos e direitos "
          "exigem a revisão humana descrita em references/11-qa-checklists.md.")
    return 1 if erros else 0


if __name__ == "__main__":
    sys.exit(main())
