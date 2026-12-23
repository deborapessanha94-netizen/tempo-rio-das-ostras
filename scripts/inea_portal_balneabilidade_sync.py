#!/usr/bin/env python3
"""
Sincronizador Oficial de Balneabilidade do INEA — Rio das Ostras
Fonte Oficial Primária (Município): https://www.inea.rj.gov.br/rio-das-ostras/
Fonte Complementar (Mapa Estadual): https://www.inea.rj.gov.br/ar-agua-e-solo/balneabilidade-das-praias/

Coleta dinâmica (sem URL ou data fixa gravada no código):
- Último Boletim Divulgado (PDF tabular oficial do município — leitura em texto nativo)
- Histórico dos Boletins Divulgados (ano corrente em detalhe + anos anteriores em cache por URL)
- Qualificação Anual Histórica das Praias (com ano de referência explícito, cache por URL)
- Percentual de Boletins Próprios — PBP (com ano de referência explícito, cache por URL)
- Mapa Oficial de Localização dos Pontos de Amostragem (com crédito INEA)
"""

import datetime
import io
import json
import os
import re
import ssl
import sys
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path
import numpy as np
from PIL import Image
from pypdf import PdfReader

INEA_MUNICIPIO_URL = "https://www.inea.rj.gov.br/rio-das-ostras/"
INEA_PORTAL_URL = "https://www.inea.rj.gov.br/ar-agua-e-solo/balneabilidade-das-praias/"
SEIRHI_URL = "https://seirhi.inea.rj.gov.br/publico"
BRT = datetime.timezone(datetime.timedelta(hours=-3))

# Referência cadastral dos 12 pontos oficiais do INEA em Rio das Ostras
# (usada para metadados estáveis e fallback do mapa estadual; nomes/localizações oficiais
# são atualizados diretamente do texto do boletim do município quando presentes)
MONITORED_POINTS_BBOX = [
    {
        "codigo": "RO0007",
        "codigo_seirhi": "02RJ01RO0007",
        "praia": "Praia das Tartarugas",
        "praia_curta": "Tartarugas",
        "localizacao": "Em frente à Rua Jequitibá",
        "tipo": "praia",
        "bbox": (180, 450, 210, 480),
        "bbox_891": (152, 420, 179, 451),
    },
    {
        "codigo": "RO0008",
        "codigo_seirhi": "02RJ01RO0008",
        "praia": "Praia do Bosque",
        "praia_curta": "Bosque",
        "localizacao": "Em frente à Rua Figueira",
        "tipo": "praia",
        "bbox": (220, 440, 250, 470),
        "bbox_891": (192, 409, 219, 439),
    },
    {
        "codigo": "RO0001",
        "codigo_seirhi": "02RJ01RO0001",
        "praia": "Praia do Centro (Av. Amazonas)",
        "praia_curta": "Centro",
        "localizacao": "Em frente à Avenida Estado do Amazonas",
        "tipo": "praia",
        "bbox": (280, 415, 310, 445),
        "bbox_891": (254, 386, 280, 416),
    },
    {
        "codigo": "RO0002",
        "codigo_seirhi": "02RJ01RO0002",
        "praia": "Praia do Centro (R. Bento Costa Jr)",
        "praia_curta": "Centro",
        "localizacao": "Em frente à Rua Bento Costa Junior",
        "tipo": "praia",
        "bbox": (330, 430, 360, 460),
        "bbox_891": (308, 400, 338, 428),
    },
    {
        "codigo": "RO0004",
        "codigo_seirhi": "02RJ01RO0004",
        "praia": "Praia do Cemitério",
        "praia_curta": "Cemitério",
        "localizacao": "Em frente à Rua da Prata",
        "tipo": "praia",
        "bbox": (340, 460, 370, 490),
        "bbox_891": (308, 428, 338, 458),
    },
    {
        "codigo": "RO0003",
        "codigo_seirhi": "02RJ01RO0003",
        "praia": "Boca da Barra",
        "praia_curta": "Boca da Barra",
        "localizacao": "Em frente à Rua Boca da Barra nº 248",
        "tipo": "foz",
        "motivo_impropria": "Desembocadura do Rio das Ostras / vazante pluvial",
        "bbox": (370, 475, 400, 505),
        "bbox_891": (344, 445, 368, 474),
    },
    {
        "codigo": "RO0009",
        "codigo_seirhi": "02RJ01RO0009",
        "praia": "Praia da Joana",
        "praia_curta": "Joana",
        "localizacao": "Em frente à Rua Maria Amália",
        "tipo": "praia",
        "bbox": (375, 505, 405, 535),
        "bbox_891": (348, 474, 372, 504),
    },
    {
        "codigo": "RO0010",
        "codigo_seirhi": "02RJ01RO0010",
        "praia": "Praia de Areias Negras",
        "praia_curta": "Areias Negras",
        "localizacao": "À esquerda da Rua Amaral, próximo às pedras",
        "tipo": "praia",
        "bbox": (470, 435, 505, 470),
        "bbox_891": (448, 407, 473, 437),
    },
    {
        "codigo": "RO0011",
        "codigo_seirhi": "02RJ01RO0011",
        "praia": "Praia do Remanso",
        "praia_curta": "Remanso",
        "localizacao": "Canto direito da praia, próximo ao mirante",
        "tipo": "praia",
        "bbox": (515, 400, 545, 435),
        "bbox_891": (493, 372, 518, 402),
    },
    {
        "codigo": "RO0012",
        "codigo_seirhi": "02RJ01RO0012",
        "praia": "Praia de Costazul",
        "praia_curta": "Costazul",
        "localizacao": "Em frente à Rua Servidão",
        "tipo": "praia",
        "bbox": (540, 355, 570, 390),
        "bbox_891": (516, 328, 541, 358),
    },
    {
        "codigo": "RO0014",
        "codigo_seirhi": "02RJ01RO0014",
        "praia": "Praia do Mar do Norte",
        "praia_curta": "Mar do Norte",
        "localizacao": "Em frente à Rua F",
        "tipo": "praia",
        "bbox": (715, 105, 745, 140),
        "bbox_891": (692, 77, 716, 107),
    },
    {
        "codigo": "RO0013",
        "codigo_seirhi": "01RJ01RO0013",
        "praia": "Lagoa de Iriri (Coca-Cola)",
        "praia_curta": "Lagoa de Iriri",
        "localizacao": "Em frente à Rua Belém",
        "tipo": "lagoa",
        "motivo_impropria": "Corpo lagunar com baixa renovação hídrica",
        "bbox": (600, 245, 630, 280),
        "bbox_891": (577, 217, 601, 247),
    },
]

POINTS_BY_CODE = {item["codigo"]: item for item in MONITORED_POINTS_BBOX}

MESES_PT = [
    "", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
]

MESES_ABREV_MAP = {
    "jan": 1, "fev": 2, "mar": 3, "abr": 4, "mai": 5, "jun": 6,
    "jul": 7, "ago": 8, "set": 9, "out": 10, "nov": 11, "dez": 12,
}

MESES_NOME_MAP = {
    "janeiro": 1, "fevereiro": 2, "marco": 3, "abril": 4, "maio": 5, "junho": 6,
    "julho": 7, "agosto": 8, "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12,
}

