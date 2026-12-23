#!/usr/bin/env python3
"""
Coletor oficial do Índice de Qualidade do Ar (IQAr) do INEA (RJ).

Fonte oficial:
- Portal SIGQAr (INEA): https://portalsigqar.inea.rj.gov.br/servicos/indice-de-qualidade-do-ar
- Sistema Público de Monitoramento (AQMIS/INEA): https://qualidadedoar.inea.rj.gov.br/INEAPublico/

Regras obrigatórias:
- Rio das Ostras NÃO possui estação de monitoramento da qualidade do ar do INEA.
  Os dados são sempre identificados com o nome e o município real da estação (Macaé)
  e sua distância em km de Rio das Ostras.
- Escala oficial Resolução CONAMA nº 506/24 (adotada pelo INEA) e orientações oficiais
  de saúde do INEA, sem inventar recomendação médica.
- Se a coleta falhar ou a estação principal sair do ar, preserva o último dado bom
  com estação, horário e idade visíveis, marcado como desatualizado, sem substituir
  silenciosamente por outra estação/cidade e sem quebrar a sincronização.
"""

from __future__ import annotations

import http.cookiejar
import json
import math
import os
import re
import ssl
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BRT = timezone(timedelta(hours=-3))

RO_LAT = -22.5269
RO_LON = -41.9450

PORTAL_SIGQAR_URL = "https://portalsigqar.inea.rj.gov.br/servicos/indice-de-qualidade-do-ar"
AQMIS_BASE_URL = "https://qualidadedoar.inea.rj.gov.br/INEAPublico"

# Escala oficial do INEA (Resolução CONAMA nº 506/2024) verificada em
# https://portalsigqar.inea.rj.gov.br/assets/IQAR/tabela-quali-ar.jpg e
# https://qualidadedoar.inea.rj.gov.br/INEAPublico/DshBrdAQIRegion
IQAR_ESCALA_OFICIAL: List[Dict[str, Any]] = [
    {
        "nivel": "N1",
        "classificacao": "Boa",
        "iqar_min": 0,
        "iqar_max": 40,
        "cor_hex": "#00a24d",
        "orientacao_oficial": "A qualidade do ar é satisfatória e a poluição do ar representa pouco ou nenhum risco.",
    },
    {
        "nivel": "N2",
        "classificacao": "Moderada",
        "iqar_min": 41,
        "iqar_max": 80,
        "cor_hex": "#fede33",
        "orientacao_oficial": (
            "Pessoas de grupos sensíveis (crianças, idosos e pessoas com doenças respiratórias e cardíacas) "
            "podem apresentar sintomas como tosse seca e cansaço. A população, em geral, não é afetada."
        ),
    },
    {
        "nivel": "N3",
        "classificacao": "Ruim",
        "iqar_min": 81,
        "iqar_max": 120,
        "cor_hex": "#f58220",
        "orientacao_oficial": (
            "Toda a população pode apresentar sintomas como tosse seca, cansaço, ardor nos olhos, nariz e garganta. "
            "Pessoas de grupos sensíveis (crianças, idosos e pessoas com doenças respiratórias e cardíacas) "
            "podem apresentar efeitos mais sérios na saúde."
        ),
    },
    {
        "nivel": "N4",
        "classificacao": "Muito Ruim",
        "iqar_min": 121,
        "iqar_max": 200,
        "cor_hex": "#d71920",
        "orientacao_oficial": (
            "Toda a população pode apresentar agravamento dos sintomas como tosse seca, cansaço, ardor nos olhos, "
            "nariz e garganta e ainda falta de ar e respiração ofegante. Efeitos ainda mais graves à saúde de grupos "
            "sensíveis (crianças, idosos e pessoas com doenças respiratórias e cardíacas)."
        ),
    },
    {
        "nivel": "N5",
        "classificacao": "Péssima",
        "iqar_min": 201,
        "iqar_max": 400,
        "cor_hex": "#8b005d",
        "orientacao_oficial": (
            "Toda a população pode apresentar sérios riscos de manifestações de doenças respiratórias e cardiovasculares. "
            "Aumento de mortes prematuras em pessoas de grupos sensíveis."
        ),
    },
]

# Faixas oficiais de concentração por poluente (CONAMA 506/24 / tabela-quali-ar.jpg do INEA)
# Cada tupla: (C_ini, C_fin, I_ini, I_fin)
CONAMA_506_BREAKPOINTS: Dict[str, List[Tuple[float, float, int, int]]] = {
    "MP10": [(0, 45, 0, 40), (45, 100, 41, 80), (100, 150, 81, 120), (150, 250, 121, 200), (250, 600, 201, 400)],
    "MP2,5": [(0, 15, 0, 40), (15, 50, 41, 80), (50, 75, 81, 120), (75, 125, 121, 200), (125, 300, 201, 400)],
    "O3": [(0, 100, 0, 40), (100, 130, 41, 80), (130, 160, 81, 120), (160, 200, 121, 200), (200, 800, 201, 400)],
    "CO": [(0, 9, 0, 40), (9, 11, 41, 80), (11, 13, 81, 120), (13, 15, 121, 200), (15, 50, 201, 400)],
    "NO2": [(0, 200, 0, 40), (200, 240, 41, 80), (240, 320, 81, 120), (320, 1130, 121, 200), (1130, 3750, 201, 400)],
    "SO2": [(0, 40, 0, 40), (40, 50, 41, 80), (50, 125, 81, 120), (125, 800, 121, 200), (800, 2620, 201, 400)],
}

