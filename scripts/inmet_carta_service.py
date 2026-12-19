#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Coletor e Analisador Oficial de Cartas Sinóticas do INMET
Fonte: https://tempo.inmet.gov.br/AnaliseSituacaoAtual
Endpoints oficiais abertos:
  - Textos/horários das análises (00 UTC e 12 UTC): https://apiprevmet3.inmet.gov.br/analises
  - Imagens PNG das cartas sinóticas AS: https://apicommet.inmet.gov.br/ANALISE/AS/analise/{YYYY-MM-DD}/{HH}:00
"""

import base64
import json
import math
import os
import re
import shutil
import socket
import ssl
import struct
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
IMG_MARINHA_DIR = BASE_DIR / "img" / "marinha"
CARTAS_RAW_DIR = IMG_MARINHA_DIR / "cartas_raw"

INMET_PORTAL_URL = "https://tempo.inmet.gov.br/AnaliseSituacaoAtual"
INMET_ANALISES_URL = "https://apiprevmet3.inmet.gov.br/analises"
INMET_CARTA_IMG_TMPL = "https://apicommet.inmet.gov.br/ANALISE/AS/analise/{date_iso}/{hh}:00"

# Ultimas tentativas de coleta (via/host/resultado), p/ diagnostico no JSON publicado.
# Nunca inclui a URL do proxy.
_FETCH_ATTEMPTS = []

RO_LAT = -22.5269
RO_LON = -41.9450


def _haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return round(2.0 * r * math.asin(min(1.0, math.sqrt(a))), 1)


def _extract_coord_and_hpa(text):
    """Extrai coordenadas (lat, lon) e pressão (hPa) válidas de um trecho da análise do INMET."""
    lat_val, lon_val = None, None
    coord_str = None
    m_c = re.search(r"(\d{1,2})\s*°\s*([NSns])\s*/\s*(\d{1,3})\s*°?\s*([WEOweo])", text)
    if m_c:
        la = float(m_c.group(1))
        if m_c.group(2).upper() == "S":
            la = -la
        lo = float(m_c.group(3))
        if m_c.group(4).upper() in ("W", "O"):
            lo = -lo
        lat_val, lon_val = la, lo
        coord_str = f"{m_c.group(1)}°{m_c.group(2).upper()}/{m_c.group(3)}°{m_c.group(4).upper()}"

    hpa_val = None
    for m_p in re.finditer(r"(\d{2,4})\s*hPa", text, re.I):
        v = int(m_p.group(1))
        if 1 <= v <= 45 and ("asas" in text.lower() or "anticiclone" in text.lower() or "alta" in text.lower()):
            v = 1000 + v
        if 930 <= v <= 1050:
            hpa_val = v
            break
    return lat_val, lon_val, coord_str, hpa_val


def _parse_inmet_analise_descricao(descricao, responsavel, dt_u, img_size=(900, 999)):
    """Extrai sistemas sinóticos estruturados e impacto em Rio das Ostras a partir da análise oficial do INMET."""
    desc = " ".join(str(descricao or "").split())
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", desc) if s.strip()]

    zcit_faixa = None
    m_zcit = re.search(
        r"Zona de Converg[êe]ncia Intertropical\s*\(ZCIT\)\s*atua[^.]*?entre\s*([^.]+?sobre o Oceano Atl[âa]ntico|[^.]+?\b[NS])",
        desc,
        re.I,
    )
    if m_zcit:
        zcit_faixa = m_zcit.group(1).strip().rstrip(".,;")

    bch_info = None
    asas_info = None
    asps_info = None
    ciclones_sul = []
    cavado_rj = False
    cavado_se = False
    cavado_rj_sentence = ""
    frente_rj_delta = False
    frente_se = False
    frente_sentence_rj = ""
    frente_sul_sentence = ""
    pos_frontal_sentence = ""
    cavados_interior = []
    alta_inibidora = None

    for s in sentences:
        sl = s.lower()
        lat_v, lon_v, coord_s, hpa_v = _extract_coord_and_hpa(s)

        if "baixa do chaco" in sl or "(bch)" in sl:
            bch_info = {"coord": coord_s, "lat": lat_v, "lon": lon_v, "hpa": hpa_v, "texto": s}

        if "anticiclone subtropical do atl" in sl or "(asas)" in sl:
            asas_info = {"coord": coord_s, "lat": lat_v, "lon": lon_v, "hpa": hpa_v, "texto": s}
        if "anticiclone subtropical do pac" in sl or "(asps)" in sl:
            asps_info = {"coord": coord_s, "lat": lat_v, "lon": lon_v, "hpa": hpa_v, "texto": s}

        if ("pós-frontal" in sl or "pos-frontal" in sl) and ("anticiclone" in sl or "crista" in sl):
            pos_frontal_sentence = s

        if "sistema de alta press" in sl and ("inibir" in sl or "espirito santo" in sl or "espírito santo" in sl or "minas gerais" in sl):
            alta_inibidora = {"coord": coord_s, "lat": lat_v, "lon": lon_v, "hpa": hpa_v, "texto": s}

        mentions_rj = ("rio de janeiro" in sl) or ("região dos lagos" in sl) or ("área delta" in sl) or ("area delta" in sl)
        mentions_se_region = bool(re.search(r"(?<!\ba\s)(?<!\bao\s)\bsudeste\b", sl)) and ("rio grande do sul" not in sl)
        mentions_se = mentions_rj or ("são paulo" in sl) or ("espírito santo" in sl) or ("espírito santo" in sl) or mentions_se_region

        if "cavado" in sl:
            if mentions_rj:
                cavado_rj = True
                cavado_se = True
                cavado_rj_sentence = s
            elif mentions_se and ("atlântico" in sl or "atlantico" in sl or "costa" in sl):
                cavado_se = True
                if not cavado_rj_sentence:
                    cavado_rj_sentence = s
            elif any(st in sl for st in ("minas gerais", "bahia", "tocantins", "goiás", "goias", "pernambuco", "alagoas", "paraíba")):
                cavados_interior.append(s)

        is_frontal_sent = any(k in sl for k in ("frente fria", "onda frontal", "ramo frio", "sistema frontal"))
        if is_frontal_sent and "pacífico" not in sl and "pacifico" not in sl:
            dist_km = _haversine_km(RO_LAT, RO_LON, lat_v, lon_v) if (lat_v is not None and lon_v is not None and -68 <= lon_v <= -15) else None
            # Evita falso positivo se a frase só diz que o sistema se afastou para longe (>1200 km)
            is_afastado = ("afastad" in sl) and (dist_km is None or dist_km > 900)
            if mentions_rj and not is_afastado:
                frente_rj_delta = True
                frente_se = True
                frente_sentence_rj = s
            elif mentions_se and not is_afastado and any(w in sl for w in ("são paulo", "litoral", "região sudeste", "sudeste do brasil")):
                frente_se = True
                if not frente_sentence_rj:
                    frente_sentence_rj = s
            elif any(w in sl for w in ("rio grande do sul", "uruguai", "atlântico", "atlantico", "extremo sul", "gaúcho", "gaucho")):
                frente_sul_sentence = s
            if lat_v is not None and lon_v is not None and -68 <= lon_v <= -15:
                ciclones_sul.append({
                    "coord": coord_s,
                    "lat": lat_v,
                    "lon": lon_v,
                    "hpa": hpa_v,
                    "dist_rj_km": dist_km,
                    "texto": s,
                })

    # Distância estimada do sistema frontal mais próximo de Rio das Ostras
    dist_rj_km = None
    if frente_rj_delta:
        dists = [c["dist_rj_km"] for c in ciclones_sul if c.get("dist_rj_km") is not None]
        dist_rj_km = min(dists) if dists else 180.0
    elif frente_se:
        dists = [c["dist_rj_km"] for c in ciclones_sul if c.get("dist_rj_km") is not None]
        dist_rj_km = min(dists) if dists else 450.0
    elif ciclones_sul:
        dists = [c["dist_rj_km"] for c in ciclones_sul if c.get("dist_rj_km") is not None]
        if dists:
            dist_rj_km = min(dists)

    dt_lbl = dt_u.strftime("%d/%m/%Y")
    hh_z = f"{dt_u.hour:02d}Z"

    # Classificação sinótica e resumo técnico objetivo
    if frente_rj_delta:
        classif = "Frente Fria sobre o litoral do RJ (INMET)"
        resumo_tec = f"Análise INMET ({dt_lbl} {hh_z}): sistema frontal atuando no litoral fluminense, organizando nuvens de chuva e mudança de vento."
    elif cavado_rj:
        extra_sul = f" Frente/ciclone no Sul a ~{int(round(dist_rj_km))} km." if dist_rj_km else ""
        classif = "Cavado costeiro no litoral do RJ/Sudeste (INMET)"
        resumo_tec = f"Análise INMET ({dt_lbl} {hh_z}): cavado invertido ao largo da costa do RJ/SE favorece nuvens e instabilidades.{extra_sul}"
    elif frente_se:
        km_s = f" (~{int(round(dist_rj_km))} km)" if dist_rj_km else ""
        classif = f"Frente Fria avançando pelo Sudeste{km_s} (INMET)"
        resumo_tec = f"Análise INMET ({dt_lbl} {hh_z}): aproximação frontal no Sudeste{km_s} modulando o fluxo pré-frontal no RJ."
    else:
        asas_p = f" ({asas_info['hpa']} hPa)" if (asas_info and asas_info.get("hpa")) else ""
        classif = f"ASAS{asas_p} / Circulação Marítima (INMET)"
        extra_sul = f" Sistema frontal restrito ao Sul (~{int(round(dist_rj_km))} km)." if dist_rj_km else ""
        resumo_tec = f"Análise INMET ({dt_lbl} {hh_z}): predomínio de circulação anticiclônica (ASAS{asas_p}) sem frente fria sobre o RJ.{extra_sul}"

    altas_list = []
    if asas_info:
        altas_list.append({"hpa": asas_info.get("hpa"), "lat": asas_info.get("lat"), "lon": asas_info.get("lon"), "nome": "ASAS"})
    if alta_inibidora:
        altas_list.append({"hpa": alta_inibidora.get("hpa"), "lat": alta_inibidora.get("lat"), "lon": alta_inibidora.get("lon"), "nome": "Alta MG/BA/ES"})

    baixas_list = []
    if bch_info:
        baixas_list.append({"hpa": bch_info.get("hpa"), "lat": bch_info.get("lat"), "lon": bch_info.get("lon"), "nome": "Baixa do Chaco (BCH)"})
    for c in ciclones_sul:
        baixas_list.append({"hpa": c.get("hpa"), "lat": c.get("lat"), "lon": c.get("lon"), "nome": "Ciclone Frontal"})

    return {
        "versao_analise": 3,
        "fonte_carta": "INMET (Análise Sinótica Oficial)",
        "responsavel": responsavel,
        "descricao_oficial": desc,
        "dimensoes": f"{img_size[0]}x{img_size[1]}",
        "frente_fria_pixels_se": None,
        "frente_fria_pixels_rj_delta": None,
        "frente_fria_dist_rj_km": dist_rj_km,
        "frente_fria_na_area_delta": frente_rj_delta,
        "frente_fria_no_sudeste": frente_se,
        "cavado_litoral_rj": cavado_rj,
        "cavado_sudeste": cavado_se,
        "cavado_rj_texto": cavado_rj_sentence,
        "frente_rj_texto": frente_sentence_rj,
        "frente_sul_texto": frente_sul_sentence,
        "pos_frontal_texto": pos_frontal_sentence,
        "zcit_ativa": bool(zcit_faixa or ("zcit" in desc.lower())),
        "zcit_faixa": zcit_faixa or "03°N a 07°N no Atlântico",
        "altas": altas_list,
        "baixas": baixas_list,
        "alta_dominante": altas_list[0] if altas_list else None,
        "alta_inibidora": alta_inibidora,
        "bch_info": bch_info,
        "asas_info": asas_info,
        "asps_info": asps_info,
        "baixa_continental_hpa": [bch_info["hpa"]] if (bch_info and bch_info.get("hpa")) else [],
        "ciclones_frontais": ciclones_sul,
        "ciclones_sul_profundos": [c for c in ciclones_sul if (c.get("hpa") or 1010) <= 1000],
        "cavados_interior_texto": cavados_interior,
        "classificacao_sinotica": classif,
        "resumo_tecnico": resumo_tec,
    }


def _build_inmet_resumo(cartas_out, now_u, online_ok, err_msg=None, status_override=None):
    age_hours = None
    emitida_raw = cartas_out[0].get("emitida_em_utc") if cartas_out else None
    if emitida_raw:
        try:
            emit_dt = datetime.fromisoformat(str(emitida_raw).replace("Z", "+00:00"))
            age_hours = round(max(0.0, (now_u - emit_dt).total_seconds() / 3600.0), 1)
        except Exception:
            age_hours = None

    c0_an = (cartas_out[0].get("analise") or {}) if cartas_out else {}
    c1_an = (cartas_out[1].get("analise") or {}) if len(cartas_out) > 1 else {}
    frente_rj = bool(c0_an.get("frente_fria_na_area_delta"))
    cavado_rj = bool(c0_an.get("cavado_litoral_rj"))
    is_stale_cycle = bool(age_hours is not None and age_hours > 20.0)
    is_stale_24h = bool(age_hours is not None and age_hours > 24.0)

    c1_h = cartas_out[0].get("horario", "") if cartas_out else ""
    c2_h = cartas_out[1].get("horario", "") if len(cartas_out) > 1 else ""
    d1 = c0_an.get("frente_fria_dist_rj_km")
    d2 = c1_an.get("frente_fria_dist_rj_km")

    evol_txt = ""
    if c0_an and c1_an and d1 is not None and d2 is not None and d2 - d1 >= 150:
        evol_txt = (
            f"Comparativo das 2 últimas Cartas Sinóticas do INMET ({c2_h} → {c1_h}): "
            f"sistema frontal avançou ~{int(round(d2 - d1))} km em direção ao Sudeste (de ~{int(round(d2))} km para ~{int(round(d1))} km). "
            f"{c0_an.get('resumo_tecnico', '')}"
        ).strip()
    elif c0_an and c1_an and d1 is not None and d2 is not None and d1 - d2 >= 150:
        evol_txt = (
            f"Comparativo das 2 últimas Cartas Sinóticas do INMET ({c2_h} → {c1_h}): "
            f"sistema frontal se deslocou para longe da costa (~{int(round(d2))} km → ~{int(round(d1))} km). "
            f"{c0_an.get('resumo_tecnico', '')}"
        ).strip()
    elif c0_an:
        evol_txt = str(c0_an.get("resumo_tecnico") or "").strip()

    return {
        "disponivel": any(bool(c.get("imagem_local")) for c in cartas_out),
        "total_cartas": sum(1 for c in cartas_out if c.get("imagem_local")),
        "fonte_cartas": "INMET (Análise Sinótica Oficial)",
        "portal_url": INMET_PORTAL_URL,
        "portal_status": status_override or ("ok" if online_ok else ("cache_fallback" if cartas_out else "unavailable")),
        "portal_bloqueado_cloudflare": False,
        "erro_coleta": err_msg,
        "tentativas_coleta": _FETCH_ATTEMPTS[-8:],
        "responsavel": c0_an.get("responsavel"),
        "ciclos_esperados_utc": ["00HMG (00 UTC)", "12HMG (12 UTC)"],
        "carta_atual_arquivo": cartas_out[0].get("arquivo") if cartas_out else None,
        "carta_atual_horario": c1_h or None,
        "carta_atual_emitida_utc": emitida_raw,
        "idade_horas": age_hours,
        "desatualizada": is_stale_cycle,
        "desatualizada_24h": is_stale_24h,
        "frente_fria_ativa_rj_delta": frente_rj,
        "frente_fria_recente_rj_delta": bool(frente_rj and age_hours is not None and age_hours <= 30.0),
        "cavado_litoral_rj": cavado_rj,
        "frente_fria_no_sudeste": bool(c0_an.get("frente_fria_no_sudeste")),
        "frente_fria_dist_atual_km": d1,
        "frente_fria_dist_anterior_km": d2,
        "evolucao_sinotica": evol_txt,
    }


def _png_size(raw_bytes):
    if len(raw_bytes) >= 24 and raw_bytes[:8] == b"\x89PNG\r\n\x1a\n" and raw_bytes[12:16] == b"IHDR":
        return struct.unpack(">II", raw_bytes[16:24])
    return (900, 999)


def _proxy_url_for(url):
    proxy_base = os.environ.get("INEA_PROXY_URL", "").strip()
    if not proxy_base:
        return None
    quoted = urllib.parse.quote(url, safe="")
    if "{url}" in proxy_base:
        return proxy_base.replace("{url}", quoted)
    sep = "&url=" if "?" in proxy_base else "?url="
    return f"{proxy_base}{sep}{quoted}"


def _fetch_inmet_bytes_resilient(url, ctx, headers, timeout=22, retries=3):
    """Consulta a API do INMET com retentativas e proxy brasileiro.

    O host de imagens (apicommet) responde 403 para IPs de nuvem
    (GitHub Actions), entao nele o proxy vai primeiro; nos demais
    hosts a rota direta vai primeiro e o proxy e o fallback.
    Os logs mostram apenas host e erro, nunca a URL do proxy.
    """
    proxy_url = _proxy_url_for(url)
    host = urllib.parse.urlparse(url).netloc
    if "apicommet" in host and proxy_url:
        candidates = [("proxy", proxy_url), ("direto", url)]
    elif proxy_url:
        candidates = [("direto", url), ("proxy", proxy_url)]
    else:
        candidates = [("direto", url)]
        if "apicommet" in host:
            print(f"[INMET SINÓTICA] INEA_PROXY_URL nao configurado; {host} costuma bloquear IP de nuvem (403).")
            _FETCH_ATTEMPTS.append({"via": "proxy", "host": host, "resultado": "INEA_PROXY_URL nao configurado"})

    orig_getaddrinfo = socket.getaddrinfo

    def _ipv4_first_getaddrinfo(host_, port, family=0, type=0, proto=0, flags=0):
        res = orig_getaddrinfo(host_, port, family, type, proto, flags)
        v4 = [r for r in res if r[0] == socket.AF_INET]
        return v4 if v4 else res

    last_err = None
    for via, cand in candidates:
        for attempt in range(retries):
            try:
                socket.getaddrinfo = _ipv4_first_getaddrinfo
                req = urllib.request.Request(cand, headers=headers)
                with urllib.request.urlopen(req, context=ctx, timeout=timeout) as resp:
                    body = resp.read()
                    _FETCH_ATTEMPTS.append({"via": via, "host": host, "resultado": f"ok ({len(body)} bytes)"})
                    return body
            except Exception as exc:
                last_err = exc
                print(f"[INMET SINÓTICA] Falha via {via} em {host} (tentativa {attempt + 1}/{retries}): {exc}")
                _FETCH_ATTEMPTS.append({"via": via, "host": host, "resultado": str(exc)})
                if attempt + 1 < retries:
                    time.sleep(2.0 * (attempt + 1))
            finally:
                socket.getaddrinfo = orig_getaddrinfo
    raise last_err if last_err else RuntimeError("Falha ao consultar API do INMET")


def _fetch_inmet_json_resilient(url, ctx, headers, timeout=22, retries=3):
    raw = _fetch_inmet_bytes_resilient(url, ctx, headers, timeout=timeout, retries=retries)
    return json.loads(raw.decode("utf-8", errors="replace"))


def _extract_carta_png(raw):
    """Aceita a imagem da carta em JSON base64 (lista/dict), data URI ou PNG cru (proxy)."""
    if not raw:
        return None
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return raw if len(raw) >= 30000 else None
    try:
        payload = json.loads(raw.decode("utf-8", errors="replace"))
    except Exception:
        return None
    items = payload if isinstance(payload, list) else [payload]
    for it in items:
        if isinstance(it, dict) and it.get("base64"):
            try:
                dec = base64.b64decode(str(it["base64"]).split(",", 1)[-1])
            except Exception:
                continue
            if len(dec) >= 30000 and dec[:8] == b"\x89PNG\r\n\x1a\n":
                return dec
    return None


def _build_direct_cycle_candidates(now_u):
    """Fallback de ciclos esperados (00 UTC / 12 UTC) caso /analises oscile."""
    base_h = 12 if now_u.hour >= 12 else 0
    latest = now_u.replace(hour=base_h, minute=0, second=0, microsecond=0)
    runs = []
    for k in range(4):
        dt_u = latest - timedelta(hours=12 * k)
        runs.append({
            "dt_u": dt_u,
            "date_iso": dt_u.strftime("%Y-%m-%d"),
            "hh": f"{dt_u.hour:02d}",
            "responsavel": "Equipe INMET",
            "descricao": "",
        })
    return runs


def fetch_and_analyze_inmet_cartas(now_utc=None):
    """Coleta e analisa as 2 últimas Cartas Sinóticas oficiais (00 UTC / 12 UTC) do INMET."""

    now_u = now_utc or datetime.now(timezone.utc)
    _FETCH_ATTEMPTS.clear()
    IMG_MARINHA_DIR.mkdir(parents=True, exist_ok=True)
    CARTAS_RAW_DIR.mkdir(parents=True, exist_ok=True)

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    req_hdrs = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
        "Cache-Control": "no-cache",
        "Connection": "close",
        "Referer": INMET_PORTAL_URL,
        "Origin": "https://tempo.inmet.gov.br",
    }

    parsed_runs = []
    err_msg = None
    try:
        cb = int(now_u.timestamp())
        items = _fetch_inmet_json_resilient(f"{INMET_ANALISES_URL}?_cb={cb}", ctx, req_hdrs, timeout=22, retries=3)
        for it in (items if isinstance(items, list) else []):
            date_iso = str(it.get("data") or "").split("T")[0].strip()
            hh_raw = str(it.get("hora") or "").strip().zfill(2)
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_iso) or not hh_raw.isdigit():
                continue
            dt_u = datetime.strptime(f"{date_iso} {hh_raw}", "%Y-%m-%d %H").replace(tzinfo=timezone.utc)
            parsed_runs.append({
                "dt_u": dt_u,
                "date_iso": date_iso,
                "hh": hh_raw,
                "responsavel": str(it.get("responsavel") or "Equipe INMET").strip(),
                "descricao": str(it.get("descricao") or "").strip(),
            })
        parsed_runs.sort(key=lambda x: x["dt_u"], reverse=True)
    except Exception as e:
        err_msg = str(e)

    # Se /analises falhou momentaneamente, sonda diretamente a API de imagens apicommet nos últimos ciclos
    if not parsed_runs:
        parsed_runs = _build_direct_cycle_candidates(now_u)

    cartas_out = []
    keep_names = set()
    for run in parsed_runs[:4]:
        if len(cartas_out) >= 2:
            break
        dt_u = run["dt_u"]
        hh = run["hh"]
        canonical = f"INMET_{dt_u.strftime('%Y%m%d%H')}.png"
        raw_path = CARTAS_RAW_DIR / canonical
        img_url = INMET_CARTA_IMG_TMPL.format(date_iso=run["date_iso"], hh=hh)

        raw_bytes = None
        if raw_path.exists() and raw_path.stat().st_size >= 30000:
            raw_bytes = raw_path.read_bytes()
        else:
            try:
                raw_payload = _fetch_inmet_bytes_resilient(img_url, ctx, req_hdrs, timeout=30, retries=3)
                dec = _extract_carta_png(raw_payload)
                if dec:
                    raw_path.write_bytes(dec)
                    raw_bytes = dec
                else:
                    err_msg = err_msg or f"Resposta sem PNG valido para a carta {run['date_iso']} {hh} UTC"
                    print(f"[INMET SINÓTICA] {err_msg} ({len(raw_payload or b'')} bytes recebidos).")
            except Exception as ei:
                err_msg = err_msg or str(ei)

        if not raw_bytes:
            continue

        idx = len(cartas_out) + 1
        out_name = f"carta_sinotica_{idx}.png"
        out_path = IMG_MARINHA_DIR / out_name
        shutil.copy2(raw_path, out_path)
        keep_names.add(canonical)

        sz = _png_size(raw_bytes)

        analise = _parse_inmet_analise_descricao(run["descricao"], run["responsavel"], dt_u, img_size=sz)
        hh_str = f"{hh} UTC"
        cartas_out.append({
            "ordem": idx,
            "mais_recente": (idx == 1),
            "fonte": "INMET",
            "arquivo": canonical,
            "data_carta": dt_u.strftime("%d/%m/%Y"),
            "horario": f"{dt_u.strftime('%d/%m')} {hh_str}",
            "hora_utc": hh_str,
            "emitida_em_utc": dt_u.isoformat(),
            "responsavel": run["responsavel"],
            "url": INMET_PORTAL_URL,
            "api_imagem_url": img_url,
            "portal_url": INMET_PORTAL_URL,
            "imagem_local": f"img/marinha/{out_name}",
            "analise": analise,
        })

    if keep_names and CARTAS_RAW_DIR.exists():
        # Mantém até as 4 cartas INMET mais recentes em cartas_raw/ e remove C26... antigos da Marinha se houver substituição completa
        inmet_raws = sorted(CARTAS_RAW_DIR.glob("INMET_*.png"), reverse=True)
        allowed = {p.name for p in inmet_raws[:6]}
        for fp in CARTAS_RAW_DIR.iterdir():
            if fp.is_file() and fp.name not in allowed:
                try:
                    fp.unlink()
                except Exception:
                    pass

    if cartas_out:
        newest_expected = parsed_runs[0]["dt_u"] if parsed_runs else None
        got_newest = bool(
            newest_expected
            and cartas_out[0].get("emitida_em_utc") == newest_expected.isoformat()
        )
        status_override = None if got_newest else "degraded_cache"
        if not got_newest:
            print(
                f"[INMET SINÓTICA] Carta mais nova esperada ({newest_expected}) ainda nao obtida; "
                f"mantendo {cartas_out[0].get('horario')} e tentando de novo na proxima execucao."
            )
        resumo = _build_inmet_resumo(
            cartas_out, now_u, online_ok=got_newest, err_msg=err_msg, status_override=status_override
        )
        print(f"[INMET SINÓTICA] Sincronizadas {len(cartas_out)} carta(s) oficiais ({cartas_out[0]['horario']} · {cartas_out[0]['responsavel']}).")
        return cartas_out, resumo

    # Fallback para cache local se a API do INMET oscilar momentaneamente
    cache_path = DATA_DIR / "marinha_avisos.json"
    if cache_path.exists():
        try:
            prev = json.loads(cache_path.read_text(encoding="utf-8"))
            prev_cartas = [c for c in (prev.get("cartas_sinoticas") or []) if c.get("imagem_local")]
            if prev_cartas:
                resumo = _build_inmet_resumo(prev_cartas, now_u, online_ok=False, err_msg=err_msg)
                print(f"[INMET SINÓTICA] API indisponível ({err_msg}); preservando cache ({prev_cartas[0].get('horario')}).")
                return prev_cartas, resumo
        except Exception:
            pass

    return [], _build_inmet_resumo([], now_u, online_ok=False, err_msg=err_msg)


def sync_inmet_cartas_into_marinha_json(now_utc=None):
    """Atualiza cartas_sinoticas em data/marinha_avisos.json preservando os demais campos."""
    cartas_out, resumo = fetch_and_analyze_inmet_cartas(now_utc)
    mar_path = DATA_DIR / "marinha_avisos.json"
    if not cartas_out or not mar_path.exists():
        return False, cartas_out, resumo
    try:
        mar_data = json.loads(mar_path.read_text(encoding="utf-8"))
    except Exception:
        mar_data = {}
    existing_emit = str((((mar_data or {}).get("cartas_sinoticas") or [{}])[0]).get("emitida_em_utc") or "")
    fresh_emit = str(cartas_out[0].get("emitida_em_utc") or "")
    if fresh_emit and existing_emit and fresh_emit < existing_emit:
        print(f"[INMET SINÓTICA] Mantendo carta mais recente já publicada ({existing_emit} > {fresh_emit}).")
        return False, cartas_out, resumo
    changed = (
        fresh_emit != existing_emit
        or str((mar_data.get("cartas_sinoticas_resumo") or {}).get("portal_status") or "") != str(resumo.get("portal_status") or "")
    )
    mar_data["cartas_sinoticas"] = cartas_out
    mar_data["cartas_sinoticas_resumo"] = resumo
    if isinstance(mar_data.get("cartas_sinoticas_chm"), dict):
        try:
            try:
                from scripts.chm_carta_service import build_inmet_chm_comparison
            except ImportError:
                from chm_carta_service import build_inmet_chm_comparison
            comp_ic = build_inmet_chm_comparison(cartas_out, resumo, mar_data["cartas_sinoticas_chm"], now_utc=now_utc)
            mar_data["cartas_sinoticas_chm"]["comparativo_inmet_chm"] = comp_ic
            mar_data["comparativo_sinotico_inmet_chm"] = comp_ic
        except Exception:
            pass
    mar_path.write_text(json.dumps(mar_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return changed, cartas_out, resumo


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if "--update-json" in sys.argv:
        changed, cs, res = sync_inmet_cartas_into_marinha_json()
        print(f"[INMET SINÓTICA] --update-json concluído (changed={changed}, carta={res.get('carta_atual_horario')}, status={res.get('portal_status')}).")
    else:
        cs, res = fetch_and_analyze_inmet_cartas()
        print("RESUMO:", json.dumps(res, ensure_ascii=False, indent=2))
        if cs:
            print("C0 ANALISE:", json.dumps(cs[0]["analise"], ensure_ascii=False, indent=2))
