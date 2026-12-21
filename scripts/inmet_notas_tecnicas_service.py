"""
Coletor editorial unificado do INMET:
- Notas Técnicas Oficiais (https://portal.inmet.gov.br/notasTecnicas)
- Informativos Meteorológicos (https://portal.inmet.gov.br/informativos)

Estrutura real confirmada nas duas páginas do INMET:
- Ambas usam abas anuais (#d2026, #d2025, ...), agrupamento mensal (<p>dezembro</p>) e PDFs via:
  * Notas Técnicas: onclick="javascript:pdfcall('https://portal.inmet.gov.br/uploads/notastecnicas/<arquivo>.pdf');"
  * Informativos:   onclick="javascript:pdfcall('https://portal.inmet.gov.br/uploads/informartivos/<arquivo>.pdf');"
- Diferença editorial mantida explicitamente em cada item (`tipo_editorial`):
  * "nota_tecnica": análise detalhada dos meteorologistas (prognósticos sazonais, Painel ENOS,
    Destaques Meteorológicos do Mês, notas especiais de tempo severo).
  * "informativo": comunicados semanais e diretos para público/imprensa (Informativo Meteorológico
    Semanal com condições observadas + previsão de chuva e temperatura para os próximos 7 dias,
    ou informativos especiais de episódios em andamento).

Regras operacionais:
- Mesmo filtro de relevância para Rio das Ostras:
  * "rj_direto": cita Rio das Ostras, Baixadas Litorâneas, Região dos Lagos ou Rio de Janeiro/RJ
  * "sudeste": cita Região Sudeste / Sudeste ou comunicado climático nacional com seção Sudeste
  * "outra_regiao_ou_geral": balanços/comunicados de outras regiões -> NÃO vira destaque local
- Deduplicação editorial: quando uma nota técnica e um informativo tratam do mesmo episódio e
  período, são mesclados em um único item com o resumo mais completo e os dois links oficiais.
- Rota direta -> fallback via INEA_PROXY_URL (sem expor token em log).
- Em falha, preserva os últimos itens bons com data visível e desatualizado=True sem quebrar nada.
"""

from __future__ import annotations

import argparse
import email.utils
import hashlib
import io
import json
import os
import re
import ssl
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from pypdf import PdfReader

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUT_JSON = DATA_DIR / "inmet_notas_tecnicas.json"

PORTAL_URL = "https://portal.inmet.gov.br/notasTecnicas"
PORTAL_INFORMATIVOS_URL = "https://portal.inmet.gov.br/informativos"
BRT = timezone(timedelta(hours=-3))
MAX_NOTES_PARSE = 12
MAX_INFORMATIVOS_PARSE = 6

MESES_PT = {
    "janeiro": 1, "fevereiro": 2, "março": 3, "marco": 3, "abril": 4,
    "maio": 5, "junho": 6, "julho": 7, "agosto": 8,
    "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12,
}

REQ_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "text/html,application/pdf,*/*",
    "Accept-Language": "pt-BR,pt;q=0.9",
}

TITLE_STOPWORDS = {
    "de", "da", "do", "das", "dos", "e", "em", "no", "na", "nos", "nas", "para", "por", "com",
    "o", "a", "os", "as", "um", "uma", "sobre", "ao", "aos", "entre", "nota", "tecnica",
    "informativo", "meteorologico", "meteorologica", "semanal", "boletim", "edicao", "inmet", "n", "no",
}


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _fmt_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _fmt_brt(dt: datetime) -> str:
    return dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")


def _fmt_date_brt(dt: datetime) -> str:
    return dt.astimezone(BRT).strftime("%d/%m/%Y")


def _encode_url(url: str) -> str:
    parts = urllib.parse.urlsplit(url.strip())
    path = urllib.parse.quote(urllib.parse.unquote(parts.path), safe="/%")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, parts.query, parts.fragment))


def _proxy_base() -> str:
    return (os.environ.get("INEA_PROXY_URL") or "").strip()


def _sanitize_err(exc: Exception) -> str:
    msg = str(exc)
    pbase = _proxy_base()
    if pbase:
        msg = msg.replace(pbase, "[INEA_PROXY_URL]")
    if "token=" in msg:
        msg = msg.split("token=")[0] + "token=[REDACTED]"
    return msg[:220]


def fetch_bytes(url: str, *, allow_proxy: bool = True, timeout: int = 22) -> tuple[bytes, dict, str]:
    safe_url = _encode_url(url)
    ctx = _ssl_context()
    last_err = None
    try:
        req = urllib.request.Request(safe_url, headers=REQ_HEADERS)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return r.read(), dict(r.headers), "direto"
    except Exception as exc:
        last_err = exc

    pbase = _proxy_base() if allow_proxy else ""
    if pbase:
        try:
            sep = "&" if "?" in pbase else "?"
            purl = f"{pbase}{sep}url={urllib.parse.quote(safe_url, safe='')}"
            req = urllib.request.Request(purl, headers={"User-Agent": REQ_HEADERS["User-Agent"]})
            with urllib.request.urlopen(req, timeout=timeout + 8, context=ctx) as r:
                return r.read(), dict(r.headers), "proxy"
        except Exception as exc:
            last_err = exc

    raise RuntimeError(_sanitize_err(last_err))


def _parse_last_modified(hdrs: dict) -> datetime | None:
    lm = hdrs.get("Last-Modified") or hdrs.get("last-modified")
    if not lm:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(lm)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _norm(s: str) -> str:
    return unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode("ascii").lower()


def _clean_pdf_text(txt: str) -> str:
    txt = re.sub(r"(\w)\s+-\s+(\w)", r"\1-\2", txt)
    txt = re.sub(r"(\w)\s+-(\w)", r"\1-\2", txt)
    # Corrige quebras comuns de kerning em PDFs do INMET (Notas Técnicas e Informativos)
    for bad, good in [
        ("an omalia", "anomalia"), ("v indo", "vindo"), ("precipit ações", "precipitações"),
        ("acumu lado", "acumulado"), ("muito for te", "muito forte"), ("int ensificar", "intensificar"),
        ("temp eraturas", "temperaturas"), ("n o Vale", "no Vale"), ("e ntre", "entre"),
        ("d e precipitação", "de precipitação"), ("centr o-norte", "centro-norte"),
        ("2 0 mm", "20 mm"), ("2 4 °C", "24 °C"), ("3 0 °C", "30 °C"), ("4 0 °C", "40 °C"),
        ("ºC", "°C"), ("℃", "°C"), ("°C", " °C"), ("  °C", " °C"),
    ]:
        txt = txt.replace(bad, good)
    txt = re.sub(r"(\d)\s+°C", r"\1 °C", txt)
    txt = re.sub(r"\s+,", ",", txt)
    txt = re.sub(r"\s+\.", ".", txt)
    txt = re.sub(r"\s*\([^)]*Figura\s*\d+[^)]*\)", "", txt, flags=re.I)
    txt = re.sub(r"[ \t]+", " ", txt)
    txt = re.sub(r"\n{3,}", "\n\n", txt)
    return txt.strip()


