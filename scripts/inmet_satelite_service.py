"""
Coletor e Analisador Observacional de Imagens de Satélite INMET / GOES-19 (Área SE).

Fonte oficial: https://satelite.inmet.gov.br/SE (API https://apisat.inmet.gov.br)
- Coleta os 5 parâmetros oficiais da área Sudeste (SE) no produto GOES:
  * IV (Infravermelho Termal — Banda 13)
  * TN (Topo das Nuvens — Banda 13 colorizada por faixas relativas)
  * VA (Vapor d'Água — Banda 08)
  * VI (Visível — Banda 02; somente diurno, marcado indisponível à noite)
  * VP (Vapor d'Água Realçado — Banda 08)
- Baixa as últimas 6 imagens de cada parâmetro para análise de tendência (~50–60 min),
  mas persiste em disco SOMENTE a imagem mais recente por parâmetro (nomes estáveis em
  img/satelite/goes_se_<param>.jpg) para não inflar o histórico Git.
- Calcula estatísticas observacionais na região de interesse (Rio das Ostras, Baixadas
  Litorâneas e oceano adjacente) e cruza com o VIME/boletim para as próximas 1 a 3 horas.
- Suporta fallback automático via INEA_PROXY_URL (sem nunca expor URL/token em logs)
  e modo degradado seguro (preserva último cache válido marcado como desatualizado).
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import math
import os
import socket
import ssl
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
IMG_SAT_DIR = ROOT_DIR / "img" / "satelite"
OUT_JSON = DATA_DIR / "inmet_satelite.json"

APISAT_BASE = "https://apisat.inmet.gov.br"
PORTAL_URL = "https://satelite.inmet.gov.br/SE"
BRT = timezone(timedelta(hours=-3))

# Coordenadas de Rio das Ostras - RJ
RO_LAT = -22.5269
RO_LON = -41.9450

# Coordenadas calibradas na grade 1000x778 do GOES/SE (confirmadas via linha de costa RJ/Cabo Frio)
BASE_W, BASE_H = 1000, 778
RO_PX, RO_PY = 725, 532
ROI_LOCAL_HALF = 28    # 56x56 px: Rio das Ostras, Macaé, Cabo Frio, Búzios, Casimiro
ROI_ENTORNO_HALF = 70  # 140x140 px: Leste do RJ, Baixadas Litorâneas e oceano adjacente

STALE_MINUTES = 60.0
TREND_FRAMES = 6

PARAM_DEFS = [
    {
        "sigla": "TN",
        "nome": "Topo das Nuvens (T °C)",
        "banda": "GOES-19 Banda 13 (10,3 µm realçada)",
        "arquivo": "goes_se_tn.jpg",
        "uso": "principal_conveccao",
    },
    {
        "sigla": "IV",
        "nome": "Infravermelho Termal",
        "banda": "GOES-19 Banda 13 (10,3 µm)",
        "arquivo": "goes_se_iv.jpg",
        "uso": "principal_nebulosidade_tendencia",
    },
    {
        "sigla": "VP",
        "nome": "Vapor d'Água Realçado",
        "banda": "GOES-19 Banda 08 (6,2 µm realçada)",
        "arquivo": "goes_se_vp.jpg",
        "uso": "apoio_umidade_media_troposfera",
    },
    {
        "sigla": "VA",
        "nome": "Vapor d'Água",
        "banda": "GOES-19 Banda 08 (6,2 µm)",
        "arquivo": "goes_se_va.jpg",
        "uso": "apoio_umidade_media_troposfera",
    },
    {
        "sigla": "VI",
        "nome": "Visível",
        "banda": "GOES-19 Banda 02 (0,64 µm — diurno)",
        "arquivo": "goes_se_vi.jpg",
        "uso": "apoio_diurno_nebulosidade_baixa",
    },
]

# Produtos do portal satelite.inmet.gov.br que NÃO oferecem a área SE nem os 5 parâmetros acima
PRODUTOS_FORA_AREA_SE = {
    "GOESIM": {
        "nome": "GOES + SIMSAT",
        "areas_disponiveis": ["BR"],
        "parametros_disponiveis": ["CH (Chuva)"],
        "motivo": "Produto disponível apenas para área BR (não possui recorte SE nem os 5 canais espectrais).",
    },
    "SATELITE": {
        "nome": "SATÉLITE + COSMO",
        "areas_disponiveis": ["AS"],
        "parametros_disponiveis": ["P", "v10", "v200", "v500", "v700", "v850"],
        "motivo": "Produto disponível apenas para América do Sul (AS) com sobreposição de vento/pressão COSMO (não possui recorte SE).",
    },
}

REQ_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Origin": "https://satelite.inmet.gov.br",
    "Referer": PORTAL_URL,
    "Cache-Control": "no-cache",
}


def _make_ssl_ctx():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _proxy_url_for(url: str) -> str | None:
    proxy_base = os.environ.get("INEA_PROXY_URL", "").strip()
    if not proxy_base:
        return None
    quoted = urllib.parse.quote(url, safe="")
    if "{url}" in proxy_base:
        return proxy_base.replace("{url}", quoted)
    sep = "&url=" if "?" in proxy_base else "?url="
    return f"{proxy_base}{sep}{quoted}"


def _fetch_json_resilient(url: str, ctx, timeout: int = 20, retries: int = 2):
    """Busca JSON da apisat.inmet.gov.br com preferência IPv4, retry e fallback de proxy sem expor token."""
    proxy_url = _proxy_url_for(url)
    host = urllib.parse.urlparse(url).netloc
    candidates = [("direto", url)]
    if proxy_url:
        candidates.append(("proxy", proxy_url))

    orig_getaddrinfo = socket.getaddrinfo

    def _ipv4_first(h, port, family=0, type_=0, proto=0, flags=0):
        res = orig_getaddrinfo(h, port, family, type_, proto, flags)
        v4 = [r for r in res if r[0] == socket.AF_INET]
        return v4 if v4 else res

    last_err = None
    for via, cand in candidates:
        # Quando existe proxy configurado, falha rápido na rota direta (bloqueio de IP de nuvem sempre dá timeout)
        eff_retries = 1 if (via == "direto" and proxy_url) else retries
        eff_timeout = min(timeout, 8) if (via == "direto" and proxy_url) else timeout
        for att in range(eff_retries):
            try:
                socket.getaddrinfo = _ipv4_first
                req = urllib.request.Request(cand, headers=REQ_HEADERS)
                with urllib.request.urlopen(req, context=ctx, timeout=eff_timeout) as resp:
                    raw = resp.read()
                    return json.loads(raw.decode("utf-8", errors="replace")), via
            except Exception as exc:
                last_err = exc
                if att + 1 < eff_retries:
                    time.sleep(1.2 * (att + 1))
            finally:
                socket.getaddrinfo = orig_getaddrinfo
        print(f"[INMET SATELITE] Falha via {via} em {host}: {last_err}")
    raise last_err if last_err else RuntimeError(f"Falha ao consultar {host}")


def _solar_elevation_deg(dt_utc: datetime, lat_deg: float = RO_LAT, lon_deg: float = RO_LON) -> float:
    """Calcula a elevação solar aproximada (graus) em Rio das Ostras para validar o canal Visível (VI)."""
    doy = dt_utc.timetuple().tm_yday
    hour_utc = dt_utc.hour + dt_utc.minute / 60.0 + dt_utc.second / 3600.0
    gamma = 2.0 * math.pi / 365.0 * (doy - 1 + (hour_utc - 12.0) / 24.0)
    decl = (
        0.006918
        - 0.399912 * math.cos(gamma)
        + 0.070257 * math.sin(gamma)
        - 0.006758 * math.cos(2 * gamma)
        + 0.000907 * math.sin(2 * gamma)
        - 0.002697 * math.cos(3 * gamma)
        + 0.00148 * math.sin(3 * gamma)
    )
    eqtime = 229.18 * (
        0.000075
        + 0.001868 * math.cos(gamma)
        - 0.032077 * math.sin(gamma)
        - 0.014615 * math.cos(2 * gamma)
        - 0.040849 * math.sin(2 * gamma)
    )
    time_offset = eqtime + 4.0 * lon_deg
    tst = (hour_utc * 60.0 + time_offset) % 1440.0
    ha = math.radians(tst / 4.0 - 180.0)
    lat = math.radians(lat_deg)
    sin_alt = math.sin(lat) * math.sin(decl) + math.cos(lat) * math.cos(decl) * math.cos(ha)
    sin_alt = max(-1.0, min(1.0, sin_alt))
    return math.degrees(math.asin(sin_alt))


def _crop_roi(arr: np.ndarray, half: int) -> np.ndarray:
    h, w, _ = arr.shape
    cx = int(round(RO_PX * w / float(BASE_W)))
    cy = int(round(RO_PY * h / float(BASE_H)))
    rx = int(round(half * w / float(BASE_W)))
    ry = int(round(half * h / float(BASE_H)))
    return arr[max(22, cy - ry) : min(h - 4, cy + ry), max(2, cx - rx) : min(w - 2, cx + rx)]


def _mask_white_borders(roi: np.ndarray, is_greyscale_channel: bool = False) -> np.ndarray:
    """Retorna máscara booleana de pixels válidos (exclui bordas brancas estaduais/costeiras)."""
    r = roi[:, :, 0].astype(np.int16)
    g = roi[:, :, 1].astype(np.int16)
    b = roi[:, :, 2].astype(np.int16)
    if not is_greyscale_channel:
        # Em TN e VP, branco puro (>230) é estritamente linha de fronteira/costa
        return ~((r > 230) & (g > 230) & (b > 230))
    # Em IV/VA/VI, linha de costa é branco muito brilhante (>242) com contraste local agudo
    very_bright = (r > 242) & (g > 242) & (b > 242)
    if not very_bright.any():
        return np.ones(r.shape, dtype=bool)
    # Remove somente linhas finas (se os vizinhos imediatos forem bem mais escuros)
    lum = (r + g + b) / 3.0
    pad = np.pad(lum, 1, mode="edge")
    nbr_min = np.minimum(np.minimum(pad[:-2, 1:-1], pad[2:, 1:-1]), np.minimum(pad[1:-1, :-2], pad[1:-1, 2:]))
    border_line = very_bright & ((lum - nbr_min) > 35.0)
    return ~border_line


def _analyze_tn_roi(roi: np.ndarray) -> dict:
    """Classifica pixels do mapa TN (Topo das Nuvens — Banda 13 colorizada INMET) em classes relativas."""
    valid = _mask_white_borders(roi, is_greyscale_channel=False)
    n = int(valid.sum())
    if n == 0:
        return {}
    px = roi[valid].astype(np.int16)
    r, g, b = px[:, 0], px[:, 1], px[:, 2]
    chroma = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
    lum = (r + g + b) / 3.0

    # Classes calibradas na paleta oficial da barra lateral direita do INMET GOES-19 TN:
    # Roxo/lilás (extremo < -75 °C) — exige forte separação de G para não confundir artefato JPEG de borda
    m_ext = (r > 155) & (b > 175) & (g < 145) & ((r - g) > 35) & ((b - g) > 50)
    # Vermelho/laranja/mostarda (muito frio -45 a -75 °C)
    m_mfrio = (~m_ext) & (r > 145) & ((r - b) > 75) & (chroma >= 45)
    # Verde claro/escuro (frio -15 a -45 °C)
    m_frio = (~m_ext) & (~m_mfrio) & (g > 75) & ((g - r) > 30) & ((g - b) >= 15) & (chroma >= 30)
    # Azul (morno / nuvens médias 0 a -15 °C)
    m_morno = (~m_ext) & (~m_mfrio) & (~m_frio) & (b > 110) & ((b - r) > 55) & ((b - g) > 30)
    # Cinza claro (nuvens baixas / topos mornos próximos de 0 a +15 °C) vs cinza escuro (superfície/céu limpo)
    m_rest = (~m_ext) & (~m_mfrio) & (~m_frio) & (~m_morno)
    m_baixa = m_rest & (lum >= 92)
    m_quente = m_rest

    pct_ext = round(100.0 * float(m_ext.sum()) / n, 1)
    pct_mfrio = round(100.0 * float(m_mfrio.sum()) / n, 1)
    pct_frio = round(100.0 * float(m_frio.sum()) / n, 1)
    pct_morno = round(100.0 * float(m_morno.sum()) / n, 1)
    pct_quente = round(100.0 * float(m_quente.sum()) / n, 1)
    pct_topos_frios = round(pct_frio + pct_mfrio + pct_ext, 1)
    pct_nuvens = round(min(100.0, pct_topos_frios + pct_morno + 100.0 * float(m_baixa.sum()) / n), 1)

    if pct_ext >= 2.0 or pct_mfrio >= 10.0:
        classe = "topo_muito_frio"
    elif pct_topos_frios >= 18.0:
        classe = "topo_frio"
    elif pct_morno >= 18.0 or pct_nuvens >= 45.0:
        classe = "topo_morno"
    else:
        classe = "topo_quente"

    return {
        "cobertura_nuvens_pct": pct_nuvens,
        "topo_quente_pct": pct_quente,
        "topo_morno_pct": pct_morno,
        "topo_frio_pct": pct_frio,
        "topo_muito_frio_pct": pct_mfrio,
        "topo_extremo_pct": pct_ext,
        "fracao_topos_frios_pct": pct_topos_frios,
        "classe_predominante": classe,
        "brilho_medio_0_255": round(float(lum.mean()), 1),
    }


def _analyze_iv_roi(roi: np.ndarray) -> dict:
    """Estatísticas do canal IV (Banda 13 escala de cinza: mais claro = topo mais frio)."""
    valid = _mask_white_borders(roi, is_greyscale_channel=True)
    n = int(valid.sum())
    if n == 0:
        return {}
    lum = roi[valid].mean(axis=1)
    # Na barra IV do INMET: +20°C ~ 85, 0°C ~ 125, -20°C ~ 160, -45°C ~ 200
    cobertura = round(100.0 * float((lum >= 108.0).sum()) / n, 1)
    frios = round(100.0 * float((lum >= 158.0).sum()) / n, 1)
    muito_frios = round(100.0 * float((lum >= 198.0).sum()) / n, 1)
    return {
        "cobertura_nuvens_pct": cobertura,
        "fracao_topos_frios_pct": frios,
        "fracao_topos_muito_frios_pct": muito_frios,
        "brilho_medio_0_255": round(float(lum.mean()), 1),
        "brilho_p90_0_255": round(float(np.percentile(lum, 90)), 1),
    }


def _analyze_vp_roi(roi: np.ndarray) -> dict:
    """Análise qualitativa do Vapor d'Água Realçado (Banda 08 — umidade em média/alta troposfera)."""
    valid = _mask_white_borders(roi, is_greyscale_channel=False)
    n = int(valid.sum())
    if n == 0:
        return {}
    px = roi[valid].astype(np.int16)
    r, g, b = px[:, 0], px[:, 1], px[:, 2]
    # Escala VP oficial INMET: azul escuro (-20..-35°C seco), ciano (-35..-50°C moderado),
    # verde (-50..-58°C úmido), amarelo/laranja/vermelho (<-58°C muito úmido / topos altos)
    m_muito_umido = (r > 140) & (b < 110)
    m_umido = (~m_muito_umido) & (g > 110) & (b < 145)
    m_mod = (~m_muito_umido) & (~m_umido) & (g >= 120) & (b >= 145)
    m_seco = (~m_muito_umido) & (~m_umido) & (~m_mod)

    p_mu = round(100.0 * float(m_muito_umido.sum()) / n, 1)
    p_u = round(100.0 * float(m_umido.sum()) / n, 1)
    p_mod = round(100.0 * float(m_mod.sum()) / n, 1)
    p_seco = round(100.0 * float(m_seco.sum()) / n, 1)

    if p_mu >= 10.0:
        nivel = "muito_alta"
    elif (p_mu + p_u) >= 25.0:
        nivel = "alta"
    elif (p_mu + p_u + p_mod) >= 45.0:
        nivel = "moderada"
    else:
        nivel = "baixa"

    return {
        "umidade_media_troposfera": nivel,
        "fracao_muito_umido_pct": p_mu,
        "fracao_umido_pct": p_u,
        "fracao_moderado_pct": p_mod,
        "fracao_seco_pct": p_seco,
        "brilho_medio_0_255": round(float(px.mean()), 1),
    }


