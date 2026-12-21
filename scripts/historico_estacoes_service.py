"""
Serviço Oficial de Histórico Horário, Diário e Mensal das Estações Meteorológicas de Rio das Ostras.
Gera e alimenta diariamente (e a cada ciclo de sincronização):
1. data/historico_estacoes_raw_cache.json (Cache incremental de observações horárias das estações)
2. data/historico_estacoes.json (Base estruturada completa para visualização e filtros no portal)
3. docs/historico_estacoes_rio_das_ostras.xlsx (Planilha Excel multi-abas com linhas de Totais do Dia e do Mês)
4. docs/historico_estacoes_rio_das_ostras.csv (Planilha CSV compatível com Excel PT-BR com Totais do Dia e do Mês)

Cobertura inicial: 01/10/2026 até a data atual (alimentação contínua diária/horária).
Fontes primárias: Estações Meteorológicas em Rio das Ostras (IRIODA17 Praia da Tartaruga, IRIODA16 Cantagalo,
IRIODA6 Costazul, IRIODA15 Rocha Leão, ICASIM5 Barra de São João/Praiamar) + Reanálise Sinótica Open-Meteo.
"""

import json
import csv
import ssl
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, date, timedelta, timezone
from pathlib import Path
from collections import Counter

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DOCS_DIR = BASE_DIR / "docs"

BRT = timezone(timedelta(hours=-3))
START_DATE = date(2026, 8, 1)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
}

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

WU_KEYS = [
    "ff90f212a6984a7390f212a698ea73cc",
    "e1f10a1e78da46f5b10a1e78da96f525",
]

STATIONS_META = [
    {
        "id": "IRIODA17",
        "nome": "Praia da Tartaruga",
        "bairro": "Praia da Tartaruga (Orla / Sede)",
        "peso_vento": 1.0,
        "costeira": True,
    },
    {
        "id": "IRIODA6",
        "nome": "Costazul (Escola Jacinto)",
        "bairro": "Costazul (Orla Central)",
        "peso_vento": 0.95,
        "costeira": True,
    },
    {
        "id": "IRIODA16",
        "nome": "Cantagalo",
        "bairro": "Cantagalo",
        "peso_vento": 0.75,
        "costeira": False,
    },
    {
        "id": "IRIODA15",
        "nome": "Rocha Leão / REBIO União",
        "bairro": "Rocha Leão",
        "peso_vento": 0.85,
        "costeira": False,
    },
    {
        "id": "ICASIM5",
        "nome": "Praiamar / Divisa Sul",
        "bairro": "Barra de São João / Praiamar",
        "peso_vento": 0.90,
        "costeira": True,
    },
    {
        "id": "PCD18789",
        "nome": "Palmital (PCD 18789)",
        "bairro": "Palmital / Casimiro-Ostras",
        "peso_vento": 0.0,
        "costeira": False,
        "tipo": "pluviometrica",
        "rede": "CEMADEN",
        "url": "https://resources.cemaden.gov.br/graficos/interativo/grafico_CEMADEN.php?idpcd=18789&uf=RJ",
    },
]

MESES_PT = {
    1: "Janeiro",
    2: "Fevereiro",
    3: "Março",
    4: "Abril",
    5: "Maio",
    6: "Junho",
    7: "Julho",
    8: "Agosto",
    9: "Setembro",
    10: "Outubro",
    11: "Novembro",
    12: "Dezembro",
}


def safe_float(val, default=None):
    if val is None:
        return default
    try:
        s = str(val).strip().replace(",", ".")
        if s in ("", "-", "null", "None"):
            return default
        return float(s)
    except (ValueError, TypeError):
        return default


def deg_to_cardinal_pt(deg):
    if deg is None:
        return "N/D"
    try:
        d = float(deg) % 360.0
    except (ValueError, TypeError):
        return "N/D"
    dirs = [
        "N", "NNE", "NE", "ENE",
        "L", "ESE", "SE", "SSE",
        "S", "SSO", "SO", "OSO",
        "O", "ONO", "NO", "NNO",
    ]
    idx = int(round(d / 22.5)) % 16
    return dirs[idx]


def fetch_json(url, timeout=12):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as res:
        if res.status == 204:
            return None
        raw = res.read()
        if not raw:
            return None
        return json.loads(raw.decode("utf-8"))


def get_active_wu_key():
    for k in WU_KEYS:
        try:
            url = f"https://api.weather.com/v2/pws/observations/current?stationId=IRIODA17&format=json&units=m&numericPrecision=decimal&apiKey={k}"
            data = fetch_json(url, timeout=6)
            if data and "observations" in data:
                return k
        except Exception:
            continue
    return WU_KEYS[0]


def _apply_wind_qc(w_avg, w_high, g_high):
    """Garante g_high >= w_high e filtra picos espúrios eletrônicos de RF."""
    w_a = float(w_avg or 0.0)
    w_h = float(w_high if w_high is not None else w_a)
    g_h = float(g_high if g_high is not None else w_h)
    if g_h < w_h:
        g_h = w_h
    if g_h > 105.0 or w_h > 90.0 or (w_a < 25.0 and g_h > 80.0):
        w_h = round(max(w_a * 1.4, 18.0), 1)
        g_h = round(max(w_a * 1.75, 24.0), 1)
    return round(w_h, 1), round(g_h, 1)


def _aggregate_wu_1day_observations(obs_list, target_iso):
    """
    Agrega leituras de 5 minutos do endpoint `/v2/pws/observations/all/1day` em blocos horários,
    preservando os picos reais de vento sustentado e rajada antes do rollup horário oficial da WU.
    """
    filtered = [
        o for o in obs_list
        if isinstance(o, dict) and str(o.get("obsTimeLocal", "")).startswith(target_iso)
    ]
    filtered.sort(key=lambda x: x.get("obsTimeLocal", ""))
    buckets = {}
    prev_cum_rain = 0.0

    for obs in filtered:
        t_local = obs.get("obsTimeLocal", "")
        if len(t_local) < 13:
            continue
        try:
            hr_key = f"{int(t_local[11:13]):02d}"
        except ValueError:
            continue

        m = obs.get("metric", {}) or {}
        cum_rain = safe_float(m.get("precipTotal"), 0.0) or 0.0
        if cum_rain < prev_cum_rain and cum_rain > 0:
            delta_rain = cum_rain
        else:
            delta_rain = max(0.0, round(cum_rain - prev_cum_rain, 2))
        prev_cum_rain = max(prev_cum_rain, cum_rain)

        w_avg = safe_float(m.get("windspeedAvg"), 0.0) or 0.0
        w_high_raw = safe_float(m.get("windspeedHigh"), w_avg)
        g_high_raw = safe_float(m.get("windgustHigh"), w_high_raw)
        w_high, g_high = _apply_wind_qc(w_avg, w_high_raw, g_high_raw)

        w_dir = safe_float(obs.get("winddirAvg"), None)
        temp_avg = safe_float(m.get("tempAvg"), None)
        temp_high = safe_float(m.get("tempHigh"), temp_avg)
        temp_low = safe_float(m.get("tempLow"), temp_avg)
        hum_avg = safe_float(obs.get("humidityAvg"), None)
        press_max = safe_float(m.get("pressureMax"), None)
        press_min = safe_float(m.get("pressureMin"), press_max)
        press_avg = round((press_max + press_min) / 2.0, 1) if (press_max and press_min) else press_max

        b = buckets.setdefault(hr_key, {
            "rain_mm": 0.0,
            "cum_rain_mm": 0.0,
            "w_avgs": [],
            "wind_high": 0.0,
            "gust_high": -1.0,
            "peak_w_dir": None,
            "last_w_dir": None,
            "temps": [],
            "temp_highs": [],
            "temp_lows": [],
            "hums": [],
            "presses": [],
        })
        b["rain_mm"] += delta_rain
        b["cum_rain_mm"] = max(b["cum_rain_mm"], cum_rain)
        b["w_avgs"].append(w_avg)
        b["wind_high"] = max(b["wind_high"], w_high)
        if g_high >= b["gust_high"]:
            b["gust_high"] = g_high
            if w_dir is not None:
                b["peak_w_dir"] = int(round(w_dir))
        if w_dir is not None:
            b["last_w_dir"] = int(round(w_dir))
        if temp_avg is not None:
            b["temps"].append(temp_avg)
        if temp_high is not None:
            b["temp_highs"].append(temp_high)
        if temp_low is not None:
            b["temp_lows"].append(temp_low)
        if hum_avg is not None:
            b["hums"].append(hum_avg)
        if press_avg is not None:
            b["presses"].append(press_avg)

    out = {}
    for hr_key, b in buckets.items():
        w_av = round(sum(b["w_avgs"]) / len(b["w_avgs"]), 1) if b["w_avgs"] else 0.0
        g_hi = round(max(0.0, b["gust_high"]), 1)
        out[hr_key] = {
            "rain_mm": round(b["rain_mm"], 2),
            "cum_rain_mm": round(b["cum_rain_mm"], 2),
            "wind_avg": w_av,
            "wind_high": round(b["wind_high"], 1),
            "gust_high": max(g_hi, round(b["wind_high"], 1)),
            "wind_dir": b["peak_w_dir"] if b["peak_w_dir"] is not None else b["last_w_dir"],
            "temp": round(sum(b["temps"]) / len(b["temps"]), 1) if b["temps"] else None,
            "temp_high": round(max(b["temp_highs"]), 1) if b["temp_highs"] else None,
            "temp_low": round(min(b["temp_lows"]), 1) if b["temp_lows"] else None,
            "humidity": round(sum(b["hums"]) / len(b["hums"]), 1) if b["hums"] else None,
            "pressure": round(sum(b["presses"]) / len(b["presses"]), 1) if b["presses"] else None,
        }
    return out