POLLUTANT_META: Dict[str, Dict[str, Any]] = {
    "O3": {
        "codigo": "O3",
        "nome": "Ozônio troposférico (O₃)",
        "unidade": "µg/m³",
        "periodo_media": "8h",
        "ams_param_id": "2130",
        "explicacao_curta": "Gás formado perto do solo quando poluentes de veículos e indústrias reagem com a luz solar forte; em excesso irrita olhos e vias respiratórias.",
    },
    "MP10": {
        "codigo": "MP10",
        "nome": "Partículas inaláveis (MP₁₀)",
        "unidade": "µg/m³",
        "periodo_media": "24h",
        "ams_param_id": "18",
        "explicacao_curta": "Poeira fina e fuligem menores que 10 micrômetros (poeira de vias, queimadas e obras) que podem alcançar os brônquios.",
    },
    "MP2,5": {
        "codigo": "MP2,5",
        "nome": "Partículas finas (MP₂,₅)",
        "unidade": "µg/m³",
        "periodo_media": "24h",
        "ams_param_id": "2129",
        "explicacao_curta": "Partículas microscópicas vindas sobretudo de fumaça de queimadas e combustão, capazes de atingir profundamente os pulmões.",
    },
    "CO": {
        "codigo": "CO",
        "nome": "Monóxido de carbono (CO)",
        "unidade": "ppm",
        "periodo_media": "8h",
        "ams_param_id": "3",
        "explicacao_curta": "Gás incolor gerado pela queima incompleta de combustíveis e biomassa; em níveis altos reduz o transporte de oxigênio no sangue.",
    },
    "NO2": {
        "codigo": "NO2",
        "nome": "Dióxido de nitrogênio (NO₂)",
        "unidade": "µg/m³",
        "periodo_media": "1h",
        "ams_param_id": "1465",
        "explicacao_curta": "Gás emitido por escapamentos de veículos, termelétricas e indústrias, associado a irritação das vias aéreas.",
    },
    "SO2": {
        "codigo": "SO2",
        "nome": "Dióxido de enxofre (SO₂)",
        "unidade": "µg/m³",
        "periodo_media": "24h",
        "ams_param_id": "23",
        "explicacao_curta": "Gás gerado na queima de combustíveis fósseis com enxofre e atividades industriais, que pode agravar sintomas de asma.",
    },
}

# Estações da Região Norte Fluminense (Macaé) — as mais próximas de Rio das Ostras na rede INEA
# Coordenadas oficiais extraídas do cadastro INEA (Dados Abertos RJ / AQMIS)
REGIONAL_STATIONS: List[Dict[str, Any]] = [
    {
        "station_id": 45,
        "nome": "Mc - Pesagro",
        "municipio": "Macaé",
        "regiao": "Região Norte Fluminense",
        "lat": -22.37608,
        "lon": -41.81199,
        "papel": "principal",
        "justificativa": (
            "Estação ativa do INEA na faixa urbana/litorânea de Macaé (21,6 km do centro de Rio das Ostras), "
            "mais representativa das condições costeiras urbanas da região — já que Rio das Ostras não tem estação própria "
            "e Mc - Imboassica encontra-se indisponível no INEA."
        ),
    },
    {
        "station_id": 47,
        "nome": "Mc - Fazenda Airis",
        "municipio": "Macaé",
        "regiao": "Região Norte Fluminense",
        "lat": -22.34553,
        "lon": -41.95513,
        "papel": "vizinha_conferencia",
        "justificativa": "Estação ativa mais próxima em linha reta (20,2 km), situada no interior de Macaé (conferência de gases O₃, CO, NO₂).",
    },
    {
        "station_id": 43,
        "nome": "Mc - Cabiúnas",
        "municipio": "Macaé",
        "regiao": "Região Norte Fluminense",
        "lat": -22.30866,
        "lon": -41.75297,
        "papel": "vizinha_conferencia",
        "justificativa": (
            "Única estação ativa de Macaé (31,3 km) que monitora material particulado (MP₁₀) e SO₂, "
            "além de O₃, CO e NO₂ — essencial para conferência de poeira/fumaça."
        ),
    },
    {
        "station_id": 44,
        "nome": "Mc - Fazenda Severina",
        "municipio": "Macaé",
        "regiao": "Região Norte Fluminense",
        "lat": -22.31468,
        "lon": -41.87710,
        "papel": "vizinha_conferencia",
        "justificativa": "Estação adicional ativa em Macaé (24,6 km) para conferência regional de O₃, CO e NO₂.",
    },
    {
        "station_id": 142,
        "nome": "Mc - Imboassica",
        "municipio": "Macaé",
        "regiao": "Região Norte Fluminense",
        "lat": -22.40500,
        "lon": -41.82500,
        "papel": "vizinha_monitorada",
        "justificativa": "Estação na divisa sul de Macaé (região da Lagoa de Imboassica, ~18 km), monitorada caso volte a operar no INEA.",
    },
]


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 1)


def classify_iqar(iqar_val: Optional[int]) -> Dict[str, Any]:
    """Classifica um valor numérico de IQAr na escala oficial CONAMA 506/24 do INEA."""
    if iqar_val is None or iqar_val < 0:
        return {
            "nivel": "N/D",
            "classificacao": "Indisponível",
            "iqar_min": None,
            "iqar_max": None,
            "cor_hex": "#64748B",
            "orientacao_oficial": "Dados insuficientes ou estação temporariamente fora do ar no sistema do INEA.",
        }
    for faixa in IQAR_ESCALA_OFICIAL:
        if faixa["iqar_min"] <= iqar_val <= faixa["iqar_max"]:
            return dict(faixa)
    if iqar_val > 400:
        top = dict(IQAR_ESCALA_OFICIAL[-1])
        return top
    return dict(IQAR_ESCALA_OFICIAL[0])


