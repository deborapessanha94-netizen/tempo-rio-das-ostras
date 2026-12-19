#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Coletor, Analisador e Comparador Oficial de Cartas Sinóticas do CHM (Marinha do Brasil)
========================================================================================
Fonte principal (imagens de análise 00 UTC e 12 UTC):
  - Página oficial: https://www.marinha.mil.br/chm/cartassinoticas
  - Imagens PNG 1500x2219:
      https://www.marinha.mil.br/chm/sites/www.marinha.mil.br.chm/files/{YYYY-MM}/C{YYMMDDHH}.png
  - Análise sinótica textual oficial do próprio CHM (PARTE DOIS — ANÁLISE DO TEMPO)
    e previsão 24h para a Área Delta (PARTE TRÊS):
      https://www.marinha.mil.br/chm/dados-do-smm-meteoromarinha/previsao-24-horas

Regras operacionais:
  - Coleta somente as 2 últimas cartas de ANÁLISE (atual e anterior) em 00/12 UTC.
  - Salva apenas 2 arquivos estáveis em img/marinha/chm/ (sem inflar histórico no git):
      img/marinha/chm/carta_chm_atual.png
      img/marinha/chm/carta_chm_anterior.png
  - Tenta rota direta primeiro; em 403/erro, tenta INEA_PROXY_URL (se configurado e
    não desabilitado por --no-proxy). Nunca registra URL ou token do proxy em logs/JSON.
  - Em caso de falha, preserva a última carta boa em cache marcada como
    status_coleta="degraded_cache" / desatualizada=True, sem apagar a carta do INMET.
  - Compara a carta CHM com a carta INMET vigente em data/marinha_avisos.json e gera
    resumo honesto de concordância/divergência e impacto para 12–24h em Rio das Ostras.
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import os
import re
import ssl
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
IMG_CHM_DIR = BASE_DIR / "img" / "marinha" / "chm"
CHM_JSON_PATH = DATA_DIR / "chm_cartas.json"
MARINHA_JSON_PATH = DATA_DIR / "marinha_avisos.json"

CHM_PORTAL_URL = "https://www.marinha.mil.br/chm/cartassinoticas"
CHM_METEOROMARINHA_URL = "https://www.marinha.mil.br/chm/dados-do-smm-meteoromarinha/previsao-24-horas"
CHM_REFERER_OK = "https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo"
CHM_PNG_TMPL = "https://www.marinha.mil.br/chm/sites/www.marinha.mil.br.chm/files/{ym}/C{yymmddhh}.png"

STALE_HOURS_THRESHOLD = 20.0
MIN_PNG_BYTES = 50_000
BRT = timezone(timedelta(hours=-3))

RO_LAT = -22.5269
RO_LON = -41.9450


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return round(2.0 * r * math.asin(min(1.0, math.sqrt(a))), 1)


def _bearing_sector_from_ro(lat: float, lon: float) -> str:
    """Descreve a direção/setor aproximado de um ponto (lat, lon) em relação a Rio das Ostras."""
    dlat = lat - RO_LAT
    dlon = lon - RO_LON
    dist = _haversine_km(RO_LAT, RO_LON, lat, lon)
    if dist <= 220.0:
        return "sobre/muito próximo ao litoral do RJ e Área Delta"
    ns = "N" if dlat > 1.2 else ("S" if dlat < -1.2 else "")
    ew = "E" if dlon > 1.2 else ("W" if dlon < -1.2 else "")
    dir_code = (ns + ew) or "próximo"
    labels = {
        "N": "norte — ES/BA",
        "NE": "nordeste — litoral ES/oceano",
        "E": "leste — Atlântico / alto-mar",
        "SE": "sudeste — Atlântico ao largo do RJ",
        "S": "sul — oceano/Sul do Brasil",
        "SW": "sudoeste — SP/Sul do Brasil",
        "W": "oeste — interior/continente",
        "NW": "noroeste — MG/interior",
    }
    return labels.get(dir_code, "arredores do Sudeste")


