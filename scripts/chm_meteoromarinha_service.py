#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Coletor e Analisador Oficial do Boletim Meteoromarinha 24h / 48h do CHM (Marinha do Brasil)
============================================================================================
Fonte oficial:
  https://www.marinha.mil.br/chm/dados-do-smm-meteoromarinha/previsao-24-horas

Regras operacionais:
  - Extrai o boletim vigente completo (PARTE DOIS análise sinótica + PARTE TRÊS 24h e 48h),
    datas/horários de emissão e validade em UTC e BRT, texto integral da Área Delta e de
    todas as demais áreas (Alfa, Bravo, Charlie, Echo, Foxtrot, Golf, Hotel, Sul/Norte Oceânica).
  - Extrai campos estruturados da Área Delta SEM inventar o que não estiver escrito; mantém
    a força Beaufort original separada da conversão explícita para nós e km/h.
  - Cruza a Área Delta com Avisos de Mau Tempo do CHM, VIME/boletim (vento/rajadas) e
    condições do mar/Open-Meteo Marine, destacando divergências com peso oficial à Marinha
    para navegação e pesca.
  - Guarda apenas o boletim vigente e, no máximo, o anterior para comparação (sem inflar git).
  - Em caso de falha, preserva o último cache bom marcado como degraded_cache/desatualizado,
    sem quebrar avisos, cartas ou sincronização.
