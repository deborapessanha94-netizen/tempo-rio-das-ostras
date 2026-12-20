"""
Módulo de Coleta e Monitoramento da Rede Pluviométrica e Hidrológica de Rio das Ostras
- Weather Underground (6 PWS) — Telemetria decimal em tempo real + início da chuva hoje + picos diários
- INEA Alerta de Cheias (Estação 2241036 / Rio Jundiá)
- CEMADEN Nacional (PCD 18789 Palmital 03) — Conversão UTC -> BRT + início da chuva hoje
"""

import urllib.request
import json
import re
import ssl
from datetime import datetime, timezone, timedelta
from pathlib import Path

try:
    from scripts.heat_indices_service import compute_heat_index_c
except ImportError:
    from heat_indices_service import compute_heat_index_c

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"

BRT = timezone(timedelta(hours=-3))

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
}

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

DEFAULT_WU_KEY = "ff90f212a6984a7390f212a698ea73cc"


def fetch_url_data(url, timeout=12, is_json=False):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as res:
        if res.status == 204:
            return None
        content = res.read()
        if not content:
            return None
        if is_json:
            return json.loads(content.decode('utf-8'))
        try:
            return content.decode('utf-8')
        except UnicodeDecodeError:
            return content.decode('latin1', errors='replace')


def safe_float(val, default=0.0):
    if val is None:
        return default
    try:
        s = str(val).strip().replace(',', '.')
        if s == '' or s == '-' or s == 'null' or s == 'None':
            return default
        return float(s)
    except (ValueError, TypeError):
        return default


def deg_to_cardinal_pt(deg):
    if deg is None:
        return None
    try:
        d = float(deg) % 360.0
    except (ValueError, TypeError):
        return None
    dirs = [
        "N", "NNE", "NE", "ENE",
        "L", "ESE", "SE", "SSE",
        "S", "SSO", "SO", "OSO",
        "O", "ONO", "NO", "NNO"
    ]
    idx = int(round(d / 22.5)) % 16
    return dirs[idx]


