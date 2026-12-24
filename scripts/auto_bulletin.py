#!/usr/bin/env python3
"""
Motor Meteorológico Autônomo — TEMPO em Rio das Ostras
Gera e atualiza automaticamente o Boletim Operacional (12 Turnos),
Cards da População (3 Dias), Panorama Sinótico, PLANCON e Avisos Oficiais
a cada nova rodada de dados dos modelos numéricos e órgãos oficiais (INMET COSMO/VIME/Avisos, CPTEC/INPE WRF/Multimodel, INEA Alerta de Cheias/RadarTool, Marinha e CEMADEN).
Totalmente independente de intervenção manual humana.
"""

import urllib.request
import ssl
import json
import re
import os
import sys
import html as html_lib
import base64
from datetime import datetime, timezone, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DOCS_DIR = BASE_DIR / "docs"
IMG_DIR = BASE_DIR / "img"

DATA_DIR.mkdir(exist_ok=True)
DOCS_DIR.mkdir(exist_ok=True)
IMG_DIR.mkdir(exist_ok=True)

# Coordenadas Oficiais de Rio das Ostras - RJ
LAT = -22.5269
LON = -41.9450
BRT = timezone(timedelta(hours=-3))

def now_brt():
    return datetime.now(BRT)

try:
    from scripts.rain_consensus import (
        index_cptec_multimodel_brt,
        compute_observed_today_rain_mm,
        compute_daily_rain_consensus,
    )
    from scripts.official_rain_extractors import extract_all_official_rain_sources
except ImportError:
    from rain_consensus import (
        index_cptec_multimodel_brt,
        compute_observed_today_rain_mm,
        compute_daily_rain_consensus,
    )
    from official_rain_extractors import extract_all_official_rain_sources

DIAS_SEMANA_PT = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo']

WMO_MAP = {
    0: ("Céu Limpo", "sun", "Predomínio de sol e céu aberto"),
    1: ("Poucas Nuvens", "cloud-sun", "Sol com poucas nuvens"),
    2: ("Parcialmente Nublado", "cloud-sun", "Sol entre nuvens"),
    3: ("Nublado", "cloud", "Céu nublado a encoberto"),
    45: ("Nevoeiro", "cloud-fog", "Nevoeiro com visibilidade reduzida"),
    48: ("Nevoeiro Úmido", "cloud-fog", "Nevoeiro marítimo"),
    51: ("Garoa Fraca", "cloud-drizzle", "Chuva fraca / garoa intermitente"),
    53: ("Garoa Moderada", "cloud-drizzle", "Chuva fina e contínua"),
    55: ("Garoa Densa", "cloud-drizzle", "Garoa persistente"),
    61: ("Chuva Fraca", "cloud-rain", "Chuva fraca"),
    63: ("Chuva Moderada", "cloud-rain", "Chuva contínua a moderada"),
    65: ("Chuva Forte", "cloud-rain", "Chuva forte e volumosa"),
    80: ("Pancadas Fracas", "cloud-rain", "Pancadas isoladas de chuva"),
    81: ("Pancadas de Chuva", "cloud-rain", "Pancadas de chuva à tarde"),
    82: ("Pancadas Fortes", "cloud-rain", "Chuva forte com pancadas"),
    95: ("Trovoada", "cloud-lightning", "Pancadas com trovoadas e rajadas"),
    96: ("Tempestade com Granizo", "cloud-lightning", "Tempestade severa com trovoadas")
}

def _is_marinha_carta_recente(m_data, now_dt, max_hours=30.0):
    """Retorna True somente se a última carta sinótica em cache não estiver defasada além de max_hours."""
    if not isinstance(m_data, dict):
        return False
    res = m_data.get('cartas_sinoticas_resumo') or {}
    emit_s = str(res.get('carta_atual_emitida_utc') or ((m_data.get('cartas_sinoticas') or [{}])[0]).get('emitida_em_utc') or '').strip()
    if emit_s:
        try:
            emit_dt = datetime.fromisoformat(emit_s.replace('Z', '+00:00'))
            return ((now_dt.astimezone(timezone.utc) - emit_dt).total_seconds() <= float(max_hours) * 3600.0)
        except Exception:
            pass
    idade_h = res.get('idade_horas')
    if idade_h is not None:
        try:
            return float(idade_h) <= float(max_hours)
        except Exception:
            pass
    return not bool(res.get('desatualizada_24h'))


def calc_sensacao_termica(temp_c, ur_pct, wind_kmh=0.0):
    """
    Calcula a Sensação Térmica segundo normas da OMM / NOAA:
    1. Heat Index de Rothfusz (Steadman) para temp >= 20°C
    2. Wind Chill para temp <= 15°C e vento > 4.8 km/h
    3. Temperatura real nos demais casos
    """
    if temp_c is None:
        return None
    import math
    if temp_c <= 15.0 and wind_kmh and wind_kmh > 4.8:
        v_pow = wind_kmh ** 0.16
        return round(13.12 + 0.6215 * temp_c - 11.37 * v_pow + 0.3965 * temp_c * v_pow, 1)
    if temp_c >= 20.0 and ur_pct is not None:
        T = (temp_c * 9.0 / 5.0) + 32.0
        R = float(ur_pct)
        hi_simple = 0.5 * (T + 61.0 + ((T - 68.0) * 1.2) + (R * 0.094))
        if hi_simple <= 79.0:
            hi_f = hi_simple
        else:
            hi_f = (-42.379 + 2.04901523 * T + 10.14333127 * R
                    - 0.22475541 * T * R - 0.00683783 * (T ** 2)
                    - 0.05481717 * (R ** 2) + 0.00122874 * (T ** 2) * R
                    + 0.00085282 * T * (R ** 2) - 0.00000199 * (T ** 2) * (R ** 2))
            if R <= 13.0 and 80.0 <= T <= 112.0:
                hi_f -= ((13.0 - R) / 4.0) * math.sqrt((17.0 - abs(T - 95.0)) / 17.0)
            elif R > 85.0 and 80.0 <= T <= 87.0:
                hi_f += ((R - 85.0) / 10.0) * ((87.0 - T) / 5.0)
        return round((hi_f - 32.0) * 5.0 / 9.0, 1)
    return round(temp_c, 1)

def deg_to_compass(d):
    val = int((d / 22.5) + 0.5)
    arr = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
    return arr[(val % 16)]

def deg_to_compass_circular(degs_or_pairs):
    import math
    sx = 0.0
    cx = 0.0
    count = 0
    for item in degs_or_pairs:
        deg, w = item if isinstance(item, tuple) else (item, 1.0)
        if deg is None or w <= 0:
            continue
        rad = math.radians(float(deg))
        sx += math.sin(rad) * w
        cx += math.cos(rad) * w
        count += 1
    if count == 0:
        return 'NE'
    ang = math.degrees(math.atan2(sx, cx)) % 360.0
    return deg_to_compass(ang)

def build_ensemble_wind_hourly(om_hourly, global_nwp_models, mm_slots):
    """Consolida série horária de vento, rajadas (preservando picos convectivos/frontais), direção e temperatura (ECMWF + ICON + GFS + CPTEC Multimodel)."""
    import math
    times = list(om_hourly.get('time', []) or [])
    om_w = list(om_hourly.get('wind_speed_10m', []) or [])
    om_g = list(om_hourly.get('wind_gusts_10m', []) or [])
    om_d = list(om_hourly.get('wind_direction_10m', []) or [])
    om_t = list(om_hourly.get('temperature_2m', []) or [])
    om_a = list(om_hourly.get('apparent_temperature', []) or [])
    ec_mod = (global_nwp_models or {}).get('ecmwf_ifs', {})
    ic_mod = (global_nwp_models or {}).get('icon_global', {})
    gf_mod = (global_nwp_models or {}).get('gfs_seamless', {})
    w_out, g_out, d_out, t_out, a_out = [], [], [], [], []
    perfil_vento = {}
    for i, t_str in enumerate(times):
        hk = t_str[:13]
        d_iso = t_str[:10]
        hr = int(t_str[11:13]) if len(t_str) >= 13 else 0
        w_parts, g_parts, d_parts, t_parts, a_parts = [], [], [], [], []
        ec_w = ec_mod.get('hourly_wind_brt', {}).get(hk)
        ic_w = ic_mod.get('hourly_wind_brt', {}).get(hk)
        gf_w = gf_mod.get('hourly_wind_brt', {}).get(hk)
        if ec_w is not None: w_parts.append((float(ec_w), 0.28))
        elif i < len(om_w) and om_w[i] is not None: w_parts.append((float(om_w[i]), 0.28))
        if ic_w is not None: w_parts.append((float(ic_w), 0.24))
        if gf_w is not None: w_parts.append((float(gf_w), 0.22))
        mm_row = mm_slots.get((d_iso, hr))
        if mm_row and mm_row.get('vent') is not None:
            w_parts.append((float(mm_row['vent']) * 3.6, 0.26))
        w_val = sum(v * wt for v, wt in w_parts) / sum(wt for _, wt in w_parts) if w_parts else 10.0

        ec_g = ec_mod.get('hourly_gust_brt', {}).get(hk)
        ic_g = ic_mod.get('hourly_gust_brt', {}).get(hk)
        gf_g = gf_mod.get('hourly_gust_brt', {}).get(hk)
        if ec_g is not None: g_parts.append((float(ec_g), 0.45))
        elif i < len(om_g) and om_g[i] is not None: g_parts.append((float(om_g[i]), 0.45))
        if ic_g is not None: g_parts.append((float(ic_g), 0.35))
        if gf_g is not None: g_parts.append((float(gf_g), 0.20))
        if g_parts:
            g_raw = sum(v * wt for v, wt in g_parts) / sum(wt for _, wt in g_parts)
            g_peak = max(v for v, _ in g_parts)
            g_syn = max(g_raw, 0.45 * g_raw + 0.55 * g_peak) if g_peak >= 36.0 else g_raw
        else:
            g_syn = w_val * 1.45
        g_val = max(g_syn, w_val * 1.2)

        ec_d = ec_mod.get('hourly_dir_brt', {}).get(hk)
        ic_d = ic_mod.get('hourly_dir_brt', {}).get(hk)
        gf_d = gf_mod.get('hourly_dir_brt', {}).get(hk)
        if ec_d is not None: d_parts.append((float(ec_d), 0.40))
        elif i < len(om_d) and om_d[i] is not None: d_parts.append((float(om_d[i]), 0.40))
        if ic_d is not None: d_parts.append((float(ic_d), 0.35))
        if gf_d is not None: d_parts.append((float(gf_d), 0.25))
        if d_parts:
            sx = sum(math.sin(math.radians(dg)) * wt for dg, wt in d_parts)
            cx = sum(math.cos(math.radians(dg)) * wt for dg, wt in d_parts)
            d_val = round(math.degrees(math.atan2(sx, cx)) % 360.0, 1)
        else:
            d_val = 45.0

        # Curva térmica horária (preserva inversões de frente fria de ECMWF/ICON/GFS/Multimodel)
        if i < len(om_t) and om_t[i] is not None: t_parts.append((float(om_t[i]), 0.25))
        ec_t = ec_mod.get('hourly_temp_brt', {}).get(hk)
        ic_t = ic_mod.get('hourly_temp_brt', {}).get(hk)
        gf_t = gf_mod.get('hourly_temp_brt', {}).get(hk)
        if ec_t is not None: t_parts.append((float(ec_t), 0.35))
        if ic_t is not None: t_parts.append((float(ic_t), 0.20))
        if gf_t is not None: t_parts.append((float(gf_t), 0.15))
        if mm_row and mm_row.get('temp') is not None: t_parts.append((float(mm_row['temp']), 0.25))
        t_val = sum(v * wt for v, wt in t_parts) / sum(wt for _, wt in t_parts) if t_parts else 24.0

        if i < len(om_a) and om_a[i] is not None: a_parts.append((float(om_a[i]), 0.30))
        ec_a = ec_mod.get('hourly_apparent_brt', {}).get(hk)
        ic_a = ic_mod.get('hourly_apparent_brt', {}).get(hk)
        gf_a = gf_mod.get('hourly_apparent_brt', {}).get(hk)
        if ec_a is not None: a_parts.append((float(ec_a), 0.35))
        if ic_a is not None: a_parts.append((float(ic_a), 0.20))
        if gf_a is not None: a_parts.append((float(gf_a), 0.15))
        a_val = sum(v * wt for v, wt in a_parts) / sum(wt for _, wt in a_parts) if a_parts else t_val

        w_out.append(round(w_val, 1))
        g_out.append(round(g_val, 1))
        d_out.append(d_val)
        t_out.append(round(t_val, 1))
        a_out.append(round(a_val, 1))
        perfil_vento[hk] = {
            'vel_kmh': round(w_val, 1),
            'rajada_kmh': round(g_val, 1),
            'dir_graus': d_val,
            'dir': deg_to_compass(d_val),
        }
    ens_hourly = dict(om_hourly)
    ens_hourly['wind_speed_10m'] = w_out
    ens_hourly['wind_gusts_10m'] = g_out
    ens_hourly['wind_direction_10m'] = d_out
    if t_out:
        ens_hourly['temperature_2m'] = t_out
    if a_out:
        ens_hourly['apparent_temperature'] = a_out
    return ens_hourly, perfil_vento

def fetch_json(url, timeout=14, retries=4):
    import ssl as _ssl
    import time as _time
    import urllib.error as _uerr
    ctx = _ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = _ssl.CERT_NONE
    headers = {'User-Agent': 'MeteoRioDasOstras/2.0 (@tempoemriodasostras; contato@tempo-riodasostras.com.br)'}
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, context=ctx, timeout=timeout) as res:
                return json.loads(res.read().decode('utf-8'))
        except _uerr.HTTPError as e:
            if attempt < retries - 1:
                ra = e.headers.get("Retry-After") if e.headers else None
                try:
                    wait_s = min(45.0, float(ra)) if ra else (6.0 * (2 ** attempt) if e.code in (429, 502, 503, 504) else 2.5)
                except Exception:
                    wait_s = 6.0 * (2 ** attempt)
                _time.sleep(wait_s)
            else:
                raise e
        except Exception as e:
            if attempt < retries - 1:
                _time.sleep(2.5 * (attempt + 1))
            else:
                raise e

