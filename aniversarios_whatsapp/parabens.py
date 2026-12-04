"""
Parabéns automáticos pelo WhatsApp do PC.

Lê os contatos exportados do Google Contatos (contatos.csv), descobre quem faz
aniversário hoje e abre o WhatsApp (app do PC ou WhatsApp Web) com a mensagem
de parabéns já escrita para cada pessoa.

Uso rápido:
    python parabens.py --teste          # só mostra quem faz aniversário hoje
    python parabens.py                  # pergunta e envia
    python parabens.py --sim            # envia sem perguntar (para agendar)

Veja o README.md desta pasta para o passo a passo completo.
"""

import argparse
import csv
import os
import platform
import random
import re
import subprocess
import sys
import time
import webbrowser
from datetime import date, datetime
from pathlib import Path
from urllib.parse import quote

PASTA = Path(__file__).resolve().parent
ARQUIVO_CONTATOS = PASTA / "contatos.csv"
ARQUIVO_MENSAGENS = PASTA / "mensagens.txt"
ARQUIVO_ENVIADOS = PASTA / "enviados.csv"

MENSAGEM_PADRAO = (
    "Feliz aniversário, {nome}! 🎉 Muita saúde, alegria e sucesso. Um abraço!"
)

DDI_PADRAO = "55"  # Brasil


# --------------------------------------------------------------------------
# Leitura dos contatos
# --------------------------------------------------------------------------

def ler_csv(caminho):
    """Lê o CSV aceitando UTF-8 (Google) ou Latin-1 (Outlook em português)."""
    for codificacao in ("utf-8-sig", "latin-1"):
        try:
            with open(caminho, newline="", encoding=codificacao) as f:
                return list(csv.DictReader(f))
        except UnicodeDecodeError:
            continue
    raise ValueError(f"Não consegui ler {caminho}")


def valor(linha, *colunas):
    for coluna in colunas:
        texto = (linha.get(coluna) or "").strip()
        if texto:
            return texto
    return ""


def ler_aniversario(texto):
    """Devolve (mês, dia) ou None.

    Formatos aceitos: 1990-05-23, --05-23 (sem ano), 23/05/1990, 23/05.
    """
    texto = texto.strip()
    m = re.fullmatch(r"(?:\d{4})?-?-?(\d{1,2})-(\d{1,2})", texto)
    if m:
        mes, dia = int(m.group(1)), int(m.group(2))
    else:
        m = re.fullmatch(r"(\d{1,2})/(\d{1,2})(?:/\d{2,4})?", texto)
        if not m:
            return None
        dia, mes = int(m.group(1)), int(m.group(2))
    if 1 <= mes <= 12 and 1 <= dia <= 31:
        return mes, dia
    return None


def normalizar_telefone(bruto, ddi=DDI_PADRAO):
    """Converte o telefone para o formato do WhatsApp (só dígitos, com DDI).

    Exemplos (Brasil):
        (11) 98765-4321      -> 5511987654321
        011 98765-4321       -> 5511987654321
        0 15 11 98765-4321   -> 5511987654321  (com código de operadora)
        +55 21 99999-0000    -> 5521999990000
        +1 415 555 0100      -> 14155550100
    """
    bruto = bruto.strip()
    digitos = re.sub(r"\D", "", bruto)
    if not digitos:
        return None
    if bruto.startswith("+"):
        return digitos if len(digitos) >= 8 else None
    if digitos.startswith("00"):  # discagem internacional: 00 + DDI
        return digitos[2:]
    if digitos.startswith("0"):
        digitos = digitos.lstrip("0")
        if len(digitos) in (12, 13):  # operadora (2) + DDD (2) + número
            digitos = digitos[2:]
    if len(digitos) in (10, 11):  # DDD + número
        return ddi + digitos
    if digitos.startswith(ddi) and len(digitos) in (12, 13):
        return digitos
    return None


def telefones_do_contato(linha):
    """Lista (rótulo, telefone) das colunas 'Phone N - Value' do Google."""
    resultado = []
    n = 1
    while f"Phone {n} - Value" in linha:
        rotulo = valor(linha, f"Phone {n} - Label", f"Phone {n} - Type")
        for numero in (linha.get(f"Phone {n} - Value") or "").split(":::"):
            if numero.strip():
                resultado.append((rotulo, numero.strip()))
        n += 1
    # Outlook em português
    for coluna in ("Celular", "Telefone celular", "Mobile Phone"):
        if valor(linha, coluna):
            resultado.append(("Mobile", valor(linha, coluna)))
    return resultado