QUALIFICACAO_CRITERIOS_INEA = {
    "ÓTIMA": "Máximo de 250 NMP/100 mL de coliformes fecais e/ou 25 NMP/100 mL de enterococos em 80% ou mais do tempo.",
    "BOA": "Máximo de 1.000 NMP/100 mL de coliformes fecais e/ou 100 NMP/100 mL de enterococos em 80% ou mais do tempo, exceto as ótimas.",
    "REGULAR": "Máximo de 1.000 NMP/100 mL de coliformes fecais e/ou 100 NMP/100 mL de enterococos em 70% a menos de 80% do tempo.",
    "MÁ": "Máximo de 1.000 NMP/100 mL de coliformes fecais e/ou 25 NMP/100 mL de enterococos em 50% a menos de 70% do tempo.",
    "PÉSSIMA": "Praias que não se enquadram nas categorias anteriores.",
}


def _strip_accents(s: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", str(s or "")) if unicodedata.category(ch) != "Mn")


def _canonical_beach_key(name: str) -> str:
    s = _strip_accents(name).lower().strip()
    s = re.sub(r"^praia\s+(?:da|do|de|das|dos)\s+", "", s)
    s = re.sub(r"^praia\s+", "", s)
    if "tartarug" in s:
        return "Tartarugas"
    if "bosque" in s:
        return "Bosque"
    if "centro" in s:
        return "Centro"
    if "cemiterio" in s:
        return "Cemitério"
    if "boca" in s and "barra" in s:
        return "Boca da Barra"
    if "joana" in s:
        return "Joana"
    if "areia" in s and "negra" in s:
        return "Areias Negras"
    if "remanso" in s:
        return "Remanso"
    if "costazul" in s or "costa azul" in s:
        return "Costazul"
    if "mar do norte" in s:
        return "Mar do Norte"
    if "iriri" in s or "coca" in s:
        return "Lagoa de Iriri"
    return name.strip()


def _normalize_url(url: str) -> str:
    u = str(url or "").strip()
    if u.startswith("http://www.inea.rj.gov.br/"):
        u = "https://" + u[len("http://"):]
    return u


def _encode_url_for_request(url: str) -> str:
    parsed = urllib.parse.urlsplit(url)
    encoded_path = urllib.parse.quote(urllib.parse.unquote(parsed.path), safe="/:@!$&'()*+,;=-._~")
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, encoded_path, parsed.query, parsed.fragment))