"""

from __future__ import annotations

import argparse
import json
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
OUT_JSON_PATH = DATA_DIR / "chm_meteoromarinha.json"
MARINHA_JSON_PATH = DATA_DIR / "marinha_avisos.json"
ORLA_JSON_PATH = DATA_DIR / "orla_condicoes.json"
OM_MARINE_PATH = DATA_DIR / "open_meteo_marine_cache.json"
VIME_JSON_PATH = DATA_DIR / "inmet_vime.json"
BOLETIM_META_PATH = DATA_DIR / "boletim_metadata.json"

METEOROMARINHA_URL = "https://www.marinha.mil.br/chm/dados-do-smm-meteoromarinha/previsao-24-horas"
CHM_REFERER_OK = "https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo"

BRT = timezone(timedelta(hours=-3))

# Tabela padrão OMM / Escala Beaufort: força -> (nós_min, nós_max, kmh_min, kmh_max, descricao)
BEAUFORT_OMM: dict[int, tuple[int, int, int, int, str]] = {
    0: (0, 0, 0, 1, "Calmaria"),
    1: (1, 3, 1, 5, "Aragem"),
    2: (4, 6, 6, 11, "Brisa leve"),
    3: (7, 10, 12, 19, "Brisa fraca"),
    4: (11, 16, 20, 28, "Brisa moderada"),
    5: (17, 21, 29, 38, "Brisa forte"),
    6: (22, 27, 39, 49, "Vento fresco"),
    7: (28, 33, 50, 61, "Vento forte"),
    8: (34, 40, 62, 74, "Ventania"),
    9: (41, 47, 75, 88, "Ventania forte"),
    10: (48, 55, 89, 102, "Tempestade"),
    11: (56, 63, 103, 117, "Tempestade violenta"),
    12: (64, 80, 118, 150, "Furacão"),
}


def _beaufort_conversion(b_min: int | None, b_max: int | None) -> dict[str, Any] | None:
    if b_min is None:
        return None
    hi = b_max if b_max is not None else b_min
    lo_entry = BEAUFORT_OMM.get(max(0, min(12, b_min)))
    hi_entry = BEAUFORT_OMM.get(max(0, min(12, hi)))
    if not lo_entry or not hi_entry:
        return None
    return {
        "escala_original": f"Força {b_min}" if b_min == hi else f"Força {b_min}/{hi} Beaufort",
        "nos_min": lo_entry[0],
        "nos_max": hi_entry[1],
        "nos_texto": f"{lo_entry[0]}–{hi_entry[1]} nós",
        "kmh_min": lo_entry[2],
        "kmh_max": hi_entry[3],
        "kmh_texto": f"{lo_entry[2]}–{hi_entry[3]} km/h",
        "classificacao_omm": hi_entry[4] if b_min == hi else f"{lo_entry[4]} a {hi_entry[4].lower()}",
        "nota_conversao": "Conversão explícita pela escala Beaufort padrão OMM (o boletim CHM publica em Força Beaufort).",
    }


def _douglas_sea_state(h_min: float | None, h_max: float | None) -> str | None:
    ref = h_max if h_max is not None else h_min
    if ref is None:
        return None
    if ref <= 0.1:
        return "Calmo (Douglas 0–1)"
    if ref <= 0.5:
        return "Chão / Pouco ondulado (Douglas 2)"
    if ref <= 1.25:
        return "Pequena vaga / Levemente agitado (Douglas 3)"
    if ref <= 2.5:
        return "Moderado (Douglas 4)"
    if ref <= 4.0:
        return "Grosso / Agitado (Douglas 5)"
    if ref <= 6.0:
        return "Muito grosso (Douglas 6)"
    return "Alto / Muito agitado (Douglas 7+)"


def _resolve_ddhhmm_utc(ddhhmm: str, ref_utc: datetime) -> datetime | None:
    if not ddhhmm or len(ddhhmm) != 6 or not ddhhmm.isdigit():
        return None
    dd = int(ddhhmm[0:2])
    hh = int(ddhhmm[2:4])
    mm = int(ddhhmm[4:6])
    best_dt = None
    best_diff = None
    for delta_d in range(-5, 6):
        cand = ref_utc + timedelta(days=delta_d)
        if cand.day == dd:
            try:
                dt = cand.replace(hour=hh, minute=mm, second=0, microsecond=0)
            except ValueError:
                continue
            diff = abs((dt - ref_utc).total_seconds())
            if best_diff is None or diff < best_diff:
                best_diff = diff
                best_dt = dt
    return best_dt


def _build_proxy_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


def _fetch_html(
    url: str,
    attempts: list[dict[str, str]],
    allow_proxy: bool = True,
    timeout: int = 20,
) -> tuple[str | None, str | None, str | None]:
    host = urllib.parse.urlparse(url).netloc
    ctx = ssl.create_default_context()
    hdrs = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
        "Referer": CHM_REFERER_OK,
        "Cache-Control": "no-cache",
    }

    last_err = None
    try:
        req = urllib.request.Request(url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            html = resp.read().decode("utf-8", errors="replace")
            if "PARTE TR" not in html.upper() and "ÁREA DELTA" not in html.upper():
                raise ValueError("HTML retornado sem conteúdo Meteoromarinha")
            attempts.append({"via": "direto", "host": host, "resultado": "ok"})
            return html, "direto", None
    except urllib.error.HTTPError as he:
        cf = he.headers.get("Cf-Mitigated", "") if he.headers else ""
        last_err = f"HTTP {he.code}" + (f" ({cf})" if cf else "")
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
            if "PARTE TR" not in html.upper() and "ÁREA DELTA" not in html.upper():
                raise ValueError("HTML via proxy sem conteúdo Meteoromarinha")
            attempts.append({"via": "proxy", "host": host, "resultado": "ok"})
            return html, "proxy", None
    except urllib.error.HTTPError as he:
        detail = f"HTTP {he.code}"
        last_err = f"direto={last_err}; proxy={detail}"
        attempts.append({"via": "proxy", "host": host, "resultado": detail})
    except Exception as exc:
        detail = str(exc)[:140]
        last_err = f"direto={last_err}; proxy={detail}"
        attempts.append({"via": "proxy", "host": host, "resultado": detail})

    return None, None, last_err


def _parse_area_structured(
    raw_text: str,
    json_fields: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Extrai campos estruturados do texto oficial da Área Delta (ou outra área)
    SEM inventar valores ausentes no texto.
    """
    txt = " ".join((raw_text or "").split()).strip()
    tu = txt.upper()

    # 1. Vento (direção, força Beaufort, rajadas, tendência de giro)
    vento_dir = None
    b_min = None
    b_max = None
    raj_min = None
    raj_max = None
    vento_trecho = None
    tendencias: list[str] = []

    m_v = re.search(r"VENTO\s+(.+?)(?:\.(?:\s|$)|$)", tu)
    if m_v:
        vento_trecho = m_v.group(1).strip()
        m_dir = re.match(r"([NSEW]{1,2}(?:/[NSEW]{1,2})?)", vento_trecho)
        if m_dir:
            vento_dir = m_dir.group(1)
        m_bf = re.search(r"(?:^|\s|,)(\d{1,2})(?:/(\d{1,2}))?(?:\s|$|,|A|C|R|P)", vento_trecho)
        if m_bf:
            b_min = int(m_bf.group(1))
            b_max = int(m_bf.group(2)) if m_bf.group(2) else b_min
        m_raj = re.search(r"RAJADAS?\s+(?:DE\s+)?(\d{1,2})(?:/(\d{1,2}))?", vento_trecho)
        if m_raj:
            raj_min = int(m_raj.group(1))
            raj_max = int(m_raj.group(2)) if m_raj.group(2) else raj_min
        m_rond = re.search(r"(RONDANDO\s+PARA\s+[^,;]+|PASSANDO\s+(?:A\s+)?[^,;]+)", vento_trecho)
        if m_rond:
            tendencias.append(f"Vento: {m_rond.group(1).lower()}")

    # 2. Ondas (direção, altura mínima/máxima em metros, tendência)
    ondas_dir = None
    onda_min = None
    onda_max = None
    ondas_trecho = None

    m_o = re.search(r"ONDAS\s+(?:DE\s+)?(.+?)(?:\.(?:\s|$)|$)", tu)
    if m_o:
        ondas_trecho = m_o.group(1).strip()
        m_od = re.match(r"([NSEW]{1,2}(?:/[NSEW]{1,2})?)", ondas_trecho)
        if m_od:
            ondas_dir = m_od.group(1)
        m_oh = re.search(r"(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)", ondas_trecho)
        if m_oh:
            onda_min = float(m_oh.group(1))
            onda_max = float(m_oh.group(2))
        else:
            m_oh1 = re.search(r"\b(\d+\.\d+)\b", ondas_trecho)
            if m_oh1:
                onda_min = float(m_oh1.group(1))
                onda_max = onda_min
        m_op = re.search(r"(PASSANDO\s+[^,;]+)", ondas_trecho)
        if m_op:
            tendencias.append(f"Ondas: {m_op.group(1).lower()}")

    # 3. Visibilidade (somente se escrita no texto; registra separado o campo JSON oficial do CHM)
    vis_texto = None
    m_vis = re.search(r"VISIBILIDADE\s+(.+?)(?:\.(?:\s|$)|$)", tu)
    if m_vis:
        vis_texto = m_vis.group(1).strip().capitalize()

    vis_json_chm = None
    if isinstance(json_fields, dict) and json_fields.get("visibilidade"):
        v_raw = str(json_fields["visibilidade"]).strip().rstrip(".")
        if v_raw and v_raw.upper() != "NIL":
            vis_json_chm = v_raw.capitalize()

    # 4. Tempo presente/previsto (chuva, pancadas, trovoadas, névoa/nevoeiro) — somente se presente no texto
    tempo_trechos = []
    for sent in [s.strip() for s in re.split(r"\.(?:\s+|$)", txt) if s.strip()]:
        su = sent.upper()
        if su.startswith("VENTO ") or su.startswith("ONDAS ") or su.startswith("VISIBILIDADE "):
            continue
        if any(k in su for k in ("CHUVA", "PANCADA", "TROVOADA", "NÉVOA", "NEVOA", "NEVOEIRO", "AGUACEIRO", "TEMPO", "ISOLAD")):
            tempo_trechos.append(sent)
    tempo_texto = ". ".join(tempo_trechos) if tempo_trechos else None
    chuva_json_chm = None
    if isinstance(json_fields, dict) and json_fields.get("chuva"):
        c_raw = str(json_fields["chuva"]).strip().rstrip(".")
        chuva_json_chm = c_raw

    return {
        "texto_integral": txt,
        "vento": {
            "texto_boletim": vento_trecho,
            "direcao": vento_dir,
            "forca_beaufort_min": b_min,
            "forca_beaufort_max": b_max,
            "forca_beaufort_texto": (
                f"Força {b_min}" if (b_min is not None and b_min == b_max)
                else (f"Força {b_min}/{b_max} Beaufort" if b_min is not None else None)
            ),
            "conversao_explicita": _beaufort_conversion(b_min, b_max),
            "rajadas_beaufort_min": raj_min,
            "rajadas_beaufort_max": raj_max,
            "rajadas_beaufort_texto": (
                f"Rajadas Força {raj_min}" if (raj_min is not None and raj_min == raj_max)
                else (f"Rajadas Força {raj_min}/{raj_max} Beaufort" if raj_min is not None else None)
            ),
            "rajadas_conversao_explicita": _beaufort_conversion(raj_min, raj_max),
        },
        "mar_ondas": {
            "texto_boletim": ondas_trecho,
            "direcao": ondas_dir,
            "altura_min_m": onda_min,
            "altura_max_m": onda_max,
            "altura_texto": (
                f"{onda_min:.1f} a {onda_max:.1f} m" if (onda_min is not None and onda_max is not None)
                else None
            ),
            "estado_mar_estimado_douglas": _douglas_sea_state(onda_min, onda_max),
        },
        "visibilidade": {
            "escrita_no_texto_boletim": vis_texto,
            "campo_oficial_mapa_chm": vis_json_chm,
        },
        "tempo_previsto": {
            "escrito_no_texto_boletim": tempo_texto,
            "campo_oficial_mapa_chm": chuva_json_chm,
            "sem_fenomeno_adverso_destacado": bool(
                tempo_texto is None and (not chuva_json_chm or chuva_json_chm.upper() == "NIL")
            ),
        },
        "tendencia": "; ".join(tendencias) if tendencias else None,
    }


