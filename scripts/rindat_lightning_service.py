#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Coletor e Analisador de Atividade Elétrica (Raios) — RINDAT (Rede Integrada Nacional de Detecção de Descargas Atmosféricas)
Fonte oficial: https://www.rindat.com.br/ (SIMEPAR · CEMIG · FURNAS · INPE/ELAT)

Endpoints abertos oficiais utilizados:
  - Carimbo de atualização ao vivo: https://rindat.com.br/riak/rindat/dataatualizacao/
  - Camadas TMS (WebMercator z=5..8, 256x256 PNG):
      * https://rindat.com.br/tms/1.0.0/raios0015/{z}/{x}/{y}.png  (-15 min até Agora)
      * https://rindat.com.br/tms/1.0.0/raios0030/{z}/{x}/{y}.png  (-30 min até -15 min)
      * https://rindat.com.br/tms/1.0.0/raios0045/{z}/{x}/{y}.png  (-45 min até -30 min)
      * https://rindat.com.br/tms/1.0.0/raios0060/{z}/{x}/{y}.png  (-60 min até -45 min)
      * https://rindat.com.br/tms/1.0.0/raio_interpolado/{z}/{x}/{y}.png (Intensidade de Ocorrências)

Gera data/rindat_raios.json com:
  - Leitura ao vivo da última hora (camadas TMS RINDAT)
  - Resumo acumulado de HOJE (resumo_hoje) + linha do tempo horária (historico_hoje)
  - Histórico consolidado dos últimos 7 dias (historico_7d), preservado entre atualizações