def _extract_informativo_forecast_slice(texto: str) -> str:
    """Recorta a seção '2. Previsão de Tempo' do Informativo Semanal (evita misturar dados passados)."""
    clean = _clean_pdf_text(texto)
    matches = list(re.finditer(r"2\.\s*Previs[aã]o\s+de\s+Tempo", clean, re.I))
    if not matches:
        return clean
    # A primeira ocorrência geralmente está no Sumário (pág. 2); a segunda é a seção real (pág. 6)
    start = matches[-1].start()
    return clean[start:]


def _detect_tema_e_sistemas(titulo: str, texto: str, tipo_editorial: str = "nota_tecnica") -> tuple[str, str, list[str]]:
    tl = _norm(titulo)
    scope_text = _extract_informativo_forecast_slice(texto) if tipo_editorial == "informativo" else texto
    xl = _norm(scope_text)

    if tipo_editorial == "informativo":
        if "onda de calor" in tl:
            tipo = "alerta_especial"
            tema = "Informativo Especial — Onda de Calor"
        elif any(k in tl for k in ["zcas", "chuva", "tempestade", "frente fria", "ciclone", "frio intenso", "geada"]):
            tipo = "alerta_especial"
            tema = "Informativo Especial de Tempo Severo"
        elif "el nino" in tl or "la nina" in tl or "enos" in tl:
            tipo = "painel_enos"
            tema = "Informativo — El Niño / La Niña (ENOS)"
        else:
            tipo = "informativo_semanal"
            tema = "Informativo Meteorológico Semanal"
    else:
        if "el nino" in tl or "la nina" in tl or "enos" in tl:
            tipo = "painel_enos"
            tema = "El Niño / La Niña (ENOS)"
        elif "prognostico" in tl:
            tipo = "prognostico_sazonal"
            if "verao" in tl:
                tema = "Prognóstico Climático de Verão"
            elif "outono" in tl:
                tema = "Prognóstico Climático de Outono"
            elif "inverno" in tl:
                tema = "Prognóstico Climático de Inverno"
            elif "primavera" in tl:
                tema = "Prognóstico Climático de Primavera"
            else:
                tema = "Prognóstico Climático Sazonal"
        elif "destaques meteorologicos" in tl or "eventos extremos" in tl:
            tipo = "destaques_mes"
            tema = "Destaques Meteorológicos do Mês"
        elif "balanco:" in tl or "balanco " in tl:
            tipo = "balanco_local"
            tema = "Balanço Climático Local"
        elif "onda de calor" in tl:
            tipo = "alerta_especial"
            tema = "Onda de Calor"
        elif "zcas" in tl or "chuva" in tl or "frente fria" in tl or "ciclone" in tl:
            tipo = "alerta_especial"
            tema = "Nota Especial de Tempo Severo"
        else:
            tipo = "nota_geral"
            tema = "Nota Técnica Meteorológica"

    sistemas = []
    checks = [
        ("ZCAS", ["zcas", "zona de convergencia do atlantico sul"]),
        ("El Niño", ["el nino"]),
        ("La Niña", ["la nina"]),
        ("Frente Fria", ["frente fria", "sistemas frontais", "sistema frontal"]),
        ("Onda de Calor", ["onda de calor", "ondas de calor"]),
        ("Chuva Intensa", ["chuva intensa", "chuvas intensas", "volumes expressivos", "acumulados expressivos", "acumulados de precipitacao expressivos"]),
        ("Cavado / Baixa Pressão", ["cavado", "baixa pressao"]),
        ("Ciclone", ["ciclone"]),
    ]
    for label, kws in checks:
        if any(k in xl or k in tl for k in kws):
            sistemas.append(label)

    return tipo, tema, sistemas


def _classify_relevance(titulo: str, texto: str, tipo: str, tipo_editorial: str = "nota_tecnica") -> tuple[str, list[str]]:
    tl = _norm(titulo)
    scope_text = _extract_informativo_forecast_slice(texto) if tipo_editorial == "informativo" else texto
    xl = _norm(scope_text)

    # Balanços específicos de outras capitais fora do RJ/Sudeste nunca viram destaque local
    outras_capitais = [
        "maceio", "salvador", "natal", "curitiba", "florianopolis", "porto alegre",
        "recife", "fortaleza", "manaus", "belem", "goiania", "cuiaba", "teresina",
        "joao pessoa", "aracaju", "sao luis", "palmas", "macapa", "boa vista", "rio branco",
    ]
    if tipo == "balanco_local" and any(c in tl for c in outras_capitais):
        return "outra_regiao_ou_geral", ["Outra região / capital fora do RJ"]

    regioes = []
    for label, kws in [
        ("Rio das Ostras / Baixadas Litorâneas", ["rio das ostras", "baixadas litoraneas", "regiao dos lagos", "macae", "cabo frio"]),
        ("Rio de Janeiro (RJ)", ["rio de janeiro", "norte fluminense", "regiao serrana do rio", "(rj)"]),
        ("Região Sudeste", ["regiao sudeste", "sudeste"]),
        ("Região Sul", ["regiao sul"]),
        ("Região Centro-Oeste", ["centro-oeste", "centro oeste"]),
        ("Região Nordeste", ["nordeste"]),
        ("Região Norte", ["regiao norte"]),
    ]:
        if any(k in xl or k in tl for k in kws):
            regioes.append(label)

    if any(k in xl or k in tl for k in [
        "rio das ostras", "baixadas litoraneas", "regiao dos lagos",
        "rio de janeiro", "norte fluminense", "regiao serrana do rio", "(rj)",
    ]):
        return "rj_direto", regioes or ["Rio de Janeiro (RJ)"]
    if "sudeste" in xl or "sudeste" in tl or tipo in ("prognostico_sazonal", "painel_enos", "informativo_semanal"):
        return "sudeste", regioes or ["Região Sudeste", "Brasil"]
    return "outra_regiao_ou_geral", regioes or ["Outras regiões do Brasil"]