def _parse_meteoromarinha_bulletin(html: str, now_utc: datetime) -> dict[str, Any]:
    """Faz o parsing completo da página Meteoromarinha 24h/48h do CHM."""
    # 1. Data/hora de atualização publicada na página (BRT)
    emissao_utc_dt = None
    emissao_brt_str = None
    m_upd = re.search(r"Atualizado\s+em\s+(\d{2}/\d{2}/\d{4})\s*-\s*(\d{2}:\d{2})", html, re.I)
    if m_upd:
        try:
            dt_brt = datetime.strptime(f"{m_upd.group(1)} {m_upd.group(2)}", "%d/%m/%Y %H:%M").replace(tzinfo=BRT)
            emissao_utc_dt = dt_brt.astimezone(timezone.utc)
            emissao_brt_str = dt_brt.strftime("%d/%m/%Y %H:%M BRT")
        except Exception:
            pass

    # 2. JSON embutido oficialmente pelo CHM (pt -> A, B, C, D, ...)
    embedded_pt: dict[str, Any] = {}
    for sc in re.findall(r"<script[^>]*>(.*?)</script>", html, re.S | re.I):
        if '"DELTA"' in sc and '"h48"' in sc:
            try:
                obj = json.loads(sc.strip())
                if isinstance(obj.get("pt"), dict):
                    embedded_pt = obj["pt"]
                    break
            except Exception:
                pass

    # 3. Texto limpo do boletim em português (PARTE DOIS + PARTE TRÊS 24h e 48h)
    no_sc = re.sub(r"<script[^>]*>.*?</script>", " ", html, flags=re.S | re.I)
    no_sc = re.sub(r"<style[^>]*>.*?</style>", " ", no_sc, flags=re.S | re.I)
    txt = re.sub(r"<[^>]+>", "\n", no_sc)
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in txt.splitlines() if ln.strip()]
    joined = "\n".join(lines)

    # Recortar apenas a seção em português (antes de PART ONE -)
    pt_end = joined.find("PART ONE -")
    pt_block = joined[:pt_end] if pt_end > 0 else joined

    # PARTE DOIS — Análise sinótica
    parte_dois_codigo = None
    parte_dois_utc = None
    parte_dois_brt = None
    parte_dois_texto = None
    m_p2 = re.search(
        r"PARTE\s+DOIS\s*[-–—]\s*AN[ÁA]LISE\s+DO\s+TEMPO\s+EM\s+(\d{6})\s*(.*?)\s*PARTE\s+TR[ÊE]S",
        pt_block,
        re.I | re.S,
    )
    if m_p2:
        parte_dois_codigo = m_p2.group(1)
        parte_dois_texto = " ".join(m_p2.group(2).split()).strip()
        dt_p2 = _resolve_ddhhmm_utc(parte_dois_codigo, now_utc)
        if dt_p2:
            parte_dois_utc = dt_p2.strftime("%Y-%m-%dT%H:%M:%SZ")
            parte_dois_brt = dt_p2.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")

    # Validade 24h e 48h
    val24_ini_dt = val24_fim_dt = None
    val48_ini_dt = val48_fim_dt = None
    val24_raw = val48_raw = None

    m_v24 = re.search(
        r"PARTE\s+TR[ÊE]S\s*[-–—]\s*PREVIS[ÃA]O\s+DO\s+TEMPO\s+V[ÁA]LIDA\s+DE\s+(\d{6})\s+AT[ÉE]\s+(\d{6})(.*?)(?=PREVIS[ÃA]O\s+DO\s+TEMPO\s+V[ÁA]LIDA\s+DE\s+\d{6}|$)",
        pt_block,
        re.I | re.S,
    )
    block_24 = ""
    if m_v24:
        val24_raw = f"{m_v24.group(1)}Z até {m_v24.group(2)}Z"
        val24_ini_dt = _resolve_ddhhmm_utc(m_v24.group(1), now_utc)
        val24_fim_dt = _resolve_ddhhmm_utc(m_v24.group(2), now_utc)
        block_24 = m_v24.group(3).strip()

    m_v48 = re.search(
        r"(?<!PARTE TRÊS - )PREVIS[ÃA]O\s+DO\s+TEMPO\s+V[ÁA]LIDA\s+DE\s+(\d{6})\s+AT[ÉE]\s+(\d{6})(.*)",
        pt_block[m_v24.end(2):] if m_v24 else pt_block,
        re.I | re.S,
    )
    block_48 = ""
    if m_v48:
        val48_raw = f"{m_v48.group(1)}Z até {m_v48.group(2)}Z"
        val48_ini_dt = _resolve_ddhhmm_utc(m_v48.group(1), now_utc)
        val48_fim_dt = _resolve_ddhhmm_utc(m_v48.group(2), now_utc)
        block_48 = m_v48.group(3).strip()

    def _extract_areas_from_block(blk: str) -> dict[str, str]:
        area_headers = [
            ("ALFA", r"[ÁA]REA\s+ALFA\s*\([^)]*\)"),
            ("BRAVO", r"[ÁA]REA\s+BRAVO\s*\([^)]*\)"),
            ("CHARLIE", r"[ÁA]REA\s+CHARLIE\s*\([^)]*\)"),
            ("DELTA", r"[ÁA]REA\s+DELTA\s*\([^)]*\)"),
            ("ECHO", r"[ÁA]REA\s+ECHO\s*\([^)]*\)"),
            ("FOXTROT", r"[ÁA]REA\s+FOXTROT\s*\([^)]*\)"),
            ("GOLF", r"[ÁA]REA\s+GOLF\s*\([^)]*\)"),
            ("HOTEL", r"[ÁA]REA\s+HOTEL\s*\([^)]*\)"),
            ("SUL_OCEANICA", r"[ÁA]REA\s+SUL\s+OCE[ÂA]NICA"),
            ("NORTE_OCEANICA", r"[ÁA]REA\s+NORTE\s+OCE[ÂA]NICA"),
        ]
        found_pos = []
        for key, pat in area_headers:
            m = re.search(pat, blk, re.I)
            if m:
                found_pos.append((m.start(), m.end(), key))
        found_pos.sort(key=lambda x: x[0])
        out: dict[str, str] = {}
        for i, (_, end_i, key) in enumerate(found_pos):
            next_start = found_pos[i + 1][0] if i + 1 < len(found_pos) else len(blk)
            out[key] = " ".join(blk[end_i:next_start].split()).strip()
        return out

    areas_24 = _extract_areas_from_block(block_24)
    areas_48 = _extract_areas_from_block(block_48)

    delta_txt_24 = areas_24.get("DELTA") or ""
    delta_txt_48 = areas_48.get("DELTA") or ""
    delta_json = embedded_pt.get("D") if isinstance(embedded_pt.get("D"), dict) else None
    delta_json_48 = delta_json.get("h48") if isinstance(delta_json, dict) else None

    delta_24_struct = _parse_area_structured(delta_txt_24, delta_json)
    delta_48_struct = _parse_area_structured(delta_txt_48, delta_json_48) if delta_txt_48 else None

    # Se não houver data de atualização na página, usa análise PARTE DOIS como emissão aproximada
    if emissao_utc_dt is None and parte_dois_utc:
        emissao_utc_dt = datetime.fromisoformat(parte_dois_utc.replace("Z", "+00:00"))
        emissao_brt_str = emissao_utc_dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")

    idade_h = (
        round(max(0.0, (now_utc - emissao_utc_dt).total_seconds() / 3600.0), 1)
        if emissao_utc_dt
        else None
    )
    vencido = bool(val24_fim_dt is not None and now_utc > val24_fim_dt)

    return {
        "emissao_utc": emissao_utc_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if emissao_utc_dt else None,
        "emissao_brt": emissao_brt_str,
        "idade_horas": idade_h,
        "validade_24h": {
            "codigo_utc": val24_raw,
            "inicio_utc": val24_ini_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if val24_ini_dt else None,
            "fim_utc": val24_fim_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if val24_fim_dt else None,
            "inicio_brt": val24_ini_dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT") if val24_ini_dt else None,
            "fim_brt": val24_fim_dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT") if val24_fim_dt else None,
        },
        "validade_48h": {
            "codigo_utc": val48_raw,
            "inicio_utc": val48_ini_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if val48_ini_dt else None,
            "fim_utc": val48_fim_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if val48_fim_dt else None,
            "inicio_brt": val48_ini_dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT") if val48_ini_dt else None,
            "fim_brt": val48_fim_dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT") if val48_fim_dt else None,
        } if val48_raw else None,
        "vencido": vencido,
        "parte_dois_sinotica": {
            "codigo_utc": parte_dois_codigo,
            "referencia_utc": parte_dois_utc,
            "referencia_brt": parte_dois_brt,
            "texto": parte_dois_texto,
        },
        "area_delta": {
            "nome_oficial": "ÁREA DELTA (De Arraial do Cabo até Caravelas — inclui Farol de São Tomé e Rio das Ostras)",
            "previsao_24h": delta_24_struct,
            "previsao_48h": delta_48_struct,
        },
        "outras_areas_24h": {k: v for k, v in areas_24.items() if k != "DELTA"},
        "outras_areas_48h": {k: v for k, v in areas_48.items() if k != "DELTA"},
    }