def create_ssl_ctx():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _open_url_with_proxy(url, headers=None, timeout=25, method="GET", route_tracker=None):
    """Abre URL do portal INEA com suporte automático a INEA_PROXY_URL (sem expor token)."""
    hdrs = headers or {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
    clean_url = _encode_url_for_request(_normalize_url(url))
    proxy_base = os.environ.get("INEA_PROXY_URL", "").strip()
    candidates = [("direto", clean_url)]
    if proxy_base and "inea.rj.gov.br" in clean_url:
        quoted = urllib.parse.quote(clean_url, safe="")
        p_url = proxy_base.replace("{url}", quoted) if "{url}" in proxy_base else f"{proxy_base}{'&url=' if '?' in proxy_base else '?url='}{quoted}"
        candidates.append(("proxy_cloudflare", p_url))

    last_err = None
    ctx = create_ssl_ctx()
    for route_name, cand in candidates:
        is_proxy = route_name == "proxy_cloudflare"
        eff_timeout = timeout if (is_proxy or not proxy_base) else min(timeout, 12)
        try:
            req = urllib.request.Request(cand, headers=hdrs, method=method)
            resp = urllib.request.urlopen(req, context=ctx, timeout=eff_timeout)
            if isinstance(route_tracker, dict):
                route_tracker["rota"] = route_name
            return resp
        except Exception as e:
            last_err = e
    raise last_err


def _download_bytes(url: str, timeout=35, route_tracker=None) -> tuple[bytes, dict]:
    with _open_url_with_proxy(url, timeout=timeout, route_tracker=route_tracker) as resp:
        data = resp.read()
        meta = {
            "content_length": len(data),
            "last_modified": resp.headers.get("Last-Modified"),
            "etag": resp.headers.get("ETag"),
        }
    return data, meta


def _head_meta(url: str, timeout=14, route_tracker=None) -> dict:
    try:
        with _open_url_with_proxy(url, timeout=timeout, method="HEAD", route_tracker=route_tracker) as resp:
            cl = resp.headers.get("Content-Length")
            return {
                "content_length": int(cl) if cl and str(cl).strip().isdigit() else None,
                "last_modified": resp.headers.get("Last-Modified"),
                "etag": resp.headers.get("ETag"),
            }
    except Exception:
        return {}


# ==============================================================================
# 1. DESCOBERTA DINÂMICA NA PÁGINA DO MUNICÍPIO (https://www.inea.rj.gov.br/rio-das-ostras/)
# ==============================================================================
def discover_inea_municipio_links(html: str) -> dict:
    """Extrai dinamicamente todos os links vigentes da página oficial do INEA para Rio das Ostras."""
    links = {
        "ultimo_boletim_url": None,
        "historico_urls_by_year": {},
        "pbp_url": None,
        "qualificacao_anual_url": None,
        "mapa_pontos_url": None,
    }

    main_m = re.search(r"<main[^>]*>(.*?)</main>", html, re.S | re.I)
    scope = main_m.group(1) if main_m else html
    scope = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", scope, flags=re.S | re.I)

    for href, inner in re.findall(r'<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', scope, re.S | re.I):
        txt = re.sub(r"<[^>]+>", " ", inner)
        txt = re.sub(r"\s+", " ", txt).strip()
        txt_norm = _strip_accents(txt).lower()
        u = _normalize_url(href)
        u_low = _strip_accents(urllib.parse.unquote(u)).lower()

        if not u_low.endswith(".pdf"):
            continue

        if "ultimo boletim" in txt_norm or ("boletim" in txt_norm and "divulgado" in txt_norm):
            links["ultimo_boletim_url"] = u
        elif re.fullmatch(r"20\d{2}", txt_norm) and ("historico" in u_low or "rio_das_ostras" in u_low or "rio-das-ostras" in u_low):
            links["historico_urls_by_year"][txt_norm] = u
        elif "percentual" in txt_norm and "proprios" in txt_norm:
            links["pbp_url"] = u
        elif "qualificacao" in txt_norm and "anual" in txt_norm:
            links["qualificacao_anual_url"] = u
        elif "rio-das-ostras" in u_low and re.search(r"\d{2}-\d{2}-\d{2,4}\.pdf$", u_low) and not links["ultimo_boletim_url"]:
            links["ultimo_boletim_url"] = u

    for src in re.findall(r'<img[^>]+src=["\']([^"\']+)["\']', scope, re.I):
        s_low = _strip_accents(urllib.parse.unquote(src)).lower()
        if "amotragem" in s_low or "amostragem" in s_low or ("pontos" in s_low and "rio-das-ostras" in s_low):
            links["mapa_pontos_url"] = _normalize_url(src)
            break

    return links


# ==============================================================================
# 2. PARSERS DE PDF OFICIAIS (pypdf puro, sem dependências externas)
# ==============================================================================
def parse_municipio_boletim_pdf(pdf_bytes: bytes) -> dict:
    """Extrai número, data oficial e classificação dos 12 pontos do Boletim Municipal em PDF."""
    reader = PdfReader(io.BytesIO(pdf_bytes))
    full_txt = "\n".join((p.extract_text() or "") for p in reader.pages)

    # Número do boletim e data por extenso (ex: Nº24 - 08 de DEZEMBRO de 2026)
    boletim_num = None
    m_num = re.search(r"N[º°o]\s*(\d+)", full_txt, re.I)
    if m_num:
        boletim_num = m_num.group(1)

    data_iso = None
    data_br = None
    data_extenso = None
    m_dt = re.search(
        r"(\d{1,2})\s+de\s+([A-Za-zÀ-ÿ]+)\s+de\s+(20\d{2})",
        full_txt,
        re.I,
    )
    if m_dt:
        dia = int(m_dt.group(1))
        mes_nome = _strip_accents(m_dt.group(2)).lower()
        ano = int(m_dt.group(3))
        mes = MESES_NOME_MAP.get(mes_nome)
        if mes:
            data_iso = f"{ano:04d}-{mes:02d}-{dia:02d}"
            data_br = f"{dia:02d}/{mes:02d}/{ano:04d}"
            data_extenso = f"{dia:02d} de {MESES_PT[mes]} de {ano:04d}"

    if not data_iso:
        raise RuntimeError("Data oficial do boletim não encontrada no PDF municipal do INEA.")

    pontos = []
    seen = set()
    for raw_ln in full_txt.splitlines():
        ln = re.sub(r"\s+", " ", raw_ln).strip()
        m_code = re.search(r"\b(RO\d{4})\b", ln)
        if not m_code:
            continue
        code = m_code.group(1)
        if code in seen:
            continue
        seen.add(code)

        # Status na linha (último token Própria/Imprópria)
        st_matches = re.findall(r"\b(Imprópria|Própria|Impropria|Propria)\b", ln, re.I)
        if not st_matches:
            continue
        st_raw = _strip_accents(st_matches[-1]).upper()
        status = "IMPRÓPRIA" if "IMPROPRIA" in st_raw else "PRÓPRIA"

        # Localização entre código e primeiro status
        after_code = ln[m_code.end():].strip()
        m_first_st = re.search(r"\b(Imprópria|Própria|Impropria|Propria)\b", after_code, re.I)
        local_pdf = after_code[:m_first_st.start()].strip() if m_first_st else ""
        local_pdf = re.sub(r"n°", "nº", local_pdf)

        ref = POINTS_BY_CODE.get(code) or {}
        before_code = ln[:m_code.start()].strip()
        praia_name = ref.get("praia") or (before_code if before_code else f"Ponto {code}")
        localizacao = local_pdf or ref.get("localizacao") or ""

        pontos.append({
            "codigo": code,
            "codigo_seirhi": ref.get("codigo_seirhi") or f"02RJ01{code}",
            "praia": praia_name,
            "praia_curta": ref.get("praia_curta") or _canonical_beach_key(before_code or praia_name),
            "localizacao": localizacao,
            "tipo": ref.get("tipo") or ("lagoa" if "lagoa" in praia_name.lower() else "praia"),
            "status": status,
            "badge": "success" if status == "PRÓPRIA" else "danger",
            "data_coleta_iso": data_iso,
            "data_coleta_br": data_br,
            "motivo": None if status == "PRÓPRIA" else (ref.get("motivo_impropria") or "Classificada como Imprópria no boletim oficial do INEA"),
        })

    if len(pontos) < 10:
        raise RuntimeError(f"Poucos pontos extraídos do boletim municipal do INEA ({len(pontos)}).")

    # Mantém a ordem oficial dos 12 pontos
    order_idx = {item["codigo"]: idx for idx, item in enumerate(MONITORED_POINTS_BBOX)}
    pontos.sort(key=lambda p: order_idx.get(p["codigo"], 999))

    return {
        "boletim_numero": boletim_num,
        "data_coleta_iso": data_iso,
        "data_coleta_br": data_br,
        "data_boletim_extenso": data_extenso,
        "pontos": pontos,
    }


def _assign_days_to_months(days: list[tuple[float, int]], months: list[tuple[float, int, int]]) -> list[tuple[int, int, int]]:
    """
    Alinha cada coluna de dia (x, day) ao seu mês (x, month_num, year) via programação dinâmica:
    - monotonicidade nos índices de mês (esquerda -> direita)
    - dentro do mesmo mês, os dias devem ser estritamente crescentes (day[i] > day[i-1])
    - minimiza a soma das distâncias horizontais |day_x - month_x|
    """
    n_days = len(days)
    n_months = len(months)
    if n_days == 0 or n_months == 0:
        return []

    INF = 1e12
    dp = [[INF] * n_months for _ in range(n_days)]
    prev = [[-1] * n_months for _ in range(n_days)]

    for m in range(n_months):
        dp[0][m] = abs(days[0][0] - months[m][0])

    for i in range(1, n_days):
        dx, d_val = days[i]
        _, d_prev = days[i - 1]
        for m in range(n_months):
            cost = abs(dx - months[m][0])
            best_c = INF
            best_pm = -1
            for pm in range(m + 1):
                if pm == m and d_val <= d_prev:
                    continue
                cand = dp[i - 1][pm] + cost
                if cand < best_c:
                    best_c = cand
                    best_pm = pm
            dp[i][m] = best_c
            prev[i][m] = best_pm

    last_m = min(range(n_months), key=lambda m: dp[n_days - 1][m])
    chosen = [0] * n_days
    cur = last_m
    for i in range(n_days - 1, -1, -1):
        chosen[i] = cur
        cur = prev[i][cur] if prev[i][cur] >= 0 else 0

    out = []
    for i, m_idx in enumerate(chosen):
        _, mon_num, yr_full = months[m_idx]
        day_num = days[i][1]
        out.append((yr_full, mon_num, day_num))
    return out


def parse_historico_anual_pdf(pdf_bytes: bytes, year_hint: int) -> dict:
    """Extrai série histórica completa de um PDF anual de histórico do INEA (layout mode)."""
    reader = PdfReader(io.BytesIO(pdf_bytes))
    all_lines = []
    for page in reader.pages:
        txt = page.extract_text(extraction_mode="layout") or ""
        all_lines.extend(txt.splitlines())

    blocks = []
    i = 0
    month_pat = re.compile(r"\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[/-](\d{2})\b", re.I)
    day_pat = re.compile(r"(?<![A-Za-z0-9])(\d{1,2})(?![A-Za-z0-9])")
    val_pat = re.compile(r"\b(Imprópria|Própria|Impropria|Propria)\b", re.I)

    while i < len(all_lines):
        ln = all_lines[i]
        m_hits = []
        for m in month_pat.finditer(ln):
            mon_num = MESES_ABREV_MAP.get(m.group(1).lower())
            yr_2 = int(m.group(2))
            if mon_num:
                m_hits.append(((m.start() + m.end()) / 2.0, mon_num, 2000 + yr_2))
        if m_hits:
            day_hits = []
            for k in range(i + 1, min(i + 5, len(all_lines))):
                dh = [
                    ((m.start() + m.end()) / 2.0, int(m.group(1)))
                    for m in day_pat.finditer(all_lines[k])
                    if 1 <= int(m.group(1)) <= 31
                ]
                if len(dh) >= 2:
                    day_hits = dh
                    i = k
                    break
            dates = _assign_days_to_months(day_hits, m_hits)
            blocks.append({"days_x": [d[0] for d in day_hits], "dates": dates, "rows": {}})
        elif blocks and re.search(r"\bRO\d{4}\b", ln):
            code = re.search(r"\b(RO\d{4})\b", ln).group(1)
            vals = [
                ((m.start() + m.end()) / 2.0, "IMPRÓPRIA" if "impropria" in _strip_accents(m.group(1)).lower() else "PRÓPRIA")
                for m in val_pat.finditer(ln)
            ]
            blocks[-1]["rows"][code] = vals
        i += 1

    # Consolida datas únicas e série por ponto
    series_by_code: dict[str, list[dict]] = {}
    all_dates_set = set()
    for blk in blocks:
        dates = blk["dates"]
        days_x = blk["days_x"]
        if not dates:
            continue
        for code, vals in blk["rows"].items():
            row_list = series_by_code.setdefault(code, [])
            if len(vals) == len(dates):
                pairs = list(zip(dates, [v[1] for v in vals]))
            else:
                # Mapeia por coluna X mais próxima caso alguma coluna esteja vazia/sem coleta
                pairs = []
                for vx, vst in vals:
                    best_idx = min(range(len(days_x)), key=lambda idx: abs(days_x[idx] - vx))
                    pairs.append((dates[best_idx], vst))
            for (yr, mon, dy), st in pairs:
                iso = f"{yr:04d}-{mon:02d}-{dy:02d}"
                br = f"{dy:02d}/{mon:02d}/{yr:04d}"
                all_dates_set.add(iso)
                row_list.append({"data_iso": iso, "data_br": br, "status": st})

    # Ordena e deduplica por data
    for code, entries in series_by_code.items():
        dedup = {}
        for e in entries:
            dedup[e["data_iso"]] = e
        series_by_code[code] = [dedup[k] for k in sorted(dedup.keys())]

    sorted_dates = sorted(all_dates_set)
    resumo_por_ponto = {}
    for code, entries in series_by_code.items():
        total = len(entries)
        prop = sum(1 for e in entries if e["status"] == "PRÓPRIA")
        improp = total - prop
        pct = round((prop / total) * 100.0, 1) if total > 0 else None
        resumo_por_ponto[code] = {
            "total_boletins": total,
            "proprias": prop,
            "improprias": improp,
            "percentual_proprios": pct,
        }

    return {
        "ano": str(year_hint),
        "total_campanhas": len(sorted_dates),
        "primeira_data_iso": sorted_dates[0] if sorted_dates else None,
        "ultima_data_iso": sorted_dates[-1] if sorted_dates else None,
        "datas_iso": sorted_dates,
        "resumo_por_ponto": resumo_por_ponto,
        "series_por_ponto": series_by_code,
    }


def parse_qualificacao_anual_pdf(pdf_bytes: bytes) -> dict:
    """Extrai a matriz oficial de Qualificação Anual das Praias de Rio das Ostras."""
    reader = PdfReader(io.BytesIO(pdf_bytes))
    txt = reader.pages[0].extract_text(extraction_mode="layout") or ""
    lines = txt.splitlines()

    yr_positions = []
    for ln in lines:
        yrs = [((m.start() + m.end()) / 2.0, m.group(1)) for m in re.finditer(r"\b(20\d{2})\b", ln)]
        if len(yrs) >= 8:
            yr_positions = yrs
            break

    if not yr_positions:
        raise RuntimeError("Cabeçalho de anos não encontrado no PDF de Qualificação Anual do INEA.")

    rating_pat = re.compile(r"\b(ÓTIMA|Ótima|OTIMA|BOA|Boa|REGULAR|Regular|MÁ|Má|MA|PÉSSIMA|Péssima|PESSIMA)\b")
    norm_rating = {
        "otima": "Ótima",
        "boa": "Boa",
        "regular": "Regular",
        "ma": "Má",
        "pessima": "Péssima",
    }

    beaches_order = [
        "Tartarugas", "Bosque", "Centro", "Cemitério", "Boca da Barra",
        "Joana", "Areia Negra", "Areias Negras", "Remanso", "Costazul",
        "Mar do Norte", "Lagoa de Iriri",
    ]
    por_praia = {}
    latest_year_seen = None

    for ln in lines:
        s = ln.lstrip()
        matched_b = next((b for b in beaches_order if s.startswith(b)), None)
        if not matched_b:
            continue
        canon = _canonical_beach_key(matched_b)
        row = {}
        for m in rating_pat.finditer(ln):
            cx = (m.start() + m.end()) / 2.0
            best_yr = min(yr_positions, key=lambda y: abs(y[0] - cx))[1]
            key_r = _strip_accents(m.group(1)).lower()
            val_r = norm_rating.get(key_r, m.group(1).title())
            row[best_yr] = val_r
            if latest_year_seen is None or best_yr > latest_year_seen:
                latest_year_seen = best_yr
        por_praia[canon] = row

    all_years = [y[1] for y in yr_positions]
    ano_ref = latest_year_seen or (all_years[-1] if all_years else None)

    return {
        "ano_referencia": ano_ref,
        "anos_disponiveis": all_years,
        "criterios_oficiais": QUALIFICACAO_CRITERIOS_INEA,
        "por_praia": por_praia,
    }


def parse_pbp_pdf(pdf_bytes: bytes, url_hint: str = "") -> dict:
    """Extrai o Percentual de Boletins Próprios (PBP) anual oficial publicado pelo INEA."""
    reader = PdfReader(io.BytesIO(pdf_bytes))

    # Detecta o ano de referência no URL ou no texto (ex: ...2025.pdf)
    ano_ref = None
    m_url_yr = re.search(r"(20\d{2})\.pdf", url_hint or "", re.I)
    if m_url_yr:
        ano_ref = m_url_yr.group(1)

    beach_patterns = [
        ("Tartarugas", r"^Tartarugas$"),
        ("Bosque", r"^Bosque$"),
        ("Centro", r"^Centro$"),
        ("Cemitério", r"^Cemitério$"),
        ("Boca da Barra", r"^(?:Praia\s+)?Boca\s+da\s+Barra$"),
        ("Joana", r"^Joana$"),
        ("Areias Negras", r"^Areias?\s+Negras?$"),
        ("Remanso", r"^Remanso$"),
        ("Costazul", r"^(?:Praia\s+)?Costazul$"),
        ("Mar do Norte", r"^Mar\s+do\s+Norte$"),
        ("Lagoa de Iriri", r"^Lagoa\s+(?:da\s+Coca-Cola|de\s+Iriri).*$"),
    ]

    axis_seq = ["0%", "10%", "20%", "30%", "40%", "50%", "60%", "70%", "80%", "90%", "100%"]
    por_praia_raw = {}
    nota_covid = None

    for p_idx in range(1, len(reader.pages)):
        txt = reader.pages[p_idx].extract_text() or ""
        if "COVID-19" in txt and not nota_covid:
            m_obs = re.search(r"(OBS:.*?)(?:\n\d+%|\Z)", txt, re.S)
            if m_obs:
                nota_covid = re.sub(r"\s+", " ", m_obs.group(1)).strip()

        lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
        # Remove exatamente a sequência de eixo 0%..100% sem apagar rótulos 0% de barras
        cleaned_lines = []
        idx = 0
        while idx < len(lines):
            if lines[idx : idx + len(axis_seq)] == axis_seq:
                idx += len(axis_seq)
                continue
            cleaned_lines.append(lines[idx])
            idx += 1

        buf_pcts = []
        for ln in cleaned_lines:
            matched_beach = None
            for canon, pat in beach_patterns:
                if re.match(pat, ln, re.I):
                    matched_beach = canon
                    break
            if matched_beach:
                if buf_pcts:
                    por_praia_raw[matched_beach] = list(buf_pcts)
                buf_pcts = []
                continue
            if any(w in ln.lower() for w in ["obs:", "razão", "mínimo", "covid", "percentual de boletins", "praias do estado"]):
                continue
            pcts = [int(m) for m in re.findall(r"\b(\d{1,3})%", ln)]
            if pcts:
                buf_pcts.extend(pcts)

    # Mapeia os percentuais aos anos válidos (2012..2019 e 2023..ano_ref; Lagoa de Iriri paralisada 2018-2023)
    end_yr = int(ano_ref) if ano_ref and ano_ref.isdigit() else 2025
    years_standard = [str(y) for y in range(2012, 2020)] + [str(y) for y in range(2023, end_yr + 1)]
    years_lagoa = [str(y) for y in range(2012, 2018)] + [str(y) for y in range(2024, end_yr + 1)]

    por_praia = {}
    for canon, vals in por_praia_raw.items():
        yr_list = years_lagoa if (canon == "Lagoa de Iriri" and len(vals) == len(years_lagoa)) else years_standard
        if len(vals) == len(yr_list):
            por_praia[canon] = {yr_list[k]: float(vals[k]) for k in range(len(vals))}
        elif vals:
            # Alinha a partir do final (ano mais recente)
            tail_yrs = yr_list[-len(vals):]
            por_praia[canon] = {tail_yrs[k]: float(vals[k]) for k in range(len(vals))}

    return {
        "ano_referencia": str(end_yr),
        "observacao_oficial": nota_covid or "Monitoramento paralisado entre 2020 e 2022 devido à COVID-19; Lagoa de Iriri retomada em 2024.",
        "criterio": "Razão do nº de classificações Próprias pelo nº de classificações emitidas no ano (mínimo de 10 boletins/ano, CONAMA 274/2000).",
        "por_praia": por_praia,
    }


def compute_recent_trend(series: list[dict]) -> tuple[str, str]:
    """Calcula tendência recente em linguagem simples a partir da série cronológica do ponto."""
    if not series:
        return "sem_historico", "Sem histórico suficiente no ano"

    last5 = series[-5:]
    prev5 = series[-10:-5] if len(series) >= 10 else series[:-5]
    p_last = sum(1 for e in last5 if e["status"] == "PRÓPRIA")
    n_last = len(last5)

    if n_last >= 4 and p_last == n_last:
        if prev5 and sum(1 for e in prev5 if e["status"] == "PRÓPRIA") < len(prev5) * 0.6:
            return "melhora", f"Melhora recente ({p_last}/{n_last} próprias nas últimas {n_last} coletas)"
        return "estavel_propria", f"Estável própria ({p_last}/{n_last} nas últimas {n_last} coletas)"

    if n_last >= 4 and p_last == 0:
        if prev5 and sum(1 for e in prev5 if e["status"] == "PRÓPRIA") >= len(prev5) * 0.6:
            return "piora", f"Piora recente (0/{n_last} próprias nas últimas {n_last} coletas)"
        return "estavel_impropria", f"Estável imprópria (0/{n_last} nas últimas {n_last} coletas)"

    if prev5:
        rate_last = p_last / max(1, n_last)
        rate_prev = sum(1 for e in prev5 if e["status"] == "PRÓPRIA") / max(1, len(prev5))
        if rate_last - rate_prev >= 0.25:
            return "melhora", f"Tendência de melhora ({p_last}/{n_last} próprias nas últimas {n_last} coletas)"
        if rate_prev - rate_last >= 0.25:
            return "piora", f"Tendência de piora ({p_last}/{n_last} próprias nas últimas {n_last} coletas)"

    return "oscilante", f"Oscilante ({p_last}/{n_last} próprias nas últimas {n_last} coletas)"


# ==============================================================================
# 3. SUPORTE COMPLEMENTAR: MAPA DO BOLETIM ESTADUAL (melhor esforço, não bloqueante)
# ==============================================================================
def fetch_portal_bulletin_pdf_url(route_tracker=None):
    """Descobre o link vigente do Boletim Estadual de Balneabilidade (usado para o mapa colorido)."""
    with _open_url_with_proxy(INEA_PORTAL_URL, timeout=22, route_tracker=route_tracker) as resp:
        html = resp.read().decode("utf-8", errors="replace")

    patterns = [
        r'href=["\'](https?://[^"\']*Boletim-de-Balneabilidade-do-Estado-do-RJ[^"\']*\.pdf)["\']',
        r'href=["\'](https?://[^"\']*Site-Boletim-de-Balneabilidade[^"\']*\.pdf)["\']',
        r'href=["\'](https?://[^"\']*wp-content/uploads/\d{4}/\d{2}/[^"\']*[Bb]oletim[^"\']*\.pdf)["\']',
    ]
    for pat in patterns:
        m = re.search(pat, html, re.I)
        if m:
            return _normalize_url(m.group(1))
    raise RuntimeError("Link do PDF estadual de Balneabilidade não encontrado.")


def _resolve_bbox_for_image(item: dict, img_w: int, img_h: int):
    if img_w == 891 and img_h == 647 and "bbox_891" in item:
        return item["bbox_891"]
    if img_w == 945 and img_h == 709:
        return item["bbox"]
    base = item.get("bbox_891") or item["bbox"]
    sx = img_w / 891.0
    sy = img_h / 647.0
    return (
        max(0, int(round(base[0] * sx))),
        max(0, int(round(base[1] * sy))),
        min(img_w, int(round(base[2] * sx))),
        min(img_h, int(round(base[3] * sy))),
    )


def _refresh_state_map_if_needed(base_dir: Path, data_dir: Path, prev_meta: dict, route_tracker: dict) -> tuple[str | None, int | None]:
    """Atualiza o PNG do mapa estadual (pág. 13) sem baixar novamente se o PDF não mudou."""
    try:
        state_pdf_url = fetch_portal_bulletin_pdf_url(route_tracker=route_tracker)
        head = _head_meta(state_pdf_url, route_tracker=route_tracker)
        img_target = base_dir / "img" / "inea_mapa_balneabilidade.png"
        same_url = prev_meta.get("state_pdf_url") == state_pdf_url
        same_len = not head.get("content_length") or head.get("content_length") == prev_meta.get("state_pdf_len")
        if img_target.exists() and same_url and same_len:
            return state_pdf_url, prev_meta.get("state_pdf_page") or 13

        pdf_bytes, dl_meta = _download_bytes(state_pdf_url, timeout=55, route_tracker=route_tracker)
        if len(pdf_bytes) < 10000 or pdf_bytes[:4] != b"%PDF":
            return state_pdf_url, prev_meta.get("state_pdf_page") or 13

        reader = PdfReader(io.BytesIO(pdf_bytes))
        tart = MONITORED_POINTS_BBOX[0]
        for idx, page in enumerate(reader.pages):
            txt = page.extract_text() or ""
            if "RIO DAS OSTRAS" not in txt.upper():
                continue
            for img_obj in page.images:
                try:
                    img = Image.open(io.BytesIO(img_obj.data)).convert("RGB")
                    ratio = img.width / max(img.height, 1)
                    if not (600 <= img.width <= 2400 and 1.20 <= ratio <= 1.55):
                        continue
                    test_arr = np.array(img)
                    x1, y1, x2, y2 = _resolve_bbox_for_image(tart, img.width, img.height)
                    sub = test_arr[y1:y2, x1:x2]
                    g_px = np.sum((sub[:, :, 1] > 100) & (sub[:, :, 0] < 90) & (sub[:, :, 2] < 90))
                    r_px = np.sum((sub[:, :, 0] > 160) & (sub[:, :, 1] < 60) & (sub[:, :, 2] < 60))
                    if g_px > 40 or r_px > 40:
                        for rel_img in ("img/inea_mapa_balneabilidade.png", "assets/inea_mapa_balneabilidade.png"):
                            dst = base_dir / rel_img
                            if dst.parent.exists():
                                img.save(str(dst), format="PNG")
                        prev_meta["state_pdf_url"] = state_pdf_url
                        prev_meta["state_pdf_len"] = dl_meta.get("content_length")
                        prev_meta["state_pdf_page"] = idx + 1
                        return state_pdf_url, idx + 1
                except Exception:
                    continue
        return state_pdf_url, prev_meta.get("state_pdf_page") or 13
    except Exception as exc:
        print(f"   [Aviso] Mapa estadual complementar não atualizado: {exc}")
        return prev_meta.get("state_pdf_url"), prev_meta.get("state_pdf_page") or 13


def _compute_bulletin_age_days(data_iso: str | None, now_brt: datetime.datetime) -> int | None:
    if not data_iso or not re.match(r"^\d{4}-\d{2}-\d{2}$", str(data_iso)):
        return None
    try:
        dt = datetime.date.fromisoformat(str(data_iso))
        return max(0, (now_brt.date() - dt).days)
    except Exception:
        return None


def _preserve_previous_on_error(out_path: Path, prev_data: dict, err_msg: str, route: str) -> dict:
    """Em caso de falha de coleta, preserva o último boletim bom marcado como não atualizado."""
    now_u = datetime.datetime.now(datetime.timezone.utc)
    now_b = now_u.astimezone(BRT)
    age_days = _compute_bulletin_age_days(prev_data.get("data_coleta_iso"), now_b)

    preserved = dict(prev_data)
    preserved["portal_conectado"] = False
    preserved["idade_boletim_dias"] = age_days
    preserved["coleta_status"] = {
        "status": "erro_mantendo_cache",
        "atualizado_ok": False,
        "rota": route,
        "ultima_tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "ultima_tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
        "erro": str(err_msg)[:320],
        "ultimo_boletim_bom_br": prev_data.get("data_amostragem") or prev_data.get("data_coleta_br"),
        "idade_boletim_dias": age_days,
    }
    if prev_data:
        out_path.write_text(json.dumps(preserved, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"   [CACHE PRESERVADO] Último boletim bom ({preserved.get('data_amostragem')}, há {age_days} dia(s)) mantido com aviso de erro.")
    return preserved


# ==============================================================================
# 4. SINCRONIZAÇÃO PRINCIPAL
# ==============================================================================
def sync_portal_balneabilidade(data_dir=None, local_pdf_path=None, force_refresh_annual=False):
    if data_dir is None:
        data_dir = Path(__file__).resolve().parent.parent / "data"
    else:
        data_dir = Path(data_dir)
    base_dir = data_dir.parent

    out_path = data_dir / "balneabilidade.json"
    hist_path = data_dir / "balneabilidade_historico.json"
    cache_path = data_dir / ".baln_municipio_cache.json"

    prev_data = {}
    if out_path.exists():
        try:
            prev_data = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            prev_data = {}

    prev_hist = {}
    if hist_path.exists():
        try:
            prev_hist = json.loads(hist_path.read_text(encoding="utf-8"))
        except Exception:
            prev_hist = {}

    cache_meta = {}
    if cache_path.exists():
        try:
            cache_meta = json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            cache_meta = {}

    now_u = datetime.datetime.now(datetime.timezone.utc)
    now_b = now_u.astimezone(BRT)
    route_tracker = {"rota": "direto"}

    try:
        # 1) Descobre dinamicamente todos os links oficiais na página de Rio das Ostras
        print(f">> [INEA Sync] Consultando página municipal oficial: {INEA_MUNICIPIO_URL}")
        with _open_url_with_proxy(INEA_MUNICIPIO_URL, timeout=25, route_tracker=route_tracker) as resp:
            mun_html = resp.read().decode("utf-8", errors="replace")

        links = discover_inea_municipio_links(mun_html)
        ultimo_url = links.get("ultimo_boletim_url")
        if not ultimo_url and not (local_pdf_path and Path(local_pdf_path).exists()):
            raise RuntimeError("Link 'Último Boletim Divulgado' não encontrado em inea.rj.gov.br/rio-das-ostras/.")

        print(f"   Último boletim descoberto: {ultimo_url} (rota={route_tracker['rota']})")

        # 2) Lê o Último Boletim Divulgado (em memória, sem acumular PDFs no repositório)
        if local_pdf_path and Path(local_pdf_path).exists():
            boletim_bytes = Path(local_pdf_path).read_bytes()
        else:
            boletim_bytes, _ = _download_bytes(ultimo_url, timeout=35, route_tracker=route_tracker)
            if len(boletim_bytes) < 5000 or boletim_bytes[:4] != b"%PDF":
                raise RuntimeError(f"PDF municipal inválido ({len(boletim_bytes)} bytes).")

        bol_parsed = parse_municipio_boletim_pdf(boletim_bytes)
        data_iso = bol_parsed["data_coleta_iso"]
        data_br = bol_parsed["data_coleta_br"]
        data_extenso = bol_parsed["data_boletim_extenso"]
        boletim_num = bol_parsed["boletim_numero"]
        age_days = _compute_bulletin_age_days(data_iso, now_b)

        # Proteção contra downgrade se já houver boletim mais novo
        prev_iso = str(prev_data.get("data_coleta_iso") or "").strip()
        if re.match(r"^\d{4}-\d{2}-\d{2}$", prev_iso) and prev_iso > data_iso:
            print(f"   [AVISO] Boletim encontrado ({data_iso}) é anterior ao vigente ({prev_iso}); mantendo vigente.")
            return prev_data

        # 3) Histórico dos Boletins (ano corrente + anos anteriores com cache por URL)
        hist_urls = links.get("historico_urls_by_year") or {}
        current_year_str = str(data_iso[:4])
        anos_hist_parsed = dict(prev_hist.get("anos_resumo") or {})
        ano_corrente_data = prev_hist.get("ano_corrente") or {}
        cached_hist_urls = dict(cache_meta.get("historico_urls") or {})

        # Ano corrente: re-lê somente se URL mudou, ou data do boletim avançou, ou ainda não está sincronizado com data_iso
        cur_hist_url = hist_urls.get(current_year_str)
        if cur_hist_url:
            need_cur_hist = (
                force_refresh_annual
                or cached_hist_urls.get(current_year_str) != cur_hist_url
                or not ano_corrente_data.get("series_por_ponto")
                or str(ano_corrente_data.get("ultima_data_iso") or "") < data_iso
            )
            if need_cur_hist:
                print(f"   Atualizando histórico {current_year_str}: {cur_hist_url}")
                try:
                    h_bytes, _ = _download_bytes(cur_hist_url, timeout=40, route_tracker=route_tracker)
                    ano_corrente_data = parse_historico_anual_pdf(h_bytes, int(current_year_str))
                    ano_corrente_data["url_pdf"] = cur_hist_url
                    cached_hist_urls[current_year_str] = cur_hist_url
                    anos_hist_parsed[current_year_str] = {
                        "ano": current_year_str,
                        "url_pdf": cur_hist_url,
                        "total_campanhas": ano_corrente_data["total_campanhas"],
                        "primeira_data_iso": ano_corrente_data["primeira_data_iso"],
                        "ultima_data_iso": ano_corrente_data["ultima_data_iso"],
                        "resumo_por_ponto": ano_corrente_data["resumo_por_ponto"],
                    }
                except Exception as exc_hc:
                    print(f"   [Aviso] Falha ao ler histórico {current_year_str}: {exc_hc}")
            else:
                print(f"   Histórico {current_year_str} em cache já atualizado até {ano_corrente_data.get('ultima_data_iso')}.")

        # Anos anteriores recentes (2023..ano anterior): lê UMA única vez por URL (não busca PDF anual em toda sync!)
        recent_prev_years = sorted(
            [y for y in hist_urls.keys() if y.isdigit() and y < current_year_str and int(y) >= 2022],
            reverse=True,
        )
        for yr_s in recent_prev_years:
            y_url = hist_urls[yr_s]
            if (
                not force_refresh_annual
                and cached_hist_urls.get(yr_s) == y_url
                and yr_s in anos_hist_parsed
                and anos_hist_parsed[yr_s].get("resumo_por_ponto")
            ):
                continue
            print(f"   Extraindo histórico consolidado de {yr_s} (cache único por URL)...")
            try:
                yb, _ = _download_bytes(y_url, timeout=40, route_tracker=route_tracker)
                yp = parse_historico_anual_pdf(yb, int(yr_s))
                anos_hist_parsed[yr_s] = {
                    "ano": yr_s,
                    "url_pdf": y_url,
                    "total_campanhas": yp["total_campanhas"],
                    "primeira_data_iso": yp["primeira_data_iso"],
                    "ultima_data_iso": yp["ultima_data_iso"],
                    "resumo_por_ponto": yp["resumo_por_ponto"],
                }
                cached_hist_urls[yr_s] = y_url
            except Exception as exc_hy:
                print(f"   [Aviso] Histórico {yr_s} indisponível: {exc_hy}")

        # 4) Qualificação Anual Histórica (cache por URL — não baixa a cada sincronização)
        qual_url = links.get("qualificacao_anual_url")
        qual_data = prev_hist.get("qualificacao_anual") or {}
        if qual_url and (force_refresh_annual or cache_meta.get("qualificacao_url") != qual_url or not qual_data.get("por_praia")):
            print(f"   Extraindo Qualificação Anual oficial: {qual_url}")
            try:
                qb, _ = _download_bytes(qual_url, timeout=40, route_tracker=route_tracker)
                qual_data = parse_qualificacao_anual_pdf(qb)
                qual_data["url_pdf"] = qual_url
                cache_meta["qualificacao_url"] = qual_url
            except Exception as exc_q:
                print(f"   [Aviso] Falha na Qualificação Anual: {exc_q}")
        elif qual_data.get("ano_referencia"):
            print(f"   Qualificação Anual ({qual_data.get('ano_referencia')}) mantida do cache (URL inalterada).")

        # 5) Percentual de Boletins Próprios — PBP (cache por URL — não baixa a cada sincronização)
        pbp_url = links.get("pbp_url")
        pbp_data = prev_hist.get("pbp") or {}
        if pbp_url and (force_refresh_annual or cache_meta.get("pbp_url") != pbp_url or not pbp_data.get("por_praia")):
            print(f"   Extraindo Percentual de Boletins Próprios (PBP): {pbp_url}")
            try:
                pb, _ = _download_bytes(pbp_url, timeout=45, route_tracker=route_tracker)
                pbp_data = parse_pbp_pdf(pb, url_hint=pbp_url)
                pbp_data["url_pdf"] = pbp_url
                cache_meta["pbp_url"] = pbp_url
            except Exception as exc_pbp:
                print(f"   [Aviso] Falha no PBP: {exc_pbp}")
        elif pbp_data.get("ano_referencia"):
            print(f"   PBP ({pbp_data.get('ano_referencia')}) mantido do cache (URL inalterada).")

        # 6) Mapa Oficial de Localização dos Pontos de Amostragem (baixa somente se URL mudar ou não existir)
        mapa_pontos_url = links.get("mapa_pontos_url")
        mapa_pontos_local_rel = None
        if mapa_pontos_url:
            dst_mapa = base_dir / "img" / "inea_mapa_pontos_amostragem.jpg"
            if not dst_mapa.exists() or cache_meta.get("mapa_pontos_url") != mapa_pontos_url:
                try:
                    mb, _ = _download_bytes(mapa_pontos_url, timeout=35, route_tracker=route_tracker)
                    if len(mb) > 10000:
                        dst_mapa.parent.mkdir(parents=True, exist_ok=True)
                        dst_mapa.write_bytes(mb)
                        cache_meta["mapa_pontos_url"] = mapa_pontos_url
                        print(f"   Mapa oficial dos pontos de amostragem salvo ({len(mb)} bytes).")
                except Exception as exc_mp:
                    print(f"   [Aviso] Mapa dos pontos de amostragem não baixado: {exc_mp}")
            if dst_mapa.exists():
                mapa_pontos_local_rel = "img/inea_mapa_pontos_amostragem.jpg"

        # 7) Atualiza mapa colorido do boletim estadual (melhor esforço, não bloqueante)
        state_pdf_url, state_pdf_page = _refresh_state_map_if_needed(base_dir, data_dir, cache_meta, route_tracker)

        # 8) Monta pontos finais enriquecidos com histórico, tendência, qualificação anual (2025) e PBP (2025)
        prev_pts_by_code = {p.get("codigo"): p for p in (prev_data.get("pontos") or []) if p.get("codigo")}
        series_cur = ano_corrente_data.get("series_por_ponto") or {}
        resumo_cur = ano_corrente_data.get("resumo_por_ponto") or {}
        qual_por_praia = qual_data.get("por_praia") or {}
        qual_ano_ref = qual_data.get("ano_referencia")
        pbp_por_praia = pbp_data.get("por_praia") or {}
        pbp_ano_ref = pbp_data.get("ano_referencia")

        pontos_out = []
        for pt in bol_parsed["pontos"]:
            code = pt["codigo"]
            canon = pt["praia_curta"]
            prev_pt = prev_pts_by_code.get(code) or {}

            pt_series = list(series_cur.get(code) or [])
            # Garante que o boletim vigente conste na série do ano corrente caso o PDF histórico ainda não tenha sido republicado no mesmo minuto
            if not pt_series or pt_series[-1]["data_iso"] < data_iso:
                pt_series.append({"data_iso": data_iso, "data_br": data_br, "status": pt["status"]})

            tot_cur = len(pt_series)
            prop_cur = sum(1 for e in pt_series if e["status"] == "PRÓPRIA")
            pct_cur = round((prop_cur / tot_cur) * 100.0, 1) if tot_cur > 0 else None
            tend_cod, tend_lbl = compute_recent_trend(pt_series)

            # Qualificação anual oficial mais recente (ex.: 2025) — com ano explícito!
            q_hist = qual_por_praia.get(canon) or {}
            q_latest_yr = qual_ano_ref if (qual_ano_ref and qual_ano_ref in q_hist) else (max(q_hist.keys()) if q_hist else None)
            q_latest_val = q_hist.get(q_latest_yr) if q_latest_yr else None

            # PBP oficial mais recente (ex.: 2025) — com ano explícito!
            p_hist = pbp_por_praia.get(canon) or {}
            p_latest_yr = pbp_ano_ref if (pbp_ano_ref and pbp_ano_ref in p_hist) else (max(p_hist.keys()) if p_hist else None)
            p_latest_val = p_hist.get(p_latest_yr) if p_latest_yr else None

            pt_rec = {
                "praia": pt["praia"],
                "codigo": code,
                "codigo_seirhi": pt["codigo_seirhi"],
                "localizacao": pt["localizacao"],
                "status": pt["status"],
                "badge": pt["badge"],
                "tipo": pt["tipo"],
                "data_coleta_iso": data_iso,
                "data_coleta_br": data_br,
                "motivo": pt["motivo"],
                "praia_powerbi": prev_pt.get("praia_powerbi") or canon,
                "codigo_pbi": prev_pt.get("codigo_pbi") or code.replace("RO00", "RO0"),
                "categoria_anual": q_latest_val or prev_pt.get("categoria_anual") or "Não Categorizada",
                "ano_qualificacao": q_latest_yr or prev_pt.get("ano_qualificacao"),
                "pbp_anual_pct": p_latest_val if p_latest_val is not None else prev_pt.get("pbp_anual_pct"),
                "ano_pbp": p_latest_yr or prev_pt.get("ano_pbp") or prev_pt.get("ano_qualificacao"),
                "ano_corrente": current_year_str,
                "ano_corrente_total_boletins": tot_cur,
                "ano_corrente_proprios": prop_cur,
                "pct_proprios_ano_corrente": pct_cur,
                "tendencia_recente": tend_cod,
                "tendencia_label": tend_lbl,
                "ultimas_5_coletas": pt_series[-5:],
                "rh": prev_pt.get("rh") or "VIII",
                "circuito": prev_pt.get("circuito") or "Macaé e Rio das Ostras",
            }
            # Preserva coordenadas somente se já vieram de fonte cadastral oficial (nunca inventa)
            for coord_k in ("latitude", "longitude"):
                if prev_pt.get(coord_k) is not None:
                    pt_rec[coord_k] = prev_pt[coord_k]
            pontos_out.append(pt_rec)

        proprias_cnt = sum(1 for p in pontos_out if p["status"] == "PRÓPRIA")
        improprias_cnt = len(pontos_out) - proprias_cnt
        pct_proprias = round((proprias_cnt / len(pontos_out)) * 100)

        output = {
            "orgao": "Instituto Estadual do Ambiente - INEA",
            "sistema": "Portal Oficial INEA — Balneabilidade das Praias (Rio das Ostras)",
            "norma_tecnica": "Resolução CONAMA nº 274/2000 (Enterococos ≤ 100 NMP/100 mL em 4 de 5 coletas e < 400 NMP/100 mL na última coleta)",
            "url_pagina_municipio": INEA_MUNICIPIO_URL,
            "url_portal_inea": INEA_MUNICIPIO_URL,
            "url_portal_estadual": INEA_PORTAL_URL,
            "url_fonte": INEA_MUNICIPIO_URL,
            "url_boletim_pdf": ultimo_url or state_pdf_url,
            "url_boletim_municipio_pdf": ultimo_url,
            "url_boletim_estadual_pdf": state_pdf_url,
            "url_historico_ano_pdf": cur_hist_url,
            "url_qualificacao_anual_pdf": qual_url,
            "url_pbp_pdf": pbp_url,
            "url_mapa_pontos_inea": mapa_pontos_url,
            "mapa_pontos_local": mapa_pontos_local_rel,
            "mapa_pontos_credito": "INEA — Coordenadas Geográficas: SIRGAS 2000 · Fonte da Imagem: Google Earth",
            "url_seirhi": SEIRHI_URL,
            "url_powerbi": prev_data.get("url_powerbi"),
            "pagina_boletim_pdf": state_pdf_page or 13,
            "boletim_numero": boletim_num,
            "regiao_hidrografica": prev_data.get("regiao_hidrografica") or "RH-VIII (Macaé e das Ostras)",
            "circuito": prev_data.get("circuito") or "Macaé e Rio das Ostras",
            "data_amostragem": data_br,
            "data_coleta_iso": data_iso,
            "data_coleta_br": data_br,
            "data_boletim": data_extenso,
            "data_boletim_curta": data_br,
            "idade_boletim_dias": age_days,
            "total_pontos": len(pontos_out),
            "total_proprias": proprias_cnt,
            "total_improprias": improprias_cnt,
            "percentual_proprias": pct_proprias,
            "criterio_conama": "Segundo a Resolução CONAMA nº 274/2000, um ponto é considerado próprio para banho se, em pelo menos 4 das últimas 5 campanhas, a concentração de Enterococos estiver abaixo de 100 NMP/100 mL, e se o resultado da coleta mais recente for inferior a 400 NMP/100 mL.",
            "observacao_tecnica": "Evitar o banho de mar nas primeiras horas após a ocorrência de chuvas e próximo à saída de galerias de águas pluviais ou canais de drenagem.",
            "qualificacao_anual_resumo": {
                "ano_referencia": qual_ano_ref,
                "url_pdf": qual_url,
                "criterios_oficiais": QUALIFICACAO_CRITERIOS_INEA,
                "por_praia_ultimo_ano": {k: v.get(qual_ano_ref) for k, v in qual_por_praia.items() if qual_ano_ref in v},
            },
            "pbp_resumo": {
                "ano_referencia": pbp_ano_ref,
                "url_pdf": pbp_url,
                "observacao_oficial": pbp_data.get("observacao_oficial"),
                "criterio": pbp_data.get("criterio"),
                "por_praia_ultimo_ano": {k: v.get(pbp_ano_ref) for k, v in pbp_por_praia.items() if pbp_ano_ref in v},
            },
            "historico_links_por_ano": hist_urls,
            "portal_conectado": True,
            "atualizado_em": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "ultima_sincronizacao_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "ultima_sincronizacao_brt": now_b.strftime("%d/%m/%Y %H:%M"),
            "coleta_status": {
                "status": "ok",
                "atualizado_ok": True,
                "rota": route_tracker["rota"],
                "ultima_tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "ultima_tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
                "erro": None,
                "idade_boletim_dias": age_days,
            },
            "pontos": pontos_out,
        }

        confirmacao_ig = prev_data.get("confirmacao_instagram_inea") or {}
        if str(confirmacao_ig.get("data_iso") or "") >= str(data_iso or ""):
            output["confirmacao_instagram_inea"] = confirmacao_ig

        # Arquivo irmão com o histórico completo + qualificação histórica + PBP histórico
        historico_doc = {
            "fonte": "INEA — Instituto Estadual do Ambiente (Rio das Ostras)",
            "url_pagina_municipio": INEA_MUNICIPIO_URL,
            "atualizado_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "atualizado_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
            "boletim_vigente": {
                "numero": boletim_num,
                "data_iso": data_iso,
                "data_br": data_br,
                "idade_dias": age_days,
                "url_pdf": ultimo_url,
            },
            "links_historicos_disponiveis": hist_urls,
            "ano_corrente": ano_corrente_data,
            "anos_resumo": anos_hist_parsed,
            "qualificacao_anual": qual_data,
            "pbp": pbp_data,
            "mapa_pontos": {
                "url_oficial": mapa_pontos_url,
                "local": mapa_pontos_local_rel,
                "credito": "INEA — Coordenadas Geográficas: SIRGAS 2000 · Fonte da Imagem: Google Earth",
            },
        }

        cache_meta["historico_urls"] = cached_hist_urls
        cache_meta["ultimo_boletim_url"] = ultimo_url
        cache_meta["ultima_sync_utc"] = now_u.strftime("%Y-%m-%dT%H:%M:%SZ")

        out_path.write_text(json.dumps(output, indent=2, ensure_ascii=False), encoding="utf-8")
        hist_path.write_text(json.dumps(historico_doc, indent=2, ensure_ascii=False), encoding="utf-8")
        cache_path.write_text(json.dumps(cache_meta, indent=2, ensure_ascii=False), encoding="utf-8")

        print(
            f"   [SUCESSO] balneabilidade.json + balneabilidade_historico.json atualizados: "
            f"{proprias_cnt}/{len(pontos_out)} próprias ({pct_proprias}%) · Boletim Nº{boletim_num} ({data_br}, há {age_days}d) "
            f"· Qualificação {qual_ano_ref} · PBP {pbp_ano_ref}"
        )
        return output

    except Exception as exc:
        print(f"   [ERRO INEA] Falha na coleta de balneabilidade: {exc}")
        if prev_data:
            return _preserve_previous_on_error(out_path, prev_data, str(exc), route_tracker["rota"])
        raise


if __name__ == "__main__":
    sync_portal_balneabilidade()