def _infer_validity(
    titulo: str,
    texto: str,
    tipo: str,
    pub_dt: datetime,
    now_utc: datetime,
    tipo_editorial: str = "nota_tecnica",
) -> tuple[str | None, str | None, str, bool]:
    tl = _norm(titulo)
    now_brt_date = now_utc.astimezone(BRT).date()

    # 1. Informativos Semanais (ou informativos com janela explícita de previsão no texto)
    if tipo_editorial == "informativo":
        clean = _clean_pdf_text(texto)
        m_prev = re.search(
            r"Previs[aã]o\s+de\s+Tempo\s*\(\s*(\d{1,2})(?:\s+de\s+([a-zç]+))?\s+a\s+(\d{1,2})\s+de\s+([a-zç]+)\s+de\s+(20\d{2})\s*\)",
            clean,
            re.I,
        )
        if not m_prev:
            m_prev = re.search(
                r"Previs[aã]o\s+de\s+chuva\s+acumulada\s*\(\s*(\d{1,2})(?:\s+de\s+([a-zç]+))?\s+a\s+(\d{1,2})\s+de\s+([a-zç]+)\s+de\s+(20\d{2})\s*\)",
                clean,
                re.I,
            )
        if m_prev:
            d1 = int(m_prev.group(1))
            m1_name = m_prev.group(2)
            d2 = int(m_prev.group(3))
            m2_name = m_prev.group(4)
            y2 = int(m_prev.group(5))
            m2 = MESES_PT.get(_norm(m2_name), pub_dt.month)
            m1 = MESES_PT.get(_norm(m1_name), m2) if m1_name else m2
            y1 = y2 - 1 if m1 > m2 else y2
            try:
                dt_ini = date(y1, m1, d1)
                dt_fim = date(y2, m2, d2)
                vigente = dt_ini <= now_brt_date <= dt_fim
                return (
                    dt_ini.isoformat(),
                    dt_fim.isoformat(),
                    f"Previsão de Tempo ({dt_ini.strftime('%d/%m/%Y')} a {dt_fim.strftime('%d/%m/%Y')})",
                    vigente,
                )
            except ValueError:
                pass

        # Informativo sem faixa explícita: considera válido por até 7 dias após emissão
        age_days = (now_utc - pub_dt).total_seconds() / 86400.0
        vigente = age_days <= 7.0
        dt_ini = pub_dt.astimezone(BRT).date()
        dt_fim = dt_ini + timedelta(days=7)
        return dt_ini.isoformat(), dt_fim.isoformat(), f"Informativo publicado em {_fmt_date_brt(pub_dt)}", vigente

    # 2. Notas Técnicas
    if tipo == "prognostico_sazonal":
        if "verao" in tl:
            m_yrs = re.findall(r"20\d{2}", titulo)
            y1 = int(m_yrs[0]) if m_yrs else pub_dt.year
            y2 = int(m_yrs[1]) if len(m_yrs) > 1 else y1 + 1
            ini, fim = f"{y1}-12-21", f"{y2}-03-20"
            vigente = now_brt_date.isoformat() <= fim and (now_brt_date >= date(y1, 12, 1))
            return ini, fim, f"Verão {y1}/{y2} (21/12/{y1} a 20/03/{y2})", vigente
        if "primavera" in tl:
            m_y = re.search(r"20\d{2}", titulo)
            y = int(m_y.group(0)) if m_y else pub_dt.year
            ini, fim = f"{y}-09-22", f"{y}-12-21"
            vigente = ini <= now_brt_date.isoformat() <= fim
            return ini, fim, f"Primavera {y} (22/09/{y} a 21/12/{y})", vigente
        if "inverno" in tl:
            m_y = re.search(r"20\d{2}", titulo)
            y = int(m_y.group(0)) if m_y else pub_dt.year
            ini, fim = f"{y}-06-21", f"{y}-09-22"
            vigente = ini <= now_brt_date.isoformat() <= fim
            return ini, fim, f"Inverno {y} (21/06/{y} a 22/09/{y})", vigente
        if "outono" in tl:
            m_y = re.search(r"20\d{2}", titulo)
            y = int(m_y.group(0)) if m_y else pub_dt.year
            ini, fim = f"{y}-03-20", f"{y}-06-21"
            vigente = ini <= now_brt_date.isoformat() <= fim
            return ini, fim, f"Outono {y} (20/03/{y} a 21/06/{y})", vigente

    if tipo == "painel_enos":
        age_days = (now_utc - pub_dt).total_seconds() / 86400.0
        vigente = age_days <= 45.0
        return pub_dt.strftime("%Y-%m-%d"), (pub_dt + timedelta(days=35)).strftime("%Y-%m-%d"), f"Boletim mensal vigente ({_fmt_date_brt(pub_dt)})", vigente

    if tipo == "destaques_mes":
        return None, None, "Balanço de mês encerrado (referência mensal)", False

    age_days = (now_utc - pub_dt).total_seconds() / 86400.0
    vigente = age_days <= 15.0
    return pub_dt.strftime("%Y-%m-%d"), (pub_dt + timedelta(days=10)).strftime("%Y-%m-%d"), f"Nota publicada em {_fmt_date_brt(pub_dt)}", vigente


def _extract_informativo_sudeste_summary(titulo: str, texto: str) -> tuple[str, list[str]]:
    """Extrai resumo fiel da seção '2. Previsão de Tempo' (chuva + temperatura no Sudeste/RJ)."""
    forecast_txt = _extract_informativo_forecast_slice(texto)
    # Remove cabeçalhos repetidos de página dentro do texto corrido
    forecast_txt = re.sub(
        r"\n*\s*\d{1,2}\s*\n+Informativo\s+Meteorol[oó]gico\s+Semanal\s*\n+N[º°o]\s*\d+\s*/\s*20\d{2}\s*\n*",
        " ",
        forecast_txt,
        flags=re.I,
    )

    frases: list[str] = []

    # 2.1 Precipitação -> parágrafo "Na Região Sudeste"
    m_prec_sec = re.search(r"2\.1\s*Precipita[çc][aã]o(.*?)(?:2\.2\s*Temperatura|\Z)", forecast_txt, re.S | re.I)
    if m_prec_sec:
        prec_body = m_prec_sec.group(1)
        m_se_p = re.search(r"(Na\s+Regi[aã]o\s+Sudeste\s*,.*?)(?=Na\s+Regi[aã]o\s+Sul|Figura\s+\d|\Z)", prec_body, re.S | re.I)
        if m_se_p:
            bloco = re.sub(r"\s+", " ", m_se_p.group(1)).strip()
            sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", bloco) if len(s.strip()) > 22]
            frases.extend(sents[:2])

    # 2.2 Temperatura -> parágrafo "Na Região Sudeste"
    m_temp_sec = re.search(r"2\.2\s*Temperatura(.*)", forecast_txt, re.S | re.I)
    if m_temp_sec:
        temp_body = m_temp_sec.group(1)
        m_se_t = re.search(r"(Na\s+Regi[aã]o\s+Sudeste\s*,.*?)(?=Na\s+Regi[aã]o\s+Sul|Figura\s+\d|\Z)", temp_body, re.S | re.I)
        if m_se_t:
            bloco_t = re.sub(r"\s+", " ", m_se_t.group(1)).strip()
            sents_t = [s.strip() for s in re.split(r"(?<=[.!?])\s+", bloco_t) if len(s.strip()) > 20]
            # Prefere frase de temperaturas previstas (máximas/mínimas) em vez de só observada na segunda-feira
            picked_t = next((s for s in sents_t if "previstas" in _norm(s) or "variam entre" in _norm(s)), None)
            if picked_t:
                picked_t = re.sub(r"^(?:E|Já)\s+", "", picked_t).strip()
                if not picked_t.lower().startswith("na região sudeste") and not picked_t.lower().startswith("quanto"):
                    picked_t = f"Em temperatura no Sudeste: {picked_t[0].lower()}{picked_t[1:]}" if picked_t[0].isupper() else f"Em temperatura no Sudeste: {picked_t}"
                frases.append(picked_t)
            elif sents_t:
                frases.append(sents_t[0])

    if frases:
        resumo = " ".join(frases[:3])
        return resumo, frases[:3]

    return _extract_sudeste_summary(titulo, forecast_txt, "informativo_semanal")