def _build_cross_check_delta(boletim: dict[str, Any], desatualizado: bool) -> dict[str, Any]:
    """
    Cruza a previsão da Área Delta do CHM com Avisos de Mau Tempo do CHM,
    vento/rajadas do VIME/boletim e altura de onda do Open-Meteo Marine / Orla.
    """
    if desatualizado or boletim.get("vencido"):
        return {
            "comparacao_atual_valida": False,
            "status": "boletim_desatualizado_ou_vencido",
            "rotulo": "Boletim CHM vencido/em cache — sem cruzamento atual",
            "divergencias": [],
            "resumo": (
                "O boletim Meteoromarinha 24h está vencido ou em cache após falha de coleta; "
                "não está sendo utilizado como referência atual para navegação ou cruzamento."
            ),
        }

    d24 = ((boletim.get("area_delta") or {}).get("previsao_24h") or {})
    v_info = d24.get("vento") or {}
    m_info = d24.get("mar_ondas") or {}
    v_conv = v_info.get("conversao_explicita") or {}
    chm_kmh_max = v_conv.get("kmh_max")
    chm_wave_max = m_info.get("altura_max_m")

    # 1. Avisos de Mau Tempo vigentes na Área Delta
    avisos_delta_ativos = 0
    if MARINHA_JSON_PATH.exists():
        try:
            m_data = json.loads(MARINHA_JSON_PATH.read_text(encoding="utf-8"))
            avisos_delta_ativos = len(m_data.get("avisos_ativos") or [])
        except Exception:
            pass

    # 2. Vento/rajadas previstos hoje/amanhã no VIME / boletim
    modelo_vento_kmh = None
    modelo_rajada_kmh = None
    if VIME_JSON_PATH.exists():
        try:
            vm = json.loads(VIME_JSON_PATH.read_text(encoding="utf-8"))
            dias_v = vm.get("dias") or {}
            today_iso = datetime.now(BRT).strftime("%Y-%m-%d")
            d_v = dias_v.get(today_iso) or (next(iter(dias_v.values())) if dias_v else None)
            if isinstance(d_v, dict):
                modelo_vento_kmh = d_v.get("vento_max_kmh")
                modelo_rajada_kmh = d_v.get("rajada_max_kmh")
        except Exception:
            pass
    if modelo_vento_kmh is None and BOLETIM_META_PATH.exists():
        try:
            bm = json.loads(BOLETIM_META_PATH.read_text(encoding="utf-8"))
            dias = bm.get("dias_resumo") or []
            if dias:
                modelo_vento_kmh = dias[0].get("vento_max") or dias[0].get("vento_vel")
                modelo_rajada_kmh = dias[0].get("rajada_max")
        except Exception:
            pass

    # 3. Altura de onda Open-Meteo Marine nas próximas 24h
    om_wave_max = None
    om_wave_min = None
    if OM_MARINE_PATH.exists():
        try:
            om = (json.loads(OM_MARINE_PATH.read_text(encoding="utf-8")).get("payload") or {}).get("hourly") or {}
            wh = [float(x) for x in (om.get("wave_height") or [])[:24] if x is not None]
            if wh:
                om_wave_min = round(min(wh), 2)
                om_wave_max = round(max(wh), 2)
        except Exception:
            pass

    divergencias: list[str] = []
    if chm_wave_max is not None and om_wave_max is not None:
        diff_w = round(chm_wave_max - om_wave_max, 2)
        if abs(diff_w) >= 0.5:
            quem = "CHM indica mar mais agitado" if diff_w > 0 else "Open-Meteo Marine indica onda mais alta"
            divergencias.append(
                f"Ondas 24h: {quem} (CHM Área Delta até {chm_wave_max:.1f} m × Open-Meteo Marine {om_wave_min:.1f}–{om_wave_max:.1f} m)."
            )

    if chm_kmh_max is not None and modelo_vento_kmh is not None:
        diff_v = round(float(chm_kmh_max) - float(modelo_vento_kmh), 1)
        if abs(diff_v) >= 12.0:
            quem = "CHM prevê vento mais forte no mar" if diff_v > 0 else "Modelos em terra/costa preveem vento maior"
            divergencias.append(
                f"Vento 24h: {quem} (CHM {v_info.get('forca_beaufort_texto')} ≈ até {chm_kmh_max} km/h × Boletim/VIME ~{round(float(modelo_vento_kmh))} km/h)."
            )

    if avisos_delta_ativos > 0:
        divergencias.append(f"Atenção: há {avisos_delta_ativos} aviso(s) de mau tempo ativo(s) do CHM para a Área Delta.")

    if divergencias:
        status = "diverge"
        rotulo = "Divergência / Atenção no mar (prioridade ao CHM)"
        resumo = (
            " ".join(divergencias)
            + " Para navegação e pesca na Área Delta, dê peso prioritário ao boletim oficial da Marinha (CHM)."
        )
    else:
        status = "converge"
        rotulo = "Converge com avisos CHM e modelos"
        onda_cmp = (
            f"ondas em sintonia (CHM {m_info.get('altura_texto')} × Open-Meteo {om_wave_min:.1f}–{om_wave_max:.1f} m)"
            if (m_info.get("altura_texto") and om_wave_max is not None)
            else f"ondas previstas em {m_info.get('altura_texto') or 'faixa regular'}"
        )
        resumo = (
            f"O boletim Meteoromarinha 24h da Área Delta converge com os modelos e com a ausência de avisos de mau tempo ativos no CHM: "
            f"{onda_cmp} e vento {v_info.get('direcao') or ''} {v_info.get('forca_beaufort_texto') or ''} "
            f"({v_conv.get('nos_texto') or '--'} / {v_conv.get('kmh_texto') or '--'} na escala Beaufort OMM)."
        )

    return {
        "comparacao_atual_valida": True,
        "status": status,
        "rotulo": rotulo,
        "referencias": {
            "avisos_delta_ativos": avisos_delta_ativos,
            "open_meteo_onda_24h_min_m": om_wave_min,
            "open_meteo_onda_24h_max_m": om_wave_max,
            "boletim_vento_max_kmh": modelo_vento_kmh,
            "boletim_rajada_max_kmh": modelo_rajada_kmh,
        },
        "divergencias": divergencias,
        "resumo": resumo,
    }


