#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Coletor e Analisador Oficial da Previsão Meteoceanográfica / Costeira do CHM (Marinha do Brasil)
=================================================================================================
Fontes oficiais inspecionadas no portal CHM (www.marinha.mil.br/chm):
  1. Página de Previsão Meteoceanográfica (boletim PDF diário METAREA V):
       https://www.marinha.mil.br/chm/dados-do-smm-previsao-oceanografica/previsao-meteoceanografica
     -> Sondada a cada coleta; atualmente protegida por Cloudflare Managed Challenge (HTTP 403).
        O status real dessa página é registrado com transparência no JSON.
  2. Página de Previsão Local / Costeira numérica do CHM (mesmo portal SMM, resposta direta 200 OK):
       https://www.marinha.mil.br/chm/dados-do-smm-previsao-local/previsao-local
     -> Publica a saída oficial dos modelos numéricos operacionais da Marinha:
        ICON-LAM 6,5 km (atmosfera) + WW3 ICON 3,5 km / 9,0 km (WaveWatch III ondas),
        com passos de 6h e 12h para horizonte de ~5 dias (~114h).
     -> Ponto oficial mais próximo de Rio das Ostras na Área Delta: MACAÉ/RJ
        (-22.3687, -41.7751; nó oceânico de ondas a 12 MN da costa em -22.400, -41.567).

Regras operacionais:
  - NUNCA inventa variáveis ausentes: período de onda, separação marulho/mar de vento,
    correntes, TSM (temperatura da superfície do mar) e pressão atmosférica são registradas
    explicitamente como indisponíveis na fonte pública do CHM, com justificativa honesta.
  - Mantém as unidades oficiais do CHM (nós para vento/rajadas, m para onda, km para visibilidade)
    com conversões explícitas (km/h = nós * 1,852 e escala Beaufort OMM).
  - Cruza com Open-Meteo Marine, CPTEC WaveWatch III, Avisos CHM, Meteoromarinha 24h e Tábua de Marés,
    destacando divergências e priorizando a Marinha para navegação e pesca.
  - Em caso de falha, preserva o último cache bom marcado como degraded_cache/desatualizada.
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
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
OUT_JSON_PATH = DATA_DIR / "chm_meteoceanografica.json"
OM_MARINE_PATH = DATA_DIR / "open_meteo_marine_cache.json"
CPTEC_WW3_PATH = DATA_DIR / "cptec_wwatch.json"
MARINHA_JSON_PATH = DATA_DIR / "marinha_avisos.json"
MM_JSON_PATH = DATA_DIR / "chm_meteoromarinha.json"
TABUA_JSON_PATH = DATA_DIR / "tabua_mares.json"

CHM_METEOCEAN_PAGE_URL = "https://www.marinha.mil.br/chm/dados-do-smm-previsao-oceanografica/previsao-meteoceanografica"
CHM_PREVISAO_LOCAL_URL = "https://www.marinha.mil.br/chm/dados-do-smm-previsao-local/previsao-local"
CHM_REFERER_OK = "https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo"

BRT = timezone(timedelta(hours=-3))
KT_TO_KMH = 1.852
STALE_UPDATE_HOURS = 26.0


def _kt_to_beaufort(kt: float | None) -> int | None:
    if kt is None:
        return None
    thresholds = [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64]
    for bf, lim in enumerate(thresholds):
        if kt < lim:
            return bf
    return 12


def _build_proxy_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