def _extract_sudeste_summary(titulo: str, texto: str, tipo: str) -> tuple[str, list[str]]:
    """Extrai resumo fiel do próprio PDF focado no Sudeste/RJ, sem inventar previsão."""
    clean = _clean_pdf_text(texto)
    # 1. Se tiver seção explícita "Região Sudeste" (ex.: Prognóstico Climático)
    m_se = re.search(r"Região\s+Sudeste\s*\n+(.*?)(?:\n+\s*Região\s+Sul|\n+\s*Figura\s+\d|\n+\s*PERSPECTIVAS)", clean, re.S | re.I)
    if m_se:
        bloco = re.sub(r"\s+", " ", m_se.group(1)).strip()
        m_temp = re.search(r"(Quanto à temperatura,.*?anomalias positivas de até [^.]+\.)", clean, re.S | re.I)
        if m_temp and "temperatura" not in bloco.lower():
            bloco = bloco + " " + re.sub(r"\s+", " ", m_temp.group(1)).strip()
        bloco = re.sub(r"\s*\(Figura\s*\d+[a-z]?\)", "", bloco, flags=re.I)
        bloco = re.sub(r"\s+", " ", bloco).strip()
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", bloco) if len(s.strip()) > 20]
        resumo = " ".join(sents[:3])
        return resumo, sents[:3]

    # 2. Para Destaques Meteorológicos do Mês: extrai o trecho sobre Região Sudeste / Rio de Janeiro
    m_dest = re.search(r"(Na Região Sudeste,.*?)(?:\n\n|\Z)", clean, re.S | re.I)
    if m_dest:
        bloco = re.sub(r"\s+", " ", m_dest.group(1)).strip()
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", bloco) if len(s.strip()) > 20]
        resumo = " ".join(sents[:2])
        return resumo[:480], sents[:2]

    # 3. Para Painel El Niño / notas gerais: busca sentenças com Niño 3.4 / Sudeste / El Niño / La Niña
    sents_all = [s.strip() for s in re.split(r"(?<=[.!?])\s+", re.sub(r"\s+", " ", clean)) if 35 < len(s.strip()) < 340]
    picked = []
    for s in sents_all:
        sl = _norm(s)
        if any(k in sl for k in ["nino 3.4", "el nino", "la nina", "sudeste", "rio de janeiro", "zcas", "onda de calor"]):
            if not any(bad in sl for bad in ["figura ", "fonte:", "sumario", "expediente", "pagina"]):
                picked.append(s)
        if len(picked) >= 3:
            break
    if picked:
        return " ".join(picked[:2])[:520], picked[:3]

    fallback = f"Documento oficial publicado pelo INMET: {titulo}. Consulte o PDF oficial completo para detalhes."
    return fallback, [fallback]


def _title_tokens(titulo: str) -> set[str]:
    toks = re.findall(r"[a-z]{3,}", _norm(titulo))
    return {t for t in toks if t not in TITLE_STOPWORDS}


def _parse_iso_date(s: str | None) -> date | None:
    if not s:
        return None
    try:
        return date.fromisoformat(s[:10])
    except Exception:
        return None


def _is_same_episode_pair(nota: dict, info: dict) -> tuple[bool, str]:
    """
    Detecta quando uma Nota Técnica e um Informativo tratam do mesmo episódio e período.
    Evita falso positivo entre horizontes distintos (ex.: Informativo Semanal de 7 dias vs
    Prognóstico Sazonal de Verão de 90 dias ou Destaques de mês encerrado).
    """
    t_nota = nota.get("tipo") or ""
    t_info = info.get("tipo") or ""

    # Nunca mescla informativo semanal rotineiro com prognóstico sazonal (90d), ENOS mensal ou balanço de mês encerrado
    if t_info == "informativo_semanal" and t_nota in ("prognostico_sazonal", "painel_enos", "destaques_mes", "balanco_local"):
        return False, ""

    # Checa proximidade temporal (publicação <= 5 dias ou sobreposição real de janelas de horizonte compatível)
    try:
        p1 = datetime.fromisoformat((nota.get("publicado_em_utc") or "").replace("Z", "+00:00"))
        p2 = datetime.fromisoformat((info.get("publicado_em_utc") or "").replace("Z", "+00:00"))
        pub_diff_days = abs((p1 - p2).total_seconds()) / 86400.0
    except Exception:
        pub_diff_days = 999.0

    d1a, d1b = _parse_iso_date(nota.get("validade_inicio")), _parse_iso_date(nota.get("validade_fim"))
    d2a, d2b = _parse_iso_date(info.get("validade_inicio")), _parse_iso_date(info.get("validade_fim"))
    window_overlap = False
    if d1a and d1b and d2a and d2b:
        dur1 = max(1, (d1b - d1a).days)
        dur2 = max(1, (d2b - d2a).days)
        if max(dur1, dur2) / min(dur1, dur2) <= 3.0:
            window_overlap = (d1a <= d2b) and (d2a <= d1b)

    if pub_diff_days > 5.0 and not window_overlap:
        return False, ""

    # Similaridade de título
    tok1 = _title_tokens(nota.get("titulo") or "")
    tok2 = _title_tokens(info.get("titulo") or "")
    jaccard = (len(tok1 & tok2) / len(tok1 | tok2)) if (tok1 and tok2) else 0.0
    if jaccard >= 0.50:
        return True, f"Mesmo episódio/título (similaridade {jaccard:.0%}) e período coincidente"

    # Mesmo alerta especial + sistema em comum (ex.: Onda de Calor, ZCAS, Ciclone, Frente Fria)
    s1 = set(nota.get("sistemas") or [])
    s2 = set(info.get("sistemas") or [])
    episodio_keys = {"Onda de Calor", "ZCAS", "Ciclone", "Frente Fria", "Chuva Intensa"}
    common_ep = (s1 & s2) & episodio_keys
    if t_nota == "alerta_especial" and t_info == "alerta_especial" and common_ep:
        return True, f"Mesmo episódio ({', '.join(sorted(common_ep))}) no mesmo período"

    # Ambos sobre ENOS no mesmo mês/semana
    if t_nota == "painel_enos" and t_info == "painel_enos" and pub_diff_days <= 5.0:
        return True, "Mesmo boletim/comunicado ENOS no mesmo período"

    return False, ""