def _analyze_va_roi(roi: np.ndarray) -> dict:
    """Análise qualitativa do Vapor d'Água (Banda 08 escala cinza: mais claro = mais úmido)."""
    valid = _mask_white_borders(roi, is_greyscale_channel=True)
    n = int(valid.sum())
    if n == 0:
        return {}
    lum = roi[valid].mean(axis=1)
    med = float(lum.mean())
    if med >= 175:
        nivel = "muito_alta"
    elif med >= 135:
        nivel = "alta"
    elif med >= 98:
        nivel = "moderada"
    else:
        nivel = "baixa"
    return {
        "umidade_media_troposfera": nivel,
        "brilho_medio_0_255": round(med, 1),
        "fracao_umido_pct": round(100.0 * float((lum >= 145.0).sum()) / n, 1),
    }


def _analyze_vi_roi(roi: np.ndarray, full_arr: np.ndarray, dt_utc: datetime) -> dict:
    """Canal Visível (Banda 02): só analisa de dia; à noite marca indisponível explicitamente."""
    elev = round(_solar_elevation_deg(dt_utc), 1)
    # Verifica brilho médio do mapa inteiro (ignorando faixa preta do topo e barra lateral)
    body = full_arr[30:-20, 10:-85]
    mean_body = float(body.mean())
    if elev < 8.0 or mean_body < 12.0:
        return {
            "disponivel_para_analise": False,
            "status_diurno": "noturno_indisponivel",
            "elevacao_solar_graus": elev,
            "motivo_indisponivel": "Canal Visível (Banda 02) indisponível no período noturno ou crepúsculo (sem iluminação solar).",
            "cobertura_nuvens_pct": None,
            "brilho_medio_0_255": round(mean_body, 1),
        }
    valid = _mask_white_borders(roi, is_greyscale_channel=True)
    n = int(valid.sum())
    if n == 0:
        return {"disponivel_para_analise": False, "status_diurno": "erro_recorte"}
    lum = roi[valid].mean(axis=1)
    cobertura = round(100.0 * float((lum >= 88.0).sum()) / n, 1)
    return {
        "disponivel_para_analise": True,
        "status_diurno": "diurno_valido",
        "elevacao_solar_graus": elev,
        "cobertura_nuvens_pct": cobertura,
        "brilho_medio_0_255": round(float(lum.mean()), 1),
    }