def calculate_pollutant_iqar(pollutant: str, concentration: float) -> Optional[int]:
    """Calcula o sub-índice IQAr (CONAMA 506/24 / INEA) a partir da concentração física."""
    key = normalize_pollutant_code(pollutant)
    table = CONAMA_506_BREAKPOINTS.get(key)
    if not table or concentration is None or concentration < 0:
        return None
    for c_ini, c_fin, i_ini, i_fin in table:
        if concentration <= c_fin:
            val = i_ini + ((i_fin - i_ini) / (c_fin - c_ini)) * (concentration - c_ini)
            return int(round(val))
    c_ini, c_fin, i_ini, i_fin = table[-1]
    val = i_ini + ((i_fin - i_ini) / (c_fin - c_ini)) * (concentration - c_ini)
    return int(round(val))


def normalize_pollutant_code(raw: str) -> str:
    s = (raw or "").strip().upper().replace(" ", "")
    s = s.replace("PM10", "MP10").replace("PM2.5", "MP2,5").replace("PM2,5", "MP2,5").replace("MP2.5", "MP2,5")
    if s in ("O3", "CO", "NO2", "SO2", "MP10", "MP2,5"):
        return s
    return (raw or "").strip()


def _strip_html(raw: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", str(raw or ""))).strip()


def _parse_int_cell(raw: str) -> Optional[int]:
    txt = _strip_html(raw)
    if not txt or txt.lower() in ("-", "n/a", "n/d", "none"):
        return None
    m = re.search(r"-?\d+", txt)
    if not m:
        return None
    v = int(m.group(0))
    return v if v >= 0 else None


def _parse_float_br(raw: str) -> Optional[float]:
    txt = _strip_html(raw).replace(" ", "")
    if not txt or txt.lower() in ("-", "n/a", "n/d", "none"):
        return None
    txt = txt.replace(".", "").replace(",", ".") if ("," in txt and "." in txt) else txt.replace(",", ".")
    try:
        return round(float(txt), 2)
    except ValueError:
        return None


def _parse_brt_timestamp(raw: str) -> Optional[datetime]:
    """Interpreta carimbo ISO local BRT retornado pelo AQMIS (ex.: 2026-12-23T19:00:00)."""
    if not raw:
        return None
    m = re.search(r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})", str(raw))
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1), "%Y-%m-%dT%H:%M:%S").replace(tzinfo=BRT)
    except ValueError:
        return None