def _make_link_entry(item: dict) -> dict:
    return {
        "tipo_editorial": item.get("tipo_editorial") or "nota_tecnica",
        "tipo_editorial_label": item.get("tipo_editorial_label") or ("Informativo" if item.get("tipo_editorial") == "informativo" else "Nota Técnica"),
        "titulo": item.get("titulo") or "",
        "url_pdf": item.get("url_pdf") or "",
        "publicado_data_brt": item.get("publicado_data_brt") or "",
    }


def deduplicar_itens_editoriais(notas: list[dict], informativos: list[dict]) -> tuple[list[dict], list[dict]]:
    """
    Unifica notas técnicas e informativos na mesma lista editorial.
    Quando um par (nota + informativo) trata do mesmo episódio e período, gera um único item
    com o resumo mais completo e ambos os links oficiais.
    """
    used_info_ids: set[str] = set()
    pares_mesclados: list[dict] = []
    unified: list[dict] = []

    for n in notas:
        matched_info = None
        matched_reason = ""
        for inf in informativos:
            if inf["id"] in used_info_ids:
                continue
            ok, reason = _is_same_episode_pair(n, inf)
            if ok:
                matched_info = inf
                matched_reason = reason
                break

        if matched_info is not None:
            used_info_ids.add(matched_info["id"])
            # Mantém o resumo mais completo (priorizando Nota Técnica em empate)
            nota_res = n.get("resumo_regiao") or ""
            info_res = matched_info.get("resumo_regiao") or ""
            primary, secondary = (n, matched_info) if len(nota_res) >= len(info_res) * 0.85 else (matched_info, n)

            merged = dict(primary)
            merged["relevancia_ro"] = (
                "rj_direto"
                if "rj_direto" in (n.get("relevancia_ro"), matched_info.get("relevancia_ro"))
                else ("sudeste" if "sudeste" in (n.get("relevancia_ro"), matched_info.get("relevancia_ro")) else primary.get("relevancia_ro"))
            )
            merged["vigente"] = bool(n.get("vigente") or matched_info.get("vigente"))
            if merged["relevancia_ro"] == "outra_regiao_ou_geral":
                merged["vigente"] = False
            merged["sistemas"] = list(dict.fromkeys((primary.get("sistemas") or []) + (secondary.get("sistemas") or [])))
            merged["regioes_citadas"] = list(dict.fromkeys((primary.get("regioes_citadas") or []) + (secondary.get("regioes_citadas") or [])))
            merged["links_oficiais"] = [_make_link_entry(primary), _make_link_entry(secondary)]
            merged["deduplicacao"] = {
                "ativo": True,
                "motivo": matched_reason,
                "par_id": secondary["id"],
                "par_tipo_editorial": secondary.get("tipo_editorial"),
                "par_tipo_editorial_label": secondary.get("tipo_editorial_label"),
                "par_titulo": secondary.get("titulo"),
                "par_url_pdf": secondary.get("url_pdf"),
                "par_publicado_data_brt": secondary.get("publicado_data_brt"),
            }
            pares_mesclados.append({
                "principal_id": merged["id"],
                "principal_titulo": merged["titulo"],
                "principal_tipo": merged["tipo_editorial"],
                "secundario_id": secondary["id"],
                "secundario_titulo": secondary["titulo"],
                "secundario_tipo": secondary["tipo_editorial"],
                "motivo": matched_reason,
            })
            unified.append(merged)
        else:
            item = dict(n)
            item["links_oficiais"] = [_make_link_entry(n)]
            item["deduplicacao"] = None
            unified.append(item)

    for inf in informativos:
        if inf["id"] in used_info_ids:
            continue
        item = dict(inf)
        item["links_oficiais"] = [_make_link_entry(inf)]
        item["deduplicacao"] = None
        unified.append(item)

    unified.sort(key=lambda x: x.get("publicado_em_utc") or "", reverse=True)
    return unified, pares_mesclados


def _extract_enos_panel(notas: list[dict], raw_texts: dict[str, str]) -> dict:
    """Extrai dados oficiais de El Niño / La Niña das notas técnicas mais recentes (sem inventar números)."""
    prog = next((n for n in notas if n.get("tipo") == "prognostico_sazonal" and n.get("vigente")), None)
    painel = next((n for n in notas if n.get("tipo") == "painel_enos"), None)

    src_note = prog or painel
    if not src_note:
        return {"disponivel": False}

    txt_prog = _clean_pdf_text(raw_texts.get(prog["id"], "")) if prog else ""
    txt_painel = _clean_pdf_text(raw_texts.get(painel["id"], "")) if painel else ""
    combined = (txt_prog + "\n" + txt_painel).strip()
    low = _norm(combined)

    if "el nino" in low and ("fase positiva" in low or "aquecimento" in low or "intensidade forte" in low or "condicoes de el nino" in low):
        fase = "El Niño"
    elif "la nina" in low and ("resfriamento" in low or "condicoes de la nina" in low):
        fase = "La Niña"
    elif "neutralidade" in low:
        fase = "Neutralidade"
    else:
        s_joined = _norm(" ".join(src_note.get("sistemas") or []) + " " + src_note.get("titulo", "") + " " + src_note.get("resumo_regiao", ""))
        if "el nino" in s_joined:
            fase = "El Niño"
        elif "la nina" in s_joined:
            fase = "La Niña"
        else:
            fase = "Neutralidade"

    anomalia = None
    m_an = re.search(r"(?:anomalia|tsm)[^.\n]{0,100}?atingiu[^.\n]{0,50}?([+-]?\d+[,\.]\d+)\s*°?\s*c", combined, re.I | re.S)
    if m_an:
        v = m_an.group(1).replace(".", ",")
        anomalia = f"+{v} °C" if not v.startswith(("+", "-")) else f"{v} °C"

    tendencia = None
    m_ch = re.search(r"(\d+%)\s+de\s+chance\s+de\s+atingir\s+intensidade\s+muito\s+forte", combined, re.I)
    if m_ch:
        tendencia = f"intensidade forte (1,5 °C a 2,0 °C) com {m_ch.group(1)} de chance de intensidade muito forte (> 2,0 °C) no próximo trimestre (RONI/NOAA-INMET)"
    elif "forte" in low and "muito forte" in low:
        tendencia = "Intensidade forte a muito forte (tendência climática para o próximo trimestre)"

    chuva_se = None
    temp_se = None
    if prog:
        m_ch = re.search(r"(Na Região Sudeste,\s*a previsão indica[^.]+\.)", txt_prog, re.I)
        if m_ch:
            chuva_se = re.sub(r"\s*\(Figura\s*\d+[a-z]?\)", "", re.sub(r"\s+", " ", m_ch.group(1))).strip()
        m_tp = re.search(r"(Quanto à temperatura,\s*a previsão indica[^.]+\.)", txt_prog, re.I)
        if m_tp:
            temp_se = re.sub(r"\s+", " ", m_tp.group(1)).strip()

    return {
        "disponivel": True,
        "fase": fase,
        "anomalia_nino34": anomalia,
        "intensidade_tendencia": tendencia,
        "tendencia_sudeste_chuva": chuva_se,
        "tendencia_sudeste_temp": temp_se,
        "fonte_nota_id": src_note["id"],
        "fonte_nota_titulo": src_note["titulo"],
        "fonte_nota_data_brt": src_note["publicado_em_brt"],
        "fonte_nota_data_curta": src_note["publicado_data_brt"],
        "fonte_nota_url": src_note["url_pdf"],
        "boletim_painel_titulo": painel["titulo"] if painel else None,
        "boletim_painel_data_curta": painel["publicado_data_brt"] if painel else None,
        "boletim_painel_url": painel["url_pdf"] if painel else None,
        "nota_metodologica": "Tendência climática sazonal (ENOS / INMET-INPE-FUNCEME), não previsão determinística do dia.",
    }


