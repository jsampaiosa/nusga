"""Normalização de texto, slugs, palavras-chave e datas."""
from __future__ import annotations

import datetime as _dt
import re
import unicodedata

_COMBINING = re.compile(r"[̀-ͯ]")
_SLUG_STRIP = re.compile(r"[^a-z0-9]+")
_WORD = re.compile(r"[a-z0-9][a-z0-9_+#]*(?:[.\-][a-z0-9_+#]+)*")

STOPWORDS = set(
    """
    a o as os um uma uns umas de do da dos das no na nos nas em por para pra pro com sem sob sobre
    entre ate ao aos e ou mas que se ja nao sim mais menos muito muita muitos muitas pouco tambem
    como quando onde porque pois isso isto esse essa esses essas este esta estes estas aquele aquela
    ele ela eles elas eu tu voce voces nos vos me te lhe meu minha meus minhas seu sua seus suas
    nosso nossa ser estar ter haver fazer faz feito foi era sao sera seria tem tinha esta estao
    vai vou vamos fica ficar deve devo pode posso preciso precisa quero queria gostaria favor
    agora entao assim aqui ali la todo toda todos todas cada qual quais algum alguma alguns algumas
    outro outra outros outras mesmo mesma depois antes ainda so apenas bem bom boa ok certo
    coisa coisas forma jeito vez vezes dia hoje ontem amanha usar uso usando fazer criar crie faca
    the an of to in on for with without by at from as is are was were be been being it its this that
    these those and or but not no yes do does did done have has had can could should would will
    shall may might must i you he she we they me my your our their what which who whom how why
    when where there here all any some each other such only also just very more most less than then
    so too into onto about over under again please make use using get got let lets want need
    """.split()
)


def strip_accents(text: str) -> str:
    return _COMBINING.sub("", unicodedata.normalize("NFKD", text))


def normalize(text: str) -> str:
    return strip_accents(text or "").lower()


def slugify(text: str, maxlen: int = 60) -> str:
    slug = _SLUG_STRIP.sub("-", normalize(text)).strip("-")
    if len(slug) > maxlen:
        slug = slug[:maxlen].rsplit("-", 1)[0] or slug[:maxlen]
    return slug or "sem-titulo"


def tokenize(text: str) -> list:
    return _WORD.findall(normalize(text))


def keywords(text: str, max_terms: int = 12) -> list:
    """Termos de conteúdo (sem stopwords), em ordem de aparição, sem repetição."""
    out, seen = [], set()
    for tok in tokenize(text):
        tok = tok.strip(".-_")
        if not tok or tok in STOPWORDS or tok in seen:
            continue
        if len(tok) < 3 and not any(ch.isdigit() for ch in tok):
            continue
        if tok.isdigit() and len(tok) < 4:
            continue
        seen.add(tok)
        out.append(tok)
        if len(out) >= max_terms:
            break
    return out


def stem(term: str) -> str:
    """Forma canônica leve (pt/en) para comparação de similaridade."""
    t = term.replace("-", "").replace(".", "")
    if len(t) > 5 and t.endswith("oes"):
        return t[:-3] + "ao"
    if len(t) > 5 and t.endswith("ais"):
        return t[:-3] + "al"
    if len(t) > 3 and t.endswith("s") and not t.endswith("ss"):
        return t[:-1]
    return t


def term_set(text: str, max_terms: int = 80) -> set:
    return {stem(t) for t in keywords(text, max_terms=max_terms)}


def jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def overlap(a: set, b: set) -> float:
    """Coeficiente de sobreposição (|A∩B| / min(|A|,|B|))."""
    if not a or not b:
        return 0.0
    return len(a & b) / min(len(a), len(b))


def today() -> str:
    return _dt.date.today().isoformat()


def now_iso() -> str:
    return _dt.datetime.now().replace(microsecond=0).isoformat()


def parse_date(value: str):
    try:
        return _dt.date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        return None


def first_sentence(text: str, maxlen: int = 220) -> str:
    """Primeira linha/frase útil de um texto Markdown (sem cabeçalhos)."""
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith(("#", "---", "<!--", "|", "```", "![[")):
            continue
        line = re.sub(r"^[-*+>]\s+(\[[ xX]\]\s+)?", "", line)
        line = re.sub(r"\[\[([^\]|]+\|)?([^\]]+)\]\]", r"\2", line)
        # remove ênfase Markdown sem quebrar identificadores (reply_to, API_KEY)
        line = re.sub(r"[*`]{1,3}|(?<![A-Za-z0-9])_{1,3}|_{1,3}(?![A-Za-z0-9])", "", line).strip()
        if not line:
            continue
        match = re.match(r"(.+?[.!?])(\s|$)", line)
        sentence = match.group(1) if match and len(match.group(1)) >= 40 else line
        if len(sentence) > maxlen:
            sentence = sentence[: maxlen - 1].rstrip() + "…"
        return sentence
    return ""


def truncate(text: str, maxlen: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= maxlen else text[: maxlen - 1].rstrip() + "…"