def _analyze_quadrants_tn(roi_entorno: np.ndarray) -> dict:
    """Calcula fração de topos frios nos 4 quadrantes em torno de Rio das Ostras (NO/NE/SO/SE)."""
    h, w, _ = roi_entorno.shape
    my, mx = h // 2, w // 2
    quads = {
        "NO": roi_entorno[:my, :mx],
        "NE": roi_entorno[:my, mx:],
        "SO": roi_entorno[my:, :mx],
        "SE": roi_entorno[my:, mx:],
    }
    out = {}
    for qname, qarr in quads.items():
        st = _analyze_tn_roi(qarr)
        out[qname] = {
            "fracao_topos_frios_pct": st.get("fracao_topos_frios_pct", 0.0),
            "topo_muito_frio_pct": round(st.get("topo_muito_frio_pct", 0.0) + st.get("topo_extremo_pct", 0.0), 1),
        }
    return out


def _collect_single_param(pdef: dict, ctx, now_utc: datetime) -> dict:
    sigla = pdef["sigla"]
    datas, via_d = _fetch_json_resilient(f"{APISAT_BASE}/datas/GOES/SE/{sigla}", ctx)
    date_list = sorted({str(d.get("sigla", ""))[:10] for d in (datas or []) if d.get("sigla")}, reverse=True)
    if not date_list:
        raise RuntimeError(f"Sem datas disponíveis para GOES/SE/{sigla}")

    # Reúne até TREND_FRAMES horários mais recentes (cruzando meia-noite UTC se necessário)
    targets = []  # lista de (date_iso, hhmm)
    via_used = via_d
    for d_iso in date_list[:2]:
        horas, via_h = _fetch_json_resilient(f"{APISAT_BASE}/horas/GOES/SE/{sigla}/{d_iso}", ctx)
        via_used = via_h
        h_list = sorted({str(h.get("sigla", "")) for h in (horas or []) if h.get("sigla")}, reverse=True)
        for hhmm in h_list:
            targets.append((d_iso, hhmm))
            if len(targets) >= TREND_FRAMES:
                break
        if len(targets) >= TREND_FRAMES:
            break

    if not targets:
        raise RuntimeError(f"Sem horários disponíveis para GOES/SE/{sigla}")

    # Ordem cronológica (mais antigo -> mais recente) para cálculo de tendência
    targets.reverse()
    frames_info = []
    latest_bytes = None
    latest_meta = None

    for d_iso, hhmm in targets:
        payload, via_f = _fetch_json_resilient(f"{APISAT_BASE}/GOES/SE/{sigla}/{d_iso}/{hhmm}", ctx)
        via_used = via_f
        item = payload[0] if isinstance(payload, list) and payload else payload
        if not isinstance(item, dict) or not item.get("base64"):
            continue
        raw = base64.b64decode(str(item["base64"]).split(",", 1)[-1])
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        arr = np.array(im)
        dt_u = datetime.strptime(f"{d_iso} {hhmm}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
        dt_b = dt_u.astimezone(BRT)
        roi_loc = _crop_roi(arr, ROI_LOCAL_HALF)
        roi_ent = _crop_roi(arr, ROI_ENTORNO_HALF)

        if sigla == "TN":
            st_loc = _analyze_tn_roi(roi_loc)
            st_ent = _analyze_tn_roi(roi_ent)
            quads = _analyze_quadrants_tn(roi_ent)
        elif sigla == "IV":
            st_loc = _analyze_iv_roi(roi_loc)
            st_ent = _analyze_iv_roi(roi_ent)
            quads = None
        elif sigla == "VP":
            st_loc = _analyze_vp_roi(roi_loc)
            st_ent = _analyze_vp_roi(roi_ent)
            quads = None
        elif sigla == "VA":
            st_loc = _analyze_va_roi(roi_loc)
            st_ent = _analyze_va_roi(roi_ent)
            quads = None
        else:
            st_loc = _analyze_vi_roi(roi_loc, arr, dt_u)
            st_ent = _analyze_vi_roi(roi_ent, arr, dt_u)
            quads = None

        entry = {
            "horario_utc": dt_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "horario_brt": dt_b.strftime("%d/%m/%Y %H:%M BRT"),
            "nome_inmet": item.get("nome"),
            "local": st_loc,
            "entorno": st_ent,
        }
        if quads:
            entry["quadrantes"] = quads
        frames_info.append(entry)
        latest_bytes = raw
        latest_meta = (dt_u, dt_b, item, im.size)

    if not frames_info or latest_bytes is None or latest_meta is None:
        raise RuntimeError(f"Nenhuma imagem válida decodificada para GOES/SE/{sigla}")

    dt_u, dt_b, item, im_size = latest_meta
    age_min = round(max(0.0, (now_utc - dt_u).total_seconds() / 60.0), 1)
    is_stale = age_min > STALE_MINUTES

    # Salva apenas a imagem mais recente em nome estável (evita inflar histórico git)
    IMG_SAT_DIR.mkdir(parents=True, exist_ok=True)
    out_img = IMG_SAT_DIR / pdef["arquivo"]
    out_img.write_bytes(latest_bytes)

    # Calcula tendência entre o primeiro e o último quadro da janela
    first_f = frames_info[0]
    last_f = frames_info[-1]
    t_first = datetime.strptime(first_f["horario_utc"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    span_min = int(round((dt_u - t_first).total_seconds() / 60.0))

    tendencia = {"janela_minutos": span_min, "quadros_analisados": len(frames_info)}
    if sigla in ("IV", "TN"):
        b0 = first_f["local"].get("brilho_medio_0_255")
        b1 = last_f["local"].get("brilho_medio_0_255")
        f0 = first_f["local"].get("fracao_topos_frios_pct", 0.0)
        f1 = last_f["local"].get("fracao_topos_frios_pct", 0.0)
        fe0 = first_f["entorno"].get("fracao_topos_frios_pct", 0.0)
        fe1 = last_f["entorno"].get("fracao_topos_frios_pct", 0.0)
        db = round(b1 - b0, 1) if (b0 is not None and b1 is not None) else 0.0
        df_loc = round(f1 - f0, 1)
        df_ent = round(fe1 - fe0, 1)
        if sigla == "IV":
            if db >= 6.0 or df_loc >= 5.0:
                dir_topos = "esfriando"
            elif db <= -6.0 or df_loc <= -5.0:
                dir_topos = "aquecendo"
            else:
                dir_topos = "estavel"
        else:
            if df_loc >= 4.0 or (df_ent >= 5.0 and fe1 >= 10.0):
                dir_topos = "esfriando"
            elif df_loc <= -4.0 or (df_ent <= -5.0 and fe0 >= 10.0):
                dir_topos = "aquecendo"
            else:
                dir_topos = "estavel"
        tendencia.update({
            "variacao_brilho_local": db,
            "variacao_topos_frios_local_pct": df_loc,
            "variacao_topos_frios_entorno_pct": df_ent,
            "tendencia_topos": dir_topos,
        })
    elif sigla in ("VA", "VP"):
        b0 = first_f["local"].get("brilho_medio_0_255")
        b1 = last_f["local"].get("brilho_medio_0_255")
        db = round(b1 - b0, 1) if (b0 is not None and b1 is not None) else 0.0
        tendencia["variacao_brilho_local"] = db
        tendencia["tendencia_umidade"] = "aumentando" if db >= 5.0 else ("diminuindo" if db <= -5.0 else "estavel")

    # Compacta série temporal para JSON leve
    serie_compacta = []
    for f in frames_info:
        pt = {
            "horario_utc": f["horario_utc"],
            "horario_brt": f["horario_brt"],
            "brilho_local": f["local"].get("brilho_medio_0_255"),
            "cobertura_local_pct": f["local"].get("cobertura_nuvens_pct"),
            "topos_frios_local_pct": f["local"].get("fracao_topos_frios_pct"),
            "topos_frios_entorno_pct": f["entorno"].get("fracao_topos_frios_pct"),
        }
        serie_compacta.append(pt)

    return {
        "sigla": sigla,
        "nome": pdef["nome"],
        "banda": pdef["banda"],
        "uso": pdef["uso"],
        "satelite_produto": "GOES",
        "area": "SE",
        "horario_utc": dt_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "horario_brt": dt_b.strftime("%d/%m/%Y %H:%M BRT"),
        "idade_minutos": age_min,
        "desatualizado": is_stale,
        "caminho_local": f"img/satelite/{pdef['arquivo']}",
        "dimensoes_px": f"{im_size[0]}x{im_size[1]}",
        "tamanho_bytes": len(latest_bytes),
        "status_coleta": "ok",
        "via_coleta": via_used,
        "erro": None,
        "roi_local": last_f["local"],
        "roi_entorno": last_f["entorno"],
        "quadrantes_entorno": last_f.get("quadrantes"),
        "tendencia": tendencia,
        "serie_tendencia": serie_compacta,
    }


def _read_model_next_3h_rain(now_brt: datetime) -> dict:
    """Lê previsão de chuva nas próximas 1 a 3 horas do VIME (COSMO 2.8km/7km) e boletim atual."""
    vime_mm_3h = None
    vime_fonte = None
    vime_path = DATA_DIR / "inmet_vime.json"
    if vime_path.exists():
        try:
            vime = json.loads(vime_path.read_text(encoding="utf-8"))
            h28 = vime.get("hourly_cosmo28_mm") or {}
            vals = []
            for h_off in (0, 1, 2, 3):
                k = (now_brt + timedelta(hours=h_off)).strftime("%Y-%m-%dT%H:00")
                if k in h28:
                    vals.append(float(h28[k]))
            if vals:
                vime_mm_3h = round(sum(vals), 1)
                vime_fonte = f"VIME COSMO 2,8 km ({vime.get('rodada_cosmo28')})"
            else:
                hv = vime.get("hourly_vime_vars") or {}
                vals7 = []
                for h_off in (0, 1, 2, 3):
                    k = (now_brt + timedelta(hours=h_off)).strftime("%Y-%m-%dT%H:00")
                    slot = hv.get(k) or {}
                    if slot.get("prec3h_mm") is not None:
                        vals7.append(float(slot["prec3h_mm"]))
                if vals7:
                    vime_mm_3h = round(max(vals7), 1)
                    vime_fonte = f"VIME COSMO 7 km ({vime.get('rodada_cosmo7')})"
        except Exception:
            pass

    bol_turno_mm = None
    bol_turno_nome = None
    bol_path = DATA_DIR / "boletim_oficial.json"
    if bol_path.exists():
        try:
            bol = json.loads(bol_path.read_text(encoding="utf-8"))
            today_iso = now_brt.strftime("%Y-%m-%d")
            hr = now_brt.hour
            t_target = "Madrugada" if hr < 6 else ("Manhã" if hr < 12 else ("Tarde" if hr < 18 else "Noite"))
            for row in bol:
                if row.get("data_iso") == today_iso and row.get("turno") == t_target:
                    bol_turno_mm = float(row.get("chuva_media") or 0.0)
                    bol_turno_nome = t_target
                    break
        except Exception:
            pass

    return {
        "vime_chuva_1_3h_mm": vime_mm_3h,
        "vime_fonte": vime_fonte,
        "boletim_turno_atual": bol_turno_nome,
        "boletim_turno_chuva_mm": bol_turno_mm,
    }


def _build_observational_summary(params_map: dict, now_brt: datetime, any_stale: bool) -> dict:
    """Gera resumo observacional curto, honesto e sem extrapolações, cruzando com VIME/boletim 1-3h."""
    tn = params_map.get("TN") or {}
    iv = params_map.get("IV") or {}
    vp = params_map.get("VP") or {}
    va = params_map.get("VA") or {}
    vi = params_map.get("VI") or {}

    if any_stale or tn.get("desatualizado") or iv.get("desatualizado"):
        idade_txt = f"{tn.get('idade_minutos') or iv.get('idade_minutos') or '?'} min"
        return {
            "observacao_atual_valida": False,
            "aviso_desatualizado": f"Última imagem de satélite com mais de 1 hora ({idade_txt}) — exibida apenas como referência histórica, sem uso como nowcast imediato.",
            "nebulosidade_local": "indisponivel_imagem_antiga",
            "tendencia_topos_60m": "indisponivel_imagem_antiga",
            "nucleos_entorno": "indisponivel_imagem_antiga",
            "umidade_media_troposfera": None,
            "comparacao_modelos_1_3h": "indisponivel_cache_antigo",
            "texto_resumo": (
                f"Imagens GOES-19/INMET desatualizadas há {idade_txt} (> 60 min). "
                "Por segurança, não estão sendo usadas como observação imediata para as próximas 1 a 3 horas."
            ),
            "modelo_1_3h_referencia": _read_model_next_3h_rain(now_brt),
        }

    tn_loc = tn.get("roi_local") or {}
    tn_ent = tn.get("roi_entorno") or {}
    iv_loc = iv.get("roi_local") or {}
    iv_tend = iv.get("tendencia") or {}
    tn_tend = tn.get("tendencia") or {}
    quads = tn.get("quadrantes_entorno") or {}

    cob = tn_loc.get("cobertura_nuvens_pct")
    if cob is None:
        cob = iv_loc.get("cobertura_nuvens_pct", 0.0)
    frios_loc = tn_loc.get("fracao_topos_frios_pct", 0.0)
    mfrios_loc = round(tn_loc.get("topo_muito_frio_pct", 0.0) + tn_loc.get("topo_extremo_pct", 0.0), 1)
    frios_ent = tn_ent.get("fracao_topos_frios_pct", 0.0)
    mfrios_ent = round(tn_ent.get("topo_muito_frio_pct", 0.0) + tn_ent.get("topo_extremo_pct", 0.0), 1)

    if cob >= 75:
        neb_lbl = "céu encoberto"
    elif cob >= 45:
        neb_lbl = "muitas nuvens"
    elif cob >= 20:
        neb_lbl = "nuvens esparsas"
    else:
        neb_lbl = "poucas nuvens / aberto"

    # Tendência na última hora (combina IV brilho + TN fração de topos frios)
    tend_dir = iv_tend.get("tendencia_topos") or tn_tend.get("tendencia_topos") or "estavel"
    db_iv = iv_tend.get("variacao_brilho_local", 0.0)
    df_ent = tn_tend.get("variacao_topos_frios_entorno_pct", 0.0)

    if tend_dir == "esfriando":
        tend_txt = f"topos em resfriamento na última hora (variação de brilho IV {db_iv:+.1f})"
    elif tend_dir == "aquecendo":
        tend_txt = f"topos em aquecimento/enfraquecimento na última hora (variação IV {db_iv:+.1f})"
    else:
        tend_txt = "topos estáveis na última hora"

    # Identifica quadrante com maior atividade convectiva no entorno
    q_max_nome, q_max_val = None, 0.0
    q_nomes_pt = {"NO": "noroeste (Serra/Interior)", "SO": "sudoeste (Região dos Lagos/Baía)", "NE": "nordeste (Norte Fluminense)", "SE": "sudeste (oceano adjacente)"}
    for qk, qv in quads.items():
        val_q = float(qv.get("fracao_topos_frios_pct", 0.0))
        if val_q > q_max_val:
            q_max_val = val_q
            q_max_nome = qk

    if mfrios_loc >= 8.0 or frios_loc >= 25.0:
        nuc_status = "ativos_sobre_regiao"
        nuc_txt = f"há núcleos com topos frios/muito frios ativos sobre Rio das Ostras e Baixadas ({frios_loc:.0f}% da área local)"
    elif frios_ent >= 12.0 or mfrios_ent >= 4.0:
        mov = "em aproximação/intensificação" if df_ent >= 3.0 else ("em afastamento/enfraquecimento" if df_ent <= -3.0 else "estacionários no entorno")
        nuc_status = "entorno_aproximando" if df_ent >= 3.0 else ("entorno_afastando" if df_ent <= -3.0 else "entorno_estavel")
        setor = f" concentrados a {q_nomes_pt.get(q_max_nome, q_max_nome)}" if q_max_nome and q_max_val >= 10.0 else ""
        nuc_txt = f"há núcleos convectivos no entorno ({frios_ent:.0f}% da área regional){setor}, {mov}"
    else:
        nuc_status = "sem_nucleos_relevantes"
        nuc_txt = "sem núcleos convectivos profundos sobre Rio das Ostras ou no entorno imediato"

    # Apoio qualitativo do Vapor d'Água (VP / VA)
    vp_um = (vp.get("roi_local") or {}).get("umidade_media_troposfera") or (va.get("roi_local") or {}).get("umidade_media_troposfera")
    um_labels = {
        "muito_alta": "umidade muito elevada em média troposfera",
        "alta": "umidade elevada em média troposfera",
        "moderada": "umidade moderada em média troposfera",
        "baixa": "ar mais seco em média troposfera",
    }
    vp_txt = f" O canal de vapor d'água indica {um_labels.get(vp_um, 'umidade moderada')}." if vp_um else ""

    # Canal visível
    vi_loc = vi.get("roi_local") or {}
    vi_nota = ""
    if vi and vi_loc.get("disponivel_para_analise") is False:
        vi_nota = " (Canal Visível indisponível no período noturno.)"

    # Cruzamento honesto com VIME / Boletim para as próximas 1 a 3 horas
    mod_ref = _read_model_next_3h_rain(now_brt)
    vime_mm = mod_ref.get("vime_chuva_1_3h_mm")
    bol_mm = mod_ref.get("boletim_turno_chuva_mm")
    model_expects_rain = (vime_mm is not None and vime_mm >= 1.5) or (bol_mm is not None and bol_mm >= 2.0)
    sat_convective = nuc_status in ("ativos_sobre_regiao", "entorno_aproximando") or (frios_loc >= 15.0 and tend_dir == "esfriando")

    if model_expects_rain and sat_convective:
        comp = "confirma"
        comp_txt = "O satélite confirma o sinal de chuva do VIME/boletim para as próximas 1 a 3 horas."
    elif model_expects_rain and not sat_convective:
        comp = "enfraquece"
        if tend_dir == "aquecendo":
            comp_txt = "O satélite enfraquece a previsão de chuva imediata do VIME/boletim (1–3h): topos estão aquecendo e sem núcleos profundos sobre a cidade."
        else:
            comp_txt = "O satélite enfraquece parcialmente o sinal imediato de chuva do VIME/boletim (1–3h), mostrando nuvens ainda rasas/mornas sobre Rio das Ostras."
    elif (not model_expects_rain) and sat_convective:
        comp = "diverge"
        comp_txt = "Divergência observacional: o VIME/boletim prevê pouca ou nenhuma chuva nas próximas 1 a 3 horas, mas o GOES-19 já detecta topos frios ativos/em aproximação — atenção para pancada localizada."
    else:
        comp = "confirma"
        comp_txt = "O satélite confirma o cenário mais estável indicado pelo VIME/boletim para as próximas 1 a 3 horas."

    texto = (
        f"GOES-19 ({tn.get('horario_brt') or iv.get('horario_brt')}): {neb_lbl} sobre Rio das Ostras "
        f"(~{cob:.0f}% de cobertura estimada, classe predominante '{(tn_loc.get('classe_predominante') or 'topo_quente').replace('_', ' ')}'), "
        f"com {tend_txt}; {nuc_txt}.{vp_txt} {comp_txt}{vi_nota}"
    )

    return {
        "observacao_atual_valida": True,
        "aviso_desatualizado": None,
        "nebulosidade_local": neb_lbl,
        "cobertura_nuvens_local_pct": cob,
        "classe_topo_predominante": tn_loc.get("classe_predominante"),
        "calibracao_temperatura": "classes_relativas_escala_inmet",
        "tendencia_topos_60m": tend_dir,
        "nucleos_entorno": nuc_status,
        "quadrante_mais_ativo": q_max_nome if (q_max_nome and q_max_val >= 10.0) else None,
        "umidade_media_troposfera": vp_um,
        "comparacao_modelos_1_3h": comp,
        "texto_resumo": texto,
        "modelo_1_3h_referencia": mod_ref,
    }


def _cleanup_extra_images():
    """Remove qualquer arquivo antigo/avulso goes_se_* em img/satelite/ fora dos 5 nomes estáveis do INMET (preserva dsat_*)."""
    keep = {p["arquivo"] for p in PARAM_DEFS}
    if not IMG_SAT_DIR.exists():
        return
    for fp in IMG_SAT_DIR.iterdir():
        if fp.is_file() and fp.name.startswith("goes_se_") and fp.name not in keep:
            try:
                fp.unlink()
            except Exception:
                pass


def _degrade_existing_cache(err_msg: str, now_utc: datetime, *, force_degraded: bool = False) -> dict:
    """Em caso de falha de rede/API, preserva o último JSON e recalcula idade real (mantendo válido se <= 60 min)."""
    now_brt = now_utc.astimezone(BRT)
    if OUT_JSON.exists():
        try:
            cached = json.loads(OUT_JSON.read_text(encoding="utf-8"))
            cached["ultima_tentativa_utc"] = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
            cached["ultima_tentativa_brt"] = now_brt.strftime("%d/%m/%Y %H:%M BRT")
            cached["erro_ultima_tentativa_nuvem"] = str(err_msg)[:300]
            # Recalcula idade real das imagens em cache (top-level e por canal)
            max_age = 0.0
            ref_age = None
            if cached.get("horario_imagem_utc"):
                try:
                    dt_ref = datetime.strptime(cached["horario_imagem_utc"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                    ref_age = round(max(0.0, (now_utc - dt_ref).total_seconds() / 60.0), 1)
                except Exception:
                    ref_age = None
            for p in (cached.get("parametros") or {}).values():
                if isinstance(p, dict) and p.get("horario_utc"):
                    try:
                        dt_u = datetime.strptime(p["horario_utc"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                        age = round(max(0.0, (now_utc - dt_u).total_seconds() / 60.0), 1)
                        p["idade_minutos"] = age
                        p["desatualizado"] = age > STALE_MINUTES
                        p["status_coleta"] = "degraded_cache"
                        max_age = max(max_age, age)
                    except Exception:
                        pass
            if ref_age is None and max_age > 0:
                ref_age = max_age
            if ref_age is not None:
                max_age = max(max_age, ref_age)
            eff_ref_age = ref_age if ref_age is not None else max_age
            still_fresh = (not force_degraded) and (eff_ref_age is not None) and (eff_ref_age <= STALE_MINUTES) and bool(cached.get("parametros"))
            age_h = int(max_age // 60)
            age_rem_m = int(round(max_age % 60))
            age_human = f"{age_h}h {age_rem_m:02d}min" if age_h >= 1 else f"{max_age:.0f} min"
            cached["idade_minutos"] = eff_ref_age
            cached["idade_max_minutos"] = max_age
            if still_fresh:
                cached["status_coleta"] = cached.get("status_coleta") if cached.get("status_coleta") in ("ok", "partial_ok") else "ok"
                cached["desatualizado"] = False
                cached["erro_coleta"] = None
                for p in (cached.get("parametros") or {}).values():
                    if isinstance(p, dict) and p.get("idade_minutos") is not None and p["idade_minutos"] <= STALE_MINUTES:
                        p["status_coleta"] = "ok"
            else:
                cached["status_coleta"] = "degraded_cache"
                cached["erro_coleta"] = str(err_msg)[:300]
                cached["desatualizado"] = True
                cached["resumo_observacional"] = {
                    **(cached.get("resumo_observacional") or {}),
                    "observacao_atual_valida": False,
                    "aviso_desatualizado": f"Falha na coleta mais recente do satélite ({str(err_msg)[:120]}); exibindo última imagem em cache (idade ~{age_human}) apenas como referência.",
                    "comparacao_modelos_1_3h": "indisponivel_cache_antigo",
                    "texto_resumo": f"Coleta do satélite GOES-19/INMET temporariamente indisponível ({str(err_msg)[:100]}). Mantida a última imagem válida em cache (~{age_human}), sem uso como nowcast imediato.",
                }
            OUT_JSON.write_text(json.dumps(cached, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"[INMET SATELITE] Cache preservado em modo degraded_cache: {err_msg}")
            return cached
        except Exception as e:
            print(f"[INMET SATELITE] Falha ao atualizar cache degradado: {e}")

    empty = {
        "schema_version": 1,
        "fonte": "INMET — Satélite GOES-19",
        "portal_url": PORTAL_URL,
        "api_base": APISAT_BASE,
        "area": "SE",
        "area_nome": "Região Sudeste",
        "satelite_produto": "GOES",
        "status_coleta": "error",
        "desatualizado": True,
        "erro_coleta": str(err_msg)[:300],
        "atualizado_em_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
        "parametros": {},
        "produtos_outras_areas": PRODUTOS_FORA_AREA_SE,
        "resumo_observacional": {
            "observacao_atual_valida": False,
            "aviso_desatualizado": f"Satélite indisponível no momento: {str(err_msg)[:120]}",
            "comparacao_modelos_1_3h": "indisponivel_cache_antigo",
            "texto_resumo": "Imagens de satélite GOES-19/INMET temporariamente indisponíveis.",
        },
    }
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(empty, ensure_ascii=False, indent=2), encoding="utf-8")
    return empty


def sync_inmet_satelite(simulate_failure: bool = False) -> dict:
    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc.astimezone(BRT)

    if simulate_failure:
        return _degrade_existing_cache("Falha simulada (--simulate-failure) para teste de resiliência", now_utc, force_degraded=True)

    ctx = _make_ssl_ctx()
    params_map = {}
    errors = {}

    with ThreadPoolExecutor(max_workers=3) as pool:
        futs = {pool.submit(_collect_single_param, pdef, ctx, now_utc): pdef for pdef in PARAM_DEFS}
        for fut in as_completed(futs):
            pdef = futs[fut]
            sig = pdef["sigla"]
            try:
                params_map[sig] = fut.result()
            except Exception as exc:
                errors[sig] = str(exc)[:220]
                print(f"[INMET SATELITE] Erro em GOES/SE/{sig}: {exc}")

    # Se nenhum parâmetro principal (TN/IV) respondeu, entra em modo degraded_cache preservando o último bom
    if not params_map or ("TN" not in params_map and "IV" not in params_map):
        err_summary = "; ".join(f"{k}: {v}" for k, v in errors.items()) or "Sem resposta da apisat.inmet.gov.br"
        return _degrade_existing_cache(err_summary, now_utc)

    # Se algum parâmetro individual falhou mas os principais passaram, preserva dados do cache para ele
    if errors and OUT_JSON.exists():
        try:
            old = json.loads(OUT_JSON.read_text(encoding="utf-8"))
            for sig, emsg in errors.items():
                old_p = (old.get("parametros") or {}).get(sig)
                if isinstance(old_p, dict):
                    old_p["status_coleta"] = "degraded_cache"
                    old_p["desatualizado"] = True
                    old_p["erro"] = emsg
                    params_map[sig] = old_p
        except Exception:
            pass

    _cleanup_extra_images()

    # Ordena os parâmetros na ordem oficial PARAM_DEFS
    ordered_params = {p["sigla"]: params_map[p["sigla"]] for p in PARAM_DEFS if p["sigla"] in params_map}
    ages = [p["idade_minutos"] for p in ordered_params.values() if p.get("idade_minutos") is not None]
    any_stale = any(bool(p.get("desatualizado")) for p in ordered_params.values() if p.get("sigla") in ("TN", "IV"))
    vias = sorted({p.get("via_coleta") for p in ordered_params.values() if p.get("via_coleta")})

    resumo_obs = _build_observational_summary(ordered_params, now_brt, any_stale)
    ref_param = ordered_params.get("TN") or ordered_params.get("IV") or next(iter(ordered_params.values()))

    result = {
        "schema_version": 1,
        "fonte": "INMET — Satélite GOES-19",
        "credito": "INMET / GOES-19 (satelite.inmet.gov.br/SE)",
        "portal_url": PORTAL_URL,
        "api_base": APISAT_BASE,
        "area": "SE",
        "area_nome": "Região Sudeste",
        "satelite_produto": "GOES",
        "status_coleta": "ok" if not errors else "partial_ok",
        "via_coleta": vias[0] if len(vias) == 1 else ", ".join(vias),
        "erro_coleta": None if not errors else "; ".join(f"{k}: {v}" for k, v in errors.items()),
        "atualizado_em_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
        "horario_imagem_utc": ref_param.get("horario_utc"),
        "horario_imagem_brt": ref_param.get("horario_brt"),
        "idade_minutos": ref_param.get("idade_minutos"),
        "idade_max_minutos": max(ages) if ages else None,
        "desatualizado": any_stale,
        "regiao_interesse": {
            "referencia": "Rio das Ostras - RJ (-22.5269, -41.9450)",
            "pixel_centro_1000x778": [RO_PX, RO_PY],
            "roi_local_raio_px": ROI_LOCAL_HALF,
            "roi_entorno_raio_px": ROI_ENTORNO_HALF,
            "calibracao_temperatura": "classes_relativas_escala_inmet",
        },
        "parametros": ordered_params,
        "produtos_outras_areas": PRODUTOS_FORA_AREA_SE,
        "resumo_observacional": resumo_obs,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[INMET SATELITE] OK: {len(ordered_params)}/5 canais GOES/SE coletados via {result['via_coleta']} "
        f"| imagem={result['horario_imagem_brt']} (idade={result['idade_minutos']} min) "
        f"| 1-3h={resumo_obs.get('comparacao_modelos_1_3h')}"
    )
    return result


def main():
    ap = argparse.ArgumentParser(description="Coleta e análise observacional GOES-19/INMET (SE)")
    ap.add_argument("--simulate-failure", action="store_true", help="Simula falha de coleta para testar cache degradado")
    args = ap.parse_args()
    sync_inmet_satelite(simulate_failure=args.simulate_failure)


if __name__ == "__main__":
    main()