def escolher_telefone(linha):
    """Prefere o celular; se não houver, usa o primeiro número válido."""
    telefones = telefones_do_contato(linha)
    celulares = [t for r, t in telefones if re.search(r"mobile|celular|cell", r, re.I)]
    outros = [t for r, t in telefones if t not in celulares]
    for numero in celulares + outros:
        normalizado = normalizar_telefone(numero)
        if normalizado:
            return normalizado
    return None


def nome_para_mensagem(linha):
    """Usa o apelido, se houver; senão, o primeiro nome."""
    apelido = valor(linha, "Nickname", "Apelido")
    if apelido:
        return apelido
    primeiro = valor(linha, "First Name", "Given Name", "Nome")
    if primeiro:
        return primeiro
    completo = valor(linha, "Name", "File As", "Nome completo")
    return completo.split()[0] if completo else ""


def nome_completo(linha):
    partes = [valor(linha, "First Name", "Given Name"),
              valor(linha, "Last Name", "Family Name")]
    completo = " ".join(p for p in partes if p)
    return completo or valor(linha, "Name", "File As", "Nickname") or "(sem nome)"


def grupos_do_contato(linha):
    texto = valor(linha, "Labels", "Group Membership", "Categorias")
    return {g.strip().lstrip("* ").lower() for g in re.split(r":::|;", texto) if g.strip()}


def faz_aniversario(mes_dia, hoje):
    if mes_dia == (hoje.month, hoje.day):
        return True
    # Quem nasceu em 29/02 recebe em 28/02 nos anos que não são bissextos
    eh_bissexto = hoje.year % 4 == 0 and (hoje.year % 100 != 0 or hoje.year % 400 == 0)
    return mes_dia == (2, 29) and (hoje.month, hoje.day) == (2, 28) and not eh_bissexto


def aniversariantes(linhas, hoje, grupos=None):
    """Devolve (para_enviar, sem_telefone)."""
    grupos = {g.lower() for g in grupos or []}
    para_enviar, sem_telefone = [], []
    for linha in linhas:
        mes_dia = ler_aniversario(valor(linha, "Birthday", "Aniversário", "Data de nascimento"))
        if not mes_dia or not faz_aniversario(mes_dia, hoje):
            continue
        if grupos and not grupos & grupos_do_contato(linha):
            continue
        pessoa = {
            "nome": nome_para_mensagem(linha),
            "nome_completo": nome_completo(linha),
            "telefone": escolher_telefone(linha),
        }
        (para_enviar if pessoa["telefone"] else sem_telefone).append(pessoa)
    return para_enviar, sem_telefone


# --------------------------------------------------------------------------
# Mensagens e registro de envios
# --------------------------------------------------------------------------

def carregar_mensagens():
    """Cada parágrafo de mensagens.txt é uma mensagem; uma é sorteada por pessoa."""
    if ARQUIVO_MENSAGENS.exists():
        texto = ARQUIVO_MENSAGENS.read_text(encoding="utf-8")
        linhas = [l for l in texto.splitlines() if not l.lstrip().startswith("#")]
        mensagens = [m.strip() for m in "\n".join(linhas).split("\n\n") if m.strip()]
        if mensagens:
            return mensagens
    return [MENSAGEM_PADRAO]


def ja_enviados(hoje):
    if not ARQUIVO_ENVIADOS.exists():
        return set()
    with open(ARQUIVO_ENVIADOS, newline="", encoding="utf-8") as f:
        return {l["telefone"] for l in csv.DictReader(f) if l["data"] == hoje.isoformat()}


def registrar_envio(hoje, pessoa):
    novo = not ARQUIVO_ENVIADOS.exists()
    with open(ARQUIVO_ENVIADOS, "a", newline="", encoding="utf-8") as f:
        escritor = csv.writer(f)
        if novo:
            escritor.writerow(["data", "hora", "nome", "telefone"])
        escritor.writerow([hoje.isoformat(), datetime.now().strftime("%H:%M"),
                           pessoa["nome_completo"], pessoa["telefone"]])


# --------------------------------------------------------------------------
# Envio pelo WhatsApp
# --------------------------------------------------------------------------

def abrir_link(url):
    sistema = platform.system()
    if sistema == "Windows":
        os.startfile(url)  # noqa: S606 - abre o app associado ao link
    elif sistema == "Darwin":
        subprocess.run(["open", url], check=False)
    else:
        webbrowser.open(url)


def abrir_conversa(telefone, mensagem, usar_web):
    texto = quote(mensagem)
    if usar_web:
        abrir_link(f"https://web.whatsapp.com/send?phone={telefone}&text={texto}")
    else:
        abrir_link(f"whatsapp://send?phone={telefone}&text={texto}")