def _png_dimensions(raw: bytes) -> tuple[int, int] | None:
    if len(raw) >= 24 and raw[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", raw[16:24])
        return int(w), int(h)
    return None


def _is_valid_chm_png(raw: bytes) -> bool:
    if not raw or len(raw) < MIN_PNG_BYTES:
        return False
    dims = _png_dimensions(raw)
    if not dims:
        return False
    w, h = dims
    return w >= 900 and h >= 1200


def _build_proxy_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


def _fetch_bytes(
    url: str,
    attempts: list[dict[str, str]],
    timeout: int = 20,
    allow_proxy: bool = True,
    expect_png: bool = False,
) -> tuple[bytes | None, str | None, str | None, dict[str, str]]:
    """
    Busca URL tentando primeiro acesso direto (com Referer aceito pelo portal CHM)
    e, em caso de falha/403, recorrendo ao INEA_PROXY_URL quando disponível.
    Nunca grava URL ou token do proxy em logs ou tentativas.
    """
    host = urllib.parse.urlparse(url).netloc
    ctx = ssl.create_default_context()
    hdrs = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
        ),
        "Accept": "image/png,image/*,text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
        "Referer": CHM_REFERER_OK,
        "Cache-Control": "no-cache",
    }

    last_err = None
    # 1) Tentativa direta
    try:
        req = urllib.request.Request(url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            data = resp.read()
            resp_hdrs = {k.lower(): v for k, v in resp.headers.items()}
            if expect_png and not _is_valid_chm_png(data):
                raise ValueError(f"PNG inválido ({len(data)} bytes)")
            attempts.append({"via": "direto", "host": host, "resultado": "ok"})
            return data, "direto", None, resp_hdrs
    except urllib.error.HTTPError as he:
        cf_flag = he.headers.get("Cf-Mitigated", "") if he.headers else ""
        detail = f"HTTP {he.code}" + (f" ({cf_flag})" if cf_flag else "")
        last_err = detail
        attempts.append({"via": "direto", "host": host, "resultado": detail})
        # Se for 404 real sem desafio Cloudflare, o arquivo ainda não foi publicado — não precisa tentar proxy
        if he.code == 404 and not cf_flag:
            return None, None, detail, {}
    except Exception as exc:
        last_err = str(exc)[:140]
        attempts.append({"via": "direto", "host": host, "resultado": last_err})

    # 2) Tentativa via proxy (INEA_PROXY_URL), sem jamais ecoar o valor
    proxy_base = (os.environ.get("INEA_PROXY_URL") or "").strip() if allow_proxy else ""
    if not proxy_base:
        if allow_proxy:
            attempts.append({"via": "proxy", "host": host, "resultado": "INEA_PROXY_URL nao configurado"})
        return None, None, last_err, {}

    try:
        proxied_url = _build_proxy_url(proxy_base, url)
        req_p = urllib.request.Request(
            proxied_url,
            headers={
                "User-Agent": hdrs["User-Agent"],
                "Accept": hdrs["Accept"],
                "Cache-Control": "no-cache",
            },
        )
        with urllib.request.urlopen(req_p, timeout=timeout + 5, context=ctx) as resp:
            data = resp.read()
            resp_hdrs = {k.lower(): v for k, v in resp.headers.items()}
            # Se o proxy devolver JSON com base64, decodifica de forma segura
            if expect_png and data[:1] == b"{":
                try:
                    j = json.loads(data.decode("utf-8", errors="ignore"))
                    b64 = j.get("base64") or j.get("data")
                    if isinstance(b64, str):
                        if "," in b64[:60]:
                            b64 = b64.split(",", 1)[1]
                        data = base64.b64decode(b64)
                except Exception:
                    pass
            if expect_png and not _is_valid_chm_png(data):
                raise ValueError(f"PNG inválido via proxy ({len(data)} bytes)")
            attempts.append({"via": "proxy", "host": host, "resultado": "ok"})
            return data, "proxy", None, resp_hdrs
    except urllib.error.HTTPError as he:
        detail = f"HTTP {he.code}"
        last_err = f"direto={last_err}; proxy={detail}"
        attempts.append({"via": "proxy", "host": host, "resultado": detail})
    except Exception as exc:
        detail = str(exc)[:140]
        last_err = f"direto={last_err}; proxy={detail}"
        attempts.append({"via": "proxy", "host": host, "resultado": detail})

    return None, None, last_err, {}


def _parse_chm_coord(token: str) -> tuple[float, float, str] | None:
    """Converte formato CHM (ex: '29S032W', '24.5S032W', '03N020W') em (lat, lon, label)."""
    m = re.match(r"^(\d{1,2}(?:[.,]\d)?)\s*([NS])\s*(\d{2,3}(?:[.,]\d)?)\s*([WE])$", token.strip().upper())
    if not m:
        return None
    lat = float(m.group(1).replace(",", "."))
    if m.group(2) == "S":
        lat = -lat
    lon = float(m.group(3).replace(",", "."))
    if m.group(4) == "W":
        lon = -lon
    lat_lbl = f"{abs(lat):g}°{m.group(2)}"
    lon_lbl = f"{abs(lon):g}°{m.group(4)}"
    return round(lat, 2), round(lon, 2), f"{lat_lbl}/{lon_lbl}"


def _extract_coords_from_phrase(phrase: str) -> list[dict[str, Any]]:
    out = []
    for m in re.finditer(r"\b(\d{1,2}(?:[.,]\d)?[NS]\d{2,3}(?:[.,]\d)?[WE])\b", phrase.upper()):
        parsed = _parse_chm_coord(m.group(1))
        if parsed:
            lat, lon, lbl = parsed
            out.append({
                "coord": lbl,
                "lat": lat,
                "lon": lon,
                "dist_rj_km": _haversine_km(RO_LAT, RO_LON, lat, lon),
            })
    return out


def _classify_front_movement(mov_text: str, closest_lat: float, closest_lon: float) -> str:
    """Classifica se o deslocamento informado pelo CHM aproxima ou afasta o sistema de Rio das Ostras."""
    mt = (mov_text or "").upper()
    if "ESTACION" in mt or "QUASE ESTACION" in mt:
        return "estacionario"
    m_dir = re.search(r"PARA\s+([NSEW/]+)", mt)
    if not m_dir:
        return "indefinido"
    d = m_dir.group(1)
    # Sistema a leste/sudeste de Rio das Ostras movendo-se para E/NE/SE afasta-se para o oceano
    if closest_lon > RO_LON + 1.5 and any(k in d for k in ("E", "NE", "SE")):
        return "afastamento_oceanico"
    # Sistema ao sul/sudoeste (RS/SC/PR/SP) movendo-se para NE/N/ENE aproxima-se do RJ
    if closest_lat < RO_LAT - 1.5 and closest_lon <= RO_LON + 1.5 and any(k in d for k in ("N", "NE")):
        return "aproximacao"
    if "S" in d and closest_lat < RO_LAT:
        return "afastamento_sul"
    if "E" in d and closest_lon >= RO_LON - 1.0:
        return "afastamento_oceanico"
    return "em_deslocamento"


def parse_meteoromarinha_html(html: str, now_utc: datetime) -> dict[str, Any] | None:
    """
    Extrai a PARTE DOIS (ANÁLISE DO TEMPO EM DDHH00) e a previsão da ÁREA DELTA (PARTE TRÊS)
    da página oficial Meteoromarinha do CHM.
    """
    text = re.sub(r"<script[^>]*>.*?</script>", " ", html, flags=re.S | re.I)
    text = re.sub(r"<style[^>]*>.*?</style>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()

    m_p2 = re.search(
        r"PARTE\s+DOIS\s*[-–—]\s*AN[ÁA]LISE\s+DO\s+TEMPO\s+EM\s+(\d{6})\s*(.*?)\s*PARTE\s+TR[ÊE]S",
        text,
        re.I | re.S,
    )
    if not m_p2:
        return None

    ddhhmm = m_p2.group(1)
    p2_body = m_p2.group(2).strip()
    dd = int(ddhhmm[0:2])
    hh = int(ddhhmm[2:4])

    # Resolver mês/ano mais próximo de now_utc para esse dia DD e hora HH UTC
    best_dt = None
    best_diff = None
    for delta_d in range(-5, 3):
        cand_day = now_utc + timedelta(days=delta_d)
        if cand_day.day == dd:
            cand_dt = cand_day.replace(hour=hh, minute=0, second=0, microsecond=0)
            diff = abs((now_utc - cand_dt).total_seconds())
            if best_diff is None or diff < best_diff:
                best_diff = diff
                best_dt = cand_dt

    # Extrair previsão 24h da ÁREA DELTA (PARTE TRÊS)
    delta_prev = None
    validade_p3 = None
    m_val = re.search(r"PARTE\s+TR[ÊE]S\s*[-–—]\s*PREVIS[ÃA]O\s+DO\s+TEMPO\s+V[ÁA]LIDA\s+DE\s+(\d{6})\s+AT[ÉE]\s+(\d{6})", text, re.I)
    if m_val:
        validade_p3 = f"{m_val.group(1)}Z até {m_val.group(2)}Z"
    m_delta = re.search(
        r"[ÁA]REA\s+DELTA\s*\([^)]*\)\s*(.*?)(?=[ÁA]REA\s+ECHO|[ÁA]REA\s+FOXTROT|OBSERVA[ÇC][ÕO]ES|$)",
        text,
        re.I | re.S,
    )
    if m_delta:
        delta_prev = m_delta.group(1).strip().rstrip(".")

    # Quebrar sentenças da PARTE DOIS
    sentences = [s.strip() for s in re.split(r"\.\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])", p2_body.rstrip(".")) if s.strip()]
    altas = []
    baixas = []
    frentes = []
    cavados = []
    zcit_texto = None

    for sent in sentences:
        su = sent.upper()
        coords = _extract_coords_from_phrase(sent)

        m_alta = re.search(r"\bALTA\s+(\d{3,4})\b", su)
        if m_alta and coords:
            c0 = coords[0]
            altas.append({
                "hpa": int(m_alta.group(1)),
                "lat": c0["lat"],
                "lon": c0["lon"],
                "coord": c0["coord"],
                "dist_rj_km": c0["dist_rj_km"],
                "setor_rj": _bearing_sector_from_ro(c0["lat"], c0["lon"]),
                "origem": "texto_oficial_chm",
                "texto": sent,
            })
            continue

        m_baixa = re.search(r"\bBAIXA\s+(\d{3,4})\b", su)
        if m_baixa and coords:
            c0 = coords[0]
            baixas.append({
                "hpa": int(m_baixa.group(1)),
                "lat": c0["lat"],
                "lon": c0["lon"],
                "coord": c0["coord"],
                "dist_rj_km": c0["dist_rj_km"],
                "setor_rj": _bearing_sector_from_ro(c0["lat"], c0["lon"]),
                "origem": "texto_oficial_chm",
                "texto": sent,
            })
            continue

        m_fr = re.search(r"\bFRENTE\s+(FRIA|QUENTE|ESTACION[ÁA]RIA|OCLUSA)\b", su)
        if m_fr and coords:
            tipo_raw = m_fr.group(1)
            tipo_norm = (
                "estacionaria" if "ESTACION" in tipo_raw else tipo_raw.lower()
            )
            closest = min(coords, key=lambda c: c["dist_rj_km"])
            m_mov = re.search(r"(MOVENDO-SE\s+PARA\s+[^.;]+|QUASE\s+ESTACION[ÁA]RIA|ESTACION[ÁA]RIA)", su)
            mov_txt = m_mov.group(1).strip() if m_mov else ""
            mov_cls = _classify_front_movement(mov_txt, closest["lat"], closest["lon"])
            na_delta = closest["dist_rj_km"] <= 430.0
            no_se = closest["dist_rj_km"] <= 780.0 and closest["lat"] >= -29.0 and closest["lon"] <= -35.0
            frentes.append({
                "tipo": tipo_norm,
                "pontos": [c["coord"] for c in coords],
                "ponto_mais_proximo_rj": closest["coord"],
                "lat_prox": closest["lat"],
                "lon_prox": closest["lon"],
                "dist_rj_km": closest["dist_rj_km"],
                "setor_rj": _bearing_sector_from_ro(closest["lat"], closest["lon"]),
                "movimento_texto": mov_txt or None,
                "movimento_classe": mov_cls,
                "na_area_delta": na_delta,
                "no_sudeste": no_se,
                "origem": "texto_oficial_chm",
                "texto": sent,
            })
            continue

        if "CAVADO" in su:
            closest = min(coords, key=lambda c: c["dist_rj_km"]) if coords else None
            cavados.append({
                "pontos": [c["coord"] for c in coords],
                "dist_rj_km": closest["dist_rj_km"] if closest else None,
                "setor_rj": _bearing_sector_from_ro(closest["lat"], closest["lon"]) if closest else None,
                "proximo_rj": bool(closest and closest["dist_rj_km"] <= 600.0),
                "origem": "texto_oficial_chm",
                "texto": sent,
            })
            continue

        if "ZCIT" in su or "CONVERGÊNCIA INTERTROPICAL" in su or "CONVERGENCIA INTERTROPICAL" in su:
            zcit_texto = sent

    return {
        "codigo_utc": ddhhmm,
        "emitida_em_utc": best_dt.isoformat() if best_dt else None,
        "texto_parte_dois": p2_body,
        "altas": altas,
        "baixas": baixas,
        "frentes": frentes,
        "cavados": cavados,
        "zcit_texto": zcit_texto,
        "zcit_ativa": bool(zcit_texto),
        "previsao_area_delta_24h": delta_prev,
        "previsao_validade_utc": validade_p3,
    }


def _analyze_chm_png_visual(img_path: Path) -> dict[str, Any]:
    """
    Executa análise visual/cromática calibrada na carta PNG 1500x2219 do CHM
    reaproveitando os templates oficiais de scripts/marinha_service.py e
    adicionando setor/distância rigorosos sem inventar cavados.
    """
    try:
        try:
            from scripts.marinha_service import _analyze_carta_sinotica_png
        except ImportError:
            from marinha_service import _analyze_carta_sinotica_png
        raw = _analyze_carta_sinotica_png(img_path)
    except Exception as exc:
        return {"erro": str(exc)}

    if not isinstance(raw, dict) or raw.get("erro"):
        return raw if isinstance(raw, dict) else {"erro": "Falha na análise PNG"}

    # Enriquecer distância/setor das altas e baixas detectadas visualmente
    altas_v = []
    for a in raw.get("altas") or []:
        lat, lon = a.get("lat"), a.get("lon")
        if lat is None or lon is None:
            continue
        altas_v.append({
            "hpa": a.get("hpa"),
            "lat": lat,
            "lon": lon,
            "coord": f"{abs(lat):.1f}°{'S' if lat < 0 else 'N'}/{abs(lon):.1f}°{'W' if lon < 0 else 'E'}",
            "dist_rj_km": _haversine_km(RO_LAT, RO_LON, lat, lon),
            "setor_rj": _bearing_sector_from_ro(lat, lon),
            "origem": "analise_png_chm",
        })

    baixas_v = []
    for b in raw.get("baixas") or []:
        lat, lon = b.get("lat"), b.get("lon")
        if lat is None or lon is None:
            continue
        baixas_v.append({
            "hpa": b.get("hpa"),
            "lat": lat,
            "lon": lon,
            "coord": f"{abs(lat):.1f}°{'S' if lat < 0 else 'N'}/{abs(lon):.1f}°{'W' if lon < 0 else 'E'}",
            "dist_rj_km": _haversine_km(RO_LAT, RO_LON, lat, lon),
            "setor_rj": _bearing_sector_from_ro(lat, lon),
            "origem": "analise_png_chm",
        })

    # Reavaliar distância real (haversine) do alcance da frente fria
    f_lat = raw.get("frente_fria_alcance_lat")
    f_lon = raw.get("frente_fria_alcance_lon")
    d_km = raw.get("frente_fria_dist_rj_km")
    setor_ff = _bearing_sector_from_ro(f_lat, f_lon) if (f_lat is not None and f_lon is not None) else None
    # Só marca "frente_fria_no_sudeste" se realmente estiver próxima (<= 750 km) ou a oeste de 36°W perto do SE
    ff_na_delta = bool(d_km is not None and d_km <= 430.0)
    ff_no_se = bool(
        d_km is not None
        and (d_km <= 650.0 or (d_km <= 800.0 and f_lon is not None and f_lon <= -36.5 and f_lat is not None and f_lat >= -28.0))
    )

    return {
        "dimensoes": raw.get("dimensoes"),
        "altas": altas_v,
        "baixas": baixas_v,
        "alta_dominante": raw.get("alta_dominante"),
        "baixa_continental_hpa": raw.get("baixa_continental_hpa") or [],
        "ciclones_frontais": raw.get("ciclones_frontais") or [],
        "ciclones_sul_profundos": raw.get("ciclones_sul_profundos") or [],
        "frente_fria_dist_rj_km": d_km,
        "frente_fria_alcance_lat": f_lat,
        "frente_fria_alcance_lon": f_lon,
        "frente_fria_setor_rj": setor_ff,
        "frente_fria_na_area_delta": ff_na_delta,
        "frente_fria_no_sudeste": ff_no_se,
        "frentes_oclusas_sul_px": raw.get("frentes_oclusas_sul_px", 0),
        "zcit_ativa": bool(raw.get("zcit_ativa")),
    }


def _merge_chm_analysis(
    dt_utc: datetime,
    png_stats: dict[str, Any] | None,
    mm_data: dict[str, Any] | None,
    prev_front_dist_km: float | None = None,
) -> dict[str, Any]:
    """
    Combina análise textual oficial do CHM (quando do mesmo ciclo UTC) com estatísticas
    cromáticas verificadas da carta PNG. Nunca inventa cavados ou sistemas incertos.
    """
    mm_matches = False
    if mm_data and mm_data.get("emitida_em_utc"):
        try:
            mm_dt = datetime.fromisoformat(mm_data["emitida_em_utc"].replace("Z", "+00:00"))
            mm_matches = abs((mm_dt - dt_utc).total_seconds()) <= 3600
        except Exception:
            mm_matches = False

    altas = list(mm_data["altas"]) if mm_matches else []
    baixas = list(mm_data["baixas"]) if mm_matches else []
    frentes = list(mm_data["frentes"]) if mm_matches else []
    cavados = list(mm_data["cavados"]) if mm_matches else []
    zcit_ativa = bool(mm_data.get("zcit_ativa")) if mm_matches else bool((png_stats or {}).get("zcit_ativa"))

    # Complementar com centros continentais/oceânicos confiáveis do PNG (evitando duplicatas < 4°)
    if png_stats and not png_stats.get("erro"):
        for a in png_stats.get("altas") or []:
            if a.get("hpa") is None:
                continue
            if not any(math.hypot(a["lat"] - x["lat"], a["lon"] - x["lon"]) < 4.5 for x in altas):
                altas.append(a)
        for b in png_stats.get("baixas") or []:
            if b.get("hpa") is None:
                continue
            if not any(math.hypot(b["lat"] - x["lat"], b["lon"] - x["lon"]) < 4.5 for x in baixas):
                baixas.append(b)
        if not mm_matches and png_stats.get("frente_fria_dist_rj_km") is not None:
            d_km = float(png_stats["frente_fria_dist_rj_km"])
            f_lat = png_stats.get("frente_fria_alcance_lat")
            f_lon = png_stats.get("frente_fria_alcance_lon")
            coord_s = (
                f"{abs(f_lat):.1f}°{'S' if f_lat < 0 else 'N'}/{abs(f_lon):.1f}°{'W' if f_lon < 0 else 'E'}"
                if (f_lat is not None and f_lon is not None)
                else None
            )
            frentes.append({
                "tipo": "fria",
                "pontos": [coord_s] if coord_s else [],
                "ponto_mais_proximo_rj": coord_s,
                "lat_prox": f_lat,
                "lon_prox": f_lon,
                "dist_rj_km": d_km,
                "setor_rj": png_stats.get("frente_fria_setor_rj"),
                "movimento_texto": None,
                "movimento_classe": "indefinido",
                "na_area_delta": bool(png_stats.get("frente_fria_na_area_delta")),
                "no_sudeste": bool(png_stats.get("frente_fria_no_sudeste")),
                "origem": "analise_png_chm",
                "texto": f"Frente fria detectada visualmente na carta PNG a ~{int(round(d_km))} km de Rio das Ostras.",
            })

    # Alta dominante no Atlântico Sul próximo à costa brasileira
    ocean_highs = [a for a in altas if -42.0 <= a["lat"] <= -14.0 and -52.0 <= a["lon"] <= -5.0]
    ocean_highs.sort(key=lambda a: (0 if a.get("origem") == "texto_oficial_chm" else 1, a["dist_rj_km"]))
    alta_dom = ocean_highs[0] if ocean_highs else None

    # Frente fria mais próxima de Rio das Ostras
    frentes_frias = [f for f in frentes if f.get("tipo") == "fria"]
    ff_prox = min(frentes_frias, key=lambda f: f["dist_rj_km"]) if frentes_frias else None

    # Frente quente / estacionária / oclusa
    tem_frente_quente = any(f.get("tipo") == "quente" for f in frentes)
    tem_frente_estacionaria = any(f.get("tipo") == "estacionaria" for f in frentes)
    tem_frente_oclusa = any(f.get("tipo") == "oclusa" for f in frentes) or bool(
        (png_stats or {}).get("frentes_oclusas_sul_px", 0) >= 800
    )

    cavado_rj = any(bool(c.get("proximo_rj")) for c in cavados)
    ff_na_delta = bool(ff_prox and ff_prox.get("na_area_delta"))
    ff_no_se = bool(ff_prox and ff_prox.get("no_sudeste"))
    ff_dist_km = ff_prox["dist_rj_km"] if ff_prox else None

    # Tendência de aproximação/afastamento em relação à carta anterior do CHM
    evolucao_dist = None
    if ff_dist_km is not None and prev_front_dist_km is not None:
        delta_km = round(ff_dist_km - prev_front_dist_km, 0)
        if delta_km >= 120:
            evolucao_dist = f"afastamento (~{int(prev_front_dist_km)} km -> ~{int(ff_dist_km)} km)"
        elif delta_km <= -120:
            evolucao_dist = f"aproximação (~{int(prev_front_dist_km)} km -> ~{int(ff_dist_km)} km)"
        else:
            evolucao_dist = f"pouco deslocamento (~{int(ff_dist_km)} km)"

    # Classificação sinótica e resumo técnico honesto
    parts = []
    if alta_dom:
        parts.append(
            f"Alta pressão de {alta_dom['hpa']} hPa em {alta_dom['coord']} ({alta_dom['setor_rj']}, ~{int(round(alta_dom['dist_rj_km']))} km)"
        )
    if ff_prox:
        mov_lbl = ""
        if ff_prox.get("movimento_texto"):
            mov_lbl = f", {ff_prox['movimento_texto'].lower()}"
        elif evolucao_dist:
            mov_lbl = f" ({evolucao_dist})"
        if ff_na_delta:
            classif = "Frente Fria na Área Delta / Litoral RJ (CHM)"
            parts.append(
                f"frente fria atuando próximo/sobre o litoral do RJ e Área Delta (~{int(round(ff_dist_km))} km em {ff_prox.get('ponto_mais_proximo_rj')}{mov_lbl})"
            )
        elif ff_no_se:
            classif = "Frente Fria no Entorno do Sudeste (CHM)"
            parts.append(
                f"frente fria no entorno do Sudeste (~{int(round(ff_dist_km))} km em {ff_prox.get('ponto_mais_proximo_rj')}{mov_lbl})"
            )
        else:
            classif = f"Alta no Atlântico ({alta_dom['hpa']} hPa) — Frentes Afastadas (CHM)" if alta_dom else "Sem Frente Ativa no Litoral RJ (CHM)"
            parts.append(
                f"frente fria mais próxima afastada a ~{int(round(ff_dist_km))} km ({ff_prox.get('setor_rj')}, {ff_prox.get('ponto_mais_proximo_rj')}{mov_lbl})"
            )
    else:
        classif = f"Alta no Atlântico ({alta_dom['hpa']} hPa) (CHM)" if alta_dom else "Análise Visual CHM"

    if cavados:
        parts.append(f"cavado(s) descrito(s) na análise oficial CHM ({len(cavados)})")

    resumo_tecnico = ("; ".join(parts) + ".") if parts else "Carta sinótica CHM coletada; confira a imagem oficial para detalhes de superfície."

    confiab = (
        "alta_texto_oficial_chm_e_png"
        if mm_matches
        else ("moderada_apenas_png" if (png_stats and not png_stats.get("erro")) else "imagem_sem_extracao")
    )
    cavados_nota = (
        "Cavados avaliados a partir do texto oficial CHM (PARTE DOIS — Meteoromarinha); "
        "linhas tracejadas pretas na imagem PNG não são extraídas automaticamente para evitar falsos positivos com a grade/METAREA V."
        if mm_matches
        else "Sem texto oficial PARTE DOIS para este ciclo; cavados tracejados na imagem PNG não são inferidos automaticamente para evitar falsos positivos."
    )

    return {
        "versao_analise": 1,
        "fonte_analise": "CHM / Marinha do Brasil",
        "confiabilidade_extracao": confiab,
        "texto_oficial_chm_disponivel": mm_matches,
        "descricao_oficial": mm_data["texto_parte_dois"] if mm_matches else None,
        "previsao_area_delta_24h": mm_data.get("previsao_area_delta_24h") if mm_matches else None,
        "previsao_validade_utc": mm_data.get("previsao_validade_utc") if mm_matches else None,
        "altas": altas,
        "baixas": baixas,
        "alta_dominante": alta_dom,
        "frentes": frentes,
        "frente_fria_mais_proxima": ff_prox,
        "frente_fria_dist_rj_km": ff_dist_km,
        "frente_fria_na_area_delta": ff_na_delta,
        "frente_fria_no_sudeste": ff_no_se,
        "frente_quente_detectada": tem_frente_quente,
        "frente_estacionaria_detectada": tem_frente_estacionaria,
        "frente_oclusa_sul_detectada": tem_frente_oclusa,
        "cavados": cavados,
        "cavado_litoral_rj": cavado_rj,
        "cavados_nota": cavados_nota,
        "zcit_ativa": zcit_ativa,
        "zcit_texto": mm_data.get("zcit_texto") if mm_matches else None,
        "classificacao_sinotica": classif,
        "resumo_tecnico": resumo_tecnico,
    }


def build_inmet_chm_comparison(
    inmet_cartas: list[dict[str, Any]] | None,
    inmet_resumo: dict[str, Any] | None,
    chm_payload: dict[str, Any] | None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """
    Compara a carta sinótica mais recente do INMET com a do CHM (Marinha) e gera um
    resumo curto, objetivo e honesto de concordância/divergência e impacto para 12–24h
    em Rio das Ostras e na Área Delta.
    """
    now_u = now_utc or datetime.now(timezone.utc)
    inmet_c0 = (inmet_cartas or [None])[0]
    inmet_an = (inmet_c0 or {}).get("analise") or {}
    chm_c0 = (chm_payload or {}).get("carta_atual") or None
    chm_c1 = (chm_payload or {}).get("carta_anterior") or None
    chm_an = (chm_c0 or {}).get("analise") or {}

    inmet_utc_s = (inmet_c0 or {}).get("emitida_em_utc")
    chm_utc_s = (chm_c0 or {}).get("horario_utc")
    inmet_hor = (inmet_c0 or {}).get("horario") or "--"
    chm_hor = (chm_c0 or {}).get("horario_rotulo") or "--"

    def _age_h(iso_s: str | None) -> float | None:
        if not iso_s:
            return None
        try:
            dt = datetime.fromisoformat(str(iso_s).replace("Z", "+00:00"))
            return round(max(0.0, (now_u - dt).total_seconds() / 3600.0), 1)
        except Exception:
            return None

    inmet_age = _age_h(inmet_utc_s)
    chm_age = _age_h(chm_utc_s)
    inmet_stale = bool((inmet_resumo or {}).get("desatualizada") or (inmet_age is not None and inmet_age > STALE_HOURS_THRESHOLD))
    chm_stale = bool((chm_payload or {}).get("desatualizada") or (chm_age is not None and chm_age > STALE_HOURS_THRESHOLD))

    if not inmet_c0 or not chm_c0:
        return {
            "comparacao_atual_valida": False,
            "nivel_concordancia": "comparacao_indisponivel",
            "rotulo_concordancia": "Comparação indisponível",
            "inmet_horario": inmet_hor,
            "chm_horario": chm_hor,
            "inmet_idade_horas": inmet_age,
            "chm_idade_horas": chm_age,
            "inmet_desatualizada": inmet_stale,
            "chm_desatualizada": chm_stale,
            "defasagem_ciclos_horas": None,
            "muda_leitura_12_24h": False,
            "texto_comparativo": "Aguardando disponibilidade simultânea das cartas sinóticas do INMET e do CHM (Marinha) para comparação.",
            "impacto_12_24h": None,
            "detalhes_sistemas": [],
        }

    # Calcular defasagem entre os horários das duas cartas
    defasagem_h = None
    try:
        dt_i = datetime.fromisoformat(str(inmet_utc_s).replace("Z", "+00:00"))
        dt_c = datetime.fromisoformat(str(chm_utc_s).replace("Z", "+00:00"))
        defasagem_h = round((dt_c - dt_i).total_seconds() / 3600.0, 1)
    except Exception:
        defasagem_h = None

    # Extrair dados comparáveis de cada fonte
    inmet_asas = inmet_an.get("asas_info") or inmet_an.get("alta_dominante")
    chm_alta = chm_an.get("alta_dominante")
    inmet_ff_delta = bool(inmet_an.get("frente_fria_na_area_delta"))
    inmet_ff_se = bool(inmet_an.get("frente_fria_no_sudeste"))
    inmet_cav_rj = bool(inmet_an.get("cavado_litoral_rj"))
    inmet_cav_se = bool(inmet_an.get("cavado_sudeste"))

    chm_ff_delta = bool(chm_an.get("frente_fria_na_area_delta"))
    chm_ff_se = bool(chm_an.get("frente_fria_no_sudeste"))
    chm_ff_prox = chm_an.get("frente_fria_mais_proxima") or {}
    chm_ff_km = chm_an.get("frente_fria_dist_rj_km")
    chm_cav_rj = bool(chm_an.get("cavado_litoral_rj"))

    detalhes = []
    # 1. Alta pressão / ASAS
    if inmet_asas and chm_alta:
        i_hpa = inmet_asas.get("hpa")
        c_hpa = chm_alta.get("hpa")
        i_coord = inmet_asas.get("coord") or (
            f"{abs(inmet_asas['lat']):.0f}°S/{abs(inmet_asas['lon']):.0f}°W"
            if (inmet_asas.get("lat") is not None and inmet_asas.get("lon") is not None)
            else "Atlântico Sul"
        )
        c_coord = chm_alta.get("coord") or "Atlântico Sul"
        detalhes.append(
            f"Alta no Atlântico (ASAS): INMET posiciona em {i_coord} ({i_hpa} hPa) e CHM em {c_coord} ({c_hpa} hPa)."
        )
    elif chm_alta:
        detalhes.append(f"Alta no Atlântico (CHM): {chm_alta.get('hpa')} hPa em {chm_alta.get('coord')}.")
    elif inmet_asas:
        detalhes.append(f"Alta no Atlântico (INMET): {inmet_asas.get('hpa')} hPa em {inmet_asas.get('coord')}.")

    # 2. Frentes em relação ao RJ / Área Delta
    divergencia_frente = (inmet_ff_delta != chm_ff_delta) or (inmet_ff_se != chm_ff_se)
    divergencia_cavado = (inmet_cav_rj != chm_cav_rj)

    if chm_ff_delta and not inmet_ff_delta:
        detalhes.append(
            f"Frente fria: CHM coloca frente fria mais próxima do RJ/Área Delta (~{int(round(chm_ff_km or 0))} km em {chm_ff_prox.get('ponto_mais_proximo_rj')}), enquanto INMET não indica frente ativa sobre o litoral fluminense."
        )
    elif inmet_ff_delta and not chm_ff_delta:
        detalhes.append(
            f"Frente fria: INMET indica atuação frontal próximo ao litoral do RJ/Área Delta, enquanto CHM mantém a frente mais afastada (~{int(round(chm_ff_km or 0))} km)."
        )
    elif chm_ff_delta and inmet_ff_delta:
        detalhes.append(
            f"Frente fria: ambas concordam com frente fria atuando próximo/sobre o litoral do RJ e Área Delta (CHM estima ~{int(round(chm_ff_km or 0))} km)."
        )
    else:
        if chm_ff_km is not None:
            mov_raw = chm_ff_prox.get("movimento_texto") or ""
            mov_clean = re.sub(
                r"(?<=para )([nsewo/]+)",
                lambda m: m.group(1).upper(),
                mov_raw.lower(),
            ) if mov_raw else ""
            mov_txt = f", {mov_clean}" if mov_clean else ""
            detalhes.append(
                f"Frentes: nenhuma das duas coloca frente fria sobre o litoral do RJ/Área Delta; no CHM, a frente mais próxima está a ~{int(round(chm_ff_km))} km ({chm_ff_prox.get('setor_rj')}{mov_txt})."
            )
        else:
            detalhes.append("Frentes: nenhuma das duas indica frente fria atuando sobre o litoral do RJ ou Área Delta.")

    # 3. Cavados
    if inmet_cav_rj and not chm_cav_rj:
        detalhes.append(
            "Cavado: INMET menciona cavado próximo ao litoral do RJ/SE; o texto oficial do CHM não destaca cavado específico sobre o RJ neste ciclo."
        )
    elif chm_cav_rj and not inmet_cav_rj:
        detalhes.append(
            "Cavado: CHM registra cavado próximo ao RJ na análise oficial, ausente na síntese do INMET."
        )
    elif inmet_cav_rj and chm_cav_rj:
        detalhes.append("Cavado: ambas as fontes sinalizam cavado próximo ao litoral do RJ/Sudeste.")
    elif inmet_cav_se:
        detalhes.append("Cavado: INMET sinaliza cavado em setor do Sudeste/interior; sem cavado costeiro destacado no RJ pelo CHM.")
    else:
        detalhes.append("Cavados: nenhuma das duas análises oficiais destaca cavado costeiro atuando diretamente sobre Rio das Ostras.")

    # Nota de ciclo igual na carta anterior do CHM (quando CHM está 12h à frente do INMET)
    nota_ciclo_igual = ""
    if defasagem_h is not None and abs(defasagem_h) >= 10.0:
        mais_recente_src = "CHM" if defasagem_h > 0 else "INMET"
        nota_ciclo_igual = f" Atenção à defasagem de {int(round(abs(defasagem_h)))}h entre ciclos ({mais_recente_src} está um ciclo à frente: CHM {chm_hor} × INMET {inmet_hor})."
        # Se a carta anterior do CHM tiver o mesmo horário do INMET, checar se havia frente mais próxima 12h antes
        if defasagem_h > 0 and chm_c1 and chm_c1.get("horario_rotulo") == inmet_hor:
            c1_an = chm_c1.get("analise") or {}
            c1_km = c1_an.get("frente_fria_dist_rj_km")
            if c1_km is not None and chm_ff_km is not None and (chm_ff_km - c1_km) >= 150:
                nota_ciclo_igual += f" No mesmo horário ({inmet_hor}), a carta anterior do CHM mostrava a frente oceânica a ~{int(round(c1_km))} km, afastando-se depois para ~{int(round(chm_ff_km))} km em {chm_hor}."

    # Determinar nível de concordância e se muda leitura 12-24h
    muda_12_24h = False
    if inmet_stale and chm_stale:
        nivel = "comparacao_indisponivel"
        rotulo = "Ambas em cache antigo (> 20h)"
        impacto = "As duas cartas estão com mais de 20 horas; evite usar este comparativo como referência atual de 12–24h."
    elif chm_stale:
        nivel = "parcial_defasagem_horario"
        rotulo = "CHM desatualizada — referência INMET"
        impacto = f"A carta do CHM está em cache/desatualizada ({chm_hor}); prevalece a leitura do INMET ({inmet_hor}) até o próximo ciclo do CHM."
    elif inmet_stale:
        nivel = "parcial_defasagem_horario"
        rotulo = "INMET desatualizada — referência CHM"
        impacto = f"A carta do INMET está desatualizada ({inmet_hor}); a análise mais recente do CHM ({chm_hor}) assume prioridade para as próximas 12–24h."
    elif (inmet_ff_delta != chm_ff_delta) or (inmet_cav_rj != chm_cav_rj):
        nivel = "divergem"
        rotulo = "Divergência relevante perto do RJ"
        muda_12_24h = True
        impacto = (
            "Há diferença no posicionamento de frente/cavado próximo ao litoral fluminense — "
            "isso eleva a cautela para as próximas 12–24h (chance de aumento de nebulosidade, giro de vento e pancadas isoladas se prevalecer o cenário mais próximo)."
        )
    elif defasagem_h is not None and abs(defasagem_h) >= 10.0:
        nivel = "parcial_defasagem_horario"
        rotulo = "Concordam no padrão geral (ciclos defasados)"
        delta_prev = chm_an.get("previsao_area_delta_24h")
        if delta_prev and "PANCADA" in delta_prev.upper():
            impacto = (
                "Não muda o diagnóstico sinótico de grande escala para 12–24h (domínio de alta pressão no Atlântico e frentes afastadas da costa), "
                "mas o boletim CHM 24h indica pancadas isoladas de chuva na porção oeste da Área Delta (< 042°W) com vento NE/N moderado."
            )
        else:
            impacto = (
                "Não muda a leitura para as próximas 12–24h: ambas convergem para domínio de alta pressão sobre o Atlântico Sul e frentes afastadas do litoral de Rio das Ostras."
            )
    elif divergencia_frente:
        nivel = "parcial_posicionamento"
        rotulo = "Concordam no geral (ajuste de distância)"
        impacto = "Diferença apenas secundária na distância do ramo frontal ao largo do Sudeste; sem mudança relevante no cenário de 12–24h para Rio das Ostras."
    else:
        nivel = "concordam"
        rotulo = "Concordância entre INMET e CHM"
        if inmet_ff_delta and chm_ff_delta:
            impacto = "Ambas confirmam influência frontal sobre o litoral do RJ/Área Delta nas próximas 12–24h (atenção a instabilidade, vento e agitação marítima)."
        else:
            impacto = "Ambas convergem para o mesmo padrão sinótico nas próximas 12–24h, sem frente fria ativa sobre Rio das Ostras."

    texto_comp = (
        f"INMET ({inmet_hor}) × Marinha/CHM ({chm_hor}): {rotulo}.{nota_ciclo_igual} "
        + " ".join(detalhes[:2])
        + f" Para 12–24h: {impacto}"
    ).strip()

    return {
        "comparacao_atual_valida": not (inmet_stale and chm_stale),
        "nivel_concordancia": nivel,
        "rotulo_concordancia": rotulo,
        "inmet_horario": inmet_hor,
        "chm_horario": chm_hor,
        "inmet_emitida_utc": inmet_utc_s,
        "chm_emitida_utc": chm_utc_s,
        "inmet_idade_horas": inmet_age,
        "chm_idade_horas": chm_age,
        "inmet_desatualizada": inmet_stale,
        "chm_desatualizada": chm_stale,
        "defasagem_ciclos_horas": defasagem_h,
        "muda_leitura_12_24h": muda_12_24h,
        "texto_comparativo": texto_comp,
        "impacto_12_24h": impacto,
        "detalhes_sistemas": detalhes,
    }


def _load_existing_chm_cache() -> dict[str, Any] | None:
    if CHM_JSON_PATH.exists():
        try:
            return json.loads(CHM_JSON_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    if MARINHA_JSON_PATH.exists():
        try:
            m = json.loads(MARINHA_JSON_PATH.read_text(encoding="utf-8"))
            if isinstance(m.get("cartas_sinoticas_chm"), dict):
                return m["cartas_sinoticas_chm"]
        except Exception:
            pass
    return None


def _candidate_cycles_utc(now_utc: datetime, count: int = 8) -> list[datetime]:
    """Gera os últimos `count` ciclos sinóticos (00 UTC e 12 UTC), do mais recente ao mais antigo."""
    base_h = 12 if now_utc.hour >= 12 else 0
    latest = now_utc.replace(hour=base_h, minute=0, second=0, microsecond=0)
    return [latest - timedelta(hours=12 * i) for i in range(count)]


def _cleanup_extra_chm_images() -> None:
    """Garante que apenas os 2 arquivos estáveis existam em img/marinha/chm/."""
    allowed = {"carta_chm_atual.png", "carta_chm_anterior.png"}
    if not IMG_CHM_DIR.exists():
        return
    for fp in IMG_CHM_DIR.iterdir():
        if fp.is_file() and fp.name not in allowed:
            try:
                fp.unlink()
            except Exception:
                pass


def fetch_and_analyze_chm_cartas(
    now_utc: datetime | None = None,
    allow_proxy: bool = True,
    route_label_override: str | None = None,
    simulate_failure: bool = False,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    Coleta as 2 últimas cartas sinóticas de análise do CHM (atual e anterior),
    salva em img/marinha/chm/, grava data/chm_cartas.json e gera comparativo com INMET.
    """
    now_u = now_utc or datetime.now(timezone.utc)
    now_brt = now_u.astimezone(BRT)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    IMG_CHM_DIR.mkdir(parents=True, exist_ok=True)

    cached = _load_existing_chm_cache()
    attempts: list[dict[str, str]] = []

    # Carregar carta INMET vigente para o comparativo
    inmet_cartas, inmet_resumo = [], {}
    if MARINHA_JSON_PATH.exists():
        try:
            m_old = json.loads(MARINHA_JSON_PATH.read_text(encoding="utf-8"))
            inmet_cartas = m_old.get("cartas_sinoticas") or []
            inmet_resumo = m_old.get("cartas_sinoticas_resumo") or {}
        except Exception:
            pass

    if simulate_failure:
        err_msg = "Falha simulada (--simulate-failure) para teste de resiliência do CHM"
        attempts.append({"via": "simulado", "host": "www.marinha.mil.br", "resultado": err_msg})
        return _build_degraded_payload(cached, err_msg, attempts, now_u, now_brt, inmet_cartas, inmet_resumo)

    # 1. Buscar texto oficial PARTE DOIS (Meteoromarinha) — dá análise oficial exata do CHM
    mm_data = None
    mm_bytes, mm_via, mm_err, _ = _fetch_bytes(
        CHM_METEOROMARINHA_URL,
        attempts=attempts,
        timeout=20,
        allow_proxy=allow_proxy,
        expect_png=False,
    )
    if mm_bytes:
        try:
            mm_data = parse_meteoromarinha_html(mm_bytes.decode("utf-8", errors="replace"), now_u)
        except Exception:
            mm_data = None

    # 2. Probar os ciclos 00/12 UTC mais recentes para baixar as 2 últimas cartas PNG
    found: list[dict[str, Any]] = []
    routes_used: set[str] = set()
    errors: list[str] = []

    for dt_c in _candidate_cycles_utc(now_u, count=8):
        if len(found) >= 2:
            break
        ym = dt_c.strftime("%Y-%m")
        yymmddhh = dt_c.strftime("%y%m%d%H")
        canonical = f"C{yymmddhh}.png"
        url_png = CHM_PNG_TMPL.format(ym=ym, yymmddhh=yymmddhh)

        raw_png, via, err, hdrs = _fetch_bytes(
            url_png,
            attempts=attempts,
            timeout=20,
            allow_proxy=allow_proxy,
            expect_png=True,
        )
        if raw_png:
            routes_used.add(via or "direto")
            dims = _png_dimensions(raw_png)
            found.append({
                "dt_utc": dt_c,
                "arquivo": canonical,
                "url_imagem": url_png,
                "raw": raw_png,
                "dimensoes_px": f"{dims[0]}x{dims[1]}" if dims else None,
                "tamanho_bytes": len(raw_png),
                "last_modified_http": hdrs.get("last-modified"),
                "via": via,
            })
        else:
            if err and "HTTP 404" not in err:
                errors.append(f"{canonical}: {err}")
                # Se tomou 403/bloqueio mesmo após proxy no primeiro ciclo não-404, interrompe para não martelar WAF
                if "403" in err:
                    break

    if not found:
        err_msg = "; ".join(errors[:3]) or "Nenhuma carta sinótica CHM disponível nos últimos ciclos 00/12 UTC"
        return _build_degraded_payload(cached, err_msg, attempts, now_u, now_brt, inmet_cartas, inmet_resumo)

    # Salvar apenas os 2 arquivos estáveis (atual e anterior)
    slot_names = ["carta_chm_atual.png", "carta_chm_anterior.png"]
    saved_entries: list[dict[str, Any]] = []

    # Primeiro analisar a anterior (se existir) para termos a distância anterior no cálculo de evolução
    prev_png_stats = None
    if len(found) >= 2:
        p_ant = IMG_CHM_DIR / slot_names[1]
        p_ant.write_bytes(found[1]["raw"])
        prev_png_stats = _analyze_chm_png_visual(p_ant)

    prev_dist_km = (prev_png_stats or {}).get("frente_fria_dist_rj_km") if isinstance(prev_png_stats, dict) else None

    for idx, item in enumerate(found[:2]):
        fname = slot_names[idx]
        dest = IMG_CHM_DIR / fname
        if idx == 0:
            dest.write_bytes(item["raw"])
            png_stats = _analyze_chm_png_visual(dest)
            analise = _merge_chm_analysis(item["dt_utc"], png_stats, mm_data, prev_front_dist_km=prev_dist_km)
        else:
            png_stats = prev_png_stats
            analise = _merge_chm_analysis(item["dt_utc"], png_stats, mm_data, prev_front_dist_km=None)

        dt_u: datetime = item["dt_utc"]
        dt_b = dt_u.astimezone(BRT)
        age_h = round(max(0.0, (now_u - dt_u).total_seconds() / 3600.0), 1)
        saved_entries.append({
            "ordem": idx + 1,
            "mais_recente": idx == 0,
            "fonte": "Marinha do Brasil (CHM)",
            "arquivo": item["arquivo"],
            "url_imagem": item["url_imagem"],
            "caminho_local": f"img/marinha/chm/{fname}",
            "data_carta": dt_u.strftime("%d/%m/%Y"),
            "horario_rotulo": f"{dt_u.strftime('%d/%m')} {dt_u.strftime('%H')} UTC",
            "hora_utc": f"{dt_u.strftime('%H')} UTC",
            "horario_utc": dt_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "horario_brt": dt_b.strftime("%d/%m/%Y %H:%M BRT"),
            "idade_horas": age_h,
            "desatualizada": bool(age_h > STALE_HOURS_THRESHOLD),
            "dimensoes_px": item["dimensoes_px"],
            "tamanho_bytes": item["tamanho_bytes"],
            "last_modified_http": item["last_modified_http"],
            "analise": analise,
        })

    _cleanup_extra_chm_images()

    c0 = saved_entries[0]
    c1 = saved_entries[1] if len(saved_entries) > 1 else (cached.get("carta_anterior") if isinstance(cached, dict) else None)
    rota_final = route_label_override or ("proxy" if "proxy" in routes_used else "direto")

    chm_payload: dict[str, Any] = {
        "schema_version": 1,
        "fonte": "Marinha do Brasil — Centro de Hidrografia da Marinha (CHM / SMM)",
        "credito": "Marinha do Brasil / CHM (marinha.mil.br/chm/cartassinoticas)",
        "portal_url": CHM_PORTAL_URL,
        "meteoromarinha_url": CHM_METEOROMARINHA_URL,
        "ciclos_oficiais_utc": ["00HMG (00 UTC)", "12HMG (12 UTC)"],
        "outros_produtos_portal": (
            "A página /chm/cartassinoticas publica cartas de análise de pressão ao nível do mar (00HMG e 12HMG; histórico via BNDO). "
            "A previsão 24h por área marítima e a análise textual oficial (PARTE DOIS) ficam em Meteoromarinha (/dados-do-smm-meteoromarinha/previsao-24-horas), "
            "e cartas numéricas/prognósticas em Modelagem Numérica / Previsão Meteoceanográfica."
        ),
        "status_coleta": "ok",
        "rota_usada": rota_final,
        "erro_coleta": None,
        "tentativas_coleta": attempts[-10:],
        "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
        "horario_carta_atual_utc": c0["horario_utc"],
        "horario_carta_atual_brt": c0["horario_brt"],
        "horario_carta_atual_rotulo": c0["horario_rotulo"],
        "idade_horas": c0["idade_horas"],
        "desatualizada": bool(c0["desatualizada"]),
        "carta_atual": c0,
        "carta_anterior": c1,
    }

    comparativo = build_inmet_chm_comparison(inmet_cartas, inmet_resumo, chm_payload, now_utc=now_u)
    chm_payload["comparativo_inmet_chm"] = comparativo

    CHM_JSON_PATH.write_text(json.dumps(chm_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return chm_payload, comparativo


def _build_degraded_payload(
    cached: dict[str, Any] | None,
    err_msg: str,
    attempts: list[dict[str, str]],
    now_u: datetime,
    now_brt: datetime,
    inmet_cartas: list[dict[str, Any]],
    inmet_resumo: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Preserva o último cache válido do CHM em modo degraded_cache sem quebrar nada."""
    if isinstance(cached, dict) and cached.get("carta_atual"):
        out = dict(cached)
        c0 = dict(out["carta_atual"])
        # Recalcular idade da carta em cache
        age_h = c0.get("idade_horas")
        if c0.get("horario_utc"):
            try:
                dt_c0 = datetime.fromisoformat(str(c0["horario_utc"]).replace("Z", "+00:00"))
                age_h = round(max(0.0, (now_u - dt_c0).total_seconds() / 3600.0), 1)
            except Exception:
                pass
        c0["idade_horas"] = age_h
        c0["desatualizada"] = True
        out["carta_atual"] = c0
        out["status_coleta"] = "degraded_cache"
        out["rota_usada"] = "cache"
        out["erro_coleta"] = err_msg
        out["tentativas_coleta"] = attempts[-10:]
        out["atualizado_em_utc"] = now_u.strftime("%Y-%m-%dT%H:%M:%SZ")
        out["atualizado_em_brt"] = now_brt.strftime("%d/%m/%Y %H:%M BRT")
        out["idade_horas"] = age_h
        out["desatualizada"] = True
    else:
        out = {
            "schema_version": 1,
            "fonte": "Marinha do Brasil — Centro de Hidrografia da Marinha (CHM / SMM)",
            "credito": "Marinha do Brasil / CHM (marinha.mil.br/chm/cartassinoticas)",
            "portal_url": CHM_PORTAL_URL,
            "meteoromarinha_url": CHM_METEOROMARINHA_URL,
            "ciclos_oficiais_utc": ["00HMG (00 UTC)", "12HMG (12 UTC)"],
            "status_coleta": "error",
            "rota_usada": "nenhuma",
            "erro_coleta": err_msg,
            "tentativas_coleta": attempts[-10:],
            "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
            "horario_carta_atual_utc": None,
            "horario_carta_atual_brt": None,
            "horario_carta_atual_rotulo": None,
            "idade_horas": None,
            "desatualizada": True,
            "carta_atual": None,
            "carta_anterior": None,
        }

    comparativo = build_inmet_chm_comparison(inmet_cartas, inmet_resumo, out, now_utc=now_u)
    out["comparativo_inmet_chm"] = comparativo
    CHM_JSON_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    return out, comparativo


def merge_into_marinha_json(chm_payload: dict[str, Any], comparativo: dict[str, Any]) -> bool:
    """
    Mescla cartas_sinoticas_chm e comparativo_sinotico_inmet_chm em data/marinha_avisos.json
    SEM alterar cartas_sinoticas nem cartas_sinoticas_resumo (INMET intacto).
    """
    if not MARINHA_JSON_PATH.exists():
        return False
    try:
        data = json.loads(MARINHA_JSON_PATH.read_text(encoding="utf-8"))
        # Recalcular comparativo com o conteúdo atual de marinha_avisos.json
        comp_fresh = build_inmet_chm_comparison(
            data.get("cartas_sinoticas") or [],
            data.get("cartas_sinoticas_resumo") or {},
            chm_payload,
        )
        chm_payload_copy = dict(chm_payload)
        chm_payload_copy["comparativo_inmet_chm"] = comp_fresh
        data["cartas_sinoticas_chm"] = chm_payload_copy
        data["comparativo_sinotico_inmet_chm"] = comp_fresh
        MARINHA_JSON_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        return True
    except Exception as exc:
        print(f"[CHM CARTA] Aviso ao mesclar em marinha_avisos.json: {exc}")
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor e comparador de Cartas Sinóticas do CHM (Marinha)")
    parser.add_argument("--update-marinha-json", action="store_true", help="Mescla resultado em data/marinha_avisos.json")
    parser.add_argument("--no-proxy", action="store_true", help="Não usar INEA_PROXY_URL (coleta direta)")
    parser.add_argument("--route", type=str, default=None, help="Rótulo explícito de rota (ex: tarefa_local)")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha do CHM para testar degraded_cache")
    args = parser.parse_args()

    chm_payload, comparativo = fetch_and_analyze_chm_cartas(
        allow_proxy=not args.no_proxy,
        route_label_override=args.route,
        simulate_failure=args.simulate_failure,
    )
    if args.update_marinha_json:
        merge_into_marinha_json(chm_payload, comparativo)

    st = chm_payload.get("status_coleta")
    rota = chm_payload.get("rota_usada")
    hor = chm_payload.get("horario_carta_atual_rotulo")
    idade = chm_payload.get("idade_horas")
    ant = (chm_payload.get("carta_anterior") or {}).get("horario_rotulo")
    conc = comparativo.get("rotulo_concordancia")
    if st == "ok":
        print(f"[CHM CARTA] OK via {rota} | atual={hor} (idade={idade}h) | anterior={ant} | comparativo={conc}")
    else:
        print(f"[CHM CARTA] {st} (rota={rota}): {chm_payload.get('erro_coleta')} | cache={hor}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