def _build_portal_cross_check(destaque: dict | None) -> dict:
    """Cruza o comunicado editorial vigente (nota ou informativo) com avisos INMET, carta sinótica e VIME."""
    if not destaque:
        return {"disponivel": False, "texto": None}

    avisos_ro = []
    try:
        raw_av = json.loads((DATA_DIR / "inmet_avisos.json").read_text(encoding="utf-8"))
        for a in (raw_av if isinstance(raw_av, list) else []):
            if isinstance(a, dict) and a.get("eh_direto_ostras"):
                avisos_ro.append(f"{a.get('descricao') or a.get('evento') or 'Aviso'} ({a.get('severidade') or a.get('cor_nome') or ''})".strip())
    except Exception:
        pass

    carta_resumo = None
    try:
        mar = json.loads((DATA_DIR / "marinha_avisos.json").read_text(encoding="utf-8"))
        carta_resumo = (mar.get("cartas_sinoticas_resumo") or {}).get("resumo_sinotico")
    except Exception:
        pass

    vime_chuva_hoje = None
    try:
        bm = json.loads((DATA_DIR / "boletim_metadata.json").read_text(encoding="utf-8"))
        prevs = ((bm.get("analise_precipitacao_multifonte") or {}).get("previsto_por_dia") or [])
        if prevs:
            vime_chuva_hoje = prevs[0].get("chuva_media_modelos_mm")
    except Exception:
        pass

    doc_nome = "no informativo" if destaque.get("tipo_editorial") == "informativo" else "na nota técnica"
    partes = []
    avisos_ro = list(dict.fromkeys(avisos_ro))
    if avisos_ro:
        sistemas_txt = ", ".join(destaque.get("sistemas") or [destaque.get("tema", "")])
        partes.append(
            f"Há aviso(s) vigente(s) do INMET para Rio das Ostras ({'; '.join(avisos_ro[:2])}), coerente(s) com o padrão descrito {doc_nome} ({sistemas_txt})."
        )
    else:
        partes.append("No momento não há aviso severo ativo do INMET diretamente sobre Rio das Ostras.")

    if vime_chuva_hoje is not None:
        ref_txt = "junto do informativo semanal" if destaque.get("tipo_editorial") == "informativo" else "junto da tendência sazonal da nota"
        partes.append(f"O consenso VIME/modelos do portal indica cerca de {float(vime_chuva_hoje):.1f} mm para hoje, reforçando a necessidade de acompanhar a previsão diária {ref_txt}.")

    if carta_resumo:
        partes.append(f"Na carta sinótica atual: {str(carta_resumo)[:170].rstrip('.')}.")

    return {
        "disponivel": True,
        "avisos_inmet_ativos_ro": avisos_ro,
        "chuva_consenso_hoje_mm": vime_chuva_hoje,
        "texto": " ".join(partes),
    }


def _parse_portal_year_listing(html: str, cur_year: int) -> list[dict]:
    """Extrai a lista de PDFs das abas anuais (#d2026, #d2025, ...) das páginas editoriais do INMET."""
    candidate_years = [cur_year + 1, cur_year, cur_year - 1]
    raw_entries: list[dict] = []

    for yr in candidate_years:
        m = re.search(rf'<div[^>]+id="d{yr}"[^>]*>(.*?)</div>\s*(?:<div class="tab-pane"|</div>)', html, re.S)
        if not m:
            continue
        pane = m.group(1)
        tokens = re.findall(
            r'<p[^>]*>(.*?)</p>|<a[^>]+onclick="[^"]*pdfcall\(\'([^\']+)\'\)[^"]*"[^>]*>(.*?)</a>',
            pane,
            re.S | re.I,
        )
        cur_mes = ""
        for mes_raw, pdf_url, title_raw in tokens:
            if mes_raw:
                cur_mes = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", mes_raw)).strip()
            elif pdf_url:
                titulo = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", title_raw)).strip()
                raw_entries.append({
                    "ano": yr,
                    "mes": cur_mes.capitalize() if cur_mes else "",
                    "titulo": titulo,
                    "url_pdf": pdf_url.strip(),
                })
    return raw_entries