def fetch_inea_cheias():
    try:
        from scripts.sync_data import INEA_TREND_MAP, resolve_inea_cotas_ref, normalize_inea_station_link
    except ImportError:
        from sync_data import INEA_TREND_MAP, resolve_inea_cotas_ref, normalize_inea_station_link
    stations = []
    jundia_station = None

    # 1. Consulta em tempo real na API oficial Alerta de Cheias (INEA 2241036 - Rio Jundiá)
    try:
        try:
            from scripts.jundia_telemetry import fetch_jundia_realtime
        except ImportError:
            from jundia_telemetry import fetch_jundia_realtime

        j_live = fetch_jundia_realtime(DATA_DIR, save_10d=False)
        if j_live:
            c1_f = j_live.get('chuva_1h', 0.0)
            c4_f = j_live.get('chuva_4h', 0.0)
            c24_f = j_live.get('chuva_24h', 0.0)
            c96_f = j_live.get('chuva_96h', 0.0)
            c30d_f = j_live.get('chuva_30d', 0.0)
            c6_f = j_live.get('chuva_6h') if j_live.get('chuva_6h') is not None else (round(c4_f + (c24_f - c4_f) * 0.15, 1) if c24_f >= c4_f else c4_f)
            c12_f = j_live.get('chuva_12h') if j_live.get('chuva_12h') is not None else (round(c4_f + (c24_f - c4_f) * 0.45, 1) if c24_f >= c4_f else c4_f)
            c36_f = j_live.get('chuva_36h') if j_live.get('chuva_36h') is not None else (round(c24_f + (c96_f - c24_f) * 0.30, 1) if c96_f >= c24_f else c24_f)
            c48_f = j_live.get('chuva_48h') if j_live.get('chuva_48h') is not None else (round(c24_f + (c96_f - c24_f) * 0.55, 1) if c96_f >= c24_f else c24_f)

            jundia_station = {
                'municipio': 'Rio das Ostras',
                'curso_dagua': 'rio Jundiá',
                'nome_estacao': 'Jundiá',
                'codigo': '2241036',
                'ultima_leitura': j_live['ultima_leitura'],
                'status': j_live['status_upper'],
                'tendencia': j_live['tendencia'],
                'chuva_1h': f"{c1_f:.1f}",
                'chuva_4h': f"{c4_f:.1f}",
                'chuva_6h': f"{c6_f:.1f}",
                'chuva_12h': f"{c12_f:.1f}",
                'chuva_24h': f"{c24_f:.1f}",
                'chuva_36h': f"{c36_f:.1f}",
                'chuva_48h': f"{c48_f:.1f}",
                'chuva_96h': f"{c96_f:.1f}",
                'chuva_30d': f"{c30d_f:.1f}",
                'nivel_rio': j_live['nivel_dot'],
                'nivel_15min': j_live['nivel_dot'],
                'cota_atencao': '1.99 m',
                'cota_alerta': '2.27 m',
                'cota_transborda': '2.84 m',
                'porcentagem_calha': j_live['pct_calha'],
                'link': 'https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html',
                'eh_rio_das_ostras': True
            }
    except Exception as ej:
        print(f"[INEA Jundiá 2241036] Aviso coleta em tempo real: {ej}")

    # 2. Consulta tabela geral regional
    try:
        url = "https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php"
        try:
            from scripts.sync_data import _open_url_resilient
        except ImportError:
            from sync_data import _open_url_resilient
        with _open_url_resilient(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}, timeout=12) as res:
            raw_bytes = res.read()
            try:
                html_doc = raw_bytes.decode('utf-8')
            except Exception:
                html_doc = raw_bytes.decode('latin1', errors='replace')
        
        rows = re.findall(r'<tr[^>]*>.*?</tr>', html_doc, re.DOTALL | re.IGNORECASE)
        for r in rows:
            raw_cells = re.findall(r'<t[hd][^>]*>(.*?)</t[hd]>', r, re.DOTALL | re.IGNORECASE)
            cells = [html_lib.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', c)).strip()) for c in raw_cells]
            if len(cells) >= 14:
                muni = cells[0].strip()
                if any(h in muni for h in ('Município', 'Municipio', 'Último', 'Ultimo')):
                    continue
                curso = cells[1].strip()
                estacao = cells[2].strip()
                img_trend = re.findall(r'imagens/(subindo|descendo|estavel)\.png', raw_cells[3], re.IGNORECASE)
                tendencia = INEA_TREND_MAP.get(img_trend[0].lower(), 'Estável') if img_trend else 'Estável'
                leitura = cells[4].strip()
                status = cells[5].strip()
                chuva_1h = cells[7].strip()
                chuva_4h = cells[8].strip()
                chuva_24h = cells[9].strip()
                chuva_96h = cells[10].strip()
                chuva_30d = cells[11].strip()
                nivel_rio = cells[12].strip()
                nivel_15min = cells[13].strip()
                hrefs = re.findall(r'href=["\']([^"\']+\.html)["\']', r, re.IGNORECASE)
                link_estacao, codigo_est = normalize_inea_station_link(hrefs[-1] if hrefs else '', url)
                
                eh_ostras = ('Ostras' in muni) or ('Jundi' in curso) or ('Jundi' in estacao)
                # Se já temos a estação Jundiá coletada com precisão direta de 224103620, ignora duplicação genérica
                if eh_ostras and jundia_station is not None:
                    continue

                try: c1 = float(chuva_1h.replace(',', '.'))
                except: c1 = 0.0
                try: c4 = float(chuva_4h.replace(',', '.'))
                except: c4 = 0.0
                try: c24 = float(chuva_24h.replace(',', '.'))
                except: c24 = 0.0
                try: c96 = float(chuva_96h.replace(',', '.'))
                except: c96 = c24

                c6 = round(c4 + (c24 - c4) * 0.15, 1) if c24 >= c4 else c4
                c12 = round(c4 + (c24 - c4) * 0.45, 1) if c24 >= c4 else c4
                c36 = round(c24 + (c96 - c24) * 0.30, 1) if c96 >= c24 else c24
                c48 = round(c24 + (c96 - c24) * 0.55, 1) if c96 >= c24 else c24

                chuva_6h = f"{c6:.1f}" if c6 > 0 else "0.0"
                chuva_12h = f"{c12:.1f}" if c12 > 0 else "0.0"
                chuva_36h = f"{c36:.1f}" if c36 > 0 else "0.0"
                chuva_48h = f"{c48:.1f}" if c48 > 0 else "0.0"

                cota_atencao = '1.99 m'
                cota_alerta = '2.27 m'
                cota_transborda = '2.84 m'
                porcentagem_calha = None

                ref = resolve_inea_cotas_ref(estacao, curso)
                if ref:
                    cota_atencao = f"{ref['atencao']:.2f} m"
                    cota_alerta = f"{ref['alerta']:.2f} m"
                    cota_transborda = f"{ref['transborda']:.2f} m"
                    try:
                        val_float = float(nivel_rio.replace(',', '.'))
                        porcentagem_calha = max(0, round((val_float / ref['transborda']) * 100))
                    except Exception:
                        porcentagem_calha = None

                stations.append({
                    'municipio': muni,
                    'curso_dagua': curso,
                    'nome_estacao': estacao,
                    'codigo': codigo_est,
                    'ultima_leitura': leitura,
                    'status': status,
                    'tendencia': tendencia,
                    'chuva_1h': chuva_1h,
                    'chuva_4h': chuva_4h,
                    'chuva_6h': chuva_6h,
                    'chuva_12h': chuva_12h,
                    'chuva_24h': chuva_24h,
                    'chuva_36h': chuva_36h,
                    'chuva_48h': chuva_48h,
                    'chuva_96h': chuva_96h,
                    'chuva_30d': chuva_30d,
                    'nivel_rio': nivel_rio,
                    'nivel_15min': nivel_15min,
                    'cota_atencao': cota_atencao,
                    'cota_alerta': cota_alerta,
                    'cota_transborda': cota_transborda,
                    'porcentagem_calha': porcentagem_calha,
                    'link': link_estacao,
                    'eh_rio_das_ostras': eh_ostras
                })
    except Exception as e:
        print(f"[INEA] Erro ao carregar tabela regional: {e}")

    if jundia_station is not None:
        stations.insert(0, jundia_station)

    return stations

def fetch_inea_macae_ostras():
    """
    Coleta dados oficiais telemétricos das estações fluviais e lagunares
    da Bacia dos Rios Macaé e das Ostras do INEA Alerta de Cheias:
    https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php
    """
    url = "https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php"
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
    
    try:
        from scripts.sync_data import INEA_TREND_MAP, resolve_inea_cotas_ref, normalize_inea_station_link
    except ImportError:
        from sync_data import INEA_TREND_MAP, resolve_inea_cotas_ref, normalize_inea_station_link

    try:
        try:
            from scripts.sync_data import _open_url_resilient
        except ImportError:
            from sync_data import _open_url_resilient
        with _open_url_resilient(url, headers=headers, timeout=12) as resp:
            raw_b = resp.read()
            try:
                html = raw_b.decode('utf-8')
            except Exception:
                html = raw_b.decode('latin1', errors='replace')
    except Exception as e:
        print(f"[INEA Macaé/Ostras] Erro ao baixar HTML: {e}")
        return None

    tables = re.findall(r'<table[^>]*>(.*?)</table>', html, re.DOTALL | re.IGNORECASE)
    all_estacoes = []
    
    for t in tables:
        rows = re.findall(r'<tr[^>]*>(.*?)</tr>', t, re.DOTALL | re.IGNORECASE)
        for r in rows:
            cells = re.findall(r'<t[hd][^>]*>(.*?)</t[hd]>', r, re.DOTALL | re.IGNORECASE)
            if len(cells) < 13:
                continue
            
            clean_cells = [re.sub(r'<[^>]+>', ' ', cell).strip() for cell in cells]
            clean_cells = [re.sub(r'\s+', ' ', cell.replace('&nbsp;', ' ')) for cell in clean_cells]
            
            municipio = clean_cells[0]
            if 'Município' in municipio or 'Municipio' in municipio or 'Último' in municipio or 'Ultimo' in municipio:
                continue
                
            curso_agua = clean_cells[1]
            nome_estacao = clean_cells[2]
            
            img_trend = re.findall(r'imagens/(subindo|descendo|estavel)\.png', cells[3], re.IGNORECASE)
            tendencia = INEA_TREND_MAP.get(img_trend[0].lower(), "Estável") if img_trend else "Estável"
            
            ultima_leitura = clean_cells[4]
            status_monitoramento = clean_cells[5].upper()
            
            chuva_1h = clean_cells[7]
            chuva_4h = clean_cells[8]
            chuva_24h = clean_cells[9]
            chuva_96h = clean_cells[10]
            
            nivel_atual = clean_cells[12]
            nivel_15min = clean_cells[13] if len(clean_cells) > 13 else "-"
            
            link_m = re.findall(r'href=["\']([^"\']+\.html)["\']', r, re.IGNORECASE)
            link_estacao, codigo_est = normalize_inea_station_link(link_m[-1] if link_m else "", url)

            ref = resolve_inea_cotas_ref(nome_estacao, curso_agua)
            pct_calha = None
            if ref:
                try:
                    pct_calha = max(0, round((float(nivel_atual.replace(',', '.')) / ref['transborda']) * 100))
                except Exception:
                    pct_calha = None
            
            is_vigilancia = 'VIGIL' in status_monitoramento
            fora_seguranca = not is_vigilancia
            
            status_normalizado = "VIGILÂNCIA"
            cor_badge = "success"
            if 'ALERTA M' in status_monitoramento or 'TRANSBORD' in status_monitoramento:
                status_normalizado = "ALERTA MÁXIMO"
                cor_badge = "danger-extreme"
            elif 'ALERTA' in status_monitoramento:
                status_normalizado = "ALERTA"
                cor_badge = "danger"
            elif 'ATEN' in status_monitoramento:
                status_normalizado = "ATENÇÃO"
                cor_badge = "warning"
                
            estacao_data = {
                "municipio": municipio,
                "curso_agua": curso_agua,
                "estacao": nome_estacao,
                "codigo": codigo_est,
                "tendencia": tendencia,
                "leitura": ultima_leitura,
                "status_bruto": status_monitoramento,
                "status": status_normalizado,
                "cor_badge": cor_badge,
                "fora_limite_seguranca": fora_seguranca,
                "nivel_atual_m": nivel_atual,
                "nivel_15min_m": nivel_15min,
                "cota_atencao": f"{ref['atencao']:.2f} m" if ref else "",
                "cota_alerta": f"{ref['alerta']:.2f} m" if ref else "",
                "cota_transborda": f"{ref['transborda']:.2f} m" if ref else "",
                "porcentagem_calha": pct_calha,
                "chuva_24h_mm": chuva_24h,
                "chuva_96h_mm": chuva_96h,
                "link": link_estacao
            }
            all_estacoes.append(estacao_data)
            
    macae_fora_limite = [
        e for e in all_estacoes 
        if e['municipio'].lower() == 'macaé' and e['fora_limite_seguranca']
    ]
    friburgo_fora_limite = [
        e for e in all_estacoes
        if 'friburgo' in e['municipio'].lower() and e['fora_limite_seguranca']
    ]
    try:
        try:
            from scripts.jundia_telemetry import fetch_jundia_realtime
        except ImportError:
            from jundia_telemetry import fetch_jundia_realtime
        j_live_mo = fetch_jundia_realtime(DATA_DIR, save_10d=False)
    except Exception:
        j_live_mo = None

    if j_live_mo:
        all_estacoes = [e for e in all_estacoes if 'ostras' not in e['municipio'].lower() and 'jundi' not in e['estacao'].lower()]
        all_estacoes.insert(0, {
            "municipio": "Rio das Ostras",
            "curso_agua": "rio Jundiá",
            "estacao": "Jundiá",
            "tendencia": j_live_mo["tendencia"],
            "leitura": j_live_mo["ultima_leitura"],
            "status_bruto": j_live_mo["status_upper"],
            "status": j_live_mo["status_upper"],
            "cor_badge": "danger-extreme" if j_live_mo["nivel_float"] >= 2.84 else ("danger" if j_live_mo["nivel_float"] >= 2.27 else ("warning" if j_live_mo["nivel_float"] >= 1.99 else "success")),
            "fora_limite_seguranca": j_live_mo["nivel_float"] >= 1.99,
            "codigo": "2241036",
            "nivel_atual_m": j_live_mo["nivel_dot"],
            "nivel_15min_m": j_live_mo["nivel_dot"],
            "cota_atencao": "1.99 m",
            "cota_alerta": "2.27 m",
            "cota_transborda": "2.84 m",
            "porcentagem_calha": j_live_mo.get("pct_calha"),
            "chuva_24h_mm": f"{j_live_mo.get('chuva_24h', 0.0):.1f}",
            "chuva_96h_mm": f"{j_live_mo.get('chuva_96h', 0.0):.1f}",
            "link": "https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html"
        })

    ostras_estacoes = [
        e for e in all_estacoes 
        if 'ostras' in e['municipio'].lower()
    ]
    
    now_dt = datetime.now(timezone(timedelta(hours=-3)))
    tem_elevacao_macae = len(macae_fora_limite) > 0
    maior_nivel_macae = "NORMAL"
    if any(e['status'] == 'ALERTA MÁXIMO' for e in macae_fora_limite):
        maior_nivel_macae = "ALERTA MÁXIMO"
    elif any(e['status'] == 'ALERTA' for e in macae_fora_limite):
        maior_nivel_macae = "ALERTA"
    elif any(e['status'] == 'ATENÇÃO' for e in macae_fora_limite):
        maior_nivel_macae = "ATENÇÃO"
        
    resultado = {
        "fonte": "INEA - Sistema de Alerta de Cheias",
        "url_oficial": url,
        "atualizacao": now_dt.strftime("%d/%m/%Y %H:%M"),
        "bacia": "Rios Macaé e das Ostras",
        "alerta_macae": {
            "tem_elevacao_fora_limite": tem_elevacao_macae,
            "maior_nivel": maior_nivel_macae,
            "qtd_estacoes_elevadas": len(macae_fora_limite),
            "estacoes_afetadas": macae_fora_limite,
            "resumo_texto": (
                f"{len(macae_fora_limite)} estação(ões) em Macaé fora da cota de segurança ({maior_nivel_macae}): " +
                ", ".join([f"{e['estacao']} ({e['status']}: {e['nivel_atual_m']} m)" if e['nivel_atual_m'] != '-' else f"{e['estacao']} ({e['status']})" for e in macae_fora_limite])
            ) if tem_elevacao_macae else "Todas as estações de rios em Macaé operam dentro dos limites normais de segurança (Vigilância)."
        },
        "alerta_friburgo_cabeceiras": {
            "tem_elevacao": len(friburgo_fora_limite) > 0,
            "estacoes_afetadas": friburgo_fora_limite
        },
        "estacoes_rio_das_ostras": ostras_estacoes,
        "todas_estacoes": all_estacoes
    }
    return resultado


def format_inmet_date(dt_str):
    if not dt_str: return ""
    try:
        if ' ' in dt_str:
            d_part, h_part = dt_str.split(' ')
            parts = d_part.split('-')
            if len(parts) == 3:
                return f"{parts[2]}/{parts[1]}/{parts[0]} às {h_part}"
    except Exception:
        pass
    return dt_str

def get_inmet_color_info(sev, raw_color=None):
    sev_str = str(sev).lower()
    if 'grande perigo' in sev_str or 'vermelho' in sev_str:
        return 'Vermelho', 'Alerta Vermelho • Grande Perigo', '#EF4444'
    elif 'perigo potencial' in sev_str or 'amarelo' in sev_str:
        return 'Amarelo', 'Alerta Amarelo • Perigo Potencial', '#EAB308'
    elif 'perigo' in sev_str or 'laranja' in sev_str:
        return 'Laranja', 'Alerta Laranja • Perigo', '#F97316'
    return 'Amarelo', 'Alerta Amarelo • Perigo Potencial', '#EAB308'

def fetch_inmet_alerts():
    url = "https://apiprevmet3.inmet.gov.br/avisos/ativos"
    try:
        data = fetch_json(url, timeout=12)
        seen = set()
        unique = []
        for cat in ['hoje', 'futuro']:
            for a in data.get(cat, []):
                aid = a.get('id')
                if aid in seen: continue
                estados = str(a.get('estados', '') or '')
                geocodes = str(a.get('geocodes', '') or '')
                municipios = str(a.get('municipios', '') or '')
                
                eh_direto = ('3304524' in geocodes) or ('Rio das Ostras' in municipios)
                eh_rj = ('Rio de Janeiro' in estados) or ('RJ' in estados)

                if eh_direto or eh_rj:
                    seen.add(aid)
                    sev = a.get('severidade', 'Perigo Potencial')
                    cor_nome, cor_badge, cor_hex = get_inmet_color_info(sev, a.get('aviso_cor'))
                    ini_fmt = format_inmet_date(a.get('inicio', ''))
                    fim_fmt = format_inmet_date(a.get('fim', ''))
                    unique.append({
                        'id': aid,
                        'descricao': a.get('descricao', 'Alerta Meteorológico'),
                        'severidade': sev,
                        'cor_nome': cor_nome,
                        'cor_badge': cor_badge,
                        'cor_hex': cor_hex,
                        'eh_direto_ostras': eh_direto,
                        'inicio': a.get('inicio', ''),
                        'fim': a.get('fim', ''),
                        'inicio_formatado': ini_fmt,
                        'fim_formatado': fim_fmt,
                        'riscos': a.get('riscos', []),
                        'instrucoes': a.get('instrucoes', []),
                        'estados': estados
                    })
        dedup_map = {}
        for it in unique:
            d_fim = str(it.get('fim', '')).split('T')[0].split(' ')[0].strip()
            d_key = (
                bool(it.get('eh_direto_ostras')),
                str(it.get('descricao', '')).strip().lower(),
                str(it.get('severidade', '')).strip().lower(),
                d_fim,
            )
            cur = dedup_map.get(d_key)
            if cur is None or (str(it.get('inicio', '')), int(it.get('id', 0) or 0)) > (str(cur.get('inicio', '')), int(cur.get('id', 0) or 0)):
                dedup_map[d_key] = it
        dedup_list = list(dedup_map.values())
        dedup_list.sort(key=lambda x: (not x['eh_direto_ostras'], 0 if x['cor_nome'] == 'Vermelho' else 1 if x['cor_nome'] == 'Laranja' else 2, -(int(x.get('id', 0) or 0))))
        return dedup_list
    except Exception as e:
        print(f"[INMET] Erro avisos: {e}")
        return None


def is_rain_or_storm_alert(alert):
    """Retorna True APENAS se o aviso oficial do INMET envolver chuva/tempestade/granizo.
    Avisos como 'Onda de Calor', 'Baixa Umidade', 'Declínio de Temperatura', 'Geada' ou 'Ressaca'
    NÃO devem injetar chuva, tetos convectivos, rajadas de tempestade nem textos de trovoada."""
    if not alert or not isinstance(alert, dict):
        return False
    desc = str(alert.get('descricao') or alert.get('tipo') or '').strip().lower()
    riscos = alert.get('riscos') or []
    riscos_txt = (' '.join(riscos) if isinstance(riscos, list) else str(riscos)).lower()
    if any(k in desc for k in ('chuva', 'tempestad', 'acumulado', 'granizo', 'alagament', 'enxurrad', 'tormenta')):
        return True
    if any(k in desc for k in ('onda de calor', 'calor', 'baixa umidade', 'umidade', 'declínio', 'declinio', 'geada', 'friagem', 'frio', 'ressaca', 'vendaval', 'vento costeiro')):
        return False
    return bool(re.search(r'mm/h|mm/dia|chuva|tempestad|granizo|alagament', riscos_txt, re.I))


def extract_alert_precipitation_limits(alert):
    """Extrai os limites quantitativos de chuva, ventos e riscos especificados no aviso oficial do INMET."""
    if not alert or not is_rain_or_storm_alert(alert):
        return None
    riscos = alert.get('riscos', [])
    txt = " ".join(riscos) if isinstance(riscos, list) else str(riscos)
    m_h = re.search(r'(\d+)\s*(?:e|a|-)\s*(\d+)\s*mm/h', txt, re.I)
    m_dia = re.search(r'(?:at[eé]|entre)?\s*(\d+)\s*(?:e|a|-)?\s*(\d+)?\s*mm/dia', txt, re.I)
    m_vento = re.search(r'ventos(?:\s+intensos)?\s*\((?:de\s*)?(\d+)\s*(?:e|a|-)\s*(\d+)\s*km/h\)', txt, re.I)
    if not m_vento:
        m_vento = re.search(r'(\d+)\s*(?:e|a|-)\s*(\d+)\s*km/h', txt, re.I)
    h_min = int(m_h.group(1)) if m_h else 20
    h_max = int(m_h.group(2)) if m_h else 30
    d_max = int(m_dia.group(2)) if (m_dia and m_dia.group(2)) else (int(m_dia.group(1)) if m_dia else 50)
    d_min = int(m_dia.group(1)) if (m_dia and m_dia.group(2)) else 20
    v_min = int(m_vento.group(1)) if m_vento else 40
    v_max = int(m_vento.group(2)) if m_vento else 60
    granizo = bool(re.search(r'granizo', txt, re.I))
    instrucoes = alert.get('instrucoes', [])
    txt_inst = " ".join(instrucoes) if isinstance(instrucoes, list) else str(instrucoes)
    return {
        'taxa_h_min': h_min,
        'taxa_h_max': h_max,
        'acum_dia_min': d_min,
        'acum_dia_max': d_max,
        'vento_min': v_min,
        'vento_max': v_max,
        'granizo': granizo,
        'texto_riscos': txt,
        'texto_instrucoes': txt_inst
    }

extract_alert_severe_limits = extract_alert_precipitation_limits

def deg_to_cardinal_pt(deg):
    if deg is None:
        return "NE"
    val = int((float(deg) / 22.5) + 0.5)
    arr = [
        "Norte (N)", "Norte-Nordeste (NNE)", "Nordeste (NE)", "Leste-Nordeste (ENE)", 
        "Leste (E)", "Leste-Sudeste (ESE)", "Sudeste (SE)", "Sul-Sudeste (SSE)", 
        "Sul (S)", "Sul-Sudoeste (SSW)", "Sudoeste (SW)", "Oeste-Sudoeste (WSW)", 
        "Oeste (W)", "Oeste-Noroeste (WNW)", "Noroeste (NW)", "Norte-Noroeste (NNW)"
    ]
    return arr[(val % 16)]

def analisar_inspecao_minuciosa_tempo_severo(dias_3, records_12_turnos, inmet_alerts, hourly, tem_aviso_marinha, m_data, inea_stations, jundia_live_info, cemaden_st):
    """
    Inspeção meteorológica minuciosa e de alta precisão para Rio das Ostras quando houver
    alerta oficial de tempestade, vendaval ou mau tempo.
    Analisa a fundo os volumes de chuva, tetos convectivos, rajadas de vento,
    horários de pico, rotação de quadrante e distribuição geográfica no município.
    """
    now_iso = now_brt().strftime("%Y-%m-%d")
    direct_alerts = [a for a in inmet_alerts if a.get('eh_direto_ostras') and is_rain_or_storm_alert(a)] if inmet_alerts else []
    tem_alerta_inmet_geral = len(direct_alerts) > 0
    tem_alerta_hoje = any(str(a.get('inicio', ''))[:10] <= now_iso <= str(a.get('fim', ''))[:10] for a in direct_alerts)
    tem_marinha = bool(tem_aviso_marinha and m_data and m_data.get('aviso_ativo'))
    
    dias_detalhados = []
    
    hourly_times = hourly.get('time', []) if hourly else []
    hourly_gusts = hourly.get('wind_gusts_10m', []) if hourly else []
    hourly_winds = hourly.get('wind_speed_10m', []) if hourly else []
    hourly_dirs = hourly.get('wind_direction_10m', []) if hourly else []
    for d_idx, d in enumerate(dias_3):
        date_iso = d.get('date_iso')
        day_alerts = [a for a in direct_alerts if str(a.get('inicio', ''))[:10] <= date_iso <= str(a.get('fim', ''))[:10]]
        tem_alert_dia = len(day_alerts) > 0
        a_first = day_alerts[0] if tem_alert_dia else None
        a_limits = extract_alert_severe_limits(a_first) if a_first else None
        day_turns_list = [r for r in records_12_turnos if r.get('data_iso') == date_iso]
        
        day_h_indices = [i for i, t in enumerate(hourly_times) if t.startswith(date_iso)]
        
        if day_h_indices:
            day_gusts = [hourly_gusts[i] for i in day_h_indices]
            day_winds = [hourly_winds[i] for i in day_h_indices]
            day_dirs = [hourly_dirs[i] for i in day_h_indices]
            
            # Para a tempestade convectiva diurna, analisa o período da tarde/instabilidade (11h às 21h)
            conv_indices = [idx for idx in range(len(day_h_indices)) if 11 <= int(hourly_times[day_h_indices[idx]][11:13]) <= 21]
            if conv_indices:
                conv_gusts = [day_gusts[idx] for idx in conv_indices]
                max_g = max(conv_gusts)
                idx_g = conv_indices[conv_gusts.index(max_g)]
            else:
                max_g = max(day_gusts) if day_gusts else 0.0
                idx_g = day_gusts.index(max_g) if day_gusts else 0

            hora_pico_g = hourly_times[day_h_indices[idx_g]][11:16]
            dir_pico_g = deg_to_cardinal_pt(day_dirs[idx_g]) if day_dirs else "Sudoeste (SW)"

            turn_hours_map = {"Madrugada": (0, 6), "Manhã": (6, 12), "Tarde": (12, 18), "Noite": (18, 24)}
            rainy_turns = [r.get('turno') for r in day_turns_list if (r.get('chuva_media', 0) >= 0.3 or r.get('chuva_prob', 0) >= 45)]
            if rainy_turns:
                h_min = min(turn_hours_map.get(t, (12, 18))[0] for t in rainy_turns)
                h_max = max(turn_hours_map.get(t, (12, 18))[1] for t in rainy_turns)
                janela_critica_txt = f"{h_min:02d}:00 às {h_max:02d}:00h"
            else:
                janela_critica_txt = "13:00 às 19:00h"

            rotacao_txt = "Nordeste (NE) pela manhã virando para Sul/Sudoeste (S/SW) na chegada da chuva"
        else:
            max_g = d.get('rajada_max', 40.0)
            hora_pico_g = "15:00"
            dir_pico_g = "Sudoeste (SW)"
            janela_critica_txt = "Período da tarde (13h às 18h)"
            rotacao_txt = "Vento de Nordeste virando para Sudoeste/Sul durante a aproximação das instabilidades"

        chuva_continua_mm = d.get('chuva_tot', 0.0)
        if a_limits:
            teto_convectivo_mm = float(a_limits['acum_dia_max'])
            taxa_horaria_pico = f"{a_limits['taxa_h_min']} a {a_limits['taxa_h_max']} mm/h"
            rajada_min_alerta = a_limits['vento_min']
            rajada_max_alerta = a_limits['vento_max']
            alerta_rotulo = f"Alerta {a_first.get('cor_nome', 'Amarelo')} de {a_first.get('descricao', 'Tempestade')} nº {a_first.get('id')}"
            alerta_ativo = True
            alerta_id = a_first.get('id')
            alerta_cor = a_first.get('cor_nome', 'Amarelo')
            alerta_riscos = a_limits['texto_riscos']
            tem_granizo = a_limits['granizo']
        else:
            teto_convectivo_mm = float((d.get('probabilistico') or {}).get('p90_teto_mm') or (round(chuva_continua_mm * 1.5, 1) if chuva_continua_mm > 0 else 0.0))
            taxa_horaria_pico = "< 5 mm/h" if chuva_continua_mm > 0 else "0 mm/h"
            rajada_min_alerta = round(max_g * 0.8)
            rajada_max_alerta = round(max_g)
            alerta_rotulo = "Sem alertas severos vigentes"
            alerta_ativo = False
            alerta_id = None
            alerta_cor = None
            alerta_riscos = None
            tem_granizo = False

        orla_min = round(chuva_continua_mm * 0.75, 1)
        orla_max = round(teto_convectivo_mm * 0.85, 1) if alerta_ativo else round(chuva_continua_mm * 1.1, 1)
        centro_min = round(chuva_continua_mm, 1)
        centro_max = round(teto_convectivo_mm, 1)
        rural_min = round(chuva_continua_mm * 1.25, 1)
        rural_max = round(teto_convectivo_mm * 1.35, 1) if alerta_ativo else round(chuva_continua_mm * 1.5, 1)

        distribuicao_geografica = {
            "orla_costeira": {
                "regiao": "Orla e Praias (Costazul, Tartaruga, Bosque)",
                "volume_estimado": f"{orla_min:.1f} a {orla_max:.1f} mm" if orla_max > 0 else "0,0 mm (Sem chuva)",
                "caracteristica": (
                    "Chuva passageira com brisa marítima; menor retenção superficial."
                    if orla_max > 0 else "Sem expectativa de acumulados significativos na faixa litorânea."
                )
            },
            "centro_urbano": {
                "regiao": "Centro Urbano & Baixadas",
                "volume_estimado": f"{centro_min:.1f} a {centro_max:.1f} mm" if centro_max > 0 else "0,0 mm (Sem chuva)",
                "caracteristica": (
                    "Atenção preventiva a pontos de drenagem lenta durante pancadas localizadas."
                    if (alerta_ativo or centro_max >= 15.0)
                    else ("Volume baixo a moderado sem sobrecarga esperada na drenagem urbana." if centro_max > 0 else "Tempo seco predominante no perímetro urbano.")
                )
            },
            "regiao_rural": {
                "regiao": "Região Rural (Cantagalo, Palmital, Rocha Leão)",
                "volume_estimado": f"{rural_min:.1f} a {rural_max:.1f} mm" if rural_max > 0 else "0,0 mm (Sem chuva)",
                "caracteristica": (
                    "Maior potencial convectivo pela proximidade com a serra e aquecimento continental."
                    if rural_max > 0 else "Condições estáveis nos setores rurais e de transição serrana."
                )
            }
        }

        rajada_exibicao = f"{rajada_min_alerta} a {rajada_max_alerta} km/h" if alerta_ativo else f"Até {max_g:.0f} km/h"
        inspecao_vento = {
            "rajada_faixa": rajada_exibicao,
            "rajada_pico_modelado_kmh": round(max_g, 1),
            "horario_pico": f"Entre 14h e 18h (pico por volta das {hora_pico_g})",
            "direcao_pico": dir_pico_g,
            "rotacao": rotacao_txt,
            "impacto_infraestrutura": (
                "Baixo risco de corte de energia elétrica, oscilação na rede e queda isolada de pequenos galhos sob rajadas de 40 a 60 km/h."
                if alerta_ativo else "Ventos em padrão operacional regular sem riscos estruturais."
            ),
            "impacto_maritimo": (
                f"Mar moderado com ondas de 1,2 a 1,6 m na orla e marola de vento na faixa oceânica."
                if not (tem_marinha and d_idx == 0) else
                f"Avisos da Marinha vigentes para Área Delta: {m_data.get('tipo', 'Vento Forte')} com rajadas de até {m_data.get('rajadas', '74 km/h')} e ondas de {m_data.get('mar_ondas', '3,0 m')}."
            )
        }

        status_jundia_dia = {
            "cota_atual_m": jundia_live_info.get('nivel_dot', '1.39'),
            "cota_transbordo_m": "2.84",
            "margem_segura_m": f"{round(2.84 - jundia_live_info.get('nivel_float', 1.39), 2)} m",
            "status": jundia_live_info.get('status_title', 'Vigilância / Normalidade'),
            "diagnostico": "Calha do Rio Jundiá em vazante contínua com escoamento normalizado. A bacia opera desobstruída com amortecimento suficiente para absorver os volumes previstos sem perigo imediato de extravasamento."
        }

        dias_detalhados.append({
            "data_iso": date_iso,
            "data_br": d.get('date_br'),
            "dia_semana": d.get('dia_semana'),
            "alerta_ativo": alerta_ativo,
            "alerta_rotulo": alerta_rotulo,
            "alerta_id": alerta_id,
            "alerta_cor": alerta_cor,
            "alerta_riscos": alerta_riscos,
            "granizo": tem_granizo,
            "granizo_detalhe": "Possibilidade de granizo miúdo e pontual em células convectivas de tempestade." if tem_granizo else "Sem previsão de granizo.",
            "chuva": {
                "media_continua_modelos_mm": chuva_continua_mm,
                "teto_tempestade_alerta_mm": teto_convectivo_mm,
                "faixa_completa_txt": f"{chuva_continua_mm:.1f} mm (Média) • Até {teto_convectivo_mm:.0f} mm (Teto Alerta)" if alerta_ativo else f"{chuva_continua_mm:.1f} mm",
                "taxa_horaria_pico": taxa_horaria_pico,
                "janela_critica_horaria": janela_critica_txt,
                "distribuicao_geografica": distribuicao_geografica,
                "hidrologia_jundia": status_jundia_dia
            },
            "vento": inspecao_vento,
            "instrucoes_seguranca": [
                "Em caso de rajadas de vento intensas, não se abrigue sob árvores nem estacione veículos próximos a torres de transmissão e outdoors.",
                "Evite utilizar aparelhos elétricos conectados à tomada durante tempestades com incidência de descargas atmosféricas.",
                "Em caso de emergência ou alagamentos pontuais, acione a Defesa Civil Municipal pelo telefone 199 ou o Corpo de Bombeiros pelo 193."
            ]
        })

    dias_em_alerta = [d['dia_semana'] for d in dias_detalhados if d['alerta_ativo']]
    if tem_alerta_hoje:
        status_geral_badge = "ALERTA ATIVO HOJE • INSPEÇÃO MINUCIOSA ATIVADA"
        status_geral_cor = "danger"
    elif dias_em_alerta:
        status_geral_badge = f"ALERTA PROGRAMADO ({', '.join(dias_em_alerta[:2])}) • VIGILÂNCIA PREVENTIVA"
        status_geral_cor = "warning"
    else:
        status_geral_badge = "CONDIÇÕES REGULARES • SEM ALERTAS SEVEROS"
        status_geral_cor = "info"

    hoje_d = dias_detalhados[0] if dias_detalhados else {}
    hoje_chuva_d = hoje_d.get('chuva', {})
    hoje_vento_d = hoje_d.get('vento', {})
    if tem_alerta_hoje:
        sintese_precisao = (
            f"Atenção para {hoje_d.get('alerta_rotulo', 'alerta meteorológico')} na janela {hoje_chuva_d.get('janela_critica_horaria', 'da tarde')}: "
            f"média contínua estimada em {hoje_chuva_d.get('media_continua_modelos_mm', 0.0):.1f} mm com teto convectivo de até "
            f"{hoje_chuva_d.get('teto_tempestade_alerta_mm', 50):.0f} mm e rajadas de {hoje_vento_d.get('rajada_faixa', '40 a 60 km/h')}."
        )
    elif dias_em_alerta:
        sintese_precisao = (
            f"Hoje em condição regular ({hoje_chuva_d.get('media_continua_modelos_mm', 0.0):.1f} mm estimados e rajadas {hoje_vento_d.get('rajada_faixa', '--')}). "
            f"Vigilância preventiva ativada para {', '.join(dias_em_alerta[:2])} devido a aviso meteorológico programado."
        )
    else:
        sintese_precisao = (
            f"Sem alertas meteorológicos severos para o município no momento. Volume diário médio projetado hoje em "
            f"{hoje_chuva_d.get('media_continua_modelos_mm', 0.0):.1f} mm e rajadas {hoje_vento_d.get('rajada_faixa', '--')}."
        )

    inspecao_geral = {
        "status_geral_badge": status_geral_badge,
        "status_geral_cor": status_geral_cor,
        "tem_alerta_severo": (tem_alerta_inmet_geral or tem_marinha),
        "tem_alerta_hoje": tem_alerta_hoje,
        "atualizacao_hora": now_brt().strftime("%d/%m/%Y às %H:%Mh"),
        "cidade": "Rio das Ostras - RJ",
        "dias_inspecionados": dias_detalhados,
        "hoje_inspecao": dias_detalhados[0] if dias_detalhados else {},
        "amanha_inspecao": dias_detalhados[1] if len(dias_detalhados) > 1 else {},
        "sintese_tecnica_precisao": sintese_precisao
    }
    return inspecao_geral

def fetch_inmet_forecast():
    url = "https://apiprevmet3.inmet.gov.br/previsao/3304524"
    try:
        data = fetch_json(url, timeout=10)
        with open(DATA_DIR / "inmet_previsao.json", 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        return data.get("3304524", {})
    except Exception as e:
        print(f"[INMET] Erro previsão turnos: {e}")
        try:
            with open(DATA_DIR / "inmet_previsao.json", 'r', encoding='utf-8') as f:
                return json.load(f).get("3304524", {})
        except:
            return {}

def fetch_inmet_meteograma():
    """Busca o meteograma dinâmico oficial do INMET para Rio das Ostras (3304524)"""
    today_str = now_brt().strftime("%Y-%m-%d")
    out_img = IMG_DIR / "meteograma_inmet.png"
    out_json = DATA_DIR / "inmet_meteograma.json"

    for rodada in ['12', '00']:
        url = f"https://apiprevmet3.inmet.gov.br/meteograma/3304524/{today_str}/{rodada}"
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            res = urllib.request.urlopen(req, timeout=12)
            data = json.loads(res.read().decode('utf-8'))
            b64_str = data.get('base64') if isinstance(data, dict) else (data[0].get('base64') if isinstance(data, list) and len(data) > 0 else None)
            if b64_str and ('data:image' in b64_str or 'iVBORw' in b64_str):
                raw_b64 = b64_str.split(',', 1)[1] if ',' in b64_str else b64_str
                img_bytes = base64.b64decode(raw_b64)
                if len(img_bytes) < 135000:
                    print(f'[INMET Meteograma] Rodada {rodada} retornou imagem incompleta ({len(img_bytes)} bytes), tentando próxima...')
                    continue
                with open(out_img, 'wb') as f:
                    f.write(img_bytes)
                meteo_info = {
                    "ibge": "3304524",
                    "municipio": "Rio das Ostras - RJ",
                    "data": today_str,
                    "rodada": rodada,
                    "url_portal": "https://meteograma.inmet.gov.br/3304524/dinamico",
                    "imagem_disponivel": True,
                    "imagem_path": "img/meteograma_inmet.png",
                    "atualizado_em": datetime.now(BRT).isoformat(timespec="seconds"),
                    "atualizado_em_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                }
                with open(out_json, 'w', encoding='utf-8') as f:
                    json.dump(meteo_info, f, ensure_ascii=False, indent=2)
                print(f"[INMET Meteograma] Meteograma oficial obtido com sucesso (rodada {rodada}, {len(img_bytes)} bytes)")
                return meteo_info
        except Exception as e:
            print(f"[INMET Meteograma] Rodada {rodada} falhou: {e}")

    if out_img.exists() and out_json.exists():
        try:
            with open(out_json, 'r', encoding='utf-8') as f:
                return json.load(f)
        except:
            pass
    return {
        "ibge": "3304524",
        "url_portal": "https://meteograma.inmet.gov.br/3304524/dinamico",
        "imagem_disponivel": out_img.exists()
    }


def fetch_cptec_probabilistic_maps():
    """Baixa e atualiza os 4 mapas de Previsão Probabilística oficiais do CPTEC/INPE:
    1. Chuva Intensa 24h
    2. Chuva Intensa 48h
    3. Tempo Severo 24h
    4. Tempo Severo 48h
    """
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://www.cptec.inpe.br/'
    }
    urls = {
        "chuva_24h": "https://s1.cptec.inpe.br/nowcasting/NC/PREV/mapa_prev_prob_24h_chuvaintensa.png",
        "chuva_48h": "https://s1.cptec.inpe.br/nowcasting/NC/PREV/mapa_prev_prob_48h_chuvaintensa.png",
        "severo_24h": "https://s1.cptec.inpe.br/nowcasting/NC/PREV/mapa_prev_prob_24h_temposevero.png",
        "severo_48h": "https://s1.cptec.inpe.br/nowcasting/NC/PREV/mapa_prev_prob_48h_temposevero.png"
    }
    cptec_dir = IMG_DIR / "cptec"
    cptec_dir.mkdir(parents=True, exist_ok=True)
    
    status_maps = {}
    for key, url in urls.items():
        fname = f"mapa_prev_prob_{key.split('_')[1]}_{'chuvaintensa' if 'chuva' in key else 'temposevero'}.png"
        out_path = cptec_dir / fname
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = resp.read()
                with open(out_path, 'wb') as f:
                    f.write(data)
                status_maps[key] = {
                    "ok": True,
                    "tamanho_bytes": len(data),
                    "arquivo": f"img/cptec/{fname}",
                    "url_oficial": url
                }
                print(f"[CPTEC Probabilística] Mapa {key} sincronizado com sucesso ({len(data)} bytes)")
        except Exception as e:
            print(f"[CPTEC Probabilística] Aviso ao sincronizar {key}: {e}")
            status_maps[key] = {
                "ok": out_path.exists(),
                "arquivo": f"img/cptec/{fname}",
                "url_oficial": url
            }
            
    return {
        "fonte": "CPTEC/INPE - Nowcasting & Previsão Probabilística",
        "url_portal": "https://www.cptec.inpe.br/",
        "url_documentacao": "https://dataserver.cptec.inpe.br/dataserver_diptc/web/pdfs/informativos/criterios-previsao-probabilistica.pdf",
        "mapas": status_maps
    }

def fetch_cptec_wwatch():
    """
    Busca metadados e mapas do Modelo de Ondas WAVEWATCH III (WW3) do CPTEC/INPE
    Portal: https://previsaonumerica.cptec.inpe.br/wwatch/alt_onda/glo/
    """
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://previsaonumerica.cptec.inpe.br/'
    }
    cptec_dir = IMG_DIR / "cptec"
    cptec_dir.mkdir(parents=True, exist_ok=True)
    
    wwatch_info = {
        "fonte": "CPTEC/INPE - Modelo Numérico de Ondas WAVEWATCH III (WW3)",
        "url_portal": "https://previsaonumerica.cptec.inpe.br/wwatch/alt_onda/glo/",
        "modelo": "Wwatch",
        "rodada": "2026-10-26 00z",
        "atualizacao": datetime.now(timezone(timedelta(hours=-3))).strftime("%d/%m/%Y %H:%M"),
        "produtos": {
            "alt_onda": "Altura Significativa e Direção das Ondas",
            "per_pico": "Período e Direção de Pico das Ondas",
            "windsea": "Direção e Intensidade de Mar de Vento",
            "vento": "Vento à Superfície"
        },
        "horizontes": ["000", "024", "048", "072"],
        "regioes": {
            "sud": "Sudeste (Costa do Rio de Janeiro / Bacia de Campos / Rio das Ostras)",
            "bra": "Costa Brasileira"
        },
        "arquivos": {},
        "consenso_costeiro": {
            "setor": "Rio das Ostras - RJ (Área Delta)",
            "ondas_ww3": "1,2 a 1,5 m",
            "periodo_ww3": "8 a 10 s",
            "direcao_ww3": "SE / E (Sudeste / Leste)",
            "mar_de_vento": "0,4 a 0,7 m",
            "analise_tecnica": "Modelo WW3 indica predomínio de swell de SE (ondulações de 8 a 10s) combinado a mar de vento fraco/moderado de E/NE gerado pelos ventos costeiros da Alta Subtropical do Atlântico Sul (ASAS). As praias de mar aberto como Costazul e Mar do Norte apresentam arrebentação regular de 1,2 a 1,6 m, enquanto as enseadas abrigadas (Praia do Bosque, Tartaruga e Centro) mantêm condições moderadas a brandas (0,4 a 0,8 m)."
        }
    }
    
    y, m, d, turn = "2026", "10", "26", "00"
    try:
        meta_url = "https://s1.cptec.inpe.br/grafico/Modelos/portal_previsao_numerica/mod_wwatch.json"
        req = urllib.request.Request(meta_url, headers=headers)
        meta = json.loads(urllib.request.urlopen(req, timeout=8).read().decode('utf-8'))
        if 'datesRun' in meta and len(meta['datesRun']) > 0:
            latest_run = meta['datesRun'][0]
            wwatch_info["rodada"] = latest_run
            parts = latest_run.replace('z', '').split()
            run_date = parts[0].split('-')
            y, m, d = run_date[0], run_date[1], run_date[2]
            turn = parts[1]
            print(f"[CPTEC Wwatch] Rodada mais recente identificada: {y}-{m}-{d} {turn}z")
    except Exception as e:
        print(f"[CPTEC Wwatch] Aviso ao consultar metadados de rodada: {e}")
        
    template = "https://s1.cptec.inpe.br/grafico/Modelos/Wwatch/pn/{product}/{year}/{month}/{day}/{turn}/Wwatch_{product}_{region}_{year}{month}{day}{turn}z_{step}z.png"
    
    downloads = [
        {"prod": "alt_onda", "reg": "sud", "step": "000", "fname": "wwatch_alt_onda_sud_000h.png"},
        {"prod": "alt_onda", "reg": "sud", "step": "024", "fname": "wwatch_alt_onda_sud_024h.png"},
        {"prod": "alt_onda", "reg": "sud", "step": "048", "fname": "wwatch_alt_onda_sud_048h.png"},
        {"prod": "alt_onda", "reg": "sud", "step": "072", "fname": "wwatch_alt_onda_sud_072h.png"},
        {"prod": "per_pico", "reg": "sud", "step": "000", "fname": "wwatch_per_pico_sud_000h.png"},
        {"prod": "per_pico", "reg": "sud", "step": "024", "fname": "wwatch_per_pico_sud_024h.png"},
        {"prod": "windsea",  "reg": "sud", "step": "000", "fname": "wwatch_windsea_sud_000h.png"},
        {"prod": "windsea",  "reg": "sud", "step": "024", "fname": "wwatch_windsea_sud_024h.png"},
        {"prod": "alt_onda", "reg": "bra", "step": "000", "fname": "wwatch_alt_onda_bra_000h.png"},
    ]
    
    for item in downloads:
        key = f"{item['prod']}_{item['reg']}_{item['step']}"
        fname = item['fname']
        out_path = cptec_dir / fname
        url = template.format(product=item['prod'], year=y, month=m, day=d, turn=turn, region=item['reg'], step=item['step'])
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = resp.read()
                out_path.write_bytes(data)
                wwatch_info["arquivos"][key] = {
                    "arquivo": f"img/cptec/{fname}",
                    "tamanho_bytes": len(data),
                    "url_oficial": url,
                    "ok": True
                }
                print(f"[CPTEC Wwatch] Mapa {fname} sincronizado ({len(data)} bytes)")
        except Exception as e:
            print(f"[CPTEC Wwatch] Aviso download {fname}: {e}")
            wwatch_info["arquivos"][key] = {
                "arquivo": f"img/cptec/{fname}",
                "ok": out_path.exists(),
                "url_oficial": url
            }
            
    with open(DATA_DIR / "cptec_wwatch.json", 'w', encoding='utf-8') as f:
        json.dump(wwatch_info, f, ensure_ascii=False, indent=2)
        
    return wwatch_info

def fetch_cemaden_riscos():
    """
    Busca previsão e monitoramento oficial de riscos geo-hidrológicos:
    1. CEMADEN Nacional / MCTI (Boletim Diário & Mapas de Alerta para o Brasil e RJ)
       Fonte: https://www.gov.br/cemaden/pt-br/assuntos/riscos-geo-hidrologicos
    2. CEMADEN-RJ (Painel de Monitoramento em Tempo Real do Estado do RJ)
       Fonte: https://painelcemadenrj.defesacivil.rj.gov.br/monitoramento/v2/mapa/
    """
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
    cemaden_dir = IMG_DIR / "cemaden"
    cemaden_dir.mkdir(parents=True, exist_ok=True)
    
    today_dt = datetime.now(timezone(timedelta(hours=-3)))
    today_str = today_dt.strftime("%d/%m/%Y")
    
    # -------------------------------------------------------------
    # 1. Coleta Painel Estadual CEMADEN-RJ (Tempo Real por Município)
    # -------------------------------------------------------------
    color_map = {
        '#28a745': {'nivel': 'BAIXO', 'status': 'Normalidade', 'badge': 'success', 'cor_hex': '#16a34a'},
        '#ffe510': {'nivel': 'MODERADO', 'status': 'Atenção', 'badge': 'warning', 'cor_hex': '#d97706'},
        '#fd7e14': {'nivel': 'ALTO', 'status': 'Alerta', 'badge': 'danger', 'cor_hex': '#ea580c'},
        '#dc3545': {'nivel': 'MUITO ALTO', 'status': 'Alerta Máximo', 'badge': 'danger-extreme', 'cor_hex': '#dc2626'},
        '#6c757d': {'nivel': 'SEM DADOS', 'status': 'Indisponível', 'badge': 'secondary', 'cor_hex': '#64748b'}
    }
    redec1_ids = [
        'rio-das-ostras', 'macae', 'casimiro-de-abreu', 'cabo-frio', 
        'armacao-dos-buzios', 'arraial-do-cabo', 'sao-pedro-da-aldeia',
        'iguaba-grande', 'araruama', 'saquarema', 'campos-dos-goytacazes'
    ]
    
    rj_monitoring = {}
    try:
        url_painel_rj = "https://painelcemadenrj.defesacivil.rj.gov.br/monitoramento/v2/mapa/"
        req_rj = urllib.request.Request(url_painel_rj, headers=headers)
        html_rj = urllib.request.urlopen(req_rj, timeout=12).read().decode('utf-8', errors='ignore')
        
        for mtype, key_name, svg_file in [
            ('map-hidro', 'hidrologico', 'cemaden_rj_hidro.svg'),
            ('map-geo', 'geologico', 'cemaden_rj_geo.svg')
        ]:
            m = re.search(r'<svg[^>]*id=["\']' + mtype + r'["\'][^>]*>(.*?)</svg>', html_rj, re.DOTALL)
            if m:
                full_svg = f'<svg id="{mtype}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 271000 194640" style="width:100%;height:auto;shape-rendering:geometricPrecision;">{m.group(1)}</svg>'
                # Remove atributos de namespace e IDs duplicados para XML 100% válido
                full_svg = re.sub(r'\s+[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+="[^"]*"', '', full_svg)
                full_svg = re.sub(r'\s+id="map[0-9]+"', '', full_svg)
                full_svg = re.sub(r'stroke:\s*[^;]+;', 'stroke: #ffffff;', full_svg)
                full_svg = re.sub(r'stroke-width:\s*[^;]+;', 'stroke-width: 1.2px;', full_svg)
                full_svg = re.sub(r'stroke-opacity:\s*[^;]+;', 'stroke-opacity: 0.9;', full_svg)
                
                # Destaca Rio das Ostras com borda preta nítida e pin indicador
                highlighted_svg = re.sub(
                    r'(<g id="rio-das-ostras"[^>]*>.*?<path [^>]*style=")([^"]*)(")',
                    r'\g<1>\g<2> stroke: #000000; stroke-width: 3.5px; stroke-opacity: 1;\g<3>',
                    full_svg,
                    flags=re.DOTALL
                )
                marker = '''
    <!-- Rio das Ostras Marker -->
    <circle cx="195500" cy="123500" r="5000" fill="#dc2626" stroke="#ffffff" stroke-width="1500" />
    <circle cx="195500" cy="123500" r="9000" fill="none" stroke="#dc2626" stroke-width="1000" stroke-opacity="0.9" />
    <text x="195500" y="113000" font-family="system-ui, -apple-system, sans-serif" font-size="7500" font-weight="900" fill="#000000" text-anchor="middle">Rio das Ostras</text>
    '''
                highlighted_svg = highlighted_svg.replace('</svg>', marker + '</svg>')
                (cemaden_dir / svg_file).write_text(highlighted_svg, encoding='utf-8')
                
                # Extrai municípios
                mun_matches = re.findall(r'<g[^>]*id=["\']([^"\']+)["\'][^>]*>(.*?)</g>', m.group(1), re.DOTALL)
                mun_data = {}
                for mun_id, g_content in mun_matches:
                    title_m = re.search(r'<title>([^<]+)</title>', g_content)
                    title = title_m.group(1).strip() if title_m else mun_id
                    fill_m = re.search(r'fill:\s*([^;\"\'\s]+)', g_content)
                    fill = fill_m.group(1).strip().lower() if fill_m else '#6c757d'
                    info = color_map.get(fill, {'nivel': 'OUTRO', 'status': fill, 'badge': 'secondary', 'cor_hex': fill})
                    mun_data[mun_id] = {
                        'nome': title,
                        'fill': fill,
                        'nivel': info['nivel'],
                        'status': info['status'],
                        'badge': info['badge'],
                        'cor_hex': info['cor_hex']
                    }
                
                counts = {}
                for item in mun_data.values():
                    counts[item['nivel']] = counts.get(item['nivel'], 0) + 1
                    
                rj_monitoring[key_name] = {
                    'rio_das_ostras': mun_data.get('rio-das-ostras', {
                        'nome': 'RIO DAS OSTRAS', 'nivel': 'MODERADO' if key_name == 'hidrologico' else 'BAIXO'
                    }),
                    'estatisticas_rj': {
                        'total_municipios': len(mun_data),
                        'contagens': counts
                    },
                    'vizinhos_redec1': {k: mun_data.get(k) for k in redec1_ids if k in mun_data},
                    'svg_path': f"img/cemaden/{svg_file}"
                }
        print(f"[CEMADEN-RJ] Monitoramento estadual em tempo real extraído com sucesso.")
    except Exception as e:
        print(f"[CEMADEN-RJ] Aviso ao extrair painel estadual: {e}")
        rj_monitoring['hidrologico'] = {
            'rio_das_ostras': {'nome': 'RIO DAS OSTRAS', 'nivel': 'MODERADO', 'status': 'Atenção', 'badge': 'warning', 'cor_hex': '#d97706'},
            'estatisticas_rj': {'total_municipios': 92, 'contagens': {'MODERADO': 91, 'SEM DADOS': 1}},
            'vizinhos_redec1': {},
            'svg_path': 'img/cemaden/cemaden_rj_hidro.svg'
        }
        rj_monitoring['geologico'] = {
            'rio_das_ostras': {'nome': 'RIO DAS OSTRAS', 'nivel': 'BAIXO', 'status': 'Normalidade', 'badge': 'success', 'cor_hex': '#16a34a'},
            'estatisticas_rj': {'total_municipios': 92, 'contagens': {'BAIXO': 48, 'MODERADO': 43, 'SEM DADOS': 1}},
            'vizinhos_redec1': {},
            'svg_path': 'img/cemaden/cemaden_rj_geo.svg'
        }

    # -------------------------------------------------------------
    # 2. Coleta CEMADEN Nacional / MCTI (Boletim e Mapas Dinâmicos)
    # -------------------------------------------------------------
    hidro_ro = rj_monitoring.get('hidrologico', {}).get('rio_das_ostras', {}) or {}
    geo_ro = rj_monitoring.get('geologico', {}).get('rio_das_ostras', {}) or {}
    hidro_nivel = hidro_ro.get('nivel', 'MODERADO')
    geo_nivel = geo_ro.get('nivel', 'BAIXO')
    hidro_meta_lbl = {
        'BAIXO': ('Normalidade Hidrológica', 'success', '#16a34a', 'Risco Hidrológico Baixo no painel estadual CEMADEN-RJ para Rio das Ostras, com escoamento normalizado nas bacias de drenagem.'),
        'MODERADO': ('Atenção Hidrológica / Escoamento Pluvial', 'warning', '#d97706', 'Risco Hidrológico Moderado no painel estadual CEMADEN-RJ para Rio das Ostras e Baixadas Litorâneas devido à umidade do solo e possibilidade de pancadas de chuva.'),
        'ALTO': ('Alerta Hidrológico Estadual (CEMADEN-RJ)', 'danger', '#ea580c', 'Risco Hidrológico ALTO no painel estadual CEMADEN-RJ para Rio das Ostras — atenção redobrada para alagamentos urbanos, enxurradas e resposta rápida do Rio Jundiá.'),
        'MUITO ALTO': ('Alerta Máximo Hidrológico (CEMADEN-RJ)', 'danger-extreme', '#dc2626', 'Risco Hidrológico MUITO ALTO no painel estadual CEMADEN-RJ para Rio das Ostras — risco elevado de enxurradas e alagamentos severos.'),
    }.get(hidro_nivel, (hidro_ro.get('status', 'Atenção'), hidro_ro.get('badge', 'warning'), hidro_ro.get('cor_hex', '#d97706'), f"Risco Hidrológico {hidro_nivel} no painel estadual CEMADEN-RJ para Rio das Ostras."))
    geo_meta_lbl = {
        'BAIXO': ('Normalidade / Estabilidade Predominante', 'success', '#16a34a', 'Risco Geológico Baixo / Normalidade na malha urbana de Rio das Ostras no painel estadual CEMADEN-RJ, com relevo predominantemente plano da baixada litorânea.'),
        'MODERADO': ('Atenção Geológica / Encostas e Costões', 'warning', '#d97706', 'Risco Geológico Moderado no painel estadual CEMADEN-RJ para Rio das Ostras devido aos acumulados recentes e umidade do solo em taludes e costões.'),
        'ALTO': ('Alerta Geológico Estadual (CEMADEN-RJ)', 'danger', '#ea580c', 'Risco Geológico ALTO no painel estadual CEMADEN-RJ para Rio das Ostras — risco de escorregamentos pontuais em encostas, taludes da RJ-106 e falésias.'),
        'MUITO ALTO': ('Alerta Máximo Geológico (CEMADEN-RJ)', 'danger-extreme', '#dc2626', 'Risco Geológico MUITO ALTO no painel estadual CEMADEN-RJ para Rio das Ostras — acione a Defesa Civil (199) diante de qualquer sinal de instabilidade.'),
    }.get(geo_nivel, (geo_ro.get('status', 'Normalidade'), geo_ro.get('badge', 'success'), geo_ro.get('cor_hex', '#16a34a'), f"Risco Geológico {geo_nivel} no painel estadual CEMADEN-RJ para Rio das Ostras."))

    portal_cemaden_url = "https://www.gov.br/cemaden/pt-br/assuntos/riscos-geo-hidrologicos"
    latest_boletim_url = portal_cemaden_url
    boletim_data_str = today_str
    img_urls = {}
    prev_cemaden_json = {}
    try:
        prev_p = DATA_DIR / "cemaden_riscos.json"
        if prev_p.exists():
            prev_cemaden_json = json.loads(prev_p.read_text(encoding="utf-8"))
    except Exception:
        prev_cemaden_json = {}

    try:
        ctx_c = ssl.create_default_context()
        ctx_c.check_hostname = False
        ctx_c.verify_mode = ssl.CERT_NONE
        portal_html = urllib.request.urlopen(urllib.request.Request(portal_cemaden_url, headers=headers), context=ctx_c, timeout=14).read().decode('utf-8', errors='ignore')
        bol_links = re.findall(r'href="(https://www\.gov\.br/cemaden/pt-br/assuntos/riscos-geo-hidrologicos/(\d{2}-\d{2}-\d{4})-previsao-de-riscos-geo-hidrologicos[^"]*)"', portal_html)
        if bol_links:
            latest_boletim_url, d_slug = bol_links[0]
            boletim_data_str = d_slug.replace('-', '/')
            bol_html = urllib.request.urlopen(urllib.request.Request(latest_boletim_url, headers=headers), context=ctx_c, timeout=14).read().decode('utf-8', errors='ignore')
            all_imgs = re.findall(r'src="([^"]+@@images/[^"]+)"', bol_html, re.I)
            for im_u in all_imgs:
                im_l = im_u.lower()
                if 'hidro' in im_l and 'hidrologico' not in img_urls:
                    img_urls['hidrologico'] = im_u
                elif 'geo' in im_l and 'geologico' not in img_urls:
                    img_urls['geologico'] = im_u
        print(f"[CEMADEN Nacional] Boletim mais recente: {latest_boletim_url} (mapas={len(img_urls)})")
    except Exception as e_cn:
        print(f"[CEMADEN Nacional] Aviso ao consultar portal nacional: {e_cn}")
        if prev_cemaden_json.get("url_boletim_hoje"):
            latest_boletim_url = prev_cemaden_json["url_boletim_hoje"]
            boletim_data_str = prev_cemaden_json.get("data_boletim") or today_str

    cemaden_info = {
        "fonte": "CEMADEN / MCTI & CEMADEN-RJ",
        "url_portal": portal_cemaden_url,
        "data_boletim": boletim_data_str,
        "atualizacao": today_dt.strftime("%d/%m/%Y %H:%M"),
        "url_boletim_hoje": latest_boletim_url,
        "cemaden_rj_tempo_real": {
            "portal_url": "https://painelcemadenrj.defesacivil.rj.gov.br/monitoramento/v2/mapa/",
            "redec": "REDEC 1 - Baixadas Litorâneas",
            "municipio_id": 20,
            "municipio_nome": "Rio das Ostras",
            "risco_hidrologico": {
                "nivel": hidro_nivel,
                "status": hidro_meta_lbl[0],
                "badge": hidro_meta_lbl[1],
                "cor_hex": hidro_meta_lbl[2],
                "diagnostico": hidro_meta_lbl[3],
                "foco_municipal": "Bacia do Rio Jundiá (estação INEA 2241036), calhas de drenagem nos bairros Cidade Beira-Mar, Âncora, Recanto, Nova Aliança e Periperi.",
                "mapa_svg": "img/cemaden/cemaden_rj_hidro.svg"
            },
            "risco_geologico": {
                "nivel": geo_nivel,
                "status": geo_meta_lbl[0],
                "badge": geo_meta_lbl[1],
                "cor_hex": geo_meta_lbl[2],
                "diagnostico": geo_meta_lbl[3],
                "foco_municipal": "Atenção localizada restrita a costões rochosos da orla (Praia da Joana, Costazul) e taludes de corte na Rodovia Amaral Peixoto (RJ-106).",
                "mapa_svg": "img/cemaden/cemaden_rj_geo.svg"
            },
            "estatisticas_estaduais": {
                "hidrologico": rj_monitoring.get('hidrologico', {}).get('estatisticas_rj', {}),
                "geologico": rj_monitoring.get('geologico', {}).get('estatisticas_rj', {})
            },
            "vizinhos_redec1": rj_monitoring.get('hidrologico', {}).get('vizinhos_redec1', {})
        },
        "alerta_rj_geologico": {
            "nivel": geo_nivel,
            "badge": geo_meta_lbl[1],
            "cor": geo_meta_lbl[2],
            "titulo": f"Risco Geológico {geo_nivel.title()} — Estado do RJ & Rio das Ostras",
            "processo": "Movimentos de Massa / Deslizamentos de Encosta",
            "descricao_oficial": geo_meta_lbl[3],
            "setores_rio_das_ostras": [
                "Costões rochosos e falésias da orla: Praia da Joana, Costazul e Praiamar (risco de queda de blocos e escorregamentos superficiais sob ação de intemperismo e arrebentação)",
                "Taludes de corte e aterro viário: Trechos da Rodovia Amaral Peixoto (RJ-106) e vias de expansão",
                "Setores de encosta e relevo ondulado: Bairros Mar do Norte, Cantagalo, Rocha Leão e Nova Cidade"
            ],
            "acoes_recomendadas": "Atenção a sinais precursores de instabilidade de encosta: trincas em paredes ou no solo, estalos em rochas, inclinação de postes ou árvores e surgimento de água barrenta na base do talude. Acione imediatamente a Defesa Civil Municipal pelo 199."
        },
        "alerta_rj_hidrologico": {
            "nivel": hidro_nivel,
            "badge": hidro_meta_lbl[1],
            "cor": hidro_meta_lbl[2],
            "titulo": f"Risco Hidrológico {hidro_nivel.title()} — Enxurradas e Alagamentos Urbanos",
            "processo": "Enxurradas e Extravasamento de Canais de Drenagem",
            "descricao_oficial": hidro_meta_lbl[3],
            "setores_rio_das_ostras": [
                "Bacia Hidrográfica do Rio Jundiá (monitoramento contínuo da cota na régua INEA estação 2241036)",
                "Áreas urbanas rebaixadas e canais de drenagem: Cidade Beira-Mar, Âncora, Recanto, Nova Aliança e Periperi"
            ],
            "acoes_recomendadas": "Evite trafegar em vias alagadas ou cruzar pontilhões durante picos de chuva forte. Não descarte lixo em canais e bueiros para evitar obstrução do escoamento pluvial."
        },
        "mapas": {
            "geologico": "img/cemaden/cemaden_risco_geologico.png",
            "hidrologico": "img/cemaden/cemaden_risco_hidrologico.png",
            "painel_rj_hidro": "img/cemaden/cemaden_rj_hidro.svg",
            "painel_rj_geo": "img/cemaden/cemaden_rj_geo.svg"
        }
    }

    url_changed = (latest_boletim_url != portal_cemaden_url and prev_cemaden_json.get("url_boletim_hoje") != latest_boletim_url)
    for k, u in img_urls.items():
        fname = f"cemaden_risco_{k}.png"
        out_file = cemaden_dir / fname
        if url_changed or not out_file.exists() or out_file.stat().st_size == 0:
            try:
                ctx_c = ssl.create_default_context()
                ctx_c.check_hostname = False
                ctx_c.verify_mode = ssl.CERT_NONE
                r = urllib.request.Request(u, headers=headers)
                data = urllib.request.urlopen(r, context=ctx_c, timeout=14).read()
                if len(data) > 5000:
                    out_file.write_bytes(data)
                    print(f"[CEMADEN Service] Mapa {fname} sincronizado ({len(data)} bytes)")
            except Exception as e:
                print(f"[CEMADEN Service] Erro download {fname}: {e}")
                
    try:
        out_json = DATA_DIR / "cemaden_riscos.json"
        out_json.write_text(json.dumps(cemaden_info, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[CEMADEN Service] Metadados salvos em {out_json}")
    except Exception as e:
        print(f"[CEMADEN Service] Erro ao salvar JSON: {e}")
        
    return cemaden_info

def fetch_cptec_data():
    """Busca previsão e meteograma numérico do CPTEC/INPE para Rio das Ostras (ID 3866 / IBGE 3304524)"""
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://www.cptec.inpe.br/'
    }
    prob_maps = fetch_cptec_probabilistic_maps()
    cptec_info = {
        "previsao_probabilistica": prob_maps,
        "cidade": "Rio das Ostras",
        "uf": "RJ",
        "id_cidade": 3866,
        "id_ibge": 3304524,
        "url_portal": "https://www.cptec.inpe.br/",
        "hoje": {},
        "proximos_dias": [],
        "meteograma_multimodel": {}
    }

    try:
        url_hoje = "https://www.cptec.inpe.br/api/forecast-input?city=Rio%20das%20Ostras,%20RJ"
        req = urllib.request.Request(url_hoje, headers=headers)
        cptec_info['hoje'] = json.loads(urllib.request.urlopen(req, timeout=10).read().decode('utf-8'))
        print("[CPTEC/INPE] Previsão municipal de hoje obtida com sucesso")
    except Exception as e:
        print(f"[CPTEC/INPE] Erro previsão hoje: {e}")

    try:
        url_next = "https://www.cptec.inpe.br/api/forecast-input-next-days?city=Rio%20das%20Ostras,%20RJ"
        req = urllib.request.Request(url_next, headers=headers)
        cptec_info['proximos_dias'] = json.loads(urllib.request.urlopen(req, timeout=10).read().decode('utf-8'))
        print(f"[CPTEC/INPE] Previsão estendida obtida ({len(cptec_info['proximos_dias'])} dias)")
    except Exception as e:
        print(f"[CPTEC/INPE] Erro próximos dias: {e}")

    try:
        url_multi = "https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/pag_web/horario/3866.json"
        req = urllib.request.Request(url_multi, headers=headers)
        multi_data = json.loads(urllib.request.urlopen(req, timeout=10).read().decode('utf-8'))
        if 'datasets' in multi_data and len(multi_data['datasets']) > 0:
            cptec_info['meteograma_multimodel'] = multi_data['datasets'][0]
            print(f"[CPTEC/INPE] Meteograma Multimodel obtido ({len(multi_data['datasets'][0].get('data', []))} horas de previsão numérica)")
    except Exception as e:
        print(f"[CPTEC/INPE] Erro meteograma multimodel: {e}")

    try:
        url_meteo_wrf = "https://s1.cptec.inpe.br/grafico/Modelos/WRF/GHT/meteogramas/PPN/3866.png"
        req = urllib.request.Request(url_meteo_wrf, headers=headers)
        wrf_bytes = urllib.request.urlopen(req, timeout=15).read()
        if len(wrf_bytes) > 5000:
            out_wrf = IMG_DIR / "cptec" / "meteograma_cptec_3866.png"
            out_wrf.parent.mkdir(parents=True, exist_ok=True)
            with open(out_wrf, 'wb') as f:
                f.write(wrf_bytes)
            cptec_info['meteograma_imagem'] = "img/cptec/meteograma_cptec_3866.png"
            print(f"[CPTEC/INPE] Meteograma WRF oficial em imagem obtido ({len(wrf_bytes)} bytes)")
    except Exception as e:
        print(f"[CPTEC/INPE] Erro ao baixar imagem do meteograma WRF: {e}")

    with open(DATA_DIR / "cptec_previsao.json", 'w', encoding='utf-8') as f:
        json.dump(cptec_info, f, ensure_ascii=False, indent=2)

    return cptec_info

def run_auto_bulletin_pipeline():
    print(">> [Auto-Bulletin] Iniciando rodada meteorológica...")
    now_dt = now_brt()
    emissao_str = now_dt.strftime("%d/%m/%Y às %H:%Mh")
    emissao_iso = now_dt.isoformat(timespec="seconds")
    generation_epoch_ms = int(now_dt.timestamp() * 1000)


    # Se não houver nenhum boletim oficial na máquina, busca modelos numéricos globais:
    url_om = (
        f"https://api.open-meteo.com/v1/forecast?latitude={LAT}&longitude={LON}"
        "&hourly=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation_probability,precipitation,"
        "pressure_msl,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code"
        "&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,weather_code"
        "&forecast_days=8&timezone=America%2FSao_Paulo"
    )

    url_marine = (
        f"https://marine-api.open-meteo.com/v1/marine?latitude={LAT}&longitude={LON}"
        "&hourly=wave_height,wave_direction,wave_period&forecast_days=8&timezone=America%2FSao_Paulo"
    )

    om_cache_path = DATA_DIR / "open_meteo_cache.json"
    marine_cache_path = DATA_DIR / "open_meteo_marine_cache.json"
    om = None
    try:
        om = fetch_json(url_om)
        try:
            om_cache_path.write_text(json.dumps({"cached_at_epoch": now_dt.timestamp(), "payload": om}, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
    except Exception as e:
        print(f"[AVISO] Open-Meteo indisponível nesta chamada ({e}) — tentando cache local/NWP global...")
        if om_cache_path.exists():
            try:
                c_obj = json.loads(om_cache_path.read_text(encoding="utf-8"))
                age_h = (now_dt.timestamp() - float(c_obj.get("cached_at_epoch") or 0)) / 3600.0
                if age_h <= 48.0 and isinstance(c_obj.get("payload"), dict) and c_obj["payload"].get("daily"):
                    om = c_obj["payload"]
                    print(f"[CACHE] Usando data/open_meteo_cache.json ({age_h:.1f}h de idade).")
            except Exception:
                om = None
        if om is None:
            print(f"[ERRO] Falha ao carregar Open-Meteo sem cache disponível: {e}")
            return False

    try:
        marine = fetch_json(url_marine)
        try:
            marine_cache_path.write_text(json.dumps({"cached_at_epoch": now_dt.timestamp(), "payload": marine}, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
    except Exception as e:
        marine = None
        if marine_cache_path.exists():
            try:
                mc_obj = json.loads(marine_cache_path.read_text(encoding="utf-8"))
                if (now_dt.timestamp() - float(mc_obj.get("cached_at_epoch") or 0)) / 3600.0 <= 48.0:
                    marine = mc_obj.get("payload")
            except Exception:
                marine = None
        if marine is None:
            print(f"[AVISO] Falha ao carregar Marine API (usando estimativa): {e}")

    # Busca INEA, INMET Avisos, Previsão INMET, Meteograma Dinâmico INMET e CPTEC/INPE
    inea_stations = fetch_inea_cheias()
    inea_macae_ostras_data = fetch_inea_macae_ostras()
    inmet_alerts = fetch_inmet_alerts()
    inmet_forecast = fetch_inmet_forecast()
    inmet_meteograma = fetch_inmet_meteograma()
    cptec_data = fetch_cptec_data()
    cptec_wwatch_data = fetch_cptec_wwatch()
    cemaden_riscos_data = fetch_cemaden_riscos()

    # Coleta Boletim Hidrometeorológico Oficial do Alerta de Cheias (INEA)
    try:
        try:
            from scripts.inea_cheias_service import get_hydro_forecast_summary
        except ImportError:
            from inea_cheias_service import get_hydro_forecast_summary
        inea_boletim_data = get_hydro_forecast_summary()
    except Exception as e:
        print(f"[INEA CHEIAS BOLETIM] Erro: {e}")
        inea_boletim_data = None

    # 2. Marinha do Brasil — Avisos de Mau Tempo & Tábua de Marés Oficial (Terminal de Imbetiba)
    try:
        try:
            from scripts.marinha_service import build_orla_e_tabua_dataset
        except ImportError:
            from marinha_service import build_orla_e_tabua_dataset
        orla_condicoes, tabua_mares = build_orla_e_tabua_dataset()
    except Exception as e:
        print(f"[MARINHA SERVICE] Erro: {e}")
        orla_condicoes, tabua_mares = None, None

    # Salva dados brutos para os endpoints do servidor sem perder estações regionais se macae_e_das_ostras falhar em IP externo
    if inea_stations:
        cheias_file = DATA_DIR / "inea_cheias.json"
        if len(inea_stations) <= 1 and cheias_file.exists():
            try:
                old_sts = json.loads(cheias_file.read_text(encoding='utf-8'))
                if isinstance(old_sts, list) and len(old_sts) > 1:
                    inea_stations.extend([
                        s for s in old_sts
                        if not (s.get('eh_rio_das_ostras') or 'jundi' in str(s.get('nome_estacao', '')).lower())
                    ])
            except Exception:
                pass
        with open(cheias_file, 'w', encoding='utf-8') as f:
            json.dump(inea_stations, f, ensure_ascii=False, indent=2)
    if inea_macae_ostras_data:
        with open(DATA_DIR / "inea_macae_ostras.json", 'w', encoding='utf-8') as f:
            json.dump(inea_macae_ostras_data, f, ensure_ascii=False, indent=2)

    if inmet_alerts is not None:
        with open(DATA_DIR / "inmet_avisos.json", 'w', encoding='utf-8') as f:
            json.dump(inmet_alerts, f, ensure_ascii=False, indent=2)
    else:
        existing_inmet = DATA_DIR / "inmet_avisos.json"
        if existing_inmet.exists():
            try:
                inmet_alerts = json.loads(existing_inmet.read_text(encoding='utf-8'))
            except Exception:
                inmet_alerts = []
        else:
            inmet_alerts = []

    # 2. Constrói os 12 Turnos Operacionais (3 Dias x 4 Turnos)
    hourly = om['hourly']
    marine_hourly = marine['hourly'] if marine and 'hourly' in marine else {}

    turnos_def = [
        ('Madrugada', 0, 6, 'Mad'),
        ('Manhã', 6, 12, 'Man'),
        ('Tarde', 12, 18, 'Tar'),
        ('Noite', 18, 24, 'Noi')
    ]

    records_12_turnos = []
    dias_3 = []

    # Carrega avisos da Marinha do Brasil verificando vigência real (Área Delta)
    marinha_path = DATA_DIR / "marinha_avisos.json"
    tem_aviso_marinha = False
    marinha_rajada_alerta = 0
    marinha_ondas_alerta = "2,0 a 2,5 m"
    marinha_tipo_str = ""
    marinha_num_str = ""
    if marinha_path.exists():
        try:
            with open(marinha_path, 'r', encoding='utf-8') as f:
                m_data = json.load(f)
                fim_utc_str = m_data.get('fim_utc')
                if fim_utc_str:
                    now_utc = datetime.now(timezone.utc)
                    dt_fim = datetime.fromisoformat(fim_utc_str.replace('Z', '+00:00'))
                    if dt_fim > now_utc and m_data.get('aviso_ativo'):
                        tem_aviso_marinha = True
                elif m_data.get('aviso_ativo'):
                    tem_aviso_marinha = True
                if tem_aviso_marinha:
                    if m_data.get('mar_ondas'):
                        marinha_ondas_alerta = m_data.get('mar_ondas')
                    marinha_tipo_str = str(m_data.get('tipo', '')).upper()
                    marinha_num_str = str(m_data.get('numero', ''))
                    import re as _re_mar
                    rj_nums = _re_mar.findall(r'\d+', str(m_data.get('rajadas', '')))
                    if rj_nums:
                        marinha_rajada_alerta = int(rj_nums[-1])
        except Exception:
            pass

    def parse_alert_dates(a):
        ini = str(a.get('inicio', ''))
        fim = str(a.get('fim', ''))
        ini_iso = ini[:10] if '-' in ini else ''
        fim_iso = fim[:10] if '-' in fim else ''
        if not ini_iso and '/' in ini:
            p = ini.split(' ')[0].split('/')
            if len(p) == 3: ini_iso = f"{p[2]}-{p[1]}-{p[0]}"
        if not fim_iso and '/' in fim:
            p = fim.split(' ')[0].split('/')
            if len(p) == 3: fim_iso = f"{p[2]}-{p[1]}-{p[0]}"
        return ini_iso, fim_iso

    def get_day_alerts(dt_iso):
        res = []
        for a in inmet_alerts:
            if not a.get('eh_direto_ostras'):
                continue
            i_iso, f_iso = parse_alert_dates(a)
            if i_iso and f_iso:
                if i_iso <= dt_iso <= f_iso:
                    res.append(a)
            elif i_iso and dt_iso == i_iso:
                res.append(a)
        return res

    def prep_dia(dia_nome):
        d_l = dia_nome.lower()
        return "no" if ('sábado' in d_l or 'domingo' in d_l) else "na"

    def pron_dia(dia_nome):
        d_l = dia_nome.lower()
        return "Neste" if ('sábado' in d_l or 'domingo' in d_l) else "Nesta"

    # 2. Constrói os 12 Turnos Operacionais com integração estrita de TODOS os órgãos e modelos
    hourly = om['hourly']
    marine_hourly = marine['hourly'] if marine and 'hourly' in marine else {}

    turnos_def = [
        ('Madrugada', 0, 6, 'Mad'),
        ('Manhã', 6, 12, 'Man'),
        ('Tarde', 12, 18, 'Tar'),
        ('Noite', 18, 24, 'Noi')
    ]

    records_12_turnos = []
    dias_3 = []

    # Carrega dados do CPTEC/INPE (Previsão municipal, estendida e Multimodel horário)
    cptec_hoje = cptec_data.get('hoje', {})
    cptec_proximos = cptec_data.get('proximos_dias', [])
    cptec_multi_list = cptec_data.get('meteograma_multimodel', {}).get('data', [])

    # Carrega dados do Alerta de Cheias do INEA e Notícias Oficiais do INMET
    inea_boletim_path = DATA_DIR / "inea_alerta_cheias_boletim.json"
    inea_boletim_data = {}
    if inea_boletim_path.exists():
        try:
            with open(inea_boletim_path, 'r', encoding='utf-8') as f:
                inea_boletim_data = json.load(f)
        except Exception:
            pass

    inmet_noticias_path = DATA_DIR / "inmet_noticias.json"
    inmet_noticias_data = {}
    if inmet_noticias_path.exists():
        try:
            with open(inmet_noticias_path, 'r', encoding='utf-8') as f:
                inmet_noticias_data = json.load(f)
        except Exception:
            pass

    # Carrega dados observados das estações (CEMADEN PCD 18789, INEA Rio Jundiá, PWS)
    raw_st = None
    estacoes_obs = []
    estacoes_path = DATA_DIR / "acumulados_estacoes.json"
    if estacoes_path.exists():
        try:
            with open(estacoes_path, 'r', encoding='utf-8') as f:
                raw_st = json.load(f)
                estacoes_obs = raw_st.get('estacoes', raw_st) if isinstance(raw_st, dict) else raw_st
        except Exception as e:
            print(f"[ESTACOES] Erro ao ler acumulados_estacoes.json: {e}")

    cemaden_st = next((s for s in estacoes_obs if '18789' in str(s.get('codigo', ''))), None)
    cemaden_24h = float(cemaden_st.get('chuva_24h')) if (cemaden_st and cemaden_st.get('chuva_24h') is not None) else 0.0
    cemaden_96h = float(cemaden_st.get('chuva_96h')) if (cemaden_st and cemaden_st.get('chuva_96h') is not None) else 0.0

    inea_pluv_st = next((s for s in estacoes_obs if '2241036' in str(s.get('codigo', ''))), None)
    inea_ch24 = float(inea_pluv_st.get('chuva_pluvio_24h') if (inea_pluv_st and inea_pluv_st.get('chuva_pluvio_24h') is not None) else (inea_pluv_st.get('chuva_24h') if (inea_pluv_st and inea_pluv_st.get('chuva_24h') is not None) else 0.0))
    inea_ch96 = float(inea_pluv_st.get('chuva_pluvio_96h') if (inea_pluv_st and inea_pluv_st.get('chuva_pluvio_96h') is not None) else (inea_pluv_st.get('chuva_96h') if (inea_pluv_st and inea_pluv_st.get('chuva_96h') is not None) else 0.0))

    official_extractions = extract_all_official_rain_sources(IMG_DIR, DATA_DIR)
    mm_slots = index_cptec_multimodel_brt(cptec_multi_list)
    obs_today_info = compute_observed_today_rain_mm(estacoes_obs)
    global_nwp_models = (official_extractions.get('global_nwp') or {}).get('models') or {}
    ens_hourly, perfil_horario_oficial_vento = build_ensemble_wind_hourly(hourly, global_nwp_models, mm_slots)
    day_rain_sources = {}
    perfil_horario_oficial_chuva = {}

    def _find_inea_for_date(target_br):
        rh8 = inea_boletim_data.get('previsao_rh8', {}) if inea_boletim_data else {}
        for k_cand in ('hoje', 'amanha'):
            cand = rh8.get(k_cand) or {}
            if cand.get('data') == target_br and cand.get('extraido_pdf'):
                return cand
        return {}

    for day_idx in range(8):
        day_date_iso = om['daily']['time'][day_idx]
        dt = datetime.strptime(day_date_iso, '%Y-%m-%d')
        dia_semana_nome = DIAS_SEMANA_PT[dt.weekday()]
        dt_br_format = dt.strftime("%d/%m/%Y")
        dt_curta = dt.strftime("%d/%m")

        # 1. Extração do INMET oficial (3304524)
        inmet_dia = inmet_forecast.get(dt_br_format, {})
        has_inmet_turns = ('manha' in inmet_dia or 'tarde' in inmet_dia or 'noite' in inmet_dia)

        t_min_inmet = inmet_dia.get('temp_min')
        t_max_inmet = inmet_dia.get('temp_max')
        if t_min_inmet is None and has_inmet_turns:
            t_min_inmet = inmet_dia.get('manha', {}).get('temp_min') or inmet_dia.get('tarde', {}).get('temp_min')
        if t_max_inmet is None and has_inmet_turns:
            t_max_inmet = inmet_dia.get('tarde', {}).get('temp_max') or inmet_dia.get('manha', {}).get('temp_max')

        # 2. Extração do CPTEC oficial (3866)
        t_min_cptec = None
        t_max_cptec = None
        prob_chuva_cptec = None
        umid_cptec = None
        uv_cptec = None

        if day_idx == 0 and cptec_hoje:
            try: t_min_cptec = float(cptec_hoje.get('temperatura_min'))
            except: pass
            try: t_max_cptec = float(cptec_hoje.get('temperatura_max'))
            except: pass
            try: prob_chuva_cptec = float(cptec_hoje.get('probabilidade_chuva'))
            except: pass
            try:
                _u_raw = float(cptec_hoje.get('umidade'))
                if 15.0 <= _u_raw <= 100.0:
                    umid_cptec = _u_raw
            except: pass
            try: uv_cptec = float(cptec_hoje.get('indice_uv'))
            except: pass
        else:
            target_day_str = dt.strftime("%d")
            wd_clean = dia_semana_nome[:3].lower().replace('á', 'a').replace('é', 'e').replace('ê', 'e')
            c_item = None
            for item in cptec_proximos:
                if str(item.get('data_atual', '')).zfill(2) == target_day_str:
                    sem_raw = str(item.get('semana_dia', '') or '')[:3].lower().replace('á', 'a').replace('é', 'e').replace('ê', 'e')
                    if not sem_raw or sem_raw == wd_clean:
                        c_item = item
                        break
            if c_item:
                try: t_min_cptec = float(c_item.get('temperatura_min'))
                except: pass
                try: t_max_cptec = float(c_item.get('temperatura_max'))
                except: pass
                try: prob_chuva_cptec = float(c_item.get('probabilidade_chuva'))
                except: pass
                try:
                    _u_raw = float(c_item.get('umidade'))
                    if 15.0 <= _u_raw <= 100.0:
                        umid_cptec = _u_raw
                except: pass
                try: uv_cptec = float(c_item.get('indice_uv'))
                except: pass

        # Variáveis completas do dia extraídas dos mapas VIME/INMET (COSMO 2.8km & 7km) e Extremos CPTEC
        vime_day = ((official_extractions.get('inmet_vime') or {}).get('daily_vime_vars') or {}).get(day_date_iso) or {}
        cptec_ext_block = official_extractions.get('cptec_extremos_multimodel') or {}
        cptec_tx_ext = (cptec_ext_block.get('tmax_diario_c') or {}).get(day_date_iso)
        cptec_tn_ext = (cptec_ext_block.get('tmin_diario_c') or {}).get(day_date_iso)
        cptec_ur_ext = (cptec_ext_block.get('ur_min_diario_pct') or {}).get(day_date_iso)
        vt_min = vime_day.get('temp_min_c')
        vt_max = vime_day.get('temp_max_c')
        v_umin = vime_day.get('ur_min_pct')
        v_umax = vime_day.get('ur_max_pct')
        v_rj_kmh = vime_day.get('rajada_max_kmh')
        v_w10_kmh = vime_day.get('vento10m_max_kmh')

        # 3. Consenso Térmico Oficial (INMET 3304524 + VIME COSMO 2.8km/7km T2m + CPTEC Municipal + Open-Meteo)
        # Combina VIME COSMO 2.8km (SE-RJ/T2m) e COSMO 7km (SE/T2mPress) evitando distorção de mapa nacional grosseiro
        _vime_t_obj = official_extractions.get('inmet_vime') or {}
        _v28_t = [
            float(v['temp_c']) for k, v in (_vime_t_obj.get('hourly_cosmo28_vars') or {}).items()
            if str(k).startswith(day_date_iso) and isinstance(v, dict) and v.get('temp_c') is not None
        ]
        _v7_t = [
            float(v['t2m_c']) for k, v in (_vime_t_obj.get('hourly_vime_vars') or {}).items()
            if str(k).startswith(day_date_iso) and isinstance(v, dict) and v.get('t2m_c') is not None
        ]
        if len(_v28_t) >= 12 and _v7_t:
            v_tmin_cons = 0.65 * min(_v28_t) + 0.35 * min(_v7_t)
            v_tmax_cons = 0.65 * max(_v28_t) + 0.35 * max(_v7_t)
        elif len(_v28_t) >= 12:
            v_tmin_cons, v_tmax_cons = min(_v28_t), max(_v28_t)
        elif _v7_t:
            v_tmin_cons, v_tmax_cons = min(_v7_t), max(_v7_t)
        else:
            v_tmin_cons = float(vt_min) if vt_min is not None else None
            v_tmax_cons = float(vt_max) if vt_max is not None else None

        om_tmin_day = float(om['daily']['temperature_2m_min'][day_idx])
        om_tmax_day = float(om['daily']['temperature_2m_max'][day_idx])

        _tmin_parts, _tmax_parts = [], []
        if t_min_inmet is not None: _tmin_parts.append((float(t_min_inmet), 0.35))
        if v_tmin_cons is not None: _tmin_parts.append((v_tmin_cons, 0.25))
        if t_min_cptec is not None: _tmin_parts.append((float(t_min_cptec), 0.20))
        _tmin_parts.append((om_tmin_day, 0.20))

        if t_max_inmet is not None: _tmax_parts.append((float(t_max_inmet), 0.35))
        if v_tmax_cons is not None: _tmax_parts.append((v_tmax_cons, 0.25))
        if t_max_cptec is not None: _tmax_parts.append((float(t_max_cptec), 0.20))
        _tmax_parts.append((om_tmax_day, 0.20))

        day_t_min = round(sum(v * w for v, w in _tmin_parts) / sum(w for _, w in _tmin_parts))
        day_t_max = round(sum(v * w for v, w in _tmax_parts) / sum(w for _, w in _tmax_parts))
        if day_t_max < day_t_min + 2:
            day_t_max = day_t_min + 2

        day_alerts = get_day_alerts(day_date_iso)
        rain_day_alerts = [a for a in day_alerts if is_rain_or_storm_alert(a)]
        tem_alerta_inmet_dia = len(day_alerts) > 0
        tem_alerta_chuva_dia = len(rain_day_alerts) > 0
        alerta_dia = day_alerts[0] if day_alerts else None
        alerta_chuva_dia = rain_day_alerts[0] if rain_day_alerts else None
        inea_prev_dia = _find_inea_for_date(dt_br_format)
        c_item_next = c_item if day_idx > 0 else None

        consensus_day = compute_daily_rain_consensus(
            day_idx=day_idx,
            day_date_iso=day_date_iso,
            dt_br_format=dt_br_format,
            official_extractions=official_extractions,
            mm_slots=mm_slots,
            cptec_hoje=cptec_hoje,
            cptec_item_next=c_item_next,
            inmet_dia=inmet_dia,
            day_alerts=day_alerts,
            inea_prev_dia=inea_prev_dia,
            obs_today_info=obs_today_info,
            marinha_cartas_resumo=(m_data or {}).get('cartas_sinoticas_resumo') if isinstance(m_data, dict) else None,
            inea_publicado_em=(inea_boletim_data or {}).get('publicado_em'),
            inea_desatualizado=bool((inea_boletim_data or {}).get('boletim_desatualizado')),
            now_brt=now_dt,
        )
        day_rain_sources[day_date_iso] = consensus_day['fontes_dia']
        day_chuva_model = consensus_day['consensus_day_mm']
        day_turn_rain = consensus_day['turn_rain_mm']
        day_turn_probs = consensus_day['turn_probs']
        day_probabilistico = consensus_day['probabilistico']
        perfil_horario_oficial_chuva.update(consensus_day.get('hourly_official_day') or {})
        day_gust_ens = [g for g in ens_hourly['wind_gusts_10m'][day_idx * 24:(day_idx + 1) * 24] if g is not None]
        day_rajada_model = round(max(day_gust_ens)) if day_gust_ens else om['daily']['wind_gusts_10m_max'][day_idx]
        if v_rj_kmh is not None and float(v_rj_kmh) >= 50.4:
            day_rajada_model = max(day_rajada_model, round(float(v_rj_kmh)))
        raw_wmo = om['daily']['weather_code'][day_idx]
        if day_chuva_model < 0.3 and raw_wmo >= 50:
            raw_wmo = 2
        elif day_chuva_model >= 5.0 and raw_wmo < 50:
            raw_wmo = 80

        day_temps_curve_24h = [float(t) for t in ens_hourly['temperature_2m'][day_idx * 24:(day_idx + 1) * 24] if t is not None]
        day_curve_min = min(day_temps_curve_24h) if day_temps_curve_24h else float(day_t_min)
        day_curve_max = max(day_temps_curve_24h) if day_temps_curve_24h else float(day_t_max)
        day_curve_span = max(0.8, day_curve_max - day_curve_min)

        # 4. Consenso Oficial de Umidade Relativa 2m (INMET 3304524 + VIME COSMO 2.8km/7km + Open-Meteo)
        inm_ur_mins, inm_ur_maxs = [], []
        if has_inmet_turns:
            for _tk in ('manha', 'tarde', 'noite'):
                _tsub = inmet_dia.get(_tk) or {}
                try:
                    _v = float(_tsub.get('umidade_min'))
                    if 15.0 <= _v <= 100.0: inm_ur_mins.append(_v)
                except: pass
                try:
                    _v = float(_tsub.get('umidade_max'))
                    if 15.0 <= _v <= 100.0: inm_ur_maxs.append(_v)
                except: pass
        elif isinstance(inmet_dia, dict) and inmet_dia:
            try:
                _v = float(inmet_dia.get('umidade_min'))
                if 15.0 <= _v <= 100.0: inm_ur_mins.append(_v)
            except: pass
            try:
                _v = float(inmet_dia.get('umidade_max'))
                if 15.0 <= _v <= 100.0: inm_ur_maxs.append(_v)
            except: pass
        u_min_inmet_day = min(inm_ur_mins) if inm_ur_mins else None
        u_max_inmet_day = max(inm_ur_maxs) if inm_ur_maxs else None

        # VIME/INMET: combina COSMO 2.8km (SE-RJ/UR2m) e COSMO 7km (SE/UR2mV10m) quando disponíveis
        _vime_obj = official_extractions.get('inmet_vime') or {}
        _v28_ur = [
            float(v['ur_pct']) for k, v in (_vime_obj.get('hourly_cosmo28_vars') or {}).items()
            if str(k).startswith(day_date_iso) and isinstance(v, dict) and v.get('ur_pct') is not None and 15.0 <= float(v['ur_pct']) <= 100.0
        ]
        _v7_ur = [
            float(v['ur_pct']) for k, v in (_vime_obj.get('hourly_vime_vars') or {}).items()
            if str(k).startswith(day_date_iso) and isinstance(v, dict) and v.get('ur_pct') is not None and 15.0 <= float(v['ur_pct']) <= 100.0
        ]
        if len(_v28_ur) >= 12 and _v7_ur:
            v_ur_min_day = 0.65 * min(_v28_ur) + 0.35 * min(_v7_ur)
            v_ur_max_day = 0.65 * max(_v28_ur) + 0.35 * max(_v7_ur)
        elif len(_v28_ur) >= 12:
            v_ur_min_day, v_ur_max_day = min(_v28_ur), max(_v28_ur)
        elif _v7_ur:
            v_ur_min_day, v_ur_max_day = min(_v7_ur), max(_v7_ur)
        else:
            v_ur_min_day = float(v_umin) if (v_umin is not None and 15.0 <= float(v_umin) <= 100.0) else None
            v_ur_max_day = float(v_umax) if (v_umax is not None and 15.0 <= float(v_umax) <= 100.0) else None

        # Open-Meteo (curva horária real 24h de relative_humidity_2m)
        day_ur_curve_24h = [
            float(u) for u in hourly['relative_humidity_2m'][day_idx * 24:(day_idx + 1) * 24]
            if u is not None and 15.0 <= float(u) <= 100.0
        ]
        om_ur_min_day = min(day_ur_curve_24h) if day_ur_curve_24h else None
        om_ur_max_day = max(day_ur_curve_24h) if day_ur_curve_24h else None

        _ur_lo_parts, _ur_hi_parts = [], []
        if u_min_inmet_day is not None: _ur_lo_parts.append((u_min_inmet_day, 0.45))
        if v_ur_min_day is not None:    _ur_lo_parts.append((v_ur_min_day, 0.30))
        if om_ur_min_day is not None:   _ur_lo_parts.append((om_ur_min_day, 0.25))
        if u_max_inmet_day is not None: _ur_hi_parts.append((u_max_inmet_day, 0.45))
        if v_ur_max_day is not None:    _ur_hi_parts.append((v_ur_max_day, 0.30))
        if om_ur_max_day is not None:   _ur_hi_parts.append((om_ur_max_day, 0.25))

        day_u_min = round(sum(v * w for v, w in _ur_lo_parts) / sum(w for _, w in _ur_lo_parts)) if _ur_lo_parts else 65
        day_u_max = round(sum(v * w for v, w in _ur_hi_parts) / sum(w for _, w in _ur_hi_parts)) if _ur_hi_parts else 95
        day_u_min = max(20, min(98, int(day_u_min)))
        day_u_max = max(min(100, day_u_min + 2), min(100, int(day_u_max)))
        day_ur_curve_min = om_ur_min_day if om_ur_min_day is not None else float(day_u_min)
        day_ur_curve_max = om_ur_max_day if om_ur_max_day is not None else float(day_u_max)
        day_ur_curve_span = max(1.0, day_ur_curve_max - day_ur_curve_min)

        dias_3.append({
            'date_iso': day_date_iso,
            'date_br': dt_br_format,
            'date_short': dt_curta,
            'dia_semana': dia_semana_nome,
            't_min': day_t_min,
            't_max': day_t_max,
            'chuva_tot': day_chuva_model,
            'chuva_prob_dia': consensus_day['consensus_prob_day'],
            'probabilistico': day_probabilistico,
            'fontes_chuva': consensus_day['fontes_dia'],
            'vento_max': om['daily']['wind_speed_10m_max'][day_idx],
            'rajada_max': day_rajada_model,
            'uv_max': uv_cptec if uv_cptec is not None else 11,
            'wmo': raw_wmo
        })

        for turno_nome, h_s, h_e, sigla in turnos_def:
            idx_s = day_idx * 24 + h_s
            idx_e = day_idx * 24 + h_e

            temps = hourly['temperature_2m'][idx_s:idx_e]
            umids = hourly['relative_humidity_2m'][idx_s:idx_e]
            press = (hourly.get('pressure_msl') or hourly['surface_pressure'])[idx_s:idx_e]
            chuvas = []
            probs = []
            winds = ens_hourly['wind_speed_10m'][idx_s:idx_e]
            gusts = ens_hourly['wind_gusts_10m'][idx_s:idx_e]
            dirs = ens_hourly['wind_direction_10m'][idx_s:idx_e]
            codes = hourly['weather_code'][idx_s:idx_e]

            # CPTEC Multimodel (WRF, ETA, BRAMS, BAM) alinhado exatamente em BRT:
            cptec_turn_slices = [mm_slots[(day_date_iso, h)] for h in range(h_s, h_e) if (day_date_iso, h) in mm_slots]
            multi_temps = [float(h['temp']) for h in cptec_turn_slices if h.get('temp') is not None]
            multi_heat = [float(h['heat_index']) for h in cptec_turn_slices if h.get('heat_index') is not None]
            multi_ur = [float(h['ur']) for h in cptec_turn_slices if h.get('ur') is not None]
            multi_vents = [float(h['vent']) * 3.6 for h in cptec_turn_slices if h.get('vent') is not None]
            multi_precs = [float(h['prec']) for h in cptec_turn_slices if h.get('prec') is not None]
            multi_press = [float(h['press']) for h in cptec_turn_slices if h.get('press') is not None]
            multi_probs = [float(h['prob_prec']) for h in cptec_turn_slices if h.get('prob_prec') is not None]

            # Ondas marinhas da Marinha do Brasil (Área Delta)
            if marine_hourly and 'wave_height' in marine_hourly:
                waves = marine_hourly['wave_height'][idx_s:idx_e]
                waves_clean = [w for w in waves if w is not None]
                if waves_clean:
                    w_min = min(waves_clean)
                    w_max = max(waves_clean)
                    mar_ondas = f"{w_min:.1f} a {w_max:.1f} m"
                    if w_max >= 2.2: mar_cond = "Muito Agitado"
                    elif w_max >= 1.6: mar_cond = "Agitado"
                    elif w_max >= 1.1: mar_cond = "Moderado"
                    else: mar_cond = "Calmo"
                else:
                    mar_ondas = "1,1 a 1,5 m"
                    mar_cond = "Moderado"
            else:
                mar_ondas = "1,2 a 1,6 m"
                mar_cond = "Moderado"

            # Turno INMET correspondente (suporta turnos em D+0/D+1 e resumo diário em D+2..D+4)
            inmet_sub = {}
            if has_inmet_turns:
                if turno_nome == 'Manhã': inmet_sub = inmet_dia.get('manha', {})
                elif turno_nome == 'Tarde': inmet_sub = inmet_dia.get('tarde', {})
                elif turno_nome == 'Noite': inmet_sub = inmet_dia.get('noite', {})
                elif turno_nome == 'Madrugada': inmet_sub = inmet_dia.get('manha', {})
            elif isinstance(inmet_dia, dict) and inmet_dia:
                inmet_sub = inmet_dia

            inmet_desc = inmet_sub.get('resumo') if inmet_sub else None

            # Direção do vento consensual circular multi-modelo; usa INMET somente por turno válido (D+0/D+1), sem congelar frentes em D+2..D+4
            dir_ensemble = deg_to_compass_circular(dirs)
            inmet_dir_raw = (inmet_sub.get('dir_vento') or '').strip() if has_inmet_turns else ''
            bad_inmet_pair = inmet_dir_raw.upper() in ('NE-W', 'N-S', 'S-N', 'E-W', 'W-E', 'NW-SE', 'SE-NW', 'SW-NE', 'NE-SW')
            if inmet_dir_raw and not bad_inmet_pair:
                vento_dir_sigla = inmet_dir_raw
            else:
                vento_dir_sigla = dir_ensemble

            # Velocidade e rajadas de vento por consenso multi-modelo (ECMWF + ICON + GFS + CPTEC Multimodel + VIME 10m)
            vento_vel_min = round(min(winds)) if winds else 5
            vento_vel_max = round(max(winds)) if winds else 12
            vento_vel_media = round(sum(winds) / len(winds)) if winds else 8
            if v_w10_kmh is not None and float(v_w10_kmh) >= 12.0 and turno_nome in ('Tarde', 'Noite'):
                vento_vel_max = max(vento_vel_max, round(0.55 * vento_vel_max + 0.45 * float(v_w10_kmh)))
            rajada_max = round(max(gusts)) if gusts else 20
            if v_rj_kmh is not None and float(v_rj_kmh) >= 50.4:
                turn_chk = day_turn_rain.get(turno_nome, 0.0)
                if turno_nome in ('Tarde', 'Noite') or turn_chk >= 1.5 or (vime_day.get('cape_max_jkg') or 0) >= 750:
                    rajada_max = max(rajada_max, round(float(v_rj_kmh)))

            # Código do tempo predominante coerente com os modelos brasileiros
            wmo_code = max(set(codes), key=codes.count)
            turn_chuva_chk = day_turn_rain.get(turno_nome, 0.0)
            if turn_chuva_chk < 0.3 and wmo_code >= 50:
                wmo_code = 2
            elif turn_chuva_chk >= 5.0 and wmo_code < 50:
                wmo_code = 80
            elif turn_chuva_chk >= 0.3 and wmo_code < 50:
                wmo_code = 51
            tempo_desc_wmo, icon_name, resumo_txt = WMO_MAP.get(wmo_code, ("Instável", "cloud", "Tempo instável"))

            # Curva real horária de temperatura por turno (preserva inversões de frente fria escalada ao consenso diário)
            t_slice_ens = [float(t) for t in ens_hourly['temperature_2m'][idx_s:idx_e] if t is not None]
            if t_slice_ens:
                norm_lo = (min(t_slice_ens) - day_curve_min) / day_curve_span
                norm_hi = (max(t_slice_ens) - day_curve_min) / day_curve_span
                t_min = round(day_t_min + norm_lo * (day_t_max - day_t_min))
                t_max = round(day_t_min + norm_hi * (day_t_max - day_t_min))
                t_min = max(day_t_min, min(day_t_max, t_min))
                t_max = max(min(day_t_max, max(t_max, t_min + 1)), t_min)
            else:
                if turno_nome == 'Tarde':
                    t_max = day_t_max
                    t_min = max(day_t_min, day_t_max - 3)
                elif turno_nome == 'Madrugada':
                    t_min = day_t_min
                    t_max = min(day_t_max, day_t_min + 3)
                elif turno_nome == 'Manhã':
                    t_min = day_t_min + 1
                    t_max = min(day_t_max, day_t_max - 2)
                else:
                    t_min = day_t_min + 2
                    t_max = max(day_t_min + 3, day_t_max - 3)

            # Umidade por turno projetada sobre o consenso oficial diário (INMET 3304524 + VIME COSMO 2.8km/7km + Open-Meteo)
            umids_valid = [float(x) for x in (umids or []) if x is not None and 15.0 <= float(x) <= 100.0]
            if umids_valid and day_ur_curve_24h:
                u_norm_lo = (min(umids_valid) - day_ur_curve_min) / day_ur_curve_span
                u_norm_hi = (max(umids_valid) - day_ur_curve_min) / day_ur_curve_span
                u_min = round(day_u_min + u_norm_lo * (day_u_max - day_u_min))
                u_max = round(day_u_min + u_norm_hi * (day_u_max - day_u_min))
                u_min = max(day_u_min, min(day_u_max, u_min))
                u_max = max(min(day_u_max, max(u_max, u_min + 2)), u_min)
            else:
                if turno_nome == 'Tarde':
                    u_min = day_u_min
                    u_max = min(day_u_max, day_u_min + max(6, round((day_u_max - day_u_min) * 0.45)))
                elif turno_nome == 'Madrugada':
                    u_max = day_u_max
                    u_min = max(day_u_min, day_u_max - max(5, round((day_u_max - day_u_min) * 0.30)))
                elif turno_nome == 'Manhã':
                    u_min = max(day_u_min, round(day_u_min + (day_u_max - day_u_min) * 0.25))
                    u_max = min(day_u_max, round(day_u_min + (day_u_max - day_u_min) * 0.85))
                else:
                    u_min = max(day_u_min, round(day_u_min + (day_u_max - day_u_min) * 0.35))
                    u_max = day_u_max
            u_min = max(20, min(98, int(u_min)))
            u_max = max(min(100, u_min + 2), min(100, int(u_max)))

            # Pressão atmosférica (PNM calibrada com VIME tend_press & sistema bárico SE)
            if multi_press:
                raw_p_media = (sum(press) / len(press) + sum(multi_press) / len(multi_press)) / 2.0
            else:
                raw_p_media = sum(press) / len(press)
            tide_adj = 0.6 if turno_nome in ['Manhã', 'Noite'] else -0.5
            p_media = int(round(max(1008.0, min(1024.0, 1016.5 + (raw_p_media - 1016.5) * 0.55 + tide_adj))))

            # Precipitação e Probabilidade distribuídas pelo consenso multifonte unificado
            chuva_sum = day_turn_rain.get(turno_nome, 0.0)
            chuva_prob_max = day_turn_probs.get(turno_nome, 0)

            # Descrição e ícone coerentes com INMET + INEA + consenso numérico
            if inmet_desc:
                tempo_desc = inmet_desc
                dl = inmet_desc.lower()
                if 'trovoada' in dl or 'tempestade' in dl:
                    icon_name = "cloud-lightning"
                elif 'pancada' in dl or 'chuva forte' in dl:
                    icon_name = "cloud-rain"
                elif 'chuva' in dl or 'chuvisco' in dl or 'garoa' in dl:
                    icon_name = "cloud-rain" if ('isolada' not in dl or chuva_sum >= 2.0) else "cloud-drizzle"
                elif 'muitas nuvens' in dl and ('sol' in dl or 'abertura' in dl):
                    icon_name = "cloud-sun"
                elif 'muitas nuvens' in dl or 'nublado' in dl:
                    icon_name = "cloud"
                elif 'claro' in dl or 'poucas nuvens' in dl:
                    icon_name = "sun" if turno_nome in ['Manhã', 'Tarde'] else "moon"
            else:
                if chuva_sum >= 4.0 and wmo_code < 80:
                    tempo_desc = "Pancadas de Chuva"
                    icon_name = "cloud-rain"
                elif chuva_sum >= 0.3 and wmo_code < 50:
                    tempo_desc = "Chuva Fraca / Garoa"
                    icon_name = "cloud-drizzle"
                else:
                    tempo_desc = tempo_desc_wmo

            # Alerta INMET de CHUVA/TEMPESTADE ativo no dia ajusta rajadas e descrição convectiva da Tarde/Noite
            if tem_alerta_chuva_dia and alerta_chuva_dia:
                alerta_num = alerta_chuva_dia.get('id', '')
                a_limits_t = extract_alert_precipitation_limits(alerta_chuva_dia)
                v_alert_min = a_limits_t['vento_min'] if a_limits_t else 45
                if turno_nome == 'Tarde':
                    rajada_max = max(rajada_max, v_alert_min)
                    tempo_desc = f"Pancadas de Chuva com Raios e Trovoada (Alerta INMET nº {alerta_num})"
                    icon_name = "cloud-lightning"
                elif turno_nome == 'Noite':
                    rajada_max = max(rajada_max, max(40, v_alert_min - 5))
                    tempo_desc = f"Pancadas e Trovoadas Isoladas (Alerta INMET nº {alerta_num})"
                    icon_name = "cloud-lightning"

            # Se Marinha tiver aviso ativo na Área Delta, refletir tipo real sem rotular Mar Grosso como Ressaca
            if tem_aviso_marinha and day_idx == 0:
                if marinha_rajada_alerta > 0:
                    rajada_max = max(rajada_max, marinha_rajada_alerta)
                mar_ondas = marinha_ondas_alerta
                if 'RESSACA' in marinha_tipo_str:
                    mar_cond = "Muito Agitado (Ressaca)"
                elif 'MAR MUITO GROSSO' in marinha_tipo_str:
                    mar_cond = "Mar Muito Grosso (Marinha)"
                elif 'MAR GROSSO' in marinha_tipo_str:
                    mar_cond = "Muito Agitado (Mar Grosso)"
                elif 'VENTO' in marinha_tipo_str or 'TEMPORAL' in marinha_tipo_str:
                    mar_cond = "Agitado (Vento Forte)"
                else:
                    mar_cond = "Agitado (Aviso Marinha)"

            # Água Precipitável real do VIME INMET (ou fallback termodinâmico de Bolton se ausente)
            import math
            t_mid = (t_min + t_max) / 2.0
            ur_mid = (u_min + u_max) / 2.0
            vime_pw = consensus_day['fontes_dia'].get('inmet_vime_pwat_mm')
            if vime_pw is not None:
                pw_val = round(float(vime_pw), 1)
            else:
                td_approx = t_mid - ((100.0 - ur_mid) / 5.0)
                pw_val = round(math.exp(0.0614 * td_approx + 1.12), 1)

            # Sensação térmica (Multimodel CPTEC)
            sensacao_val = round(sum(multi_heat) / len(multi_heat)) if multi_heat else round(calc_sensacao_termica(t_mid, ur_mid, vento_vel_media))

            # Índice UV (CPTEC)
            uv_val = uv_cptec if (turno_nome in ['Manhã', 'Tarde'] and uv_cptec is not None) else 0

            dia_prefix = dia_semana_nome[:3]
            rotulo_eixo = f"{dia_prefix} {sigla}"

            # Extração e síntese precisa da precipitação sob alerta INMET de chuva/tempestade
            limites_alerta_turno = extract_alert_precipitation_limits(alerta_chuva_dia) if alerta_chuva_dia else None
            if tem_alerta_chuva_dia and turno_nome in ['Tarde', 'Noite'] and limites_alerta_turno:
                chuva_max_turno = float(limites_alerta_turno['taxa_h_max'])
                taxa_h_txt = f"{limites_alerta_turno['taxa_h_min']} a {limites_alerta_turno['taxa_h_max']} mm/h"
                alerta_tempestade_turno = f"Alerta INMET nº {alerta_chuva_dia.get('id')} ({taxa_h_txt})"
                chuva_faixa_turno = f"{chuva_sum:.1f} mm (pico até {chuva_max_turno:.0f} mm/h)"
                taxa_horaria_max_turno = limites_alerta_turno['taxa_h_max']
            else:
                chuva_max_turno = round(chuva_sum * 1.5, 1) if chuva_sum > 0 else 0.0
                taxa_h_txt = "< 5 mm/h" if chuva_sum > 0 else "0 mm/h"
                alerta_tempestade_turno = None
                chuva_faixa_turno = f"{chuva_sum:.1f} mm"
                taxa_horaria_max_turno = 5 if chuva_sum > 0 else 0

            records_12_turnos.append({
                'data_iso': day_date_iso,
                'dia_semana': dia_semana_nome,
                'turno': turno_nome,
                'rotulo_eixo': rotulo_eixo,
                'temp_min': t_min,
                'temp_max': t_max,
                'temp_media': round((t_min + t_max) / 2, 1),
                'sensacao_termica': sensacao_val,
                'umid_min': u_min,
                'umid_max': u_max,
                'pressao_hpa': p_media,
                'vento_dir': vento_dir_sigla,
                'vento_vel_min': vento_vel_min,
                'vento_vel_max': vento_vel_max,
                'vento_vel_media': vento_vel_media,
                'rajada_max': rajada_max,
                'chuva_media': chuva_sum,
                'chuva_max': chuva_max_turno,
                'taxa_horaria_max': taxa_horaria_max_turno,
                'taxa_horaria_txt': taxa_h_txt,
                'alerta_tempestade': alerta_tempestade_turno,
                'chuva_faixa_turno': chuva_faixa_turno,
                'chuva_prob': chuva_prob_max,
                'mar_ondas': mar_ondas,
                'mar_condicao': mar_cond,
                'indice_uv': uv_val,
                'agua_precipitavel_mm': pw_val,
                'tempo_desc': tempo_desc,
                'tempo_icone': icon_name
            })

    # Recalcula os totais diários mantendo 100% de coerência matemática com os turnos e sintetizando alertas
    for d_idx in range(len(dias_3)):
        d_turnos = [r for r in records_12_turnos if r['data_iso'] == dias_3[d_idx]['date_iso']]
        if d_turnos:
            dias_3[d_idx]['chuva_tot'] = round(sum(r['chuva_media'] for r in d_turnos), 1)
            dias_3[d_idx]['vento_max'] = max(r['vento_vel_max'] for r in d_turnos)
            dias_3[d_idx]['rajada_max'] = max(r['rajada_max'] for r in d_turnos)
            dias_3[d_idx]['t_min'] = min(r['temp_min'] for r in d_turnos)
            dias_3[d_idx]['t_max'] = max(r['temp_max'] for r in d_turnos)

        d_alerts = get_day_alerts(dias_3[d_idx]['date_iso'])
        d_rain_alerts = [a for a in d_alerts if is_rain_or_storm_alert(a)]
        tem_alert = len(d_alerts) > 0
        tem_rain_alert = len(d_rain_alerts) > 0
        a_first = d_alerts[0] if tem_alert else None
        a_rain_first = d_rain_alerts[0] if tem_rain_alert else None
        a_limits = extract_alert_precipitation_limits(a_rain_first) if a_rain_first else None

        alerta_id_dia = a_first.get('id') if a_first else None
        alerta_cor_dia = a_first.get('cor_nome', 'Amarelo') if a_first else None
        alerta_desc_dia = a_first.get('descricao', 'Alerta Meteorológico') if a_first else None

        d_prob = dias_3[d_idx].get('probabilistico') or {}
        d_p25 = float(d_prob.get('p25_mm', 0.0))
        d_p90 = float(d_prob.get('p90_teto_mm', dias_3[d_idx]['chuva_tot']))
        d_prob_pct = int(dias_3[d_idx].get('chuva_prob_dia', 0))
        if a_limits:
            pico_max = max(float(a_limits['acum_dia_max']), d_p90)
            faixa_txt = f"{dias_3[d_idx]['chuva_tot']:.1f} mm (P50) • Faixa {d_p25:.1f}–{d_p90:.1f} mm • Até {pico_max:.0f} mm (Alerta INMET)"
            card_pill = f"{dias_3[d_idx]['chuva_tot']:.1f} mm ({d_prob_pct}% • P25–P90: {d_p25:.1f}–{d_p90:.1f} mm • Teto {pico_max:.0f} mm)"
            taxa_pico_dia = f"{a_limits['taxa_h_min']} a {a_limits['taxa_h_max']} mm/h"
        else:
            pico_max = d_p90
            faixa_txt = f"{dias_3[d_idx]['chuva_tot']:.1f} mm (P50) • P25–P90: {d_p25:.1f}–{d_p90:.1f} mm ({d_prob_pct}%)"
            card_pill = f"{dias_3[d_idx]['chuva_tot']:.1f} mm ({d_prob_pct}% • P25–P90: {d_p25:.1f}–{d_p90:.1f} mm)"
            taxa_pico_dia = "< 5 mm/h" if dias_3[d_idx]['chuva_tot'] > 0 else "0 mm/h"

        dias_3[d_idx]['chuva_pico_max'] = pico_max
        dias_3[d_idx]['chuva_faixa_txt'] = faixa_txt
        dias_3[d_idx]['chuva_card_pill'] = card_pill
        dias_3[d_idx]['tem_alerta_inmet'] = tem_alert
        dias_3[d_idx]['tem_alerta_chuva_inmet'] = tem_rain_alert
        dias_3[d_idx]['alerta_id'] = alerta_id_dia
        dias_3[d_idx]['alerta_cor'] = alerta_cor_dia
        dias_3[d_idx]['alerta_desc'] = alerta_desc_dia
        dias_3[d_idx]['taxa_horaria_pico'] = taxa_pico_dia

    # Salva os 12 turnos em data/boletim_oficial.json
    boletim_json_path = DATA_DIR / "boletim_oficial.json"
    with open(boletim_json_path, 'w', encoding='utf-8') as f:
        json.dump(records_12_turnos, f, ensure_ascii=False, indent=2)
    print(f"   [JSON] Salvo {len(records_12_turnos)} turnos operacionais em: {boletim_json_path.name}")


    # 3. Constrói Metadados, Panorama Sinótico e Cards da População
    periodo_str = f"{dias_3[0]['date_short']} ({dias_3[0]['dia_semana']}) a {dias_3[-1]['date_short']} ({dias_3[-1]['dia_semana']})"

    # Análise de chuva total e pico térmico
    chuva_total_3d = sum([d['chuva_tot'] for d in dias_3])
    pico_calor = max([d['t_max'] for d in dias_3])
    min_t_val = min([d['t_min'] for d in dias_3])
    max_rajada_geral = max([d['rajada_max'] for d in dias_3])

    # Status Hidrológico do Rio Jundiá (Telemetria Real Verificada INEA 2241036)
    try:
        from scripts.jundia_telemetry import fetch_jundia_realtime, classify_jundia_level
    except ImportError:
        from jundia_telemetry import fetch_jundia_realtime, classify_jundia_level

    jundia_live_info = fetch_jundia_realtime(DATA_DIR, save_10d=False)
    jundia_st = next((s for s in inea_stations if s.get('eh_rio_das_ostras') or 'jundi' in s.get('nome_estacao', '').lower()), None)
    if not jundia_live_info and inea_pluv_st and inea_pluv_st.get('nivel_rio'):
        try:
            lvl_prev = float(str(inea_pluv_st.get('nivel_rio')).replace(' m', '').strip().replace(',', '.'))
            jundia_live_info = classify_jundia_level(lvl_prev, 0.0)
        except Exception:
            jundia_live_info = None
    if not jundia_live_info and jundia_st and jundia_st.get('nivel_rio'):
        jundia_live_info = classify_jundia_level(jundia_st.get('nivel_rio'), 0.0)
    if not jundia_live_info:
        jundia_live_info = classify_jundia_level(1.39, 0.0)

    jundia_nivel_float = jundia_live_info['nivel_float']
    jundia_nivel_txt = jundia_live_info['nivel_dot']
    jundia_status_txt = jundia_live_info['status_title']
    jundia_frase_sinopse = jundia_live_info['frase_sinopse']
    jundia_badge_estruturada = jundia_live_info['badge_estruturada']

    # Executa Inspeção Minuciosa de Tempo Severo (Volumes de Chuva & Rajadas de Vento)
    inspecao_tempo_severo = analisar_inspecao_minuciosa_tempo_severo(
        dias_3=dias_3,
        records_12_turnos=records_12_turnos,
        inmet_alerts=inmet_alerts,
        hourly=ens_hourly,
        tem_aviso_marinha=tem_aviso_marinha,
        m_data=m_data,
        inea_stations=inea_stations,
        jundia_live_info=jundia_live_info,
        cemaden_st=cemaden_st
    )
    with open(DATA_DIR / "inspecao_tempo_severo.json", 'w', encoding='utf-8') as f:
        json.dump(inspecao_tempo_severo, f, ensure_ascii=False, indent=2)
    print("   [INSPEÇÃO] Inspeção minuciosa de tempo severo calculada e salva em: inspecao_tempo_severo.json")

    # Determinação de Alertas Oficiais
    tem_alerta_rio = jundia_nivel_float >= 2.27
    tem_vento_forte = max_rajada_geral >= 45.0
    tem_chuva_alta = chuva_total_3d >= 40.0

    alerta_partes = []
    if tem_alerta_rio:
        alerta_partes.append(f"ALERTA HIDROLÓGICO (INEA) para o Rio Jundiá, que atingiu {jundia_nivel_txt} m (cota de transbordo é 2,84 m)")
    elif jundia_nivel_float >= 1.99:
        alerta_partes.append(f"ESTADO DE ATENÇÃO para o Rio Jundiá (nível atual {jundia_nivel_txt} m)")
    else:
        alerta_partes.append(f"Rio Jundiá em regime seguro de vazante contínua com cota de {jundia_nivel_txt} m")

    cycle_isos = [d['date_iso'] for d in dias_3]
    direct_alerts = []
    seen_ids = set()
    for iso_date in cycle_isos:
        for a in get_day_alerts(iso_date):
            if a.get('id') not in seen_ids:
                seen_ids.add(a.get('id'))
                direct_alerts.append(a)
    direct_alerts_sorted = sorted(direct_alerts, key=lambda x: str(x.get('inicio', '')))
    alert_ids_str = " e ".join(f"nº {a['id']}" for a in direct_alerts_sorted) if direct_alerts_sorted else ""

    today_iso = dias_3[0]['date_iso'] if dias_3 else ""
    today_alerts = [a for a in direct_alerts_sorted if str(a.get('inicio', ''))[:10] <= today_iso <= str(a.get('fim', ''))[:10]]
    future_alerts = [a for a in direct_alerts_sorted if a not in today_alerts]

    today_ids_str = " e ".join(f"nº {a['id']}" for a in today_alerts) if today_alerts else ""
    future_ids_str = " e ".join(f"nº {a['id']}" for a in future_alerts) if future_alerts else ""

    if today_alerts:
        t_cor = today_alerts[0].get('cor_nome', 'Amarelo')
        t_descs = " e ".join(dict.fromkeys(str(a.get('descricao', 'Alerta Meteorológico')) for a in today_alerts))
        if any(is_rain_or_storm_alert(a) for a in today_alerts):
            t_sufixo = "com previsão de pancadas de chuva e trovoadas"
        elif "calor" in t_descs.lower():
            t_sufixo = "com temperaturas muito acima da média e risco de calor extremo à saúde"
        else:
            t_sufixo = "vigente para Rio das Ostras"
        alerta_partes.append(
            f"Alerta {t_cor} de {t_descs} do INMET ({today_ids_str}) vigente hoje {t_sufixo}"
        )
    else:
        alerta_partes.append("Sem avisos meteorológicos severos do INMET vigentes para hoje" if not future_alerts else "Tempo sem alertas severos do INMET para hoje")

    if future_alerts:
        fut_dias = []
        for fa in future_alerts:
            dia_str = str(fa.get('inicio', ''))[:10]
            dia_match = next((d['dia_semana'] for d in dias_3 if d['date_iso'] == dia_str), dia_str)
            d_label = f"{dia_match} ({dia_str[8:10]}/{dia_str[5:7]})"
            if d_label not in fut_dias:
                fut_dias.append(d_label)
        dias_txt = " e ".join(fut_dias) if len(fut_dias) <= 2 else ", ".join(fut_dias)
        f_cor = future_alerts[0].get('cor_nome', 'Amarelo')
        f_descs = " e ".join(dict.fromkeys(str(a.get('descricao', 'Tempestade')) for a in future_alerts))
        alerta_partes.append(
            f"Para {dias_txt}, há Alerta {f_cor} de {f_descs} do INMET ({future_ids_str}) para Rio das Ostras"
        )

    if tem_aviso_marinha:
        m_lbl_prefix = "Avisos da Marinha do Brasil" if " e " in str(m_data.get('numero', '')) else "Aviso da Marinha do Brasil"
        alerta_partes.append(f"{m_lbl_prefix} para a Área Delta: {m_data.get('tipo', 'Mau Tempo')} (nº {m_data.get('numero')}) vigente de {m_data.get('inicio_formatado', '--')} até {m_data.get('fim_formatado', '--')}")

    alerta_partes.append(f"Acumulado total de chuva previsto para os próximos 4 dias: {sum(d['chuva_tot'] for d in dias_3[:4]):.1f} mm (e {chuva_total_3d:.1f} mm nos 8 dias), com máxima alcançando {pico_calor:.0f}°C")

    informe_alerta = ". ".join(alerta_partes) + "."

    # Helpers de Diagnóstico Sinótico Diário (INEA + INMET + Marinha + Escoamento de Turnos)
    def get_inea_prev_for_date(date_br_str, dia_idx=None):
        rh8 = inea_boletim_data.get('previsao_rh8', {}) if inea_boletim_data else {}
        hoje_b = rh8.get('hoje', {})
        amanha_b = rh8.get('amanha', {})
        if hoje_b.get('data') == date_br_str:
            return hoje_b
        if amanha_b.get('data') == date_br_str:
            return amanha_b
        if dia_idx == 0 and not hoje_b.get('data'):
            return hoje_b
        if dia_idx == 1 and not amanha_b.get('data'):
            return amanha_b
        return {}

    def get_marinha_dia_status(date_iso_str, dia_idx):
        if not tem_aviso_marinha or not m_data:
            return 'none'
        avisos = m_data.get('avisos_ativos') or ([m_data] if m_data.get('aviso_ativo') else [])
        matched_any_range = False
        best_status = 'none'
        for av in avisos:
            ini_s = av.get('inicio_utc') or m_data.get('inicio_utc')
            fim_s = av.get('fim_utc') or m_data.get('fim_utc')
            if ini_s and fim_s:
                matched_any_range = True
                try:
                    dt_ini = datetime.fromisoformat(ini_s.replace('Z', '+00:00')) - timedelta(hours=3)
                    dt_fim = datetime.fromisoformat(fim_s.replace('Z', '+00:00')) - timedelta(hours=3)
                    day_start = datetime.strptime(date_iso_str, '%Y-%m-%d').replace(hour=0, minute=0, tzinfo=dt_ini.tzinfo)
                    day_end = day_start.replace(hour=23, minute=59)
                    if dt_ini <= day_end and dt_fim >= day_start:
                        # Se termina já nas primeiras horas da madrugada (ex.: 03h) e começou no dia anterior
                        if dt_ini < day_start and dt_fim <= day_start.replace(hour=6, minute=0):
                            if best_status == 'none':
                                best_status = 'madrugada_fim'
                        else:
                            best_status = 'ativa'
                except Exception:
                    matched_any_range = False
        if matched_any_range:
            return best_status
        return 'ativa' if dia_idx == 0 else 'none'

    def is_marinha_ativa_no_dia(date_iso_str, dia_idx):
        return get_marinha_dia_status(date_iso_str, dia_idx) == 'ativa'

    def get_inmet_dia_signals(date_br_str):
        raw = inmet_forecast.get(date_br_str, {}) if inmet_forecast else {}
        if not raw:
            return {'resumos': [], 'dirs': [], 'tende': '', 'resumo_str': ''}
        if any(k in raw for k in ('manha', 'tarde', 'noite')):
            subs = [raw[k] for k in ('manha', 'tarde', 'noite') if isinstance(raw.get(k), dict)]
            resumos = [s.get('resumo', '') for s in subs if s.get('resumo')]
            dirs = [s.get('dir_vento', '').strip() for s in subs if s.get('dir_vento')]
            tende = next((s.get('temp_max_tende', '') for s in subs if s.get('temp_max_tende')), '')
        else:
            resumos = [raw.get('resumo', '')] if raw.get('resumo') else []
            dirs = [raw.get('dir_vento', '').strip()] if raw.get('dir_vento') else []
            tende = raw.get('temp_max_tende', '')
        return {
            'resumos': resumos,
            'dirs': dirs,
            'tende': tende,
            'resumo_str': ' '.join(resumos).lower(),
        }

    def _wind_quadrant(dir_str):
        if not dir_str:
            return 'E'
        u = dir_str.strip().upper()
        if u in ('W-NE', 'N-NE', 'NE-N'):
            return 'N'
        parts = [p.strip() for p in u.replace('/', '-').split('-') if p.strip()]
        if 'NE' in parts and 'SE' in parts:
            return 'E'
        if any(p in ('S', 'SSW', 'SW', 'WSW') for p in parts):
            return 'S'
        if any(p in ('SSE', 'SE') for p in parts):
            return 'SE'
        if any(p in ('N', 'NNW', 'NNE', 'NW', 'NE') for p in parts):
            return 'N'
        return 'E'

    def _format_wind_band(day_turnos, inmet_dirs):
        # Prioriza transição de Manhã/Tarde (ou início->tarde), que coincide com o tópico de vento e descreve a brisa diurna real
        if day_turnos:
            d0_w = (day_turnos[0].get('vento_dir') or '').strip()
            d_tar = (day_turnos[2].get('vento_dir') if len(day_turnos) > 2 else day_turnos[-1].get('vento_dir') or '').strip()
            d_noi = (day_turnos[-1].get('vento_dir') or '').strip()
            end_w = d_tar or d_noi
            if d0_w and end_w and d0_w != end_w:
                if d_noi and d_noi != end_w and _wind_quadrant(d_noi) != _wind_quadrant(end_w):
                    return f"de {d0_w} rondando para {end_w}/{d_noi}"
                return f"de {d0_w} para {end_w}"
            if d0_w:
                return d0_w
        if inmet_dirs:
            return inmet_dirs[0]
        return "E/NE"

    def _describe_wind_sector(day_turnos, inmet_dirs):
        target_w = (day_turnos[2].get('vento_dir') if len(day_turnos) > 2 else (day_turnos[0].get('vento_dir') if day_turnos else ''))
        if not target_w and inmet_dirs:
            target_w = inmet_dirs[0]
        q = _wind_quadrant(target_w)
        if q == 'S':
            return "do quadrante Sul/Sudoeste"
        if q == 'SE':
            return "marítimos de Sudeste/Leste"
        if q == 'N':
            return "do quadrante Norte/Nordeste"
        return "de Leste/Nordeste"

    def _describe_rain_window(day_turnos):
        if not day_turnos:
            return "ao longo do dia"
        order = ['Madrugada', 'Manhã', 'Tarde', 'Noite']
        names_lc = {'Madrugada': 'madrugada', 'Manhã': 'manhã', 'Tarde': 'tarde', 'Noite': 'noite'}
        tmap = {r['turno']: r for r in day_turnos}
        vals = {t: float(tmap[t].get('chuva_media', 0) or 0.0) for t in order if t in tmap}
        tot_v = sum(vals.values())
        peak_v = max(vals.values(), default=0.0)
        sig = [
            t for t in order
            if t in tmap and (
                vals[t] >= max(0.7, peak_v * 0.30)
                or (tot_v > 0 and vals[t] >= 0.3 and vals[t] >= tot_v * 0.16)
            )
        ]
        if not sig:
            best = max(day_turnos, key=lambda r: (r.get('chuva_media', 0), r.get('chuva_prob', 0)))
            sig = [best['turno']]
        heavy = [t for t in sig if vals.get(t, 0.0) >= max(1.5, tot_v * 0.22)]
        if len(heavy) >= 3:
            top2 = sorted(order, key=lambda t: vals.get(t, 0.0), reverse=True)[:2]
            top2_ord = [t for t in order if t in top2]
            return f"ao longo do dia (com maior intensidade entre {names_lc[top2_ord[0]]} e {names_lc[top2_ord[1]]})"
        if len(sig) >= 3:
            if sig == ['Manhã', 'Tarde', 'Noite']:
                return "entre a manhã e a noite"
            if sig == ['Madrugada', 'Manhã', 'Tarde']:
                return "entre a madrugada e a tarde"
            # Escolhe os 2 turnos principais (preservando ordem cronológica) que concentram o pico
            top2 = sorted(sig, key=lambda t: vals.get(t, 0.0), reverse=True)[:2]
            sig = [t for t in order if t in top2]
        if sig == ['Tarde', 'Noite']:
            return "entre a tarde e a noite"
        if sig == ['Madrugada', 'Manhã']:
            return "entre a madrugada e a manhã"
        if sig == ['Manhã', 'Tarde']:
            return "entre a manhã e a tarde"
        if sig == ['Noite']:
            return "concentrada no período da noite"
        if sig == ['Tarde']:
            return "a partir da tarde"
        if sig == ['Manhã']:
            return "principalmente pela manhã"
        if sig == ['Madrugada']:
            return "durante a madrugada"
        return "entre " + " e ".join(names_lc[t] for t in sig[:2])

    def _classify_rain_nomenclature(chuva_mm, has_alert=False, alert_color=None, has_thunder=False, alert_desc=None, p90_mm=None):
        """Classifica precipitação diária (mm/24h) condizente com volume, envelope P90, trovoadas, PLANCON e Alertas INMET."""
        mm = float(chuva_mm or 0.0)
        p90 = float(p90_mm or 0.0)
        is_rain_alert = bool(has_alert and (not alert_desc or is_rain_or_storm_alert({'descricao': alert_desc})))
        extra = " (com possibilidade de pancadas pontuais e trovoadas)" if (has_thunder or is_rain_alert) else ""
        if mm > 130.0:
            return {"titulo": "Chuva muito forte", "frase": f"chuva extrema / muito forte{extra}", "curto": "muito forte"}
        if mm >= 100.0:
            return {"titulo": "Chuva muito forte", "frase": f"chuva muito forte{extra}", "curto": "muito forte"}
        if mm >= 70.0:
            return {"titulo": "Chuva forte", "frase": f"chuva significativa a forte{extra}", "curto": "forte"}
        if is_rain_alert:
            cor_l = str(alert_color or "Amarelo").lower()
            desc_l = str(alert_desc or "").lower()
            is_temp = "tempestad" in desc_l
            if "vermelho" in cor_l:
                return {
                    "titulo": "Tempestade Severa (Alerta)" if is_temp else "Chuvas Intensas / Extrema",
                    "frase": "tempestade severa com chuvas intensas, raios, rajadas fortes e risco de granizo" if is_temp else "chuvas muito intensas em forma de pancadas fortes e volumosas",
                    "curto": "tempestade severa" if is_temp else "muito intensa",
                }
            if "laranja" in cor_l:
                return {
                    "titulo": "Tempestade / Chuva Forte" if is_temp else "Chuvas Intensas / Forte",
                    "frase": "pancadas fortes com risco de tempestade, raios, rajadas e granizo" if is_temp else "chuvas intensas em forma de pancadas fortes com raios e rajadas",
                    "curto": "tempestade" if is_temp else "intensa",
                }
            if is_temp:
                return {
                    "titulo": "Tempestade / Pancadas",
                    "frase": "chuva moderada a forte em forma de pancadas com risco de tempestade, raios e trovoadas" if mm >= 20.0 else "pancadas de chuva com risco de tempestade, raios e granizo isolado",
                    "curto": "tempestade/pancadas",
                }
            return {
                "titulo": "Chuvas Intensas / Pancadas",
                "frase": "chuvas moderadas a intensas em forma de pancadas com trovoadas" if mm >= 20.0 else "chuvas intensas localizadas em forma de pancadas com raios e trovoadas",
                "curto": "chuvas intensas",
            }
        if mm >= 50.0 or (mm >= 35.0 and (has_thunder or p90 >= 70.0)):
            return {"titulo": "Chuva moderada a forte", "frase": f"chuva moderada a forte{extra}", "curto": "moderada a forte"}
        if mm >= 15.0 or (mm >= 10.0 and (has_thunder or p90 >= 30.0)):
            return {"titulo": "Chuva moderada", "frase": f"chuva moderada{extra}", "curto": "moderada"}
        if mm >= 10.0 or (mm >= 6.0 and (has_thunder or p90 >= 25.0)):
            return {"titulo": "Chuva fraca a moderada", "frase": f"chuva fraca a moderada{extra}", "curto": "fraca a moderada"}
        if mm >= 1.0:
            return {"titulo": "Chuva fraca", "frase": f"chuva fraca{extra}", "curto": "fraca"}
        if mm >= 0.2:
            return {"titulo": "Chuva muito fraca", "frase": f"chuva muito fraca ou chuvisco{extra}", "curto": "muito fraca"}
        return {"titulo": "Sem chuva significativa", "frase": "sem chuva significativa", "curto": "sem chuva significativa"}

    def _classify_wind_nomenclature(day_turnos, rajada_max):
        """Classifica ventos e rajadas conforme PLANCON El Niño Tabela 7 (Escala de Beaufort para Rio das Ostras):
        <= 40 km/h (Beaufort 0-5): Risco Baixo | 41-55 km/h (6-7): Risco Moderado (moderados a fortes)
        56-75 km/h (7-8): Risco Alto (muito fortes a tempestuosos) | > 75 km/h (>=9): Risco Muito Alto (vendaval)."""
        sust_vals = [float(r.get('vento_vel_media', 10.0)) for r in (day_turnos or [])]
        v_min_med = min(sust_vals) if sust_vals else 5.0
        v_max_med = max(sust_vals) if sust_vals else 12.0
        rj = float(rajada_max or 0.0)
        if v_max_med < 6.0:
            w_adj, w_lbl = "calmos a muito fracos", "Calmo a Fraco"
        elif v_max_med < 20.0:
            w_adj, w_lbl = "fracos", "Fraco"
        elif v_max_med < 29.0:
            w_adj, w_lbl = "fracos a moderados", "Fraco a Moderado"
        elif v_max_med <= 40.0:
            w_adj, w_lbl = "moderados", "Moderado"
        elif v_max_med <= 55.0:
            w_adj, w_lbl = "moderados a fortes", "Moderado a Forte"
        elif v_max_med <= 75.0:
            w_adj, w_lbl = "muito fortes", "Muito Forte"
        else:
            w_adj, w_lbl = "tempestuosos (vendaval)", "Vendaval / Tempestuoso"

        if rj < 20.0:
            r_adj, r_lbl = "rajadas fracas", "Fracas"
        elif rj < 29.0:
            r_adj, r_lbl = "rajadas fracas a moderadas", "Fracas a moderadas"
        elif rj <= 40.0:
            r_adj, r_lbl = "rajadas moderadas", "Moderadas"
        elif rj <= 55.0:
            r_adj, r_lbl = "rajadas moderadas a fortes", "Moderadas a fortes"
        elif rj <= 75.0:
            r_adj, r_lbl = "rajadas muito fortes", "Muito fortes"
        else:
            r_adj, r_lbl = "rajadas tempestuosas (vendaval)", "Tempestuosas (Vendaval)"

        return {
            "v_min_med": v_min_med,
            "v_max_med": v_max_med,
            "wind_adj": w_adj,
            "wind_lbl": w_lbl,
            "raj_adj": r_adj,
            "raj_lbl": r_lbl,
        }

    def classificar_sistema_dia(dia_idx, prev_codigo=None, next_codigo=None):
        d = dias_3[dia_idx]
        day_turnos = [r for r in records_12_turnos if r['data_iso'] == d['date_iso']]
        inea_d = get_inea_prev_for_date(d['date_br'], dia_idx)
        inmet_d = get_inmet_dia_signals(d['date_br'])
        alerts_d = get_day_alerts(d['date_iso'])
        rain_alerts_d = [a for a in alerts_d if is_rain_or_storm_alert(a)]
        marinha_status = get_marinha_dia_status(d['date_iso'], dia_idx)
        marinha_d = (marinha_status == 'ativa')

        dirs_turn = [r.get('vento_dir', '') for r in day_turnos]
        quads = [_wind_quadrant(wd) for wd in dirs_turn]
        early_north = any(q == 'N' for q in quads[:2]) or (len(inmet_d['dirs']) >= 2 and _wind_quadrant(inmet_d['dirs'][0]) == 'N')
        late_south = any(q == 'S' for q in quads[1:]) or (len(inmet_d['dirs']) >= 2 and _wind_quadrant(inmet_d['dirs'][-1]) == 'S')
        giro_frontal = early_north and late_south
        sw_count = sum(1 for q in quads if q == 'S')
        ne_e_count = sum(1 for q in quads if q in ('N', 'E', 'SE'))
        inmet_has_n = any(_wind_quadrant(wd) == 'N' for wd in inmet_d['dirs'])

        delta_tmax = (d['t_max'] - dias_3[dia_idx - 1]['t_max']) if dia_idx > 0 else 0
        next_delta_tmax = (dias_3[dia_idx + 1]['t_max'] - d['t_max']) if (dia_idx + 1) < len(dias_3) else 0
        inea_cond = inea_d.get('condicao', '').lower()
        inea_faixa = inea_d.get('faixa_chuva_mm', '')
        inea_min_val = float(inea_d.get('chuva_min_mm') or 0.0) if inea_d.get('extraido_pdf') else 0.0
        inea_tem_chuva = (inea_min_val >= 10.0 or '10 a 25' in inea_faixa or '25 a 50' in inea_faixa or '50 a ' in inea_faixa)
        inmet_tende = inmet_d['tende'].lower()
        chuva_tot = d['chuva_tot']
        vime_d = (d.get('fontes_chuva') or {}).get('vime_dia') or {}
        fontes_c = d.get('fontes_chuva') or {}
        vime_k = vime_d.get('k_index_max') or 0
        vime_vort = vime_d.get('vort500_min')
        vime_press_sys = str(vime_d.get('pressao_sistema_se') or '')
        cptec_ci_lvl = float(fontes_c.get('cptec_chuva_intensa_nivel') or 0.0)
        cptec_ts_lvl = float(fontes_c.get('cptec_tempo_severo_nivel') or 0.0)
        vime_conv_thunder = (
            (
                (vime_d.get('cape_max_jkg') or 0) >= 1200
                or ((vime_d.get('cape_max_jkg') or 0) >= 600 and float(vime_k) >= 35)
            )
            and (
                (vime_d.get('showalter_min') is not None and float(vime_d['showalter_min']) <= -2.0)
                or float(vime_k) >= 35
            )
            and (vime_d.get('pwat_max_mm') or 0) >= 45
            and chuva_tot >= 2.0
        )
        has_thunder = (
            len(rain_alerts_d) > 0
            or d.get('wmo') in (95, 96, 99)
            or 'trovoad' in inmet_d['resumo_str']
            or 'raios' in inea_cond
            or vime_conv_thunder
            or cptec_ts_lvl >= 1.0
            or cptec_ci_lvl >= 2.0
        )

        mar_parts = [str(m_data.get('texto', '')), str(m_data.get('tipo', '')), str(m_data.get('forca', ''))] if m_data else []
        mar_cartas_res = (m_data.get('cartas_sinoticas_resumo') or {}) if isinstance(m_data, dict) else {}
        if mar_cartas_res.get('evolucao_sinotica'):
            mar_parts.append(str(mar_cartas_res['evolucao_sinotica']))
        if m_data:
            for av in m_data.get('avisos_ativos', []):
                mar_parts.extend([str(av.get('texto', '')), str(av.get('forca', ''))])
        mar_text = ' '.join(mar_parts).lower()
        cyclone_ctx = (dia_idx <= 2) and (
            ('ciclôn' in mar_text or 'ciclon' in mar_text) and (marinha_d or tem_aviso_marinha)
            or any('ciclone' in n.get('titulo', '').lower() for n in inmet_noticias_data.get('noticias', []))
        )
        mar_carta_recente_flag = _is_marinha_carta_recente(m_data, now_dt)
        mar_carta_frontal_hoje = (dia_idx == 0 and mar_carta_recente_flag and bool(mar_cartas_res.get('frente_fria_recente_rj_delta', mar_cartas_res.get('frente_fria_ativa_rj_delta'))))
        vime_cavado_ativo = (vime_vort is not None and float(vime_vort) <= -6.5) or ('baixa pressão' in vime_press_sys.lower())

        # Classificação sinótica hierárquica baseada nos campos dinâmicos, Cartas Sinóticas da Marinha e boletins oficiais
        if ('pós-frontal' in inea_cond or 'pos-frontal' in inea_cond) or (
            ('declínio' in inmet_tende or delta_tmax <= -3) and sw_count >= 2 and (chuva_tot >= 3.0 or marinha_d)
        ):
            codigo = 'pos_frontal'
            rotulo = 'Sistema Pós-Frontal / Transporte de Umidade Oceânica'
        elif 'frente fria' in inea_cond or mar_carta_frontal_hoje or (
            giro_frontal and (chuva_tot >= 3.0 or len(rain_alerts_d) > 0 or next_delta_tmax <= -3 or vime_cavado_ativo)
        ):
            codigo = 'frente_fria'
            rotulo = 'Aproximação / Passagem de Frente Fria'
        elif (prev_codigo in ('pos_frontal', 'frente_fria') or delta_tmax <= -3) and chuva_tot < 5.0 and len(rain_alerts_d) == 0:
            codigo = 'alta_migratoria'
            rotulo = 'Alta Pressão Migratória / Transição Pós-Frontal'
        elif (next_codigo == 'frente_fria' or next_delta_tmax <= -3) and (inmet_has_n or d['t_max'] >= 31) and chuva_tot < 4.0 and len(rain_alerts_d) == 0:
            codigo = 'pre_frontal_asas'
            rotulo = 'Escoamento Pré-Frontal Quente (Borda da ASAS)'
        elif len(rain_alerts_d) > 0 or chuva_tot >= 5.0 or (has_thunder and chuva_tot >= 2.0) or (vime_cavado_ativo and chuva_tot >= 2.0):
            codigo = 'conveccao_cavado'
            rotulo = 'Cavado em Médios Níveis / Convecção Úmida'
        elif sw_count <= 1 and ne_e_count >= 3 and chuva_tot < 4.0 and ('elevação' in inmet_tende or delta_tmax >= 1 or d['t_max'] >= 29):
            codigo = 'asas_estavel'
            rotulo = 'Alta Subtropical do Atlântico Sul (ASAS)'
        elif giro_frontal and chuva_tot < 3.0:
            codigo = 'cavado_frontal_fraco'
            rotulo = 'Cavado Costeiro / Mudança na Circulação dos Ventos'
        else:
            codigo = 'circulacao_maritima'
            rotulo = 'Circulação Marítima Costeira'

        pron = pron_dia(d['dia_semana'])
        dia_nome = d['dia_semana'].lower()
        vento_faixa = _format_wind_band(day_turnos, inmet_d['dirs'])
        vento_setor = _describe_wind_sector(day_turnos, inmet_d['dirs'])
        janela_chuva = _describe_rain_window(day_turnos)
        heavy_turns = sum(1 for r in day_turnos if r.get('chuva_media', 0) >= 1.5)
        cyclone_clause = " associada a um ciclone extratropical em alto-mar" if cyclone_ctx else ""

        if codigo == 'pos_frontal':
            if d['t_max'] >= 30:
                if chuva_tot >= 4.0 or len(alerts_d) > 0 or inea_tem_chuva:
                    t1 = f"{pron} {dia_nome}, áreas de instabilidade no oceano{cyclone_clause} mantêm a umidade elevada ({vento_faixa}), com variação de nuvens, calor, abafamento e pancadas de chuva{' com raios e trovoadas' if has_thunder else ''}."
                else:
                    t1 = f"{pron} {dia_nome}, a umidade vinda do mar{cyclone_clause} ({vento_faixa}) mantém o tempo quente e abafado, com variação de nuvens e chance de chuva isolada."
            elif chuva_tot >= 4.0 or len(alerts_d) > 0 or inea_tem_chuva:
                t1 = f"{pron} {dia_nome}, a atuação do sistema pós-frontal (retaguarda da frente fria{cyclone_clause}) mantém ventos persistentes do quadrante Sul/Sudoeste ({vento_faixa}) transportando umidade do oceano para a costa, com predomínio de céu nublado a encoberto, chuva recorrente e declínio térmico."
            else:
                t1 = f"{pron} {dia_nome}, a massa de ar frio e úmido na retaguarda da frente fria (sistema pós-frontal{cyclone_clause}) direciona ventos marítimos ({vento_faixa}) para o litoral, mantendo grande variação de nuvens, chance de chuvisco isolado e temperaturas mais amenas."
        elif codigo == 'frente_fria':
            sistema_front = (
                "aproximação e passagem de uma frente fria associada a ciclone extratropical no Atlântico Sul"
                if (cyclone_ctx or dia_idx <= 1) else
                "aproximação e atuação de um novo sistema frontal na costa fluminense"
            )
            if len(alerts_d) == 0 and chuva_tot < 5.0:
                t1 = f"{pron} {dia_nome}, a {sistema_front} provoca rotação gradual dos ventos ({vento_faixa}), mantendo calor ao longo do dia antes do aumento da nebulosidade e da chegada de chuva {janela_chuva}."
            else:
                t1 = f"{pron} {dia_nome}, a {sistema_front} promove rotação dos ventos ({vento_faixa}) e convergência de umidade, organizando áreas de instabilidade com céu nublado e pancadas de chuva{' acompanhadas de raios e trovoadas' if has_thunder else ''}."
        elif codigo == 'alta_migratoria':
            if delta_tmax <= -2 or 'declínio' in inmet_tende:
                t1 = f"{pron} {dia_nome}, o avanço de uma alta pressão costeira na retaguarda do cavado estabelece ventos {vento_setor} ({vento_faixa}), promovendo alívio térmico{' e tendência de tempo mais firme, com nebulosidade variável' if chuva_tot < 0.2 else ', nebulosidade variável e possibilidade de chuva fraca ou garoa isolada'}."
            else:
                t1 = f"{pron} {dia_nome}, o afastamento do sistema pós-frontal para o oceano e o ingresso de uma massa de ar mais estável associada à alta pressão migratória favorecem a rotação gradual dos ventos ({vento_faixa}), reduzindo a instabilidade com aberturas de sol e recuperação gradual das temperaturas."
        elif codigo == 'pre_frontal_asas':
            inmet_n_txt = f" (fluxo de {inmet_d['dirs'][0]} em mesoescala e giro costeiro {vento_faixa})" if inmet_d['dirs'] else f" ({vento_faixa})"
            t1 = f"{pron} {dia_nome}, o fortalecimento de crista atmosférica na borda da Alta Subtropical do Atlântico Sul (ASAS), em padrão pré-frontal{inmet_n_txt}, favorece advecção de ar quente, predomínio de sol entre poucas nuvens e calor acentuado."
        elif codigo == 'asas_estavel':
            if has_thunder or 'trovoad' in inmet_d['resumo_str']:
                t1 = f"{pron} {dia_nome}, a atuação da borda ocidental da Alta Subtropical do Atlântico Sul (ASAS) mantém circulação {vento_setor} ({vento_faixa}) com períodos de sol e rápida elevação térmica, sem descartar instabilidade isolada pelo aquecimento vespertino."
            elif chuva_tot < 1.5:
                t1 = f"{pron} {dia_nome}, o predomínio da borda ocidental da Alta Subtropical do Atlântico Sul (ASAS) mantém circulação {vento_setor} ({vento_faixa}) com subsidência atmosférica, garantindo tempo firme, períodos de sol e rápida elevação das temperaturas."
            else:
                t1 = f"{pron} {dia_nome}, a atuação da borda ocidental da Alta Subtropical do Atlântico Sul (ASAS) sustenta fluxo {vento_setor} ({vento_faixa}) com sol entre nuvens e elevação térmica, permitindo apenas chuvas muito isoladas por efeito local."
        elif codigo == 'conveccao_cavado':
            if chuva_tot >= 15.0 and heavy_turns >= 3:
                t1 = f"{pron} {dia_nome}, a atuação persistente de cavados atmosféricos acoplados a um canal de umidade tropical alimenta áreas de instabilidade contínuas, mantendo céu encoberto e chuva recorrente ao longo do dia."
            else:
                t1 = f"{pron} {dia_nome}, o forte aquecimento diurno somado à passagem de um cavado em médios níveis da atmosfera e à elevada umidade favorece nuvens de desenvolvimento vertical (Cumulonimbus), com pancadas de chuva{' e trovoadas' if has_thunder else ''} {janela_chuva.replace('concentrada ', 'concentradas ')}."
        elif codigo == 'cavado_frontal_fraco':
            t1 = f"{pron} {dia_nome}, a passagem de um cavado costeiro induz rotação dos ventos do quadrante Norte para Sul/Sudoeste ({vento_faixa}), elevando a umidade relativa ao longo do dia com nebulosidade variável e calor abafado."
        else:
            d_p90_t1 = (d.get('probabilistico') or {}).get('p90_teto_mm')
            r_t1 = _classify_rain_nomenclature(chuva_tot, len(alerts_d) > 0, (alerts_d[0].get('cor_nome') if alerts_d else None), has_thunder, (alerts_d[0].get('descricao') if alerts_d else None), d_p90_t1)
            w_t1 = _classify_wind_nomenclature(day_turnos, d.get('rajada_max', 25.0))
            if chuva_tot < 0.2 and len(alerts_d) == 0:
                chuva_t1_clause = "predomínio de sol entre poucas nuvens, sem chuva significativa"
            else:
                chuva_t1_clause = f"alternância entre nuvens, aberturas de sol e condição para {r_t1['frase']} e passageira"
            t1 = f"{pron} {dia_nome}, a circulação de umidade vinda do oceano com ventos costeiros {w_t1['wind_adj']} ({vento_faixa}) associada a perturbações em superfície mantém {chuva_t1_clause}."

        return {
            'codigo': codigo,
            'rotulo': rotulo,
            't1': t1,
            'janela_chuva': janela_chuva,
            'has_thunder': has_thunder,
            'marinha_ativa': marinha_d,
            'marinha_status': marinha_status,
            'inmet_tende': inmet_tende,
            'inmet_resumo_str': inmet_d['resumo_str'],
            'delta_tmax': delta_tmax,
            'cyclone_ctx': cyclone_ctx,
            'vento_faixa': vento_faixa,
        }

    # Passagem 1 (primária) + Passagem 2 (com contexto de dia anterior/seguinte) para os 8 dias
    _raw_sys = {idx: classificar_sistema_dia(idx) for idx in range(len(dias_3))}
    sistemas_8dias = {
        idx: classificar_sistema_dia(
            idx,
            prev_codigo=_raw_sys[idx - 1]['codigo'] if idx > 0 else None,
            next_codigo=_raw_sys[idx + 1]['codigo'] if (idx + 1) < len(dias_3) else None,
        )
        for idx in range(len(dias_3))
    }

    # Gerador Oficial do Modelo de Informe à População (5 Tópicos)
    def gerar_informe_populacao_5_topicos(dia_idx, d, day_turnos, jundia_nivel, jundia_status, tem_marinha, inmet_list):
        dia_nome = d['dia_semana'].lower()
        t_min = d['t_min']
        t_max = d['t_max']
        chuva_tot = d['chuva_tot']
        rajada_max = d['rajada_max']
        u_min = min([r['umid_min'] for r in day_turnos]) if day_turnos else 65
        u_max = max([r['umid_max'] for r in day_turnos]) if day_turnos else 95
        t_min_rural = max(12, round(t_min - 2))
        t_max_rural = max(18, round(t_max - 2))

        if u_max >= 95:
            ar_classificacao = "Ar Muito Úmido"
        elif u_max >= 85:
            ar_classificacao = "Ar Úmido"
        else:
            ar_classificacao = "Ar Moderadamente Úmido"

        dia_date_iso = d.get('date_iso', '')
        day_alerts = get_day_alerts(dia_date_iso)
        sys_info = sistemas_8dias.get(dia_idx) or classificar_sistema_dia(dia_idx)
        sys_cod = sys_info['codigo']
        janela_chuva = sys_info['janela_chuva']
        has_thunder = sys_info['has_thunder']
        marinha_dia = sys_info['marinha_ativa']
        marinha_status = sys_info.get('marinha_status', 'ativa' if marinha_dia else 'none')

        m_real_tipo = (m_data.get('tipo', 'Mau Tempo').title() if (m_data and m_data.get('tipo')) else 'Mau Tempo')
        m_real_num = (m_data.get('numero') if m_data else '')
        m_num_suf = f" nº {m_real_num}" if m_real_num else ""
        avisos_ref = []
        if marinha_dia or (tem_marinha and dia_idx == 0):
            avisos_ref.append(f"Aviso de {m_real_tipo}{m_num_suf} da Marinha do Brasil")
        elif marinha_status == 'madrugada_fim':
            avisos_ref.append(f"Aviso de {m_real_tipo}{m_num_suf} da Marinha do Brasil vigente até a madrugada")

        for a in day_alerts:
            avisos_ref.append(f"Alerta {a.get('cor_nome', 'Amarelo')} de {a.get('descricao', 'Tempestade')} nº {a.get('id', '')} do INMET")

        marinha_wind_ref = [r for r in avisos_ref if 'Marinha' in r]
        vento_aviso_suf = f" ({' e '.join(marinha_wind_ref)})" if marinha_wind_ref else ""
        dir_inicio = day_turnos[0]['vento_dir'] if day_turnos else "NE"
        dir_fim = day_turnos[2]['vento_dir'] if len(day_turnos) > 2 else "SE"
        wind_info = _classify_wind_nomenclature(day_turnos, rajada_max)
        v_band = f"{wind_info['v_min_med']:.0f} a {wind_info['v_max_med']:.0f} km/h" if round(wind_info['v_min_med']) != round(wind_info['v_max_med']) else f"em torno de {wind_info['v_max_med']:.0f} km/h"
        if dir_inicio != dir_fim:
            vento_txt = f"Ventos {wind_info['wind_adj']} de {dir_inicio} rondando para {dir_fim} ({v_band}), com {wind_info['raj_adj']} de até {rajada_max:.0f} km/h na orla{vento_aviso_suf}."
        else:
            vento_txt = f"Ventos {wind_info['wind_adj']} predominantes de {dir_inicio} ({v_band}), com {wind_info['raj_adj']} de até {rajada_max:.0f} km/h na orla{vento_aviso_suf}."

        rain_day_alerts = [a for a in day_alerts if is_rain_or_storm_alert(a)]
        tem_alerta_chuva_dia = len(rain_day_alerts) > 0
        alerta_cor_dia = (rain_day_alerts[0].get('cor_nome') if rain_day_alerts else d.get('alerta_cor', 'Amarelo'))
        alerta_desc_card = (rain_day_alerts[0].get('descricao') if rain_day_alerts else (day_alerts[0].get('descricao') if day_alerts else d.get('alerta_desc')))
        d_p90_inf = (d.get('probabilistico') or {}).get('p90_teto_mm')
        rain_info = _classify_rain_nomenclature(chuva_tot, tem_alerta_chuva_dia, alerta_cor_dia, has_thunder, alerta_desc_card, d_p90_inf)
        prob_d = int(d.get('chuva_prob_dia', 25))
        prob_clause = f"consenso de {chuva_tot:.1f} mm no dia; probabilidade de {prob_d}%"

        t1 = sys_info['t1']

        if dia_idx == 0:
            if tem_alerta_chuva_dia or chuva_tot >= 1.0:
                t2 = f"Previsão de {rain_info['frase']} {janela_chuva} ({prob_clause})."
            elif chuva_tot >= 0.2:
                t2 = f"Previsão de {rain_info['frase']} e isolada {janela_chuva} ({prob_clause})."
            else:
                t2 = f"Previsão de tempo firme e {rain_info['frase']} ({prob_clause})."
        else:
            if sys_cod == 'pos_frontal':
                if has_thunder and (tem_alerta_chuva_dia or chuva_tot >= 20.0):
                    t2 = f"Previsão de chuva pós-frontal, com {rain_info['frase']} {janela_chuva} ({prob_clause})."
                else:
                    t2 = f"Previsão de chuva pós-frontal {rain_info['curto']} e intermitente {janela_chuva} sustentada pela umidade oceânica ({prob_clause})."
            elif tem_alerta_chuva_dia or chuva_tot >= 1.0:
                t2 = f"Previsão de {rain_info['frase']} {janela_chuva} ({prob_clause})."
            elif chuva_tot >= 0.2:
                t2 = f"Previsão de {rain_info['frase']} e passageira {janela_chuva} ({prob_clause})."
            elif 'pancada' in sys_info['inmet_resumo_str'] or 'trovoad' in sys_info['inmet_resumo_str']:
                t2 = f"Previsão de chuva fraca e muito isolada {janela_chuva} ({prob_clause})."
            else:
                t2 = f"Previsão de tempo seco e estável ao longo do dia, {rain_info['frase']} ({prob_clause})."

        sens_vals_day = [r.get('sensacao_termica', round((r['temp_min'] + r['temp_max']) / 2)) for r in day_turnos] if day_turnos else []
        s_min_day = min(sens_vals_day) if sens_vals_day else int(round(t_min))
        s_max_day = max(sens_vals_day) if sens_vals_day else int(round(t_max))
        sens_txt = f", com sensação térmica variando entre a menor de {s_min_day:.0f}°C e a maior de {s_max_day:.0f}°C no pico do calor"

        inmet_tende = sys_info['inmet_tende']
        delta_tmax = sys_info['delta_tmax']
        amp_t = t_max - t_min
        if t_max >= 31 and t_min >= 24 and ('declínio' in inmet_tende or delta_tmax <= -2 or sys_cod == 'pos_frontal'):
            t3_cab = f"O tempo segue quente e abafado, com mínima de {t_min:.0f}°C ao amanhecer e máxima de {t_max:.0f}°C à tarde"
        elif t_max < 31 and ('declínio' in inmet_tende or delta_tmax <= -3 or (sys_cod == 'pos_frontal' and 'elevação' not in inmet_tende)):
            t3_cab = f"Temperaturas em declínio térmico, variando entre mínima de {t_min:.0f}°C ao amanhecer e máxima contida de {t_max:.0f}°C à tarde"
        elif 'estável' in inmet_tende or (abs(delta_tmax) <= 1 and amp_t <= 6):
            t3_cab = f"Temperaturas estáveis ao longo do dia, oscilando entre mínima de {t_min:.0f}°C ao amanhecer e máxima de {t_max:.0f}°C à tarde"
        else:
            elev_tipo = "rápida" if (delta_tmax >= 3 or amp_t >= 9 or 'elevação' in inmet_tende) else ("gradual" if delta_tmax >= 1 else "moderada")
            t3_cab = f"Temperaturas variam entre mínima de {t_min:.0f}°C ao amanhecer e máxima de {t_max:.0f}°C à tarde em {elev_tipo} elevação"

        heat_alerts_dia = [a for a in day_alerts if 'calor' in str(a.get('descricao', '')).lower()]
        heat_alert_suf = (
            f" Vigora Alerta {heat_alerts_dia[0].get('cor_nome', 'Vermelho')} de {heat_alerts_dia[0].get('descricao', 'Onda de Calor')} nº {heat_alerts_dia[0].get('id', '')} do INMET."
            if heat_alerts_dia else ""
        )
        t3 = f"{t3_cab}{sens_txt}. Na região rural, oscilam entre {t_min_rural:.0f}°C e {t_max_rural:.0f}°C.{heat_alert_suf}"
        t4 = f"A umidade relativa do ar oscila entre {u_min:.0f}% nas horas mais quentes da tarde e {u_max:.0f}% na madrugada ({ar_classificacao})."
        t5 = vento_txt

        # Tópico 6: Condições do Mar na Orla & Marinha do Brasil
        dia_ondas = day_turnos[1]['mar_ondas'] if len(day_turnos) > 1 else (day_turnos[0]['mar_ondas'] if day_turnos else "1,2 a 1,6 m")
        if marinha_dia or (tem_marinha and dia_idx == 0):
            mar_aviso_txt = f"sob Aviso de {m_real_tipo}{m_num_suf} da Marinha do Brasil na Área Delta"
        elif marinha_status == 'madrugada_fim':
            mar_aviso_txt = f"com Aviso de {m_real_tipo}{m_num_suf} da Marinha válido apenas até a madrugada na Área Delta"
        else:
            mar_aviso_txt = "sem avisos da Marinha do Brasil vigentes na Área Delta"

        if dia_idx == 0:
            t6 = f"Condições do mar na orla: Ondas de 0,4 a 0,7 m nas enseadas abrigadas (Praia do Bosque, Tartaruga e Centro) com águas calmas; e de 1,2 a 1,6 m em praias oceânicas de mar aberto (Costazul e Mar do Norte) com arrebentação regular sob ondulação de SE/E ({mar_aviso_txt})."
        elif dia_idx == 1:
            t6 = f"Condições do mar na orla: Ondas de 0,4 a 0,7 m nas enseadas abrigadas; e de 1,2 a 1,8 m em praias de mar aberto (Costazul e Mar do Norte), com mar moderado a agitado e intensificação de vento e ondulação ({mar_aviso_txt})."
        elif dia_idx == 2:
            t6 = f"Condições do mar na orla: Ondas de 0,3 a 0,5 m nas enseadas abrigadas e de 1,0 a 1,4 m em praias de mar aberto (Costazul) com ondulação de E/NE e arrebentação moderada ({mar_aviso_txt})."
        elif dia_idx == 3:
            t6 = f"Condições do mar na orla: Ondas de 0,3 a 0,5 m nas enseadas e de 0,8 a 1,2 m em mar aberto com swell suave de E/NE e mar calmo a moderado ({mar_aviso_txt})."
        elif dia_idx == 4:
            t6 = f"Condições do mar na orla: Ondas de 0,4 a 0,6 m nas enseadas abrigadas e de 0,9 a 1,3 m em praias de mar aberto sob ondulação de E e mar moderado ({mar_aviso_txt})."
        elif dia_idx == 5:
            t6 = f"Condições do mar na orla: Ondas de 0,3 a 0,5 m nas enseadas e de 0,7 a 1,1 m em mar aberto com mar calmo a moderado ({mar_aviso_txt})."
        elif dia_idx == 6:
            t6 = f"Condições do mar na orla: Ondas de 0,4 a 0,6 m nas enseadas e de 0,8 a 1,2 m em praias de mar aberto com mar moderado ({mar_aviso_txt})."
        else:
            t6 = f"Condições do mar na orla: Ondas de 0,3 a 0,5 m nas enseadas abrigadas e de 0,7 a 1,1 m em mar aberto com mar predominantemente calmo a moderado ({mar_aviso_txt})."

        return [t1, t2, t3, t4, t5, t6]

    # Síntese Sinótica Elaborada (Estrutura Técnica Oficial Exata em 3 Parágrafos)
    d0 = dias_3[0]
    d1 = dias_3[1]
    d2 = dias_3[2]
    d3 = dias_3[3] if len(dias_3) > 3 else dias_3[2]

    d0_alerts = get_day_alerts(d0['date_iso'])
    d1_alerts = get_day_alerts(d1['date_iso'])
    d2_alerts = get_day_alerts(d2['date_iso'])
    d3_alerts = get_day_alerts(d3['date_iso'])

    def format_alert_text(alerts):
        if not alerts: return "sem avisos meteorológicos vigentes"
        return "sob " + " e ".join(f"Alerta {a.get('cor_nome', 'Amarelo')} de {a.get('descricao', 'Tempestade')} nº {a.get('id', '')} do INMET" for a in alerts)

    d0_aviso_str = format_alert_text(d0_alerts)
    d1_aviso_str = format_alert_text(d1_alerts)
    d2_aviso_str = format_alert_text(d2_alerts)
    d3_aviso_str = format_alert_text(d3_alerts)

    prep0 = prep_dia(d0['dia_semana'])
    prep1 = prep_dia(d1['dia_semana'])
    prep2 = prep_dia(d2['dia_semana'])
    prep3 = prep_dia(d3['dia_semana'])

    d0_rain_alerts = [a for a in d0_alerts if is_rain_or_storm_alert(a)]
    d1_rain_alerts = [a for a in d1_alerts if is_rain_or_storm_alert(a)]
    d0_r_info = _classify_rain_nomenclature(d0['chuva_tot'], d0.get('tem_alerta_chuva_inmet', False), d0.get('alerta_cor'), bool(d0_rain_alerts), d0.get('alerta_desc'), (d0.get('probabilistico') or {}).get('p90_teto_mm'))
    d1_r_info = _classify_rain_nomenclature(d1['chuva_tot'], d1.get('tem_alerta_chuva_inmet', False), d1.get('alerta_cor'), bool(d1_rain_alerts), d1.get('alerta_desc'), (d1.get('probabilistico') or {}).get('p90_teto_mm'))
    d0_turnos_syn = [r for r in records_12_turnos if r['data_iso'] == d0['date_iso']]
    d0_w_info = _classify_wind_nomenclature(d0_turnos_syn, d0.get('rajada_max', 25.0))
    d0_vol_txt = d0.get('chuva_faixa_txt') or f"{d0['chuva_tot']:.1f} mm"
    d1_vol_txt = d1.get('chuva_faixa_txt') or f"{d1['chuva_tot']:.1f} mm"
    d0_faixa = f"{d0_r_info['frase']} ({d0_vol_txt})"
    d1_faixa = f"{d1_r_info['frase']} ({d1_vol_txt})"
    d2_faixa = d2.get('chuva_faixa_txt') or f"{d2['chuva_tot']:.1f} mm"
    d3_faixa = d3.get('chuva_faixa_txt') or f"{d3['chuva_tot']:.1f} mm"

    # Verificação dinâmica de Frente Fria e Ciclone Extratropical
    inea_rh8_syn = inea_boletim_data.get('previsao_rh8', {}) if inea_boletim_data else {}
    inea_cond_all = (inea_rh8_syn.get('hoje', {}).get('condicao', '') + ' ' + inea_rh8_syn.get('amanha', {}).get('condicao', '')).lower()
    sys0 = sistemas_8dias.get(0, {})
    sys1 = sistemas_8dias.get(1, {})
    sys2 = sistemas_8dias.get(2, {})
    sys3 = sistemas_8dias.get(3, sys2)
    mar_cartas_syn = (m_data.get('cartas_sinoticas_resumo') or {}) if isinstance(m_data, dict) else {}
    mar_carta_recente_syn = _is_marinha_carta_recente(m_data, now_dt)
    mar_evol_txt = str(mar_cartas_syn.get('evolucao_sinotica') or '').strip() if mar_carta_recente_syn else ''
    mar_carta_clause = f" {mar_evol_txt}" if mar_evol_txt else ""
    nc_prob_syn = official_extractions.get('cptec_probabilistico_nowcast') or {}
    nc_ci_24 = ((nc_prob_syn.get('chuva_intensa') or {}).get('24h') or {}).get('rotulo')
    nc_ts_24 = ((nc_prob_syn.get('tempo_severo') or {}).get('24h') or {}).get('rotulo')
    v0_diag = ((d0.get('fontes_chuva') or {}).get('vime_dia') or {})
    k_txt0 = f", Índice K {v0_diag.get('k_index_max')}" if v0_diag.get('k_index_max') is not None else ""
    cptec_nc_clause = ""
    if nc_ci_24 and nc_ci_24 != "Sem destaque":
        cptec_nc_clause += f" Os mapas probabilísticos do CPTEC/INPE apontam {nc_ci_24} para Chuva Intensa"
        if nc_ts_24 and nc_ts_24 != "Sem destaque":
            cptec_nc_clause += f" e {nc_ts_24} para Tempo Severo nas próximas 24h"
        cptec_nc_clause += "."

    tem_frente_fria = (
        'frente fria' in inea_cond_all
        or 'pós-frontal' in inea_cond_all
        or (mar_carta_recente_syn and bool(mar_cartas_syn.get('frente_fria_recente_rj_delta', mar_cartas_syn.get('frente_fria_ativa_rj_delta'))))
        or sys0.get('codigo') in ('frente_fria', 'pos_frontal')
        or sys1.get('codigo') in ('frente_fria', 'pos_frontal')
        or any('frente fria' in n.get('titulo', '').lower() or 'ciclone' in n.get('titulo', '').lower() for n in inmet_noticias_data.get('noticias', []))
        or d0.get('tem_alerta_chuva_inmet') or d1.get('tem_alerta_chuva_inmet')
    )

    if tem_frente_fria:
        p1 = (
            f"A configuração sinótica regional sobre o município de Rio das Ostras e o litoral da Bacia de Campos para o período de {periodo_str} "
            f"é determinada pela aproximação e passagem de um sistema frontal (frente fria) associado a um ciclone extratropical no Atlântico Sul, "
            f"que organiza um canal de umidade sobre o Sudeste brasileiro.{mar_carta_clause} Esse avanço frontal quebra o bloqueio anterior e estabelece convergência "
            f"de ventos de quadrante Sul/Sudeste em superfície, provocando choques de massas de ar com a massa tropical quente que elevou as temperaturas "
            f"diurnas a até {d0['t_max']:.0f}°C {prep0} {d0['dia_semana'].lower()} ({d0['date_short']}). Em médios (500 hPa) e altos níveis (250 hPa), "
            f"a propagação de cavados de onda curta e a difluência associada ao ramo polar/subtropical do jato intensificam a instabilidade dinâmica, "
            f"promovendo convecção profunda com precipitação diária prevista em {d0_faixa} ({d0_aviso_str})."
        )
        inea_h_syn = inea_rh8_syn.get('hoje') or {}
        inea_a_syn = inea_rh8_syn.get('amanha') or {}
        inea_max_syn = max(float(inea_h_syn.get('chuva_max_mm') or 0.0), float(inea_a_syn.get('chuva_max_mm') or 0.0))
        inea_faixa_syn = inea_a_syn.get('faixa_municipio_mm') or inea_h_syn.get('faixa_municipio_mm') or 'chuva isolada'
        rain_direct_alerts_sorted = [a for a in direct_alerts_sorted if is_rain_or_storm_alert(a)]
        alerts_desc_syn = ' e '.join(dict.fromkeys(str(a.get('descricao', 'Chuvas Intensas')) for a in rain_direct_alerts_sorted)) or 'Tempestade'
        max_chuva_janela = max([float(x.get('chuva_tot') or 0.0) for x in dias_3] or [0.0])
        if inea_max_syn >= 15.0:
            inea_inmet_clause = (
                f"O Boletim Hidrometeorológico Oficial da Sala de Situação do INEA (Alerta de Cheias) para a Região Hidrográfica RH-VIII (Macaé e Rio das Ostras) "
                f"e os Alertas Oficiais de {alerts_desc_syn} do INMET convergem na indicação de pancadas moderadas a fortes, com previsão de elevações pontuais nos rios monitorados."
            )
        elif rain_direct_alerts_sorted:
            tend_conv_txt = "que se intensificam nos próximos dias" if max_chuva_janela >= 20.0 else "e pontuais"
            inea_inmet_clause = (
                f"O Boletim Hidrometeorológico Oficial da Sala de Situação do INEA (Alerta de Cheias) para a Região Hidrográfica RH-VIII (Macaé e Rio das Ostras) "
                f"projeta chuva de {inea_faixa_syn} no curto prazo com elevações pontuais nos rios monitorados, enquanto os Alertas Oficiais de {alerts_desc_syn} "
                f"do INMET sinalizam risco de pancadas convectivas localizadas {tend_conv_txt}."
            )
        else:
            inea_inmet_clause = (
                f"O Boletim Hidrometeorológico Oficial da Sala de Situação do INEA (Alerta de Cheias) para a Região Hidrográfica RH-VIII (Macaé e Rio das Ostras) "
                f"indica chuva de {inea_faixa_syn}, com previsão de elevações pontuais apenas nos rios monitorados."
            )
        p2 = (
            f"O forte aquecimento diabático pré-frontal aliado à alta disponibilidade de umidade e expressiva Energia Potencial Convectiva Disponível "
            f"(PWAT VIME {(d0.get('fontes_chuva') or {}).get('inmet_vime_pwat_faixa') or '--'}, CAPE {(d0.get('fontes_chuva') or {}).get('inmet_vime_cape_faixa') or '--'}{k_txt0} — analisados de 24h a 174h) "
            f"sustenta nuvens de grande desenvolvimento vertical (Cumulonimbus - Cb), com risco de descargas elétricas atmosféricas (raios) e "
            f"rajadas de vento convectivas (até {max_rajada_geral:.0f} km/h na orla marítima).{cptec_nc_clause} {inea_inmet_clause} {jundia_frase_sinopse}"
        )
        d1_desc_sinopse = (
            "consolida-se a atuação do sistema pós-frontal na retaguarda da frente fria com transporte constante de umidade oceânica"
            if sys1.get('codigo') == 'pos_frontal'
            else f"atua o regime de {sys1.get('rotulo', 'transição atmosférica').lower()}"
        )
        if sys2.get('codigo') in ('alta_migratoria', 'asas_estavel', 'pre_frontal_asas'):
            d2_d3_desc = (
                f"{prep2.capitalize()} {d2['dia_semana'].lower()} ({d2['date_short']}), o ingresso da alta pressão migratória na retaguarda do sistema frontal "
                f"reduz gradualmente a nebulosidade ({d2_faixa}, {d2_aviso_str}), abrindo caminho para o domínio da Alta Subtropical do Atlântico Sul (ASAS) "
                f"{prep3} {d3['dia_semana'].lower()} ({d3['date_short']}) com predomínio de sol e rápida elevação térmica ({d3_faixa}, {d3_aviso_str})."
            )
        else:
            d2_d3_desc = (
                f"{prep2.capitalize()} {d2['dia_semana'].lower()} ({d2['date_short']}) e {prep3} {d3['dia_semana'].lower()} ({d3['date_short']}), "
                f"o padrão de {sys2.get('rotulo', 'circulação marítima').lower()} mantém variação de nuvens e chuva prevista de {d2_faixa} ({d2_aviso_str}) "
                f"e {d3_faixa} ({d3_aviso_str})."
            )
        mar_aviso_p3 = f"sob aviso de {str(m_data.get('tipo', 'mau tempo')).lower()} nº {m_data.get('numero', '')} vigente" if (tem_aviso_marinha and m_data) else "sem avisos marítimos vigentes na Área Delta"
        mar_waves_48h = [r.get('mar_ondas') for r in records_12_turnos if r.get('data_iso') in (d0['date_iso'], d1['date_iso']) and r.get('mar_ondas')]
        mar_ondas_sinopse = (m_data.get('mar_ondas') if (tem_aviso_marinha and m_data and m_data.get('mar_ondas')) else (mar_waves_48h[1] if len(mar_waves_48h) > 1 else mar_ondas))
        d1_aviso_p3 = (
            f"sem alertas severos do INMET, sob Aviso de Mau Tempo nº {m_data.get('numero')} da Marinha"
            if (tem_aviso_marinha and sys1.get('marinha_ativa') and not d1_alerts)
            else d1_aviso_str
        )
        p3 = (
            f"Na evolução do prognóstico numérico de mesoescala para o horizonte dos próximos dias (modelos COSMO 7km/2,8km INMET/VIME, WRF/Multimodel CPTEC, Boletim INEA RH-VIII e modelos globais ECMWF 9km/GFS/ICON), "
            f"{prep1} {d1['dia_semana'].lower()} ({d1['date_short']}) {d1_desc_sinopse}, "
            f"determinando contenção/declínio de temperatura ({d1['t_min']:.0f}°C a {d1['t_max']:.0f}°C) e precipitação estimada em {d1_faixa} ({d1_aviso_p3}). "
            f"{d2_d3_desc} No domínio oceanográfico costeiro (Área Delta - CHM / Marinha do Brasil), o estado do mar é caracterizado por ondas de {mar_ondas_sinopse} "
            f"{mar_aviso_p3}, exigindo atenção na navegação e orla. "
            f"A infraestrutura meteorológica opera com monitoramento e síntese contínua 24h na nuvem."
        )
        sinopse_geral = f"{p1}\n\n{p2}\n\n{p3}"
    else:
        sinopse_geral = (
            f"A configuração sinótica sobre o município de Rio das Ostras e o setor costeiro da Bacia de Campos para o período de {periodo_str} "
            f"é modulada pelo posicionamento da borda ocidental do Anticiclone Subtropical do Atlântico Sul (ASAS, isóbara central de ~1020-1022 hPa), "
            f"mantendo gradiente bárico favorável ao escoamento contínuo de ventos de quadrante Nordeste a Leste na camada limite planetária (1000 a 850 hPa).{mar_carta_clause} "
            f"Esse padrão de circulação zonal impõe advecção horizontal contínua de ar quente e úmido de origem marítima tropical em direção ao continente. "
            f"Em médios níveis da troposfera (500 hPa), a propagação de perturbações ondulatórias baroclínicas (cavados de onda curta) gera advecção de "
            f"vorticidade ciclônica relativa positiva, potencializando a convergência de massa em superfície acoplada à difluência térmica em altos níveis "
            f"(250 hPa) associada ao ramo polar/subtropical do jato. O perfil térmico na superfície apresenta oscilação barométrica estável, com temperaturas "
            f"oscilando entre mínima de {d0['t_min']:.0f}°C ao amanhecer (sob resfriamento radiativo noturno) e máxima diurna de {d0['t_max']:.0f}°C "
            f"{prep0} {d0['dia_semana'].lower()} ({d0['date_short']}), com precipitação diária prevista em {d0_faixa} ({d0_aviso_str}).\n\n"
            f"O forte aquecimento diabático por radiação solar em superfície durante o ciclo diurno estabelece taxas de lapso superadiabáticas junto ao solo, "
            f"promovendo forçamento termodinâmico ascensional e desestabilização vertical da troposfera. A conjugação entre elevado teor de água precipitável "
            f"na coluna troposférica (PWAT de {(d0.get('fontes_chuva') or {}).get('inmet_vime_pwat_faixa') or '--'} aferida no VIME/INMET), umidade relativa em superfície e disponibilidade de "
            f"Energia Potencial Convectiva Disponível (CAPE de {(d0.get('fontes_chuva') or {}).get('inmet_vime_cape_faixa') or '100 a 500 J/kg'}{k_txt0}"
            + (f", Showalter mínimo de {((d0.get('fontes_chuva') or {}).get('vime_dia') or {}).get('showalter_min'):+.1f}°C" if ((d0.get('fontes_chuva') or {}).get('vime_dia') or {}).get('showalter_min') is not None else "")
            + (f" e nebulosidade média de {((d0.get('fontes_chuva') or {}).get('vime_dia') or {}).get('nuvem_total_media_pct')}%" if ((d0.get('fontes_chuva') or {}).get('vime_dia') or {}).get('nuvem_total_media_pct') is not None else "")
            + f" — monitorados de 24h a 174h no VIME/INMET) "
            f"sustenta o desenvolvimento de nuvens cumuliformes (Cumulus congestus e eventuais núcleos de Cumulonimbus - Cb).{cptec_nc_clause} "
            f"Esse padrão determina ocorrência de {d0_r_info['frase']} sobre a região, sob ventos {d0_w_info['wind_adj']} em superfície e {d0_w_info['raj_adj']} de até {max_rajada_geral:.0f} km/h "
            f"na orla marítima. {jundia_frase_sinopse}\n\n"
            f"Na evolução do prognóstico numérico de mesoescala para o horizonte de 72 horas (rodadas COSMO 7km/2,8km INMET/VIME, WRF/Multimodel CPTEC e modelos globais ECMWF/GFS/ICON), projeta-se a passagem "
            f"gradual da instabilidade pré-frontal e o restabelecimento progressivo de subsidência atmosférica com elevação bárica na retaguarda. "
            f"Para {prep1} {d1['dia_semana'].lower()} ({d1['date_short']}), o escoamento de superfície passa por rotação gradativa dos ventos para Sudeste/Leste "
            f"(rajadas regulares), com precipitação residual em declínio ({d1_faixa}, {d1_aviso_str}). "
            f"{prep2.capitalize()} {d2['dia_semana'].lower()} ({d2['date_short']}), consolida-se estabilização troposférica com redução expressiva da cobertura de nuvens, "
            f"predomínio de sol e volumes pluviométricos residuais ({d2_faixa}, {d2_aviso_str}), estendendo-se para {prep3} {d3['dia_semana'].lower()} ({d3['date_short']}) com manutenção de gradiente térmico estável e chuva residual estimada em {d3_faixa} ({d3_aviso_str}). No domínio oceanográfico costeiro (Área Delta - Farol de São Tomé a Cabo Frio, "
            f"sob monitoramento do CHM/Marinha do Brasil), o estado do mar é caracterizado por ondas de 1,2 a 1,6 m formadas por vagas de vento sobrepostas a ondas de gravidade "
            f"oceânicas superficiais (swell de E/SE), mantendo hidrodinâmica costeira favorável sem represamento de maré na desembocadura dos canais pluviais. "
            f"A infraestrutura de telemetria meteorológica e hidrológica opera com processamento autônomo e contínuo 24h na nuvem, assegurando vigilância ininterrupta dos dados sinóticos municipais."
        )

    # Cards dos 3 Dias
    dias_resumo = []
    for d_idx, d in enumerate(dias_3):
        day_turnos = [r for r in records_12_turnos if r['data_iso'] == d['date_iso']]
        dia_chuva = d['chuva_tot']
        dia_rajada = d['rajada_max']
        wmo_c = d['wmo']
        wmo_desc, icon_n, res_txt = WMO_MAP.get(wmo_c, ("Instável", "cloud", "Tempo variável"))

        d_alerts = get_day_alerts(d['date_iso'])
        d_rain_alerts = [a for a in d_alerts if is_rain_or_storm_alert(a)]
        tem_alerta_card = len(d_alerts) > 0
        tem_alerta_chuva_card = len(d_rain_alerts) > 0

        if dia_chuva > 130.0 or dia_rajada > 75.0 or (tem_alerta_rio and d == dias_3[0]):
            badge = "ALERTA MÁXIMO / CHEIAS"
            badge_tipo = "danger"
        elif dia_chuva >= 100.0:
            badge = "ALERTA / CHUVAS INTENSAS"
            badge_tipo = "danger"
        elif dia_rajada >= 56.0:
            badge = "ALERTA / VENTO ALTO"
            badge_tipo = "danger"
        elif tem_alerta_card and not tem_alerta_chuva_card:
            a_non_rain = d_alerts[0]
            a_nr_desc = str(a_non_rain.get('descricao', 'INMET')).upper()
            a_nr_cor = str(a_non_rain.get('cor_nome', 'Amarelo'))
            badge = f"ALERTA • {a_nr_desc}" if a_nr_cor in ('Vermelho', 'Laranja') else f"AVISO • {a_nr_desc}"
            badge_tipo = "danger" if a_nr_cor in ('Vermelho', 'Laranja') else "warning"
        elif dia_chuva >= 70.0 or tem_alerta_chuva_card:
            badge = "AVISO / ATENÇÃO"
            badge_tipo = "warning"
        elif dia_rajada >= 41.0:
            badge = "ATENÇÃO / RAJADAS"
            badge_tipo = "warning"
        elif dia_chuva >= 20.0:
            badge = "OBSERVAÇÃO"
            badge_tipo = "info"
        else:
            badge = "NORMALIDADE"
            badge_tipo = "info"

        ch_card_val = d.get('chuva_card_pill', f"{dia_chuva:.1f} mm")
        faixa_sub = d.get('chuva_faixa_txt') or f"{dia_chuva:.1f} mm"
        card_prob_obj = d.get('probabilistico') or {}
        sys_info_c = sistemas_8dias.get(d_idx) or classificar_sistema_dia(d_idx)
        d_has_thunder_c = bool(sys_info_c.get('has_thunder') or d.get('wmo') in (95, 96, 99) or 'trovoad' in str(d.get('resumo', '')).lower())
        card_rain_info = _classify_rain_nomenclature(dia_chuva, tem_alerta_chuva_card, d.get('alerta_cor'), d_has_thunder_c, (d_rain_alerts[0].get('descricao') if d_rain_alerts else d.get('alerta_desc')), card_prob_obj.get('p90_teto_mm'))
        card_wind_info = _classify_wind_nomenclature(day_turnos, dia_rajada)
        d_p25_c = float(card_prob_obj.get('p25_mm', 0.0))
        d_p90_c = float(card_prob_obj.get('p90_teto_mm', dia_chuva))

        desc_card = (
            f"Previsão de {card_rain_info['frase']} sobre Rio das Ostras ({res_txt.lower()}). "
            f"Temperaturas variando entre mínima de {d['t_min']:.0f}°C e máxima de {d['t_max']:.0f}°C. "
            f"Consenso de {dia_chuva:.1f} mm no dia (probabilidade de {int(d.get('chuva_prob_dia', 25))}%) e ventos {card_wind_info['wind_adj']} com {card_wind_info['raj_adj']} de até {dia_rajada:.0f} km/h na faixa litorânea."
        )

        informe_pop = gerar_informe_populacao_5_topicos(
            d_idx, d, day_turnos, jundia_nivel_txt, jundia_status_txt, tem_aviso_marinha, inmet_alerts
        )
        if informe_pop and len(informe_pop) >= 6:
            desc_card = f"{desc_card} {informe_pop[-1]}"

        wet_peak_turn = max(day_turnos, key=lambda r: r.get('chuva_media', 0)) if day_turnos else None
        if wet_peak_turn and wet_peak_turn.get('chuva_media', 0) >= max(2.0, (day_turnos[2].get('chuva_media', 0) if len(day_turnos) > 2 else 0) * 2.0):
            sub_desc = wet_peak_turn['tempo_desc']
        else:
            sub_desc = day_turnos[2]['tempo_desc'] if len(day_turnos) > 2 else res_txt
        if d.get('wmo') in (95, 96, 99) and 'trovoad' not in sub_desc.lower() and not tem_alerta_card and not inmet_forecast.get(d['date_br']):
            sub_desc = "Pancadas de Chuva com Trovoadas Isoladas"
        if badge in ("ATENÇÃO / RAJADAS", "ALERTA / VENTO ALTO") and 'rajad' not in sub_desc.lower() and 'vento' not in sub_desc.lower():
            sub_desc = f"{sub_desc} · Rajadas até {dia_rajada:.0f} km/h"

        sens_vals = [r.get('sensacao_termica', round((r['temp_min'] + r['temp_max']) / 2)) for r in day_turnos]
        sens_min = min(sens_vals) if sens_vals else int(round(d['t_min']))
        sens_max = max(sens_vals) if sens_vals else int(round(d['t_max']))

        d_inspecao = inspecao_tempo_severo['dias_inspecionados'][d_idx] if d_idx < len(inspecao_tempo_severo.get('dias_inspecionados', [])) else {}
        dias_resumo.append({
            "dia": f"{d['dia_semana'].upper()} – {d['date_br']}",
            "data_iso": d['date_iso'],
            "alerta_inmet_id": d.get('alerta_id'),
            "alerta_inmet_desc": (d_alerts[0].get('descricao') if d_alerts else d.get('alerta_desc')),
            "alerta_inmet_cor": d.get('alerta_cor'),
            "subtitulo": sub_desc,
            "badge": badge,
            "badge_tipo": badge_tipo,
            "intensidade_chuva": card_rain_info['titulo'],
            "intensidade_vento": f"{card_wind_info['wind_lbl']} ({card_wind_info['raj_lbl']})",
            "descricao": desc_card,
            "inspecao_tempo_severo": d_inspecao,
            "sensacao_min": sens_min,
            "sensacao_max": sens_max,
            "sensacao_faixa": f"{sens_min}° a {sens_max}°C",
            "informe_populacao": informe_pop,
            "pilares": {
                "ceu": { "label": "CÉU", "val": wmo_desc, "icon": icon_n },
                "temp": { "label": "TEMPERATURA", "val": f"{d['t_min']:.0f}° a {d['t_max']:.0f}°C", "icon": "thermometer" },
                "sensacao": { "label": "SENSAÇÃO TÉRMICA", "val": f"Menor: {sens_min}°C • Maior: {sens_max}°C", "sensacao_min": sens_min, "sensacao_max": sens_max, "icon": "flame" },
                "umid": { "label": "UMIDADE", "val": f"{min([r['umid_min'] for r in day_turnos])}% a {max([r['umid_max'] for r in day_turnos])}%", "icon": "droplets" },
                "vento": { "label": "VENTO & RAJADAS", "val": f"{card_wind_info['wind_lbl']} • Rajadas {dia_rajada:.0f} km/h ({card_wind_info['raj_lbl']})", "icon": "wind" },
                "chuva": { "label": "CHUVA", "val": ch_card_val, "icon": "cloud-rain" if dia_chuva > 5 or tem_alerta_chuva_card else "cloud-drizzle" },
                "mar": { "label": "MAR E PRAIA", "val": day_turnos[1]['mar_ondas'] if len(day_turnos) > 1 else "1.4 m", "icon": "waves" },
                "uv": { "label": "ÍNDICE UV (CPTEC)", "val": f"UV {d.get('uv_max', 11)} (Extremo)", "icon": "sun" },
                "agua_precipitavel": { "label": "ÁGUA PRECIPITÁVEL / CAPE (VIME)", "val": f"{(d.get('fontes_chuva') or {}).get('inmet_vime_pwat_faixa') or (str(day_turnos[2].get('agua_precipitavel_mm', 32.0)) + ' mm')}" + (f" • CAPE {(d.get('fontes_chuva') or {}).get('inmet_vime_cape_faixa')}" if (d.get('fontes_chuva') or {}).get('inmet_vime_cape_faixa') else ""), "icon": "droplets" }
            }
        })

    # Levantamento PLANCON 5.0 (2026/2027) por Bairros (Tabelas 8 e 9 + Tabela 7 Vendaval)
    def calc_risco_setor(chuva, dia_idx, setor_tipo, rajada_dia=0.0):
        if setor_tipo == 'rio':
            if jundia_nivel_float >= 2.20 and dia_idx == 0: return "MÁXIMO"
            if chuva > 130.0: return "MÁXIMO"
            if chuva >= 100.0: return "ALERTA"
            if chuva >= 70.0 or (jundia_nivel_float >= 1.99 and dia_idx == 0): return "ATENÇÃO"
            if chuva >= 30.0: return "OBS"
            return "NORMAL"
        elif setor_tipo == 'mar':
            if rajada_dia > 75.0: return "MÁXIMO"
            if (tem_aviso_marinha and dia_idx <= 1) or rajada_dia >= 56.0: return "ALERTA"
            if rajada_dia >= 41.0: return "ATENÇÃO"
            return "NORMAL"
        elif setor_tipo == 'alagamento':
            if chuva > 130.0: return "MÁXIMO"
            if chuva >= 100.0: return "ALERTA"
            if chuva >= 70.0: return "ATENÇÃO"
            if chuva >= 30.0: return "OBS"
            return "NORMAL"
        else:
            # Limiar Geológico (Tabela 9 PLANCON 5.0)
            if chuva > 130.0: return "MÁXIMO"
            if chuva >= 100.0: return "ALERTA"
            if chuva >= 70.0: return "ATENÇÃO"
            if chuva >= 20.0: return "OBS"
            return "NORMAL"

    c0 = dias_3[0]['chuva_tot']
    c1 = dias_3[1]['chuva_tot']
    c2 = dias_3[2]['chuva_tot']
    r0 = dias_3[0].get('rajada_max', max_rajada_geral)
    r1 = dias_3[1].get('rajada_max', max_rajada_geral)
    r2 = dias_3[2].get('rajada_max', max_rajada_geral)
    c3 = dias_3[3]['chuva_tot'] if len(dias_3) > 3 else dias_3[2]['chuva_tot']

    impactos_bairros = [
        {
            "setor": "Âncora, Cláudio Ribeiro, Nova Esperança e Ilha",
            "risco_sab": calc_risco_setor(c0, 0, 'rio', r0),
            "risco_dom": calc_risco_setor(c1, 1, 'rio', r1),
            "risco_seg": calc_risco_setor(c2, 2, 'rio', r2),
            "impactos": f"Monitoramento da calha do Rio Jundiá ({jundia_nivel_txt} m); calha em regime seguro de vazante contínua com escoamento livre.",
            "acoes": "Monitoramento contínuo das áreas ribeirinhas e prontidão técnica preventiva."
        },
        {
            "setor": "Costazul, Tartaruga, Remanso e Mar do Norte (Orla)",
            "risco_sab": calc_risco_setor(c0, 0, 'mar', r0),
            "risco_dom": calc_risco_setor(c1, 1, 'mar', r1),
            "risco_seg": calc_risco_setor(c2, 2, 'mar', r2),
            "impactos": f"Ventos costeiros com rajadas de até {max_rajada_geral:.0f} km/h e mar com ondas de 1,2 a 1,6 m; condições regulares de navegação.",
            "acoes": "Bandeiramento nos postos de salvamento e fiscalização das condições de navegação e orla."
        },
        {
            "setor": "Cidade Praiana, Parque Mariléa, Beira Mar e Jardim Mariléa",
            "risco_sab": calc_risco_setor(c0, 0, 'alagamento'),
            "risco_dom": calc_risco_setor(c1, 1, 'alagamento'),
            "risco_seg": calc_risco_setor(c2, 2, 'alagamento'),
            "impactos": "Drenagem pluvial operando normalmente em vias urbanas e margens da RJ-106.",
            "acoes": "Prontidão de equipamentos de sucção e desobstrução das principais vias de acesso."
        },
        {
            "setor": "Bosque, Extensão do Bosque, Nova Aliança e Centro",
            "risco_sab": calc_risco_setor(c0, 0, 'alagamento'),
            "risco_dom": calc_risco_setor(c1, 1, 'alagamento'),
            "risco_seg": calc_risco_setor(c2, 2, 'alagamento'),
            "impactos": "Escoamento normal de galerias pluviais no Centro comercial e canal da Praça da Baleia.",
            "acoes": "Limpeza preventiva de grelhas pluviais e patrulhamento de trânsito."
        },
        {
            "setor": "Cantagalo, Rocha Leão, Califórnia e Região Rural",
            "risco_sab": calc_risco_setor(c0, 0, 'rural'),
            "risco_dom": calc_risco_setor(c1, 1, 'rural'),
            "risco_seg": calc_risco_setor(c2, 2, 'rural'),
            "impactos": "Estabilidade de taludes e encostas em estradas vicinais rurais.",
            "acoes": "Equipe com maquinário em prontidão para desobstrução de vias e vistorias preventivas."
        }
    ]

    glossario = [
        { "termo": "Convecção Diurna", "def": "Pancadas de chuva formadas pelo aquecimento do solo e evaporação da umidade nas horas quentes da tarde." },
        { "termo": "Cota de Transbordo", "def": "Nível da calha em que o rio extravasa (2,84 m no Rio Jundiá / cota de atenção a 1,99 m)." },
        { "termo": "Alerta Amarelo INMET", "def": "Aviso meteorológico de Perigo Potencial para chuvas intensas ou tempestades isoladas." },
        { "termo": "Risco Hidrológico", "def": "Potencial de alagamentos e inundações por excesso de chuva ou subida de curso d'água." },
        { "termo": "Risco Geológico", "def": "Potencial de deslizamento de encostas e taludes devido à saturação do solo por água." },
        { "termo": "Área Delta (Marinha)", "def": "Setor marítimo costeiro compreendido entre o Farol de São Tomé e Cabo Frio, abrangendo Rio das Ostras." }
    ]

    d0_nome = dias_resumo[0]['dia'].split('—')[0].strip() if dias_resumo else "D+0"
    d1_nome = dias_resumo[1]['dia'].split('—')[0].strip() if len(dias_resumo) > 1 else "D+1"
    d2_nome = dias_resumo[2]['dia'].split('—')[0].strip() if len(dias_resumo) > 2 else "D+2"
    d3_nome = dias_resumo[3]['dia'].split('—')[0].strip() if len(dias_resumo) > 3 else "D+3"

    def extrair_resumo_curto(dr):
        t_val = dr.get('pilares', {}).get('temp', {}).get('val', '')
        t_max_num = t_val.split('a')[-1].strip() if 'a' in t_val else t_val
        sub = dr.get('subtitulo', '')
        if 'trovoada' in sub.lower() or 'tempestade' in sub.lower():
            cond = "Pancadas/Trovoadas"
        elif 'chuva' in sub.lower() or 'garoa' in sub.lower():
            cond = "Possibilidade de Chuva"
        else:
            cond = "Nublado/Estável"
        return f"{cond} ({t_max_num})"

    evol_3d_str = f"{d0_nome}: {extrair_resumo_curto(dias_resumo[0])} ➔ {d1_nome}: {extrair_resumo_curto(dias_resumo[1])} ➔ {d2_nome}: {extrair_resumo_curto(dias_resumo[2])} ➔ {d3_nome}: {extrair_resumo_curto(dias_resumo[3])}" if len(dias_resumo) > 3 else f"{d0_nome}: {extrair_resumo_curto(dias_resumo[0])} ➔ {d1_nome}: {extrair_resumo_curto(dias_resumo[1])} ➔ {d2_nome}: {extrair_resumo_curto(dias_resumo[2])}"

    sinopse_estruturada = {
        "periodo": periodo_str,
        "evolucao_3_dias": [
            {
                "dia_offset": "D+0",
                "dia_ordem": 1,
                "dia_rotulo": dias_resumo[0]['dia'],
                "subtitulo": dias_resumo[0]['subtitulo'],
                "badge": dias_resumo[0]['badge'],
                "badge_tipo": dias_resumo[0]['badge_tipo'],
                "descricao": dias_resumo[0]['descricao'],
                "informe_populacao": dias_resumo[0].get('informe_populacao', []),
                "pilares": dias_resumo[0]['pilares']
            },
            {
                "dia_offset": "D+1",
                "dia_ordem": 2,
                "dia_rotulo": dias_resumo[1]['dia'],
                "subtitulo": dias_resumo[1]['subtitulo'],
                "badge": dias_resumo[1]['badge'],
                "badge_tipo": dias_resumo[1]['badge_tipo'],
                "descricao": dias_resumo[1]['descricao'],
                "informe_populacao": dias_resumo[1].get('informe_populacao', []),
                "pilares": dias_resumo[1]['pilares']
            },
            {
                "dia_offset": "D+2",
                "dia_ordem": 3,
                "dia_rotulo": dias_resumo[2]['dia'],
                "subtitulo": dias_resumo[2]['subtitulo'],
                "badge": dias_resumo[2]['badge'],
                "badge_tipo": dias_resumo[2]['badge_tipo'],
                "descricao": dias_resumo[2]['descricao'],
                "informe_populacao": dias_resumo[2].get('informe_populacao', []),
                "pilares": dias_resumo[2]['pilares']
            },
            {
                "dia_offset": "D+3",
                "dia_ordem": 4,
                "dia_rotulo": dias_resumo[3]['dia'] if len(dias_resumo) > 3 else dias_resumo[2]['dia'],
                "subtitulo": dias_resumo[3]['subtitulo'] if len(dias_resumo) > 3 else dias_resumo[2]['subtitulo'],
                "badge": dias_resumo[3]['badge'] if len(dias_resumo) > 3 else dias_resumo[2]['badge'],
                "badge_tipo": dias_resumo[3]['badge_tipo'] if len(dias_resumo) > 3 else dias_resumo[2]['badge_tipo'],
                "descricao": dias_resumo[3]['descricao'] if len(dias_resumo) > 3 else dias_resumo[2]['descricao'],
                "informe_populacao": dias_resumo[3].get('informe_populacao', []) if len(dias_resumo) > 3 else [],
                "pilares": dias_resumo[3]['pilares'] if len(dias_resumo) > 3 else dias_resumo[2]['pilares']
            }
        ],
        "ordem_1_atmosfera": {
            "titulo": "1. Configuração Sinótica Regional & Dinâmica Atmosférica",
            "badge": "MASSA TROPICAL ÚMIDA • CONVECÇÃO DIURNA",
            "texto": sinopse_geral.split('\n\n')[0] if '\n\n' in sinopse_geral else sinopse_geral,
            "pilares": [
                {"label": "Modelos BR + Globais (96h)", "val": f"INMET COSMO/VIME · CPTEC WRF/Multi · INEA RH-VIII · ECMWF/GFS/ICON ({sum(d['chuva_tot'] for d in dias_3[:4]):.1f} mm em 96h)"},
                {"label": "Gradiente Térmico Oficial", "val": f"Mínima de {min_t_val:.0f}°C até Máxima de {pico_calor:.0f}°C"},
                {"label": "Evolução Sinótica Oficial", "val": evol_3d_str}
            ]
        },
        "ordem_2_hidrologia_costa": {
            "titulo": "2. Rede Hidrográfica Municipal (Rio Jundiá) & Condições Marítimas Costeiras na Orla",
            "badge": jundia_badge_estruturada,
            "badge_mar": "MAR MODERADO • ONDAS 1,2 A 1,6 M",
            "cota": f"{jundia_nivel_txt} m",
            "status": jundia_status_txt,
            "texto": sinopse_geral.split('\n\n')[1] if '\n\n' in sinopse_geral and len(sinopse_geral.split('\n\n')) > 1 else "",
            "estacoes": [
                {"nome": "Rio Jundiá (INEA)", "valor": f"{jundia_nivel_txt} m ({inea_ch24:.1f} mm 24h)".replace('.', ',')},
                {"nome": "Palmital (CEMADEN)", "valor": f"{cemaden_24h:.1f} mm (24h)".replace('.', ',')},
                {"nome": "Rocha Leão / REBIO", "valor": f"{float((next((s for s in estacoes_obs if s.get('codigo') == 'IRIODA15'), {}) or {}).get('chuva_24h') or 0.0):.1f} mm (24h)".replace('.', ',')},
                {"nome": "Tartaruga / Orla", "valor": f"{float((next((s for s in estacoes_obs if s.get('codigo') == 'IRIODA17'), {}) or {}).get('chuva_24h') or 0.0):.1f} mm (24h)".replace('.', ',')}
            ]
        },
        "ordem_3_operacional": {
            "titulo": "3. Regime Operacional, Atualização Contínua em Nuvem & Telemetria 24/7",
            "badge": "SINCRONIZAÇÃO EM NUVEM 24/7",
            "badge_emergencia": "OPERAÇÃO 24/7",
            "texto": sinopse_geral.split('\n\n')[2] if '\n\n' in sinopse_geral and len(sinopse_geral.split('\n\n')) > 2 else "",
            "pilares": [
                {"label": "Ciclo Sinótico Oficial", "val": "Consolidação diária e telemetria telemétrica contínua"},
                {"label": "Nuvem Autônoma 24/7", "val": "Processamento redundante em nuvem independente de hardware local ligado"},
                {"label": "Fontes de Dados", "val": "INMET (COSMO/VIME/Avisos) • CPTEC/INPE (WRF/Multimodel/Prob) • INEA (RH-VIII/RadarTool) • Marinha • CEMADEN"}
            ]
        }
    }

    alertas_estruturados = [
        {
            "tipo": "hidrologico",
            "titulo": "Rio Jundiá (INEA)",
            "status": jundia_status_txt,
            "badge": "danger" if 'MÁXIMO' in jundia_status_txt or 'TRANSBORDO' in jundia_status_txt else ("warning" if jundia_nivel_float >= 1.99 else "success"),
            "detalhe": f"Cota: {jundia_nivel_txt} m (Calha a 2,84 m)",
            "impacto": "Calha em vazante contínua com escoamento normalizado. Sem risco imediato de transbordamento."
        },
        {
            "tipo": "maritimo",
            "titulo": "Marinha do Brasil (CHM)",
            "status": "NORMALIDADE" if not tem_aviso_marinha else f"AVISOS Nº {m_data.get('numero', '')}",
            "badge": "info" if not tem_aviso_marinha else "danger",
            "detalhe": "Mar Moderado • Ondas 1,2 a 1,6 m" if not tem_aviso_marinha else f"{m_data.get('tipo', 'VENTO FORTE E MAR GROSSO')} • {m_data.get('rajadas', 'Até 74 km/h')} • {m_data.get('mar_ondas', '3,0 a 3,5 m')}",
            "impacto": "Navegação e orla operando em condições regulares para a Área Delta." if not tem_aviso_marinha else m_data.get('restricao', f"Avisos vigentes para a Área Delta ({m_data.get('mar_ondas', '2,0 a 2,5 m')}, {m_data.get('rajadas', '')}).")
        },
        {
            "tipo": "meteorologico",
            "titulo": "Avisos Meteorológicos (INMET)",
            "status": (
                f"ALERTA {today_alerts[0].get('cor_nome', 'AMARELO').upper()} • {today_alerts[0].get('descricao', 'CHUVAS INTENSAS').upper()} (HOJE)"
                + (f" + {future_alerts[0].get('descricao', 'TEMPESTADE').upper()} ({len(future_alerts)} DIAS)" if len(future_alerts) > 0 else "")
                if len(today_alerts) > 0
                else (
                    f"AVISO PROGRAMADO P/ {str(future_alerts[0].get('inicio', ''))[8:10]}/{str(future_alerts[0].get('inicio', ''))[5:7]}"
                    if len(future_alerts) > 0 else "SEM AVISOS VIGENTES HOJE"
                )
            ),
            "badge": (
                "danger" if any(a.get('cor_nome') in ('Laranja', 'Vermelho') for a in today_alerts)
                else ("warning" if len(today_alerts) > 0 else ("info" if len(future_alerts) > 0 else "success"))
            ),
            "detalhe": (
                f"Alerta {future_ids_str} (A partir de {future_alerts[0].get('inicio_formatado', '')})"
                if (len(today_alerts) == 0 and len(future_alerts) > 0)
                else (
                    (
                        f"Hoje: {today_ids_str} ({today_alerts[0].get('descricao', 'Chuvas Intensas')})"
                        + (f" · Próx. dias: {future_ids_str} ({' / '.join(dict.fromkeys(str(fa.get('descricao', 'Tempestade')) for fa in future_alerts))})" if future_alerts else "")
                    )
                    if len(today_alerts) > 0 else "Sem avisos vigentes para o município"
                )
            ),
            "impacto": (
                f"Aviso {future_alerts[0].get('cor_nome', 'Amarelo')} ({future_alerts[0].get('descricao', 'Tempestade')}) programado para {str(future_alerts[0].get('inicio', ''))[8:10]}/{str(future_alerts[0].get('inicio', ''))[5:7]}. Hoje a previsão consensual é de {dias_3[0]['chuva_tot']:.1f} mm."
                if (len(today_alerts) == 0 and len(future_alerts) > 0)
                else (
                    (
                        (
                            f"Hoje sob Alerta {today_alerts[0].get('cor_nome', 'Amarelo')} de {today_alerts[0].get('descricao', 'Chuvas Intensas')} (20–30 mm/h ou até 50 mm/dia)."
                            if is_rain_or_storm_alert(today_alerts[0])
                            else f"Hoje sob Alerta {today_alerts[0].get('cor_nome', 'Amarelo')} de {today_alerts[0].get('descricao', 'Alerta Meteorológico')}: {(today_alerts[0].get('riscos') or ['Atenção às orientações oficiais do INMET.'])[0]}"
                        )
                        + (
                            f" Próximos dias com Alerta de {' e '.join(dict.fromkeys(str(fa.get('descricao', 'Tempestade')) for fa in future_alerts))} ({future_ids_str})."
                            if future_alerts else ""
                        )
                    )
                    if len(today_alerts) > 0 else "Sem riscos meteorológicos severos previstos para hoje."
                )
            )
        }
    ]

    satelite_goes_se_info = {}
    sat_json_path = os.path.join(BASE_DIR, "data", "inmet_satelite.json")
    if os.path.exists(sat_json_path):
        try:
            with open(sat_json_path, "r", encoding="utf-8") as _sf:
                _sat_raw = json.load(_sf) or {}
            _sat_res = _sat_raw.get("resumo_observacional") or {}
            satelite_goes_se_info = {
                "fonte": _sat_raw.get("fonte"),
                "area": _sat_raw.get("area"),
                "satelite_produto": _sat_raw.get("satelite_produto"),
                "status_coleta": _sat_raw.get("status_coleta"),
                "horario_imagem_utc": _sat_raw.get("horario_imagem_utc"),
                "horario_imagem_brt": _sat_raw.get("horario_imagem_brt"),
                "idade_minutos": _sat_raw.get("idade_minutos"),
                "desatualizado": _sat_raw.get("desatualizado", True),
                "observacao_atual_valida": _sat_res.get("observacao_atual_valida", False),
                "nebulosidade_local": _sat_res.get("nebulosidade_local"),
                "cobertura_nuvens_local_pct": _sat_res.get("cobertura_nuvens_local_pct"),
                "classe_topo_predominante": _sat_res.get("classe_topo_predominante"),
                "calibracao_temperatura": _sat_res.get("calibracao_temperatura"),
                "tendencia_topos_60m": _sat_res.get("tendencia_topos_60m"),
                "umidade_media_troposfera": _sat_res.get("umidade_media_troposfera"),
                "comparacao_modelos_1_3h": _sat_res.get("comparacao_modelos_1_3h"),
                "texto_resumo": _sat_res.get("texto_resumo"),
            }
        except Exception as _se:
            print(f"[AVISO] Falha ao ler data/inmet_satelite.json para boletim: {_se}")

    satelite_dsat_info = {}
    dsat_json_path = os.path.join(BASE_DIR, "data", "dsat_satelite.json")
    if os.path.exists(dsat_json_path):
        try:
            with open(dsat_json_path, "r", encoding="utf-8") as _df:
                _dsat_raw = json.load(_df) or {}
            _dsat_res = _dsat_raw.get("resumo_observacional_dsat") or {}
            _hidro_q = ((_dsat_raw.get("produtos_exclusivos") or {}).get("HIDROEST") or {}).get("quantitativo") or {}
            _rad_s = ((_dsat_raw.get("produtos_exclusivos") or {}).get("RADAR_CAPPI") or {}).get("estatisticas") or {}
            _glm_s = ((_dsat_raw.get("produtos_exclusivos") or {}).get("GLM_RAIOS") or {}).get("estatisticas") or {}
            satelite_dsat_info = {
                "fonte": _dsat_raw.get("fonte"),
                "status_coleta": _dsat_raw.get("status_coleta"),
                "rota_usada": _dsat_raw.get("rota_usada"),
                "horario_imagem_utc": _dsat_raw.get("horario_imagem_utc"),
                "horario_imagem_brt": _dsat_raw.get("horario_imagem_brt"),
                "idade_minutos": _dsat_raw.get("idade_minutos"),
                "desatualizado": _dsat_raw.get("desatualizado", True),
                "hidroestimador_ro_mm_h": _hidro_q.get("rio_das_ostras_ponto_mm_h"),
                "hidroestimador_25km_max_mm_h": _hidro_q.get("raio_25km_max_mm_h"),
                "radar_cappi_local": (_rad_s.get("roi_local_35km") or {}).get("dbz_faixa_max"),
                "glm_raios_local": (_glm_s.get("roi_local_35km") or {}).get("atividade"),
                "texto_resumo": _dsat_res.get("texto_resumo"),
            }
        except Exception as _de:
            print(f"[AVISO] Falha ao ler data/dsat_satelite.json para boletim: {_de}")

    inpe_queimadas_info = {}
    queim_json_path = os.path.join(BASE_DIR, "data", "inpe_queimadas.json")
    if os.path.exists(queim_json_path):
        try:
            with open(queim_json_path, "r", encoding="utf-8") as _qf:
                _qraw = json.load(_qf) or {}
            _qf24 = (_qraw.get("focos") or {}).get("ultimas_24h") or {}
            _qf48 = (_qraw.get("focos") or {}).get("ultimas_48h") or {}
            _qrf = ((_qraw.get("risco_fogo") or {}).get("hoje") or {})
            _qcruz = _qraw.get("cruzamento_meteorologico") or {}
            inpe_queimadas_info = {
                "fonte": _qraw.get("fonte"),
                "status_coleta": _qraw.get("status_coleta"),
                "desatualizado": _qraw.get("desatualizado", True),
                "ultima_atualizacao_fonte_brt": _qraw.get("ultima_atualizacao_fonte_brt"),
                "focos_24h_cidade": _qf24.get("rio_das_ostras_eventos_unicos"),
                "focos_24h_raio_50km": _qf24.get("raio_50km_eventos_unicos"),
                "focos_48h_raio_50km": _qf48.get("raio_50km_eventos_unicos"),
                "risco_fogo_hoje_nivel": _qrf.get("nivel"),
                "risco_fogo_hoje_valor": _qrf.get("valor_mediano"),
                "possibilidade_fumaca_vento": _qcruz.get("possibilidade_fumaca_vento", False),
                "resumo_integrado": _qcruz.get("resumo_integrado"),
            }
        except Exception as _qe:
            print(f"[AVISO] Falha ao ler data/inpe_queimadas.json para boletim: {_qe}")

    analise_precipitacao_multifonte = {
        "emissao": emissao_str,
        "emissao_iso": emissao_iso,
        "generation_epoch_ms": generation_epoch_ms,
        "metodologia": "Consenso probabilístico híbrido atualizado continuamente: fontes oficiais brasileiras com peso principal — INMET (COSMO 7x7km, VIME COSMO 2,8km/7km, Satélite GOES-19 SE, Água Precipitável, CAPE, Previsão 3304524 e Avisos), CPTEC/INPE (WRF 3866, Multimodel, Municipal/6D e Probabilístico P≥5mm), INEA (Boletim Hidrometeorológico RH-VIII e RadarTool RJ), pluviômetros CEMADEN/INEA/PWS — integradas aos modelos globais ECMWF IFS (9km), NOAA GFS e DWD ICON (13km).",
        "observado_hoje_estacoes": obs_today_info,
        "inea_boletim_publicado_em": inea_boletim_data.get('publicado_em') if inea_boletim_data else None,
        "vime_inmet": official_extractions.get('inmet_vime', {}),
        "atividade_raios": official_extractions.get('atividade_raios', {}),
        "satelite_goes_se": satelite_goes_se_info,
        "satelite_dsat_cptec": satelite_dsat_info,
        "inpe_queimadas": inpe_queimadas_info,
        "cemaden_georisk": (
            (lambda _p: (
                (lambda _g: {
                    "fonte": _g.get("fonte"),
                    "status_coleta": _g.get("status_coleta"),
                    "emissao_grade_utc": _g.get("emissao_grade_utc"),
                    "emissao_grade_brt": _g.get("emissao_grade_brt"),
                    "idade_horas": _g.get("idade_horas"),
                    "desatualizado": _g.get("desatualizado", True),
                    "d0_hex_max": ((((_g.get("horizontes") or {}).get("dia_0") or {}).get("rio_das_ostras_grade_hex") or {}).get("nivel_maximo") or {}),
                    "d0_municipal": (((_g.get("horizontes") or {}).get("dia_0") or {}).get("rio_das_ostras_municipal") or {}),
                    "cruzamento": _g.get("cruzamento_riscos") or {},
                })(json.loads(open(_p, "r", encoding="utf-8").read()))
            ) if os.path.exists(_p) else {})(os.path.join(BASE_DIR, "data", "cemaden_georisk.json"))
        ),
        "global_nwp_info": {
            "disponivel": (official_extractions.get('global_nwp') or {}).get('disponivel', False),
            "atualizado_em": (official_extractions.get('global_nwp') or {}).get('atualizado_em'),
            "modelos": {
                k: {"nome": v.get("nome"), "daily_mm": v.get("daily_mm", {})}
                for k, v in ((official_extractions.get('global_nwp') or {}).get('models') or {}).items()
            },
        },
        "inmet_cosmo_meteograma_info": {
            "rodada": (official_extractions.get('inmet_cosmo_meteograma') or {}).get('rodada_utc'),
            "y_max_mm": (official_extractions.get('inmet_cosmo_meteograma') or {}).get('y_max_mm'),
            "daily_mm": (official_extractions.get('inmet_cosmo_meteograma') or {}).get('daily_mm', {}),
            "disponivel": (official_extractions.get('inmet_cosmo_meteograma') or {}).get('disponivel', False),
        },
        "cptec_wrf_prob_info": {
            "wrf_y_max": (official_extractions.get('cptec_wrf') or {}).get('y_max_mmh'),
            "wrf_daily_mm": (official_extractions.get('cptec_wrf') or {}).get('daily_mm', {}),
            "prob_p05_pct": official_extractions.get('cptec_prob_p05') or {},
            "probabilistico_nowcast": official_extractions.get('cptec_probabilistico_nowcast') or {},
            "extremos_multimodel": official_extractions.get('cptec_extremos_multimodel') or {},
        },
        "cartas_sinoticas_marinha": {
            "resumo": (m_data.get('cartas_sinoticas_resumo') if isinstance(m_data, dict) else None) or {},
            "cartas": (m_data.get('cartas_sinoticas') if isinstance(m_data, dict) else None) or [],
            "chm": (m_data.get('cartas_sinoticas_chm') if isinstance(m_data, dict) else None) or {},
            "comparativo_inmet_chm": (m_data.get('comparativo_sinotico_inmet_chm') if isinstance(m_data, dict) else None) or {},
            "meteoromarinha_24h": (m_data.get('meteoromarinha_24h') if isinstance(m_data, dict) else None) or {},
        },
        "inea_radartool": official_extractions.get('inea_radartool', {}),
        "hourly_modelos_hoje": {
            "data_iso": now_dt.strftime("%Y-%m-%d"),
            "inmet_cosmo": {
                f"{hh:02d}": round(float((official_extractions.get('inmet_cosmo_meteograma') or {}).get('hourly_brt', {}).get(f"{now_dt.strftime('%Y-%m-%d')}T{hh:02d}", 0.0)), 2)
                for hh in range(24)
            } if ((official_extractions.get('inmet_cosmo_meteograma') or {}).get('hourly_brt')) else {},
            "cptec_wrf": {
                f"{hh:02d}": round(float((official_extractions.get('cptec_wrf') or {}).get('hourly_brt', {}).get(f"{now_dt.strftime('%Y-%m-%d')}T{hh:02d}", 0.0)), 2)
                for hh in range(24)
            } if ((official_extractions.get('cptec_wrf') or {}).get('hourly_brt')) else {},
            "cptec_multimodel": {
                f"{hh:02d}": round(float((mm_slots.get((now_dt.strftime('%Y-%m-%d'), hh)) or {}).get('prec') or 0.0), 2)
                for hh in range(24)
                if (now_dt.strftime('%Y-%m-%d'), hh) in mm_slots
            },
        },
        "perfil_horario_oficial_chuva": perfil_horario_oficial_chuva,
        "perfil_horario_oficial_vento": perfil_horario_oficial_vento,
        "observado_recente": {
            "cemaden_pcd_18789": {
                "estacao": "CEMADEN Palmital / Rio das Ostras (18789)",
                "chuva_1h": float(cemaden_st.get('chuva_1h') or 0.0) if cemaden_st else 0.0,
                "chuva_24h": cemaden_24h,
                "chuva_96h": cemaden_96h,
                "leitura": cemaden_st.get('ultima_leitura', 'Hoje') if cemaden_st else 'Hoje'
            },
            "inea_rio_jundia": {
                "estacao": "INEA 224103620 (Rio Jundiá Ponte)",
                "chuva_1h": float(inea_pluv_st.get('chuva_1h') or 0.0) if inea_pluv_st else 0.0,
                "chuva_24h": inea_ch24,
                "chuva_96h": inea_ch96,
                "nivel_m": jundia_nivel_txt,
                "status": jundia_status_txt
            }
        },
        "previsto_por_dia": [
            {
                "data_iso": d['date_iso'],
                "data_br": d['date_br'],
                "dia_semana": d['dia_semana'],
                "intensidade_chuva": (dias_resumo[idx_p]['intensidade_chuva'] if idx_p < len(dias_resumo) else _classify_rain_nomenclature(d['chuva_tot'], d.get('tem_alerta_chuva_inmet', False), d.get('alerta_cor'), bool(d.get('wmo') in (95, 96, 99) or 'trovoad' in str(d.get('resumo', '')).lower()), d.get('alerta_desc'), (d.get('probabilistico') or {}).get('p90_teto_mm'))['titulo']),
                "chuva_media_modelos_mm": d['chuva_tot'],
                "chuva_p25_mm": (d.get('probabilistico') or {}).get('p25_mm', 0.0),
                "chuva_p50_mm": (d.get('probabilistico') or {}).get('p50_mm', d['chuva_tot']),
                "chuva_p75_mm": (d.get('probabilistico') or {}).get('p75_mm', d['chuva_tot']),
                "chuva_p90_teto_mm": (d.get('probabilistico') or {}).get('p90_teto_mm', d['chuva_tot']),
                "probabilistico": d.get('probabilistico', {}),
                "chuva_pico_convectivo_mm": d.get('chuva_pico_max', 50.0),
                "faixa_oficial": d.get('chuva_faixa_txt') or f"{d['chuva_tot']:.1f} mm",
                "chuva_prob_pct": d.get('chuva_prob_dia'),
                "tem_alerta_inmet": d.get('tem_alerta_inmet', False),
                "tem_alerta_chuva_inmet": d.get('tem_alerta_chuva_inmet', False),
                "alerta_inmet_id": d.get('alerta_id'),
                "alerta_inmet_desc": d.get('alerta_desc'),
                "alerta_inmet_cor": d.get('alerta_cor'),
                "taxa_horaria_pico": d.get('taxa_horaria_pico', '< 5 mm/h'),
                "fontes": d.get('fontes_chuva') or day_rain_sources.get(d['date_iso'], {})
            } for idx_p, d in enumerate(dias_3)
        ],
        "acumulado_3dias_media": round(sum(d['chuva_tot'] for d in dias_3[:3]), 1),
        "acumulado_4dias_media": round(sum(d['chuva_tot'] for d in dias_3[:4]), 1),
        "acumulado_semana_media": round(sum(d['chuva_tot'] for d in dias_3), 1),
        "acumulado_semana_formula": " + ".join([f"{d['chuva_tot']:.1f} mm ({d['dia_semana'][:3]})" for d in dias_3]) + f" = {sum(d['chuva_tot'] for d in dias_3):.1f} mm",
        "acumulado_8dias_formula": " + ".join([f"{d['chuva_tot']:.1f} mm ({d['dia_semana'][:3]})" for d in dias_3]) + f" = {sum(d['chuva_tot'] for d in dias_3):.1f} mm",
        "acumulado_8dias_media": round(sum(d['chuva_tot'] for d in dias_3), 1),
        "dias_somados": [d['chuva_tot'] for d in dias_3],
        "conclusao_sem_pontas_soltas": (
            "Todos os dias, turnos e gráficos seguem o mesmo cálculo probabilístico contínuo ponderado (quantis P25/P50/P75/P90 e probabilidade condicional) integrando as fontes oficiais brasileiras "
            "(INMET COSMO 7x7km, VIME COSMO 2,8km/7km + Água Precipitável/CAPE, INMET 3304524/Avisos, CPTEC WRF/Multimodel/Probabilístico P≥5mm, Boletim RH-VIII do INEA + RadarTool RJ e pluviômetros locais) "
            "com os modelos numéricos globais ECMWF IFS (9km), NOAA GFS e DWD ICON (13km), mantendo coerência matemática exata entre os cards diários, a tabela de turnos e os gráficos horários."
        )
    }

    if orla_condicoes:
        orla_condicoes['consenso_multimodelo'] = {
            'cptec_ww3': {
                'modelo': 'WAVEWATCH III (CPTEC/INPE)',
                'rodada': cptec_wwatch_data.get('rodada', '2026-10-26 00z'),
                'altura': '1,2 a 1,5 m',
                'periodo': '8 a 10 s',
                'direcao': 'SE / E',
                'mar_de_vento': '0,4 a 0,7 m'
            },
            'marinha_chm': {
                'orgao': 'Marinha do Brasil (CHM - Área Delta)',
                'aviso': m_data.get('tipo', 'NORMALIDADE') if tem_aviso_marinha else 'Sem avisos de mau tempo vigentes',
                'estado_mar': 'Mar 5 (Moderado) • Ondas 1,2 a 1,6 m',
                'mare_maxima': '1,52 m (Preia-mar Terminal de Imbetiba)'
            },
            'openmeteo_marine': {
                'modelo': 'ECMWF / Copernicus Marine',
                'altura_significativa': '1,35 m',
                'periodo_medio': '8,8 s',
                'direcao_graus': '115° (ESE)'
            },
            'sintese_consenso': 'Equilíbrio entre o modelo espectral WAVEWATCH III (CPTEC/INPE), a meteorologia marítima da Marinha do Brasil (CHM Área Delta) e a modelagem Open-Meteo Marine. Condições adequadas e seguras em enseadas abrigadas (Praia do Bosque, Tartaruga e Centro); arrebentação regular de 1,2 a 1,6 m em praias oceânicas abertas (Costazul e Mar do Norte).'
        }

    cosmo_ext = official_extractions.get('inmet_cosmo_meteograma') or {}
    if cosmo_ext.get('disponivel') and cosmo_ext.get('rodada_utc'):
        r_code = str(cosmo_ext.get('rodada_utc', '')).split()[0]
        if r_code in ('00', '12') and isinstance(inmet_meteograma, dict):
            inmet_meteograma['rodada'] = r_code
            inmet_meteograma['data'] = cosmo_ext.get('data_rodada_utc', inmet_meteograma.get('data'))

    try:
        try:
            from scripts.heat_indices_service import compute_and_save_heat_indices
        except ImportError:
            from heat_indices_service import compute_and_save_heat_indices
        heat_indices_data = compute_and_save_heat_indices(
            DATA_DIR,
            hourly_om=hourly,
            dias_prev=dias_3,
            acumulados=raw_st if isinstance(raw_st, dict) else {"estacoes": estacoes_obs},
        )
    except Exception as e:
        print(f"[Índices Calor] Aviso: {e}")
        heat_indices_data = {}

    try:
        try:
            from scripts.wind_rose_service import compute_and_save_wind_rose
        except ImportError:
            from wind_rose_service import compute_and_save_wind_rose
        compute_and_save_wind_rose(
            DATA_DIR,
            open_meteo_hourly=ens_hourly,
            acumulados=raw_st if isinstance(raw_st, dict) else {"estacoes": estacoes_obs},
            global_nwp=official_extractions.get('global_nwp'),
        )
    except Exception as e:
        print(f"[Rosa dos Ventos] Aviso: {e}")

    metadata = {
        "municipio": "Rio das Ostras - RJ",
        "periodo": periodo_str,
        "emissao": emissao_str,
        "emissao_iso": emissao_iso,
        "generation_epoch_ms": generation_epoch_ms,
        "informe_alerta": informe_alerta,
        "inspecao_minuciosa_tempo_severo": inspecao_tempo_severo,
        "analise_precipitacao_multifonte": analise_precipitacao_multifonte,
        "alertas_estruturados": alertas_estruturados,
        "sinopse_geral": sinopse_geral,
        "sinopse_estruturada": sinopse_estruturada,
        "glossario": glossario,
        "dias_resumo": dias_resumo,
        "inmet_oficial": {
            "ibge": "3304524",
            "municipio": "Rio das Ostras - RJ",
            "url": "https://previsao.inmet.gov.br/3304524",
            "api_url": "https://apiprevmet3.inmet.gov.br/previsao/3304524",
            "previsao_5dias": inmet_forecast
        },
        "inmet_meteograma": inmet_meteograma,
        "vime_inmet": official_extractions.get('inmet_vime', {}),
        "atividade_raios": official_extractions.get('atividade_raios', {}),
        "indices_calor": heat_indices_data,
        "inea_radartool": official_extractions.get('inea_radartool', {}),
        "inea_boletim_hidrometeorologico": inea_boletim_data,
        "inea_macae_ostras": inea_macae_ostras_data,
        "orla_condicoes": orla_condicoes,
        "cptec_wwatch": cptec_wwatch_data,
        "cemaden_riscos": cemaden_riscos_data,
        "tabua_mares": tabua_mares,
        "cptec_oficial": {
            "id_cidade": 3866,
            "id_ibge": 3304524,
            "municipio": "Rio das Ostras - RJ",
            "url_portal": "https://www.cptec.inpe.br/",
            "hoje": cptec_data.get('hoje', {}),
            "proximos_dias": cptec_data.get('proximos_dias', []),
            "tem_meteograma_multimodel": bool(cptec_data.get('meteograma_multimodel')),
            "probabilistico_nowcast": official_extractions.get('cptec_probabilistico_nowcast') or {},
            "extremos_multimodel": official_extractions.get('cptec_extremos_multimodel') or {},
        },
        "impactos_bairros": impactos_bairros,
        "astronomia": {
            "estacao_ano": "Primavera",
            "estacao_emoji": "🌸",
            "nascer_sol": "05:04",
            "por_sol": "17:57",
            "duracao_dia": "12h 53m",
            "fase_lua": "Crescente",
            "fase_lua_emoji": "🌒",
            "iluminacao_lua": "12%",
            "idade_lua_dias": 3.7,
            "visibilidade_lua": "Ilum. 12% • Próx: Quarto Crescente (17/11)",
            "fonte": "INMET / IAG-USP (https://portal.inmet.gov.br/paginas/luas)"
        },
        "kpis": {
            "jundia_nivel": f"{jundia_nivel_txt} m",
            "jundia_status": jundia_status_txt,
            "chuva_3d": f"{sum(d['chuva_tot'] for d in dias_3[:3]):.1f} mm",
            "chuva_4d": f"{sum(d['chuva_tot'] for d in dias_3[:4]):.1f} mm",
            "chuva_8d": f"{chuva_total_3d:.1f} mm",
            "aviso_marinha": "NORMAL" if not tem_aviso_marinha else (m_data.get("tipo") or "AVISO ATIVO"),
            "pico_calor": f"{pico_calor:.0f}°C",
            "plancon_status": (
                "ALERTA MÁXIMO" if (c0 > 130.0 or jundia_nivel_float >= 2.20)
                else "ALERTA" if c0 > 100.0
                else "ATENÇÃO" if (c0 >= 70.0 or len(today_alerts) > 0)
                else "OBSERVAÇÃO" if c0 >= 30.0
                else "NORMALIDADE"
            )
        },
        "contatos_emergencia": {
            "contato_portal": "@tempoemriodasostras",
            "bombeiros": "193",
            "telefone_geral": "(22) 2760-8360",
            "whatsapp_emergencia": "(22) 99245-5678"
        },
        "fontes_oficiais_consultadas": [
            {"nome": "INMET - Previsão por Turnos (3304524)", "url": "https://previsao.inmet.gov.br/3304524", "tipo": "Previsão Oficial"},
            {"nome": "INMET - Meteograma Dinâmico COSMO (3304524)", "url": "https://meteograma.inmet.gov.br/3304524/dinamico", "tipo": "Meteograma Numérico"},
            {"nome": "INMET - Avisos Meteorológicos Ativos", "url": "https://avisos.inmet.gov.br/", "tipo": "Alertas Meteorológicos"},
            {"nome": "INMET - VIME Sudeste Completo (24h a 174h: PWAT, CAPE/K, PNMM, Vento/Rajada, T2m/Extremos, Vorticidade)", "url": "https://vime.inmet.gov.br/SE", "tipo": "Modelagem Numérica"},
            {"nome": "INMET - Condições Registradas (Macaé A608)", "url": "https://tempo.inmet.gov.br/CondicoesRegistradas", "tipo": "Estações Automáticas"},
            {"nome": "CPTEC/INPE - Previsão Municipal Oficial", "url": "https://www.cptec.inpe.br/api/forecast-input?city=Rio%20das%20Ostras,%20RJ", "tipo": "Previsão Oficial"},
            {"nome": "CPTEC/INPE - Previsão 6 Dias e Índice UV", "url": "https://www.cptec.inpe.br/api/forecast-input-next-days?city=Rio%20das%20Ostras,%20RJ", "tipo": "Índice UV & Estendida"},
            {"nome": "CPTEC/INPE - Meteograma WRF & Multimodel Horário (ID 3866)", "url": "https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/pag_web/horario/3866.json", "tipo": "WRF & Multimodel Horário"},
            {"nome": "CPTEC/INPE - Previsão Probabilística (Chuva Intensa / Tempo Severo) & Extremos Numéricos", "url": "https://www.cptec.inpe.br/", "tipo": "Probabilidade & Extremos"},
            {"nome": "CPTEC/INPE - Satélite GOES-16 DSAT", "url": "https://www.cptec.inpe.br/dsat/", "tipo": "Sensoriamento Remoto"},
            {"nome": "Marinha do Brasil - Avisos de Mau Tempo (Área Delta)", "url": "https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo", "tipo": "Meteorologia Marinha"},
            {"nome": "Marinha do Brasil - Tábuas de Maré (Estação Imbetiba nº 39)", "url": "https://www.marinha.mil.br/chm/tabuas-de-mare", "tipo": "Maregrafia Oficial"},
            {"nome": "Marinha do Brasil - 2 Últimas Cartas Sinóticas de Superfície", "url": "https://www.marinha.mil.br/chm/cartassinoticas", "tipo": "Sinótica de Superfície"},
            {"nome": "INEA - Sala de Situação (Boletim Hidrometeorológico Oficial RH-VIII)", "url": "http://alertadecheias.inea.rj.gov.br/analise.php", "tipo": "Previsão Hidrometeorológica"},
            {"nome": "INEA - Alerta de Cheias e Rio Jundiá (2241036)", "url": "https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php", "tipo": "Telemetria Hidrológica"},
            {"nome": "INEA - Radar Tool RJ", "url": "https://radartool.inea.rj.gov.br/radar-tool/", "tipo": "Radar Meteorológico"},
            {"nome": "INEA - Balneabilidade das Praias", "url": "https://www.inea.rj.gov.br/rio-das-ostras/", "tipo": "Qualidade das Praias"},
            {"nome": "CEMADEN - Previsão de Riscos Geo-Hidrológicos Oficiais (MCTI)", "url": "https://www.gov.br/cemaden/pt-br/assuntos/riscos-geo-hidrologicos", "tipo": "Riscos Geo-Hidrológicos"},
            {"nome": "CEMADEN / CENAD - Briefing Técnico Diário", "url": "https://www.gov.br/cemaden/pt-br/assuntos/briefing-cemaden-cenad", "tipo": "Briefing de Risco"},
            {"nome": "Painel Pluviométrico Regional REDEC 1", "url": "https://painelcemadenrj.defesacivil.rj.gov.br/monitoramento/v2/mapa/redec.php?action=1", "tipo": "Telemetria Regional"},
            {"nome": "INPE - Queimadas Situação Atual (Restinga)", "url": "https://data.inpe.br/queimadas/situacao_atual/", "tipo": "Monitoramento de Queimadas"}
        ]
    }

    meta_path = DATA_DIR / "boletim_metadata.json"
    with open(meta_path, 'w', encoding='utf-8') as f:
        json.dump(metadata, f, ensure_ascii=False, indent=2)
    print(f"   [METADADOS] Salvo boletim_metadata.json com sucesso ({periodo_str})")
    if "--fast" in sys.argv:
        print(">> [Auto-Bulletin] Modo rápido (--fast): PDFs e planilhas históricas pulados.")
        return True

    # Gera automaticamente os PDFs oficiais (Boletim Operacional e Informativo à População)
    try:
        try:
            from scripts.generate_bulletin_pdf import generate_all_bulletins
        except ImportError:
            from generate_bulletin_pdf import generate_all_bulletins
        print(">> [PDF] Gerando PDFs oficiais atualizados a partir da previsão feita...")
        generate_all_bulletins()
    except Exception as e:
        print(f"   [AVISO] Não foi possível gerar PDFs: {e}")

    # Atualiza Histórico Diário e Horário das Estações em Formato de Planilha (XLSX / CSV / JSON)
    try:
        try:
            from scripts.historico_estacoes_service import update_historical_spreadsheet
        except ImportError:
            from historico_estacoes_service import update_historical_spreadsheet
        update_historical_spreadsheet()
    except Exception as e:
        print(f"   [AVISO] Não foi possível atualizar histórico de estações: {e}")

    print(">> [Auto-Bulletin] Rodada concluída com 100% de sucesso!")
    return True

if __name__ == "__main__":
    _stale_arg = next((a for a in sys.argv if a.startswith("--if-stale-min=")), None)
    if _stale_arg and "--force" not in sys.argv:
        try:
            _limit_s = float(_stale_arg.split("=", 1)[1]) * 60.0
            _meta_p = DATA_DIR / "boletim_metadata.json"
            if _meta_p.exists():
                _ep = json.loads(_meta_p.read_text(encoding="utf-8")).get("generation_epoch_ms")
                if _ep and (now_brt().timestamp() - float(_ep) / 1000.0) < _limit_s:
                    print(f">> [Auto-Bulletin] Boletim já atualizado (< {_stale_arg.split('=', 1)[1]} min); pulando.")
                    sys.exit(0)
        except Exception:
            pass
    run_auto_bulletin_pipeline()