def compute_recent_trend(history: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Calcula tendência recente (melhora / estável / piora) a partir da série horária real."""
    valid = [h for h in history if h.get("iqar") is not None]
    if len(valid) < 4:
        return {
            "direcao": "indisponivel",
            "rotulo": "Série insuficiente para tendência",
            "delta_iqar": None,
            "media_recente_3h": None,
            "media_anterior_3h": None,
            "amostras_validas": len(valid),
        }
    recent = valid[-3:]
    prev = valid[-6:-3] if len(valid) >= 6 else valid[:-3]
    avg_rec = sum(x["iqar"] for x in recent) / len(recent)
    avg_prev = sum(x["iqar"] for x in prev) / len(prev)
    delta = round(avg_rec - avg_prev, 1)
    if delta <= -4.0:
        direcao, rotulo = "melhora", f"Tendência de melhora ({delta:+.1f} pts nas últimas horas)"
    elif delta >= 4.0:
        direcao, rotulo = "piora", f"Tendência de piora ({delta:+.1f} pts nas últimas horas)"
    else:
        direcao, rotulo = "estavel", f"Estável nas últimas horas ({delta:+.1f} pts)"
    return {
        "direcao": direcao,
        "rotulo": rotulo,
        "delta_iqar": delta,
        "media_recente_3h": round(avg_rec, 1),
        "media_anterior_3h": round(avg_prev, 1),
        "amostras_validas": len(valid),
    }


def _build_opener() -> urllib.request.OpenerDirector:
    ctx = ssl._create_unverified_context()
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(
        urllib.request.HTTPSHandler(context=ctx),
        urllib.request.HTTPCookieProcessor(cj),
    )
    op.addheaders = [
        ("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36"),
        ("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8"),
    ]
    return op


def _build_proxy_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


class _AqmisClient:
    """Cliente HTTP para o AQMIS/INEA com suporte a rota direta ou proxy (INEA_PROXY_URL) mantendo cookies de sessão."""

    def __init__(self, proxy_url: Optional[str] = None) -> None:
        self.proxy_url = (proxy_url or "").strip() or None
        self.opener = _build_opener()
        self.proxy_cookies: Dict[str, str] = {}

    def fetch_text(self, url: str, ajax: bool = False, timeout: int = 20) -> str:
        if not self.proxy_url:
            headers = {}
            if ajax:
                headers["X-Requested-With"] = "XMLHttpRequest"
                headers["Accept"] = "application/json, text/javascript, */*; q=0.01"
            else:
                headers["Accept"] = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
            req = urllib.request.Request(url, headers=headers)
            with self.opener.open(req, timeout=timeout) as r:
                return r.read().decode("utf-8", "ignore")

        proxied = _build_proxy_url(self.proxy_url, url)
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36",
        }
        if ajax:
            headers["X-Proxy-Ajax"] = "1"
            headers["Accept"] = "application/json, text/javascript, */*; q=0.01"
        if self.proxy_cookies:
            headers["X-Proxy-Cookie"] = "; ".join(f"{k}={v}" for k, v in self.proxy_cookies.items())
        req = urllib.request.Request(proxied, headers=headers)
        with self.opener.open(req, timeout=timeout) as r:
            sc_hdr = r.headers.get("X-Proxy-Set-Cookie") or ""
            if sc_hdr:
                for pair in sc_hdr.split(";"):
                    pair = pair.strip()
                    if "=" in pair:
                        ck, cv = pair.split("=", 1)
                        ck = ck.strip()
                        if ck and ck.lower() not in ("path", "domain", "expires", "max-age", "samesite", "secure", "httponly"):
                            self.proxy_cookies[ck] = cv.strip()
            return r.read().decode("utf-8", "ignore")


def _fetch_text(client: Any, url: str, ajax: bool = False, timeout: int = 20) -> str:
    if isinstance(client, _AqmisClient):
        return client.fetch_text(url, ajax=ajax, timeout=timeout)
    headers = {}
    if ajax:
        headers["X-Requested-With"] = "XMLHttpRequest"
        headers["Accept"] = "application/json, text/javascript, */*; q=0.01"
    else:
        headers["Accept"] = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    req = urllib.request.Request(url, headers=headers)
    with client.open(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "ignore")


def _fetch_station_concentrations(
    opener: urllib.request.OpenerDirector,
    station_id: int,
    pollutant_codes: List[str],
    now_brt: datetime,
) -> Dict[str, Dict[str, Any]]:
    """
    Busca as concentrações físicas horárias mais recentes (µg/m³ / ppm) via AMSTabularData,
    consultando um poluente por vez para eliminar qualquer risco de troca de colunas quando
    algum sensor estiver sem leitura.
    """
    start_d = (now_brt - timedelta(days=1)).strftime("%Y-%m-%d")
    end_d = now_brt.strftime("%Y-%m-%d")
    out: Dict[str, Dict[str, Any]] = {}

    for code in pollutant_codes:
        pcode = normalize_pollutant_code(code)
        meta = POLLUTANT_META.get(pcode)
        if not meta or not meta.get("ams_param_id"):
            continue
        q = urllib.parse.urlencode({
            "aStationType": "-1",
            "aSites": str(station_id),
            "aParameters": meta["ams_param_id"],
            "aStartDate": start_d,
            "aEndDate": end_d,
            "aShowRawData": "False",
            "anAvgPeriod": "1",
            "aDataSouce": "1",
            "aAvgType": "1",
            "gridId": "TabularTimeGrid",
            "_search": "false",
            "rows": "60",
            "page": "1",
            "sidx": "",
            "sord": "asc",
        })
        try:
            raw = _fetch_text(opener, f"{AQMIS_BASE_URL}/AMSTabularData/GridData?{q}", ajax=True, timeout=15)
            rows = (json.loads(raw) or {}).get("rows") or []
        except Exception:
            continue

        pts: List[Tuple[datetime, float]] = []
        for row in rows:
            cell = row.get("cell") or []
            if len(cell) < 4:
                continue
            dt_row = _parse_brt_timestamp(cell[2])
            val = _parse_float_br(cell[3])
            if dt_row and val is not None:
                pts.append((dt_row, val))

        if not pts:
            continue

        pts.sort(key=lambda x: x[0])
        last_dt, last_val = pts[-1]
        period = meta["periodo_media"]
        win_h = 8 if period == "8h" else (24 if period == "24h" else 1)
        cutoff = last_dt - timedelta(hours=win_h)
        win_vals = [v for dt_p, v in pts if dt_p > cutoff]
        min_req = 1 if win_h == 1 else (4 if win_h == 8 else 12)
        avg_val = round(sum(win_vals) / len(win_vals), 2) if len(win_vals) >= min_req else None

        out[pcode] = {
            "concentracao_1h": last_val,
            "concentracao_media_periodo": avg_val,
            "amostras_periodo": len(win_vals),
            "unidade": meta["unidade"],
            "periodo_media": period,
            "medicao_conc_brt": last_dt.strftime("%d/%m/%Y %H:%M BRT"),
            "medicao_conc_utc": last_dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    return out


def fetch_regional_stations_live(
    now_utc: Optional[datetime] = None,
    proxy_url: Optional[str] = None,
) -> Dict[str, Any]:
    """Executa coleta ao vivo no AQMIS oficial do INEA para as estações da região de Rio das Ostras."""
    now_u = now_utc or datetime.now(timezone.utc)
    now_b = now_u.astimezone(BRT)
    opener = _AqmisClient(proxy_url=proxy_url)

    # 1. Bootstrap de sessão pública (cookies ASP.NET + __RequestVerificationToken)
    _fetch_text(opener, f"{AQMIS_BASE_URL}/", ajax=False, timeout=20)

    # 2. Data/hora global mais recente reportada pela rede AQMIS
    last_reported_utc: Optional[datetime] = None
    try:
        raw_dt = _fetch_text(opener, f"{AQMIS_BASE_URL}/AQIEPAUpdater/GetAllStationLastReportedDate", ajax=True, timeout=15)
        m_ep = re.search(r"Date\((\d+)\)", raw_dt)
        if m_ep:
            last_reported_utc = datetime.fromtimestamp(int(m_ep.group(1)) / 1000.0, tz=timezone.utc)
    except Exception:
        pass

    # 3. Grade estadual ao vivo (CurrentAQIOption) — conferência cruzada
    grid_url = (
        f"{AQMIS_BASE_URL}/DshBrdAQIRegion/GetGridData?"
        "anAQIRadioOption=CurrentAQIOption&aBulletinDate=&gridId=AQIByRegionGrid&Context_Bootstrap_Flag=true"
        "&_search=false&rows=200&page=1&sidx=IDREGION%20asc%2C%20aqivalue&sord=desc"
    )
    grid_raw = _fetch_text(opener, grid_url, ajax=True, timeout=20)
    grid_json = json.loads(grid_raw)
    grid_by_id: Dict[int, Dict[str, Any]] = {}
    for row in grid_json.get("rows") or []:
        c = row.get("cell") or []
        if len(c) < 11:
            continue
        try:
            sid = int(c[2])
        except Exception:
            continue
        grid_by_id[sid] = {
            "nome_grid": _strip_html(c[5]),
            "municipio_grid": _strip_html(c[6]),
            "classificacao_grid": _strip_html(c[7]),
            "iqar_grid": _parse_int_cell(c[8]),
            "poluente_grid": normalize_pollutant_code(_strip_html(c[9])),
            "ocorrencia_grid_dt": _parse_brt_timestamp(c[10]),
        }

    stations_out: List[Dict[str, Any]] = []
    for cfg in REGIONAL_STATIONS:
        sid = cfg["station_id"]
        dist_km = haversine_km(RO_LAT, RO_LON, cfg["lat"], cfg["lon"])
        ginfo = grid_by_id.get(sid, {})

        # Detalhe geral da estação (IQAr atual, poluente dominante, carimbo BRT)
        overall_raw = _fetch_text(
            opener,
            f"{AQMIS_BASE_URL}/DshBrdAQIContent/GetOverallData?StationKey={sid}&HistoricalDate=&IndexType=current",
            ajax=True,
            timeout=18,
        )
        overall = json.loads(overall_raw)
        aqi_raw = overall.get("AQI")
        iqar_val = int(aqi_raw) if isinstance(aqi_raw, (int, float)) and aqi_raw >= 0 else ginfo.get("iqar_grid")
        dom_pol = normalize_pollutant_code(overall.get("paramName") or ginfo.get("poluente_grid") or "")
        if dom_pol in ("", "-"):
            dom_pol = None

        # Ordem exata dos poluentes da estação (via ShowStationAQI)
        show_html = _fetch_text(opener, f"{AQMIS_BASE_URL}/DshBrdAQI/ShowStationAQI?aStationId={sid}", ajax=False, timeout=18)
        m_sel = re.search(rf'name="stationParameters{sid}"[^>]*>(.*?)</select>', show_html, re.S)
        station_pols: List[str] = []
        if m_sel:
            for val, lbl in re.findall(r'value="([^"]+)">([^<]+)', m_sel.group(1)):
                if val != "-1":
                    station_pols.append(normalize_pollutant_code(lbl))

        # Série horária das últimas 24h por poluente (sub-índices IQAr reais)
        var_url = (
            f"{AQMIS_BASE_URL}/DshBrdAQIContent/GetVariationParamGridData?"
            f"StationKey={sid}&HistoricalDate=&IndexType=current&gridId=StationGrid_{sid}&_search=false&rows=50&page=1&sidx=&sord=asc"
        )
        var_raw = _fetch_text(opener, var_url, ajax=True, timeout=18)
        var_json = json.loads(var_raw)
        var_rows = var_json.get("rows") or []

        history_24h: List[Dict[str, Any]] = []
        latest_subindices: Dict[str, Optional[int]] = {p: None for p in station_pols}
        latest_valid_dt_brt: Optional[datetime] = None

        for vrow in var_rows:
            cell = vrow.get("cell") or []
            if len(cell) < 4:
                continue
            dt_b = _parse_brt_timestamp(cell[2])
            if not dt_b:
                continue
            subs: Dict[str, Optional[int]] = {}
            max_sub: Optional[int] = None
            max_pol: Optional[str] = None
            for idx, pcode in enumerate(station_pols):
                col_i = 3 + idx
                sv = _parse_int_cell(cell[col_i]) if col_i < len(cell) else None
                subs[pcode] = sv
                if sv is not None and (max_sub is None or sv > max_sub):
                    max_sub = sv
                    max_pol = pcode
            if max_sub is not None:
                latest_valid_dt_brt = dt_b
                latest_subindices = subs
            history_24h.append({
                "hora_brt": dt_b.strftime("%d/%m %H:%M"),
                "medicao_brt": dt_b.strftime("%d/%m/%Y %H:%M BRT"),
                "medicao_utc": dt_b.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "iqar": max_sub,
                "poluente_dominante": max_pol,
                "subindices": subs,
            })

        # Concentrações físicas (µg/m³ e ppm) apenas para estações ativas (principal + conferência)
        conc_map: Dict[str, Dict[str, Any]] = {}
        if iqar_val is not None and station_pols and cfg["papel"] in ("principal", "vizinha_conferencia"):
            conc_map = _fetch_station_concentrations(opener, sid, station_pols, now_b)

        # Data/hora oficial da medição (em BRT e UTC)
        meas_dt_brt = latest_valid_dt_brt or ginfo.get("ocorrencia_grid_dt")
        if meas_dt_brt is None and iqar_val is not None and last_reported_utc is not None:
            meas_dt_brt = last_reported_utc.astimezone(BRT)
        meas_dt_utc = meas_dt_brt.astimezone(timezone.utc) if meas_dt_brt else None
        age_hours = round((now_u - meas_dt_utc).total_seconds() / 3600.0, 2) if meas_dt_utc else None

        online = iqar_val is not None
        cls_info = classify_iqar(iqar_val)

        # Lista detalhada de poluentes medidos na estação
        poluentes_detalhe: List[Dict[str, Any]] = []
        for pcode in station_pols:
            meta = POLLUTANT_META.get(pcode, {
                "codigo": pcode,
                "nome": pcode,
                "unidade": "µg/m³",
                "periodo_media": "24h",
                "explicacao_curta": "",
            })
            cinfo = conc_map.get(pcode, {})
            sub_val = latest_subindices.get(pcode)
            sub_cls = classify_iqar(sub_val)
            poluentes_detalhe.append({
                "codigo": pcode,
                "nome": meta["nome"],
                "unidade": meta["unidade"],
                "periodo_media": meta["periodo_media"],
                "iqar_subindice": sub_val,
                "classificacao_subindice": sub_cls["classificacao"],
                "concentracao_1h": cinfo.get("concentracao_1h"),
                "concentracao_media_periodo": cinfo.get("concentracao_media_periodo"),
                "amostras_periodo": cinfo.get("amostras_periodo"),
                "medicao_conc_brt": cinfo.get("medicao_conc_brt"),
                "dominante": bool(dom_pol and pcode == dom_pol),
                "explicacao_curta": meta["explicacao_curta"],
            })

        dom_meta = POLLUTANT_META.get(dom_pol or "", None)
        tendencia = compute_recent_trend(history_24h)

        stations_out.append({
            "station_id": sid,
            "nome": cfg["nome"],
            "municipio": cfg["municipio"],
            "regiao": cfg["regiao"],
            "lat": cfg["lat"],
            "lon": cfg["lon"],
            "distancia_rio_das_ostras_km": dist_km,
            "papel": cfg["papel"],
            "justificativa_escolha": cfg["justificativa"],
            "online": online,
            "status_estacao": "online" if online else "fora_do_ar",
            "iqar": iqar_val,
            "nivel": cls_info["nivel"],
            "classificacao": cls_info["classificacao"],
            "cor_hex": cls_info["cor_hex"],
            "orientacao_oficial": cls_info["orientacao_oficial"],
            "poluente_dominante": dom_pol,
            "poluente_dominante_nome": dom_meta["nome"] if dom_meta else None,
            "poluente_dominante_explicacao": dom_meta["explicacao_curta"] if dom_meta else None,
            "poluente_dominante_periodo_media": dom_meta["periodo_media"] if dom_meta else None,
            "medicao_utc": meas_dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ") if meas_dt_utc else None,
            "medicao_brt": meas_dt_brt.strftime("%d/%m/%Y %H:%M BRT") if meas_dt_brt else None,
            "idade_medicao_horas": age_hours,
            "desatualizado_medicao": bool(age_hours is None or age_hours > 6.0),
            "poluentes_medidos": station_pols,
            "poluentes": poluentes_detalhe,
            "tendencia_24h": tendencia,
            "historico_24h": history_24h,
        })

    return {
        "last_reported_utc": last_reported_utc.strftime("%Y-%m-%dT%H:%M:%SZ") if last_reported_utc else None,
        "total_estacoes_rede_rj": len(grid_by_id),
        "estacoes": stations_out,
    }


def _recompute_age_hours(iso_utc: Optional[str], now_u: datetime) -> Optional[float]:
    if not iso_utc:
        return None
    try:
        dt = datetime.fromisoformat(iso_utc.replace("Z", "+00:00"))
        return round((now_u - dt).total_seconds() / 3600.0, 2)
    except Exception:
        return None


def build_iqar_payload(
    live_result: Optional[Dict[str, Any]],
    previous_payload: Optional[Dict[str, Any]] = None,
    rota: str = "direto",
    erro: Optional[str] = None,
    now_utc: Optional[datetime] = None,
) -> Dict[str, Any]:
    """
    Monta o JSON final data/inea_iqar.json aplicando rigorosamente as regras de:
    - transparência de estação/município (nunca apresenta Macaé como medição de Rio das Ostras);
    - preservação do último dado bom em caso de falha de coleta;
    - declaração explícita quando a estação principal sai do ar (sem substituição silenciosa).
    """
    now_u = now_utc or datetime.now(timezone.utc)
    now_b = now_u.astimezone(BRT)

    # Caso 1: Falha total na coleta -> preserva o último JSON bom marcado como desatualizado
    if live_result is None:
        if previous_payload and isinstance(previous_payload, dict) and previous_payload.get("estacao_principal"):
            preserved = json.loads(json.dumps(previous_payload))
            princ = preserved.get("estacao_principal") or {}
            age_h = _recompute_age_hours(princ.get("medicao_utc"), now_u)
            princ["idade_medicao_horas"] = age_h
            princ["desatualizado_medicao"] = True
            preserved["desatualizado"] = True
            preserved["coleta_status"] = {
                "atualizado_ok": False,
                "rota": rota,
                "tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
                "ultima_coleta_sucesso_utc": (previous_payload.get("coleta_status") or {}).get("ultima_coleta_sucesso_utc")
                or previous_payload.get("coletado_em_utc"),
                "erro": erro or "Falha ao consultar sistema oficial de qualidade do ar do INEA.",
                "aviso": "Último dado válido preservado e marcado como desatualizado devido a falha na coleta.",
            }
            return preserved

        return {
            "schema_version": 1,
            "fonte": "INEA — Sistema Integrado de Gestão da Qualidade do Ar (SIGQAr / AQMIS)",
            "credito": "INEA-RJ (portalsigqar.inea.rj.gov.br · qualidadedoar.inea.rj.gov.br)",
            "url_oficial": PORTAL_SIGQAR_URL,
            "url_painel_vivo": f"{AQMIS_BASE_URL}/DshBrdAQIRegion",
            "aviso_representatividade": (
                "Rio das Ostras não possui estação de monitoramento da qualidade do ar do INEA. "
                "O índice exibido utiliza a estação oficial ativa mais próxima na faixa urbana/litorânea de Macaé."
            ),
            "coletado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "coletado_em_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
            "desatualizado": True,
            "estacao_principal_online": False,
            "estacao_principal": None,
            "estacoes_vizinhas": [],
            "escala_oficial": IQAR_ESCALA_OFICIAL,
            "coleta_status": {
                "atualizado_ok": False,
                "rota": rota,
                "tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
                "erro": erro or "Sem dados disponíveis.",
            },
        }

    # Caso 2: Coleta bem-sucedida
    estacoes = live_result.get("estacoes") or []
    principal_live = next((e for e in estacoes if e.get("papel") == "principal"), estacoes[0] if estacoes else None)
    vizinhas_live = [e for e in estacoes if e is not principal_live]

    prev_princ = (previous_payload or {}).get("estacao_principal") if isinstance(previous_payload, dict) else None
    prev_last_good = (previous_payload or {}).get("ultimo_dado_bom_principal") if isinstance(previous_payload, dict) else None
    if prev_last_good is None and isinstance(prev_princ, dict) and prev_princ.get("iqar") is not None:
        prev_last_good = prev_princ

    principal_online = bool(principal_live and principal_live.get("online"))
    ultimo_bom_principal: Optional[Dict[str, Any]] = None
    aviso_principal: Optional[str] = None

    if principal_online:
        estacao_principal_final = principal_live
        ultimo_bom_principal = {
            "station_id": principal_live["station_id"],
            "nome": principal_live["nome"],
            "municipio": principal_live["municipio"],
            "distancia_rio_das_ostras_km": principal_live["distancia_rio_das_ostras_km"],
            "iqar": principal_live["iqar"],
            "nivel": principal_live["nivel"],
            "classificacao": principal_live["classificacao"],
            "cor_hex": principal_live["cor_hex"],
            "orientacao_oficial": principal_live["orientacao_oficial"],
            "poluente_dominante": principal_live["poluente_dominante"],
            "poluente_dominante_nome": principal_live["poluente_dominante_nome"],
            "poluente_dominante_explicacao": principal_live["poluente_dominante_explicacao"],
            "poluente_dominante_periodo_media": principal_live["poluente_dominante_periodo_media"],
            "medicao_utc": principal_live["medicao_utc"],
            "medicao_brt": principal_live["medicao_brt"],
            "poluentes": principal_live["poluentes"],
            "tendencia_24h": principal_live["tendencia_24h"],
            "historico_24h": principal_live["historico_24h"],
        }
    else:
        # REGRA OBRIGATÓRIA: estação principal fora do ar SE DECLARA — nunca substituir silenciosamente por outra cidade/estação!
        aviso_principal = (
            f"A estação principal {principal_live['nome']} ({principal_live['municipio']}) está temporariamente fora do ar "
            f"(Indisponível) no sistema do INEA. Mantemos a última medição válida registrada marcada como desatualizada, "
            f"sem substituição silenciosa."
        )
        estacao_principal_final = dict(principal_live)
        estacao_principal_final["online"] = False
        estacao_principal_final["status_estacao"] = "fora_do_ar"
        estacao_principal_final["desatualizado_medicao"] = True
        if isinstance(prev_last_good, dict) and prev_last_good.get("iqar") is not None:
            age_h = _recompute_age_hours(prev_last_good.get("medicao_utc"), now_u)
            estacao_principal_final["iqar"] = prev_last_good.get("iqar")
            estacao_principal_final["nivel"] = prev_last_good.get("nivel")
            estacao_principal_final["classificacao"] = prev_last_good.get("classificacao")
            estacao_principal_final["cor_hex"] = prev_last_good.get("cor_hex")
            estacao_principal_final["orientacao_oficial"] = prev_last_good.get("orientacao_oficial")
            estacao_principal_final["poluente_dominante"] = prev_last_good.get("poluente_dominante")
            estacao_principal_final["poluente_dominante_nome"] = prev_last_good.get("poluente_dominante_nome")
            estacao_principal_final["poluente_dominante_explicacao"] = prev_last_good.get("poluente_dominante_explicacao")
            estacao_principal_final["poluente_dominante_periodo_media"] = prev_last_good.get("poluente_dominante_periodo_media")
            estacao_principal_final["medicao_utc"] = prev_last_good.get("medicao_utc")
            estacao_principal_final["medicao_brt"] = prev_last_good.get("medicao_brt")
            estacao_principal_final["idade_medicao_horas"] = age_h
            estacao_principal_final["poluentes"] = prev_last_good.get("poluentes") or []
            estacao_principal_final["tendencia_24h"] = prev_last_good.get("tendencia_24h")
            estacao_principal_final["historico_24h"] = prev_last_good.get("historico_24h") or []
            estacao_principal_final["usando_ultimo_dado_bom"] = True
            ultimo_bom_principal = prev_last_good
        else:
            estacao_principal_final["usando_ultimo_dado_bom"] = False

    desatualizado_geral = (not principal_online) or bool(estacao_principal_final.get("desatualizado_medicao"))

    return {
        "schema_version": 1,
        "fonte": "INEA — Sistema Integrado de Gestão da Qualidade do Ar (SIGQAr / AQMIS)",
        "credito": "INEA-RJ (portalsigqar.inea.rj.gov.br · qualidadedoar.inea.rj.gov.br)",
        "base_legal": "Resolução CONAMA nº 506/2024 (atualização da CONAMA nº 491/2018)",
        "url_oficial": PORTAL_SIGQAR_URL,
        "url_painel_vivo": f"{AQMIS_BASE_URL}/DshBrdAQIRegion",
        "frequencia_fonte": "Horária (rede automática INEA / AQMIS)",
        "municipio_referencia_portal": "Rio das Ostras - RJ",
        "possui_estacao_em_rio_das_ostras": False,
        "aviso_representatividade": (
            "Rio das Ostras não possui estação de monitoramento da qualidade do ar do INEA. "
            "O índice exibido refere-se à medição oficial da estação Mc - Pesagro em Macaé (21,6 km, faixa urbana/litorânea), "
            "acompanhada das estações vizinhas de Macaé (Fazenda Airis a 20,2 km e Cabiúnas a 31,3 km com MP₁₀) como conferência regional."
        ),
        "coletado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "coletado_em_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
        "ultima_leitura_rede_rj_utc": live_result.get("last_reported_utc"),
        "total_estacoes_rede_rj": live_result.get("total_estacoes_rede_rj"),
        "desatualizado": desatualizado_geral,
        "estacao_principal_online": principal_online,
        "aviso_estacao_principal": aviso_principal,
        "estacao_principal": estacao_principal_final,
        "estacoes_vizinhas": vizinhas_live,
        "ultimo_dado_bom_principal": ultimo_bom_principal,
        "escala_oficial": IQAR_ESCALA_OFICIAL,
        "coleta_status": {
            "atualizado_ok": True,
            "rota": rota,
            "tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
            "ultima_coleta_sucesso_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "erro": None,
        },
    }


def _sanitize_error(msg: str, proxy_url: Optional[str] = None) -> str:
    """Remove qualquer vestígio da URL/token do proxy de mensagens de erro ou logs."""
    out = str(msg or "")
    if proxy_url:
        out = out.replace(proxy_url, "[INEA_PROXY_URL]")
    out = re.sub(r"token=[^&\s'\"]+", "token=[REDACTED]", out, flags=re.I)
    return out


def sync_inea_iqar(data_dir: str | Path, now_utc: Optional[datetime] = None) -> Dict[str, Any]:
    """Sincroniza data/inea_iqar.json (direto + fallback via INEA_PROXY_URL) com preservação segura em falha."""
    data_path = Path(data_dir)
    data_path.mkdir(parents=True, exist_ok=True)
    out_file = data_path / "inea_iqar.json"

    previous: Optional[Dict[str, Any]] = None
    if out_file.exists():
        try:
            previous = json.loads(out_file.read_text(encoding="utf-8"))
        except Exception:
            previous = None

    proxy_url = (os.environ.get("INEA_PROXY_URL") or "").strip() or None
    live: Optional[Dict[str, Any]] = None
    rota = "direto"
    last_err: Optional[str] = None

    try:
        live = fetch_regional_stations_live(now_utc=now_utc, proxy_url=None)
        rota = "direto"
    except Exception as exc_direct:
        last_err = _sanitize_error(f"{type(exc_direct).__name__}: {exc_direct}", proxy_url)
        if proxy_url:
            try:
                live = fetch_regional_stations_live(now_utc=now_utc, proxy_url=proxy_url)
                rota = "proxy_cloudflare"
                last_err = None
            except Exception as exc_proxy:
                last_err = _sanitize_error(
                    f"direto=({last_err}); proxy=({type(exc_proxy).__name__}: {exc_proxy})",
                    proxy_url,
                )
                rota = "falha_direto_e_proxy"
        else:
            rota = "falha_direto"

    if live is not None:
        payload = build_iqar_payload(live, previous_payload=previous, rota=rota, erro=None, now_utc=now_utc)
        princ = payload.get("estacao_principal") or {}
        print(
            f"[INEA IQAr] OK (rota={rota}) | {princ.get('nome')} ({princ.get('municipio')}, "
            f"{princ.get('distancia_rio_das_ostras_km')} km): IQAr={princ.get('iqar')} "
            f"({princ.get('classificacao')}) · Pol={princ.get('poluente_dominante')} · "
            f"online={payload.get('estacao_principal_online')} · medicao={princ.get('medicao_brt')}"
        )
    else:
        payload = build_iqar_payload(None, previous_payload=previous, rota=rota, erro=last_err, now_utc=now_utc)
        print(f"[INEA IQAr] Aviso: falha na coleta ({last_err}). Último dado válido preservado (desatualizado=True).")

    out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return payload


if __name__ == "__main__":
    base_dir = Path(__file__).resolve().parent.parent
    sync_inea_iqar(base_dir / "data")
