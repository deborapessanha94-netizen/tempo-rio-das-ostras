"""
Coletor e Analisador Observacional do DSAT / CPTEC-INPE (GOES-19) — Complemento e Reserva do INMET.

Fontes oficiais descobertas diretamente no código/rede do DSAT (https://www.cptec.inpe.br/dsat/):
1. Servidor de tiles DSAT (https://s0..s3.cptec.inpe.br/goes/goes16/web_tiles/):
   - Produtos exclusivos atualizados a cada 5–10 min (GOES-19):
     * true_color_ch13_dsa (RGB True-Color + IR 10,35 µm DSA — produto padrão DSAT)
     * radar/cappi/cappi3km (Mosaico RADAR CAPPI 3 km — Refletividade em dBZ)
     * glm_density_group_pixel (GLM — Densidade de Descargas Elétricas, 5 min)
     * day_snow_fog (diurno) / night_microphysics (noturno) (RGB Nevoeiro / Nuvens Baixas)
     * airmass (RGB Massas de Ar / Frentes / Jato)
     * simple_wv (RGB Vapor d'Água — usado também como reserva ao vivo de VP)
   - Camadas de referência oficiais: references/countries e references/labels.
   - Nota técnica: os tiles unitários de canais individuais (ch01..ch16 e ch13_cpt_*) em
     web_tiles/ congelaram no servidor em 16/12/2026; por isso a reserva fiel dos canais
     individuais (TN, IV, VA, VI) utiliza o repositório oficial irmão do CPTEC/INPE abaixo.
2. Servidor oficial CPTEC/INPE GOES-19 (https://ftp.cptec.inpe.br/goes/goes19/):
   - Hidroestimador (hidroest/est_prec/ .bin + .ctl — taxa instantânea de chuva estimada
     por satélite em mm/h, atualizada a cada 10 min) + imagem web (hidroest/est_prec_web/).
   - TATHU (goes19_web/tathu_web/diag/ — GeoJSON de Sistemas Convectivos de Mesoescala
     com Tmin, fase, fração convectiva, duração e distância a Rio das Ostras).
   - Reserva fiel dos canais individuais INMET (atualizados a cada 10 min com .jgw 0,02°):
     * TN -> ams_realcada_alta (IR 10,35 µm Realçada DSA)
     * IV -> ams_ret_ch13_alta (Banda 13 IR 10,35 µm)
     * VA -> ams_ret_ch08_alta (Banda 08 Vapor d'Água 6,19 µm)
     * VI -> ams_ret_ch02_alta (Banda 02 Visível 0,64 µm — diurno)

Regras operacionais:
- NÃO acumula imagens históricas no repositório: salva apenas nomes estáveis em img/satelite/
  com a fonte no nome (dsat_se_*.jpg e dsat_reserva_se_*.jpg) e limpa arquivos antigos.
- Falha do DSAT preserva o último cache bom marcado como desatualizado sem derrubar o INMET
  nem a sincronização.
- Suporta rota direta primeiro e fallback via INEA_PROXY_URL (sem nunca expor token em logs).
"""

from __future__ import annotations

import argparse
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
from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
IMG_SAT_DIR = ROOT_DIR / "img" / "satelite"
OUT_JSON = DATA_DIR / "dsat_satelite.json"

DSAT_PORTAL_URL = "https://www.cptec.inpe.br/dsat/"
DSAT_TILE_HOSTS = [
    "https://s1.cptec.inpe.br",
    "https://s0.cptec.inpe.br",
    "https://s2.cptec.inpe.br",
    "https://s3.cptec.inpe.br",
]
FTP_GOES19_BASE = "https://ftp.cptec.inpe.br/goes/goes19"

BRT = timezone(timedelta(hours=-3))
STALE_MINUTES = 60.0

# Coordenadas de Rio das Ostras - RJ
RO_LAT = -22.5269
RO_LON = -41.9450

# Constantes exatas da projeção geoestacionária GOES-R do DSAT (extraídas de dsat.min.js)
GOES_REQ = 6378137.0
GOES_RPOL = 6356752.31414
GOES_H = 42164160.0
GOES_H_SAT = 35786023.0
GOES_LAMBDA0 = math.radians(-75.0)
GOES_E = 0.0818191910435
DSAT_FULL_W = 5424.0
DSAT_FULL_H = 5424.0
DSAT_ZOOM = 5  # zoom nativo (2 km) para a grade 5424x5424

# Recorte geográfico Sudeste / RJ para os produtos em grade regular (.jgw / Hidroestimador)
SE_LAT_N = -18.5
SE_LAT_S = -26.5
SE_LON_W = -47.5
SE_LON_E = -37.5

# Janela de recorte nos tiles DSAT (zoom 5) centrada no Sudeste/RJ sem distorção
# Rio das Ostras fica em ~(4247, 3875) -> tile (16, 15).
# Bloco de tiles x=14..17 (4 tiles), y=14..16 (3 tiles) = 1024x768, recortado em 880x660 ao redor do SE/RJ.
TILE_X_MIN, TILE_X_MAX = 14, 17
TILE_Y_MIN, TILE_Y_MAX = 14, 16
CROP_BOX_IN_STITCH = (100, 35, 980, 695)  # 880x660 px (4:3), cobrindo SP, RJ, MG, ES e oceano adjacente

REQ_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "*/*",
    "Referer": "https://www.cptec.inpe.br/dsat/",
}

# Catálogo real completo descoberto em dsat.min.js (documentação transparente)
CATALOGO_DSAT_COMPLETO = {
    "canais_abi_16": [f"ch{i:02d}" for i in range(1, 17)],
    "realces_5": [
        "ch08_cpt_WVCOLOR35",
        "ch09_cpt_WVCOLOR35",
        "ch10_cpt_WVCOLOR35",
        "ch13_cpt_IR4AVHRR6",
        "ch13_cpt_DSA",
    ],
    "rgbs_14": [
        "true_color_ch13_dsa",
        "airmass",
        "convective_storm",
        "day_snow_fog",
        "night_microphysics",
        "simple_wv",
        "differential_wv",
        "natural_color",
        "cloud_phase_eumetsat",
        "day_cloud_phase_jma",
        "fire_temperature",
        "dust",
        "ash",
        "so2",
    ],
    "glm_3": [
        "glm_density_group_pixel",
        "glm_density_group_marker",
        "glm_density_event_pixel",
    ],
    "radar_1": ["radar/cappi/cappi3km"],
    "vetoriais_e_complementares_cptec": [
        "tathu_web (Sistemas Convectivos de Mesoescala GOES-19)",
        "hidroest/est_prec (Hidroestimador GOES-19 — taxa instantânea mm/h)",
        "goes19_web/ams_* (GOES-19 canais individuais 0,02° — reserva INMET)",
    ],
}

# Produtos exclusivos que entram no site (sem duplicar os 5 canais do INMET)
EXCLUSIVOS_DEFS = [
    {
        "sigla": "TRUE_COLOR_IR",
        "nome": "True-Color + IR (DSA)",
        "produto_dsat": "true_color_ch13_dsa",
        "banda": "GOES-19 RGB True-Color + Banda 13 (10,35 µm DSA)",
        "arquivo": "dsat_se_true_color_ir.jpg",
        "tipo": "tile_rgb",
        "descricao": "Composição padrão do DSAT: luz natural de dia e realce de topos convectivos (IR 10,35 µm) à noite e em tempestades.",
    },
    {
        "sigla": "RADAR_CAPPI",
        "nome": "Mosaico RADAR (CAPPI 3km)",
        "produto_dsat": "radar/cappi/cappi3km",
        "banda": "Mosaico RADAR CPTEC/INPE — CAPPI 3 km (Refletividade dBZ)",
        "arquivo": "dsat_se_radar_cappi.jpg",
        "tipo": "tile_overlay_radar",
        "descricao": "Refletividade de radar meteorológico a 3 km de altitude (5 a 65 dBZ) sobreposta à base de satélite GOES-19.",
    },
    {
        "sigla": "GLM_RAIOS",
        "nome": "Raios GLM (Descargas)",
        "produto_dsat": "glm_density_group_pixel",
        "banda": "GOES-19 GLM — Densidade de Grupos de Descargas Elétricas",
        "arquivo": "dsat_se_glm_raios.jpg",
        "tipo": "tile_overlay_glm",
        "descricao": "Mapeamento geostacionário de descargas elétricas (raios) atualizado a cada 5 minutos pelo sensor GLM do GOES-19.",
    },
    {
        "sigla": "HIDROEST",
        "nome": "Chuva Estimada (Hidroest.)",
        "produto_dsat": "hidroest/est_prec",
        "banda": "GOES-19 Hidroestimador CPTEC/INPE — Taxa Instantânea (mm/h)",
        "arquivo": "dsat_se_hidroest.jpg",
        "tipo": "hidroestimador",
        "descricao": "Estimativa instantânea de precipitação por satélite (mm/h) — estimativa qualitativa/quantitativa por topo de nuvem, NÃO substitui medição de pluviômetro.",
    },
    {
        "sigla": "NEVOEIRO_RGB",
        "nome": "Nevoeiro / Nuvens Baixas",
        "produto_dsat": "auto_fog_rgb",
        "banda": "GOES-19 RGB Night Microphysics (noite) / Day Snow Fog (dia)",
        "arquivo": "dsat_se_nevoeiro.jpg",
        "tipo": "tile_rgb_fog",
        "descricao": "RGB especializado para identificar nevoeiro marítimo e estratos baixos no litoral fluminense, alternando automaticamente entre modo diurno e noturno.",
    },
    {
        "sigla": "AIRMASS",
        "nome": "Massas de Ar (RGB)",
        "produto_dsat": "airmass",
        "banda": "GOES-19 RGB Airmass (Bandas 08, 10, 12 e 13)",
        "arquivo": "dsat_se_airmass.jpg",
        "tipo": "tile_rgb",
        "descricao": "Destaca massas de ar, frentes frias, jatos em altitude e intrusões de ar seco sobre o Sudeste e Atlântico Sul.",
    },
]