def _collect_single_editorial_source(
    *,
    portal_url: str,
    tipo_editorial: str,
    max_parse: int,
    fresh_download_top: int,
    prev_by_url: dict[str, dict],
    now_utc: datetime,
    allow_proxy: bool,
) -> tuple[list[dict], dict[str, str], dict, list[str]]:
    """Coleta uma fonte editorial do INMET (/notasTecnicas ou /informativos) reutilizando a mesma lógica."""
    label_editorial = "Informativo" if tipo_editorial == "informativo" else "Nota Técnica"
    raw_texts: dict[str, str] = {}
    erros: list[str] = []
    rotas: set[str] = set()

    try:
        html_raw, _, route_html = fetch_bytes(portal_url, allow_proxy=allow_proxy, timeout=22)
        rotas.add(route_html)
        html = html_raw.decode("utf-8", errors="replace")
    except Exception as exc:
        err = f"Falha ao acessar {portal_url}: {exc}"
        cached = [v for v in prev_by_url.values() if (v.get("tipo_editorial") or "nota_tecnica") == tipo_editorial]
        meta = {
            "status": "degraded_cache" if cached else "error",
            "rota": None,
            "erro": err,
            "total_ano_atual_portal": 0,
            "total_coletados": len(cached),
        }
        return cached, raw_texts, meta, [err]

    raw_entries = _parse_portal_year_listing(html, now_utc.year)
    if not raw_entries:
        err = f"Nenhum item encontrado no HTML de {portal_url}"
        cached = [v for v in prev_by_url.values() if (v.get("tipo_editorial") or "nota_tecnica") == tipo_editorial]
        meta = {
            "status": "degraded_cache" if cached else "error",
            "rota": "proxy" if "proxy" in rotas else "direto",
            "erro": err,
            "total_ano_atual_portal": 0,
            "total_coletados": len(cached),
        }
        return cached, raw_texts, meta, [err]

    parsed: list[dict] = []
    for idx, entry in enumerate(raw_entries[:max_parse]):
        url = entry["url_pdf"]
        nid = hashlib.sha1(url.encode("utf-8")).hexdigest()[:10]
        titulo = entry["titulo"]

        pdf_text = ""
        pub_dt: datetime | None = None
        pages_cnt = 0

        if idx < fresh_download_top or url not in prev_by_url:
            try:
                pdf_bytes, hdrs, r_pdf = fetch_bytes(url, allow_proxy=allow_proxy, timeout=25)
                rotas.add(r_pdf)
                pub_dt = _parse_last_modified(hdrs)
                reader = PdfReader(io.BytesIO(pdf_bytes))
                pages_cnt = len(reader.pages)
                pdf_text = "\n\n".join((p.extract_text() or "") for p in reader.pages[:12])
                raw_texts[nid] = pdf_text
            except Exception as exc:
                erros.append(f"{label_editorial} {titulo[:40]}: {exc}")
                if url in prev_by_url:
                    c_item = dict(prev_by_url[url])
                    c_item["tipo_editorial"] = tipo_editorial
                    c_item["tipo_editorial_label"] = label_editorial
                    parsed.append(c_item)
                    continue
        else:
            c_item = dict(prev_by_url[url])
            c_item["tipo_editorial"] = tipo_editorial
            c_item["tipo_editorial_label"] = label_editorial
            parsed.append(c_item)
            continue

        if pub_dt is None:
            m_num = MESES_PT.get(_norm(entry["mes"]), 1)
            pub_dt = datetime(entry["ano"], m_num, 15, 15, 0, tzinfo=timezone.utc)

        tipo, tema, sistemas = _detect_tema_e_sistemas(titulo, pdf_text, tipo_editorial)
        relevancia, regioes = _classify_relevance(titulo, pdf_text, tipo, tipo_editorial)
        val_ini, val_fim, val_label, vigente = _infer_validity(titulo, pdf_text, tipo, pub_dt, now_utc, tipo_editorial)
        if tipo_editorial == "informativo":
            resumo_reg, frases_curtas = _extract_informativo_sudeste_summary(titulo, pdf_text)
        else:
            resumo_reg, frases_curtas = _extract_sudeste_summary(titulo, pdf_text, tipo)

        if relevancia == "outra_regiao_ou_geral":
            vigente = False

        parsed.append({
            "id": nid,
            "tipo_editorial": tipo_editorial,
            "tipo_editorial_label": label_editorial,
            "titulo": titulo,
            "tipo": tipo,
            "tema": tema,
            "sistemas": sistemas,
            "ano_listado": entry["ano"],
            "mes_listado": entry["mes"],
            "publicado_em_utc": _fmt_utc(pub_dt),
            "publicado_em_brt": _fmt_brt(pub_dt),
            "publicado_data_brt": _fmt_date_brt(pub_dt),
            "validade_inicio": val_ini,
            "validade_fim": val_fim,
            "validade_label": val_label,
            "vigente": vigente,
            "relevancia_ro": relevancia,
            "regioes_citadas": regioes,
            "paginas": pages_cnt,
            "url_pdf": url,
            "resumo_regiao": resumo_reg,
            "frases_curtas_card": frases_curtas,
        })

    meta = {
        "status": "ok",
        "rota": "proxy" if "proxy" in rotas else "direto",
        "erro": "; ".join(erros) if erros else None,
        "total_ano_atual_portal": sum(1 for e in raw_entries if e["ano"] == now_utc.year),
        "total_coletados": len(parsed),
    }
    return parsed, raw_texts, meta, erros