"""

import io
import json
import math
import re
import socket
import ssl
import subprocess
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
OUT_JSON = DATA_DIR / "rindat_raios.json"

RINDAT_PORTAL_URL = "https://www.rindat.com.br/"
RINDAT_TS_URL = "https://rindat.com.br/riak/rindat/dataatualizacao/"
RINDAT_TMS_BASE = "https://rindat.com.br/tms/1.0.0"

RO_LAT = -22.5269
RO_LON = -41.9450

ORIGIN_SHIFT = 20037508.342789244
Z_LEVEL = 8
RES_Z8 = 156543.03390625 / (2 ** Z_LEVEL)
TILE_SIZE = 256
SAMPLE_STEP = 4  # ~2,4 km por ponto de amostra

TILE_X_RANGE = (97, 98, 99)
TILE_Y_RANGE = (110, 111, 112)

WINDOW_LAYERS = [
    ("0_15", "raios0015", "Últimos 15 min", "#EF4444"),
    ("15_30", "raios0030", "15 a 30 min atrás", "#EAB308"),
    ("30_45", "raios0045", "30 a 45 min atrás", "#16A34A"),
    ("45_60", "raios0060", "45 a 60 min atrás", "#06B6D4"),
]

REFERENCE_CITIES = [
    {"nome": "Rio das Ostras", "regiao": "Município", "lat": -22.5269, "lon": -41.9450},
    {"nome": "Casimiro de Abreu", "regiao": "Baixada Litorânea", "lat": -22.4806, "lon": -42.2042},
    {"nome": "Barra de São João", "regiao": "Divisa Sul", "lat": -22.5960, "lon": -41.9940},
    {"nome": "Macaé", "regiao": "Norte Fluminense", "lat": -22.3708, "lon": -41.7869},
    {"nome": "Armação dos Búzios", "regiao": "Região dos Lagos", "lat": -22.7469, "lon": -41.8817},
    {"nome": "Cabo Frio", "regiao": "Região dos Lagos", "lat": -22.8794, "lon": -42.0189},
    {"nome": "São Pedro da Aldeia", "regiao": "Região dos Lagos", "lat": -22.8425, "lon": -42.1028},
    {"nome": "Silva Jardim", "regiao": "Baixada Litorânea", "lat": -22.6508, "lon": -42.3917},
    {"nome": "Araruama", "regiao": "Região dos Lagos", "lat": -22.8728, "lon": -42.3431},
    {"nome": "Nova Friburgo", "regiao": "Região Serrana", "lat": -22.2819, "lon": -42.5311},
    {"nome": "Campos dos Goytacazes", "regiao": "Norte Fluminense", "lat": -21.7545, "lon": -41.3244},
]

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Cache-Control": "no-cache",
    "Connection": "close",
}

INT_LABELS = {0: "Sem atividade", 1: "Fraca", 2: "Moderada", 3: "Forte"}
INT_RANK = {"Sem atividade": 0, "Fraca": 1, "Moderada": 2, "Forte": 3}
NIVEL_RANK = {"NORMAL": 0, "OBSERVAÇÃO": 1, "ATENÇÃO": 2, "ALTO": 3}


def _make_ssl_ctx():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _fetch_bytes(url, ctx, timeout=15, retries=2):
    orig_gai = socket.getaddrinfo

    def _ipv4_first(host, port, family=0, type=0, proto=0, flags=0):
        res = orig_gai(host, port, family, type, proto, flags)
        v4 = [r for r in res if r[0] == socket.AF_INET]
        return v4 if v4 else res

    last_err = None
    for attempt in range(retries):
        try:
            socket.getaddrinfo = _ipv4_first
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, context=ctx, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as he:
            if he.code == 404:
                return None
            last_err = he
            if attempt + 1 < retries:
                time.sleep(1.0)
        except Exception as exc:
            last_err = exc
            if attempt + 1 < retries:
                time.sleep(1.5)
        finally:
            socket.getaddrinfo = orig_gai
    if last_err:
        raise last_err
    return None


def _haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def _bearing_cardinal(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    deg = (math.degrees(math.atan2(y, x)) + 360.0) % 360.0
    dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
    return dirs[int((deg + 11.25) / 22.5) % 16], round(deg, 1)


def _tms_pixel_to_latlon(tx, ty, col, row):
    x_min = -ORIGIN_SHIFT + tx * TILE_SIZE * RES_Z8
    y_max = -ORIGIN_SHIFT + (ty + 1) * TILE_SIZE * RES_Z8
    mx = x_min + (col + 0.5) * RES_Z8
    my = y_max - (row + 0.5) * RES_Z8
    lon = mx * 180.0 / ORIGIN_SHIFT
    lat = math.degrees(2.0 * math.atan(math.exp(my * math.pi / ORIGIN_SHIFT)) - math.pi / 2.0)
    return lat, lon


def _classify_interp_rgb(r, g, b):
    """Classifica pixel da escala oficial RINDAT escala2.png (0=nenhum, 1=Fraca, 2=Moderada, 3=Forte)."""
    if r >= 120 and g <= 70 and b <= 45:
        return 3
    if r >= 200 and g <= 80 and (b <= 80 or b >= 180):
        return 3
    if r >= 160 and g >= 90 and b <= 90:
        return 2
    if b >= 120 or g >= 120:
        return 1
    return 1


def _build_sample_grid():
    import numpy as np

    step_n = TILE_SIZE // SAMPLE_STEP
    grid_h = len(TILE_Y_RANGE) * step_n
    grid_w = len(TILE_X_RANGE) * step_n
    lats = np.zeros((grid_h, grid_w), dtype=np.float64)
    lons = np.zeros((grid_h, grid_w), dtype=np.float64)

    y_desc = sorted(TILE_Y_RANGE, reverse=True)
    x_asc = sorted(TILE_X_RANGE)

    for iy, ty in enumerate(y_desc):
        for ix, tx in enumerate(x_asc):
            for sr in range(step_n):
                row = sr * SAMPLE_STEP + SAMPLE_STEP / 2.0
                for sc in range(step_n):
                    col = sc * SAMPLE_STEP + SAMPLE_STEP / 2.0
                    la, lo = _tms_pixel_to_latlon(tx, ty, col, row)
                    lats[iy * step_n + sr, ix * step_n + sc] = la
                    lons[iy * step_n + sr, ix * step_n + sc] = lo

    return lats, lons, x_asc, y_desc, step_n


def _haversine_grid_km(lat0, lon0, lats, lons):
    import numpy as np

    r = 6371.0
    p1 = math.radians(lat0)
    p2 = np.radians(lats)
    dp = np.radians(lats - lat0)
    dl = np.radians(lons - lon0)
    a = np.sin(dp / 2.0) ** 2 + math.cos(p1) * np.cos(p2) * np.sin(dl / 2.0) ** 2
    return 2.0 * r * np.arcsin(np.minimum(1.0, np.sqrt(a)))


def _parse_rindat_date_time(ts_str, fallback_dt_brt):
    """Extrai (data_iso, data_br, hora_brt) de '16/12/2026 15h00min'."""
    m = re.search(r"(\d{2})/(\d{2})/(\d{4})\s+(\d{2})h(\d{2})", str(ts_str or ""))
    if m:
        dd, mm, yyyy, hh, mi = m.groups()
        return f"{yyyy}-{mm}-{dd}", f"{dd}/{mm}/{yyyy}", f"{hh}:{mi}"
    return (
        fallback_dt_brt.strftime("%Y-%m-%d"),
        fallback_dt_brt.strftime("%d/%m/%Y"),
        fallback_dt_brt.strftime("%H:%M"),
    )


def _snapshot_to_history_entry(snap, fallback_dt_brt):
    ts_str = str(snap.get("rindat_atualizacao") or "").strip()
    data_iso, data_br, hora_brt = _parse_rindat_date_time(ts_str, fallback_dt_brt)
    res = snap.get("resumo_raios") or {}
    f15 = snap.get("foco_mais_proximo_15min") or snap.get("foco_mais_proximo_60min") or {}
    mun_ativos = [
        m.get("nome")
        for m in (snap.get("municipios_entorno") or [])
        if isinstance(m, dict) and float(m.get("cobertura_15min_pct") or 0) > 0
    ]
    return {
        "data_iso": data_iso,
        "data_br": data_br,
        "hora_brt": hora_brt,
        "rindat_atualizacao": ts_str or f"{data_br} {hora_brt.replace(':', 'h')}min",
        "nivel_risco": str(snap.get("nivel_risco") or "NORMAL"),
        "intensidade_15km": str(snap.get("intensidade_15km") or "Sem atividade"),
        "intensidade_50km": str(snap.get("intensidade_50km") or "Sem atividade"),
        "cobertura_15min_15km_pct": float(res.get("cobertura_15min_15km_pct") or 0.0),
        "cobertura_15min_50km_pct": float(res.get("cobertura_15min_50km_pct") or 0.0),
        "cobertura_60min_15km_pct": float(res.get("cobertura_60min_15km_pct") or 0.0),
        "cobertura_60min_50km_pct": float(res.get("cobertura_60min_50km_pct") or 0.0),
        "mais_proximo_km": f15.get("dist_km") if isinstance(f15, dict) else None,
        "mais_proximo_dir": f15.get("direcao") if isinstance(f15, dict) else None,
        "mais_proximo_ref": f15.get("referencia") if isinstance(f15, dict) else None,
        "municipios_ativos_15min": mun_ativos[:8],
    }


def _summarize_day_entries(data_iso, entries):
    if not entries:
        dd, mm, yyyy = data_iso[8:10], data_iso[5:7], data_iso[0:4]
        return {
            "data_iso": data_iso,
            "data_br": f"{dd}/{mm}/{yyyy}",
            "teve_atividade_hoje": False,
            "teve_atividade_municipio_15km": False,
            "pico_nivel": "NORMAL",
            "pico_intensidade_15km": "Sem atividade",
            "pico_intensidade_50km": "Sem atividade",
            "pico_cobertura_15km_pct": 0.0,
            "hora_pico_15km": None,
            "pico_cobertura_50km_pct": 0.0,
            "hora_pico_50km": None,
            "menor_distancia_km": None,
            "menor_distancia_dir": None,
            "menor_distancia_ref": None,
            "menor_distancia_hora": None,
            "primeiro_registro_ativo": None,
            "ultimo_registro_ativo": None,
            "total_leituras": 0,
            "leituras_com_raios": 0,
        }

    ordered = sorted(entries, key=lambda e: str(e.get("hora_brt") or ""))
    dd, mm, yyyy = data_iso[8:10], data_iso[5:7], data_iso[0:4]
    data_br = ordered[0].get("data_br") or f"{dd}/{mm}/{yyyy}"

    pico_nivel = "NORMAL"
    pico_int15 = "Sem atividade"
    pico_int50 = "Sem atividade"
    pico_c15 = 0.0
    hora_c15 = None
    pico_c50 = 0.0
    hora_c50 = None
    min_dist = None
    min_dir = None
    min_ref = None
    min_hora = None
    active_hours = []
    active_15_any = False
    active_50_any = False

    for e in ordered:
        h = str(e.get("hora_brt") or "")
        nv = str(e.get("nivel_risco") or "NORMAL")
        if NIVEL_RANK.get(nv, 0) > NIVEL_RANK.get(pico_nivel, 0):
            pico_nivel = nv

        i15 = str(e.get("intensidade_15km") or "Sem atividade")
        if INT_RANK.get(i15, 0) > INT_RANK.get(pico_int15, 0):
            pico_int15 = i15

        i50 = str(e.get("intensidade_50km") or "Sem atividade")
        if INT_RANK.get(i50, 0) > INT_RANK.get(pico_int50, 0):
            pico_int50 = i50

        c15 = max(float(e.get("cobertura_15min_15km_pct") or 0.0), float(e.get("cobertura_60min_15km_pct") or 0.0))
        c15_15 = float(e.get("cobertura_15min_15km_pct") or 0.0)
        c50_15 = float(e.get("cobertura_15min_50km_pct") or 0.0)
        c50 = max(c50_15, float(e.get("cobertura_60min_50km_pct") or 0.0))

        if c15_15 > pico_c15:
            pico_c15 = round(c15_15, 1)
            hora_c15 = h
        elif pico_c15 == 0.0 and c15 > 0.0:
            pico_c15 = round(c15, 1)
            hora_c15 = h

        if c50_15 > pico_c50:
            pico_c50 = round(c50_15, 1)
            hora_c50 = h
        elif pico_c50 == 0.0 and c50 > 0.0:
            pico_c50 = round(c50, 1)
            hora_c50 = h

        dk = e.get("mais_proximo_km")
        if dk is not None:
            dkf = float(dk)
            if min_dist is None or dkf < min_dist:
                min_dist = round(dkf, 1)
                min_dir = e.get("mais_proximo_dir")
                min_ref = e.get("mais_proximo_ref")
                min_hora = h

        if c15 > 0.0:
            active_15_any = True
        if c50 > 0.0 or nv != "NORMAL":
            active_50_any = True
            if h:
                active_hours.append(h)

    return {
        "data_iso": data_iso,
        "data_br": data_br,
        "teve_atividade_hoje": active_50_any,
        "teve_atividade_municipio_15km": active_15_any,
        "pico_nivel": pico_nivel,
        "pico_intensidade_15km": pico_int15,
        "pico_intensidade_50km": pico_int50,
        "pico_cobertura_15km_pct": pico_c15,
        "hora_pico_15km": hora_c15,
        "pico_cobertura_50km_pct": pico_c50,
        "hora_pico_50km": hora_c50,
        "menor_distancia_km": min_dist,
        "menor_distancia_dir": min_dir,
        "menor_distancia_ref": min_ref,
        "menor_distancia_hora": min_hora,
        "primeiro_registro_ativo": active_hours[0] if active_hours else None,
        "ultimo_registro_ativo": active_hours[-1] if active_hours else None,
        "total_leituras": len(ordered),
        "leituras_com_raios": len(active_hours),
    }


def _seed_entries_from_git(today_iso, fallback_dt_brt):
    """Recupera snapshots reais de data/rindat_raios.json já gravados no histórico git de hoje."""
    seeded = {}
    try:
        revs = subprocess.check_output(
            ["git", "log", "-n", "25", "--format=%H", "--", "data/rindat_raios.json"],
            cwd=BASE_DIR,
            stderr=subprocess.DEVNULL,
        ).decode("utf-8", errors="ignore").splitlines()
    except Exception:
        return []

    for rev in revs:
        try:
            raw = subprocess.check_output(
                ["git", "show", f"{rev}:data/rindat_raios.json"],
                cwd=BASE_DIR,
                stderr=subprocess.DEVNULL,
            ).decode("utf-8", errors="ignore")
            snap = json.loads(raw)
            entry = _snapshot_to_history_entry(snap, fallback_dt_brt)
            if entry["data_iso"] == today_iso:
                key = entry["hora_brt"]
                if key not in seeded:
                    seeded[key] = entry
        except Exception:
            continue
    return [seeded[k] for k in sorted(seeded.keys())]


def collect_rindat_raios(seed_from_git=False):
    import numpy as np
    from PIL import Image

    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc - timedelta(hours=3)
    today_iso = now_brt.strftime("%Y-%m-%d")
    ctx = _make_ssl_ctx()
    cb = int(now_utc.timestamp())

    # Carrega histórico pré-existente para não perder registros de horas anteriores do mesmo dia
    prev_json = {}
    if OUT_JSON.exists():
        try:
            prev_json = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except Exception:
            prev_json = {}

    rindat_ts_str = ""
    ts_err = None
    try:
        raw_ts = _fetch_bytes(f"{RINDAT_TS_URL}?_cb={cb}", ctx, timeout=15, retries=3)
        if raw_ts:
            rindat_ts_str = raw_ts.decode("utf-8", errors="replace").strip()
    except Exception as e:
        ts_err = str(e)

    lats, lons, x_asc, y_desc, step_n = _build_sample_grid()
    grid_h, grid_w = lats.shape
    dist_ro = _haversine_grid_km(RO_LAT, RO_LON, lats, lons)

    masks_by_win = {}
    tiles_ok = 0
    tile_errors = 0

    for win_key, layer_name, _, _ in WINDOW_LAYERS:
        m_grid = np.zeros((grid_h, grid_w), dtype=bool)
        for iy, ty in enumerate(y_desc):
            for ix, tx in enumerate(x_asc):
                url = f"{RINDAT_TMS_BASE}/{layer_name}/{Z_LEVEL}/{tx}/{ty}.png?_cb={cb}"
                try:
                    raw = _fetch_bytes(url, ctx, timeout=12, retries=2)
                    if not raw:
                        continue
                    tiles_ok += 1
                    im = Image.open(io.BytesIO(raw)).convert("RGBA")
                    arr = np.array(im)
                    a_blk = (arr[:, :, 3] > 25).reshape(step_n, SAMPLE_STEP, step_n, SAMPLE_STEP).mean(axis=(1, 3))
                    m_grid[iy * step_n : (iy + 1) * step_n, ix * step_n : (ix + 1) * step_n] = a_blk >= 0.25
                except Exception:
                    tile_errors += 1
        masks_by_win[win_key] = m_grid

    interp_lvl_grid = np.zeros((grid_h, grid_w), dtype=np.uint8)
    for iy, ty in enumerate(y_desc):
        for ix, tx in enumerate(x_asc):
            url = f"{RINDAT_TMS_BASE}/raio_interpolado/{Z_LEVEL}/{tx}/{ty}.png?_cb={cb}"
            try:
                raw = _fetch_bytes(url, ctx, timeout=12, retries=2)
                if not raw:
                    continue
                im = Image.open(io.BytesIO(raw)).convert("RGBA")
                arr = np.array(im)
                sub = arr[SAMPLE_STEP // 2 :: SAMPLE_STEP, SAMPLE_STEP // 2 :: SAMPLE_STEP]
                ys, xs = np.where(sub[:, :, 3] > 25)
                blk = np.zeros((step_n, step_n), dtype=np.uint8)
                for sy, sx in zip(ys.tolist(), xs.tolist()):
                    r, g, b = int(sub[sy, sx, 0]), int(sub[sy, sx, 1]), int(sub[sy, sx, 2])
                    blk[sy, sx] = _classify_interp_rgb(r, g, b)
                interp_lvl_grid[iy * step_n : (iy + 1) * step_n, ix * step_n : (ix + 1) * step_n] = blk
            except Exception:
                pass

    mask_15 = masks_by_win["0_15"]
    mask_30 = masks_by_win["15_30"]
    mask_60_union = mask_15 | mask_30 | masks_by_win["30_45"] | masks_by_win["45_60"]

    def _coverage_pct(mask, dist_arr, radius_km):
        in_rad = dist_arr <= radius_km
        tot = int(in_rad.sum())
        if tot == 0:
            return 0.0
        return round(float((mask & in_rad).sum()) * 100.0 / tot, 1)

    def _nearest_in_mask(mask, label):
        if not mask.any():
            return None
        masked_d = np.where(mask, dist_ro, 1e9)
        flat_idx = int(np.argmin(masked_d))
        r_i, c_i = divmod(flat_idx, grid_w)
        dkm = float(masked_d[r_i, c_i])
        if dkm > 180.0:
            return None
        la, lo = float(lats[r_i, c_i]), float(lons[r_i, c_i])
        card, az = _bearing_cardinal(RO_LAT, RO_LON, la, lo)
        best_c = min(REFERENCE_CITIES, key=lambda c: _haversine_km(la, lo, c["lat"], c["lon"]))
        return {
            "dist_km": round(dkm, 1),
            "direcao": card,
            "azimute": az,
            "lat": round(la, 4),
            "lon": round(lo, 4),
            "janela": label,
            "referencia": best_c["nome"],
        }

    def _max_intensity(dist_arr, radius_km):
        in_rad = dist_arr <= radius_km
        if not in_rad.any():
            return 0
        return int(interp_lvl_grid[in_rad].max())

    janelas_out = []
    for win_key, layer_name, win_label, color_hex in WINDOW_LAYERS:
        m = masks_by_win[win_key]
        wn = _nearest_in_mask(m, win_label)
        janelas_out.append({
            "id": win_key,
            "layer": layer_name,
            "label": win_label,
            "cor_hex": color_hex,
            "cobertura_15km_pct": _coverage_pct(m, dist_ro, 15.0),
            "cobertura_30km_pct": _coverage_pct(m, dist_ro, 30.0),
            "cobertura_50km_pct": _coverage_pct(m, dist_ro, 50.0),
            "cobertura_100km_pct": _coverage_pct(m, dist_ro, 100.0),
            "ativa_15km": bool((m & (dist_ro <= 15.0)).any()),
            "ativa_30km": bool((m & (dist_ro <= 30.0)).any()),
            "ativa_50km": bool((m & (dist_ro <= 50.0)).any()),
            "mais_proximo_km": wn["dist_km"] if wn else None,
            "mais_proximo_dir": wn["direcao"] if wn else None,
            "mais_proximo_ref": wn["referencia"] if wn else None,
        })

    nearest_15 = _nearest_in_mask(mask_15, "Últimos 15 min")
    nearest_60 = _nearest_in_mask(mask_60_union, "Última hora")

    cov15_15 = _coverage_pct(mask_15, dist_ro, 15.0)
    cov15_30 = _coverage_pct(mask_15, dist_ro, 30.0)
    cov15_50 = _coverage_pct(mask_15, dist_ro, 50.0)
    cov15_100 = _coverage_pct(mask_15, dist_ro, 100.0)
    cov30_50 = _coverage_pct(mask_30, dist_ro, 50.0)
    cov60_15 = _coverage_pct(mask_60_union, dist_ro, 15.0)
    cov60_30 = _coverage_pct(mask_60_union, dist_ro, 30.0)
    cov60_50 = _coverage_pct(mask_60_union, dist_ro, 50.0)
    cov60_100 = _coverage_pct(mask_60_union, dist_ro, 100.0)

    int_15 = _max_intensity(dist_ro, 15.0)
    int_30 = _max_intensity(dist_ro, 30.0)
    int_50 = _max_intensity(dist_ro, 50.0)
    int_100 = _max_intensity(dist_ro, 100.0)

    if cov60_50 == 0.0:
        tendencia = "Sem atividade"
    elif cov15_50 > cov30_50 + 5.0:
        tendencia = "Aumentando"
    elif cov15_50 < cov30_50 - 5.0:
        tendencia = "Em redução"
    else:
        tendencia = "Estável"

    if cov15_15 > 0.0:
        nivel = "ALTO"
        nivel_titulo = "Descargas ativas sobre ou adjacentes a Rio das Ostras (< 15 km)"
        nivel_desc = "A rede RINDAT detectou atividade elétrica nos últimos 15 minutos no entorno imediato do município. Evite praias, áreas abertas e estruturas metálicas."
    elif cov15_30 > 0.0 or cov60_15 > 0.0:
        nivel = "ATENÇÃO"
        nivel_titulo = "Atividade elétrica próxima na Região dos Lagos / entorno (15 a 30 km)"
        nivel_desc = "Células com raios ativas em municípios vizinhos ou em deslocamento próximo a Rio das Ostras. Acompanhe o mapa ao vivo."
    elif cov60_50 > 0.0:
        nivel = "OBSERVAÇÃO"
        nivel_titulo = "Instabilidades elétricas detectadas na região (30 a 50 km)"
        nivel_desc = "Raios registrados na última hora no entorno regional, sem núcleo imediato sobre a área urbana de Rio das Ostras."
    else:
        nivel = "NORMAL"
        nivel_titulo = "Sem atividade elétrica na última hora (raio de 50 km)"
        nivel_desc = "A rede RINDAT não detectou descargas atmosféricas próximas a Rio das Ostras nos últimos 60 minutos."

    municipios_out = []
    for city in REFERENCE_CITIES:
        clat, clon = city["lat"], city["lon"]
        dist_c = _haversine_grid_km(clat, clon, lats, lons)
        dist_ro_c = round(_haversine_km(RO_LAT, RO_LON, clat, clon), 1)
        card_ro, _ = _bearing_cardinal(RO_LAT, RO_LON, clat, clon) if dist_ro_c > 0.5 else ("Local", 0.0)
        c15_pct = _coverage_pct(mask_15, dist_c, 15.0)
        c60_pct = _coverage_pct(mask_60_union, dist_c, 15.0)
        c_int = _max_intensity(dist_c, 15.0)

        if c15_pct > 0.0 and c_int >= 3:
            st_lbl = "Forte agora"
        elif c15_pct > 0.0:
            st_lbl = "Ativa (15 min)"
        elif c60_pct > 0.0:
            st_lbl = "Última hora"
        else:
            st_lbl = "Sem registros"

        municipios_out.append({
            "nome": city["nome"],
            "regiao": city["regiao"],
            "lat": clat,
            "lon": clon,
            "dist_ro_km": dist_ro_c,
            "direcao_ro": card_ro,
            "cobertura_15min_pct": c15_pct,
            "cobertura_60min_pct": c60_pct,
            "intensidade": INT_LABELS[c_int],
            "intensidade_nivel": c_int,
            "status": st_lbl,
        })

    municipios_out.sort(
        key=lambda m: (
            0 if m["nome"] == "Rio das Ostras" else 1,
            -m["cobertura_15min_pct"],
            -m["intensidade_nivel"],
            -m["cobertura_60min_pct"],
            m["dist_ro_km"],
        )
    )

    payload = {
        "fonte": "RINDAT — Rede Integrada Nacional de Detecção de Descargas Atmosféricas",
        "instituicoes": ["SIMEPAR", "CEMIG", "FURNAS", "INPE / ELAT"],
        "portal_url": RINDAT_PORTAL_URL,
        "tms_base_url": RINDAT_TMS_BASE,
        "timestamp_endpoint": RINDAT_TS_URL,
        "rindat_atualizacao": rindat_ts_str or now_brt.strftime("%d/%m/%Y %Hh%Mmin"),
        "coletado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M"),
        "coletado_em_utc": now_utc.isoformat(),
        "online": bool(rindat_ts_str or tiles_ok > 0),
        "erro_coleta": ts_err if (not rindat_ts_str and tiles_ok == 0) else None,
        "centro_referencia": {"nome": "Rio das Ostras", "lat": RO_LAT, "lon": RO_LON},
        "nivel_risco": nivel,
        "nivel_titulo": nivel_titulo,
        "nivel_descricao": nivel_desc,
        "tendencia_50km": tendencia,
        "intensidade_15km": INT_LABELS[int_15],
        "intensidade_30km": INT_LABELS[int_30],
        "intensidade_50km": INT_LABELS[int_50],
        "intensidade_100km": INT_LABELS[int_100],
        "resumo_raios": {
            "cobertura_15min_15km_pct": cov15_15,
            "cobertura_15min_30km_pct": cov15_30,
            "cobertura_15min_50km_pct": cov15_50,
            "cobertura_15min_100km_pct": cov15_100,
            "cobertura_60min_15km_pct": cov60_15,
            "cobertura_60min_30km_pct": cov60_30,
            "cobertura_60min_50km_pct": cov60_50,
            "cobertura_60min_100km_pct": cov60_100,
        },
        "foco_mais_proximo_15min": nearest_15,
        "foco_mais_proximo_60min": nearest_60,
        "janelas": janelas_out,
        "municipios_entorno": municipios_out,
        "tiles_lidos": tiles_ok,
        "tiles_erro": tile_errors,
    }

    # --- Persistência do Histórico de Hoje (historico_hoje) + Últimos 7 Dias (historico_7d) ---
    cur_entry = _snapshot_to_history_entry(payload, now_brt)
    cur_date_iso = cur_entry["data_iso"]

    prev_hist_hoje = [e for e in (prev_json.get("historico_hoje") or []) if isinstance(e, dict)]
    prev_hist_7d = [d for d in (prev_json.get("historico_7d") or []) if isinstance(d, dict) and d.get("data_iso")]

    # Agrupa registros anteriores por data_iso (para arquivar dias encerrados em historico_7d)
    by_day = {}
    for e in prev_hist_hoje:
        di = str(e.get("data_iso") or "")
        if di:
            by_day.setdefault(di, []).append(e)

    hist_7d_map = {str(d["data_iso"]): d for d in prev_hist_7d}
    for di, ents in by_day.items():
        if di != cur_date_iso:
            hist_7d_map[di] = _summarize_day_entries(di, ents)

    today_map = {str(e.get("hora_brt") or ""): e for e in by_day.get(cur_date_iso, []) if e.get("hora_brt")}

    # Caso ainda não haja histórico de hoje ou solicitado --seed-from-git, recupera capturas reais de hoje no git
    if seed_from_git or not today_map:
        for se in _seed_entries_from_git(cur_date_iso, now_brt):
            hk = str(se.get("hora_brt") or "")
            if hk and hk not in today_map:
                today_map[hk] = se

    # Registra leitura atual
    today_map[cur_entry["hora_brt"]] = cur_entry
    historico_hoje = [today_map[k] for k in sorted(today_map.keys())]
    resumo_hoje = _summarize_day_entries(cur_date_iso, historico_hoje)

    # Atualiza resumo de hoje também na lista de 7 dias
    hist_7d_map[cur_date_iso] = resumo_hoje
    historico_7d = [hist_7d_map[k] for k in sorted(hist_7d_map.keys(), reverse=True)[:7]]

    payload["resumo_hoje"] = resumo_hoje
    payload["historico_hoje"] = historico_hoje
    payload["historico_7d"] = historico_7d

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"[RINDAT RAIOS] Atualizado {OUT_JSON.name} | RINDAT={payload['rindat_atualizacao']} | "
        f"Agora={nivel} ({cov15_15}%) | PicoHoje={resumo_hoje['pico_nivel']} "
        f"({resumo_hoje['pico_cobertura_15km_pct']}% @ {resumo_hoje['hora_pico_15km']}) | "
        f"LeiturasHoje={len(historico_hoje)}"
    )
    return payload


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    collect_rindat_raios(seed_from_git=("--seed-from-git" in sys.argv))