def carregar_pyautogui():
    try:
        import pyautogui
    except ImportError:
        sys.exit("Para enviar automaticamente, instale o pyautogui:\n"
                 "    pip install pyautogui\n"
                 "Ou rode com --manual para apertar Enter você mesmo.")
    pyautogui.FAILSAFE = True  # mover o mouse para um canto da tela interrompe
    return pyautogui


def enviar(pessoas, hoje, args):
    mensagens = carregar_mensagens()
    pyautogui = None if args.manual else carregar_pyautogui()
    tecla_ctrl = "command" if platform.system() == "Darwin" else "ctrl"

    for i, pessoa in enumerate(pessoas, 1):
        mensagem = random.choice(mensagens).replace("{nome}", pessoa["nome"])
        print(f"\n[{i}/{len(pessoas)}] {pessoa['nome_completo']} (+{pessoa['telefone']})")
        print(f"    \"{mensagem}\"")
        abrir_conversa(pessoa["telefone"], mensagem, args.web)

        if args.manual:
            input("    Confira no WhatsApp, aperte Enter lá para enviar e depois "
                  "aperte Enter aqui para continuar...")
        else:
            # Espera mais na primeira vez, enquanto o WhatsApp carrega
            time.sleep(args.espera if i == 1 else max(8, args.espera // 2))
            pyautogui.press("enter")
            time.sleep(3)
            if args.web:
                pyautogui.hotkey(tecla_ctrl, "w")  # fecha a aba
                time.sleep(1)
        registrar_envio(hoje, pessoa)
        print("    ✔ registrado em enviados.csv")


# --------------------------------------------------------------------------
# Programa principal
# --------------------------------------------------------------------------

def main(argv=None):
    p = argparse.ArgumentParser(description="Parabéns automáticos pelo WhatsApp do PC.")
    p.add_argument("--contatos", default=str(ARQUIVO_CONTATOS),
                   help="CSV exportado do Google Contatos (padrão: contatos.csv)")
    p.add_argument("--data", help="simula outra data, ex.: 25/12")
    p.add_argument("--grupo", action="append",
                   help="só envia para quem está neste marcador do Google Contatos "
                        "(pode repetir: --grupo Família --grupo Amigos)")
    p.add_argument("--teste", action="store_true", help="só lista, não abre o WhatsApp")
    p.add_argument("--sim", action="store_true", help="envia sem pedir confirmação")
    p.add_argument("--manual", action="store_true",
                   help="abre a conversa com a mensagem pronta; você aperta Enter")
    p.add_argument("--web", action="store_true",
                   help="usa o WhatsApp Web no navegador em vez do app do PC")
    p.add_argument("--espera", type=int, default=20,
                   help="segundos esperando o WhatsApp abrir antes de enviar (padrão: 20)")
    args = p.parse_args(argv)

    hoje = date.today()
    if args.data:
        try:
            dia, mes = (int(x) for x in args.data.split("/")[:2])
            hoje = hoje.replace(month=mes, day=dia)
        except ValueError:
            sys.exit(f"Data inválida: {args.data} (use DD/MM, ex.: 25/12)")

    if not Path(args.contatos).exists():
        sys.exit(f"Arquivo de contatos não encontrado: {args.contatos}\n"
                 "Exporte em contacts.google.com > Exportar > CSV do Google e salve "
                 "como contatos.csv nesta pasta.")

    pessoas, sem_telefone = aniversariantes(ler_csv(args.contatos), hoje, args.grupo)
    enviados = ja_enviados(hoje)
    repetidos = [x for x in pessoas if x["telefone"] in enviados]
    pessoas = [x for x in pessoas if x["telefone"] not in enviados]

    print(f"Aniversariantes em {hoje.strftime('%d/%m')}:")
    for x in pessoas:
        print(f"  • {x['nome_completo']} (+{x['telefone']})")
    for x in repetidos:
        print(f"  ✔ {x['nome_completo']} — já recebeu hoje")
    for x in sem_telefone:
        print(f"  ✖ {x['nome_completo']} — sem telefone válido no contato")
    if not (pessoas or repetidos or sem_telefone):
        print("  ninguém hoje.")

    if not pessoas or args.teste:
        return

    if not args.sim:
        resposta = input(f"\nEnviar parabéns para {len(pessoas)} pessoa(s)? [s/N] ")
        if resposta.strip().lower() not in ("s", "sim"):
            print("Cancelado.")
            return
    if not args.manual:
        print("\nNão mexa no mouse nem no teclado até terminar. "
              "Para interromper, leve o mouse a um canto da tela.")
    enviar(pessoas, hoje, args)
    print("\nPronto! 🎉")


if __name__ == "__main__":
    main()