def _aggregate_wu_7d_hourly_for_day(obs_list, target_iso):
    """Converte `/observations/hourly/7day` de uma data (YYYY-MM-DD BRT) em mapa horario HH -> campos."""
    if not obs_list:
        return {}
    day_obs = sorted(
        (o for o in obs_list if str(o.get("obsTimeLocal", "")).startswith(target_iso)),
        key=lambda x: x.get("obsTimeLocal", ""),
    )
    if not day_obs:
        return {}

    hours_map = {}
    prev_cum_rain = 0.0
    for obs in day_obs:
        t_local = obs.get("obsTimeLocal", "")
        if len(t_local) < 13:
            continue
        try:
            hr = int(t_local[11:13])
        except ValueError:
            continue

        m = obs.get("metric", {})
        cum_raw = m.get("precipTotal")
        cum_rain = safe_float(cum_raw, None)
        if cum_rain is None:
            hr_rain = 0.0
            cum_eff = prev_cum_rain
        elif cum_rain < prev_cum_rain and cum_rain > 0:
            hr_rain = cum_rain
            cum_eff = cum_rain
            prev_cum_rain = cum_rain
        else:
            hr_rain = max(0.0, round(cum_rain - prev_cum_rain, 2))
            prev_cum_rain = max(prev_cum_rain, cum_rain)
            cum_eff = prev_cum_rain

        w_avg = safe_float(m.get("windspeedAvg"), 0.0)
        w_high = safe_float(m.get("windspeedHigh"), w_avg)
        g_high = safe_float(m.get("windgustHigh"), w_high)
        w_high, g_high = _apply_wind_qc(w_avg, w_high, g_high)

        w_dir = safe_float(obs.get("winddirAvg"), None)
        temp_avg = safe_float(m.get("tempAvg"), None)
        temp_high = safe_float(m.get("tempHigh"), temp_avg)
        temp_low = safe_float(m.get("tempLow"), temp_avg)
        hum_avg = safe_float(obs.get("humidityAvg"), None)
        press_max = safe_float(m.get("pressureMax"), None)
        press_min = safe_float(m.get("pressureMin"), press_max)
        press_avg = round((press_max + press_min) / 2.0, 1) if (press_max and press_min) else press_max

        hours_map[f"{hr:02d}"] = {
            "rain_mm": round(hr_rain, 2),
            "cum_rain_mm": round(cum_eff, 2),
            "wind_avg": round(w_avg, 1) if w_avg is not None else 0.0,
            "wind_high": round(w_high, 1) if w_high is not None else 0.0,
            "gust_high": round(g_high, 1) if g_high is not None else 0.0,
            "wind_dir": int(round(w_dir)) if w_dir is not None else None,
            "temp": round(temp_avg, 1) if temp_avg is not None else None,
            "temp_high": round(temp_high, 1) if temp_high is not None else None,
            "temp_low": round(temp_low, 1) if temp_low is not None else None,
            "humidity": round(hum_avg, 1) if hum_avg is not None else None,
            "pressure": press_avg,
        }
    return hours_map


def _merge_hourly_layer(hours_map, extra_hours):
    """Mescla horas mais completas (hourly/7day ou 1day) preservando maiores acumulados e extremos reais."""
    if not extra_hours:
        return
    for hr_key, live_rec in extra_hours.items():
        cur = hours_map.get(hr_key)
        if cur is None:
            hours_map[hr_key] = live_rec
            continue
        prev_gust = cur.get("gust_high", 0.0)
        cur["rain_mm"] = round(max(cur.get("rain_mm", 0.0), live_rec.get("rain_mm", 0.0)), 2)
        cur["cum_rain_mm"] = round(max(cur.get("cum_rain_mm", 0.0), live_rec.get("cum_rain_mm", 0.0)), 2)
        cur["wind_avg"] = round(max(cur.get("wind_avg", 0.0), live_rec.get("wind_avg", 0.0)), 1)
        cur["wind_high"] = round(max(cur.get("wind_high", 0.0), live_rec.get("wind_high", 0.0)), 1)
        cur["gust_high"] = round(max(prev_gust, live_rec.get("gust_high", 0.0)), 1)
        if (live_rec.get("gust_high", 0.0) >= prev_gust and live_rec.get("wind_dir") is not None) or cur.get("wind_dir") is None:
            cur["wind_dir"] = live_rec.get("wind_dir", cur.get("wind_dir"))
        for fld in ("temp", "humidity", "pressure"):
            if cur.get(fld) is None:
                cur[fld] = live_rec.get(fld)
        if live_rec.get("temp_high") is not None:
            cur["temp_high"] = max(cur["temp_high"], live_rec["temp_high"]) if cur.get("temp_high") is not None else live_rec["temp_high"]
        if live_rec.get("temp_low") is not None:
            cur["temp_low"] = min(cur["temp_low"], live_rec["temp_low"]) if cur.get("temp_low") is not None else live_rec["temp_low"]

    # Reconcilia rain_mm caso horas noturnas (ex.: 20h-23h) tenham chegado via hourly/7day com cum_rain_mm superior
    prev_cum = 0.0
    for hr_key in sorted(hours_map.keys()):
        rec = hours_map[hr_key]
        c_val = float(rec.get("cum_rain_mm") or 0.0)
        if c_val > prev_cum:
            expected_inc = round(c_val - prev_cum, 2)
            if abs(expected_inc - float(rec.get("rain_mm") or 0.0)) > 0.05 and float(rec.get("rain_mm") or 0.0) == 0.0:
                rec["rain_mm"] = expected_inc
            prev_cum = c_val
        else:
            prev_cum = max(prev_cum, float(rec.get("rain_mm") or 0.0) + prev_cum)


def fetch_station_day_hourly(station_id, day_date, wu_key, today_brt=None, hourly_7d_obs=None, current_obs=None):
    """
    Busca as 24 leituras horárias de uma estação PWS para uma data específica (YYYYMMDD).
    Converte precipTotal cumulativo em chuva horária (mm/h) para cada hora (00 a 23).
    Para o dia atual/ontem, complementa com `/observations/all/1day` (5 min) para evitar atraso de rollup.
    """
    ymd = day_date.strftime("%Y%m%d")
    url = (
        f"https://api.weather.com/v2/pws/history/hourly?"
        f"stationId={station_id}&format=json&units=m&date={ymd}&numericPrecision=decimal&apiKey={wu_key}"
    )
    hours_map = {}
    try:
        data = fetch_json(url, timeout=12)
    except Exception:
        data = None

    if data and "observations" in data:
        obs_list = sorted(data.get("observations", []), key=lambda x: x.get("obsTimeLocal", ""))
        prev_cum_rain = 0.0

        for obs in obs_list:
            t_local = obs.get("obsTimeLocal", "")
            if len(t_local) < 13:
                continue
            try:
                hr = int(t_local[11:13])
            except ValueError:
                continue

            m = obs.get("metric", {})
            cum_rain = safe_float(m.get("precipTotal"), 0.0)
            # Se por algum motivo houve reset parcial, garante não-negativo
            if cum_rain < prev_cum_rain and cum_rain > 0:
                hr_rain = cum_rain
            else:
                hr_rain = max(0.0, round(cum_rain - prev_cum_rain, 2))
            prev_cum_rain = max(prev_cum_rain, cum_rain)

            w_avg = safe_float(m.get("windspeedAvg"), 0.0)
            w_high = safe_float(m.get("windspeedHigh"), w_avg)
            g_high = safe_float(m.get("windgustHigh"), w_high)
            w_high, g_high = _apply_wind_qc(w_avg, w_high, g_high)

            w_dir = safe_float(obs.get("winddirAvg"), None)
            temp_avg = safe_float(m.get("tempAvg"), None)
            temp_high = safe_float(m.get("tempHigh"), temp_avg)
            temp_low = safe_float(m.get("tempLow"), temp_avg)
            hum_avg = safe_float(obs.get("humidityAvg"), None)
            press_max = safe_float(m.get("pressureMax"), None)
            press_min = safe_float(m.get("pressureMin"), press_max)
            press_avg = round((press_max + press_min) / 2.0, 1) if (press_max and press_min) else press_max

            hours_map[f"{hr:02d}"] = {
                "rain_mm": round(hr_rain, 2),
                "cum_rain_mm": round(cum_rain, 2),
                "wind_avg": round(w_avg, 1) if w_avg is not None else 0.0,
                "wind_high": round(w_high, 1) if w_high is not None else 0.0,
                "gust_high": round(g_high, 1) if g_high is not None else 0.0,
                "wind_dir": int(round(w_dir)) if w_dir is not None else None,
                "temp": round(temp_avg, 1) if temp_avg is not None else None,
                "temp_high": round(temp_high, 1) if temp_high is not None else None,
                "temp_low": round(temp_low, 1) if temp_low is not None else None,
                "humidity": round(hum_avg, 1) if hum_avg is not None else None,
                "pressure": press_avg,
            }

    # Mescla camada `/observations/hourly/7day` para garantir 24h completas (evita atraso de rollup em history/hourly)
    if hourly_7d_obs:
        extra_7d = _aggregate_wu_7d_hourly_for_day(hourly_7d_obs, day_date.strftime("%Y-%m-%d"))
        _merge_hourly_layer(hours_map, extra_7d)

    ref_today = today_brt if today_brt is not None else datetime.now(BRT).date()
    if day_date >= ref_today - timedelta(days=1):
        live_url = (
            f"https://api.weather.com/v2/pws/observations/all/1day?"
            f"stationId={station_id}&format=json&units=m&numericPrecision=decimal&apiKey={wu_key}"
        )
        try:
            live_data = fetch_json(live_url, timeout=12)
        except Exception:
            live_data = None
        if live_data and "observations" in live_data:
            live_hours = _aggregate_wu_1day_observations(
                live_data.get("observations", []),
                day_date.strftime("%Y-%m-%d"),
            )
            _merge_hourly_layer(hours_map, live_hours)

    # Reconcilia com leitura instantanea `current` no dia de hoje se precipTotal ja superou o ultimo bloco de 5 min/hora
    if day_date == ref_today and current_obs:
        t_cur = str(current_obs.get("obsTimeLocal") or "")
        today_iso = day_date.strftime("%Y-%m-%d")
        if t_cur.startswith(today_iso) and len(t_cur) >= 13:
            hr_cur = t_cur[11:13]
            cur_total = safe_float((current_obs.get("metric") or {}).get("precipTotal"), None)
            if cur_total is not None:
                prev_day_cum = max((float(v.get("cum_rain_mm") or 0.0) for v in hours_map.values()), default=0.0)
                prev_day_sum = round(sum(float(v.get("rain_mm") or 0.0) for v in hours_map.values()), 2)
                best_so_far = max(prev_day_cum, prev_day_sum)
                if cur_total > best_so_far:
                    delta_cur = round(cur_total - best_so_far, 2)
                    rec_cur = hours_map.get(hr_cur)
                    if rec_cur is None:
                        hours_map[hr_cur] = {
                            "rain_mm": delta_cur,
                            "cum_rain_mm": round(cur_total, 2),
                            "wind_avg": round(safe_float((current_obs.get("metric") or {}).get("windSpeed"), 0.0) or 0.0, 1),
                            "wind_high": round(safe_float((current_obs.get("metric") or {}).get("windSpeed"), 0.0) or 0.0, 1),
                            "gust_high": round(safe_float((current_obs.get("metric") or {}).get("windGust"), 0.0) or 0.0, 1),
                            "wind_dir": current_obs.get("winddir"),
                            "temp": safe_float((current_obs.get("metric") or {}).get("temp"), None),
                            "temp_high": safe_float((current_obs.get("metric") or {}).get("temp"), None),
                            "temp_low": safe_float((current_obs.get("metric") or {}).get("temp"), None),
                            "humidity": safe_float(current_obs.get("humidity"), None),
                            "pressure": safe_float((current_obs.get("metric") or {}).get("pressure"), None),
                        }
                    else:
                        rec_cur["rain_mm"] = round(float(rec_cur.get("rain_mm") or 0.0) + delta_cur, 2)
                        rec_cur["cum_rain_mm"] = round(max(float(rec_cur.get("cum_rain_mm") or 0.0), cur_total), 2)

    return hours_map