# Mapeamento dos 5 canais de RESERVA (backup automático caso o INMET falhe ou fique > 60 min)
RESERVA_DEFS = [
    {
        "sigla": "TN",
        "nome": "Topo das Nuvens (T °C)",
        "banda": "GOES-19 Banda 13 (10,35 µm Realçada DSA — CPTEC/INPE)",
        "arquivo": "dsat_reserva_se_tn.jpg",
        "fonte_tipo": "ftp_ams",
        "ftp_dir": "goes19_web/ams_realcada_alta",
        "ftp_prefix": "S11161222",
    },
    {
        "sigla": "IV",
        "nome": "Infravermelho Termal",
        "banda": "GOES-19 Banda 13 (10,35 µm — CPTEC/INPE)",
        "arquivo": "dsat_reserva_se_iv.jpg",
        "fonte_tipo": "ftp_ams",
        "ftp_dir": "goes19_web/ams_ret_ch13_alta",
        "ftp_prefix": "S11161113",
    },
    {
        "sigla": "VP",
        "nome": "Vapor d'Água Realçado",
        "banda": "GOES-19 RGB Simple Water Vapor (DSAT / CPTEC-INPE)",
        "arquivo": "dsat_reserva_se_vp.jpg",
        "fonte_tipo": "dsat_tile",
        "produto_dsat": "simple_wv",
    },
    {
        "sigla": "VA",
        "nome": "Vapor d'Água",
        "banda": "GOES-19 Banda 08 (6,19 µm — CPTEC/INPE)",
        "arquivo": "dsat_reserva_se_va.jpg",
        "fonte_tipo": "ftp_ams",
        "ftp_dir": "goes19_web/ams_ret_ch08_alta",
        "ftp_prefix": "S11161108",
    },
    {
        "sigla": "VI",
        "nome": "Visível",
        "banda": "GOES-19 Banda 02 (0,64 µm — diurno, CPTEC/INPE)",
        "arquivo": "dsat_reserva_se_vi.jpg",
        "fonte_tipo": "ftp_ams",
        "ftp_dir": "goes19_web/ams_ret_ch02_alta",
        "ftp_prefix": "S11161102",
    },
]

EXPECTED_FILES = {d["arquivo"] for d in EXCLUSIVOS_DEFS} | {d["arquivo"] for d in RESERVA_DEFS}


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _proxy_url_from_env() -> str:
    return (os.environ.get("INEA_PROXY_URL") or "").strip()


def _build_proxy_request_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


def fetch_bytes(url: str, *, allow_proxy: bool = True, timeout: int = 18) -> tuple[bytes, str]:
    """Busca bytes diretamente primeiro; em erro HTTP/rede tenta proxy se configurado."""
    last_err = None
    ctx = _ssl_context()
    # 1. Direto
    try:
        req = urllib.request.Request(url, headers=REQ_HEADERS)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return r.read(), "direto"
    except Exception as exc:
        last_err = exc

    # 2. Proxy (sem nunca logar URL/token)
    proxy_base = _proxy_url_from_env() if allow_proxy else ""
    if proxy_base:
        try:
            purl = _build_proxy_request_url(proxy_base, url)
            req = urllib.request.Request(purl, headers={"User-Agent": REQ_HEADERS["User-Agent"]})
            with urllib.request.urlopen(req, timeout=timeout + 6, context=ctx) as r:
                return r.read(), "proxy"
        except Exception as exc:
            last_err = exc

    raise RuntimeError(str(last_err))


def fetch_json(url: str, *, allow_proxy: bool = True, timeout: int = 15) -> tuple[dict, str]:
    raw, route = fetch_bytes(url, allow_proxy=allow_proxy, timeout=timeout)
    return json.loads(raw.decode("utf-8", errors="replace")), route


def latlon_to_dsat_full_px(lat: float, lon: float) -> tuple[float, float]:
    """Projeção exata do DSAT (latlon2leaflet de dsat.min.js) para grade 5424x5424 (zoom 5)."""
    lat_r = math.radians(lat)
    lon_r = math.radians(lon)
    phi_c = math.atan(0.9933056199769881 * math.tan(lat_r))
    rc = GOES_RPOL / math.sqrt(1.0 - GOES_E * GOES_E * (math.cos(phi_c) ** 2))
    sx = GOES_H - rc * math.cos(phi_c) * math.cos(lon_r - GOES_LAMBDA0)
    sy = -rc * math.cos(phi_c) * math.sin(lon_r - GOES_LAMBDA0)
    sz = rc * math.sin(phi_c)
    x = math.asin(-sy / math.sqrt(sx * sx + sy * sy + sz * sz)) * GOES_H_SAT
    y = math.atan(sz / sx) * GOES_H_SAT
    col = (x + 5434894.67527) / 10869789.35054 * DSAT_FULL_W
    lin = DSAT_FULL_H - (y + 5434894.67527) / 10869789.35054 * DSAT_FULL_H
    return col, lin


def ro_px_in_cropped_tile() -> tuple[int, int]:
    """Posição exata de Rio das Ostras dentro da imagem recortada dos tiles DSAT (880x660)."""
    col, lin = latlon_to_dsat_full_px(RO_LAT, RO_LON)
    x_stitch = col - TILE_X_MIN * 256.0
    y_stitch = lin - TILE_Y_MIN * 256.0
    return int(round(x_stitch - CROP_BOX_IN_STITCH[0])), int(round(y_stitch - CROP_BOX_IN_STITCH[1]))


