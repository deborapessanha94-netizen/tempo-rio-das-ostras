#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Coletor, Recortador Espacial e Analisador do GeoRisk CEMADEN (MCTI)
====================================================================
Fonte oficial:
  https://georisk.cemaden.gov.br/?grid=imediata
  (Next.js SSR com dados oficiais por camada: hexagonal, municipal, imediata, intermediaria;
   horizontes: dia=0 [Hoje], dia=1 [Amanhã], dia=2 [+2 dias], dia=3 [+3 dias];
   observação de chuva: pcdOrMerge=PCD [padrão] ou MERGE)

Características verificadas diretamente na plataforma GeoRisk:
  - Tipo de risco modelado: EXCLUSIVAMENTE geológico / deslizamentos de terra.
    (Risco hidrológico/inundação NÃO é modelado no GeoRisk — permanece via Boletim
    Nacional CEMADEN e Painel CEMADEN-RJ.)
  - Grade espacial mais fina: Grade Hexagonal (6.778 células no Brasil, ~42,7 x 37,2 km
    cada). Sobre Rio das Ostras (IBGE 3304524) recaem 2 hexágonos:
      * CD_HEX 6071 (93,2% da área municipal — maior parte / faixa costeira e sede)
      * CD_HEX 6012 (6,8% da área municipal — extremo noroeste / divisa Casimiro de Abreu)
    Como a resolução (~40 km) é mais grossa que bairros, não são atribuídos nomes de bairro.
  - Escala oficial de 7 níveis do IndiceProb (extraída diretamente do código do GeoRisk):
      0.0–0.4 Extremamente baixo (#4D9C4D)
      0.4–0.7 Muito baixo (#85E603)
      0.7–1.0 Baixo (#FDFDC5)
      1.0–1.8 Moderado (#F7F700)
      1.8–2.6 Alto (#FFC107)
      2.6–3.4 Muito alto (#D53343)
      >=3.4   Extremamente alto (#A349A3)
  - Salva data/cemaden_georisk.json e um único mapa estável img/cemaden/georisk_rio_das_ostras.png
    (sem acumular histórico no repositório).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
IMG_CEMADEN_DIR = BASE_DIR / "img" / "cemaden"
GEOM_JSON_PATH = DATA_DIR / "georisk_redec1_geom.json"
OUT_JSON_PATH = DATA_DIR / "cemaden_georisk.json"
OUT_MAP_PATH = IMG_CEMADEN_DIR / "georisk_rio_das_ostras.png"

CEMADEN_RISCOS_PATH = DATA_DIR / "cemaden_riscos.json"
ACUMULADOS_PATH = DATA_DIR / "acumulados_estacoes.json"
BOLETIM_META_PATH = DATA_DIR / "boletim_metadata.json"
INMET_AVISOS_PATH = DATA_DIR / "inmet_avisos.json"

GEORISK_BASE_URL = "https://georisk.cemaden.gov.br/"
BRT = timezone(timedelta(hours=-3))
STALE_HOURS_THRESHOLD = 12.0

RO_MUN_CODE = "3304524"
RO_IME_CODE = "330014"  # Região Geográfica Imediata Macaé - Rio das Ostras
CF_IME_CODE = "330013"  # Região Geográfica Imediata Cabo Frio
RO_INT_CODE = "3304"    # Região Geográfica Intermediária Macaé - Rio das Ostras - Cabo Frio

REDEC1_MUNS: dict[str, str] = {
    "3304524": "Rio das Ostras",
    "3302403": "Macaé",
    "3301306": "Casimiro de Abreu",
    "3300704": "Cabo Frio",
    "3300233": "Armação dos Búzios",
    "3300258": "Arraial do Cabo",
    "3305208": "São Pedro da Aldeia",
    "3301876": "Iguaba Grande",
    "3300209": "Araruama",
    "3305505": "Saquarema",
}

# Escala oficial do GeoRisk CEMADEN (extraída diretamente dos chunks oficiais do portal)
GEORISK_SCALE: list[dict[str, Any]] = [
    {"ordem": 1, "codigo": "EXTREMAMENTE_BAIXO", "rotulo": "Extremamente baixo", "cor": "#4D9C4D", "min_inc": 0.0, "max_exc": 0.4},
    {"ordem": 2, "codigo": "MUITO_BAIXO", "rotulo": "Muito baixo", "cor": "#85E603", "min_inc": 0.4, "max_exc": 0.7},
    {"ordem": 3, "codigo": "BAIXO", "rotulo": "Baixo", "cor": "#FDFDC5", "min_inc": 0.7, "max_exc": 1.0},
    {"ordem": 4, "codigo": "MODERADO", "rotulo": "Moderado", "cor": "#F7F700", "min_inc": 1.0, "max_exc": 1.8},
    {"ordem": 5, "codigo": "ALTO", "rotulo": "Alto", "cor": "#FFC107", "min_inc": 1.8, "max_exc": 2.6},
    {"ordem": 6, "codigo": "MUITO_ALTO", "rotulo": "Muito alto", "cor": "#D53343", "min_inc": 2.6, "max_exc": 3.4},
    {"ordem": 7, "codigo": "EXTREMAMENTE_ALTO", "rotulo": "Extremamente alto", "cor": "#A349A3", "min_inc": 3.4, "max_exc": None},
]

HORIZON_LABELS = {
    0: "Hoje (D0)",
    1: "Amanhã (D+1)",
    2: "Em 2 dias (D+2)",
    3: "Em 3 dias (D+3)",
}


def classify_indice_prob(val: float | None) -> dict[str, Any]:
    if val is None:
        return {"ordem": 0, "codigo": "SEM_DADOS", "rotulo": "Sem dados", "cor": "#CBD5E1"}
    v = float(val)
    for item in GEORISK_SCALE:
        mx = item["max_exc"]
        if v >= item["min_inc"] and (mx is None or v < mx):
            return {
                "ordem": item["ordem"],
                "codigo": item["codigo"],
                "rotulo": item["rotulo"],
                "cor": item["cor"],
            }
    return {
        "ordem": GEORISK_SCALE[-1]["ordem"],
        "codigo": GEORISK_SCALE[-1]["codigo"],
        "rotulo": GEORISK_SCALE[-1]["rotulo"],
        "cor": GEORISK_SCALE[-1]["cor"],
    }


def _parse_georisk_utc(raw_str: str | None) -> datetime | None:
    """Converte '26-12-19 23:00' (YY-MM-DD HH:MM UTC) em datetime UTC."""
    if not raw_str:
        return None
    s = str(raw_str).strip()
    for fmt in ("%y-%m-%d %H:%M", "%Y-%m-%d %H:%M", "%y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def _parse_forecast_date(raw_str: str | None) -> str | None:
    if not raw_str:
        return None
    s = str(raw_str).strip()
    for fmt in ("%y-%m-%d", "%Y-%m-%d"):
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return s


def _build_proxy_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


def _extract_ssr_payload(html: str) -> dict[str, Any] | None:
    """Extrai o objeto {'metadata': ..., 'region_code': ...} do payload SSR Next.js do GeoRisk."""
    chunks = re.findall(r'self\.__next_f\.push\(\[\d+,"(.*?)"\]\)', html, re.S)
    for ch in chunks:
        if "region_code" not in ch or "metadata" not in ch:
            continue
        try:
            unesc = json.loads('"' + ch + '"')
        except Exception:
            unesc = ch.replace('\\"', '"').replace("\\\\", "\\")
        pos = unesc.find('"metadata"')
        if pos <= 0:
            continue
        s0 = unesc.rfind("{", 0, pos)
        if s0 < 0:
            continue
        depth = 0
        for i in range(s0, len(unesc)):
            c = unesc[i]
            if c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    try:
                        obj = json.loads(unesc[s0:i + 1])
                        if isinstance(obj.get("region_code"), dict) and isinstance(obj.get("metadata"), dict):
                            return obj
                    except Exception:
                        break
    return None


def _fetch_georisk_grid(
    grid: str,
    dia: int,
    pcd_or_merge: str,
    attempts: list[dict[str, str]],
    allow_proxy: bool = True,
    timeout: int = 25,
) -> tuple[dict[str, Any] | None, str | None, str | None]:
    url = f"{GEORISK_BASE_URL}?grid={grid}&dia={dia}&pcdOrMerge={pcd_or_merge}"
    host = urllib.parse.urlparse(url).netloc
    ctx = ssl.create_default_context()
    hdrs = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
        "Cache-Control": "no-cache",
    }

    last_err = None
    try:
        req = urllib.request.Request(url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            html = resp.read().decode("utf-8", errors="replace")
            obj = _extract_ssr_payload(html)
            if not obj:
                raise ValueError(f"Payload SSR GeoRisk ausente para grid={grid} dia={dia}")
            attempts.append({"via": "direto", "host": host, "resultado": "ok"})
            return obj, "direto", None
    except urllib.error.HTTPError as he:
        last_err = f"HTTP {he.code}"
        attempts.append({"via": "direto", "host": host, "resultado": last_err})
    except Exception as exc:
        last_err = str(exc)[:140]
        attempts.append({"via": "direto", "host": host, "resultado": last_err})

    proxy_base = (os.environ.get("INEA_PROXY_URL") or "").strip() if allow_proxy else ""
    if not proxy_base:
        if allow_proxy:
            attempts.append({"via": "proxy", "host": host, "resultado": "INEA_PROXY_URL nao configurado"})
        return None, None, last_err

    try:
        req_p = urllib.request.Request(
            _build_proxy_url(proxy_base, url),
            headers={"User-Agent": hdrs["User-Agent"], "Accept": hdrs["Accept"], "Cache-Control": "no-cache"},
        )
        with urllib.request.urlopen(req_p, timeout=timeout + 5, context=ctx) as resp:
            html = resp.read().decode("utf-8", errors="replace")
            obj = _extract_ssr_payload(html)
            if not obj:
                raise ValueError(f"Payload SSR GeoRisk ausente via proxy para grid={grid} dia={dia}")
            attempts.append({"via": "proxy", "host": host, "resultado": "ok"})
            return obj, "proxy", None
    except urllib.error.HTTPError as he:
        detail = f"HTTP {he.code}"
        last_err = f"direto={last_err}; proxy={detail}"
        attempts.append({"via": "proxy", "host": host, "resultado": detail})
    except Exception as exc:
        detail = str(exc)[:140]
        last_err = f"direto={last_err}; proxy={detail}"
        attempts.append({"via": "proxy", "host": host, "resultado": detail})

    return None, None, last_err


def _format_entry(raw: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(raw, dict) or raw.get("IndiceProb") is None:
        cls = classify_indice_prob(None)
        return {
            "indice_prob": None,
            "nivel_codigo": cls["codigo"],
            "nivel_rotulo": cls["rotulo"],
            "nivel_ordem": cls["ordem"],
            "cor": cls["cor"],
            "prob_pontuais_pct": None,
            "prob_esparsos_pct": None,
            "prob_generalizados_pct": None,
        }
    ip = round(float(raw["IndiceProb"]), 2)
    cls = classify_indice_prob(ip)
    return {
        "indice_prob": ip,
        "nivel_codigo": cls["codigo"],
        "nivel_rotulo": cls["rotulo"],
        "nivel_ordem": cls["ordem"],
        "cor": cls["cor"],
        "prob_pontuais_pct": round(float(raw.get("limiar_1x") or 0.0) * 100.0, 1),
        "prob_esparsos_pct": round(float(raw.get("limiar_2x") or 0.0) * 100.0, 1),
        "prob_generalizados_pct": round(float(raw.get("limiar_3x") or 0.0) * 100.0, 1),
    }


def _hex_to_rgb(hx: str) -> tuple[int, int, int]:
    h = hx.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def render_georisk_map_png(
    geom: dict[str, Any],
    hex_values_d0: dict[str, dict[str, Any]],
    emissao_brt: str,
    emissao_utc: str,
    forecast_date: str,
    ro_max_label: str,
    ro_max_val: float | None,
) -> bool:
    """
    Gera mapa recortado estável img/cemaden/georisk_rio_das_ostras.png usando Pillow
    (grade hexagonal colorida na escala oficial CEMADEN + limites IBGE de Rio das Ostras e REDEC 1).
    """
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        return False

    IMG_CEMADEN_DIR.mkdir(parents=True, exist_ok=True)
    W, H = 1280, 760
    MAP_X0, MAP_Y0, MAP_X1, MAP_Y1 = 36, 92, 910, 706
    LEG_X0 = 936

    img = Image.new("RGB", (W, H), (11, 19, 36))
    draw = ImageDraw.Draw(img)

    def _load_font(size: int, bold: bool = False):
        cands = (
            [
                r"C:\Windows\Fonts\segoeuib.ttf",
                r"C:\Windows\Fonts\arialbd.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            ]
            if bold
            else [
                r"C:\Windows\Fonts\segoeui.ttf",
                r"C:\Windows\Fonts\arial.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            ]
        )
        for fp in cands:
            if os.path.exists(fp):
                try:
                    return ImageFont.truetype(fp, size)
                except Exception:
                    pass
        return ImageFont.load_default()

    f_title = _load_font(22, True)
    f_sub = _load_font(13, False)
    f_lbl = _load_font(12, True)
    f_sm = _load_font(11, False)
    f_hex = _load_font(11, True)

    # Cabeçalho
    draw.text((36, 20), "CEMADEN GeoRisk — Grade Hexagonal de Risco de Deslizamentos (REDEC 1 / Rio das Ostras)", fill=(255, 255, 255), font=f_title)
    draw.text(
        (36, 52),
        f"Horizonte: Hoje ({forecast_date}) · Atualização: {emissao_brt} ({emissao_utc}) · Resolução: ~42,7 × 37,2 km/hexágono",
        fill=(203, 213, 225),
        font=f_sub,
    )

    # Caixa do mapa desenhada em canvas isolado para recorte perfeito (sem vazar sobre o título/rodapé)
    map_w = MAP_X1 - MAP_X0
    map_h = MAP_Y1 - MAP_Y0
    map_img = Image.new("RGB", (map_w, map_h), (18, 34, 62))
    mdraw = ImageDraw.Draw(map_img)

    bbox = geom.get("bbox") or [-42.8, -23.05, -41.5, -22.05]
    minx, miny, maxx, maxy = bbox
    pad_x = (maxx - minx) * 0.08
    pad_y = (maxy - miny) * 0.08
    minx -= pad_x
    maxx += pad_x
    miny -= pad_y
    maxy += pad_y

    # Preservar proporção geográfica (cos(lat))
    cos_lat = math.cos(math.radians(-22.5))
    geo_w = (maxx - minx) * cos_lat
    geo_h = maxy - miny
    box_w = map_w - 24
    box_h = map_h - 24
    scale = min(box_w / max(geo_w, 1e-6), box_h / max(geo_h, 1e-6))
    off_x = 12 + (box_w - geo_w * scale) / 2.0
    off_y = 12 + (box_h - geo_h * scale) / 2.0

    def proj(lon: float, lat: float) -> tuple[float, float]:
        px = off_x + (lon - minx) * cos_lat * scale
        py = off_y + (maxy - lat) * scale
        return px, py

    # 1. Desenhar hexágonos GeoRisk preenchidos na cor oficial
    hexagons = geom.get("hexagonos_regiao") or {}
    ro_hex_set = set((geom.get("rio_das_ostras_hex_weights") or {}).keys())
    for cd_hex, hinfo in hexagons.items():
        ring = hinfo.get("ring") or []
        if len(ring) < 3:
            continue
        pts = [proj(p[0], p[1]) for p in ring]
        hval = hex_values_d0.get(cd_hex) or {}
        col_hex = hval.get("cor") or "#4D9C4D"
        rgb = _hex_to_rgb(col_hex)
        fill_rgb = tuple(int(c * 0.88 + 18 * 0.12) for c in rgb)
        outline_rgb = (255, 130, 68) if cd_hex in ro_hex_set else (30, 41, 59)
        mdraw.polygon(pts, fill=fill_rgb, outline=outline_rgb)
        if cd_hex in ro_hex_set:
            mdraw.line(pts + [pts[0]], fill=(255, 130, 68), width=3)

    # 2. Desenhar contornos dos municípios da REDEC 1
    muns = geom.get("municipios_redec1") or {}
    for cd_mun, minfo in muns.items():
        is_ro = cd_mun == RO_MUN_CODE
        for poly in minfo.get("polygons") or []:
            if len(poly) < 3:
                continue
            pts = [proj(p[0], p[1]) for p in poly]
            if is_ro:
                mdraw.line(pts + [pts[0]], fill=(255, 255, 255), width=5)
                mdraw.line(pts + [pts[0]], fill=(20, 33, 61), width=2)
            else:
                mdraw.line(pts + [pts[0]], fill=(15, 23, 42), width=2)

    # 3. Rótulos de hexágonos (valor IndiceProb) e municípios principais
    for cd_hex, hinfo in hexagons.items():
        c = hinfo.get("centroid")
        if not c:
            continue
        px, py = proj(c[0], c[1])
        if not (35 <= px <= map_w - 35 and 22 <= py <= map_h - 26):
            continue
        hval = hex_values_d0.get(cd_hex) or {}
        ip = hval.get("indice_prob")
        txt = f"H{cd_hex}: {ip:.2f}" if ip is not None else f"H{cd_hex}"
        tw = len(txt) * 6 + 10
        mdraw.rounded_rectangle([px - tw / 2, py + 8, px + tw / 2, py + 24], radius=4, fill=(15, 23, 42))
        mdraw.text((px - tw / 2 + 5, py + 10), txt, fill=(248, 250, 252), font=f_sm)

    # Evitar sobreposição de rótulos em municípios muito pequenos
    label_skip = {"3301876", "3305208"}  # Iguaba e SPA ficam colados a Cabo Frio/Araruama nesta escala
    for cd_mun, minfo in muns.items():
        if cd_mun in label_skip:
            continue
        c = minfo.get("centroid")
        if not c:
            continue
        px, py = proj(c[0], c[1])
        is_ro = cd_mun == RO_MUN_CODE
        lbl = minfo.get("nome", "")
        if is_ro:
            mdraw.ellipse([px - 5, py - 5, px + 5, py + 5], fill=(255, 130, 68), outline=(255, 255, 255), width=2)
            tw = len(lbl) * 7 + 14
            mdraw.rounded_rectangle([px - tw / 2, py - 24, px + tw / 2, py - 6], radius=4, fill=(20, 33, 61), outline=(255, 130, 68), width=1)
            mdraw.text((px - tw / 2 + 7, py - 22), lbl, fill=(255, 255, 255), font=f_lbl)
        else:
            mdraw.text((px - len(lbl) * 3, py - 14), lbl, fill=(15, 23, 42), font=f_sm)

    img.paste(map_img, (MAP_X0, MAP_Y0))
    draw.rectangle([MAP_X0, MAP_Y0, MAP_X1, MAP_Y1], outline=(45, 68, 108), width=2)

    # 4. Painel Lateral (Legenda oficial 7 níveis + Destaque Rio das Ostras)
    draw.rounded_rectangle([LEG_X0, MAP_Y0, W - 28, MAP_Y1], radius=10, fill=(20, 33, 61), outline=(45, 68, 108), width=1)
    y = MAP_Y0 + 18
    draw.text((LEG_X0 + 16, y), "Escala Oficial GeoRisk", fill=(255, 130, 68), font=f_lbl)
    y += 22
    draw.text((LEG_X0 + 16, y), "Índice de Risco (Deslizamentos)", fill=(203, 213, 225), font=f_sm)
    y += 26

    for item in reversed(GEORISK_SCALE):
        rgb = _hex_to_rgb(item["cor"])
        draw.rounded_rectangle([LEG_X0 + 16, y, LEG_X0 + 40, y + 18], radius=3, fill=rgb, outline=(226, 232, 240), width=1)
        faixa = f">= {item['min_inc']:.1f}" if item["max_exc"] is None else f"{item['min_inc']:.1f} – {item['max_exc']:.1f}"
        draw.text((LEG_X0 + 50, y + 2), f"{item['rotulo']} ({faixa})", fill=(241, 245, 249), font=f_sm)
        y += 28

    y += 16
    draw.line([(LEG_X0 + 16, y), (W - 44, y)], fill=(45, 68, 108), width=1)
    y += 16
    draw.text((LEG_X0 + 16, y), "Rio das Ostras (Hoje · D0)", fill=(255, 130, 68), font=f_lbl)
    y += 22
    val_txt = f"{ro_max_label} ({ro_max_val:.2f})" if ro_max_val is not None else ro_max_label
    draw.text((LEG_X0 + 16, y), f"Máx. na grade: {val_txt}", fill=(255, 255, 255), font=f_lbl)
    y += 24
    draw.text((LEG_X0 + 16, y), "Células sobre o município:", fill=(203, 213, 225), font=f_sm)
    y += 18
    for cd_h, meta_w in (geom.get("rio_das_ostras_hex_weights") or {}).items():
        hv = hex_values_d0.get(cd_h) or {}
        ip = hv.get("indice_prob")
        lbl_h = f"• H{cd_h} ({meta_w['area_pct']}%): {hv.get('nivel_rotulo','--')} ({ip:.2f})" if ip is not None else f"• H{cd_h} ({meta_w['area_pct']}%)"
        draw.text((LEG_X0 + 16, y), lbl_h, fill=(226, 232, 240), font=f_sm)
        y += 18

    y += 16
    draw.line([(LEG_X0 + 16, y), (W - 44, y)], fill=(45, 68, 108), width=1)
    y += 14
    for note_line in [
        "Nota técnica:",
        "• Risco estimado de deslizamento",
        "  (não é certeza de ocorrência).",
        "• Grade ~40 km não define risco",
        "  por rua ou bairro específico.",
        "• Fonte: CEMADEN / MCTI GeoRisk",
    ]:
        draw.text((LEG_X0 + 16, y), note_line, fill=(148, 163, 184), font=f_sm)
        y += 16

    # Rodapé
    draw.text(
        (36, H - 34),
        "Crédito: CEMADEN / MCTI — GeoRisk (georisk.cemaden.gov.br) · Limites municipais IBGE 2024 · TEMPO em Rio das Ostras",
        fill=(148, 163, 184),
        font=f_sm,
    )

    img.save(OUT_MAP_PATH, format="PNG", optimize=True)
    return True


def _build_cross_check(
    d0: dict[str, Any] | None,
    desatualizado: bool,
) -> dict[str, Any]:
    """
    Cruza GeoRisk (deslizamentos) com Boletim Nacional CEMADEN, Painel CEMADEN-RJ,
    nível do Rio Jundiá, chuva 24h / prevista e avisos vigentes do INMET.
    """
    if desatualizado or not d0:
        return {
            "comparacao_atual_valida": False,
            "status": "desatualizado",
            "rotulo": "GeoRisk desatualizado — sem cruzamento atual",
            "diferencas": [],
            "resumo": (
                "A grade GeoRisk está desatualizada ou em cache após falha de coleta; "
                "o monitoramento atual segue apoiado no Boletim Nacional CEMADEN, Painel CEMADEN-RJ, Rio Jundiá e avisos INMET."
            ),
        }

    ro_hex_max = d0.get("rio_das_ostras_grade_hex") or {}
    ro_mun = d0.get("rio_das_ostras_municipal") or {}
    ro_ime = d0.get("regiao_imediata_macae_ro") or {}

    hex_ord = int((ro_hex_max.get("nivel_maximo") or {}).get("nivel_ordem") or 0)
    mun_ord = int(ro_mun.get("nivel_ordem") or 0)
    ime_ord = int(ro_ime.get("nivel_ordem") or 0)

    # Ler fontes existentes no repositório
    cemaden_rj_geo = cemaden_rj_hidro = None
    cemaden_nac_geo = None
    if CEMADEN_RISCOS_PATH.exists():
        try:
            cr = json.loads(CEMADEN_RISCOS_PATH.read_text(encoding="utf-8"))
            rj = cr.get("cemaden_rj_tempo_real") or cr.get("cemaden_rj") or {}
            cemaden_rj_geo = (rj.get("risco_geologico") or {}).get("nivel")
            cemaden_rj_hidro = (rj.get("risco_hidrologico") or {}).get("nivel")
            cemaden_nac_geo = (cr.get("alerta_rj_geologico") or {}).get("nivel")
        except Exception:
            pass

    jundia_cota = jundia_status = None
    chuva_24h_max = None
    if ACUMULADOS_PATH.exists():
        try:
            ac = json.loads(ACUMULADOS_PATH.read_text(encoding="utf-8"))
            res_ac = ac.get("resumo") or {}
            jundia_cota = res_ac.get("rio_jundia_cota")
            jundia_status = res_ac.get("rio_jundia_status")
            chuva_24h_max = res_ac.get("maior_acumulado_24h")
        except Exception:
            pass

    chuva_prev_hoje = None
    if BOLETIM_META_PATH.exists():
        try:
            bm = json.loads(BOLETIM_META_PATH.read_text(encoding="utf-8"))
            dias = bm.get("dias_resumo") or []
            if dias:
                chuva_prev_hoje = dias[0].get("chuva_mm")
        except Exception:
            pass

    inmet_ativos = 0
    inmet_cor_max = None
    if INMET_AVISOS_PATH.exists():
        try:
            ia = json.loads(INMET_AVISOS_PATH.read_text(encoding="utf-8"))
            avs = ia.get("avisos_ativos") or ia.get("avisos") or []
            inmet_ativos = len(avs)
            if avs:
                inmet_cor_max = avs[0].get("cor_nome") or avs[0].get("severidade")
        except Exception:
            pass

    diferencas: list[str] = []

    # 1. Diferença espacial interna: grade hexagonal / região imediata vs município
    if hex_ord > mun_ord:
        diferencas.append(
            f"Grade hexagonal × municipal: o maior hexágono sobre Rio das Ostras aponta nível "
            f"'{(ro_hex_max.get('nivel_maximo') or {}).get('nivel_rotulo')}' ({(ro_hex_max.get('nivel_maximo') or {}).get('indice_prob')}), "
            f"acima do consolidado municipal '{ro_mun.get('nivel_rotulo')}' ({ro_mun.get('indice_prob')}) — reflexo de área vizinha/interior na mesma célula (~40 km)."
        )
    elif mun_ord > hex_ord and hex_ord > 0:
        diferencas.append(
            f"Municipal × grade hexagonal: o índice municipal ({ro_mun.get('nivel_rotulo')}, {ro_mun.get('indice_prob')}) está acima da grade hexagonal ({(ro_hex_max.get('nivel_maximo') or {}).get('nivel_rotulo')})."
        )

    if ime_ord > mun_ord:
        diferencas.append(
            f"Recorte regional × municipal: a Região Imediata Macaé–Rio das Ostras está em '{ro_ime.get('nivel_rotulo')}' ({ro_ime.get('indice_prob')}), "
            f"mais alto que Rio das Ostras municipal ('{ro_mun.get('nivel_rotulo')}', {ro_mun.get('indice_prob')}), indicando maior risco concentrado em setores vizinhos (ex.: serra de Macaé)."
        )

    # 2. Diferença entre GeoRisk (geológico) e Painel CEMADEN-RJ / INMET
    rj_geo_up = str(cemaden_rj_geo or "").upper()
    if any(k in rj_geo_up for k in ("ALTO", "MODERADO")) and hex_ord <= 3:
        diferencas.append(
            f"CEMADEN-RJ × GeoRisk: o painel estadual CEMADEN-RJ sinaliza risco geológico '{cemaden_rj_geo}' na região, enquanto o GeoRisk estima '{(ro_hex_max.get('nivel_maximo') or {}).get('nivel_rotulo')}' sobre Rio das Ostras."
        )
    elif hex_ord >= 4 and rj_geo_up in ("BAIXO", "MUITO BAIXO", "SEM RISCO"):
        diferencas.append(
            f"GeoRisk × CEMADEN-RJ: o GeoRisk eleva o risco estimado de deslizamento para '{(ro_hex_max.get('nivel_maximo') or {}).get('nivel_rotulo')}', acima do painel estadual ('{cemaden_rj_geo}')."
        )

    if inmet_ativos > 0 and hex_ord <= 3:
        diferencas.append(
            f"Avisos INMET: há {inmet_ativos} aviso(s) meteorológico(s) ativo(s) ({inmet_cor_max or 'vigente'}), exigindo acompanhamento mesmo com risco geológico estimado em '{(ro_hex_max.get('nivel_maximo') or {}).get('nivel_rotulo')}'."
        )

    if diferencas:
        status = "atencao_diferenca"
        rotulo = "Diferença entre escalas/fontes — acompanhe o recorte"
        resumo = (
            " ".join(diferencas)
            + " Lembrete: o GeoRisk estima probabilidade de deslizamentos em grade regional e não substitui vistorias nem alertas da Defesa Civil."
        )
    else:
        status = "alinhado"
        rotulo = "Alinhado às demais fontes de monitoramento"
        resumo = (
            f"O GeoRisk ({(ro_hex_max.get('nivel_maximo') or {}).get('nivel_rotulo')}, índice {(ro_hex_max.get('nivel_maximo') or {}).get('indice_prob')}) "
            f"está alinhado ao cenário observado de chuva em 24h ({chuva_24h_max if chuva_24h_max is not None else '--'} mm máx.), "
            f"Rio Jundiá ({jundia_cota or '--'} · {jundia_status or '--'}) e painéis CEMADEN-RJ (Geológico: {cemaden_rj_geo or '--'} / Hidrológico: {cemaden_rj_hidro or '--'})."
        )

    return {
        "comparacao_atual_valida": True,
        "status": status,
        "rotulo": rotulo,
        "referencias": {
            "cemaden_rj_geologico": cemaden_rj_geo,
            "cemaden_rj_hidrologico": cemaden_rj_hidro,
            "cemaden_nacional_geologico": cemaden_nac_geo,
            "rio_jundia_cota": jundia_cota,
            "rio_jundia_status": jundia_status,
            "chuva_acumulada_24h_max_mm": chuva_24h_max,
            "chuva_prevista_hoje_mm": chuva_prev_hoje,
            "inmet_avisos_ativos": inmet_ativos,
            "inmet_cor_destaque": inmet_cor_max,
        },
        "diferencas": diferencas,
        "resumo": resumo,
    }


def _load_existing_cache() -> dict[str, Any] | None:
    if OUT_JSON_PATH.exists():
        try:
            return json.loads(OUT_JSON_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return None


def fetch_cemaden_georisk(
    now_utc: datetime | None = None,
    allow_proxy: bool = True,
    route_label_override: str | None = None,
    simulate_failure: bool = False,
) -> dict[str, Any]:
    now_u = now_utc or datetime.now(timezone.utc)
    now_brt = now_u.astimezone(BRT)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    IMG_CEMADEN_DIR.mkdir(parents=True, exist_ok=True)

    cached = _load_existing_cache()
    attempts: list[dict[str, str]] = []

    if simulate_failure:
        err_msg = "Falha simulada (--simulate-failure) para teste de resiliência do GeoRisk CEMADEN"
        attempts.append({"via": "simulado", "host": "georisk.cemaden.gov.br", "resultado": err_msg})
        return _build_degraded(cached, err_msg, attempts, now_u, now_brt)

    geom = json.loads(GEOM_JSON_PATH.read_text(encoding="utf-8")) if GEOM_JSON_PATH.exists() else {}
    ro_hex_weights = geom.get("rio_das_ostras_hex_weights") or {
        "6071": {"area_pct": 93.2, "setor": "Maior parte do município / faixa costeira e sede"},
        "6012": {"area_pct": 6.8, "setor": "Extremo noroeste / divisa com Casimiro de Abreu"},
    }
    hex_region_meta = geom.get("hexagonos_regiao") or {}

    horizontes_out: dict[str, Any] = {}
    routes_used: set[str] = set()
    errors: list[str] = []
    latest_update_dt: datetime | None = None
    hex_d0_for_map: dict[str, dict[str, Any]] = {}
    d0_forecast_date = now_brt.strftime("%Y-%m-%d")

    for dia in (0, 1, 2, 3):
        hex_obj, via_h, err_h = _fetch_georisk_grid("hexagonal", dia, "PCD", attempts, allow_proxy=allow_proxy)
        mun_obj, via_m, err_m = _fetch_georisk_grid("municipal", dia, "PCD", attempts, allow_proxy=allow_proxy)
        ime_obj, via_i, err_i = _fetch_georisk_grid("imediata", dia, "PCD", attempts, allow_proxy=allow_proxy)

        if not hex_obj and not mun_obj and not ime_obj:
            errors.append(f"dia={dia}: {err_h or err_m or err_i}")
            continue

        for v in (via_h, via_m, via_i):
            if v:
                routes_used.add(v)

        meta_ref = (hex_obj or mun_obj or ime_obj or {}).get("metadata") or {}
        upd_dt = _parse_georisk_utc(meta_ref.get("last_update"))
        if upd_dt and (latest_update_dt is None or upd_dt > latest_update_dt):
            latest_update_dt = upd_dt
        f_date = _parse_forecast_date(meta_ref.get("forecast_date"))
        if dia == 0 and f_date:
            d0_forecast_date = f_date

        # Estatísticas hexagonais recortadas sobre Rio das Ostras
        hex_rc = (hex_obj or {}).get("region_code") or {}
        celulas_ro: list[dict[str, Any]] = []
        pct_by_level: dict[str, float] = {item["codigo"]: 0.0 for item in GEORISK_SCALE}

        for cd_hex, winfo in ro_hex_weights.items():
            formatted = _format_entry(hex_rc.get(cd_hex))
            hmeta = hex_region_meta.get(cd_hex) or {}
            cent = hmeta.get("centroid") or [None, None]
            area_pct = float(winfo.get("area_pct") or 0.0)
            if formatted["nivel_codigo"] in pct_by_level:
                pct_by_level[formatted["nivel_codigo"]] = round(pct_by_level[formatted["nivel_codigo"]] + area_pct, 1)
            celulas_ro.append({
                "cd_hex": cd_hex,
                "area_pct_municipio": area_pct,
                "setor_aproximado": winfo.get("setor"),
                "centroide_lat": cent[1],
                "centroide_lon": cent[0],
                **formatted,
            })

        celulas_ro.sort(key=lambda c: (-(c["indice_prob"] if c["indice_prob"] is not None else -1.0), -c["area_pct_municipio"]))
        valid_cells = [c for c in celulas_ro if c["indice_prob"] is not None]
        celula_max = valid_cells[0] if valid_cells else (celulas_ro[0] if celulas_ro else None)

        # Nível predominante (maior % da área municipal)
        pred_code = max(pct_by_level.items(), key=lambda kv: kv[1])[0] if valid_cells else "SEM_DADOS"
        pred_meta = next((s for s in GEORISK_SCALE if s["codigo"] == pred_code), {"codigo": "SEM_DADOS", "rotulo": "Sem dados", "cor": "#CBD5E1", "ordem": 0})

        # Todos os 16 hexágonos da região REDEC 1 (para mapa D0 e contexto)
        if dia == 0:
            for cd_h in hex_region_meta.keys():
                hex_d0_for_map[cd_h] = _format_entry(hex_rc.get(cd_h))

        # Municípios REDEC 1 (camada municipal)
        mun_rc = (mun_obj or {}).get("region_code") or {}
        redec1_list = []
        ro_mun_entry = _format_entry(mun_rc.get(RO_MUN_CODE))
        for cd_m, nome_m in REDEC1_MUNS.items():
            redec1_list.append({
                "cd_mun": cd_m,
                "nome": nome_m,
                "destaque": cd_m == RO_MUN_CODE,
                **_format_entry(mun_rc.get(cd_m)),
            })
        redec1_list.sort(key=lambda m: (0 if m["destaque"] else 1, -(m["indice_prob"] if m["indice_prob"] is not None else -1.0)))

        # Região Geográfica Imediata (330014 Macaé - Rio das Ostras e 330013 Cabo Frio)
        ime_rc = (ime_obj or {}).get("region_code") or {}
        ro_ime_entry = {"cd_ime": RO_IME_CODE, "nome": "Macaé - Rio das Ostras", **_format_entry(ime_rc.get(RO_IME_CODE))}
        cf_ime_entry = {"cd_ime": CF_IME_CODE, "nome": "Cabo Frio", **_format_entry(ime_rc.get(CF_IME_CODE))}

        horizontes_out[f"dia_{dia}"] = {
            "dia": dia,
            "rotulo": HORIZON_LABELS.get(dia, f"D+{dia}"),
            "data_previsao": f_date,
            "ultima_atualizacao_utc": upd_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if upd_dt else None,
            "ultima_atualizacao_brt": upd_dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT") if upd_dt else None,
            "nruntimes": meta_ref.get("nruntimes"),
            "fonte_chuva_observada": meta_ref.get("obs_data") or "PCD",
            "rio_das_ostras_grade_hex": {
                "nivel_maximo": celula_max,
                "nivel_predominante": {
                    "nivel_codigo": pred_meta["codigo"],
                    "nivel_rotulo": pred_meta["rotulo"],
                    "nivel_ordem": pred_meta["ordem"],
                    "cor": pred_meta["cor"],
                    "percentual_area": pct_by_level.get(pred_code, 0.0),
                },
                "percentual_area_por_nivel": {k: v for k, v in pct_by_level.items() if v > 0},
                "celulas_municipio": celulas_ro,
            },
            "rio_das_ostras_municipal": {
                "cd_mun": RO_MUN_CODE,
                "nome": "Rio das Ostras",
                **ro_mun_entry,
            },
            "regiao_imediata_macae_ro": ro_ime_entry,
            "regiao_imediata_cabo_frio": cf_ime_entry,
            "municipios_redec1": redec1_list,
        }

    if not horizontes_out:
        err_msg = "; ".join(errors[:3]) or "Falha ao coletar grades do GeoRisk CEMADEN"
        return _build_degraded(cached, err_msg, attempts, now_u, now_brt)

    idade_h = (
        round(max(0.0, (now_u - latest_update_dt).total_seconds() / 3600.0), 1)
        if latest_update_dt
        else None
    )
    desatualizado = bool(idade_h is not None and idade_h > STALE_HOURS_THRESHOLD)
    emissao_utc_s = latest_update_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if latest_update_dt else None
    emissao_brt_s = latest_update_dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT") if latest_update_dt else "--"

    d0 = horizontes_out.get("dia_0")
    ro_max_d0 = ((d0 or {}).get("rio_das_ostras_grade_hex") or {}).get("nivel_maximo") or {}
    map_ok = False
    if geom and hex_d0_for_map:
        map_ok = render_georisk_map_png(
            geom=geom,
            hex_values_d0=hex_d0_for_map,
            emissao_brt=emissao_brt_s,
            emissao_utc=emissao_utc_s or "--",
            forecast_date=d0_forecast_date,
            ro_max_label=str(ro_max_d0.get("nivel_rotulo") or "--"),
            ro_max_val=ro_max_d0.get("indice_prob"),
        )

    rota_final = route_label_override or ("proxy" if "proxy" in routes_used else "direto")
    cruzamento = _build_cross_check(d0, desatualizado=desatualizado)

    payload: dict[str, Any] = {
        "schema_version": 1,
        "fonte": "CEMADEN / MCTI — GeoRisk (Sistema de Previsão de Riscos de Deslizamentos)",
        "credito": "CEMADEN / MCTI — GeoRisk (georisk.cemaden.gov.br)",
        "portal_url": "https://georisk.cemaden.gov.br/?grid=imediata",
        "saiba_mais_url": "https://georisk.cemaden.gov.br/saiba-mais",
        "escopo_plataforma": {
            "tipos_risco": {
                "geologico_deslizamento": {
                    "disponivel": True,
                    "descricao": "Índice probabilístico de risco de deslizamentos de terra (IndiceProb) + probabilidades pontuais (1x), esparsos (2x) e generalizados (3x).",
                },
                "hidrologico_inundacao": {
                    "disponivel": False,
                    "motivo": "O GeoRisk CEMADEN modela exclusivamente risco geológico (deslizamentos de terra). Risco hidrológico permanece acompanhado pelo Boletim Nacional CEMADEN e pelo Painel CEMADEN-RJ.",
                },
            },
            "camadas_espaciais_oficiais": [
                {"id": "hexagonal", "nome": "Grade Hexagonal", "resolucao": "~42,7 × 37,2 km por célula (~1.180 km²; 6.778 células no Brasil)"},
                {"id": "municipal", "nome": "Municípios (IBGE 2024)", "resolucao": "5.572 municípios"},
                {"id": "imediata", "nome": "Regiões Geográficas Imediatas (IBGE)", "resolucao": "510 regiões imediatas (Rio das Ostras pertence à 330014 Macaé–Rio das Ostras)"},
                {"id": "intermediaria", "nome": "Regiões Geográficas Intermediárias (IBGE)", "resolucao": "133 regiões intermediárias"},
            ],
            "horizontes_oficiais": ["Hoje (dia=0)", "Amanhã (dia=1)", "+2 dias (dia=2)", "+3 dias (dia=3 — até 72h+)"],
            "atualizacao_habitual": "Atualização horária (UTC) com chuva observada via PCDs do CEMADEN (padrão) ou MERGE-CPTEC + conjunto de modelos meteorológicos calibrados.",
            "nota_resolucao_bairros": "Como cada célula da grade hexagonal mede ~42,7 × 37,2 km (maior que o território de Rio das Ostras), o GeoRisk não permite atribuir risco a ruas ou bairros específicos — trata-se de risco regional estimado, não promessa de ocorrência.",
        },
        "escala_niveis": GEORISK_SCALE,
        "status_coleta": "ok",
        "rota_usada": rota_final,
        "erro_coleta": None,
        "tentativas_coleta": attempts[-8:],
        "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
        "emissao_grade_utc": emissao_utc_s,
        "emissao_grade_brt": emissao_brt_s,
        "idade_horas": idade_h,
        "desatualizado": desatualizado,
        "mapa_local": "img/cemaden/georisk_rio_das_ostras.png" if (map_ok or OUT_MAP_PATH.exists()) else None,
        "horizontes": horizontes_out,
        "cruzamento_riscos": cruzamento,
    }

    OUT_JSON_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return payload


def _build_degraded(
    cached: dict[str, Any] | None,
    err_msg: str,
    attempts: list[dict[str, str]],
    now_u: datetime,
    now_brt: datetime,
) -> dict[str, Any]:
    if isinstance(cached, dict) and cached.get("horizontes"):
        out = dict(cached)
        age_h = out.get("idade_horas")
        if out.get("emissao_grade_utc"):
            try:
                dt_em = datetime.fromisoformat(str(out["emissao_grade_utc"]).replace("Z", "+00:00"))
                age_h = round(max(0.0, (now_u - dt_em).total_seconds() / 3600.0), 1)
            except Exception:
                pass
        out["status_coleta"] = "degraded_cache"
        out["rota_usada"] = "cache"
        out["erro_coleta"] = err_msg
        out["tentativas_coleta"] = attempts[-8:]
        out["atualizado_em_utc"] = now_u.strftime("%Y-%m-%dT%H:%M:%SZ")
        out["atualizado_em_brt"] = now_brt.strftime("%d/%m/%Y %H:%M BRT")
        out["idade_horas"] = age_h
        out["desatualizado"] = True
        out["cruzamento_riscos"] = _build_cross_check(None, desatualizado=True)
    else:
        out = {
            "schema_version": 1,
            "fonte": "CEMADEN / MCTI — GeoRisk (Sistema de Previsão de Riscos de Deslizamentos)",
            "credito": "CEMADEN / MCTI — GeoRisk (georisk.cemaden.gov.br)",
            "portal_url": "https://georisk.cemaden.gov.br/?grid=imediata",
            "escala_niveis": GEORISK_SCALE,
            "status_coleta": "error",
            "rota_usada": "nenhuma",
            "erro_coleta": err_msg,
            "tentativas_coleta": attempts[-8:],
            "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
            "desatualizado": True,
            "mapa_local": None,
            "horizontes": {},
            "cruzamento_riscos": _build_cross_check(None, desatualizado=True),
        }
    OUT_JSON_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor GeoRisk CEMADEN (Rio das Ostras + REDEC 1)")
    parser.add_argument("--no-proxy", action="store_true")
    parser.add_argument("--route", type=str, default=None)
    parser.add_argument("--simulate-failure", action="store_true")
    args = parser.parse_args()

    payload = fetch_cemaden_georisk(
        allow_proxy=not args.no_proxy,
        route_label_override=args.route,
        simulate_failure=args.simulate_failure,
    )
    d0 = (payload.get("horizontes") or {}).get("dia_0") or {}
    rmax = ((d0.get("rio_das_ostras_grade_hex") or {}).get("nivel_maximo") or {})
    rmun = d0.get("rio_das_ostras_municipal") or {}
    rime = d0.get("regiao_imediata_macae_ro") or {}
    print(
        f"[CEMADEN GEORISK] status={payload.get('status_coleta')} rota={payload.get('rota_usada')} "
        f"| emissao={payload.get('emissao_grade_brt')} (idade={payload.get('idade_horas')}h) "
        f"| RO Hex={rmax.get('nivel_rotulo')}({rmax.get('indice_prob')}) "
        f"| RO Mun={rmun.get('nivel_rotulo')}({rmun.get('indice_prob')}) "
        f"| Imediata={rime.get('nivel_rotulo')}({rime.get('indice_prob')})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