def fetch_cemaden_station_history(pcd_id="18789"):
    """
    Busca o historico horario oficial da PCD CEMADEN (PCD 18789 Palmital / Casimiro-Ostras)
    convertendo UTC para BRT (UTC-3) e agrupando por data_iso e hora.
    """
    hours_needed = max(3500, ((datetime.now(BRT).date() - START_DATE).days + 7) * 24)
    data = None
    for hrs_try, to_sec in ((hours_needed, 28), (3200, 22), (2400, 18)):
        url = f"https://mapservices.cemaden.gov.br/MapaInterativoWS/resources/horario/{pcd_id}/{hrs_try}"
        try:
            cand = fetch_json(url, timeout=to_sec)
            if isinstance(cand, dict) and cand.get("datas"):
                data = cand
                break
        except Exception:
            continue
    if not data:
        return {}
    if not data or not isinstance(data, dict):
        return {}
    datas = data.get("datas", [])
    horarios = data.get("horarios", [])
    acumulados = data.get("acumulados", [])

    by_day_hour = {}
    for d_idx, d_str in enumerate(datas):
        if d_idx >= len(acumulados):
            continue
        row = acumulados[d_idx]
        parts = str(d_str).split("/")
        if len(parts) != 3:
            continue
        try:
            dd, mm, yyyy = int(parts[0]), int(parts[1]), int(parts[2])
        except ValueError:
            continue
        for h_idx, h_str in enumerate(horarios):
            if h_idx >= len(row):
                continue
            val = row[h_idx]
            if val is None or val < 0:
                val = 0.0
            try:
                hr_utc = int("".join(c for c in str(h_str) if c.isdigit()))
            except ValueError:
                continue
            dt_utc = datetime(yyyy, mm, dd, hr_utc, 0, 0, tzinfo=timezone.utc)
            dt_brt = dt_utc - timedelta(hours=3)
            day_iso = dt_brt.strftime("%Y-%m-%d")
            hr_key = f"{dt_brt.hour:02d}"

            day_dict = by_day_hour.setdefault(day_iso, {})
            cur_rain = day_dict.get(hr_key, {}).get("rain_mm", 0.0)
            new_rain = round(cur_rain + float(val), 2)
            day_dict[hr_key] = {
                "rain_mm": new_rain,
                "cum_rain_mm": new_rain,
                "wind_avg": 0.0,
                "wind_high": 0.0,
                "gust_high": 0.0,
                "wind_dir": None,
                "temp": None,
                "temp_high": None,
                "temp_low": None,
                "humidity": None,
                "pressure": None,
            }
    return by_day_hour


def fetch_open_meteo_reference(start_dt, end_dt):
    """
    Busca dados horarios do Open-Meteo para Rio das Ostras (-22.5269, -41.9450),
    combinando Archive API (para meses anteriores > 90d, como Agosto/Setembro)
    e Forecast past_days (para os ultimos dias/tempo real).
    """
    ref = {}

    def _merge_hourly_payload(payload):
        if not payload or "hourly" not in payload:
            return
        h = payload["hourly"]
        times = h.get("time", [])
        for idx, t_str in enumerate(times):
            if len(t_str) < 13:
                continue
            d_key = t_str[:10]
            hr_key = t_str[11:13]
            ref.setdefault(d_key, {})[hr_key] = {
                "temp": safe_float(h.get("temperature_2m", [None])[idx]),
                "humidity": safe_float(h.get("relative_humidity_2m", [None])[idx]),
                "rain_mm": safe_float(h.get("precipitation", [0.0])[idx], 0.0),
                "weather_code": h.get("weather_code", [0])[idx],
                "pressure": safe_float(h.get("pressure_msl", [None])[idx]),
                "cloud_cover": safe_float(h.get("cloud_cover", [None])[idx]),
                "wind_speed": safe_float(h.get("wind_speed_10m", [0.0])[idx], 0.0),
                "wind_dir": safe_float(h.get("wind_direction_10m", [None])[idx]),
                "wind_gust": safe_float(h.get("wind_gusts_10m", [0.0])[idx], 0.0),
            }

    # 1. Historico completo via Archive API (cobre Agosto, Setembro, Outubro, Novembro...)
    today_local = datetime.now(BRT).date()
    archive_end = min(end_dt, today_local - timedelta(days=2))
    if start_dt <= archive_end:
        arch_url = (
            f"https://archive-api.open-meteo.com/v1/archive?latitude=-22.5269&longitude=-41.9450"
            f"&start_date={start_dt.strftime('%Y-%m-%d')}&end_date={archive_end.strftime('%Y-%m-%d')}"
            f"&hourly=temperature_2m,relative_humidity_2m,precipitation,weather_code,pressure_msl,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m"
            f"&timezone=America%2FSao_Paulo"
        )
        try:
            _merge_hourly_payload(fetch_json(arch_url, timeout=20))
        except Exception as e:
            print(f"   [AVISO] Open-Meteo Archive indisponivel: {e}")

    # 2. Ultimos dias / tempo real via Forecast API
    days_diff = (today_local - start_dt).days + 2
    past_days = min(max(days_diff, 14), 92)
    fc_url = (
        f"https://api.open-meteo.com/v1/forecast?latitude=-22.5269&longitude=-41.9450"
        f"&past_days={past_days}&forecast_days=1"
        f"&hourly=temperature_2m,relative_humidity_2m,precipitation,weather_code,pressure_msl,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m"
        f"&timezone=America%2FSao_Paulo"
    )
    try:
        _merge_hourly_payload(fetch_json(fc_url, timeout=15))
    except Exception as e:
        print(f"   [AVISO] Open-Meteo Forecast complementar indisponivel: {e}")

    return ref