def solar_elevation_deg(dt_utc: datetime, lat: float = RO_LAT, lon: float = RO_LON) -> float:
    """Elevação solar aproximada (graus) em Rio das Ostras para identificar dia vs noite."""
    doy = dt_utc.timetuple().tm_yday
    hour = dt_utc.hour + dt_utc.minute / 60.0 + dt_utc.second / 3600.0
    gamma = 2.0 * math.pi / 365.0 * (doy - 1 + (hour - 12.0) / 24.0)
    decl = (
        0.006918
        - 0.399912 * math.cos(gamma)
        + 0.070257 * math.sin(gamma)
        - 0.006758 * math.cos(2 * gamma)
        + 0.000907 * math.sin(2 * gamma)
    )
    eqtime = 229.18 * (
        0.000075
        + 0.001868 * math.cos(gamma)
        - 0.032077 * math.sin(gamma)
        - 0.014615 * math.cos(2 * gamma)
        - 0.040849 * math.sin(2 * gamma)
    )
    tst = (hour * 60.0 + eqtime + 4.0 * lon) % 1440.0
    ha = math.radians(tst / 4.0 - 180.0)
    lat_r = math.radians(lat)
    sin_alt = math.sin(lat_r) * math.sin(decl) + math.cos(lat_r) * math.cos(decl) * math.cos(ha)
    return math.degrees(math.asin(max(-1.0, min(1.0, sin_alt))))


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def bearing_cardinal(lat1: float, lon1: float, lat2: float, lon2: float) -> str:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    deg = (math.degrees(math.atan2(y, x)) + 360.0) % 360.0
    dirs = ["N", "NE", "L", "SE", "S", "SO", "O", "NO"]
    return dirs[int((deg + 22.5) // 45) % 8]


def parse_dsat_date(s: str) -> datetime:
    return datetime.strptime(s.strip(), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)


def fmt_brt(dt_utc: datetime) -> str:
    return dt_utc.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")


def fmt_utc_iso(dt_utc: datetime) -> str:
    return dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ")


def get_dsat_latest_time(product_id: str, allow_proxy: bool = True) -> tuple[datetime, str]:
    url = f"https://s1.cptec.inpe.br/goes/goes16/web_tiles/json/{product_id}/lastest.json?t={int(time.time())}"
    data, route = fetch_json(url, allow_proxy=allow_proxy, timeout=12)
    dt = parse_dsat_date(data["date"])
    return dt, route


def stitch_dsat_tiles(
    url_template_fn,
    *,
    allow_proxy: bool = True,
    mode: str = "RGBA",
    allow_missing_tiles: bool = False,
) -> tuple[Image.Image, str]:
    """Baixa e costura o bloco 4x3 de tiles DSAT (zoom 5) em paralelo."""
    w_tiles = TILE_X_MAX - TILE_X_MIN + 1
    h_tiles = TILE_Y_MAX - TILE_Y_MIN + 1
    canvas = Image.new("RGBA", (w_tiles * 256, h_tiles * 256), (0, 0, 0, 0))
    coords = [(tx, ty) for ty in range(TILE_Y_MIN, TILE_Y_MAX + 1) for tx in range(TILE_X_MIN, TILE_X_MAX + 1)]
    used_route = "direto"
    ok_count = 0

    def _dl(idx_xy):
        idx, (tx, ty) = idx_xy
        host = DSAT_TILE_HOSTS[idx % len(DSAT_TILE_HOSTS)]
        url = url_template_fn(host, tx, ty)
        try:
            raw, r = fetch_bytes(url, allow_proxy=allow_proxy, timeout=14)
            im = Image.open(io.BytesIO(raw)).convert("RGBA")
            return tx, ty, im, r, None
        except Exception as exc:
            return tx, ty, None, None, str(exc)

    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(_dl, (i, xy)) for i, xy in enumerate(coords)]
        for fut in as_completed(futs):
            tx, ty, im, r, err = fut.result()
            if im is not None:
                canvas.paste(im, ((tx - TILE_X_MIN) * 256, (ty - TILE_Y_MIN) * 256))
                ok_count += 1
                if r == "proxy":
                    used_route = "proxy"
            elif not allow_missing_tiles:
                raise RuntimeError(f"Tile {tx}/{ty} falhou: {err}")

    if ok_count == 0:
        raise RuntimeError("Nenhum tile DSAT baixado com sucesso")

    cropped = canvas.crop(CROP_BOX_IN_STITCH)
    return (cropped.convert(mode) if mode != "RGBA" else cropped), used_route


def _load_ttf_font(size: int = 12, bold: bool = False):
    candidates = (
        [
            "C:/Windows/Fonts/arialbd.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        ]
        if bold
        else [
            "C:/Windows/Fonts/arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        ]
    )
    for fp in candidates:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def draw_ro_marker_and_stamp(
    img_rgb: Image.Image,
    ro_xy: tuple[int, int],
    title: str,
    stamp_brt: str,
    stamp_utc: str,
    extra_footer: str = "",
) -> Image.Image:
    """Adiciona marcador discreto de Rio das Ostras e barra superior/inferior informativa."""
    im = img_rgb.convert("RGB")
    w, h = im.size
    draw = ImageDraw.Draw(im, "RGBA")
    font_title = _load_ttf_font(13, bold=True)
    font_sm = _load_ttf_font(12, bold=False)
    font_pin = _load_ttf_font(12, bold=True)

    # Marcador de Rio das Ostras (círculo laranja + contorno branco + rótulo)
    rx, ry = ro_xy
    if 10 <= rx <= w - 10 and 10 <= ry <= h - 10:
        draw.ellipse((rx - 8, ry - 8, rx + 8, ry + 8), outline=(255, 255, 255, 235), width=2)
        draw.ellipse((rx - 4, ry - 4, rx + 4, ry + 4), fill=(255, 130, 68, 255), outline=(0, 0, 0, 220), width=1)
        label = "Rio das Ostras"
        bbox = draw.textbbox((0, 0), label, font=font_pin)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        lx = min(rx + 11, w - tw - 12)
        ly = max(30, ry - th // 2 - 2)
        draw.rectangle((lx - 4, ly - 2, lx + tw + 5, ly + th + 4), fill=(10, 18, 36, 205), outline=(255, 130, 68, 160))
        draw.text((lx, ly), label, fill=(255, 225, 190, 255), font=font_pin)

    # Faixa superior semitransparente com produto e horário
    draw.rectangle((0, 0, w, 28), fill=(10, 18, 36, 222))
    draw.text((10, 6), f"DSAT / CPTEC-INPE (GOES-19)  |  {title}", fill=(255, 255, 255, 255), font=font_title)
    time_txt = f"{stamp_brt} ({stamp_utc})"
    tb = draw.textbbox((0, 0), time_txt, font=font_sm)
    draw.text((max(10, w - (tb[2] - tb[0]) - 12), 7), time_txt, fill=(255, 196, 140, 255), font=font_sm)

    if extra_footer:
        draw.rectangle((0, h - 25, w, h), fill=(10, 18, 36, 218))
        draw.text((10, h - 19), extra_footer, fill=(226, 232, 240, 255), font=font_sm)

    return im


def analyze_radar_roi(radar_rgba: Image.Image, ro_xy: tuple[int, int]) -> dict:
    """Extrai estatísticas de refletividade (dBZ aproximado pela paleta oficial CAPPI 3km) sobre RO e entorno."""
    arr = np.array(radar_rgba)
    h, w, _ = arr.shape
    rx, ry = ro_xy

    def _classify_patch(half: int) -> dict:
        x0, x1 = max(0, rx - half), min(w, rx + half + 1)
        y0, y1 = max(0, ry - half), min(h, ry + half + 1)
        sub = arr[y0:y1, x0:x1]
        alpha = sub[:, :, 3]
        valid = alpha > 40
        total = int(sub.shape[0] * sub.shape[1])
        n_echo = int(valid.sum())
        if n_echo == 0 or total == 0:
            return {
                "cobertura_eco_pct": 0.0,
                "eco_forte_pct": 0.0,
                "classe_max": "sem_eco",
                "dbz_faixa_max": "Sem eco (< 10 dBZ)",
            }
        r = sub[:, :, 0][valid].astype(np.int32)
        g = sub[:, :, 1][valid].astype(np.int32)
        b = sub[:, :, 2][valid].astype(np.int32)

        # Paleta oficial radar-cappi-cappi3km-pt-br.png:
        # 50-65 dBZ: vermelho/bordô (r>130, g<70, b<60)
        # 35-50 dBZ: amarelo/laranja (r>190, g>=90, b<80)
        # 20-35 dBZ: verde (g>90, r<140, b<100)
        # 10-20 dBZ: ciano/azul (b>120, r<90)
        m_sev = (r > 120) & (g < 75) & (b < 65)
        m_forte = (r > 180) & (g >= 75) & (b < 90)
        m_mod = (g > 85) & (r < 150) & (b < 110)
        m_fraco = (b > 110) & (r < 100)

        n_sev = int(m_sev.sum())
        n_forte = int(m_forte.sum())
        n_mod = int(m_mod.sum())
        n_fraco = int(m_fraco.sum())

        if n_sev >= 3:
            cmax, dbz_txt = "severo", "50–65 dBZ (chuva muito forte / granizo)"
        elif n_forte >= 3:
            cmax, dbz_txt = "forte", "35–50 dBZ (chuva forte)"
        elif n_mod >= 5:
            cmax, dbz_txt = "moderado", "20–35 dBZ (chuva leve a moderada)"
        elif n_fraco >= 5 or n_echo >= 8:
            cmax, dbz_txt = "fraco", "10–20 dBZ (chuva fraca / garoa)"
        else:
            cmax, dbz_txt = "isolado", "Ecos muito fracos / isolados"

        return {
            "cobertura_eco_pct": round(100.0 * n_echo / total, 1),
            "eco_forte_pct": round(100.0 * (n_forte + n_sev) / total, 1),
            "classe_max": cmax,
            "dbz_faixa_max": dbz_txt,
        }

    # No zoom 5 (~2 km/px): half=18 (~36 km local), half=65 (~130 km entorno)
    return {
        "roi_local_35km": _classify_patch(18),
        "roi_entorno_130km": _classify_patch(65),
    }


def analyze_glm_roi(glm_rgba: Image.Image, ro_xy: tuple[int, int]) -> dict:
    """Detecta presença e intensidade relativa de descargas elétricas GLM sobre RO e entorno."""
    arr = np.array(glm_rgba)
    h, w, _ = arr.shape
    rx, ry = ro_xy

    def _scan(half: int) -> dict:
        x0, x1 = max(0, rx - half), min(w, rx + half + 1)
        y0, y1 = max(0, ry - half), min(h, ry + half + 1)
        sub = arr[y0:y1, x0:x1]
        valid = sub[:, :, 3] > 40
        n_px = int(valid.sum())
        if n_px == 0:
            return {"pixels_ativos": 0, "atividade": "sem_descargas"}
        # Paleta GLM (roxo escuro = 1..100, magenta/salmão = 100..250, amarelo = 300+)
        r = sub[:, :, 0][valid].astype(np.float32)
        g = sub[:, :, 1][valid].astype(np.float32)
        high = int(((r > 210) & (g > 140)).sum())
        med = int(((r > 160) & (g > 70)).sum())
        if high >= 3 or n_px >= 60:
            lvl = "alta"
        elif med >= 4 or n_px >= 15:
            lvl = "moderada"
        else:
            lvl = "isolada"
        return {"pixels_ativos": n_px, "atividade": lvl}

    return {
        "roi_local_35km": _scan(18),
        "roi_entorno_150km": _scan(75),
    }


def collect_hidroestimador(
    dt_hint: datetime,
    base_tile_rgb: Image.Image,
    refs_rgba: Image.Image,
    ro_xy_tile: tuple[int, int],
    *,
    allow_proxy: bool = True,
) -> tuple[dict, str]:
    """
    Baixa a grade binária oficial do Hidroestimador GOES-19 (mm/h) e a imagem web (.gif),
    extrai valores quantitativos exatos sobre Rio das Ostras e entorno, e gera mapa limpo do SE/RJ.
    """
    # Testa dt_hint e até 4 passos anteriores de 10 min (às vezes Hidroestimador tem +10 min de defasagem)
    route_used = "direto"
    chosen_dt = None
    bin_raw = None
    ctl_text = None

    for step in range(0, 6):
        cand = dt_hint - timedelta(minutes=10 * step)
        ymd_hm = cand.strftime("%Y%m%d%H%M")
        ym = cand.strftime("%Y/%m")
        url_bin = f"{FTP_GOES19_BASE}/hidroest/est_prec/{ym}/S11166352_{ymd_hm}.bin"
        url_ctl = f"{FTP_GOES19_BASE}/hidroest/est_prec/{ym}/S11166352_{ymd_hm}.ctl"
        try:
            b, r = fetch_bytes(url_bin, allow_proxy=allow_proxy, timeout=18)
            if len(b) == 1349 * 1613 * 2:
                bin_raw = b
                chosen_dt = cand
                route_used = r
                try:
                    c_raw, _ = fetch_bytes(url_ctl, allow_proxy=allow_proxy, timeout=10)
                    ctl_text = c_raw.decode("utf-8", errors="replace")
                except Exception:
                    ctl_text = ""
                break
        except Exception:
            continue

    if bin_raw is None or chosen_dt is None:
        raise RuntimeError("Hidroestimador GOES-19 (.bin) indisponível nos últimos 60 min")

    # Parse oficial da grade .ctl (confirmado em S11166352_*.ctl):
    # OPTIONS yrev | XDEF 1349 LINEAR 278.00 0.0382513 | YDEF 1613 LINEAR -44.95 0.0359477
    # VARS 1: rr 0 -1,40,2,1 Instantaneous rainfall(x10)
    nx, ny = 1349, 1613
    lon0 = 278.0 - 360.0  # -82.0
    dlon = 0.0382513
    lat_south = -44.95
    dlat = 0.0359477
    lat_north = lat_south + (ny - 1) * dlat

    arr = np.frombuffer(bin_raw, dtype="<i2").reshape((ny, nx)).astype(np.float32) / 10.0
    arr = np.where(arr < 0, 0.0, arr)

    c_ro = int(round((RO_LON - lon0) / dlon))
    r_ro = int(round((lat_north - RO_LAT) / dlat))

    val_ponto = float(arr[r_ro, c_ro])
    # ~25 km (raio ~6 células de ~4 km)
    local_patch = arr[max(0, r_ro - 6) : min(ny, r_ro + 7), max(0, c_ro - 6) : min(nx, c_ro + 7)]
    # ~120 km (Leste Fluminense / Baixadas Litorâneas / oceano adjacente)
    entorno_patch = arr[max(0, r_ro - 28) : min(ny, r_ro + 29), max(0, c_ro - 30) : min(nx, c_ro + 30)]

    local_max = float(local_patch.max())
    local_mean = float(local_patch.mean())
    local_active_pct = float(100.0 * (local_patch > 0.1).sum() / max(1, local_patch.size))
    entorno_max = float(entorno_patch.max())
    entorno_active_pct = float(100.0 * (entorno_patch > 0.1).sum() / max(1, entorno_patch.size))

    # Renderiza mapa do Hidroestimador recortado no SE/RJ (sem distorção, cos(-22.5°))
    r0 = max(0, int(round((lat_north - SE_LAT_N) / dlat)))
    r1 = min(ny, int(round((lat_north - SE_LAT_S) / dlat)))
    c0 = max(0, int(round((SE_LON_W - lon0) / dlon)))
    c1 = min(nx, int(round((SE_LON_E - lon0) / dlon)))
    sub = arr[r0:r1, c0:c1]

    # Coloriza chuva estimada (mm/h) com transparência onde = 0
    sh, sw = sub.shape
    rgba = np.zeros((sh, sw, 4), dtype=np.uint8)
    # Faixas oficiais de taxa instantânea (mm/h):
    # 0.2-2: ciano | 2-5: azul | 5-10: verde | 10-20: amarelo | 20-35: laranja | 35+: vermelho/magenta
    bands = [
        (0.2, 2.0, (56, 189, 248, 175)),
        (2.0, 5.0, (37, 99, 235, 200)),
        (5.0, 10.0, (34, 197, 94, 215)),
        (10.0, 20.0, (250, 204, 21, 225)),
        (20.0, 35.0, (249, 115, 22, 235)),
        (35.0, 999.0, (239, 68, 68, 245)),
    ]
    for lo, hi, col in bands:
        m = (sub >= lo) & (sub < hi)
        rgba[m] = col

    # Usa um fundo escuro cartográfico limpo + contornos de costa do próprio Hidroestimador GIF (se disponível) ou reprojeção
    # Para manter georreferenciamento 100% exato sem distorção, gera fundo do canal IV/IR recortado na mesma caixa SE!
    out_w = 880
    # Preserva proporção física real em lat=-22.5°
    phys_ratio = ((SE_LON_E - SE_LON_W) * math.cos(math.radians(RO_LAT))) / (SE_LAT_N - SE_LAT_S)
    out_h = int(round(out_w / phys_ratio))

    # Tenta buscar a imagem IR ams_ret_ch13_alta (ou fundo escuro) para contexto exato de nuvens/costa
    bg = Image.new("RGBA", (out_w, out_h), (11, 19, 36, 255))
    try:
        ymd_hm = chosen_dt.strftime("%Y%m%d%H%M")
        ym = chosen_dt.strftime("%Y/%m")
        ir_url = f"{FTP_GOES19_BASE}/goes19_web/ams_ret_ch13_alta/{ym}/S11161113_{ymd_hm}.jpg"
        ir_raw, _ = fetch_bytes(ir_url, allow_proxy=allow_proxy, timeout=16)
        ir_im = _crop_ams_georef(ir_raw, out_w, out_h)
        # Escurece ligeiramente o fundo IR para a chuva estimada colorida saltar aos olhos
        ir_arr = (np.array(ir_im).astype(np.float32) * 0.62).astype(np.uint8)
        bg = Image.fromarray(ir_arr, mode="RGB").convert("RGBA")
    except Exception:
        pass

    rain_im = Image.fromarray(rgba, mode="RGBA").resize((out_w, out_h), Image.Resampling.NEAREST)
    composed = Image.alpha_composite(bg, rain_im).convert("RGB")

    # Posição exata de Rio das Ostras na caixa SE_LON_W..SE_LON_E / SE_LAT_S..SE_LAT_N
    ro_x = int(round((RO_LON - SE_LON_W) / (SE_LON_E - SE_LON_W) * out_w))
    ro_y = int(round((SE_LAT_N - RO_LAT) / (SE_LAT_N - SE_LAT_S) * out_h))

    # Desenha legenda compacta de taxa instantânea (mm/h) no canto inferior direito
    draw = ImageDraw.Draw(composed, "RGBA")
    lx0, ly0 = out_w - 310, out_h - 62
    draw.rectangle((lx0, ly0, out_w - 8, out_h - 28), fill=(10, 18, 36, 225), outline=(148, 163, 184, 150))
    font_leg = _load_ttf_font(11, bold=False)
    draw.text((lx0 + 7, ly0 + 3), "Taxa instantânea estimada (mm/h):", fill=(226, 232, 240, 255), font=font_leg)
    swatches = [("0,2+", (56, 189, 248)), ("2+", (37, 99, 235)), ("5+", (34, 197, 94)), ("10+", (250, 204, 21)), ("20+", (249, 115, 22)), ("35+", (239, 68, 68))]
    sx = lx0 + 7
    for lbl, rgb in swatches:
        draw.rectangle((sx, ly0 + 19, sx + 10, ly0 + 28), fill=rgb + (255,))
        draw.text((sx + 13, ly0 + 17), lbl, fill=(241, 245, 249, 255), font=font_leg)
        sx += 49

    footer = (
        f"Hidroestimador GOES-19 (ESTIMATIVA, nao medicao) | "
        f"RO ponto: {val_ponto:.1f} mm/h | Raio 25km max: {local_max:.1f} mm/h | Entorno 120km max: {entorno_max:.1f} mm/h"
    )
    final_im = draw_ro_marker_and_stamp(
        composed,
        (ro_x, ro_y),
        "Hidroestimador GOES-19 — Taxa de Chuva Estimada (mm/h)",
        fmt_brt(chosen_dt),
        chosen_dt.strftime("%H:%M UTC"),
        extra_footer=footer,
    )
    IMG_SAT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = IMG_SAT_DIR / "dsat_se_hidroest.jpg"
    final_im.save(out_path, format="JPEG", quality=86, optimize=True)

    now_utc = datetime.now(timezone.utc)
    age_min = round(max(0.0, (now_utc - chosen_dt).total_seconds() / 60.0), 1)

    return {
        "sigla": "HIDROEST",
        "nome": "Chuva Estimada (Hidroest.)",
        "produto_dsat": "hidroest/est_prec",
        "fonte": "CPTEC/INPE (Hidroestimador GOES-19)",
        "satelite": "GOES-19",
        "banda": "Hidroestimador GOES-19 — Taxa Instantânea de Precipitação (mm/h)",
        "horario_utc": fmt_utc_iso(chosen_dt),
        "horario_brt": fmt_brt(chosen_dt),
        "idade_minutos": age_min,
        "desatualizado": age_min > STALE_MINUTES,
        "caminho_local": "img/satelite/dsat_se_hidroest.jpg",
        "status_coleta": "ok",
        "rota_usada": route_used,
        "erro": None,
        "quantitativo": {
            "eh_estimativa_satelite": True,
            "aviso_metodologico": "Estimativa instantânea de taxa de chuva por satélite (Hidroestimador GOES-19, em mm/h); não equivale a medição de pluviômetro.",
            "variavel_fonte": "Instantaneous rainfall (rr)",
            "unidade": "mm/h",
            "periodo_acumulacao": "taxa instantânea (atualização a cada 10 min)",
            "rio_das_ostras_ponto_mm_h": round(val_ponto, 1),
            "raio_25km_max_mm_h": round(local_max, 1),
            "raio_25km_media_mm_h": round(local_mean, 2),
            "raio_25km_area_ativa_pct": round(local_active_pct, 1),
            "entorno_120km_max_mm_h": round(entorno_max, 1),
            "entorno_120km_area_ativa_pct": round(entorno_active_pct, 1),
        },
    }, route_used


def _crop_ams_georef(jpg_bytes: bytes, out_w: int = 880, out_h: int = 762) -> Image.Image:
    """
    Recorta exatamente a caixa SE/RJ de uma imagem ams_*_alta do CPTEC/INPE usando o .jgw padrão
    (dx=0.02°, dy=-0.02°, lon_ul=-100.0°, lat_ul=+12.52°), preservando a proporção geográfica real.
    """
    im = Image.open(io.BytesIO(jpg_bytes)).convert("RGB")
    w, h = im.size
    lon_ul, lat_ul = -100.0, 12.52
    dx, dy = 0.02, 0.02
    x0 = max(0, min(w - 2, int(round((SE_LON_W - lon_ul) / dx))))
    x1 = max(x0 + 2, min(w, int(round((SE_LON_E - lon_ul) / dx))))
    y0 = max(0, min(h - 2, int(round((lat_ul - SE_LAT_N) / dy))))
    y1 = max(y0 + 2, min(h, int(round((lat_ul - SE_LAT_S) / dy))))
    cropped = im.crop((x0, y0, x1, y1))
    return cropped.resize((out_w, out_h), Image.Resampling.LANCZOS)


def collect_tathu_systems(dt_hint: datetime, *, allow_proxy: bool = True) -> dict:
    """Coleta sistemas convectivos de mesoescala (TATHU/GOES-19) e filtra os próximos a Rio das Ostras."""
    for step in range(0, 4):
        cand = dt_hint - timedelta(minutes=10 * step)
        ym = cand.strftime("%Y/%m")
        ymd_hm = cand.strftime("%Y%m%d%H%M")
        url = f"{FTP_GOES19_BASE}/goes19_web/tathu_web/diag/{ym}/goes19_diagnostic_{ymd_hm}.json"
        try:
            data, route = fetch_json(url, allow_proxy=allow_proxy, timeout=18)
            feats = data.get("features", [])
            nearby = []
            for f in feats:
                p = f.get("properties") or {}
                lat = p.get("Latitude")
                lon = p.get("Longitude")
                if lat is None or lon is None:
                    continue
                dist = haversine_km(RO_LAT, RO_LON, float(lat), float(lon))
                if dist <= 300.0:
                    tmin_k = p.get("Tmin")
                    tmin_c = round(float(tmin_k) - 273.15, 1) if tmin_k is not None else None
                    nearby.append({
                        "distancia_km": round(dist, 1),
                        "direcao": bearing_cardinal(RO_LAT, RO_LON, float(lat), float(lon)),
                        "fase": p.get("phase") or "Indefinida",
                        "tmin_c": tmin_c,
                        "fracao_convectiva_pct": round(float(p.get("FracConv") or 0.0), 1),
                        "duracao_h": round(float(p.get("Duracao") or 0.0), 2),
                        "area_km2": round(float(p.get("area") or 0.0), 0),
                    })
            nearby.sort(key=lambda x: x["distancia_km"])
            return {
                "status_coleta": "ok",
                "rota_usada": route,
                "horario_utc": fmt_utc_iso(cand),
                "horario_brt": fmt_brt(cand),
                "total_sistemas_america_sul": len(feats),
                "sistemas_ate_300km": len(nearby),
                "sistema_mais_proximo": nearby[0] if nearby else None,
                "sistemas_proximos": nearby[:5],
            }
        except Exception:
            continue

    return {
        "status_coleta": "indisponivel",
        "rota_usada": None,
        "horario_utc": None,
        "horario_brt": None,
        "total_sistemas_america_sul": 0,
        "sistemas_ate_300km": 0,
        "sistema_mais_proximo": None,
        "sistemas_proximos": [],
    }


def _parse_num_val(val) -> float | None:
    if isinstance(val, (int, float)):
        return float(val)
    if isinstance(val, str):
        s = val.replace("m", "").replace("mm", "").replace(",", ".").strip()
        try:
            return float(s)
        except Exception:
            return None
    return None


def _read_station_and_jundia_context() -> dict:
    """Lê acumulados medidos das estações e nível do Rio Jundiá para cruzar com o Hidroestimador."""
    ctx = {
        "chuva_medida_1h_max_mm": None,
        "chuva_medida_24h_max_mm": None,
        "estacao_pico_24h": None,
        "rio_jundia_nivel_m": None,
        "rio_jundia_status": None,
    }
    try:
        ac = json.loads((DATA_DIR / "acumulados_estacoes.json").read_text(encoding="utf-8"))
        estacoes = ac.get("estacoes") or []
        max_1h = None
        max_24h = None
        best_nome = None
        for e in estacoes:
            v1 = _parse_num_val(e.get("chuva_1h") if e.get("chuva_1h") is not None else e.get("chuva_pluvio_1h"))
            v24 = _parse_num_val(e.get("chuva_24h") if e.get("chuva_24h") is not None else e.get("chuva_hoje"))
            if v1 is not None:
                max_1h = v1 if max_1h is None else max(max_1h, v1)
            if v24 is not None:
                if max_24h is None or v24 > max_24h:
                    max_24h = v24
                    best_nome = e.get("nome_curto") or e.get("nome") or e.get("estacao")
        ctx["chuva_medida_1h_max_mm"] = round(max_1h, 1) if max_1h is not None else None
        ctx["chuva_medida_24h_max_mm"] = round(max_24h, 1) if max_24h is not None else None
        ctx["estacao_pico_24h"] = best_nome

        jd = ac.get("estacao_rio_jundia") or {}
        if isinstance(jd, dict):
            lvl = _parse_num_val(jd.get("nivel_rio"))
            if lvl is not None:
                ctx["rio_jundia_nivel_m"] = round(lvl, 2)
            ctx["rio_jundia_status"] = jd.get("status_rio")
    except Exception:
        pass
    return ctx


def build_observational_summary(
    exclusivos: dict,
    tathu: dict,
    estacoes_ctx: dict,
    any_fresh: bool,
) -> dict:
    """Gera resumo observacional honesto cruzando DSAT (Radar, GLM, Hidroestimador, TATHU) com estações e Jundiá."""
    if not any_fresh:
        return {
            "disponivel": False,
            "aviso_desatualizado": "Imagens do DSAT/CPTEC-INPE com mais de 1 hora ou coleta indisponível — não utilizadas como observação imediata.",
            "texto_resumo": "Monitoramento complementar DSAT/CPTEC-INPE indisponível ou desatualizado (> 1h).",
            "cruzamento_estacoes": estacoes_ctx,
        }

    partes = []

    # 1. RADAR CAPPI 3km
    rad = exclusivos.get("RADAR_CAPPI", {})
    rad_roi = (rad.get("estatisticas") or {}).get("roi_local_35km") or {}
    rad_ent = (rad.get("estatisticas") or {}).get("roi_entorno_130km") or {}
    if rad.get("status_coleta") == "ok" and not rad.get("desatualizado"):
        if rad_roi.get("classe_max") in ("forte", "severo"):
            partes.append(
                f"Mosaico RADAR (CAPPI 3km) detecta núcleos de chuva {rad_roi['classe_max']} ({rad_roi['dbz_faixa_max']}) sobre Rio das Ostras/entorno imediato ({rad_roi.get('cobertura_eco_pct', 0):.0f}% de cobertura de eco)."
            )
        elif rad_roi.get("classe_max") in ("moderado", "fraco"):
            partes.append(
                f"Mosaico RADAR (CAPPI 3km) indica ecos de {rad_roi['dbz_faixa_max']} na região de Rio das Ostras ({rad_roi.get('cobertura_eco_pct', 0):.0f}% da área local)."
            )
        elif rad_ent.get("cobertura_eco_pct", 0) > 2.0:
            partes.append(
                f"RADAR (CAPPI 3km) sem eco significativo sobre Rio das Ostras agora, mas há ecos ({rad_ent.get('dbz_faixa_max')}) no entorno regional (~130 km)."
            )
        else:
            partes.append("Mosaico RADAR (CAPPI 3km) sem ecos relevantes sobre Rio das Ostras no momento.")

    # 2. GLM Raios
    glm = exclusivos.get("GLM_RAIOS", {})
    glm_loc = (glm.get("estatisticas") or {}).get("roi_local_35km") or {}
    glm_ent = (glm.get("estatisticas") or {}).get("roi_entorno_150km") or {}
    if glm.get("status_coleta") == "ok" and not glm.get("desatualizado"):
        if glm_loc.get("atividade") not in (None, "sem_descargas"):
            partes.append(
                f"Sensor GLM (GOES-19) registra atividade elétrica {glm_loc['atividade']} em raio de ~35 km de Rio das Ostras."
            )
        elif glm_ent.get("atividade") not in (None, "sem_descargas"):
            partes.append(
                f"Sem descargas elétricas GLM sobre Rio das Ostras agora, com atividade {glm_ent['atividade']} registrada no entorno regional (~150 km)."
            )
        else:
            partes.append("Sem descargas elétricas (GLM) detectadas sobre Rio das Ostras e entorno próximo.")

    # 3. Hidroestimador (ESTIMATIVA vs MEDIÇÃO)
    hid = exclusivos.get("HIDROEST", {})
    hq = hid.get("quantitativo") or {}
    if hid.get("status_coleta") == "ok" and not hid.get("desatualizado") and hq:
        ponto = hq.get("rio_das_ostras_ponto_mm_h", 0.0)
        rmax = hq.get("raio_25km_max_mm_h", 0.0)
        emax = hq.get("entorno_120km_max_mm_h", 0.0)
        c_1h = estacoes_ctx.get("chuva_medida_1h_max_mm")
        c_24h = estacoes_ctx.get("chuva_medida_24h_max_mm")
        est_txt = ""
        if c_1h is not None or c_24h is not None:
            est_txt = f" Em comparação, os pluviômetros locais mediram até {c_1h if c_1h is not None else 0:.1f} mm na última hora ({c_24h if c_24h is not None else 0:.1f} mm/24h)"
            if estacoes_ctx.get("rio_jundia_nivel_m") is not None:
                est_txt += f" e o Rio Jundiá marca {estacoes_ctx['rio_jundia_nivel_m']:.2f} m"
            est_txt += "."
        if ponto > 0.2 or rmax > 0.5:
            partes.append(
                f"Hidroestimador GOES-19 estima (não é medição) taxa instantânea de {ponto:.1f} mm/h no ponto de Rio das Ostras e pico de {rmax:.1f} mm/h no raio de 25 km (entorno 120 km até {emax:.1f} mm/h).{est_txt}"
            )
        else:
            partes.append(
                f"Hidroestimador GOES-19 estima (não é medição) 0,0 mm/h sobre Rio das Ostras agora (entorno 120 km até {emax:.1f} mm/h).{est_txt}"
            )

    # 4. TATHU Sistemas Convectivos
    if tathu.get("status_coleta") == "ok":
        prox = tathu.get("sistema_mais_proximo")
        if prox:
            partes.append(
                f"TATHU identifica sistema convectivo mais próximo a {prox['distancia_km']:.0f} km a {prox['direcao']} de Rio das Ostras (fase: {prox['fase']}, topo mínimo {prox['tmin_c']} °C, fração convectiva {prox['fracao_convectiva_pct']:.0f}%)."
            )
        else:
            partes.append("TATHU não identifica sistemas convectivos de mesoescala num raio de 300 km de Rio das Ostras.")

    return {
        "disponivel": True,
        "aviso_desatualizado": None,
        "texto_resumo": " ".join(partes),
        "cruzamento_estacoes": estacoes_ctx,
    }


def _mark_cache_degraded(err_msg: str) -> dict:
    """Preserva o último cache válido de DSAT marcado como desatualizado sem quebrar nada."""
    now_utc = datetime.now(timezone.utc)
    if OUT_JSON.exists():
        try:
            old = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except Exception:
            old = {}
    else:
        old = {}

    old["atualizado_em_utc"] = fmt_utc_iso(now_utc)
    old["atualizado_em_brt"] = fmt_brt(now_utc)
    old["status_coleta"] = "degraded_cache" if old.get("produtos_exclusivos") else "error"
    old["desatualizado"] = True
    old["erro_coleta"] = err_msg

    # Recalcula idade real das imagens em cache
    for bucket in ("produtos_exclusivos", "produtos_reserva"):
        for _, item in (old.get(bucket) or {}).items():
            if isinstance(item, dict):
                item["status_coleta"] = "degraded_cache"
                item["desatualizado"] = True
                item["erro"] = err_msg
                if item.get("horario_utc"):
                    try:
                        dt = datetime.fromisoformat(item["horario_utc"].replace("Z", "+00:00"))
                        item["idade_minutos"] = round(max(0.0, (now_utc - dt).total_seconds() / 60.0), 1)
                    except Exception:
                        pass

    old["resumo_observacional_dsat"] = {
        "disponivel": False,
        "aviso_desatualizado": f"Coleta DSAT/CPTEC-INPE indisponível ({err_msg}) — imagens em cache marcadas como desatualizadas e não utilizadas como observação imediata.",
        "texto_resumo": "Fonte DSAT/CPTEC-INPE temporariamente indisponível; mantendo último cache marcado como desatualizado.",
        "cruzamento_estacoes": _read_station_and_jundia_context(),
    }
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(old, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return old


def cleanup_stale_dsat_images() -> None:
    """Remove qualquer imagem dsat_* fora dos nomes estáveis para não inflar o repositório."""
    if not IMG_SAT_DIR.exists():
        return
    for p in IMG_SAT_DIR.glob("dsat_*"):
        if p.name not in EXPECTED_FILES:
            try:
                p.unlink()
            except Exception:
                pass


def collect_all(*, allow_proxy: bool = True, simulate_failure: bool = False) -> dict:
    if simulate_failure:
        return _mark_cache_degraded("Falha simulada (--simulate-failure) para teste de resiliência")

    IMG_SAT_DIR.mkdir(parents=True, exist_ok=True)
    now_utc = datetime.now(timezone.utc)
    sol_elev = solar_elevation_deg(now_utc)
    is_daytime = sol_elev >= 5.0
    ro_xy_tile = ro_px_in_cropped_tile()

    # Carrega cache anterior para preservar itens individuais caso apenas 1 produto falhe
    prev_data = {}
    if OUT_JSON.exists():
        try:
            prev_data = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except Exception:
            prev_data = {}

    rotas_usadas = set()
    erros = []

    # 1. Camadas de referência oficiais do DSAT (fronteiras + rótulos)
    refs_rgba = Image.new("RGBA", (CROP_BOX_IN_STITCH[2] - CROP_BOX_IN_STITCH[0], CROP_BOX_IN_STITCH[3] - CROP_BOX_IN_STITCH[1]), (0, 0, 0, 0))
    try:
        countries_im, r_c = stitch_dsat_tiles(
            lambda h, x, y: f"{h}/goes/goes16/web_tiles/references/countries/{DSAT_ZOOM}/{x}/{y}.png",
            allow_proxy=allow_proxy,
            mode="RGBA",
            allow_missing_tiles=True,
        )
        labels_im, r_l = stitch_dsat_tiles(
            lambda h, x, y: f"{h}/goes/goes16/web_tiles/references/labels/{DSAT_ZOOM}/{x}/{y}.png",
            allow_proxy=allow_proxy,
            mode="RGBA",
            allow_missing_tiles=True,
        )
        refs_rgba = Image.alpha_composite(countries_im, labels_im)
        rotas_usadas.update([r_c, r_l])
    except Exception as exc:
        erros.append(f"references: {exc}")

    # 2. Busca horário mais recente do True-Color + IR (referência principal do DSAT)
    try:
        dt_main, r_dt = get_dsat_latest_time("true_color_ch13_dsa", allow_proxy=allow_proxy)
        rotas_usadas.add(r_dt)
    except Exception as exc:
        return _mark_cache_degraded(f"Falha ao consultar lastest.json do DSAT: {exc}")

    # 3. Coleta produtos EXCLUSIVOS do DSAT
    exclusivos_out: dict[str, dict] = {}
    base_tc_rgba = None

    # 3a. True-Color + IR (serve também de base limpa para RADAR e GLM!)
    try:
        d_str = dt_main.strftime("%Y%m%d")
        hm_str = dt_main.strftime("%H%M")
        tc_rgba, r_tc = stitch_dsat_tiles(
            lambda h, x, y: f"{h}/goes/goes16/web_tiles/{d_str}/true_color_ch13_dsa/{hm_str}/{DSAT_ZOOM}/{x}/{y}.png",
            allow_proxy=allow_proxy,
            mode="RGBA",
        )
        rotas_usadas.add(r_tc)
        base_tc_rgba = tc_rgba
        tc_with_ref = Image.alpha_composite(tc_rgba, refs_rgba).convert("RGB")
        tc_final = draw_ro_marker_and_stamp(
            tc_with_ref,
            ro_xy_tile,
            "RGB True-Color + IR 10,35 µm (DSA)",
            fmt_brt(dt_main),
            dt_main.strftime("%H:%M UTC"),
            extra_footer="Produto exclusivo DSAT / CPTEC-INPE · GOES-19 (resolução 2 km, zoom nativo 5)",
        )
        tc_final.save(IMG_SAT_DIR / "dsat_se_true_color_ir.jpg", format="JPEG", quality=86, optimize=True)
        age = round(max(0.0, (now_utc - dt_main).total_seconds() / 60.0), 1)
        exclusivos_out["TRUE_COLOR_IR"] = {
            "sigla": "TRUE_COLOR_IR",
            "nome": "True-Color + IR (DSA)",
            "produto_dsat": "true_color_ch13_dsa",
            "fonte": "DSAT / CPTEC-INPE",
            "satelite": "GOES-19",
            "banda": "RGB True-Color + Banda 13 IR 10,35 µm (DSA)",
            "horario_utc": fmt_utc_iso(dt_main),
            "horario_brt": fmt_brt(dt_main),
            "idade_minutos": age,
            "desatualizado": age > STALE_MINUTES,
            "caminho_local": "img/satelite/dsat_se_true_color_ir.jpg",
            "status_coleta": "ok",
            "rota_usada": r_tc,
            "erro": None,
        }
    except Exception as exc:
        erros.append(f"TRUE_COLOR_IR: {exc}")

    # 3b. Mosaico RADAR CAPPI 3km
    try:
        dt_rad, r_rad_t = get_dsat_latest_time("radar/cappi/cappi3km", allow_proxy=allow_proxy)
        rotas_usadas.add(r_rad_t)
        d_r, hm_r = dt_rad.strftime("%Y%m%d"), dt_rad.strftime("%H%M")
        rad_rgba, r_rad = stitch_dsat_tiles(
            lambda h, x, y: f"{h}/goes/goes16/web_tiles/{d_r}/radar/cappi/cappi3km/{hm_r}/{DSAT_ZOOM}/{x}/{y}.png",
            allow_proxy=allow_proxy,
            mode="RGBA",
            allow_missing_tiles=True,
        )
        rotas_usadas.add(r_rad)
        rad_stats = analyze_radar_roi(rad_rgba, ro_xy_tile)

        # Compõe sobre base True-Color escurecida + fronteiras para máxima legibilidade dos ecos dBZ
        if base_tc_rgba is not None:
            dark_base = Image.fromarray((np.array(base_tc_rgba.convert("RGB")).astype(np.float32) * 0.55).astype(np.uint8), "RGB").convert("RGBA")
        else:
            dark_base = Image.new("RGBA", rad_rgba.size, (11, 19, 36, 255))
        comp = Image.alpha_composite(Image.alpha_composite(dark_base, rad_rgba), refs_rgba).convert("RGB")
        rl = rad_stats["roi_local_35km"]
        rad_final = draw_ro_marker_and_stamp(
            comp,
            ro_xy_tile,
            "Mosaico RADAR CAPPI 3 km (Refletividade dBZ)",
            fmt_brt(dt_rad),
            dt_rad.strftime("%H:%M UTC"),
            extra_footer=f"Escala: Azul 10-20 | Verde 20-35 | Amarelo/Laranja 35-50 | Vermelho 50-65 dBZ  ·  RO local: {rl['dbz_faixa_max']}",
        )
        rad_final.save(IMG_SAT_DIR / "dsat_se_radar_cappi.jpg", format="JPEG", quality=86, optimize=True)
        age = round(max(0.0, (now_utc - dt_rad).total_seconds() / 60.0), 1)
        exclusivos_out["RADAR_CAPPI"] = {
            "sigla": "RADAR_CAPPI",
            "nome": "Mosaico RADAR (CAPPI 3km)",
            "produto_dsat": "radar/cappi/cappi3km",
            "fonte": "DSAT / CPTEC-INPE",
            "satelite": "Mosaico RADAR + GOES-19",
            "banda": "Refletividade CAPPI 3 km (5 a 65 dBZ)",
            "horario_utc": fmt_utc_iso(dt_rad),
            "horario_brt": fmt_brt(dt_rad),
            "idade_minutos": age,
            "desatualizado": age > STALE_MINUTES,
            "caminho_local": "img/satelite/dsat_se_radar_cappi.jpg",
            "status_coleta": "ok",
            "rota_usada": r_rad,
            "erro": None,
            "estatisticas": rad_stats,
        }
    except Exception as exc:
        erros.append(f"RADAR_CAPPI: {exc}")

    # 3c. GLM Descargas Elétricas (5 min)
    try:
        dt_glm, r_glm_t = get_dsat_latest_time("glm_density_group_pixel", allow_proxy=allow_proxy)
        rotas_usadas.add(r_glm_t)
        d_g, hm_g = dt_glm.strftime("%Y%m%d"), dt_glm.strftime("%H%M")
        glm_rgba, r_glm = stitch_dsat_tiles(
            lambda h, x, y: f"{h}/goes/goes16/web_tiles/{d_g}/glm_density_group_pixel/{hm_g}/{DSAT_ZOOM}/{x}/{y}.png",
            allow_proxy=allow_proxy,
            mode="RGBA",
            allow_missing_tiles=True,
        )
        rotas_usadas.add(r_glm)
        glm_stats = analyze_glm_roi(glm_rgba, ro_xy_tile)

        if base_tc_rgba is not None:
            dark_base = Image.fromarray((np.array(base_tc_rgba.convert("RGB")).astype(np.float32) * 0.55).astype(np.uint8), "RGB").convert("RGBA")
        else:
            dark_base = Image.new("RGBA", glm_rgba.size, (11, 19, 36, 255))
        comp = Image.alpha_composite(Image.alpha_composite(dark_base, glm_rgba), refs_rgba).convert("RGB")
        gl = glm_stats["roi_local_35km"]
        ge = glm_stats["roi_entorno_150km"]
        glm_final = draw_ro_marker_and_stamp(
            comp,
            ro_xy_tile,
            "GLM GOES-19 — Densidade de Descargas Elétricas (Raios)",
            fmt_brt(dt_glm),
            dt_glm.strftime("%H:%M UTC"),
            extra_footer=f"Sensor GLM (5 min) · RO (~35km): {gl['atividade'].replace('_', ' ')} | Entorno (~150km): {ge['atividade'].replace('_', ' ')}",
        )
        glm_final.save(IMG_SAT_DIR / "dsat_se_glm_raios.jpg", format="JPEG", quality=86, optimize=True)
        age = round(max(0.0, (now_utc - dt_glm).total_seconds() / 60.0), 1)
        exclusivos_out["GLM_RAIOS"] = {
            "sigla": "GLM_RAIOS",
            "nome": "Raios GLM (Descargas)",
            "produto_dsat": "glm_density_group_pixel",
            "fonte": "DSAT / CPTEC-INPE",
            "satelite": "GOES-19 (Sensor GLM)",
            "banda": "Densidade de Grupos de Descargas Elétricas (5 min)",
            "horario_utc": fmt_utc_iso(dt_glm),
            "horario_brt": fmt_brt(dt_glm),
            "idade_minutos": age,
            "desatualizado": age > STALE_MINUTES,
            "caminho_local": "img/satelite/dsat_se_glm_raios.jpg",
            "status_coleta": "ok",
            "rota_usada": r_glm,
            "erro": None,
            "estatisticas": glm_stats,
        }
    except Exception as exc:
        erros.append(f"GLM_RAIOS: {exc}")

    # 3d. Hidroestimador GOES-19 (Estimativa quantitativa de chuva em mm/h)
    try:
        hid_entry, r_hid = collect_hidroestimador(
            dt_main,
            base_tc_rgba.convert("RGB") if base_tc_rgba else Image.new("RGB", (880, 660), (11, 19, 36)),
            refs_rgba,
            ro_xy_tile,
            allow_proxy=allow_proxy,
        )
        rotas_usadas.add(r_hid)
        exclusivos_out["HIDROEST"] = hid_entry
    except Exception as exc:
        erros.append(f"HIDROEST: {exc}")

    # 3e. Nevoeiro / Nuvens Baixas RGB (auto dia/noite)
    fog_prod = "day_snow_fog" if is_daytime else "night_microphysics"
    fog_title = "RGB Day Snow Fog (Nevoeiro / Nuvens Baixas — Diurno)" if is_daytime else "RGB Nighttime Microphysics (Nevoeiro / Nuvens Baixas — Noturno)"
    try:
        dt_fog, r_fog_t = get_dsat_latest_time(fog_prod, allow_proxy=allow_proxy)
        rotas_usadas.add(r_fog_t)
        d_f, hm_f = dt_fog.strftime("%Y%m%d"), dt_fog.strftime("%H%M")
        fog_rgba, r_fog = stitch_dsat_tiles(
            lambda h, x, y: f"{h}/goes/goes16/web_tiles/{d_f}/{fog_prod}/{hm_f}/{DSAT_ZOOM}/{x}/{y}.png",
            allow_proxy=allow_proxy,
            mode="RGBA",
        )
        rotas_usadas.add(r_fog)
        comp = Image.alpha_composite(fog_rgba, refs_rgba).convert("RGB")
        fog_final = draw_ro_marker_and_stamp(
            comp,
            ro_xy_tile,
            fog_title,
            fmt_brt(dt_fog),
            dt_fog.strftime("%H:%M UTC"),
            extra_footer="Produto exclusivo DSAT / CPTEC-INPE · Alternância automática dia (Day Snow Fog) / noite (Night Microphysics)",
        )
        fog_final.save(IMG_SAT_DIR / "dsat_se_nevoeiro.jpg", format="JPEG", quality=86, optimize=True)
        age = round(max(0.0, (now_utc - dt_fog).total_seconds() / 60.0), 1)
        exclusivos_out["NEVOEIRO_RGB"] = {
            "sigla": "NEVOEIRO_RGB",
            "nome": "Nevoeiro / Nuvens Baixas",
            "produto_dsat": fog_prod,
            "fonte": "DSAT / CPTEC-INPE",
            "satelite": "GOES-19",
            "banda": fog_title,
            "modo_solar": "diurno" if is_daytime else "noturno",
            "horario_utc": fmt_utc_iso(dt_fog),
            "horario_brt": fmt_brt(dt_fog),
            "idade_minutos": age,
            "desatualizado": age > STALE_MINUTES,
            "caminho_local": "img/satelite/dsat_se_nevoeiro.jpg",
            "status_coleta": "ok",
            "rota_usada": r_fog,
            "erro": None,
        }
    except Exception as exc:
        erros.append(f"NEVOEIRO_RGB: {exc}")

    # 3f. Airmass RGB
    try:
        dt_air, r_air_t = get_dsat_latest_time("airmass", allow_proxy=allow_proxy)
        rotas_usadas.add(r_air_t)
        d_a, hm_a = dt_air.strftime("%Y%m%d"), dt_air.strftime("%H%M")
        air_rgba, r_air = stitch_dsat_tiles(
            lambda h, x, y: f"{h}/goes/goes16/web_tiles/{d_a}/airmass/{hm_a}/{DSAT_ZOOM}/{x}/{y}.png",
            allow_proxy=allow_proxy,
            mode="RGBA",
        )
        rotas_usadas.add(r_air)
        comp = Image.alpha_composite(air_rgba, refs_rgba).convert("RGB")
        air_final = draw_ro_marker_and_stamp(
            comp,
            ro_xy_tile,
            "RGB Airmass — Massas de Ar, Frentes e Jatos",
            fmt_brt(dt_air),
            dt_air.strftime("%H:%M UTC"),
            extra_footer="Produto exclusivo DSAT / CPTEC-INPE · Verde: ar tropical úmido | Azul: ar polar | Vermelho/Laranja: intrusão de ar seco",
        )
        air_final.save(IMG_SAT_DIR / "dsat_se_airmass.jpg", format="JPEG", quality=86, optimize=True)
        age = round(max(0.0, (now_utc - dt_air).total_seconds() / 60.0), 1)
        exclusivos_out["AIRMASS"] = {
            "sigla": "AIRMASS",
            "nome": "Massas de Ar (RGB)",
            "produto_dsat": "airmass",
            "fonte": "DSAT / CPTEC-INPE",
            "satelite": "GOES-19",
            "banda": "RGB Airmass (Bandas 08, 10, 12 e 13)",
            "horario_utc": fmt_utc_iso(dt_air),
            "horario_brt": fmt_brt(dt_air),
            "idade_minutos": age,
            "desatualizado": age > STALE_MINUTES,
            "caminho_local": "img/satelite/dsat_se_airmass.jpg",
            "status_coleta": "ok",
            "rota_usada": r_air,
            "erro": None,
        }
    except Exception as exc:
        erros.append(f"AIRMASS: {exc}")

    # 4. Coleta TATHU (Sistemas Convectivos de Mesoescala)
    tathu_data = collect_tathu_systems(dt_main, allow_proxy=allow_proxy)
    if tathu_data.get("rota_usada"):
        rotas_usadas.add(tathu_data["rota_usada"])

    # 5. Coleta os 5 canais de RESERVA (backup automático caso INMET falhe ou fique > 60 min)
    reserva_out: dict[str, dict] = {}
    out_w_ams = 880
    phys_ratio = ((SE_LON_E - SE_LON_W) * math.cos(math.radians(RO_LAT))) / (SE_LAT_N - SE_LAT_S)
    out_h_ams = int(round(out_w_ams / phys_ratio))
    ro_xy_ams = (
        int(round((RO_LON - SE_LON_W) / (SE_LON_E - SE_LON_W) * out_w_ams)),
        int(round((SE_LAT_N - RO_LAT) / (SE_LAT_N - SE_LAT_S) * out_h_ams)),
    )

    for rdef in RESERVA_DEFS:
        sig = rdef["sigla"]
        if rdef["fonte_tipo"] == "dsat_tile":
            # VP -> simple_wv nos tiles do DSAT (ao vivo 10 min!)
            try:
                dt_vp, r_vp_t = get_dsat_latest_time(rdef["produto_dsat"], allow_proxy=allow_proxy)
                rotas_usadas.add(r_vp_t)
                d_v, hm_v = dt_vp.strftime("%Y%m%d"), dt_vp.strftime("%H%M")
                vp_rgba, r_vp = stitch_dsat_tiles(
                    lambda h, x, y: f"{h}/goes/goes16/web_tiles/{d_v}/{rdef['produto_dsat']}/{hm_v}/{DSAT_ZOOM}/{x}/{y}.png",
                    allow_proxy=allow_proxy,
                    mode="RGBA",
                )
                rotas_usadas.add(r_vp)
                comp = Image.alpha_composite(vp_rgba, refs_rgba).convert("RGB")
                vp_final = draw_ro_marker_and_stamp(
                    comp,
                    ro_xy_tile,
                    "Reserva DSAT: Vapor d'Água Realçado (Simple WV)",
                    fmt_brt(dt_vp),
                    dt_vp.strftime("%H:%M UTC"),
                    extra_footer="Reserva automática DSAT / CPTEC-INPE (ativa somente quando a fonte principal INMET falha ou passa de 1h)",
                )
                vp_final.save(IMG_SAT_DIR / rdef["arquivo"], format="JPEG", quality=85, optimize=True)
                age = round(max(0.0, (now_utc - dt_vp).total_seconds() / 60.0), 1)
                reserva_out[sig] = {
                    "sigla": sig,
                    "nome": rdef["nome"],
                    "produto_dsat": rdef["produto_dsat"],
                    "fonte": "DSAT / CPTEC-INPE (Reserva)",
                    "satelite": "GOES-19",
                    "banda": rdef["banda"],
                    "horario_utc": fmt_utc_iso(dt_vp),
                    "horario_brt": fmt_brt(dt_vp),
                    "idade_minutos": age,
                    "desatualizado": age > STALE_MINUTES,
                    "disponivel_para_analise": True,
                    "caminho_local": f"img/satelite/{rdef['arquivo']}",
                    "status_coleta": "ok",
                    "rota_usada": r_vp,
                    "erro": None,
                }
            except Exception as exc:
                erros.append(f"RESERVA_{sig}: {exc}")
        else:
            # Canais individuais GOES-19 no ftp.cptec.inpe.br (0,02° .jgw — recorte exato do SE/RJ)
            if sig == "VI" and not is_daytime:
                # À noite o canal Visível não tem luz solar; marca explicitamente como indisponível (noite)
                prev_vi = ((prev_data.get("produtos_reserva") or {}).get("VI") or {})
                reserva_out[sig] = {
                    "sigla": sig,
                    "nome": rdef["nome"],
                    "produto_dsat": rdef["ftp_dir"],
                    "fonte": "DSAT / CPTEC-INPE (Reserva)",
                    "satelite": "GOES-19",
                    "banda": rdef["banda"],
                    "horario_utc": prev_vi.get("horario_utc") or fmt_utc_iso(dt_main),
                    "horario_brt": prev_vi.get("horario_brt") or fmt_brt(dt_main),
                    "idade_minutos": round(max(0.0, (now_utc - dt_main).total_seconds() / 60.0), 1),
                    "desatualizado": False,
                    "disponivel_para_analise": False,
                    "motivo_indisponibilidade": f"Período noturno em Rio das Ostras (elevação solar {sol_elev:.1f}°); canal Visível só entra durante o dia.",
                    "caminho_local": prev_vi.get("caminho_local") if (IMG_SAT_DIR / rdef["arquivo"]).exists() else None,
                    "status_coleta": "noite_indisponivel",
                    "rota_usada": "direto",
                    "erro": None,
                }
                continue

            found_ok = False
            for step in range(0, 4):
                cand = dt_main - timedelta(minutes=10 * step)
                ym = cand.strftime("%Y/%m")
                ymd_hm = cand.strftime("%Y%m%d%H%M")
                url = f"{FTP_GOES19_BASE}/{rdef['ftp_dir']}/{ym}/{rdef['ftp_prefix']}_{ymd_hm}.jpg"
                try:
                    raw_jpg, r_ftp = fetch_bytes(url, allow_proxy=allow_proxy, timeout=22)
                    rotas_usadas.add(r_ftp)
                    cropped = _crop_ams_georef(raw_jpg, out_w_ams, out_h_ams)
                    final_im = draw_ro_marker_and_stamp(
                        cropped,
                        ro_xy_ams,
                        f"Reserva CPTEC/DSAT: {rdef['nome']}",
                        fmt_brt(cand),
                        cand.strftime("%H:%M UTC"),
                        extra_footer="Reserva automática CPTEC/INPE (GOES-19, recorte SE/RJ) · Ativa apenas se INMET falhar ou passar de 1h",
                    )
                    final_im.save(IMG_SAT_DIR / rdef["arquivo"], format="JPEG", quality=85, optimize=True)
                    age = round(max(0.0, (now_utc - cand).total_seconds() / 60.0), 1)
                    reserva_out[sig] = {
                        "sigla": sig,
                        "nome": rdef["nome"],
                        "produto_dsat": rdef["ftp_dir"],
                        "fonte": "DSAT / CPTEC-INPE (Reserva)",
                        "satelite": "GOES-19",
                        "banda": rdef["banda"],
                        "horario_utc": fmt_utc_iso(cand),
                        "horario_brt": fmt_brt(cand),
                        "idade_minutos": age,
                        "desatualizado": age > STALE_MINUTES,
                        "disponivel_para_analise": True,
                        "caminho_local": f"img/satelite/{rdef['arquivo']}",
                        "status_coleta": "ok",
                        "rota_usada": r_ftp,
                        "erro": None,
                    }
                    found_ok = True
                    break
                except Exception:
                    continue
            if not found_ok:
                erros.append(f"RESERVA_{sig}: não encontrado nos últimos 40 min")

    # Se nada deu certo, degrada o cache inteiro
    if not exclusivos_out and not reserva_out:
        return _mark_cache_degraded("; ".join(erros) or "Falha total na coleta DSAT")

    # Preserva itens faltantes a partir do cache antigo (marcados como desatualizados)
    for bucket_name, current_map in (("produtos_exclusivos", exclusivos_out), ("produtos_reserva", reserva_out)):
        prev_map = prev_data.get(bucket_name) or {}
        for k, prev_item in prev_map.items():
            if k not in current_map and isinstance(prev_item, dict):
                item_copy = dict(prev_item)
                item_copy["status_coleta"] = "degraded_cache"
                item_copy["desatualizado"] = True
                current_map[k] = item_copy

    cleanup_stale_dsat_images()

    # Horário mais recente entre os produtos coletados
    fresh_items = [
        v for v in list(exclusivos_out.values()) + list(reserva_out.values())
        if v.get("status_coleta") == "ok" and not v.get("desatualizado")
    ]
    any_fresh = len(fresh_items) > 0
    latest_utc = max((v["horario_utc"] for v in fresh_items if v.get("horario_utc")), default=fmt_utc_iso(dt_main))
    latest_dt = datetime.fromisoformat(latest_utc.replace("Z", "+00:00"))
    latest_age = round(max(0.0, (now_utc - latest_dt).total_seconds() / 60.0), 1)

    estacoes_ctx = _read_station_and_jundia_context()
    resumo_obs = build_observational_summary(exclusivos_out, tathu_data, estacoes_ctx, any_fresh)

    payload = {
        "schema_version": 1,
        "fonte": "DSAT / CPTEC-INPE (GOES-19)",
        "portal_url": DSAT_PORTAL_URL,
        "area": "SE (Sudeste / Rio das Ostras — RJ)",
        "satelite": "GOES-19",
        "atualizado_em_utc": fmt_utc_iso(now_utc),
        "atualizado_em_brt": fmt_brt(now_utc),
        "horario_imagem_utc": fmt_utc_iso(latest_dt),
        "horario_imagem_brt": fmt_brt(latest_dt),
        "idade_minutos": latest_age,
        "desatualizado": not any_fresh or latest_age > STALE_MINUTES,
        "status_coleta": "ok" if any_fresh else "degraded_cache",
        "rota_usada": "proxy" if "proxy" in rotas_usadas else "direto",
        "erro_coleta": "; ".join(erros) if erros else None,
        "periodo_solar_rio_das_ostras": {
            "diurno": is_daytime,
            "elevacao_solar_graus": round(sol_elev, 1),
        },
        "nota_sem_duplicacao": (
            "O INMET permanece como fonte principal dos 5 canais base (TN, IV, VP, VA, VI). "
            "Os 5 canais de reserva do DSAT/CPTEC-INPE só entram no ar quando o INMET falha ou fica com mais de 1 hora. "
            "Os 6 produtos exclusivos do DSAT (True-Color+IR, RADAR CAPPI 3km, Raios GLM, Hidroestimador mm/h, Nevoeiro RGB e Massas de Ar) complementam a análise sem duplicação."
        ),
        "nota_canais_unitarios_dsat": (
            "No servidor web_tiles do DSAT, os tiles de canais individuais (ch01..ch16 e ch13_cpt_*) pausaram em 16/12/2026; "
            "por isso os canais de reserva TN, IV, VA e VI são obtidos ao vivo (10 min) no repositório oficial GOES-19 do próprio CPTEC/INPE (ftp.cptec.inpe.br/goes/goes19/goes19_web/), "
            "enquanto VP utiliza o tile RGB simple_wv ao vivo do DSAT."
        ),
        "catalogo_dsat_descoberto": CATALOGO_DSAT_COMPLETO,
        "produtos_exclusivos": exclusivos_out,
        "produtos_reserva": reserva_out,
        "tathu_sistemas_convectivos": tathu_data,
        "resumo_observacional_dsat": resumo_obs,
    }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor DSAT / CPTEC-INPE (GOES-19) — Complemento e Reserva do INMET")
    parser.add_argument("--no-proxy", action="store_true", help="Desabilita fallback via INEA_PROXY_URL")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha de coleta para testar cache degradado")
    args = parser.parse_args()

    res = collect_all(allow_proxy=not args.no_proxy, simulate_failure=args.simulate_failure)
    print(
        f"[DSAT] status={res.get('status_coleta')} rota={res.get('rota_usada')} "
        f"horario={res.get('horario_imagem_brt')} idade={res.get('idade_minutos')}m "
        f"exclusivos={len(res.get('produtos_exclusivos') or {})} reserva={len(res.get('produtos_reserva') or {})}"
    )
    if res.get("erro_coleta"):
        print(f"[DSAT] avisos/erros: {res['erro_coleta']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