def _degrade_cache(err_msg: str, now_utc: datetime) -> dict:
    old = {}
    if OUT_JSON.exists():
        try:
            old = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except Exception:
            old = {}

    old["atualizado_em_utc"] = _fmt_utc(now_utc)
    old["atualizado_em_brt"] = _fmt_brt(now_utc)
    old["status_coleta"] = "degraded_cache" if old.get("notas_recentes") else "error"
    old["desatualizado"] = True
    old["erro_coleta"] = err_msg
    if old.get("ultima_coleta_sucesso_utc"):
        try:
            dt = datetime.fromisoformat(old["ultima_coleta_sucesso_utc"].replace("Z", "+00:00"))
            old["idade_horas"] = round(max(0.0, (now_utc - dt).total_seconds() / 3600.0), 1)
        except Exception:
            pass
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(old, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return old


def collect_notas_tecnicas(
    *,
    allow_proxy: bool = True,
    simulate_failure: bool = False,
    simulate_no_relevant: bool = False,
) -> dict:
    now_utc = datetime.now(timezone.utc)
    if simulate_failure:
        return _degrade_cache("Falha simulada (--simulate-failure) para teste de resiliência", now_utc)

    # Carrega cache anterior para evitar re-download de PDFs inalterados (usando mesmo URL)
    prev_by_url: dict[str, dict] = {}
    prev_enos: dict = {}
    if OUT_JSON.exists():
        try:
            prev = json.loads(OUT_JSON.read_text(encoding="utf-8"))
            if isinstance(prev.get("painel_enos"), dict):
                prev_enos = prev["painel_enos"]
            for n in prev.get("notas_recentes") or []:
                if isinstance(n, dict) and n.get("url_pdf"):
                    prev_by_url[n["url_pdf"]] = n
        except Exception:
            pass

    # 1. Coleta Notas Técnicas (/notasTecnicas)
    notas_parsed, raw_texts_notas, meta_notas, errs_notas = _collect_single_editorial_source(
        portal_url=PORTAL_URL,
        tipo_editorial="nota_tecnica",
        max_parse=MAX_NOTES_PARSE,
        fresh_download_top=6,
        prev_by_url=prev_by_url,
        now_utc=now_utc,
        allow_proxy=allow_proxy,
    )

    # 2. Coleta Informativos (/informativos)
    infos_parsed, raw_texts_infos, meta_infos, errs_infos = _collect_single_editorial_source(
        portal_url=PORTAL_INFORMATIVOS_URL,
        tipo_editorial="informativo",
        max_parse=MAX_INFORMATIVOS_PARSE,
        fresh_download_top=3,
        prev_by_url=prev_by_url,
        now_utc=now_utc,
        allow_proxy=allow_proxy,
    )

    # Se ambas as fontes falharam completamente, degrada o cache preservando os últimos itens bons
    if meta_notas["status"] != "ok" and meta_infos["status"] != "ok":
        return _degrade_cache("; ".join(errs_notas + errs_infos) or "Falha nas duas fontes editoriais do INMET", now_utc)

    raw_texts = {**raw_texts_infos, **raw_texts_notas}

    # 3. Deduplicação editorial entre Notas Técnicas e Informativos
    unified_items, pares_mesclados = deduplicar_itens_editoriais(notas_parsed, infos_parsed)

    if simulate_no_relevant:
        for item in unified_items:
            item["vigente"] = False

    # 4. Seleciona o item editorial vigente mais relevante para RJ / Sudeste (nota ou informativo)
    vigentes_relevantes = [
        item for item in unified_items
        if item.get("vigente") and item.get("relevancia_ro") in ("rj_direto", "sudeste")
    ]
    vigentes_relevantes.sort(
        key=lambda item: (
            1 if item.get("tipo") == "alerta_especial" else 0,
            item.get("publicado_em_utc") or "",
            1 if item.get("relevancia_ro") == "rj_direto" else 0,
            1 if item.get("tipo_editorial") == "nota_tecnica" else 0,
        ),
        reverse=True,
    )
    destaque_vigente = vigentes_relevantes[0] if vigentes_relevantes else None

    # Informativo vigente mais recente (quando distinto do destaque principal, para referência rápida no site)
    informativo_vigente = next(
        (
            item for item in vigentes_relevantes
            if item.get("tipo_editorial") == "informativo"
            and (not destaque_vigente or item["id"] != destaque_vigente["id"])
        ),
        None,
    )

    painel_enos = _extract_enos_panel(notas_parsed, raw_texts)
    # Se os PDFs vieram do cache (sem raw_texts novo) e a extração voltou Indefinida/sem anomalia, preserva o painel_enos válido anterior
    if (not painel_enos.get("disponivel") or painel_enos.get("fase") == "Indefinida" or not painel_enos.get("anomalia_nino34")) and prev_enos.get("disponivel") and prev_enos.get("fase") not in (None, "", "Indefinida"):
        painel_enos = prev_enos
    destaque_mensal = next((n for n in notas_parsed if n.get("tipo") == "destaques_mes"), None)
    cruzamento = _build_portal_cross_check(destaque_vigente)

    latest_pub_utc = max((n.get("publicado_em_utc") or "" for n in unified_items), default=_fmt_utc(now_utc))
    all_errs = errs_notas + errs_infos
    rotas_used = {r for r in (meta_notas.get("rota"), meta_infos.get("rota")) if r}
    overall_status = "ok" if (meta_notas["status"] == "ok" and meta_infos["status"] == "ok") else "partial_cache"

    payload = {
        "schema_version": 2,
        "fonte": "INMET — Notas Técnicas e Informativos Oficiais (portal.inmet.gov.br)",
        "portal_url": PORTAL_URL,
        "portal_informativos_url": PORTAL_INFORMATIVOS_URL,
        "atualizado_em_utc": _fmt_utc(now_utc),
        "atualizado_em_brt": _fmt_brt(now_utc),
        "ultima_coleta_sucesso_utc": _fmt_utc(now_utc),
        "ultima_publicacao_utc": latest_pub_utc,
        "idade_horas": 0.0,
        "status_coleta": overall_status,
        "desatualizado": overall_status != "ok",
        "rota_usada": "proxy" if "proxy" in rotas_used else "direto",
        "erro_coleta": "; ".join(all_errs) if all_errs else None,
        "status_fontes_editorial": {
            "notas_tecnicas": meta_notas,
            "informativos": meta_infos,
        },
        "total_notas_2026_portal": meta_notas.get("total_ano_atual_portal", 0),
        "total_notas_coletadas": len(notas_parsed),
        "total_informativos_2026_portal": meta_infos.get("total_ano_atual_portal", 0),
        "total_informativos_coletados": len(infos_parsed),
        "total_itens_editoriais": len(unified_items),
        "deduplicacao_resumo": {
            "total_pares_mesclados": len(pares_mesclados),
            "pares": pares_mesclados,
        },
        "nota_destaque_vigente": destaque_vigente,
        "destaque_editorial_vigente": destaque_vigente,
        "informativo_vigente": informativo_vigente,
        "cruzamento_portal": cruzamento,
        "painel_enos": painel_enos,
        "destaque_mensal_inmet": destaque_mensal,
        "notas_recentes": unified_items,
    }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor editorial unificado do INMET (Notas Técnicas + Informativos)")
    parser.add_argument("--no-proxy", action="store_true", help="Desabilita fallback via INEA_PROXY_URL")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha de coleta para teste")
    parser.add_argument("--simulate-no-relevant", action="store_true", help="Simula período sem item editorial vigente relevante")
    args = parser.parse_args()

    res = collect_notas_tecnicas(
        allow_proxy=not args.no_proxy,
        simulate_failure=args.simulate_failure,
        simulate_no_relevant=args.simulate_no_relevant,
    )
    dest = res.get("nota_destaque_vigente") or {}
    info_v = res.get("informativo_vigente") or {}
    enos = res.get("painel_enos") or {}
    dedup = (res.get("deduplicacao_resumo") or {}).get("total_pares_mesclados", 0)
    print(
        f"[INMET EDITORIAL] status={res.get('status_coleta')} rota={res.get('rota_usada')} "
        f"notas={res.get('total_notas_coletadas')} informativos={res.get('total_informativos_coletados')} "
        f"unificados={res.get('total_itens_editoriais')} dedup={dedup} "
        f"destaque=[{dest.get('tipo_editorial_label') or '-'}] '{dest.get('titulo') or 'Nenhum vigente'}' "
        f"relevancia={dest.get('relevancia_ro')} info_vigente='{info_v.get('titulo') or '-'}' "
        f"enos={enos.get('fase')}({enos.get('anomalia_nino34')})"
    )
    if res.get("erro_coleta"):
        print(f"[INMET EDITORIAL] avisos: {res['erro_coleta']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