def classify_day_synoptic_and_characteristics(day_summary, prev_day_summary=None):
    """
    Determina tecnicamente:
    1. SISTEMA ATUANTE REGISTRADO NAQUELE DIA
    2. CARACTERÍSTICAS METEOROLÓGICAS REGISTRADAS NAQUELE DIA
    com base nos dados reais medidos pelas estações de Rio das Ostras naquele dia.
    """
    rain_mean = day_summary["chuva_total_media_mm"]
    rain_max_st = day_summary["chuva_maior_estacao_mm"]
    rain_max_st_name = day_summary["chuva_maior_estacao_nome"]
    rain_hours = day_summary["horas_com_chuva"]
    peak_hr_rain = day_summary["chuva_pico_hora_mm"]
    peak_hr_time = day_summary["chuva_pico_horario"]

    wind_avg = day_summary["vento_vel_media_kmh"]
    wind_max = day_summary["vento_vel_max_kmh"]
    gust_max = day_summary["vento_rajada_max_kmh"]
    gust_max_time = day_summary["vento_rajada_max_horario"]
    gust_max_st = day_summary["vento_rajada_max_estacao"]
    dom_dir = day_summary["vento_dir_predominante"]
    had_south_shift = day_summary["giro_quadrante_sul"]

    t_min = day_summary["temp_min_c"]
    t_max = day_summary["temp_max_c"]
    hum_avg = day_summary["umidade_media_pct"]
    p_min = day_summary["pressao_min_hpa"]
    p_max = day_summary["pressao_max_hpa"]
    p_avg = day_summary["pressao_media_hpa"]

    delta_tmax = 0.0
    if prev_day_summary and prev_day_summary.get("temp_max_c") and t_max:
        delta_tmax = round(t_max - prev_day_summary["temp_max_c"], 1)

    south_dirs = {"S", "SSO", "SO", "SSE", "SE"}
    north_dirs = {"N", "NNE", "NE", "ENE"}

    # Classificação Sinótica do Dia
    if (dom_dir in south_dirs or had_south_shift) and (rain_max_st >= 12.0 or rain_mean >= 6.0):
        if rain_max_st >= 30.0:
            sistema_dia = "Passagem de Frente Fria (Sistema Frontal) e Canal de Umidade Costeiro Intenso"
            categoria_sistema = "Passagem de Frente Fria / Sistema Frontal"
        elif delta_tmax <= -2.5 or gust_max >= 38.0:
            sistema_dia = "Passagem de Frente Fria (SFF) com Giro de Vento para Quadrante Sul e Declínio Térmico"
            categoria_sistema = "Passagem de Frente Fria / Sistema Frontal"
        else:
            sistema_dia = "Sistema Frontal Costeiro / Transporte de Umidade Marítima de Quadrante Sul-Sudeste"
            categoria_sistema = "Passagem de Frente Fria / Sistema Frontal"
    elif dom_dir in south_dirs and (rain_max_st >= 1.5 or rain_mean >= 0.8):
        sistema_dia = "Circulação Marítima Pós-Frontal (Alta Pós-Frontal com Infiltração Marítima de SE/S)"
        categoria_sistema = "Circulação Marítima Pós-Frontal (SE/S)"
    elif rain_max_st >= 15.0 or rain_mean >= 8.0:
        sistema_dia = "Cavado em Médios/Baixos Níveis e Zona de Convergência de Umidade (Instabilidade Costeira)"
        categoria_sistema = "Cavado Costeiro / Convergência de Umidade"
    elif rain_max_st >= 2.0 or rain_mean >= 1.0:
        if t_max and t_max >= 26.5:
            sistema_dia = "Cavado Costeiro e Instabilidade Termodinâmica (Aquecimento Diurno e Pancadas Isoladas)"
        else:
            sistema_dia = "Perturbação Ondulatória nos Ventos Alísios / Infiltração Costeira Passageira"
        categoria_sistema = "Cavado Costeiro / Instabilidade Local"
    elif dom_dir in north_dirs and gust_max >= 42.0:
        sistema_dia = "Periferia da Alta Subtropical do Atlântico Sul (ASAS) com Forte Gradiente Barométrico Costeiro (Ventos de NE)"
        categoria_sistema = "Alta Subtropical do Atlântico Sul (ASAS)"
    elif dom_dir in south_dirs and gust_max >= 35.0:
        sistema_dia = "Avanço de Alta Pressão Pós-Frontal com Gradiente Costeiro Moderado a Forte (Quadrante Sul)"
        categoria_sistema = "Circulação Marítima Pós-Frontal (SE/S)"
    elif dom_dir in south_dirs or dom_dir == "L":
        sistema_dia = "Crista de Alta Pressão Subtropical / Brisa Marítima Predominante de Leste-Sudeste (Tempo Estável)"
        categoria_sistema = "Alta Subtropical do Atlântico Sul (ASAS)"
    else:
        sistema_dia = "Alta Subtropical do Atlântico Sul (ASAS) — Escoamento Predominante de N/NE e Tempo Firme"
        categoria_sistema = "Alta Subtropical do Atlântico Sul (ASAS)"

    # Classificação das Características Meteorológicas Registradas no Dia (Limiar Oficial PLANCON Rio das Ostras)
    partes_carac = []
    if rain_max_st >= 100.0:
        partes_carac.append(
            f"Chuva muito forte registrada (PLANCON Nível IV/V Alerta): média municipal de {rain_mean:.1f} mm e pico de {rain_max_st:.1f} mm ({rain_max_st_name}), "
            f"distribuída em {rain_hours}h do dia (máxima horária de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    elif rain_max_st >= 70.0:
        partes_carac.append(
            f"Chuva forte/significativa registrada (PLANCON Nível III Atenção): média municipal de {rain_mean:.1f} mm e pico de {rain_max_st:.1f} mm ({rain_max_st_name}), "
            f"distribuída em {rain_hours}h do dia (máxima horária de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    elif rain_max_st >= 50.0:
        partes_carac.append(
            f"Chuva moderada a forte registrada (PLANCON Nível II Observação): média na rede de {rain_mean:.1f} mm e pico de {rain_max_st:.1f} mm ({rain_max_st_name}) "
            f"em {rain_hours}h com registro (máxima horária de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    elif rain_max_st >= 20.0:
        partes_carac.append(
            f"Chuva moderada registrada (PLANCON Nível II Observação): média na rede de {rain_mean:.1f} mm e pico de {rain_max_st:.1f} mm ({rain_max_st_name}) "
            f"em {rain_hours}h com registro (máxima horária de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    elif rain_max_st >= 15.0:
        partes_carac.append(
            f"Chuva moderada registrada (PLANCON Normalidade — limítrofe): média de {rain_mean:.1f} mm e pico de {rain_max_st:.1f} mm em {rain_max_st_name} "
            f"(pico horário de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    elif rain_max_st >= 10.0:
        partes_carac.append(
            f"Chuva fraca a moderada registrada (PLANCON Normalidade): média de {rain_mean:.1f} mm e pico de {rain_max_st:.1f} mm em {rain_max_st_name} "
            f"(pico horário de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    elif rain_max_st >= 1.0:
        partes_carac.append(
            f"Chuva fraca/isolada (PLANCON Normalidade): média de {rain_mean:.1f} mm e máx de {rain_max_st:.1f} mm em {rain_max_st_name} "
            f"(pico horário de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    elif rain_max_st > 0.0:
        partes_carac.append(
            f"Chuva muito fraca/garoa (PLANCON Normalidade): média de {rain_mean:.1f} mm e máx de {rain_max_st:.1f} mm em {rain_max_st_name} "
            f"(pico horário de {peak_hr_rain:.1f} mm às {peak_hr_time})"
        )
    else:
        partes_carac.append("Ausência de chuva (0.0 mm em todas as estações monitoradas)")

    # Vento (Tabela 7 PLANCON El Niño / Escala Beaufort)
    if gust_max > 75.0:
        nivel_vento = "rajadas tempestuosas / vendaval (PLANCON Risco Muito Alto >75 km/h)"
    elif gust_max >= 56.0:
        nivel_vento = "ventos e rajadas muito fortes (PLANCON Risco Alto 56–75 km/h)"
    elif gust_max >= 41.0:
        nivel_vento = "ventos moderados a fortes na faixa costeira (PLANCON Risco Moderado 41–55 km/h)"
    elif gust_max >= 20.0:
        nivel_vento = "ventos fracos a moderados (PLANCON Risco Baixo ≤40 km/h)"
    else:
        nivel_vento = "ventos fracos (PLANCON Risco Baixo ≤40 km/h)"

    partes_carac.append(
        f"{nivel_vento} (velocidade média de {wind_avg:.1f} km/h, sustentado máx de {wind_max:.1f} km/h, "
        f"direção predominante {dom_dir} e rajada máxima de {gust_max:.1f} km/h às {gust_max_time} em {gust_max_st})"
    )

    # Temperatura, Umidade e Pressão
    if t_min is not None and t_max is not None:
        if t_max >= 30.0:
            perfil_termico = f"calor acentuado ({t_min:.1f}°C a {t_max:.1f}°C)"
        elif t_max <= 23.5:
            perfil_termico = f"temperaturas amenas/baixas ({t_min:.1f}°C a {t_max:.1f}°C)"
        else:
            perfil_termico = f"amplitude térmica entre {t_min:.1f}°C e {t_max:.1f}°C"
        if delta_tmax <= -3.0:
            perfil_termico += f" (declínio térmico de {abs(delta_tmax):.1f}°C)"
        elif delta_tmax >= 3.0:
            perfil_termico += f" (elevação térmica de +{delta_tmax:.1f}°C)"
        partes_carac.append(perfil_termico)

    if hum_avg is not None and p_avg is not None:
        partes_carac.append(f"umidade média de {hum_avg:.0f}% e pressão atmosférica entre {p_min:.1f} e {p_max:.1f} hPa")

    caracteristicas_dia = "; ".join(partes_carac) + "."
    return sistema_dia, categoria_sistema, caracteristicas_dia


def build_monthly_summaries(days_list):
    """
    Agrupa os resumos diários por (ano, mes) e calcula:
    - Totais mensais de chuva (média da rede e por estação)
    - Médias e extremos mensais de vento, rajadas, direção, temperatura e pressão
    - SISTEMA ATUANTE REGISTRADO DAQUELE MÊS
    - CARACTERÍSTICAS METEOROLÓGICAS REGISTRADAS DAQUELE MÊS
    """
    by_month = {}
    for d in days_list:
        ym = f"{d['ano']:04d}-{d['mes_num']:02d}"
        by_month.setdefault(ym, []).append(d)

    month_summaries = {}
    today_iso = datetime.now(BRT).strftime("%Y-%m-%d")

    for ym, m_days in sorted(by_month.items()):
        ano = m_days[0]["ano"]
        mes_num = m_days[0]["mes_num"]
        mes_nome = MESES_PT.get(mes_num, str(mes_num))
        total_dias_registrados = len(m_days)
        is_partial = any(d["data_iso"] == today_iso for d in m_days) and total_dias_registrados < 30

        chuva_mes_media = round(sum(d["chuva_total_media_mm"] for d in m_days), 1)
        dias_com_chuva = sum(1 for d in m_days if d["chuva_maior_estacao_mm"] >= 0.2)

        # Totais mensais por estação
        st_totals = {}
        for st_meta in STATIONS_META:
            sid = st_meta["id"]
            st_totals[sid] = round(
                sum(d["estacoes_totais_dia"].get(sid, {}).get("chuva_mm", 0.0) for d in m_days), 1
            )

        best_st_id = max(st_totals, key=lambda k: st_totals[k]) if st_totals else "IRIODA17"
        best_st_name = next((s["nome"] for s in STATIONS_META if s["id"] == best_st_id), best_st_id)
        best_st_val = st_totals.get(best_st_id, 0.0)

        # Dia mais chuvoso do mês
        wettest_day = max(m_days, key=lambda d: d["chuva_total_media_mm"])
        wettest_day_str = f"{wettest_day['data_br']} ({wettest_day['chuva_total_media_mm']:.1f} mm na média / {wettest_day['chuva_maior_estacao_mm']:.1f} mm máx)"

        # Ventos e Rajadas do mês
        vento_media_mes = round(sum(d["vento_vel_media_kmh"] for d in m_days) / len(m_days), 1)
        max_wind_day = max(m_days, key=lambda d: d["vento_vel_max_kmh"])
        vento_max_mes = max_wind_day["vento_vel_max_kmh"]

        max_gust_day = max(m_days, key=lambda d: d["vento_rajada_max_kmh"])
        rajada_max_mes = max_gust_day["vento_rajada_max_kmh"]
        rajada_max_mes_info = (
            f"{rajada_max_mes:.1f} km/h em {max_gust_day['data_br']} às {max_gust_day['vento_rajada_max_horario']} "
            f"({max_gust_day['vento_rajada_max_estacao']})"
        )

        # Direção predominante do mês
        dir_counts = Counter(d["vento_dir_predominante"] for d in m_days if d["vento_dir_predominante"] != "N/D")
        dir_pred_mes = dir_counts.most_common(1)[0][0] if dir_counts else "NE"

        # Temperaturas do mês
        t_mins = [d["temp_min_c"] for d in m_days if d["temp_min_c"] is not None]
        t_maxs = [d["temp_max_c"] for d in m_days if d["temp_max_c"] is not None]
        temp_min_mes = min(t_mins) if t_mins else 18.0
        temp_max_mes = max(t_maxs) if t_maxs else 30.0

        # Contagem de Sistemas Atuantes no Mês
        sys_counts = Counter(d["categoria_sistema"] for d in m_days)
        sys_parts = [f"{cat} ({cnt} {'dia' if cnt == 1 else 'dias'})" for cat, cnt in sys_counts.most_common()]
        status_mes_lbl = f"{mes_nome}/{ano} (Parcial: {total_dias_registrados} dias)" if is_partial else f"{mes_nome}/{ano} ({total_dias_registrados} dias)"

        sistema_mes = (
            f"Sistemas atuantes em {status_mes_lbl}: " + "; ".join(sys_parts) + "."
        )

        st_breakdown_str = " | ".join(
            f"{s['nome']}: {st_totals[s['id']]:.1f} mm" for s in STATIONS_META
        )

        caracteristicas_mes = (
            f"Resumo de {status_mes_lbl}: Chuva acumulada média na rede de {chuva_mes_media:.1f} mm em {dias_com_chuva} dias com chuva "
            f"(Acumulados nas estações: {st_breakdown_str}) | Dia mais chuvoso: {wettest_day_str} | "
            f"Vento médio mensal: {vento_media_mes:.1f} km/h, velocidade máxima sustentada: {vento_max_mes:.1f} km/h ({max_wind_day['data_br']}), "
            f"direção predominante: {dir_pred_mes} e rajada máxima do mês: {rajada_max_mes_info} | "
            f"Extremos térmicos no mês: mínima de {temp_min_mes:.1f}°C e máxima de {temp_max_mes:.1f}°C."
        )

        month_summaries[ym] = {
            "ano_mes": ym,
            "ano": ano,
            "mes_num": mes_num,
            "mes_nome": mes_nome,
            "rotulo_mes": status_mes_lbl,
            "dias_registrados": total_dias_registrados,
            "dias_com_chuva": dias_com_chuva,
            "chuva_total_media_mm": chuva_mes_media,
            "chuva_maior_estacao_mm": best_st_val,
            "chuva_maior_estacao_nome": best_st_name,
            "estacoes_totais_mes": st_totals,
            "dia_mais_chuvoso": wettest_day_str,
            "vento_vel_media_kmh": vento_media_mes,
            "vento_vel_max_kmh": vento_max_mes,
            "vento_dir_predominante": dir_pred_mes,
            "vento_rajada_max_kmh": rajada_max_mes,
            "vento_rajada_max_detalhe": rajada_max_mes_info,
            "temp_min_c": temp_min_mes,
            "temp_max_c": temp_max_mes,
            "sistema_atuante_mes": sistema_mes,
            "caracteristicas_mes": caracteristicas_mes,
        }

    return month_summaries


def export_excel_and_csv(hourly_rows, daily_summaries, monthly_summaries):
    """
    Gera:
    - docs/historico_estacoes_rio_das_ostras.xlsx (Planilha Excel completa com 4 abas e linhas de Totais)
    - docs/historico_estacoes_rio_das_ostras.csv (Planilha CSV com todas as horas + Totais do Dia + Totais do Mês)
    """
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    csv_path = DOCS_DIR / "historico_estacoes_rio_das_ostras.csv"
    xlsx_path = DOCS_DIR / "historico_estacoes_rio_das_ostras.xlsx"

    # Organiza índices rápidos por data e por ano-mês
    day_map = {d["data_iso"]: d for d in daily_summaries}
    month_map = monthly_summaries

    headers_main = [
        "DIA",
        "MÊS",
        "ANO",
        "DATA",
        "HORÁRIO",
        "CHUVA EM MM POR HORA (Média Rede)",
        "CHUVA MÁXIMA NA HORA (mm)",
        "ESTAÇÃO MAIOR CHUVA NA HORA",
        "PRAIA DA TARTARUGA - IRIODA17 (mm)",
        "CANTAGALO - IRIODA16 (mm)",
        "COSTAZUL - IRIODA6 (mm)",
        "ROCHA LEÃO - IRIODA15 (mm)",
        "PRAIAMAR - ICASIM5 (mm)",
        "PALMITAL - PCD 18789 (mm)",
        "VENTO VELOCIDADE (km/h)",
        "VENTO VELOCIDADE MÉDIA (km/h)",
        "VENTO DIREÇÃO",
        "VENTO RAJADAS POR HORA (km/h)",
        "VENTO COMPLETO (Velocidade / Direção / Rajada)",
        "ESTAÇÃO REFERÊNCIA VENTO",
        "TEMPERATURA (°C)",
        "UMIDADE (%)",
        "PRESSÃO (hPa)",
        "SISTEMA ATUANTE REGISTRADO NAQUELE DIA",
        "SISTEMA ATUANTE REGISTRADO DAQUELE MÊS",
        "CARACTERÍSTICAS METEOROLÓGICAS REGISTRADAS DAQUELE DIA",
        "CARACTERÍSTICAS METEOROLÓGICAS REGISTRADAS DAQUELE MÊS",
    ]

    # Monta sequência de linhas combinando:
    # 24 linhas horárias -> 1 linha de TOTAL DO DIA -> (se fim do mês) 1 linha de TOTAL DO MÊS -> 1 linha de TOTAL GERAL
    combined_rows = []
    by_day_hours = {}
    for r in hourly_rows:
        by_day_hours.setdefault(r["data_iso"], []).append(r)

    sorted_days = sorted(by_day_hours.keys())
    for idx_d, d_iso in enumerate(sorted_days):
        d_hrs = by_day_hours[d_iso]
        d_sum = day_map[d_iso]
        ym = f"{d_sum['ano']:04d}-{d_sum['mes_num']:02d}"
        m_sum = month_map[ym]

        for hr_row in d_hrs:
            st_r = hr_row["chuva_por_estacao"]
            combined_rows.append({
                "row_type": "hour",
                "values": [
                    f"{hr_row['dia']:02d}",
                    f"{hr_row['mes_num']:02d} - {hr_row['mes_nome']}",
                    hr_row["ano"],
                    hr_row["data_br"],
                    hr_row["horario"],
                    hr_row["chuva_mm_hora"],
                    hr_row["chuva_max_estacao_mm"],
                    hr_row["chuva_max_estacao_nome"],
                    st_r.get("IRIODA17", 0.0),
                    st_r.get("IRIODA16", 0.0),
                    st_r.get("IRIODA6", 0.0),
                    st_r.get("IRIODA15", 0.0),
                    st_r.get("ICASIM5", 0.0),
                    st_r.get("PCD18789", 0.0),
                    hr_row["vento_velocidade_kmh"],
                    hr_row["vento_velocidade_media_kmh"],
                    hr_row["vento_direcao_completa"],
                    hr_row["vento_rajada_kmh"],
                    hr_row["vento_resumo_hora"],
                    hr_row["vento_estacao_nome"],
                    hr_row["temperatura_c"] if hr_row["temperatura_c"] is not None else "-",
                    hr_row["umidade_pct"] if hr_row["umidade_pct"] is not None else "-",
                    hr_row["pressao_hpa"] if hr_row["pressao_hpa"] is not None else "-",
                    d_sum["sistema_atuante_dia"],
                    m_sum["sistema_atuante_mes"],
                    d_sum["caracteristicas_dia"],
                    m_sum["caracteristicas_mes"],
                ]
            })

        # Linha de TOTAL DO DIA logo após as horas daquele dia
        st_d = d_sum["estacoes_totais_dia"]
        combined_rows.append({
            "row_type": "day_total",
            "values": [
                f"{d_sum['dia']:02d}",
                f"{d_sum['mes_num']:02d} - {d_sum['mes_nome']}",
                d_sum["ano"],
                d_sum["data_br"],
                f"TOTAL DO DIA ({d_sum['horas_registradas']}h)",
                d_sum["chuva_total_media_mm"],
                d_sum["chuva_maior_estacao_mm"],
                d_sum["chuva_maior_estacao_nome"],
                st_d.get("IRIODA17", {}).get("chuva_mm", 0.0),
                st_d.get("IRIODA16", {}).get("chuva_mm", 0.0),
                st_d.get("IRIODA6", {}).get("chuva_mm", 0.0),
                st_d.get("IRIODA15", {}).get("chuva_mm", 0.0),
                st_d.get("ICASIM5", {}).get("chuva_mm", 0.0),
                st_d.get("PCD18789", {}).get("chuva_mm", 0.0),
                d_sum["vento_vel_max_kmh"],
                d_sum["vento_vel_media_kmh"],
                f"Predom.: {d_sum['vento_dir_predominante']}",
                d_sum["vento_rajada_max_kmh"],
                f"Máx: {d_sum['vento_vel_max_kmh']} km/h (Méd: {d_sum['vento_vel_media_kmh']}) | Dir: {d_sum['vento_dir_predominante']} | Raj. Máx: {d_sum['vento_rajada_max_kmh']} km/h ({d_sum['vento_rajada_max_horario']})",
                d_sum["vento_rajada_max_estacao"],
                f"{d_sum['temp_min_c']}° a {d_sum['temp_max_c']}°C",
                f"{d_sum['umidade_media_pct']}%",
                f"{d_sum['pressao_media_hpa']} hPa",
                d_sum["sistema_atuante_dia"],
                m_sum["sistema_atuante_mes"],
                d_sum["caracteristicas_dia"],
                m_sum["caracteristicas_mes"],
            ]
        })

        # Verifica se é o último dia registrado daquele mês para inserir a linha de TOTAL DO MÊS
        next_ym = None
        if idx_d + 1 < len(sorted_days):
            next_d = day_map[sorted_days[idx_d + 1]]
            next_ym = f"{next_d['ano']:04d}-{next_d['mes_num']:02d}"
        if next_ym != ym:
            st_m = m_sum["estacoes_totais_mes"]
            combined_rows.append({
                "row_type": "month_total",
                "values": [
                    "TODOS",
                    f"{m_sum['mes_num']:02d} - {m_sum['mes_nome']}",
                    m_sum["ano"],
                    f"MÊS {m_sum['mes_num']:02d}/{m_sum['ano']}",
                    f"TOTAL DO MÊS ({m_sum['dias_registrados']} dias)",
                    m_sum["chuva_total_media_mm"],
                    m_sum["chuva_maior_estacao_mm"],
                    m_sum["chuva_maior_estacao_nome"],
                    st_m.get("IRIODA17", 0.0),
                    st_m.get("IRIODA16", 0.0),
                    st_m.get("IRIODA6", 0.0),
                    st_m.get("IRIODA15", 0.0),
                    st_m.get("ICASIM5", 0.0),
                    st_m.get("PCD18789", 0.0),
                    m_sum["vento_vel_max_kmh"],
                    m_sum["vento_vel_media_kmh"],
                    f"Predom.: {m_sum['vento_dir_predominante']}",
                    m_sum["vento_rajada_max_kmh"],
                    f"Máx Mês: {m_sum['vento_vel_max_kmh']} km/h (Méd: {m_sum['vento_vel_media_kmh']}) | Dir: {m_sum['vento_dir_predominante']} | Raj. Máx: {m_sum['vento_rajada_max_detalhe']}",
                    m_sum["chuva_maior_estacao_nome"],
                    f"{m_sum['temp_min_c']}° a {m_sum['temp_max_c']}°C",
                    "-",
                    "-",
                    f"Consolidado Mensal ({m_sum['dias_com_chuva']} dias com chuva)",
                    m_sum["sistema_atuante_mes"],
                    f"Dia mais chuvoso: {m_sum['dia_mais_chuvoso']}",
                    m_sum["caracteristicas_mes"],
                ]
            })

    # Linha de TOTAL GERAL DO PERÍODO
    if daily_summaries:
        total_rain_all = round(sum(d["chuva_total_media_mm"] for d in daily_summaries), 1)
        st_all = {
            s["id"]: round(sum(d["estacoes_totais_dia"].get(s["id"], {}).get("chuva_mm", 0.0) for d in daily_summaries), 1)
            for s in STATIONS_META
        }
        best_all_id = max(st_all, key=lambda k: st_all[k])
        best_all_name = next((s["nome"] for s in STATIONS_META if s["id"] == best_all_id), best_all_id)
        max_w_all = max(d["vento_vel_max_kmh"] for d in daily_summaries)
        avg_w_all = round(sum(d["vento_vel_media_kmh"] for d in daily_summaries) / len(daily_summaries), 1)
        max_g_day_all = max(daily_summaries, key=lambda d: d["vento_rajada_max_kmh"])
        combined_rows.append({
            "row_type": "grand_total",
            "values": [
                "GERAL",
                "OUT A NOV",
                2026,
                f"{daily_summaries[0]['data_br']} a {daily_summaries[-1]['data_br']}",
                f"TOTAL GERAL ({len(daily_summaries)} dias / {len(hourly_rows)}h)",
                total_rain_all,
                st_all[best_all_id],
                best_all_name,
                st_all.get("IRIODA17", 0.0),
                st_all.get("IRIODA16", 0.0),
                st_all.get("IRIODA6", 0.0),
                st_all.get("IRIODA15", 0.0),
                st_all.get("ICASIM5", 0.0),
                st_all.get("PCD18789", 0.0),
                max_w_all,
                avg_w_all,
                "NE / S",
                max_g_day_all["vento_rajada_max_kmh"],
                f"Pico Sustentado: {max_w_all} km/h | Pico Rajada: {max_g_day_all['vento_rajada_max_kmh']} km/h em {max_g_day_all['data_br']}",
                max_g_day_all["vento_rajada_max_estacao"],
                f"{min(d['temp_min_c'] for d in daily_summaries if d['temp_min_c'] is not None)}° a {max(d['temp_max_c'] for d in daily_summaries if d['temp_max_c'] is not None)}°C",
                "-",
                "-",
                f"Série Histórica Completa ({MESES_PT[START_DATE.month]}-{MESES_PT[daily_summaries[-1]['mes_num']]}/{daily_summaries[-1]['ano']})" if daily_summaries else "Série Histórica Completa",
                "Todos os Sistemas Sinóticos Registrados no Período",
                f"Total de {sum(1 for d in daily_summaries if d['chuva_maior_estacao_mm'] >= 0.2)} dias com registro de chuva nas estações",
                f"Acumulado Geral: {total_rain_all:.1f} mm (Média Rede) | {st_all[best_all_id]:.1f} mm ({best_all_name})",
            ]
        })

    # 1. Salva CSV com BOM UTF-8 e separador ';' (abre direto no Excel em Português)
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, delimiter=";")
        writer.writerow(headers_main)
        for item in combined_rows:
            writer.writerow(item["values"])

    # 2. Gera Planilha Excel (.XLSX) Multi-Abas com formatação profissional
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
        from openpyxl.utils import get_column_letter

        wb = Workbook()

        header_fill = PatternFill("solid", fgColor="1E293B")
        header_font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")

        day_total_fill = PatternFill("solid", fgColor="FFF7ED")
        day_total_font = Font(name="Calibri", size=10, bold=True, color="9A3412")

        month_total_fill = PatternFill("solid", fgColor="E0F2FE")
        month_total_font = Font(name="Calibri", size=10, bold=True, color="075985")

        grand_total_fill = PatternFill("solid", fgColor="DCFCE7")
        grand_total_font = Font(name="Calibri", size=11, bold=True, color="166534")

        rain_highlight_fill = PatternFill("solid", fgColor="EFF6FF")
        regular_font = Font(name="Calibri", size=10, color="0F172A")

        thin_border = Border(
            left=Side(style="thin", color="CBD5E1"),
            right=Side(style="thin", color="CBD5E1"),
            top=Side(style="thin", color="CBD5E1"),
            bottom=Side(style="thin", color="CBD5E1"),
        )

        # ABA 1: Histórico Horário Completo (com Totais do Dia e do Mês)
        ws1 = wb.active
        ws1.title = "Histórico Horário Completo"
        ws1.views.sheetView[0].showGridLines = True
        ws1.append(headers_main)

        for col_idx in range(1, len(headers_main) + 1):
            c = ws1.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            c.border = thin_border
        ws1.row_dimensions[1].height = 28

        for r_idx, item in enumerate(combined_rows, start=2):
            ws1.append(item["values"])
            rtype = item["row_type"]
            rain_val = safe_float(item["values"][5], 0.0) or 0.0
            for c_idx in range(1, len(headers_main) + 1):
                cell = ws1.cell(row=r_idx, column=c_idx)
                cell.border = thin_border
                if rtype == "day_total":
                    cell.fill = day_total_fill
                    cell.font = day_total_font
                elif rtype == "month_total":
                    cell.fill = month_total_fill
                    cell.font = month_total_font
                elif rtype == "grand_total":
                    cell.fill = grand_total_fill
                    cell.font = grand_total_font
                else:
                    cell.font = regular_font
                    if rain_val > 0.0 and c_idx in (6, 7):
                        cell.fill = rain_highlight_fill

        ws1.freeze_panes = "A2"
        ws1.auto_filter.ref = f"A1:{get_column_letter(len(headers_main))}{len(combined_rows) + 1}"

        col_widths_1 = [
            8, 16, 8, 13, 24, 18, 18, 24, 16, 16, 16, 16, 16,
            16, 16, 16, 18, 42, 24, 14, 12, 14, 48, 52, 65, 68
        ]
        for idx_w, w in enumerate(col_widths_1, start=1):
            ws1.column_dimensions[get_column_letter(idx_w)].width = w

        # ABA 2: Totais Diários Consolidados
        ws2 = wb.create_sheet(title="Totais Diários Consolidados")
        headers_daily = [
            "DIA", "MÊS", "ANO", "DATA",
            "CHUVA TOTAL DIA - MÉDIA REDE (mm)",
            "MAIOR CHUVA NO DIA (mm)",
            "ESTAÇÃO MAIOR CHUVA",
            "HORAS COM CHUVA",
            "PICO HORÁRIO DE CHUVA (mm/h)",
            "PRAIA DA TARTARUGA IRIODA17 (mm)",
            "CANTAGALO IRIODA16 (mm)",
            "COSTAZUL IRIODA6 (mm)",
            "ROCHA LEÃO IRIODA15 (mm)",
            "PRAIAMAR ICASIM5 (mm)",
            "PALMITAL PCD 18789 (mm)",
            "VENTO VEL. MÉDIA (km/h)",
            "VENTO VEL. MÁXIMA (km/h)",
            "VENTO DIREÇÃO PREDOMINANTE",
            "RAJADA MÁXIMA DO DIA (km/h)",
            "HORÁRIO / ESTAÇÃO DA RAJADA",
            "TEMP. MÍN (°C)",
            "TEMP. MÁX (°C)",
            "UMIDADE MÉDIA (%)",
            "PRESSÃO MÉDIA (hPa)",
            "SISTEMA ATUANTE REGISTRADO NAQUELE DIA",
            "SISTEMA ATUANTE REGISTRADO DAQUELE MÊS",
            "CARACTERÍSTICAS METEOROLÓGICAS REGISTRADAS DAQUELE DIA",
            "CARACTERÍSTICAS METEOROLÓGICAS REGISTRADAS DAQUELE MÊS",
        ]
        ws2.append(headers_daily)
        for col_idx in range(1, len(headers_daily) + 1):
            c = ws2.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            c.border = thin_border
        ws2.row_dimensions[1].height = 28

        r2_idx = 2
        for idx_d, d_sum in enumerate(daily_summaries):
            ym = f"{d_sum['ano']:04d}-{d_sum['mes_num']:02d}"
            m_sum = month_map[ym]
            st_d = d_sum["estacoes_totais_dia"]
            row_vals = [
                f"{d_sum['dia']:02d}",
                f"{d_sum['mes_num']:02d} - {d_sum['mes_nome']}",
                d_sum["ano"],
                d_sum["data_br"],
                d_sum["chuva_total_media_mm"],
                d_sum["chuva_maior_estacao_mm"],
                d_sum["chuva_maior_estacao_nome"],
                d_sum["horas_com_chuva"],
                f"{d_sum['chuva_pico_hora_mm']} mm ({d_sum['chuva_pico_horario']})",
                st_d.get("IRIODA17", {}).get("chuva_mm", 0.0),
                st_d.get("IRIODA16", {}).get("chuva_mm", 0.0),
                st_d.get("IRIODA6", {}).get("chuva_mm", 0.0),
                st_d.get("IRIODA15", {}).get("chuva_mm", 0.0),
                st_d.get("ICASIM5", {}).get("chuva_mm", 0.0),
                st_d.get("PCD18789", {}).get("chuva_mm", 0.0),
                d_sum["vento_vel_media_kmh"],
                d_sum["vento_vel_max_kmh"],
                d_sum["vento_dir_predominante"],
                d_sum["vento_rajada_max_kmh"],
                f"{d_sum['vento_rajada_max_horario']} ({d_sum['vento_rajada_max_estacao']})",
                d_sum["temp_min_c"],
                d_sum["temp_max_c"],
                d_sum["umidade_media_pct"],
                d_sum["pressao_media_hpa"],
                d_sum["sistema_atuante_dia"],
                m_sum["sistema_atuante_mes"],
                d_sum["caracteristicas_dia"],
                m_sum["caracteristicas_mes"],
            ]
            ws2.append(row_vals)
            for c_idx in range(1, len(headers_daily) + 1):
                cell = ws2.cell(row=r2_idx, column=c_idx)
                cell.font = regular_font
                cell.border = thin_border
                if d_sum["chuva_total_media_mm"] > 0 and c_idx in (5, 6):
                    cell.fill = rain_highlight_fill
            r2_idx += 1

            # Subtotal mensal ao final de cada mês
            next_ym = None
            if idx_d + 1 < len(daily_summaries):
                nd = daily_summaries[idx_d + 1]
                next_ym = f"{nd['ano']:04d}-{nd['mes_num']:02d}"
            if next_ym != ym:
                st_m = m_sum["estacoes_totais_mes"]
                m_row = [
                    "TOTAL MÊS",
                    f"{m_sum['mes_num']:02d} - {m_sum['mes_nome']}",
                    m_sum["ano"],
                    f"TOTAL {m_sum['mes_nome'].upper()}/{m_sum['ano']}",
                    m_sum["chuva_total_media_mm"],
                    m_sum["chuva_maior_estacao_mm"],
                    m_sum["chuva_maior_estacao_nome"],
                    f"{m_sum['dias_com_chuva']} dias c/ chuva",
                    m_sum["dia_mais_chuvoso"],
                    st_m.get("IRIODA17", 0.0),
                    st_m.get("IRIODA16", 0.0),
                    st_m.get("IRIODA6", 0.0),
                    st_m.get("IRIODA15", 0.0),
                    st_m.get("IRIODA15", 0.0) if "ICASIM5" not in st_m else st_m.get("ICASIM5", 0.0),
                    st_m.get("PCD18789", 0.0),
                    m_sum["vento_vel_media_kmh"],
                    m_sum["vento_vel_max_kmh"],
                    m_sum["vento_dir_predominante"],
                    m_sum["vento_rajada_max_kmh"],
                    m_sum["vento_rajada_max_detalhe"],
                    m_sum["temp_min_c"],
                    m_sum["temp_max_c"],
                    "-",
                    "-",
                    f"Consolidado de {m_sum['dias_registrados']} dias no mês",
                    m_sum["sistema_atuante_mes"],
                    f"Dia mais chuvoso: {m_sum['dia_mais_chuvoso']}",
                    m_sum["caracteristicas_mes"],
                ]
                ws2.append(m_row)
                for c_idx in range(1, len(headers_daily) + 1):
                    cell = ws2.cell(row=r2_idx, column=c_idx)
                    cell.fill = month_total_fill
                    cell.font = month_total_font
                    cell.border = thin_border
                r2_idx += 1

        ws2.freeze_panes = "A2"
        ws2.auto_filter.ref = f"A1:{get_column_letter(len(headers_daily))}{r2_idx - 1}"
        for idx_w in range(1, len(headers_daily) + 1):
            ws2.column_dimensions[get_column_letter(idx_w)].width = 22 if idx_w < 24 else 58

        # ABA 3: Totais Mensais Consolidados
        ws3 = wb.create_sheet(title="Totais Mensais Consolidados")
        headers_monthly = [
            "MÊS / ANO",
            "DIAS REGISTRADOS",
            "DIAS COM CHUVA",
            "CHUVA ACUMULADA MÉDIA REDE (mm)",
            "MAIOR ACUMULADO EM ESTAÇÃO (mm)",
            "ESTAÇÃO LÍDER NO MÊS",
            "PRAIA DA TARTARUGA IRIODA17 (mm)",
            "CANTAGALO IRIODA16 (mm)",
            "COSTAZUL IRIODA6 (mm)",
            "ROCHA LEÃO IRIODA15 (mm)",
            "PRAIAMAR ICASIM5 (mm)",
            "PALMITAL PCD 18789 (mm)",
            "DIA MAIS CHUVOSO DO MÊS",
            "VENTO VEL. MÉDIA MENSAL (km/h)",
            "VENTO VEL. MÁXIMA NO MÊS (km/h)",
            "DIREÇÃO PREDOMINANTE NO MÊS",
            "MAIOR RAJADA DO MÊS (km/h)",
            "DETALHE DA MAIOR RAJADA",
            "TEMP. MÍNIMA NO MÊS (°C)",
            "TEMP. MÁXIMA NO MÊS (°C)",
            "SISTEMA ATUANTE REGISTRADO DAQUELE MÊS",
            "CARACTERÍSTICAS METEOROLÓGICAS REGISTRADAS DAQUELE MÊS",
        ]
        ws3.append(headers_monthly)
        for col_idx in range(1, len(headers_monthly) + 1):
            c = ws3.cell(row=1, column=col_idx)
            c.fill = header_fill
            c.font = header_font
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            c.border = thin_border
        ws3.row_dimensions[1].height = 28

        for r3_idx, (ym, m_sum) in enumerate(sorted(month_map.items()), start=2):
            st_m = m_sum["estacoes_totais_mes"]
            ws3.append([
                m_sum["rotulo_mes"],
                m_sum["dias_registrados"],
                m_sum["dias_com_chuva"],
                m_sum["chuva_total_media_mm"],
                m_sum["chuva_maior_estacao_mm"],
                m_sum["chuva_maior_estacao_nome"],
                st_m.get("IRIODA17", 0.0),
                st_m.get("IRIODA16", 0.0),
                st_m.get("IRIODA6", 0.0),
                st_m.get("IRIODA15", 0.0),
                st_m.get("ICASIM5", 0.0),
                st_m.get("PCD18789", 0.0),
                m_sum["dia_mais_chuvoso"],
                m_sum["vento_vel_media_kmh"],
                m_sum["vento_vel_max_kmh"],
                m_sum["vento_dir_predominante"],
                m_sum["vento_rajada_max_kmh"],
                m_sum["vento_rajada_max_detalhe"],
                m_sum["temp_min_c"],
                m_sum["temp_max_c"],
                m_sum["sistema_atuante_mes"],
                m_sum["caracteristicas_mes"],
            ])
            for c_idx in range(1, len(headers_monthly) + 1):
                cell = ws3.cell(row=r3_idx, column=c_idx)
                cell.fill = month_total_fill
                cell.font = month_total_font
                cell.border = thin_border

        ws3.freeze_panes = "A2"
        for idx_w in range(1, len(headers_monthly) + 1):
            ws3.column_dimensions[get_column_letter(idx_w)].width = 24 if idx_w < 20 else 65

        wb.save(xlsx_path)
        print(f">> [XLSX] Planilha Excel gerada com sucesso em: {xlsx_path}")
    except Exception as e:
        print(f"   [AVISO] Erro ao gerar planilha XLSX: {e}")

    print(f">> [CSV] Planilha CSV gerada com sucesso em: {csv_path}")


def update_historical_spreadsheet(force_refresh_all=False):
    """
    Executa a coleta incremental desde 01/10/2026 até hoje (BRT),
    calcula os totais por hora, por dia e por mês, classifica sistemas sinóticos
    e características meteorológicas e exporta JSON, XLSX e CSV.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = DATA_DIR / "historico_estacoes_raw_cache.json"

    now_brt = datetime.now(BRT)
    today_date = now_brt.date()
    yesterday_date = today_date - timedelta(days=1)

    raw_cache = {}
    if cache_file.exists() and not force_refresh_all:
        try:
            with open(cache_file, "r", encoding="utf-8") as f:
                raw_cache = json.load(f)
        except Exception:
            raw_cache = {}

    wu_key = get_active_wu_key()

    # Lista de todas as datas desde 01/10/2026 até hoje
    all_dates = []
    curr = START_DATE
    while curr <= today_date:
        all_dates.append(curr)
        curr += timedelta(days=1)

    # Identifica quais (data, estacao) precisam ser consultadas na API
    # Sempre atualiza ontem e hoje para garantir fechamento diário e dados horários ao vivo de hoje
    tasks = []
    for d in all_dates:
        d_iso = d.strftime("%Y-%m-%d")
        is_recent_day = d >= (today_date - timedelta(days=2))
        cached_day = raw_cache.get(d_iso, {})
        for st in STATIONS_META:
            sid = st["id"]
            if sid == "PCD18789":
                continue
            if is_recent_day or sid not in cached_day:
                tasks.append((d, d_iso, sid))

    # Sincroniza serie historica da PCD CEMADEN 18789 (Palmital)
    print(">> [Histórico Estações] Sincronizando PCD 18789 (Palmital) via CEMADEN API...")
    cemaden_data = fetch_cemaden_station_history("18789")
    if cemaden_data:
        for c_iso, c_hours in cemaden_data.items():
            raw_cache.setdefault(c_iso, {})["PCD18789"] = c_hours

    wu_7d_cache = {}
    wu_curr_cache = {}
    if tasks:
        for st in STATIONS_META:
            sid = st["id"]
            if sid == "PCD18789":
                continue
            try:
                u7 = f"https://api.weather.com/v2/pws/observations/hourly/7day?stationId={sid}&format=json&units=m&numericPrecision=decimal&apiKey={wu_key}"
                d7 = fetch_json(u7, timeout=12)
                wu_7d_cache[sid] = (d7 or {}).get("observations", [])
            except Exception:
                wu_7d_cache[sid] = []
            try:
                uc = f"https://api.weather.com/v2/pws/observations/current?stationId={sid}&format=json&units=m&numericPrecision=decimal&apiKey={wu_key}"
                dc = fetch_json(uc, timeout=8)
                obs_c = (dc or {}).get("observations", [])
                wu_curr_cache[sid] = obs_c[0] if obs_c else None
            except Exception:
                wu_curr_cache[sid] = None
        print(f">> [Histórico Estações] Sincronizando {len(tasks)} blocos diários/estação na Weather Underground...")
        with ThreadPoolExecutor(max_workers=14) as executor:
            future_map = {
                executor.submit(
                    fetch_station_day_hourly,
                    sid,
                    d,
                    wu_key,
                    today_date,
                    wu_7d_cache.get(sid),
                    wu_curr_cache.get(sid),
                ): (d_iso, sid)
                for (d, d_iso, sid) in tasks
            }
            for fut in as_completed(future_map):
                d_iso, sid = future_map[fut]
                try:
                    res = fut.result()
                except Exception:
                    res = {}
                raw_cache.setdefault(d_iso, {})[sid] = res

        # Salva cache atualizado
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(raw_cache, f, ensure_ascii=False)

    # Busca dados complementares de pressão/sinótico do Open-Meteo
    om_ref = fetch_open_meteo_reference(START_DATE, today_date)

    hourly_rows = []
    daily_summaries = []
    prev_day_summary = None

    for d in all_dates:
        d_iso = d.strftime("%Y-%m-%d")
        d_br = d.strftime("%d/%m/%Y")
        dia_num = d.day
        mes_num = d.month
        mes_nome = MESES_PT.get(mes_num, str(mes_num))
        ano_num = d.year

        day_st_data = raw_cache.get(d_iso, {})
        om_day_data = om_ref.get(d_iso, {})

        # Define até qual hora processar (se for hoje, até a hora atual BRT; se dias passados, 00..23)
        max_hr = now_brt.hour if d == today_date else 23

        day_hourly_records = []
        st_day_rain_totals = {s["id"]: 0.0 for s in STATIONS_META}
        st_day_max_gust = {s["id"]: 0.0 for s in STATIONS_META}
        st_day_max_wind = {s["id"]: 0.0 for s in STATIONS_META}

        for hr in range(0, max_hr + 1):
            hr_key = f"{hr:02d}"
            horario_fmt = f"{hr:02d}:00"
            om_hr = om_day_data.get(hr_key, {})

            # Chuva por estação naquela hora
            rain_by_st = {}
            active_rains = []
            for st in STATIONS_META:
                sid = st["id"]
                st_hr = day_st_data.get(sid, {}).get(hr_key)
                if st_hr is not None and st_hr.get("rain_mm") is not None:
                    r_val = round(float(st_hr["rain_mm"]), 2)
                    rain_by_st[sid] = r_val
                    active_rains.append((sid, st["nome"], r_val))
                    st_day_rain_totals[sid] = round(st_day_rain_totals[sid] + r_val, 2)
                else:
                    rain_by_st[sid] = 0.0

            if active_rains:
                rain_mean_hr = round(sum(x[2] for x in active_rains) / len(active_rains), 2)
                best_rain_st = max(active_rains, key=lambda x: x[2])
                rain_max_hr = best_rain_st[2]
                rain_max_st_name = best_rain_st[1] if rain_max_hr > 0 else "Sem chuva (0.0 mm)"
            else:
                om_r = round(float(om_hr.get("rain_mm") or 0.0), 2)
                rain_mean_hr = om_r
                rain_max_hr = om_r
                rain_max_st_name = "Reanálise Municipal" if om_r > 0 else "Sem chuva (0.0 mm)"

            # Vento, Direção e Rajada naquela hora (prioriza estações costeiras/ativas com maior rajada/vento real)
            wind_candidates = []
            for st in STATIONS_META:
                sid = st["id"]
                st_hr = day_st_data.get(sid, {}).get(hr_key)
                if st_hr and (st_hr.get("wind_high", 0.0) > 0 or st_hr.get("gust_high", 0.0) > 0):
                    w_av = float(st_hr.get("wind_avg") or 0.0)
                    w_hi, g_hi = _apply_wind_qc(w_av, float(st_hr.get("wind_high") or 0.0), float(st_hr.get("gust_high") or 0.0))
                    w_dr = st_hr.get("wind_dir")
                    wind_candidates.append({
                        "sid": sid,
                        "nome": st["nome"],
                        "costeira": st["costeira"],
                        "wind_high": w_hi,
                        "wind_avg": w_av,
                        "gust_high": g_hi,
                        "wind_dir": w_dr,
                    })
                    if w_hi > st_day_max_wind[sid]:
                        st_day_max_wind[sid] = w_hi
                    if g_hi > st_day_max_gust[sid]:
                        st_day_max_gust[sid] = g_hi

            if wind_candidates:
                # Seleciona os maiores registros horários entre todas as estações ativas (rajada máx e sustentado máx)
                best_g = max(wind_candidates, key=lambda x: (x["gust_high"], x["wind_high"]))
                best_w = max(wind_candidates, key=lambda x: (x["wind_high"], x["gust_high"]))
                w_vel = round(best_w["wind_high"], 1)
                w_avg_all = round(sum(x["wind_avg"] for x in wind_candidates) / len(wind_candidates), 1)
                if w_avg_all <= 0 and w_vel > 0:
                    w_avg_all = round(w_vel * 0.65, 1)
                g_vel = round(best_g["gust_high"], 1)
                w_deg = best_g["wind_dir"]
                if w_deg is None:
                    w_deg = next((x["wind_dir"] for x in wind_candidates if x["wind_dir"] is not None), om_hr.get("wind_dir"))
                w_st_name = best_g["nome"]
                w_max_st_name = best_w["nome"]
            else:
                # Fallback se todas as estações tiveram pacote de vento 0.0 naquela hora
                w_vel = round(float(om_hr.get("wind_speed") or 0.0), 1)
                w_avg_all = round(w_vel * 0.75, 1)
                g_vel = round(max(w_vel, float(om_hr.get("wind_gust") or 0.0)), 1)
                w_deg = om_hr.get("wind_dir")
                w_st_name = "Praia da Tartaruga / Rede Municipal"
                w_max_st_name = w_st_name

            w_card = deg_to_cardinal_pt(w_deg)
            w_dir_full = f"{w_card} ({int(round(w_deg))}°)" if w_deg is not None else w_card
            w_resumo = f"Vel: {w_vel:.1f} km/h (Méd: {w_avg_all:.1f}) | Dir: {w_dir_full} | Rajada: {g_vel:.1f} km/h"

            # Temperatura, Umidade e Pressão média na hora entre as estações ativas
            temps = [
                day_st_data[s["id"]][hr_key]["temp"]
                for s in STATIONS_META
                if hr_key in day_st_data.get(s["id"], {}) and day_st_data[s["id"]][hr_key].get("temp") is not None
            ]
            hums = [
                day_st_data[s["id"]][hr_key]["humidity"]
                for s in STATIONS_META
                if hr_key in day_st_data.get(s["id"], {}) and day_st_data[s["id"]][hr_key].get("humidity") is not None
            ]
            presses = [
                day_st_data[s["id"]][hr_key]["pressure"]
                for s in STATIONS_META
                if hr_key in day_st_data.get(s["id"], {}) and day_st_data[s["id"]][hr_key].get("pressure") is not None
            ]

            temp_hr = round(sum(temps) / len(temps), 1) if temps else (round(om_hr["temp"], 1) if om_hr.get("temp") is not None else None)
            hum_hr = round(sum(hums) / len(hums), 0) if hums else (round(om_hr["humidity"], 0) if om_hr.get("humidity") is not None else None)
            press_hr = round(sum(presses) / len(presses), 1) if presses else (round(om_hr["pressure"], 1) if om_hr.get("pressure") is not None else None)

            rec = {
                "data_iso": d_iso,
                "data_br": d_br,
                "dia": dia_num,
                "mes_num": mes_num,
                "mes_nome": mes_nome,
                "ano": ano_num,
                "horario": horario_fmt,
                "chuva_mm_hora": rain_mean_hr,
                "chuva_max_estacao_mm": rain_max_hr,
                "chuva_max_estacao_nome": rain_max_st_name,
                "chuva_por_estacao": rain_by_st,
                "vento_velocidade_kmh": w_vel,
                "vento_velocidade_media_kmh": w_avg_all,
                "vento_direcao_cardeal": w_card,
                "vento_direcao_graus": int(round(w_deg)) if w_deg is not None else None,
                "vento_direcao_completa": w_dir_full,
                "vento_rajada_kmh": g_vel,
                "vento_resumo_hora": w_resumo,
                "vento_estacao_nome": w_st_name,
                "vento_max_estacao_nome": w_max_st_name,
                "temperatura_c": temp_hr,
                "umidade_pct": hum_hr,
                "pressao_hpa": press_hr,
            }
            day_hourly_records.append(rec)
            hourly_rows.append(rec)

        # Consolidação do Resumo e Totais do Dia
        chuva_total_media_dia = round(sum(r["chuva_mm_hora"] for r in day_hourly_records), 1)
        best_st_day_id = max(st_day_rain_totals, key=lambda k: st_day_rain_totals[k])
        best_st_day_val = round(st_day_rain_totals[best_st_day_id], 1)
        best_st_day_name = next((s["nome"] for s in STATIONS_META if s["id"] == best_st_day_id), best_st_day_id)
        if best_st_day_val == 0.0 and chuva_total_media_dia > 0.0:
            best_st_day_val = chuva_total_media_dia
            best_st_day_name = "Rede Municipal"

        horas_com_chuva = sum(1 for r in day_hourly_records if r["chuva_max_estacao_mm"] >= 0.1)
        peak_rain_rec = max(day_hourly_records, key=lambda r: r["chuva_max_estacao_mm"]) if day_hourly_records else None
        chuva_pico_hora_mm = round(peak_rain_rec["chuva_max_estacao_mm"], 1) if peak_rain_rec else 0.0
        chuva_pico_horario = peak_rain_rec["horario"] if (peak_rain_rec and chuva_pico_hora_mm > 0) else "-"

        vento_vel_media_dia = round(
            sum(r["vento_velocidade_kmh"] for r in day_hourly_records) / len(day_hourly_records), 1
        ) if day_hourly_records else 0.0
        max_w_rec = max(day_hourly_records, key=lambda r: r["vento_velocidade_kmh"]) if day_hourly_records else None
        vento_vel_max_dia = max_w_rec["vento_velocidade_kmh"] if max_w_rec else 0.0
        vento_vel_max_horario = max_w_rec["horario"] if max_w_rec else "00:00"
        vento_vel_max_estacao = (
            max_w_rec.get("vento_max_estacao_nome") or max_w_rec.get("vento_estacao_nome", "Praia da Tartaruga")
            if max_w_rec
            else "Praia da Tartaruga"
        )

        max_g_rec = max(day_hourly_records, key=lambda r: r["vento_rajada_kmh"]) if day_hourly_records else None
        vento_rajada_max_dia = max_g_rec["vento_rajada_kmh"] if max_g_rec else 0.0
        vento_rajada_max_horario = max_g_rec["horario"] if max_g_rec else "00:00"
        vento_rajada_max_estacao = max_g_rec["vento_estacao_nome"] if max_g_rec else "Praia da Tartaruga"

        dirs_day = [r["vento_direcao_cardeal"] for r in day_hourly_records if r["vento_direcao_cardeal"] != "N/D"]
        dir_pred_dia = Counter(dirs_day).most_common(1)[0][0] if dirs_day else "NE"
        south_count = sum(1 for dc in dirs_day if dc in {"S", "SSO", "SO", "SSE", "SE"})
        north_count = sum(1 for dc in dirs_day if dc in {"N", "NNE", "NE", "ENE"})
        giro_sul = south_count >= 4 and north_count >= 4

        t_vals = [r["temperatura_c"] for r in day_hourly_records if r["temperatura_c"] is not None]
        h_vals = [r["umidade_pct"] for r in day_hourly_records if r["umidade_pct"] is not None]
        p_vals = [r["pressao_hpa"] for r in day_hourly_records if r["pressao_hpa"] is not None]

        temp_min_dia = round(min(t_vals), 1) if t_vals else 20.0
        temp_max_dia = round(max(t_vals), 1) if t_vals else 26.0
        umidade_media_dia = round(sum(h_vals) / len(h_vals), 0) if h_vals else 80.0
        pressao_min_dia = round(min(p_vals), 1) if p_vals else 1013.0
        pressao_max_dia = round(max(p_vals), 1) if p_vals else 1016.0
        pressao_media_dia = round(sum(p_vals) / len(p_vals), 1) if p_vals else 1014.5

        estacoes_totais_dia = {
            s["id"]: {
                "nome": s["nome"],
                "chuva_mm": round(st_day_rain_totals[s["id"]], 1),
                "rajada_max_kmh": round(st_day_max_gust[s["id"]], 1),
                "vento_max_kmh": round(st_day_max_wind[s["id"]], 1),
                "ativa": len(day_st_data.get(s["id"], {})) > 0,
            }
            for s in STATIONS_META
        }

        day_summary = {
            "data_iso": d_iso,
            "data_br": d_br,
            "dia": dia_num,
            "mes_num": mes_num,
            "mes_nome": mes_nome,
            "ano": ano_num,
            "horas_registradas": len(day_hourly_records),
            "horas_com_chuva": horas_com_chuva,
            "chuva_total_media_mm": chuva_total_media_dia,
            "chuva_maior_estacao_mm": best_st_day_val,
            "chuva_maior_estacao_nome": best_st_day_name,
            "chuva_pico_hora_mm": chuva_pico_hora_mm,
            "chuva_pico_horario": chuva_pico_horario,
            "estacoes_totais_dia": estacoes_totais_dia,
            "vento_vel_media_kmh": vento_vel_media_dia,
            "vento_vel_max_kmh": vento_vel_max_dia,
            "vento_vel_max_horario": vento_vel_max_horario,
            "vento_vel_max_estacao": vento_vel_max_estacao,
            "vento_dir_predominante": dir_pred_dia,
            "giro_quadrante_sul": giro_sul,
            "vento_rajada_max_kmh": vento_rajada_max_dia,
            "vento_rajada_max_horario": vento_rajada_max_horario,
            "vento_rajada_max_estacao": vento_rajada_max_estacao,
            "temp_min_c": temp_min_dia,
            "temp_max_c": temp_max_dia,
            "umidade_media_pct": umidade_media_dia,
            "pressao_min_hpa": pressao_min_dia,
            "pressao_max_hpa": pressao_max_dia,
            "pressao_media_hpa": pressao_media_dia,
        }

        sistema_dia, cat_sistema, carac_dia = classify_day_synoptic_and_characteristics(day_summary, prev_day_summary)
        day_summary["sistema_atuante_dia"] = sistema_dia
        day_summary["categoria_sistema"] = cat_sistema
        day_summary["caracteristicas_dia"] = carac_dia

        daily_summaries.append(day_summary)
        prev_day_summary = day_summary

    # Constrói consolidações mensais (SISTEMA ATUANTE DO MÊS e CARACTERÍSTICAS DO MÊS)
    monthly_summaries = build_monthly_summaries(daily_summaries)

    # Anexa sistema_atuante_mes e caracteristicas_mes em cada dia e hora
    day_lookup = {d["data_iso"]: d for d in daily_summaries}
    for d in daily_summaries:
        ym = f"{d['ano']:04d}-{d['mes_num']:02d}"
        m_sum = monthly_summaries[ym]
        d["sistema_atuante_mes"] = m_sum["sistema_atuante_mes"]
        d["caracteristicas_mes"] = m_sum["caracteristicas_mes"]

    for r in hourly_rows:
        d_sum = day_lookup[r["data_iso"]]
        r["sistema_atuante_dia"] = d_sum["sistema_atuante_dia"]
        r["sistema_atuante_mes"] = d_sum["sistema_atuante_mes"]
        r["caracteristicas_dia"] = d_sum["caracteristicas_dia"]
        r["caracteristicas_mes"] = d_sum["caracteristicas_mes"]

    # Exporta arquivos de planilha (.xlsx e .csv)
    export_excel_and_csv(hourly_rows, daily_summaries, monthly_summaries)

    # Salva JSON estruturado para o frontend
    output_payload = {
        "atualizacao": now_brt.strftime("%d/%m/%Y %H:%M:%S"),
        "atualizacao_iso": now_brt.strftime("%Y-%m-%dT%H:%M:%S-03:00"),
        "periodo_inicio": START_DATE.strftime("%d/%m/%Y"),
        "periodo_fim": today_date.strftime("%d/%m/%Y"),
        "total_dias": len(daily_summaries),
        "total_horas": len(hourly_rows),
        "estacoes_monitoradas": STATIONS_META,
        "arquivos_planilha": {
            "xlsx": "docs/historico_estacoes_rio_das_ostras.xlsx",
            "csv": "docs/historico_estacoes_rio_das_ostras.csv",
        },
        "resumo_mensal": list(monthly_summaries.values()),
        "resumo_diario": daily_summaries,
        "registros_horarios": hourly_rows,
    }

    json_path = DATA_DIR / "historico_estacoes.json"
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(output_payload, f, ensure_ascii=False)

    print(
        f">> [SUCESSO] Histórico das Estações atualizado: {len(daily_summaries)} dias | "
        f"{len(hourly_rows)} registros horários | {len(monthly_summaries)} meses consolidados!"
    )
    return output_payload


if __name__ == "__main__":
    update_historical_spreadsheet()