def convert_cemaden_utc_to_brt(raw_str):
    """Converte '30/10/26 12:10' (UTC do CEMADEN getJson2) para datetime BRT e string 'YYYY-MM-DD HH:MM:SS'."""
    if not raw_str or not isinstance(raw_str, str):
        return None, "Sem leitura recente"
    s = raw_str.strip()
    for fmt in ("%d/%m/%y %H:%M", "%d/%m/%Y %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            dt_utc = datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)
            dt_brt = dt_utc.astimezone(BRT)
            return dt_brt, dt_brt.strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue
    return None, s


def fetch_cemaden_full_details(cid, now_brt):
    """
    Extrai serie horaria completa de 96h da PCD CEMADEN via MapaInterativoWS (/horario/{cid}/96),
    refinando o inicio e ultimos minutos via grafico_pcds.php.
    """
    today_date = now_brt.date()
    inicio_hhmm = None
    chuva_hoje = None
    windows = {}
    ultima_dt_brt = None

    try:
        ws_url = f"https://mapservices.cemaden.gov.br/MapaInterativoWS/resources/horario/{cid}/96"
        ws_data = fetch_url_data(ws_url, timeout=10, is_json=True)
        if ws_data and "datas" in ws_data and "horarios" in ws_data and "acumulados" in ws_data:
            datas = ws_data["datas"]
            horarios = ws_data["horarios"]
            acumulados = ws_data["acumulados"]
            pts = []
            for d_idx, d_str in enumerate(datas):
                if d_idx >= len(acumulados):
                    continue
                row = acumulados[d_idx]
                for h_idx, h_str in enumerate(horarios):
                    if h_idx >= len(row):
                        continue
                    val = row[h_idx]
                    if val is None:
                        continue
                    try:
                        hr_num = int(str(h_str).lower().replace("h", "").strip())
                        dt_utc = datetime.strptime(d_str.strip(), "%d/%m/%Y").replace(
                            hour=hr_num, minute=0, second=0, tzinfo=timezone.utc
                        )
                        dt_brt = dt_utc.astimezone(BRT)
                        pts.append((dt_utc, dt_brt, max(0.0, float(val))))
                    except Exception:
                        continue
            pts.sort(key=lambda x: x[0])
            if pts:
                last_utc, last_brt, _ = pts[-1]
                now_utc = now_brt.astimezone(timezone.utc)
                ref_utc = last_utc if (now_utc - last_utc).total_seconds() <= 2 * 3600 else now_utc
                ultima_dt_brt = last_brt

                def _sum_hrs(hrs):
                    cutoff = ref_utc - timedelta(hours=hrs)
                    return round(sum(v for t_u, _, v in pts if t_u > cutoff), 1)

                c1 = _sum_hrs(1)
                c4 = max(_sum_hrs(4), c1)
                c6 = max(_sum_hrs(6), c4)
                c12 = max(_sum_hrs(12), c6)
                today_pts = [(t_b, v) for _, t_b, v in pts if t_b.date() == today_date]
                chuva_hoje = round(sum(v for _, v in today_pts), 1)
                first_pos = next((t_b for t_b, v in today_pts if v > 0.0), None)
                if first_pos is not None:
                    inicio_hhmm = first_pos.strftime("%H:%M")

                c24 = max(_sum_hrs(24), chuva_hoje)
                c36 = max(_sum_hrs(36), c24)
                c48 = max(_sum_hrs(48), c36)
                c96 = max(_sum_hrs(96), c48)
                windows = {
                    "chuva_1h": c1,
                    "chuva_4h": c4,
                    "chuva_6h": c6,
                    "chuva_12h": c12,
                    "chuva_24h": c24,
                    "chuva_36h": c36,
                    "chuva_48h": c48,
                    "chuva_96h": c96,
                }
    except Exception:
        pass

    try:
        gp_url = f"https://resources.cemaden.gov.br/graficos/interativo/grafico_pcds.php?idpcd={cid}&uf=RJ"
        html = fetch_url_data(gp_url, timeout=6, is_json=False)
        if html:
            m_times = re.search(r"Grafico\([^[]*\[([^\]]+)\]\s*,\s*'[^']*'\s*,\s*\[([^\]]+)\]", html)
            if m_times:
                raw_ts = re.findall(r"'([^']+)'", m_times.group(1))
                raw_vs = [safe_float(x, 0.0) for x in m_times.group(2).split(",")]
                ten_pts = []
                for t_lbl, v_num in zip(raw_ts, raw_vs):
                    mt = re.match(r"(\d{4}-\d{2}-\d{2})\s+(\d{2})h(\d{2})", t_lbl.strip())
                    if mt:
                        dt_u = datetime.strptime(
                            f"{mt.group(1)} {mt.group(2)}:{mt.group(3)}", "%Y-%m-%d %H:%M"
                        ).replace(tzinfo=timezone.utc)
                        ten_pts.append((dt_u.astimezone(BRT), v_num))
                ten_today = [(t, v) for t, v in ten_pts if t.date() == today_date and v > 0.0]
                if ten_today:
                    first_10m = ten_today[0][0]
                    if inicio_hhmm is None or first_10m.strftime("%H:00") == inicio_hhmm:
                        inicio_hhmm = first_10m.strftime("%H:%M")
    except Exception:
        pass

    return {
        "inicio_chuva_hoje": inicio_hhmm,
        "chuva_hoje": chuva_hoje,
        "windows": windows,
        "ultima_dt_brt": ultima_dt_brt,
    }


def fetch_cemaden_rain_today_details(cid, now_brt):
    det = fetch_cemaden_full_details(cid, now_brt)
    return det.get("inicio_chuva_hoje"), det.get("chuva_hoje")


def get_wu_api_key():
    """Retorna uma chave ativa comprovada da Weather Underground com fallback resiliente"""
    known_keys = [
        "ff90f212a6984a7390f212a698ea73cc",
        "e1f10a1e78da46f5b10a1e78da96f525"
    ]
    test_stations = ["IRIODA16", "IRIODA15", "ICASIM5", "IRIODA17"]
    for k in known_keys:
        for sid in test_stations:
            try:
                test_url = f"https://api.weather.com/v2/pws/observations/current?stationId={sid}&format=json&units=m&numericPrecision=decimal&apiKey={k}"
                data = fetch_url_data(test_url, timeout=5, is_json=True)
                if data and "observations" in data and len(data["observations"]) > 0:
                    return k
            except Exception:
                continue
    return DEFAULT_WU_KEY


def collect_stations_network():
    print(">> [Rede Pluviométrica] Coletando todas as 8 estações em tempo real (precisão decimal)...")
    wu_key = get_wu_api_key()
    now_brt = datetime.now(BRT)
    today_iso = now_brt.strftime("%Y-%m-%d")
    stations = []

    # 1. Weather Underground PWS (6 Estações)
    pws_list = [
        {
            "id": "IRIODA17",
            "nome": "Praia da Tartaruga - IRIODA17",
            "nome_curto": "Praia da Tartaruga",
            "bairro": "Praia da Tartaruga",
            "categoria": "Weather Underground",
            "url": "https://www.wunderground.com/dashboard/pws/IRIODA17",
            "lat": -22.531291,
            "lon": -41.957444,
        },
        {
            "id": "IRIODA16",
            "nome": "Cantagalo - IRIODA16",
            "nome_curto": "Cantagalo",
            "bairro": "Cantagalo",
            "categoria": "Weather Underground",
            "url": "https://www.wunderground.com/dashboard/pws/IRIODA16",
            "lat": -22.440357,
            "lon": -41.953913,
        },
        {
            "id": "IRIODA15",
            "nome": "Rocha Leão / REBIO União (ICMBio) - IRIODA15",
            "nome_curto": "Rocha Leão / REBIO União",
            "bairro": "Rocha Leão / Reserva União",
            "categoria": "Weather Underground",
            "url": "https://www.wunderground.com/dashboard/pws/IRIODA15",
            "lat": -22.426845,
            "lon": -42.020862,
        },
        {
            "id": "ICASIM5",
            "nome": "Barra de São João / Praiamar (Divisa) - ICASIM5",
            "nome_curto": "Barra de São João / Praiamar",
            "bairro": "Praiamar / Divisa Casimiro",
            "categoria": "Weather Underground",
            "url": "https://www.wunderground.com/dashboard/pws/ICASIM5",
            "lat": -22.573707,
            "lon": -41.985545,
        },
        {
            "id": "IRIODA6",
            "nome": "Escola Jacinto (Costazul) - IRIODA6",
            "nome_curto": "Escola Jacinto (Costazul)",
            "bairro": "Costazul",
            "categoria": "Weather Underground",
            "url": "https://www.wunderground.com/dashboard/pws/IRIODA6"
        },
        {
            "id": "IRIODA5",
            "nome": "Parque dos Pássaros (Jardim Mariléa) - IRIODA5",
            "nome_curto": "Parque dos Pássaros (Jd. Mariléa)",
            "bairro": "Jardim Mariléa",
            "categoria": "Weather Underground",
            "url": "https://www.wunderground.com/dashboard/pws/IRIODA5"
        }
    ]

    for p in pws_list:
        pid = p["id"]
        entry = {
            "codigo": pid,
            "nome": p["nome"],
            "nome_curto": p["nome_curto"],
            "bairro": p["bairro"],
            "rede": "PWS Weather Underground",
            "categoria": "pws",
            "url": p["url"],
            "lat": p.get("lat"),
            "lon": p.get("lon"),
            "temp_atual": None,
            "sensacao_atual": None,
            "temp_max_hoje": None,
            "hora_temp_max_hoje": None,
            "temp_min_hoje": None,
            "hora_temp_min_hoje": None,
            "temp_media_hoje": None,
            "sensacao_max_hoje": None,
            "hora_sensacao_max_hoje": None,
            "sensacao_min_hoje": None,
            "hora_sensacao_min_hoje": None,
            "temp_max_24h": None,
            "hora_temp_max_24h": None,
            "temp_min_24h": None,
            "hora_temp_min_24h": None,
            "sensacao_max_24h": None,
            "hora_sensacao_max_24h": None,
            "sensacao_min_24h": None,
            "hora_sensacao_min_24h": None,
            "temp_curva_hoje": [],
            "temp_ultimos_7d": [],
            "ic_max_hoje": None,
            "hora_ic_max_hoje": None,
            "temp_pico_ic_hoje": None,
            "ur_pico_ic_hoje": None,
            "vento_atual": None,
            "rajada_atual": None,
            "vento_dir_graus": None,
            "vento_dir_cardinal": None,
            "vento_max_hoje": None,
            "hora_vento_max_hoje": None,
            "rajada_max_hoje": None,
            "hora_rajada_max_hoje": None,
            "vento_max_24h": None,
            "rajada_max_24h": None,
            "umidade_atual": None,
            "pressao_atual": None,
            "uv_atual": None,
            "radiacao_solar": None,
            "chuva_hoje": 0.0,
            "chuva_taxa_atual": 0.0,
            "inicio_chuva_hoje": None,
            "chuva_1h": 0.0,
            "chuva_4h": 0.0,
            "chuva_6h": 0.0,
            "chuva_12h": 0.0,
            "chuva_24h": 0.0,
            "chuva_36h": 0.0,
            "chuva_48h": 0.0,
            "chuva_96h": 0.0,
            "ultima_leitura": "Offline / Sem dados recentes",
            "online": False
        }

        curr_obs_dt = None
        curr_precip_today = 0.0

        # A) Coleta observação atual com precisão decimal exata
        try:
            curr_url = f"https://api.weather.com/v2/pws/observations/current?stationId={pid}&format=json&units=m&numericPrecision=decimal&apiKey={wu_key}"
            c_data = fetch_url_data(curr_url, timeout=8, is_json=True)
            if c_data and "observations" in c_data and len(c_data["observations"]) > 0:
                obs = c_data["observations"][0]
                m = obs.get("metric", {})
                obs_local_str = obs.get("obsTimeLocal", "")
                if obs_local_str:
                    entry["ultima_leitura"] = obs_local_str
                    try:
                        curr_obs_dt = datetime.strptime(obs_local_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=BRT)
                    except Exception:
                        curr_obs_dt = None

                # Verifica se a leitura é recente (últimas 6 horas)
                is_recent = True
                if curr_obs_dt is not None:
                    age_sec = (now_brt - curr_obs_dt).total_seconds()
                    if age_sec > 6 * 3600:
                        is_recent = False

                if is_recent:
                    entry["online"] = True
                    if obs.get("lat") is not None and obs.get("lon") is not None:
                        entry["lat"] = safe_float(obs.get("lat"), entry.get("lat"))
                        entry["lon"] = safe_float(obs.get("lon"), entry.get("lon"))
                    if m.get("temp") is not None:
                        entry["temp_atual"] = round(safe_float(m.get("temp")), 1)
                    heat_idx = safe_float(m.get("heatIndex")) if m.get("heatIndex") is not None else None
                    wind_chill = safe_float(m.get("windChill")) if m.get("windChill") is not None else None
                    t_val_now = entry.get("temp_atual")
                    sens_calc = None
                    if heat_idx is not None and (t_val_now is None or t_val_now >= 20.0):
                        sens_calc = heat_idx
                    elif wind_chill is not None and (t_val_now is None or t_val_now <= 15.0):
                        sens_calc = wind_chill
                    elif heat_idx is not None:
                        sens_calc = heat_idx
                    elif t_val_now is not None:
                        hum_now_fb = obs.get("humidity")
                        sens_calc = (
                            compute_heat_index_c(t_val_now, hum_now_fb)
                            if t_val_now >= 20.0 and hum_now_fb is not None
                            else t_val_now
                        )
                    if sens_calc is not None:
                        entry["sensacao_atual"] = round(sens_calc, 1)
                    if m.get("windSpeed") is not None:
                        entry["vento_atual"] = round(safe_float(m.get("windSpeed")), 1)
                    if m.get("windGust") is not None:
                        entry["rajada_atual"] = round(safe_float(m.get("windGust")), 1)
                    if obs.get("winddir") is not None:
                        entry["vento_dir_graus"] = int(round(safe_float(obs.get("winddir"))))
                        entry["vento_dir_cardinal"] = deg_to_cardinal_pt(entry["vento_dir_graus"])
                    entry["umidade_atual"] = obs.get("humidity")
                    entry["pressao_atual"] = m.get("pressure")
                    entry["uv_atual"] = round(safe_float(obs.get("uv"), 0.0), 1) if obs.get("uv") is not None else None
                    entry["radiacao_solar"] = round(safe_float(obs.get("solarRadiation"), 0.0), 1) if obs.get("solarRadiation") is not None else None

                    if obs_local_str.startswith(today_iso):
                        curr_precip_today = round(safe_float(m.get("precipTotal"), 0.0), 1)
                        entry["chuva_hoje"] = curr_precip_today
                        entry["chuva_24h"] = curr_precip_today
                    entry["chuva_taxa_atual"] = round(safe_float(m.get("precipRate"), 0.0), 1)
        except Exception:
            pass

        # B) Coleta curva de 5 em 5 minutos do dia atual (all/1day) para início exato da chuva e picos diários
        today_5m_buckets = []
        try:
            day_url = f"https://api.weather.com/v2/pws/observations/all/1day?stationId={pid}&format=json&units=m&numericPrecision=decimal&apiKey={wu_key}"
            d_data = fetch_url_data(day_url, timeout=9, is_json=True)
            if d_data and "observations" in d_data and len(d_data["observations"]) > 0:
                day_obs = sorted(d_data["observations"], key=lambda x: x.get("obsTimeLocal", ""))
                today_records = [o for o in day_obs if o.get("obsTimeLocal", "").startswith(today_iso)]

                # Se current falhou (ex: 204 temporário), usa a última observação ativa do dia como fallback
                if curr_obs_dt is None and today_records:
                    last_rec = today_records[-1]
                    last_rec_str = last_rec.get("obsTimeLocal", "")
                    try:
                        last_rec_dt = datetime.strptime(last_rec_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=BRT)
                        if (now_brt - last_rec_dt).total_seconds() <= 6 * 3600:
                            entry["online"] = True
                            entry["ultima_leitura"] = last_rec_str
                            m_last = last_rec.get("metric", {})
                            t_val = m_last.get("tempAvg") if m_last.get("tempAvg") is not None else m_last.get("temp")
                            if t_val is not None:
                                entry["temp_atual"] = round(safe_float(t_val), 1)
                            h_last = m_last.get("heatindexAvg") if m_last.get("heatindexAvg") is not None else (m_last.get("heatIndex") or m_last.get("windChill"))
                            if h_last is not None:
                                entry["sensacao_atual"] = round(safe_float(h_last), 1)
                            elif entry.get("temp_atual") is not None:
                                hum_fb = last_rec.get("humidityAvg") if last_rec.get("humidityAvg") is not None else last_rec.get("humidity")
                                t_fb = entry["temp_atual"]
                                entry["sensacao_atual"] = (
                                    compute_heat_index_c(t_fb, hum_fb)
                                    if t_fb >= 20.0 and hum_fb is not None
                                    else t_fb
                                )
                            w_val = m_last.get("windspeedAvg") if m_last.get("windspeedAvg") is not None else m_last.get("windSpeed")
                            if w_val is not None:
                                entry["vento_atual"] = round(safe_float(w_val), 1)
                            g_val = m_last.get("windgustHigh") if m_last.get("windgustHigh") is not None else m_last.get("windGust")
                            if g_val is not None:
                                entry["rajada_atual"] = round(safe_float(g_val), 1)
                            p_tot = safe_float(m_last.get("precipTotal"), 0.0)
                            entry["chuva_hoje"] = round(p_tot, 1)
                            entry["chuva_24h"] = round(p_tot, 1)
                            curr_obs_dt = last_rec_dt
                    except Exception:
                        pass
                prev_tot_5m = 0.0
                max_w_val = None
                max_w_hhmm = None
                max_g_val = None
                max_g_hhmm = None
                max_t_val = None
                max_t_hhmm = None
                min_t_val = None
                min_t_hhmm = None
                max_s_val = None
                max_s_hhmm = None
                min_s_val = None
                min_s_hhmm = None
                sum_t_hoje = 0.0
                cnt_t_hoje = 0
                today_temp_by_hr = {}
                max_ic_val = None
                max_ic_hhmm = None
                temp_at_max_ic = None
                ur_at_max_ic = None

                for o in today_records:
                    t_str = o.get("obsTimeLocal", "")
                    m_o = o.get("metric", {})
                    tot_o = safe_float(m_o.get("precipTotal"), 0.0)
                    rate_o = safe_float(m_o.get("precipRate"), 0.0)

                    # Horário em que a chuva iniciou hoje (primeiro registro > 0 desde 00:00)
                    if entry["inicio_chuva_hoje"] is None and (tot_o > 0.0 or rate_o > 0.0):
                        entry["inicio_chuva_hoje"] = t_str[11:16]

                    # Incremento de 5 minutos para acumulados exatos
                    try:
                        dt_o = datetime.strptime(t_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=BRT)
                        inc_5m = max(0.0, tot_o - prev_tot_5m)
                        today_5m_buckets.append((dt_o, inc_5m))
                        prev_tot_5m = max(prev_tot_5m, tot_o)
                    except Exception:
                        pass

                    # Pico de vento sustentado do dia
                    w_hi = safe_float(m_o.get("windspeedHigh"), None)
                    if w_hi is not None and (max_w_val is None or w_hi > max_w_val):
                        max_w_val = round(w_hi, 1)
                        max_w_hhmm = t_str[11:16]

                    # Pico de rajada do dia
                    g_hi = safe_float(m_o.get("windgustHigh"), None)
                    if g_hi is not None and (max_g_val is None or g_hi > max_g_val):
                        max_g_val = round(g_hi, 1)
                        max_g_hhmm = t_str[11:16]

                    # Pico e mínima diária de temperatura + curva horária hoje (00:00 até agora)
                    t5_hi = safe_float(m_o.get("tempHigh") if m_o.get("tempHigh") is not None else (m_o.get("tempAvg") if m_o.get("tempAvg") is not None else m_o.get("temp")), None)
                    if t5_hi is not None and 5.0 <= t5_hi <= 55.0 and (max_t_val is None or t5_hi > max_t_val):
                        max_t_val = round(t5_hi, 1)
                        max_t_hhmm = t_str[11:16]

                    t5_lo = safe_float(m_o.get("tempLow") if m_o.get("tempLow") is not None else (m_o.get("tempAvg") if m_o.get("tempAvg") is not None else m_o.get("temp")), None)
                    if t5_lo is not None and 5.0 <= t5_lo <= 55.0 and (min_t_val is None or t5_lo < min_t_val):
                        min_t_val = round(t5_lo, 1)
                        min_t_hhmm = t_str[11:16]

                    t5_avg_c = safe_float(m_o.get("tempAvg") if m_o.get("tempAvg") is not None else (m_o.get("temp") if m_o.get("temp") is not None else t5_hi), None)
                    if t5_avg_c is not None and 5.0 <= t5_avg_c <= 55.0:
                        sum_t_hoje += t5_avg_c
                        cnt_t_hoje += 1
                        if len(t_str) >= 13:
                            hh_key = t_str[11:13]
                            hr_b = today_temp_by_hr.setdefault(hh_key, {"vals": [], "hi": None, "lo": None})
                            hr_b["vals"].append(t5_avg_c)
                            if t5_hi is not None and 5.0 <= t5_hi <= 55.0:
                                hr_b["hi"] = t5_hi if hr_b["hi"] is None else max(hr_b["hi"], t5_hi)
                            if t5_lo is not None and 5.0 <= t5_lo <= 55.0:
                                hr_b["lo"] = t5_lo if hr_b["lo"] is None else min(hr_b["lo"], t5_lo)

                    t5_pair = safe_float(m_o.get("tempAvg") if m_o.get("tempAvg") is not None else (m_o.get("temp") if m_o.get("temp") is not None else m_o.get("tempHigh")), None)
                    ur5_raw = o.get("humidityAvg") if o.get("humidityAvg") is not None else (o.get("humidity") if o.get("humidity") is not None else o.get("humidityHigh"))
                    ur5_pair = int(round(safe_float(ur5_raw))) if ur5_raw is not None else None
                    if t5_pair is not None and ur5_pair is not None:
                        ic5 = compute_heat_index_c(t5_pair, ur5_pair)
                        if ic5 is not None and (max_ic_val is None or ic5 > max_ic_val):
                            max_ic_val = ic5
                            max_ic_hhmm = t_str[11:16]
                            temp_at_max_ic = round(t5_pair, 1)
                            ur_at_max_ic = ur5_pair

                    # Sensação térmica máxima e mínima do dia (alinhada a heatIndex / windChill da estação)
                    s5_hi_raw = (
                        m_o.get("windchillHigh")
                        if (t5_hi is not None and t5_hi <= 15.0 and m_o.get("windchillHigh") is not None)
                        else (
                            m_o.get("heatindexHigh")
                            if m_o.get("heatindexHigh") is not None
                            else (m_o.get("heatindexAvg") if m_o.get("heatindexAvg") is not None else m_o.get("heatIndex"))
                        )
                    )
                    s5_hi = safe_float(s5_hi_raw, None)
                    if s5_hi is None and t5_hi is not None:
                        s5_hi = compute_heat_index_c(t5_hi, ur5_pair) if (t5_hi >= 20.0 and ur5_pair is not None) else t5_hi
                    if s5_hi is not None and 5.0 <= s5_hi <= 65.0 and (max_s_val is None or s5_hi > max_s_val):
                        max_s_val = round(s5_hi, 1)
                        max_s_hhmm = t_str[11:16]

                    s5_lo_raw = (
                        m_o.get("windchillLow")
                        if (t5_lo is not None and t5_lo <= 15.0 and m_o.get("windchillLow") is not None)
                        else (
                            m_o.get("heatindexLow")
                            if m_o.get("heatindexLow") is not None
                            else (m_o.get("heatindexAvg") if m_o.get("heatindexAvg") is not None else m_o.get("heatIndex"))
                        )
                    )
                    s5_lo = safe_float(s5_lo_raw, None)
                    if s5_lo is None and t5_lo is not None:
                        s5_lo = compute_heat_index_c(t5_lo, ur5_pair) if (t5_lo >= 20.0 and ur5_pair is not None) else t5_lo
                    if s5_lo is not None and 5.0 <= s5_lo <= 65.0 and (min_s_val is None or s5_lo < min_s_val):
                        min_s_val = round(s5_lo, 1)
                        min_s_hhmm = t_str[11:16]

                # Se a observação em tempo real já acumulou mais chuva após o último bloco de 5 min
                if curr_obs_dt is not None and curr_precip_today > prev_tot_5m:
                    today_5m_buckets.append((curr_obs_dt, curr_precip_today - prev_tot_5m))
                    if entry["inicio_chuva_hoje"] is None and curr_precip_today > 0.0:
                        entry["inicio_chuva_hoje"] = curr_obs_dt.strftime("%H:%M")

                if prev_tot_5m > entry["chuva_hoje"]:
                    entry["chuva_hoje"] = round(prev_tot_5m, 1)

                # Reconciliação anti-lacuna de 16s (Ecowitt / EasyWeatherPro):
                # Se o pacote instantâneo current veio 0.0 entre duas lufadas, mas o ciclo ativo
                # de 5 minutos da própria estação registrou vento/rajada, preserva a leitura real do ciclo atual.
                if entry["online"] and today_records:
                    last_5m = today_records[-1]
                    last_5m_str = last_5m.get("obsTimeLocal", "")
                    m_last = last_5m.get("metric", {})
                    is_fresh_5m = True
                    if curr_obs_dt is not None and last_5m_str:
                        try:
                            dt_last_5m = datetime.strptime(last_5m_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=BRT)
                            if abs((curr_obs_dt - dt_last_5m).total_seconds()) > 12 * 60:
                                is_fresh_5m = False
                        except Exception:
                            pass
                    if is_fresh_5m:
                        w_avg_5m = round(safe_float(m_last.get("windspeedAvg"), 0.0), 1)
                        w_hi_5m = round(safe_float(m_last.get("windspeedHigh"), 0.0), 1)
                        g_hi_5m = round(safe_float(m_last.get("windgustHigh"), 0.0), 1)
                        if entry["vento_atual"] is None or entry["vento_atual"] <= 0.0:
                            if w_avg_5m > 0.0:
                                entry["vento_atual"] = w_avg_5m
                            elif w_hi_5m > 0.0:
                                entry["vento_atual"] = w_hi_5m
                        curr_g = entry["rajada_atual"] if entry["rajada_atual"] is not None else 0.0
                        entry["rajada_atual"] = round(max(curr_g, g_hi_5m, entry["vento_atual"] or 0.0), 1)

                if max_w_val is not None:
                    entry["vento_max_hoje"] = max_w_val
                    entry["hora_vento_max_hoje"] = max_w_hhmm
                if max_g_val is not None:
                    entry["rajada_max_hoje"] = max_g_val
                    entry["hora_rajada_max_hoje"] = max_g_hhmm
                if max_t_val is not None:
                    entry["temp_max_hoje"] = max_t_val
                    entry["hora_temp_max_hoje"] = max_t_hhmm
                if min_t_val is not None:
                    entry["temp_min_hoje"] = min_t_val
                    entry["hora_temp_min_hoje"] = min_t_hhmm
                if max_s_val is not None:
                    entry["sensacao_max_hoje"] = max_s_val
                    entry["hora_sensacao_max_hoje"] = max_s_hhmm
                if min_s_val is not None:
                    entry["sensacao_min_hoje"] = min_s_val
                    entry["hora_sensacao_min_hoje"] = min_s_hhmm
                if cnt_t_hoje > 0:
                    entry["temp_media_hoje"] = round(sum_t_hoje / cnt_t_hoje, 1)
                if today_temp_by_hr:
                    curva = []
                    for hh_k in sorted(today_temp_by_hr.keys()):
                        b = today_temp_by_hr[hh_k]
                        avg_h = round(sum(b["vals"]) / len(b["vals"]), 1)
                        curva.append({
                            "hora": f"{hh_k}:00",
                            "temp": avg_h,
                            "temp_max": round(b["hi"], 1) if b["hi"] is not None else avg_h,
                            "temp_min": round(b["lo"], 1) if b["lo"] is not None else avg_h,
                        })
                    entry["temp_curva_hoje"] = curva
                if max_ic_val is not None:
                    entry["ic_max_hoje"] = max_ic_val
                    entry["hora_ic_max_hoje"] = max_ic_hhmm
                    entry["temp_pico_ic_hoje"] = temp_at_max_ic
                    entry["ur_pico_ic_hoje"] = ur_at_max_ic
        except Exception:
            pass

        # Garante consistência com leitura instantânea caso um pico esteja ocorrendo neste exato segundo
        curr_hhmm = curr_obs_dt.strftime("%H:%M") if curr_obs_dt else None
        if entry["temp_atual"] is not None and 5.0 <= entry["temp_atual"] <= 55.0:
            if entry["temp_max_hoje"] is None or entry["temp_atual"] > entry["temp_max_hoje"]:
                entry["temp_max_hoje"] = entry["temp_atual"]
                entry["hora_temp_max_hoje"] = curr_hhmm
            if entry["temp_min_hoje"] is None or entry["temp_atual"] < entry["temp_min_hoje"]:
                entry["temp_min_hoje"] = entry["temp_atual"]
                entry["hora_temp_min_hoje"] = curr_hhmm
        if entry["sensacao_atual"] is not None and 5.0 <= entry["sensacao_atual"] <= 65.0:
            if entry["sensacao_max_hoje"] is None or entry["sensacao_atual"] > entry["sensacao_max_hoje"]:
                entry["sensacao_max_hoje"] = entry["sensacao_atual"]
                entry["hora_sensacao_max_hoje"] = curr_hhmm
            if entry["sensacao_min_hoje"] is None or entry["sensacao_atual"] < entry["sensacao_min_hoje"]:
                entry["sensacao_min_hoje"] = entry["sensacao_atual"]
                entry["hora_sensacao_min_hoje"] = curr_hhmm
        if entry["temp_atual"] is not None and entry["umidade_atual"] is not None:
            curr_ic_now = compute_heat_index_c(entry["temp_atual"], entry["umidade_atual"])
            if curr_ic_now is not None and (entry["ic_max_hoje"] is None or curr_ic_now > entry["ic_max_hoje"]):
                entry["ic_max_hoje"] = curr_ic_now
                entry["hora_ic_max_hoje"] = curr_hhmm
                entry["temp_pico_ic_hoje"] = entry["temp_atual"]
                entry["ur_pico_ic_hoje"] = int(round(float(entry["umidade_atual"])))
        if entry["vento_atual"] is not None:
            if entry["vento_max_hoje"] is None or entry["vento_atual"] > entry["vento_max_hoje"]:
                entry["vento_max_hoje"] = entry["vento_atual"]
                entry["hora_vento_max_hoje"] = curr_hhmm
        if entry["rajada_atual"] is not None:
            if entry["rajada_max_hoje"] is None or entry["rajada_atual"] > entry["rajada_max_hoje"]:
                entry["rajada_max_hoje"] = entry["rajada_atual"]
                entry["hora_rajada_max_hoje"] = curr_hhmm

        # C) Coleta histórico horário de 7 dias (combinando dias anteriores + malha de 5 min de hoje)
        try:
            hist_url = f"https://api.weather.com/v2/pws/observations/hourly/7day?stationId={pid}&format=json&units=m&numericPrecision=decimal&apiKey={wu_key}"
            h_data = fetch_url_data(hist_url, timeout=10, is_json=True)
            if h_data and "observations" in h_data and len(h_data["observations"]) > 0:
                hourly = h_data["observations"]
                sorted_obs = sorted(hourly, key=lambda x: x.get("obsTimeLocal", ""))
                prior_buckets = []
                today_hourly_buckets = []
                prev_day = None
                prev_val = 0.0
                for o in sorted_obs:
                    t_str = o.get("obsTimeLocal", "")
                    if not t_str:
                        continue
                    try:
                        dt = datetime.strptime(t_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=BRT)
                    except Exception:
                        continue
                    day_str = dt.strftime("%Y-%m-%d")
                    tot = safe_float(o.get("metric", {}).get("precipTotal"), 0.0)
                    if prev_day != day_str:
                        inc = max(0.0, tot)
                        prev_val = max(0.0, tot)
                        prev_day = day_str
                    else:
                        inc = max(0.0, tot - prev_val)
                        prev_val = max(prev_val, tot)
                    if day_str < today_iso:
                        prior_buckets.append((dt, inc))
                    elif day_str == today_iso:
                        today_hourly_buckets.append((dt, inc))

                combined_buckets = prior_buckets + (today_5m_buckets if today_5m_buckets else today_hourly_buckets)
                ref_now = curr_obs_dt if curr_obs_dt is not None else now_brt

                if combined_buckets:
                    def acc_hours(hrs):
                        cutoff = ref_now - timedelta(hours=hrs)
                        return round(sum(val for t, val in combined_buckets if t > cutoff), 1)

                    h1 = acc_hours(1)
                    h4 = acc_hours(4)
                    h6 = acc_hours(6)
                    h12 = acc_hours(12)
                    h24 = max(acc_hours(24), entry["chuva_hoje"])
                    h36 = max(acc_hours(36), h24)
                    h48 = max(acc_hours(48), h36)
                    h96 = max(acc_hours(96), h48)

                    entry["chuva_1h"] = h1
                    entry["chuva_4h"] = max(h4, h1)
                    entry["chuva_6h"] = max(h6, entry["chuva_4h"])
                    entry["chuva_12h"] = max(h12, entry["chuva_6h"])
                    entry["chuva_24h"] = round(h24, 1)
                    entry["chuva_36h"] = round(h36, 1)
                    entry["chuva_48h"] = round(h48, 1)
                    entry["chuva_96h"] = round(h96, 1)

                # Extremos de 24h (mantém compatibilidade com exportações e tabela)
                try:
                    cutoff_24h = ref_now - timedelta(hours=24)
                    obs_24h = []
                    for o in sorted_obs:
                        ts_o = o.get("obsTimeLocal", "")
                        if ts_o:
                            dt_o = datetime.strptime(ts_o, "%Y-%m-%d %H:%M:%S").replace(tzinfo=BRT)
                            if dt_o >= cutoff_24h:
                                obs_24h.append(o)
                    if obs_24h:
                        v_vals = [safe_float(o.get("metric", {}).get("windspeedHigh"), None) for o in obs_24h if o.get("metric", {}).get("windspeedHigh") is not None]
                        g_vals = [safe_float(o.get("metric", {}).get("windgustHigh"), None) for o in obs_24h if o.get("metric", {}).get("windgustHigh") is not None]
                        if v_vals:
                            entry["vento_max_24h"] = round(max(v_vals), 1)
                        if g_vals:
                            entry["rajada_max_24h"] = round(max(g_vals), 1)

                        t24_max, t24_max_lbl = None, None
                        t24_min, t24_min_lbl = None, None
                        s24_max, s24_max_lbl = None, None
                        s24_min, s24_min_lbl = None, None
                        for o in obs_24h:
                            ts_o = o.get("obsTimeLocal", "")
                            m_o = o.get("metric", {}) or {}
                            d_o = ts_o[:10]
                            hh_o = ts_o[11:16] if len(ts_o) >= 16 else "--:--"
                            lbl_o = hh_o if d_o == today_iso else f"{d_o[8:10]}/{d_o[5:7]} {hh_o}"
                            t_hi_o = safe_float(m_o.get("tempHigh") if m_o.get("tempHigh") is not None else m_o.get("tempAvg"), None)
                            t_lo_o = safe_float(m_o.get("tempLow") if m_o.get("tempLow") is not None else m_o.get("tempAvg"), None)
                            s_hi_o = safe_float(
                                m_o.get("windchillHigh") if (t_hi_o is not None and t_hi_o <= 15.0 and m_o.get("windchillHigh") is not None)
                                else (m_o.get("heatindexHigh") if m_o.get("heatindexHigh") is not None else m_o.get("heatindexAvg")),
                                None,
                            )
                            s_lo_o = safe_float(
                                m_o.get("windchillLow") if (t_lo_o is not None and t_lo_o <= 15.0 and m_o.get("windchillLow") is not None)
                                else (m_o.get("heatindexLow") if m_o.get("heatindexLow") is not None else m_o.get("heatindexAvg")),
                                None,
                            )
                            if t_hi_o is not None and 5.0 <= t_hi_o <= 55.0 and (t24_max is None or t_hi_o > t24_max):
                                t24_max = round(t_hi_o, 1)
                                t24_max_lbl = lbl_o
                            if t_lo_o is not None and 5.0 <= t_lo_o <= 55.0 and (t24_min is None or t_lo_o < t24_min):
                                t24_min = round(t_lo_o, 1)
                                t24_min_lbl = lbl_o
                            if s_hi_o is not None and 5.0 <= s_hi_o <= 65.0 and (s24_max is None or s_hi_o > s24_max):
                                s24_max = round(s_hi_o, 1)
                                s24_max_lbl = lbl_o
                            if s_lo_o is not None and 5.0 <= s_lo_o <= 65.0 and (s24_min is None or s_lo_o < s24_min):
                                s24_min = round(s_lo_o, 1)
                                s24_min_lbl = lbl_o
                        if t24_max is not None:
                            entry["temp_max_24h"] = t24_max
                            entry["hora_temp_max_24h"] = t24_max_lbl
                        if t24_min is not None:
                            entry["temp_min_24h"] = t24_min
                            entry["hora_temp_min_24h"] = t24_min_lbl
                        if s24_max is not None:
                            entry["sensacao_max_24h"] = s24_max
                            entry["hora_sensacao_max_24h"] = s24_max_lbl
                        if s24_min is not None:
                            entry["sensacao_min_24h"] = s24_min
                            entry["hora_sensacao_min_24h"] = s24_min_lbl

                    # Histórico térmico dos últimos 7 dias (temperatura e sensação máx/mín + horários por dia)
                    by_day_temp = {}
                    for o in sorted_obs:
                        ts_o = o.get("obsTimeLocal", "")
                        if len(ts_o) < 16:
                            continue
                        d_o = ts_o[:10]
                        hh_o = ts_o[11:16]
                        m_o = o.get("metric", {}) or {}
                        t_hi_o = safe_float(m_o.get("tempHigh") if m_o.get("tempHigh") is not None else m_o.get("tempAvg"), None)
                        t_lo_o = safe_float(m_o.get("tempLow") if m_o.get("tempLow") is not None else m_o.get("tempAvg"), None)
                        s_hi_o = safe_float(
                            m_o.get("windchillHigh") if (t_hi_o is not None and t_hi_o <= 15.0 and m_o.get("windchillHigh") is not None)
                            else (m_o.get("heatindexHigh") if m_o.get("heatindexHigh") is not None else m_o.get("heatindexAvg")),
                            None,
                        )
                        s_lo_o = safe_float(
                            m_o.get("windchillLow") if (t_lo_o is not None and t_lo_o <= 15.0 and m_o.get("windchillLow") is not None)
                            else (m_o.get("heatindexLow") if m_o.get("heatindexLow") is not None else m_o.get("heatindexAvg")),
                            None,
                        )
                        rec_d = by_day_temp.setdefault(
                            d_o,
                            {"max": None, "h_max": None, "min": None, "h_min": None, "s_max": None, "h_smax": None, "s_min": None, "h_smin": None},
                        )
                        if t_hi_o is not None and 5.0 <= t_hi_o <= 55.0 and (rec_d["max"] is None or t_hi_o > rec_d["max"]):
                            rec_d["max"] = round(t_hi_o, 1)
                            rec_d["h_max"] = hh_o
                        if t_lo_o is not None and 5.0 <= t_lo_o <= 55.0 and (rec_d["min"] is None or t_lo_o < rec_d["min"]):
                            rec_d["min"] = round(t_lo_o, 1)
                            rec_d["h_min"] = hh_o
                        if s_hi_o is not None and 5.0 <= s_hi_o <= 65.0 and (rec_d["s_max"] is None or s_hi_o > rec_d["s_max"]):
                            rec_d["s_max"] = round(s_hi_o, 1)
                            rec_d["h_smax"] = hh_o
                        if s_lo_o is not None and 5.0 <= s_lo_o <= 65.0 and (rec_d["s_min"] is None or s_lo_o < rec_d["s_min"]):
                            rec_d["s_min"] = round(s_lo_o, 1)
                            rec_d["h_smin"] = hh_o

                    if entry["temp_max_hoje"] is not None or entry["temp_min_hoje"] is not None:
                        rec_td = by_day_temp.setdefault(
                            today_iso,
                            {"max": None, "h_max": None, "min": None, "h_min": None, "s_max": None, "h_smax": None, "s_min": None, "h_smin": None},
                        )
                        if entry["temp_max_hoje"] is not None:
                            rec_td["max"] = entry["temp_max_hoje"]
                            rec_td["h_max"] = entry["hora_temp_max_hoje"] or rec_td["h_max"] or "--:--"
                        if entry["temp_min_hoje"] is not None:
                            rec_td["min"] = entry["temp_min_hoje"]
                            rec_td["h_min"] = entry["hora_temp_min_hoje"] or rec_td["h_min"] or "--:--"
                        if entry["sensacao_max_hoje"] is not None:
                            rec_td["s_max"] = entry["sensacao_max_hoje"]
                            rec_td["h_smax"] = entry["hora_sensacao_max_hoje"] or rec_td["h_smax"] or "--:--"
                        if entry["sensacao_min_hoje"] is not None:
                            rec_td["s_min"] = entry["sensacao_min_hoje"]
                            rec_td["h_smin"] = entry["hora_sensacao_min_hoje"] or rec_td["h_smin"] or "--:--"

                    hist_7d_list = []
                    for d_iso_k in sorted(by_day_temp.keys(), reverse=True)[:7]:
                        rd = by_day_temp[d_iso_k]
                        if rd["max"] is not None and rd["min"] is not None:
                            hist_7d_list.append({
                                "data_iso": d_iso_k,
                                "data_br": f"{d_iso_k[8:10]}/{d_iso_k[5:7]}",
                                "temp_max": rd["max"],
                                "hora_max": rd["h_max"] or "--:--",
                                "temp_min": rd["min"],
                                "hora_min": rd["h_min"] or "--:--",
                                "sensacao_max": rd["s_max"],
                                "hora_sens_max": rd["h_smax"] or "--:--",
                                "sensacao_min": rd["s_min"],
                                "hora_sens_min": rd["h_smin"] or "--:--",
                            })
                    entry["temp_ultimos_7d"] = hist_7d_list
                except Exception:
                    pass
        except Exception:
            pass

        if entry["temp_max_hoje"] is not None:
            if entry["temp_max_24h"] is None or entry["temp_max_hoje"] >= entry["temp_max_24h"]:
                entry["temp_max_24h"] = entry["temp_max_hoje"]
                entry["hora_temp_max_24h"] = entry["hora_temp_max_hoje"]
        if entry["temp_min_hoje"] is not None:
            if entry["temp_min_24h"] is None or entry["temp_min_hoje"] <= entry["temp_min_24h"]:
                entry["temp_min_24h"] = entry["temp_min_hoje"]
                entry["hora_temp_min_24h"] = entry["hora_temp_min_hoje"]
        if entry["sensacao_max_hoje"] is not None:
            if entry["sensacao_max_24h"] is None or entry["sensacao_max_hoje"] >= entry["sensacao_max_24h"]:
                entry["sensacao_max_24h"] = entry["sensacao_max_hoje"]
                entry["hora_sensacao_max_24h"] = entry["hora_sensacao_max_hoje"]
        if entry["sensacao_min_hoje"] is not None:
            if entry["sensacao_min_24h"] is None or entry["sensacao_min_hoje"] <= entry["sensacao_min_24h"]:
                entry["sensacao_min_24h"] = entry["sensacao_min_hoje"]
                entry["hora_sensacao_min_24h"] = entry["hora_sensacao_min_hoje"]
        if not entry["temp_ultimos_7d"] and entry["temp_max_hoje"] is not None and entry["temp_min_hoje"] is not None:
            entry["temp_ultimos_7d"] = [{
                "data_iso": today_iso,
                "data_br": f"{today_iso[8:10]}/{today_iso[5:7]}",
                "temp_max": entry["temp_max_hoje"],
                "hora_max": entry["hora_temp_max_hoje"] or "--:--",
                "temp_min": entry["temp_min_hoje"],
                "hora_min": entry["hora_temp_min_hoje"] or "--:--",
                "sensacao_max": entry["sensacao_max_hoje"],
                "hora_sens_max": entry["hora_sensacao_max_hoje"] or "--:--",
                "sensacao_min": entry["sensacao_min_hoje"],
                "hora_sens_min": entry["hora_sensacao_min_hoje"] or "--:--",
            }]
        if entry["vento_max_hoje"] is not None:
            if entry["vento_max_24h"] is None or entry["vento_max_hoje"] > entry["vento_max_24h"]:
                entry["vento_max_24h"] = entry["vento_max_hoje"]
        if entry["rajada_max_hoje"] is not None:
            if entry["rajada_max_24h"] is None or entry["rajada_max_hoje"] > entry["rajada_max_24h"]:
                entry["rajada_max_24h"] = entry["rajada_max_hoje"]

        stations.append(entry)

    # 2. Estação Hidrológica e Cota do Rio (INEA)
    inea_entry = {
        "codigo": "INEA 2241036",
        "nome": "INEA Rio Jundiá (Cantagalo / Rio das Ostras) - 2241036",
        "nome_curto": "Rio Jundiá (Cantagalo)",
        "bairro": "Cantagalo / Sede Municipal",
        "rede": "INEA Alerta de Cheias",
        "categoria": "inea",
        "tipo": "hidrologica",
        "tipo_label": "Nível do Rio (Telemetria Fluvial)",
        "url": "https://alertadecheias.com.br/#/stations-info?station=2241036",
        "url_portal": "https://alertadecheias.com.br",
        "temp_atual": None,
        "sensacao_atual": None,
        "vento_atual": None,
        "rajada_atual": None,
        "vento_max_hoje": None,
        "rajada_max_hoje": None,
        "vento_max_24h": None,
        "rajada_max_24h": None,
        "umidade_atual": None,
        "chuva_1h": 0.0,
        "chuva_4h": 0.0,
        "chuva_6h": 0.0,
        "chuva_12h": 0.0,
        "chuva_24h": 0.0,
        "chuva_36h": 0.0,
        "chuva_48h": 0.0,
        "chuva_96h": 0.0,
        "nivel_rio": "1.39 m",
        "cota_transbordo": "2.84 m",
        "cota_atencao": "1.99 m",
        "cota_alerta": "2.27 m",
        "alerta_maximo_pct": 49.0,
        "status_rio": "VIGILÂNCIA",
        "tendencia_rio": "Estável",
        "ultima_leitura": "Hoje",
        "online": True
    }

    try:
        try:
            from scripts.jundia_telemetry import fetch_jundia_realtime
        except ImportError:
            from jundia_telemetry import fetch_jundia_realtime

        j_live = fetch_jundia_realtime(DATA_DIR, save_10d=True)
        if j_live:
            inea_entry["url"] = "https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html"
            inea_entry["url_portal"] = "https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php"
            inea_entry["nivel_rio"] = f"{j_live['nivel_dot']} m"
            inea_entry["cota_transbordo"] = "2.84 m"
            inea_entry["alerta_maximo_pct"] = float(j_live["pct_calha"])
            inea_entry["status_rio"] = j_live["status_upper"]
            inea_entry["tendencia_rio"] = j_live["tendencia"]
            inea_entry["ultima_leitura"] = j_live["ultima_leitura"]
            inea_entry["chuva_hoje"] = j_live.get("chuva_hoje")
            inea_entry["inicio_chuva_hoje"] = j_live.get("inicio_chuva_hoje")
            inea_entry["chuva_1h"] = None
            inea_entry["chuva_4h"] = None
            inea_entry["chuva_6h"] = None
            inea_entry["chuva_12h"] = None
            inea_entry["chuva_24h"] = None
            inea_entry["chuva_36h"] = None
            inea_entry["chuva_48h"] = None
            inea_entry["chuva_96h"] = None
            inea_entry["chuva_pluvio_1h"] = j_live.get("chuva_1h", 0.0)
            inea_entry["chuva_pluvio_4h"] = j_live.get("chuva_4h", 0.0)
            inea_entry["chuva_pluvio_24h"] = j_live.get("chuva_24h", 0.0)
            inea_entry["chuva_pluvio_96h"] = j_live.get("chuva_96h", 0.0)
            inea_entry["chuva_pluvio_30d"] = j_live.get("chuva_30d", 0.0)
            if j_live.get("historico_recente"):
                inea_entry["historico_recente"] = j_live["historico_recente"]
    except Exception as e:
        print(f"   [AVISO] Erro ao consultar API alertadecheias.com.br: {e}")

    if inea_entry.get("ultima_leitura") == "Hoje":
        try:
            prev_acum = DATA_DIR / "acumulados_estacoes.json"
            if prev_acum.exists():
                prev_data = json.loads(prev_acum.read_text(encoding="utf-8"))
                prev_j = prev_data.get("estacao_rio_jundia")
                if not prev_j:
                    for st in prev_data.get("estacoes", []) or []:
                        if st.get("codigo") == inea_entry.get("codigo"):
                            prev_j = st
                            break
                if isinstance(prev_j, dict) and prev_j.get("nivel_rio") and prev_j.get("ultima_leitura") != "Hoje":
                    inea_entry.update(prev_j)
                    print(f"   [JUNDIA] Preservado dado anterior ({prev_j.get('nivel_rio')}, {prev_j.get('ultima_leitura')})")
        except Exception as prev_e:
            print(f"   [AVISO] Nao foi possivel preservar jundia anterior: {prev_e}")

    stations.append(inea_entry)

    # 3. PCD Pluviométrica Oficial (CEMADEN Palmital 03 / divisa Rio das Ostras) — sem inventar vento/temperatura
    cemaden_targets = [
        {
            "id": "18789",
            "nome": "Palmital 03 (PCD 18789)",
            "nome_curto": "Palmital 03",
            "bairro": "Palmital / Casimiro-Ostras",
            "url": "https://resources.cemaden.gov.br/graficos/interativo/grafico_CEMADEN.php?idpcd=18789&uf=RJ"
        }
    ]

    try:
        c_url = "https://resources.cemaden.gov.br/graficos/interativo/getJson2.php?uf=RJ"
        c_json = fetch_url_data(c_url, timeout=12, is_json=True)
    except Exception as e:
        print(f"   [AVISO] Erro ao carregar CEMADEN getJson2: {e}")
        c_json = []

    for ct in cemaden_targets:
        cid = ct["id"]
        c_entry = {
            "codigo": f"PCD {cid}",
            "nome": ct["nome"],
            "nome_curto": ct["nome_curto"],
            "bairro": ct["bairro"],
            "rede": "CEMADEN Nacional",
            "categoria": "cemaden",
            "url": ct["url"],
            "url_portal": "https://mapainterativo.cemaden.gov.br/",
            "temp_atual": None,
            "sensacao_atual": None,
            "vento_atual": None,
            "rajada_atual": None,
            "vento_max_hoje": None,
            "rajada_max_hoje": None,
            "vento_max_24h": None,
            "rajada_max_24h": None,
            "umidade_atual": None,
            "chuva_hoje": 0.0,
            "inicio_chuva_hoje": None,
            "chuva_1h": 0.0,
            "chuva_4h": 0.0,
            "chuva_6h": 0.0,
            "chuva_12h": 0.0,
            "chuva_24h": 0.0,
            "chuva_36h": 0.0,
            "chuva_48h": 0.0,
            "chuva_96h": 0.0,
            "ultima_leitura": "Sem leitura recente",
            "online": False
        }

        matched = next((s for s in c_json if str(s.get("idestacao")) == cid), None) if c_json else None
        dt_cem_brt = None
        if matched:
            acc1 = safe_float(matched.get("acc1hr"), 0.0)
            acc3 = safe_float(matched.get("acc3hr"), 0.0)
            acc6 = safe_float(matched.get("acc6hr"), 0.0)
            acc12 = safe_float(matched.get("acc12hr"), 0.0)
            acc24 = safe_float(matched.get("acc24hr"), 0.0)
            acc48 = safe_float(matched.get("acc48hr"), 0.0)
            acc96 = safe_float(matched.get("acc96hr"), 0.0)
            c_entry["chuva_1h"] = round(acc1, 1)
            c_entry["chuva_4h"] = round(acc3, 1)
            c_entry["chuva_6h"] = round(acc6 if acc6 > 0 else acc3, 1)
            c_entry["chuva_12h"] = round(acc12, 1)
            c_entry["chuva_24h"] = round(acc24, 1)
            c_entry["chuva_36h"] = round(acc24, 1)
            c_entry["chuva_48h"] = round(max(acc24, acc48), 1)
            c_entry["chuva_96h"] = round(max(c_entry["chuva_48h"], acc96), 1)

            dt_cem_brt, fmt_cem_brt = convert_cemaden_utc_to_brt(matched.get("datahoraUltimovalor", ""))
            c_entry["ultima_leitura"] = fmt_cem_brt
            if dt_cem_brt is not None:
                c_entry["online"] = (now_brt - dt_cem_brt).total_seconds() <= 12 * 3600
            else:
                c_entry["online"] = str(matched.get("acc24hr", "-")).strip() != "-"

        cem_det = fetch_cemaden_full_details(cid, now_brt)
        if cem_det.get("inicio_chuva_hoje") is not None:
            c_entry["inicio_chuva_hoje"] = cem_det["inicio_chuva_hoje"]
        if cem_det.get("chuva_hoje") is not None:
            c_entry["chuva_hoje"] = cem_det["chuva_hoje"]

        ws_win = cem_det.get("windows") or {}
        if ws_win:
            for wk in ("chuva_1h", "chuva_4h", "chuva_6h", "chuva_12h", "chuva_24h", "chuva_36h", "chuva_48h", "chuva_96h"):
                if wk in ws_win and ws_win[wk] is not None:
                    c_entry[wk] = ws_win[wk]
            ws_dt = cem_det.get("ultima_dt_brt")
            if ws_dt is not None and (dt_cem_brt is None or ws_dt > dt_cem_brt):
                c_entry["ultima_leitura"] = ws_dt.strftime("%Y-%m-%d %H:%M:%S")
                c_entry["online"] = (now_brt - ws_dt).total_seconds() <= 12 * 3600

        if c_entry["chuva_hoje"] is not None and c_entry["chuva_hoje"] > c_entry["chuva_24h"]:
            c_entry["chuva_24h"] = c_entry["chuva_hoje"]
            c_entry["chuva_36h"] = max(c_entry["chuva_36h"], c_entry["chuva_hoje"])
            c_entry["chuva_48h"] = max(c_entry["chuva_48h"], c_entry["chuva_hoje"])
            c_entry["chuva_96h"] = max(c_entry["chuva_96h"], c_entry["chuva_hoje"])

        stations.append(c_entry)

    # Separa as 7 estações pluviométricas e ordena: maior chuva primeiro; se empatadas, online primeiro
    pluviometric_stations = [s for s in stations if s.get("categoria") != "inea"]
    pluviometric_stations.sort(
        key=lambda s: (
            safe_float(s.get("chuva_24h", 0.0)),
            1 if s.get("online") else 0,
            safe_float(s.get("chuva_96h", 0.0)),
            safe_float(s.get("chuva_1h", 0.0))
        ),
        reverse=True
    )
    for idx, s in enumerate(pluviometric_stations, start=1):
        s["ranking"] = idx
        s["tipo"] = "pluviometrica"
        s["tipo_label"] = "Acumulado de Chuva"

    inea_entry["ranking"] = None
    inea_entry["tipo"] = "hidrologica"
    inea_entry["tipo_label"] = "Nível do Rio"

    all_stations = pluviometric_stations + [inea_entry]

    # Métricas agregadas municipais (calculadas apenas sobre as 7 estações pluviométricas)
    val_24h = [s["chuva_24h"] for s in pluviometric_stations if s.get("chuva_24h") is not None]
    media_24h = round(sum(val_24h) / len(val_24h), 1) if val_24h else 0.0
    max_val_24h = max(val_24h, default=0.0)
    if max_val_24h > 0.0:
        max_st = next((s for s in pluviometric_stations if s.get("chuva_24h") == max_val_24h), pluviometric_stations[0])
        maior_nome = max_st.get("nome_curto", "")
    else:
        max_st = None
        maior_nome = "Sem registro de chuva" 

    # UV Tempo Real de Referência Municipal (Estação IRIODA17 - Praia da Tartaruga)
    irioda17_st = next((s for s in stations if s.get("codigo") == "IRIODA17"), None)
    uv_irioda17 = irioda17_st.get("uv_atual") if irioda17_st and irioda17_st.get("uv_atual") is not None else 0.0
    solar_irioda17 = irioda17_st.get("radiacao_solar") if irioda17_st and irioda17_st.get("radiacao_solar") is not None else 0.0

    dataset = {
        "atualizacao": now_brt.strftime("%Y-%m-%d %H:%M:%S"),
        "total_estacoes": len(all_stations),
        "total_pluviometricas": len(pluviometric_stations),
        "total_hidrologicas": 1,
        "estacao_rio_jundia": inea_entry,
        "estacoes_pluviometricas": pluviometric_stations,
        "uv_tempo_real": {
            "estacao_referencia": "IRIODA17",
            "nome_estacao": "Praia da Tartaruga (Weather Underground)",
            "url_estacao": "https://www.wunderground.com/dashboard/pws/IRIODA17",
            "uv": uv_irioda17,
            "radiacao_solar": solar_irioda17,
            "hora_leitura": irioda17_st.get("ultima_leitura") if irioda17_st else now_brt.strftime("%Y-%m-%d %H:%M:%S")
        },
        "resumo": {
            "media_chuva_24h": media_24h,
            "maior_acumulado_24h": max_st.get("chuva_24h", 0.0) if max_st else 0.0,
            "maior_estacao_nome": maior_nome,
            "rio_jundia_cota": inea_entry.get("nivel_rio", "1.39 m"),
            "rio_jundia_status": inea_entry.get("status_rio", "VIGILÂNCIA"),
            "rio_jundia_pct": inea_entry.get("alerta_maximo_pct", 49.0),
            "rio_jundia_tendencia": inea_entry.get("tendencia_rio", "Estável"),
            "uv_atual": uv_irioda17
        },
        "portais_oficiais": {
            "cemaden_mapa": "https://mapainterativo.cemaden.gov.br/",
            "alerta_cheias_portal": "https://alertadecheias.com.br"
        },
        "estacoes": all_stations
    }

    # Salva dataset consolidado em data/acumulados_estacoes.json
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with open(DATA_DIR / "acumulados_estacoes.json", "w", encoding="utf-8") as f:
        json.dump(dataset, f, ensure_ascii=False, indent=2)

    print(f">> [SUCESSO] {len(stations)} estações consolidadas em data/acumulados_estacoes.json!")
    return dataset


if __name__ == "__main__":
    ds = collect_stations_network()
    print("Resumo:", ds["resumo"])
    for s in ds["estacoes"]:
        print(
            f"[{s['categoria'].upper()}] {s['nome']} -> 24h: {s['chuva_24h']} mm | "
            f"Hoje: {s.get('chuva_hoje')} mm (Início: {s.get('inicio_chuva_hoje')}) | "
            f"Temp: {s.get('temp_atual')}°C (Mín: {s.get('temp_min_hoje')}@{s.get('hora_temp_min_hoje')} / Máx: {s.get('temp_max_hoje')}@{s.get('hora_temp_max_hoje')}, Sens: {s.get('sensacao_atual')}°C) | Vento: {s.get('vento_atual')} km/h (Raj: {s.get('rajada_atual')}) | "
            f"MaxDia: V={s.get('vento_max_hoje')} ({s.get('hora_vento_max_hoje')}) / R={s.get('rajada_max_hoje')} ({s.get('hora_rajada_max_hoje')}) | "
            f"Leitura: {s.get('ultima_leitura')} | Online: {s['online']}"
        )