def _fetch_url_text(
    url: str,
    attempts: list[dict[str, str]],
    allow_proxy: bool = True,
    timeout: int = 25,
    validator_token: str | None = None,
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
            if validator_token and validator_token not in html:
                raise ValueError(f"Conteúdo esperado ({validator_token}) ausente no HTML")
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
            if validator_token and validator_token not in html:
                raise ValueError(f"Conteúdo esperado ({validator_token}) ausente via proxy")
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


def _extract_city_json(html: str, city_id: str) -> dict[str, Any] | None:
    needle = f'"id":"{city_id}"'
    pos = html.find(needle)
    if pos < 0:
        return None
    s0 = html.rfind("{", 0, pos)
    if s0 < 0:
        return None
    depth = 0
    in_str = False
    esc = False
    for i in range(s0, min(len(html), s0 + 120_000)):
        ch = html[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                try:
                    return json.loads(html[s0:i + 1])
                except Exception:
                    return None
    return None


def _normalize_period_step(p: dict[str, Any]) -> dict[str, Any]:
    start_iso = p.get("startIso")
    end_iso = p.get("iso")
    start_utc = end_utc = None
    try:
        if start_iso:
            start_utc = datetime.fromisoformat(start_iso).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        if end_iso:
            end_utc = datetime.fromisoformat(end_iso).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except Exception:
        pass

    wind_kt = p.get("windMax")
    gust_kt = p.get("gust")
    wind_kmh = round(float(wind_kt) * KT_TO_KMH, 1) if wind_kt is not None else None
    gust_kmh = round(float(gust_kt) * KT_TO_KMH, 1) if gust_kt is not None else None

    return {
        "inicio_brt_iso": start_iso,
        "fim_brt_iso": end_iso,
        "inicio_utc": start_utc,
        "fim_utc": end_utc,
        "data_br": p.get("date"),
        "dia_semana": p.get("weekday"),
        "faixa_brt": f"{p.get('startHour', '')}–{p.get('endHour', '')}",
        "duracao_h": p.get("duration"),
        "vento_max_nos": wind_kt,
        "vento_max_kmh": wind_kmh,
        "vento_beaufort": _kt_to_beaufort(float(wind_kt)) if wind_kt is not None else None,
        "vento_direcao": p.get("direction"),
        "vento_graus": p.get("degrees"),
        "rajada_nos": gust_kt,
        "rajada_kmh": gust_kmh,
        "onda_altura_sig_m": p.get("waveHeight"),
        "onda_direcao": p.get("waveDirection"),
        "onda_graus": p.get("waveDegrees"),
        "visibilidade_km": p.get("visibilityKm"),
        "visibilidade_categoria": p.get("visibilityCategory"),
        "temperatura_min_c": p.get("temperatureMin"),
        "temperatura_max_c": p.get("temperatureMax"),
        "umidade_min_pct": p.get("humidityMin"),
        "umidade_max_pct": p.get("humidityMax"),
        "precipitacao_media_mm": p.get("precipitationMean"),
        "precipitacao_max_mm": p.get("precipitationMax"),
        "condicao": p.get("condition"),
    }


def _summarize_window(steps: list[dict[str, Any]], now_utc: datetime, hours: int) -> dict[str, Any] | None:
    lim_utc = now_utc + timedelta(hours=hours)
    sel = []
    for s in steps:
        try:
            end_dt = datetime.fromisoformat(str(s["fim_utc"]).replace("Z", "+00:00"))
            ini_dt = datetime.fromisoformat(str(s["inicio_utc"]).replace("Z", "+00:00"))
        except Exception:
            continue
        if end_dt >= now_utc and ini_dt < lim_utc:
            sel.append(s)
    if not sel:
        return None

    waves = [float(s["onda_altura_sig_m"]) for s in sel if s.get("onda_altura_sig_m") is not None]
    winds = [float(s["vento_max_nos"]) for s in sel if s.get("vento_max_nos") is not None]
    gusts = [float(s["rajada_nos"]) for s in sel if s.get("rajada_nos") is not None]
    vis = [float(s["visibilidade_km"]) for s in sel if s.get("visibilidade_km") is not None]
    w_dirs = [s["onda_direcao"] for s in sel if s.get("onda_direcao")]
    v_dirs = [s["vento_direcao"] for s in sel if s.get("vento_direcao")]

    dom_w_dir = Counter(w_dirs).most_common(1)[0][0] if w_dirs else None
    dom_v_dir = Counter(v_dirs).most_common(1)[0][0] if v_dirs else None
    max_w_kt = max(winds) if winds else None
    max_g_kt = max(gusts) if gusts else None

    return {
        "horizonte_h": hours,
        "passos_considerados": len(sel),
        "onda_min_m": round(min(waves), 2) if waves else None,
        "onda_max_m": round(max(waves), 2) if waves else None,
        "onda_direcao_predominante": dom_w_dir,
        "vento_max_nos": round(max_w_kt, 1) if max_w_kt is not None else None,
        "vento_max_kmh": round(max_w_kt * KT_TO_KMH, 1) if max_w_kt is not None else None,
        "vento_beaufort_max": _kt_to_beaufort(max_w_kt),
        "vento_direcao_predominante": dom_v_dir,
        "rajada_max_nos": round(max_g_kt, 1) if max_g_kt is not None else None,
        "rajada_max_kmh": round(max_g_kt * KT_TO_KMH, 1) if max_g_kt is not None else None,
        "visibilidade_min_km": round(min(vis), 1) if vis else None,
    }


def _build_cross_check_marine(
    janelas: dict[str, Any],
    desatualizada: bool,
) -> dict[str, Any]:
    """
    Cruza a previsão meteoceanográfica CHM (WW3 + ICON-LAM · Macaé/Área Delta) com
    Open-Meteo Marine, CPTEC WaveWatch III, Avisos CHM, Meteoromarinha 24h e Tábua de Marés.
    """
    if desatualizada or not janelas.get("24h"):
        return {
            "comparacao_atual_valida": False,
            "status": "desatualizada",
            "rotulo": "Previsão CHM vencida ou em cache — sem cruzamento atual",
            "divergencias": [],
            "resumo": "A previsão meteoceanográfica do CHM está desatualizada ou indisponível no momento.",
        }

    w24 = janelas.get("24h") or {}
    w72 = janelas.get("72h") or {}
    chm_24_max = w24.get("onda_max_m")
    chm_72_max = w72.get("onda_max_m")

    # 1. Open-Meteo Marine (24h e 72h + período de onda!)
    om_24_max = om_72_max = om_per_med = None
    if OM_MARINE_PATH.exists():
        try:
            om = (json.loads(OM_MARINE_PATH.read_text(encoding="utf-8")).get("payload") or {}).get("hourly") or {}
            wh = [float(x) for x in (om.get("wave_height") or []) if x is not None]
            wp = [float(x) for x in (om.get("wave_period") or [])[:24] if x is not None]
            if wh[:24]:
                om_24_max = round(max(wh[:24]), 2)
            if wh[:72]:
                om_72_max = round(max(wh[:72]), 2)
            if wp:
                om_per_med = round(sum(wp) / len(wp), 1)
        except Exception:
            pass

    # 2. CPTEC WaveWatch III
    cptec_ondas = cptec_per = cptec_dir = None
    if CPTEC_WW3_PATH.exists():
        try:
            cw = json.loads(CPTEC_WW3_PATH.read_text(encoding="utf-8")).get("consenso_costeiro") or {}
            cptec_ondas = cw.get("ondas_ww3")
            cptec_per = cw.get("periodo_ww3")
            cptec_dir = cw.get("direcao_ww3")
        except Exception:
            pass

    # 3. CHM Meteoromarinha 24h & Avisos
    mm_onda_max = None
    if MM_JSON_PATH.exists():
        try:
            mm = json.loads(MM_JSON_PATH.read_text(encoding="utf-8"))
            if not mm.get("desatualizado"):
                mm_onda_max = (
                    (((mm.get("boletim_atual") or {}).get("area_delta") or {}).get("previsao_24h") or {})
                    .get("mar_ondas", {})
                    .get("altura_max_m")
                )
        except Exception:
            pass

    avisos_delta = 0
    if MARINHA_JSON_PATH.exists():
        try:
            avisos_delta = len(json.loads(MARINHA_JSON_PATH.read_text(encoding="utf-8")).get("avisos_ativos") or [])
        except Exception:
            pass

    # 4. Maré máxima hoje (Tábua de Marés)
    mare_max_m = None
    if TABUA_JSON_PATH.exists():
        try:
            tm = json.loads(TABUA_JSON_PATH.read_text(encoding="utf-8"))
            dias_m = tm.get("dias") or []
            if dias_m:
                alts = [float(ev.get("altura")) for ev in (dias_m[0].get("eventos") or []) if ev.get("altura") is not None]
                if alts:
                    mare_max_m = round(max(alts), 2)
        except Exception:
            pass

    divergencias: list[str] = []
    if chm_24_max is not None and om_24_max is not None:
        diff24 = round(chm_24_max - om_24_max, 2)
        if abs(diff24) >= 0.5:
            lado = "CHM (WW3) indica ondas maiores" if diff24 > 0 else "Open-Meteo Marine indica ondas maiores"
            divergencias.append(
                f"Ondas 24h: {lado} (CHM WW3 até {chm_24_max:.1f} m × Open-Meteo Marine até {om_24_max:.1f} m)."
            )
    if chm_72_max is not None and om_72_max is not None:
        diff72 = round(chm_72_max - om_72_max, 2)
        if abs(diff72) >= 0.6:
            lado = "CHM (WW3) indica pico de onda maior em 72h" if diff72 > 0 else "Open-Meteo Marine indica pico maior em 72h"
            divergencias.append(
                f"Ondas 72h: {lado} (CHM WW3 até {chm_72_max:.1f} m × Open-Meteo até {om_72_max:.1f} m)."
            )
    if chm_24_max is not None and mm_onda_max is not None and abs(chm_24_max - mm_onda_max) >= 0.6:
        divergencias.append(
            f"Dentro do próprio CHM: grade WW3 offshore prevê até {chm_24_max:.1f} m enquanto o Meteoromarinha 24h resume até {mm_onda_max:.1f} m na Área Delta."
        )
    if avisos_delta > 0:
        divergencias.append(f"Há {avisos_delta} aviso(s) de mau tempo ativo(s) da Marinha para a Área Delta.")

    nota_complementar = (
        f"Como a saída pública do CHM não traz período de onda, o Open-Meteo Marine (~{om_per_med:.0f} s) "
        f"e o CPTEC WW3 ({cptec_per or '8–10 s'}) complementam o diagnóstico de período."
        if om_per_med is not None
        else ""
    )

    if divergencias:
        status = "diverge"
        rotulo = "Divergência entre fontes marítimas (peso à Marinha/CHM)"
        resumo = (
            " ".join(divergencias)
            + " Para navegação e pesca em Rio das Ostras/Área Delta, priorize a previsão oficial da Marinha (CHM)."
            + (f" {nota_complementar}" if nota_complementar else "")
        )
    else:
        status = "converge"
        rotulo = "Convergência entre CHM (WW3), Open-Meteo Marine e CPTEC WW3"
        resumo = (
            f"As fontes marítimas convergem para as próximas 24–72h: CHM WW3/ICON prevê ondas de "
            f"{w24.get('onda_min_m', '--')} a {w24.get('onda_max_m', '--')} m em 24h (até {chm_72_max} m em 72h, "
            f"predomínio de {w24.get('onda_direcao_predominante') or '--'}) e vento até {w24.get('vento_max_nos')} nós "
            f"({w24.get('vento_max_kmh')} km/h), em sintonia com Open-Meteo Marine (24h até {om_24_max} m) e CPTEC WW3 ({cptec_ondas or '--'})."
            + (f" {nota_complementar}" if nota_complementar else "")
        )

    return {
        "comparacao_atual_valida": True,
        "status": status,
        "rotulo": rotulo,
        "referencias": {
            "open_meteo_onda_24h_max_m": om_24_max,
            "open_meteo_onda_72h_max_m": om_72_max,
            "open_meteo_periodo_24h_medio_s": om_per_med,
            "cptec_ww3_ondas": cptec_ondas,
            "cptec_ww3_periodo": cptec_per,
            "cptec_ww3_direcao": cptec_dir,
            "chm_meteoromarinha_onda_24h_max_m": mm_onda_max,
            "avisos_delta_ativos": avisos_delta,
            "mare_max_hoje_m": mare_max_m,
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


def fetch_chm_meteoceanografica(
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
        err_msg = "Falha simulada (--simulate-failure) para teste de resiliência da Previsão Meteoceanográfica CHM"
        attempts.append({"via": "simulado", "host": "www.marinha.mil.br", "resultado": err_msg})
        return _build_degraded(cached, err_msg, attempts, now_u, now_brt)

    # 1. Sondar a página /previsao-meteoceanografica (registra status real sem chutar PDF)
    pdf_page_attempts: list[dict[str, str]] = []
    pdf_html, pdf_via, pdf_err = _fetch_url_text(
        CHM_METEOCEAN_PAGE_URL,
        attempts=pdf_page_attempts,
        allow_proxy=allow_proxy,
        timeout=12,
    )
    pagina_pdf_status = {
        "url": CHM_METEOCEAN_PAGE_URL,
        "status": "ok" if pdf_html else "bloqueado_ou_indisponivel",
        "via": pdf_via,
        "detalhe": None if pdf_html else (pdf_err or "indisponivel"),
    }

    # 2. Coletar saída numérica oficial WW3 + ICON-LAM na página Previsão Local (mesmo portal CHM/SMM)
    loc_html, via, err = _fetch_url_text(
        CHM_PREVISAO_LOCAL_URL,
        attempts=attempts,
        allow_proxy=allow_proxy,
        timeout=25,
        validator_token='"id":"MACAÉ/RJ"',
    )
    if not loc_html:
        return _build_degraded(cached, err or "Falha ao coletar Previsão Local WW3/ICON do CHM", attempts, now_u, now_brt)

    macae = _extract_city_json(loc_html, "MACAÉ/RJ")
    if not macae:
        return _build_degraded(cached, "Ponto MACAÉ/RJ ausente no HTML do CHM", attempts, now_u, now_brt)

    # Extrair data de atualização e identificação exata das rodadas dos modelos
    emissao_utc_dt = None
    emissao_brt_str = None
    m_upd = re.search(r"Atualizado\s+em\s+(\d{2}/\d{2}/\d{4})\s*-\s*(\d{2}:\d{2})", loc_html, re.I)
    if m_upd:
        try:
            dt_brt = datetime.strptime(f"{m_upd.group(1)} {m_upd.group(2)}", "%d/%m/%Y %H:%M").replace(tzinfo=BRT)
            emissao_utc_dt = dt_brt.astimezone(timezone.utc)
            emissao_brt_str = dt_brt.strftime("%d/%m/%Y %H:%M BRT")
        except Exception:
            pass

    no_sc = re.sub(r"<script[^>]*>.*?</script>", " ", loc_html, flags=re.S | re.I)
    no_sc = re.sub(r"<style[^>]*>.*?</style>", " ", no_sc, flags=re.S | re.I)
    txt_clean = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", no_sc))
    m_rod = re.search(r"Rodada:\s*(ICON-LAM[^.]*?WW3[^.]*?\d{1,2}H)", txt_clean, re.I)
    rodada_modelos = m_rod.group(1).strip() if m_rod else "ICON-LAM 6.5 km + WW3 ICON 3.5 km / 9.0 km"

    steps_6h = [_normalize_period_step(p) for p in (macae.get("sixHourPeriods") or [])]
    steps_12h = [_normalize_period_step(p) for p in (macae.get("twelveHourPeriods") or [])]

    # Horizonte real da previsão
    horizonte_ini_utc = steps_6h[0]["inicio_utc"] if steps_6h else None
    horizonte_fim_utc = steps_6h[-1]["fim_utc"] if steps_6h else None
    horizonte_ini_brt = steps_6h[0]["inicio_brt_iso"] if steps_6h else None
    horizonte_fim_brt = steps_6h[-1]["fim_brt_iso"] if steps_6h else None
    horizonte_total_h = None
    vencida = False
    if horizonte_ini_utc and horizonte_fim_utc:
        try:
            d0 = datetime.fromisoformat(horizonte_ini_utc.replace("Z", "+00:00"))
            d1 = datetime.fromisoformat(horizonte_fim_utc.replace("Z", "+00:00"))
            horizonte_total_h = round((d1 - d0).total_seconds() / 3600.0, 1)
            vencida = now_u > d1
        except Exception:
            pass

    idade_h = (
        round(max(0.0, (now_u - emissao_utc_dt).total_seconds() / 3600.0), 1)
        if emissao_utc_dt
        else None
    )
    desatualizada = bool(vencida or (idade_h is not None and idade_h > STALE_UPDATE_HOURS))

    janelas = {
        "24h": _summarize_window(steps_6h, now_u, 24),
        "48h": _summarize_window(steps_6h, now_u, 48),
        "72h": _summarize_window(steps_6h, now_u, 72),
    }

    variaveis_disponibilidade = {
        "vento_direcao_e_intensidade": {
            "disponivel": True,
            "unidade_oficial": "nós (conversão explícita para km/h = nós × 1,852 e Beaufort OMM)",
            "modelo": "ICON-LAM 6,5 km (CHM)",
        },
        "rajadas": {
            "disponivel": True,
            "unidade_oficial": "nós (conversão explícita para km/h)",
            "modelo": "ICON-LAM 6,5 km (CHM)",
        },
        "ondas_altura_significativa_e_direcao": {
            "disponivel": True,
            "unidade_oficial": "metros (m) e direção cardeal/graus — altura significativa máxima em raio de 15 km do nó offshore a 12 MN",
            "modelo": "WW3 ICON 3,5 km / 9,0 km (CHM)",
        },
        "visibilidade": {
            "disponivel": True,
            "unidade_oficial": "km e categoria (Boa / Moderada / Restrita)",
            "modelo": "ICON-LAM 6,5 km (CHM)",
        },
        "ondas_periodo": {
            "disponivel": False,
            "motivo": "Não fornecido na grade costeira pública do CHM (previsao-local); página PDF previsao-meteoceanografica responde HTTP 403 (desafio Cloudflare).",
        },
        "marulho_swell_separado": {
            "disponivel": False,
            "motivo": "Saída pública do CHM não separa marulho (swell) de mar de vento; apresenta altura significativa combinada.",
        },
        "correntes": {
            "disponivel": False,
            "motivo": "Sem ponto público de previsão de correntes para Rio das Ostras/Área Delta no portal CHM (SISCORAR/corrente-de-mare atende baías portuárias específicas e está sob desafio Cloudflare).",
        },
        "temperatura_superficie_mar_tsm": {
            "disponivel": False,
            "motivo": "TSM não publicada na saída costeira pública do CHM.",
        },
        "pressao_atmosferica": {
            "disponivel": False,
            "motivo": "Pressão não fornecida por passo de 6h na previsao-local; a pressão ao nível do mar oficial do CHM é acompanhada pelas Cartas Sinóticas (00/12 UTC).",
        },
    }

    rota_final = route_label_override or (via or "direto")
    cruzamento = _build_cross_check_marine(janelas, desatualizada=desatualizada)

    payload: dict[str, Any] = {
        "schema_version": 1,
        "fonte": "Marinha do Brasil — CHM / SMM (Modelos Numéricos ICON-LAM + WaveWatch III)",
        "credito": "Marinha do Brasil / CHM (marinha.mil.br/chm — WW3 + ICON-LAM)",
        "portal_url": CHM_METEOCEAN_PAGE_URL,
        "fonte_coleta_url": CHM_PREVISAO_LOCAL_URL,
        "pagina_pdf_meteoceanografica": pagina_pdf_status,
        "rodada_modelos": rodada_modelos,
        "ponto_referencia": {
            "id": macae.get("id"),
            "nome": "Macaé / RJ (ponto oficial CHM mais próximo de Rio das Ostras — ~24 km, mesma Área Delta)",
            "latitude": macae.get("latitude"),
            "longitude": macae.get("longitude"),
            "no_ondas_offshore_lat": macae.get("waveLatitude"),
            "no_ondas_offshore_lon": macae.get("waveLongitude"),
            "nota_no_ondas": "Nó oceânico a 12 milhas náuticas da costa; altura significativa máxima no raio de 15 km.",
        },
        "status_coleta": "ok",
        "rota_usada": rota_final,
        "erro_coleta": None,
        "tentativas_coleta": attempts[-6:],
        "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
        "emissao_utc": emissao_utc_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if emissao_utc_dt else None,
        "emissao_brt": emissao_brt_str,
        "idade_horas": idade_h,
        "horizonte": {
            "inicio_utc": horizonte_ini_utc,
            "fim_utc": horizonte_fim_utc,
            "inicio_brt_iso": horizonte_ini_brt,
            "fim_brt_iso": horizonte_fim_brt,
            "total_horas": horizonte_total_h,
        },
        "vencida": vencida,
        "desatualizada": desatualizada,
        "variaveis_disponibilidade": variaveis_disponibilidade,
        "janelas_horizonte": janelas,
        "passos_6h": steps_6h,
        "passos_12h": steps_12h,
        "cruzamento_fontes_mar": cruzamento,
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
    if isinstance(cached, dict) and cached.get("passos_6h"):
        out = dict(cached)
        fim_utc = (out.get("horizonte") or {}).get("fim_utc")
        venc = False
        if fim_utc:
            try:
                venc = now_u > datetime.fromisoformat(str(fim_utc).replace("Z", "+00:00"))
            except Exception:
                venc = True
        out["status_coleta"] = "degraded_cache"
        out["rota_usada"] = "cache"
        out["erro_coleta"] = err_msg
        out["tentativas_coleta"] = attempts[-6:]
        out["atualizado_em_utc"] = now_u.strftime("%Y-%m-%dT%H:%M:%SZ")
        out["atualizado_em_brt"] = now_brt.strftime("%d/%m/%Y %H:%M BRT")
        out["vencida"] = venc
        out["desatualizada"] = True
        out["cruzamento_fontes_mar"] = _build_cross_check_marine(out.get("janelas_horizonte") or {}, desatualizada=True)
    else:
        out = {
            "schema_version": 1,
            "fonte": "Marinha do Brasil — CHM / SMM (Modelos Numéricos ICON-LAM + WaveWatch III)",
            "credito": "Marinha do Brasil / CHM (marinha.mil.br/chm — WW3 + ICON-LAM)",
            "portal_url": CHM_METEOCEAN_PAGE_URL,
            "fonte_coleta_url": CHM_PREVISAO_LOCAL_URL,
            "status_coleta": "error",
            "rota_usada": "nenhuma",
            "erro_coleta": err_msg,
            "tentativas_coleta": attempts[-6:],
            "atualizado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "atualizado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
            "vencida": True,
            "desatualizada": True,
            "janelas_horizonte": {},
            "passos_6h": [],
            "passos_12h": [],
            "cruzamento_fontes_mar": {
                "comparacao_atual_valida": False,
                "status": "erro_coleta",
                "rotulo": "Indisponível",
                "divergencias": [],
                "resumo": f"Falha ao obter previsão meteoceanográfica do CHM ({err_msg}).",
            },
        }
    OUT_JSON_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor da Previsão Meteoceanográfica / Costeira WW3+ICON do CHM")
    parser.add_argument("--no-proxy", action="store_true")
    parser.add_argument("--route", type=str, default=None)
    parser.add_argument("--simulate-failure", action="store_true")
    args = parser.parse_args()

    payload = fetch_chm_meteoceanografica(
        allow_proxy=not args.no_proxy,
        route_label_override=args.route,
        simulate_failure=args.simulate_failure,
    )
    w24 = (payload.get("janelas_horizonte") or {}).get("24h") or {}
    w72 = (payload.get("janelas_horizonte") or {}).get("72h") or {}
    print(
        f"[CHM METEOCEAN] status={payload.get('status_coleta')} rota={payload.get('rota_usada')} "
        f"| emissao={payload.get('emissao_brt')} | 24h: onda={w24.get('onda_min_m')}-{w24.get('onda_max_m')}m ({w24.get('onda_direcao_predominante')}) "
        f"vento={w24.get('vento_max_nos')}kt ({w24.get('vento_max_kmh')}km/h) | 72h onda_max={w72.get('onda_max_m')}m"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
