"""
Coletor das Notas Técnicas do INMET (https://portal.inmet.gov.br/notasTecnicas)
com classificação de relevância para Rio das Ostras / RJ / Sudeste, extração fiel
de resumos dos PDFs oficiais (pypdf), painel ENOS (El Niño / La Niña) e cruzamento
com os avisos, carta sinótica e previsão vigentes do portal.

Estrutura real descoberta na página portal.inmet.gov.br/notasTecnicas:
- As notas são publicadas como arquivos PDF em abas por ano (#d2026, #d2025, ...),
  agrupadas por mês (<p>dezembro</p>) com chamadas:
  onclick="javascript:pdfcall('https://portal.inmet.gov.br/uploads/notastecnicas/<arquivo>.pdf');"
- Categorias publicadas periodicamente pelo INMET:
  * Prognósticos Climáticos Sazonais (Verão, Outono, Inverno, Primavera — Nota Conjunta INMET/INPE)
  * Painel El Niño / La Niña (boletins mensais + notas técnicas conjuntas ENOS)
  * Destaques Meteorológicos do Mês (balanço mensal oficial do mês recém-fechado)
  * Notas especiais (ondas de calor, ZCAS, frentes frias, ciclones, balanços de capitais)

Regras operacionais:
- Classifica relevância para Rio das Ostras:
  * "rj_direto": cita Rio das Ostras, Baixadas Litorâneas, Região dos Lagos ou Rio de Janeiro/RJ
  * "sudeste": cita Região Sudeste / Sudeste ou nota climática nacional com seção Sudeste
  * "outra_regiao_ou_geral": balanços específicos de outras capitais/regiões -> NÃO vira destaque local
- Nunca acrescenta previsão que a nota não faz nem transforma tendência climática em certeza.
- Suporta rota direta -> fallback via INEA_PROXY_URL (sem expor token em log).
- Em falha, preserva a última nota boa com data visível e desatualizado=True sem quebrar nada.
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
from datetime import datetime, timedelta, timezone
from pathlib import Path

from pypdf import PdfReader

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUT_JSON = DATA_DIR / "inmet_notas_tecnicas.json"

PORTAL_URL = "https://portal.inmet.gov.br/notasTecnicas"
BRT = timezone(timedelta(hours=-3))
MAX_NOTES_PARSE = 12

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
    # Corrige quebras comuns de kerning em PDFs do INMET
    for bad, good in [
        ("an omalia", "anomalia"), ("v indo", "vindo"), ("precipit ações", "precipitações"),
        ("acumu lado", "acumulado"), ("muito for te", "muito forte"), ("int ensificar", "intensificar"),
        ("temp eraturas", "temperaturas"), ("ºC", "°C"), ("℃", "°C"),
    ]:
        txt = txt.replace(bad, good)
    txt = re.sub(r"\s*\([^)]*Figura\s*\d+[^)]*\)", "", txt, flags=re.I)
    txt = re.sub(r"[ \t]+", " ", txt)
    txt = re.sub(r"\n{3,}", "\n\n", txt)
    return txt.strip()


def _detect_tema_e_sistemas(titulo: str, texto: str) -> tuple[str, str, list[str]]:
    tl = _norm(titulo)
    xl = _norm(texto)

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
        ("Chuva Intensa", ["chuva intensa", "chuvas intensas", "volumes expressivos"]),
        ("Cavado / Baixa Pressão", ["cavado", "baixa pressao"]),
        ("Ciclone", ["ciclone"]),
    ]
    for label, kws in checks:
        if any(k in xl or k in tl for k in kws):
            sistemas.append(label)

    return tipo, tema, sistemas


def _classify_relevance(titulo: str, texto: str, tipo: str) -> tuple[str, list[str]]:
    tl = _norm(titulo)
    xl = _norm(texto)

    # Balanços específicos de outras capitais fora do RJ/Sudeste nunca viram destaque local
    outras_capitais = ["maceio", "salvador", "natal", "curitiba", "florianopolis", "porto alegre", "recife", "fortaleza", "manaus", "belem", "goiania", "cuiaba"]
    if tipo == "balanco_local" and any(c in tl for c in outras_capitais):
        return "outra_regiao_ou_geral", ["Outra região / capital fora do RJ"]

    regioes = []
    for label, kws in [
        ("Rio das Ostras / Baixadas Litorâneas", ["rio das ostras", "baixadas litoraneas", "regiao dos lagos", "macae", "cabo frio"]),
        ("Rio de Janeiro (RJ)", ["rio de janeiro", "(rj)"]),
        ("Região Sudeste", ["regiao sudeste", "sudeste"]),
        ("Região Sul", ["regiao sul"]),
        ("Região Centro-Oeste", ["centro-oeste", "centro oeste"]),
        ("Região Nordeste", ["nordeste"]),
        ("Região Norte", ["regiao norte"]),
    ]:
        if any(k in xl or k in tl for k in kws):
            regioes.append(label)

    if any(k in xl or k in tl for k in ["rio das ostras", "baixadas litoraneas", "regiao dos lagos", "rio de janeiro", "(rj)"]):
        return "rj_direto", regioes or ["Rio de Janeiro (RJ)"]
    if "sudeste" in xl or "sudeste" in tl or tipo in ("prognostico_sazonal", "painel_enos"):
        return "sudeste", regioes or ["Região Sudeste", "Brasil"]
    return "outra_regiao_ou_geral", regioes or ["Outras regiões do Brasil"]


def _infer_validity(titulo: str, texto: str, tipo: str, pub_dt: datetime, now_utc: datetime) -> tuple[str | None, str | None, str, bool]:
    tl = _norm(titulo)
    xl = _norm(texto)
    now_brt = now_utc.astimezone(BRT)

    if tipo == "prognostico_sazonal":
        if "verao" in tl:
            m_yrs = re.findall(r"20\d{2}", titulo)
            y1 = int(m_yrs[0]) if m_yrs else pub_dt.year
            y2 = int(m_yrs[1]) if len(m_yrs) > 1 else y1 + 1
            ini, fim = f"{y1}-12-21", f"{y2}-03-20"
            vigente = now_brt.date().isoformat() <= fim and (now_brt.date() >= datetime(y1, 12, 1).date())
            return ini, fim, f"Verão {y1}/{y2} (21/12/{y1} a 20/03/{y2})", vigente
        if "primavera" in tl:
            m_y = re.search(r"20\d{2}", titulo)
            y = int(m_y.group(0)) if m_y else pub_dt.year
            ini, fim = f"{y}-09-22", f"{y}-12-21"
            vigente = ini <= now_brt.date().isoformat() <= fim
            return ini, fim, f"Primavera {y} (22/09/{y} a 21/12/{y})", vigente
        if "inverno" in tl:
            m_y = re.search(r"20\d{2}", titulo)
            y = int(m_y.group(0)) if m_y else pub_dt.year
            ini, fim = f"{y}-06-21", f"{y}-09-22"
            vigente = ini <= now_brt.date().isoformat() <= fim
            return ini, fim, f"Inverno {y} (21/06/{y} a 22/09/{y})", vigente
        if "outono" in tl:
            m_y = re.search(r"20\d{2}", titulo)
            y = int(m_y.group(0)) if m_y else pub_dt.year
            ini, fim = f"{y}-03-20", f"{y}-06-21"
            vigente = ini <= now_brt.date().isoformat() <= fim
            return ini, fim, f"Outono {y} (20/03/{y} a 21/06/{y})", vigente

    if tipo == "painel_enos":
        age_days = (now_utc - pub_dt).total_seconds() / 86400.0
        vigente = age_days <= 45.0
        return pub_dt.strftime("%Y-%m-%d"), (pub_dt + timedelta(days=35)).strftime("%Y-%m-%d"), f"Boletim mensal vigente ({_fmt_date_brt(pub_dt)})", vigente

    if tipo == "destaques_mes":
        # Balanço de mês encerrado — útil para o card mensal, mas não é previsão vigente de hoje
        return None, None, "Balanço de mês encerrado (referência mensal)", False

    age_days = (now_utc - pub_dt).total_seconds() / 86400.0
    vigente = age_days <= 15.0
    return pub_dt.strftime("%Y-%m-%d"), (pub_dt + timedelta(days=10)).strftime("%Y-%m-%d"), f"Nota publicada em {_fmt_date_brt(pub_dt)}", vigente


def _extract_sudeste_summary(titulo: str, texto: str, tipo: str) -> tuple[str, list[str]]:
    """Extrai resumo fiel do próprio PDF focado no Sudeste/RJ, sem inventar previsão."""
    clean = _clean_pdf_text(texto)
    # 1. Se tiver seção explícita "Região Sudeste" (ex.: Prognóstico Climático)
    m_se = re.search(r"Região\s+Sudeste\s*\n+(.*?)(?:\n+\s*Região\s+Sul|\n+\s*Figura\s+\d|\n+\s*PERSPECTIVAS)", clean, re.S | re.I)
    if m_se:
        bloco = re.sub(r"\s+", " ", m_se.group(1)).strip()
        # Junta frase de temperatura se estiver logo na página seguinte (como no Verão 2026/27!)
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

    fallback = f"Nota técnica oficial publicada pelo INMET: {titulo}. Consulte o documento PDF completo para detalhes."
    return fallback, [fallback]


def _extract_enos_panel(notas: list[dict], raw_texts: dict[str, str]) -> dict:
    """Extrai dados oficiais de El Niño / La Niña das notas técnicas mais recentes (sem inventar números)."""
    # Prioriza o Prognóstico Sazonal mais recente (que traz o RONI + probabilidades JFM) e o Painel El Niño mais recente
    prog = next((n for n in notas if n["tipo"] == "prognostico_sazonal" and n.get("vigente")), None)
    painel = next((n for n in notas if n["tipo"] == "painel_enos"), None)

    src_note = prog or painel
    if not src_note:
        return {"disponivel": False}

    txt_prog = _clean_pdf_text(raw_texts.get(prog["id"], "")) if prog else ""
    txt_painel = _clean_pdf_text(raw_texts.get(painel["id"], "")) if painel else ""
    combined = (txt_prog + "\n" + txt_painel).strip()
    low = _norm(combined)

    # Fase oficial
    if "el nino" in low and ("fase positiva" in low or "aquecimento" in low or "intensidade forte" in low or "condicoes de el nino" in low):
        fase = "El Niño"
    elif "la nina" in low and ("resfriamento" in low or "condicoes de la nina" in low):
        fase = "La Niña"
    elif "neutralidade" in low:
        fase = "Neutralidade"
    else:
        fase = "El Niño" if "el nino" in _norm(src_note["titulo"]) else "Indefinida"

    # Anomalia Niño 3.4 oficial citada na nota (ex.: +2,29 °C pelo índice relativo RONI)
    anomalia = None
    m_an = re.search(r"(?:anomalia|tsm)[^.\n]{0,100}?atingiu[^.\n]{0,50}?([+-]?\d+[,\.]\d+)\s*°?\s*c", combined, re.I | re.S)
    if m_an:
        v = m_an.group(1).replace(".", ",")
        anomalia = f"+{v} °C" if not v.startswith(("+", "-")) else f"{v} °C"

    # Intensidade e tendência oficial
    tendencia = None
    m_ch = re.search(r"(\d+%)\s+de\s+chance\s+de\s+atingir\s+intensidade\s+muito\s+forte", combined, re.I)
    if m_ch:
        tendencia = f"intensidade forte (1,5 °C a 2,0 °C) com {m_ch.group(1)} de chance de intensidade muito forte (> 2,0 °C) no próximo trimestre (RONI/NOAA-INMET)"
    elif "forte" in low and "muito forte" in low:
        tendencia = "Intensidade forte a muito forte (tendência climática para o próximo trimestre)"

    # Impactos no Sudeste/RJ extraídos diretamente da seção Sudeste do Prognóstico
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
    """Cruza a nota técnica vigente com avisos INMET, carta sinótica e previsão VIME/boletim do portal."""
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

    partes = []
    sistemas = set(destaque.get("sistemas") or [])
    avisos_ro = list(dict.fromkeys(avisos_ro))
    if avisos_ro:
        partes.append(
            f"Há aviso(s) vigente(s) do INMET para Rio das Ostras ({'; '.join(avisos_ro[:2])}), coerente(s) com o padrão descrito na nota técnica ({', '.join(destaque.get('sistemas') or [destaque.get('tema', '')])})."
        )
    else:
        partes.append("No momento não há aviso severo ativo do INMET diretamente sobre Rio das Ostras.")

    if vime_chuva_hoje is not None:
        partes.append(f"O consenso VIME/modelos do portal indica cerca de {float(vime_chuva_hoje):.1f} mm para hoje, reforçando a necessidade de acompanhar a previsão diária junto da tendência sazonal da nota.")

    if carta_resumo:
        partes.append(f"Na carta sinótica atual: {str(carta_resumo)[:170].rstrip('.')}.")

    return {
        "disponivel": True,
        "avisos_inmet_ativos_ro": avisos_ro,
        "chuva_consenso_hoje_mm": vime_chuva_hoje,
        "texto": " ".join(partes),
    }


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

    try:
        html_raw, _, route_html = fetch_bytes(PORTAL_URL, allow_proxy=allow_proxy, timeout=22)
        html = html_raw.decode("utf-8", errors="replace")
    except Exception as exc:
        return _degrade_cache(f"Falha ao acessar {PORTAL_URL}: {exc}", now_utc)

    rotas = {route_html}
    erros = []

    # Carrega cache anterior para evitar re-download de PDFs inalterados (usando mesmo URL)
    prev_by_url: dict[str, dict] = {}
    if OUT_JSON.exists():
        try:
            prev = json.loads(OUT_JSON.read_text(encoding="utf-8"))
            for n in prev.get("notas_recentes") or []:
                if isinstance(n, dict) and n.get("url_pdf"):
                    prev_by_url[n["url_pdf"]] = n
        except Exception:
            pass

    # Parseia anos mais recentes (#d2026, #d2025, #d2027...)
    cur_year = now_utc.year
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

    if not raw_entries:
        return _degrade_cache("Nenhuma nota técnica encontrada no HTML de portal.inmet.gov.br/notasTecnicas", now_utc)

    notas_parsed: list[dict] = []
    raw_texts: dict[str, str] = {}

    for idx, entry in enumerate(raw_entries[:MAX_NOTES_PARSE]):
        url = entry["url_pdf"]
        nid = hashlib.sha1(url.encode("utf-8")).hexdigest()[:10]
        titulo = entry["titulo"]

        # Baixa PDF para as notas mais recentes (6 primeiras ou se ainda não estiver no cache)
        pdf_text = ""
        pub_dt: datetime | None = None
        pages_cnt = 0

        if idx < 6 or url not in prev_by_url:
            try:
                pdf_bytes, hdrs, r_pdf = fetch_bytes(url, allow_proxy=allow_proxy, timeout=25)
                rotas.add(r_pdf)
                pub_dt = _parse_last_modified(hdrs)
                reader = PdfReader(io.BytesIO(pdf_bytes))
                pages_cnt = len(reader.pages)
                # Lê até 12 páginas (suficiente para síntese + todas as regiões sem travar em anexos enormes)
                pdf_text = "\n\n".join((p.extract_text() or "") for p in reader.pages[:12])
                raw_texts[nid] = pdf_text
            except Exception as exc:
                erros.append(f"PDF {titulo[:40]}: {exc}")
                # Se já existia no cache anterior, reaproveita
                if url in prev_by_url:
                    notas_parsed.append(prev_by_url[url])
                    continue
        else:
            notas_parsed.append(prev_by_url[url])
            continue

        if pub_dt is None:
            m_num = MESES_PT.get(_norm(entry["mes"]), 1)
            pub_dt = datetime(entry["ano"], m_num, 15, 15, 0, tzinfo=timezone.utc)

        tipo, tema, sistemas = _detect_tema_e_sistemas(titulo, pdf_text)
        relevancia, regioes = _classify_relevance(titulo, pdf_text, tipo)
        val_ini, val_fim, val_label, vigente = _infer_validity(titulo, pdf_text, tipo, pub_dt, now_utc)
        resumo_reg, frases_curtas = _extract_sudeste_summary(titulo, pdf_text, tipo)

        # Nota de outra região nunca entra como destaque local vigente
        if relevancia == "outra_regiao_ou_geral":
            vigente = False

        notas_parsed.append({
            "id": nid,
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

    if simulate_no_relevant:
        for n in notas_parsed:
            n["vigente"] = False

    # Seleciona a nota técnica vigente mais relevante para RJ / Sudeste (prioriza rj_direto, depois sudeste, mais recente)
    vigentes_relevantes = [
        n for n in notas_parsed
        if n.get("vigente") and n.get("relevancia_ro") in ("rj_direto", "sudeste")
    ]
    vigentes_relevantes.sort(
        key=lambda n: (
            1 if n.get("tipo") == "alerta_especial" else 0,
            n.get("publicado_em_utc") or "",
            1 if n.get("relevancia_ro") == "rj_direto" else 0,
        ),
        reverse=True,
    )
    destaque_vigente = vigentes_relevantes[0] if vigentes_relevantes else None

    painel_enos = _extract_enos_panel(notas_parsed, raw_texts)
    destaque_mensal = next((n for n in notas_parsed if n.get("tipo") == "destaques_mes"), None)
    cruzamento = _build_portal_cross_check(destaque_vigente)

    latest_pub_utc = max((n.get("publicado_em_utc") or "" for n in notas_parsed), default=_fmt_utc(now_utc))

    payload = {
        "schema_version": 1,
        "fonte": "INMET — Notas Técnicas Oficiais (portal.inmet.gov.br/notasTecnicas)",
        "portal_url": PORTAL_URL,
        "atualizado_em_utc": _fmt_utc(now_utc),
        "atualizado_em_brt": _fmt_brt(now_utc),
        "ultima_coleta_sucesso_utc": _fmt_utc(now_utc),
        "ultima_publicacao_utc": latest_pub_utc,
        "idade_horas": 0.0,
        "status_coleta": "ok",
        "desatualizado": False,
        "rota_usada": "proxy" if "proxy" in rotas else "direto",
        "erro_coleta": "; ".join(erros) if erros else None,
        "total_notas_2026_portal": sum(1 for e in raw_entries if e["ano"] == now_utc.year),
        "total_notas_coletadas": len(notas_parsed),
        "nota_destaque_vigente": destaque_vigente,
        "cruzamento_portal": cruzamento,
        "painel_enos": painel_enos,
        "destaque_mensal_inmet": destaque_mensal,
        "notas_recentes": notas_parsed,
    }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor das Notas Técnicas do INMET")
    parser.add_argument("--no-proxy", action="store_true", help="Desabilita fallback via INEA_PROXY_URL")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha de coleta para teste")
    parser.add_argument("--simulate-no-relevant", action="store_true", help="Simula período sem nota técnica vigente relevante")
    args = parser.parse_args()

    res = collect_notas_tecnicas(
        allow_proxy=not args.no_proxy,
        simulate_failure=args.simulate_failure,
        simulate_no_relevant=args.simulate_no_relevant,
    )
    dest = res.get("nota_destaque_vigente") or {}
    enos = res.get("painel_enos") or {}
    print(
        f"[INMET NOTAS TECNICAS] status={res.get('status_coleta')} rota={res.get('rota_usada')} "
        f"total={res.get('total_notas_coletadas')} destaque='{dest.get('titulo') or 'Nenhuma vigente'}' "
        f"relevancia={dest.get('relevancia_ro')} enos={enos.get('fase')}({enos.get('anomalia_nino34')})"
    )
    if res.get("erro_coleta"):
        print(f"[INMET NOTAS TECNICAS] avisos: {res['erro_coleta']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