def _load_existing_cache() -> dict[str, Any] | None:
    if OUT_JSON_PATH.exists():
        try:
            return json.loads(OUT_JSON_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return None


def fetch_chm_meteoromarinha(
    now_utc: datetime | None = None,
    allow_proxy: bool = True,
    route_label_override: str | None = None,
    simulate_failure: bool = False,
) -> dict[str, Any]:
    now_u = now_utc or datetime.now(timezone.utc)
    now_brt = now_u.astimezone(BRT)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    cached = _load_existing_cache()
    attempts: list[dict[str, str]] = []

    if simulate_failure:
        err_msg = "Falha simulada (--simulate-failure) para teste de resiliência do Meteoromarinha 24h"
        attempts.append({"via": "simulado", "host": "www.marinha.mil.br", "resultado": err_msg})
        return _build_degraded(cached, err_msg, attempts, now_u, now_brt)

    html, via, err = _fetch_html(METEOROMARINHA_URL, attempts=attempts, allow_proxy=allow_proxy)
    if not html:
        return _build_degraded(cached, err or "Falha ao coletar Meteoromarinha 24h", attempts, now_u, now_brt)

    boletim_novo = _parse_meteoromarinha_bulletin(html, now_u)
    boletim_anterior = None
    if isinstance(cached, dict) and isinstance(cached.get("boletim_atual"), dict):
        prev_cur = cached["boletim_atual"]
        prev_val = ((prev_cur.get("validade_24h") or {}).get("codigo_utc") or "")
        new_val = ((boletim_novo.get("validade_24h") or {}).get("codigo_utc") or "")
        if prev_val and new_val and prev_val != new_val:
            boletim_anterior = prev_cur
        elif isinstance(cached.get("boletim_anterior"), dict):
            boletim_anterior = cached["boletim_anterior"]

    vencido = bool(boletim_novo.get("vencido"))
    rota_final = route_label_override or (via or "direto")
    cruzamento = _build_cross_check_delta(boletim_novo, desatualizado=vencido)

    payload: dict[str, Any] = {
        "schema_version": 1,
        "fonte": "Marinha do Brasil — CHM / SMM (Meteoromarinha 24h/48h — METAREA V)",
        "credito": "Marinha do Brasil / CHM (marinha.mil.br/chm/dados-do-smm-meteoromarinha/previsao-24-horas)",
        "portal_url": METEOROMARINHA_URL,
        "horarios_publicacao_habituais": "2 ciclos diários após as análises sinóticas de 00 UTC e 12 UTC (validades 00Z–00Z e 12Z–12Z)",
        "status_coleta": "ok",
        "rota_usada": rota_final,
        "erro_coleta": None,
        "tentativas_coleta": attempts[-6:],
        "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
        "emissao_utc": boletim_novo.get("emissao_utc"),
        "emissao_brt": boletim_novo.get("emissao_brt"),
        "validade_24h_inicio_utc": (boletim_novo.get("validade_24h") or {}).get("inicio_utc"),
        "validade_24h_fim_utc": (boletim_novo.get("validade_24h") or {}).get("fim_utc"),
        "validade_24h_inicio_brt": (boletim_novo.get("validade_24h") or {}).get("inicio_brt"),
        "validade_24h_fim_brt": (boletim_novo.get("validade_24h") or {}).get("fim_brt"),
        "idade_horas": boletim_novo.get("idade_horas"),
        "vencido": vencido,
        "desatualizado": vencido,
        "boletim_atual": boletim_novo,
        "boletim_anterior": boletim_anterior,
        "cruzamento_area_delta": cruzamento,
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
    if isinstance(cached, dict) and isinstance(cached.get("boletim_atual"), dict):
        out = dict(cached)
        b_cur = dict(out["boletim_atual"])
        fim_iso = (b_cur.get("validade_24h") or {}).get("fim_utc")
        venc = True
        if fim_iso:
            try:
                venc = now_u > datetime.fromisoformat(fim_iso.replace("Z", "+00:00"))
            except Exception:
                venc = True
        b_cur["vencido"] = venc
        out["boletim_atual"] = b_cur
        out["status_coleta"] = "degraded_cache"
        out["rota_usada"] = "cache"
        out["erro_coleta"] = err_msg
        out["tentativas_coleta"] = attempts[-6:]
        out["atualizado_em_utc"] = now_u.strftime("%Y-%m-%dT%H:%M:%SZ")
        out["atualizado_em_brt"] = now_brt.strftime("%d/%m/%Y %H:%M BRT")
        out["vencido"] = venc
        out["desatualizado"] = True
        out["cruzamento_area_delta"] = _build_cross_check_delta(b_cur, desatualizado=True)
    else:
        out = {
            "schema_version": 1,
            "fonte": "Marinha do Brasil — CHM / SMM (Meteoromarinha 24h/48h — METAREA V)",
            "credito": "Marinha do Brasil / CHM (marinha.mil.br/chm/dados-do-smm-meteoromarinha/previsao-24-horas)",
            "portal_url": METEOROMARINHA_URL,
            "status_coleta": "error",
            "rota_usada": "nenhuma",
            "erro_coleta": err_msg,
            "tentativas_coleta": attempts[-6:],
            "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
            "vencido": True,
            "desatualizado": True,
            "boletim_atual": None,
            "boletim_anterior": None,
            "cruzamento_area_delta": {
                "comparacao_atual_valida": False,
                "status": "erro_coleta",
                "rotulo": "Indisponível",
                "divergencias": [],
                "resumo": f"Falha ao obter boletim Meteoromarinha 24h ({err_msg}).",
            },
        }
    OUT_JSON_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    return out


def merge_into_marinha_json(payload: dict[str, Any]) -> bool:
    if not MARINHA_JSON_PATH.exists():
        return False
    try:
        m_data = json.loads(MARINHA_JSON_PATH.read_text(encoding="utf-8"))
        b = payload.get("boletim_atual") or {}
        d24 = ((b.get("area_delta") or {}).get("previsao_24h") or {})
        m_data["meteoromarinha_24h"] = {
            "fonte": payload.get("fonte"),
            "portal_url": payload.get("portal_url"),
            "status_coleta": payload.get("status_coleta"),
            "rota_usada": payload.get("rota_usada"),
            "erro_coleta": payload.get("erro_coleta"),
            "emissao_utc": payload.get("emissao_utc"),
            "emissao_brt": payload.get("emissao_brt"),
            "validade_24h_inicio_brt": payload.get("validade_24h_inicio_brt"),
            "validade_24h_fim_brt": payload.get("validade_24h_fim_brt"),
            "vencido": payload.get("vencido"),
            "desatualizado": payload.get("desatualizado"),
            "area_delta_texto": d24.get("texto_integral"),
            "cruzamento": payload.get("cruzamento_area_delta"),
        }
        MARINHA_JSON_PATH.write_text(json.dumps(m_data, ensure_ascii=False, indent=2), encoding="utf-8")
        return True
    except Exception as exc:
        print(f"[CHM METEOROMARINHA] Aviso ao mesclar em marinha_avisos.json: {exc}")
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor Meteoromarinha 24h/48h CHM (Área Delta)")
    parser.add_argument("--update-marinha-json", action="store_true")
    parser.add_argument("--no-proxy", action="store_true")
    parser.add_argument("--route", type=str, default=None)
    parser.add_argument("--simulate-failure", action="store_true")
    args = parser.parse_args()

    payload = fetch_chm_meteoromarinha(
        allow_proxy=not args.no_proxy,
        route_label_override=args.route,
        simulate_failure=args.simulate_failure,
    )
    if args.update_marinha_json:
        merge_into_marinha_json(payload)

    b = payload.get("boletim_atual") or {}
    d_txt = (((b.get("area_delta") or {}).get("previsao_24h") or {}).get("texto_integral") or "--")
    print(
        f"[CHM METEOROMARINHA] status={payload.get('status_coleta')} rota={payload.get('rota_usada')} "
        f"| emissao={payload.get('emissao_brt')} | val24h={payload.get('validade_24h_inicio_brt')} -> {payload.get('validade_24h_fim_brt')} "
        f"| Delta='{d_txt}'"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
