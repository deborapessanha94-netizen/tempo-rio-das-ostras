#!/usr/bin/env python3
"""
Módulo Oficial Centralizado de Telemetria Fluvial — Rio Jundiá (INEA 2241036 / 224103620)
Fonte primária em tempo real: API Alerta de Cheias INEA/Cetrel (alertadecheias.com.br/stations/2241036)
Cotas Oficiais de Referência INEA (Estação Jundiá - Rio das Ostras):
  - Vigilância (Normal): < 1,99 m
  - Atenção:             1,99 m a 2,26 m
  - Alerta:              2,27 m a 2,83 m
  - Alerta Máximo:       >= 2,84 m (Cota de Transbordo = 2,84 m)
"""

import json
import re
import ssl
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DATA_DIR = BASE_DIR / "data"

BRT = timezone(timedelta(hours=-3))
COTA_ATENCAO = 1.99
COTA_ALERTA = 2.27
COTA_TRANSBORDO = 2.84

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    )
}


def _safe_float(val, default=None):
    if val is None:
        return default
    try:
        s = str(val).strip().replace("m", "").replace("%", "").strip().replace(",", ".")
        if s in ("", "-", "null", "None", "nan"):
            return default
        return float(s)
    except (ValueError, TypeError):
        return default


def _normalize_leitura_br(raw_dt):
    """Normaliza '29-10-2026 21:00' ou ISO '2026-10-29T21:00:00-03:00' para '29/10/2026 21:00'."""
    if not raw_dt:
        return "Hoje"
    s = str(raw_dt).strip()
    m_dash = re.match(r"^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}:\d{2})", s)
    if m_dash:
        return f"{m_dash.group(1)}/{m_dash.group(2)}/{m_dash.group(3)} {m_dash.group(4)}"
    m_iso = re.match(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})", s)
    if m_iso:
        return f"{m_iso.group(3)}/{m_iso.group(2)}/{m_iso.group(1)} {m_iso.group(4)}"
    return s


def classify_jundia_level(nivel_raw, delta_m=0.0):
    """Classifica rigorosamente o nível do Rio Jundiá pelas cotas oficiais do INEA."""
    nv = _safe_float(nivel_raw, None)
    if nv is None:
        return None
    # Proteção contra leitura bruta em centímetros (ex.: 139.0 cm -> 1.39 m)
    if nv > 10.0:
        nv = round(nv / 100.0, 2)
    if nv < 0.05 or nv > 6.50:
        return None

    nv = round(nv, 2)
    if nv >= COTA_TRANSBORDO:
        status_upper = "ALERTA MÁXIMO"
        status_title = "Alerta Máximo"
    elif nv >= COTA_ALERTA:
        status_upper = "ALERTA"
        status_title = "Alerta"
    elif nv >= COTA_ATENCAO:
        status_upper = "ATENÇÃO"
        status_title = "Atenção"
    else:
        status_upper = "VIGILÂNCIA"
        status_title = "Vigilância"

    pct_calha = min(100, max(1, int(round((nv / COTA_TRANSBORDO) * 100.0))))
    margem_m = round(max(0.0, COTA_TRANSBORDO - nv), 2)

    d_val = _safe_float(delta_m, 0.0) or 0.0
    if d_val >= 0.04:
        tendencia = "Elevação"
    elif d_val <= -0.04:
        tendencia = "Vazante"
    else:
        tendencia = "Estável"

    nivel_dot = f"{nv:.2f}"
    nivel_comma = nivel_dot.replace(".", ",")
    margem_dot = f"{margem_m:.2f}"
    margem_comma = margem_dot.replace(".", ",")

    if nv >= COTA_TRANSBORDO:
        frase_sinopse = (
            f"No monitoramento hidrometeorológico, a Bacia Hidrográfica do Rio Jundiá atinge patamar crítico "
            f"de extravasamento, com a estação telemétrica municipal (INEA 2241036) registrando cota de "
            f"{nivel_comma} m (Status: {status_title}, ocupação de calha em {pct_calha}%, superando a cota "
            f"de transbordo de 2,84 m), com risco direto de inundação e refluxo pluvial nas áreas ribeirinhas."
        )
    elif nv >= COTA_ALERTA:
        frase_sinopse = (
            f"No monitoramento hidrometeorológico, a Bacia Hidrográfica do Rio Jundiá opera em nível elevado "
            f"({tendencia.lower()}), com a estação telemétrica municipal (INEA 2241036) registrando cota de "
            f"{nivel_comma} m (Status: {status_title}, ocupação de calha em {pct_calha}% e margem reduzida "
            f"de {margem_comma} m para a cota de transbordo de 2,84 m), demandando vigilância intensificada nos setores ribeirinhos."
        )
    elif nv >= COTA_ATENCAO:
        frase_sinopse = (
            f"No monitoramento hidrometeorológico, a Bacia Hidrográfica do Rio Jundiá encontra-se sob monitoramento "
            f"preventivo ({tendencia.lower()}), com a estação telemétrica municipal (INEA 2241036) registrando cota de "
            f"{nivel_comma} m (Status: {status_title}, ocupação de calha em {pct_calha}% e margem de {margem_comma} m "
            f"até a cota de transbordo de 2,84 m), exigindo acompanhamento contínuo da drenagem urbana."
        )
    else:
        if tendencia == "Vazante":
            regime_txt = "regime fluviométrico de estabilidade e vazante contínua"
        elif tendencia == "Elevação":
            regime_txt = "regime fluviométrico seguro com discreta oscilação ascendente"
        else:
            regime_txt = "regime fluviométrico de estabilidade"
        frase_sinopse = (
            f"No monitoramento hidrometeorológico, a Bacia Hidrográfica do Rio Jundiá opera em {regime_txt}, "
            f"com a estação telemétrica municipal (INEA 2241036) registrando cota de {nivel_comma} m "
            f"(Status: {status_title}, ocupação de calha em {pct_calha}% e ampla margem de segurança de "
            f"{margem_comma} m abaixo da cota de transbordo de 2,84 m), garantindo escoamento pluvial pleno nos canais urbanos."
        )

    return {
        "nivel_float": nv,
        "nivel_dot": nivel_dot,
        "nivel_comma": nivel_comma,
        "status_upper": status_upper,
        "status_title": status_title,
        "pct_calha": pct_calha,
        "margem_float": margem_m,
        "margem_dot": margem_dot,
        "margem_comma": margem_comma,
        "tendencia": tendencia,
        "badge_tech": f"Convecção Diurna • Índices CAPE / CINE • Cota INEA {nivel_comma} m ({tendencia} • {status_title})",
        "badge_estruturada": f"{status_upper} • COTA {nivel_comma} M ({tendencia.upper()})",
        "frase_sinopse": frase_sinopse,
    }


def _fetch_text(url, timeout=12):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as res:
        return res.read().decode("utf-8", errors="replace")


def _fetch_json(url, timeout=10):
    return json.loads(_fetch_text(url, timeout=timeout))


def _parse_br_datetime(leitura_str):
    if not leitura_str:
        return None
    s = str(leitura_str).strip()
    for fmt in ("%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(s[:19], fmt).replace(tzinfo=BRT)
        except Exception:
            pass
    m = re.match(r"^(\d{2})/(\d{2})/(\d{4})\s+(\d{2}):(\d{2})", s)
    if m:
        return datetime(int(m.group(3)), int(m.group(2)), int(m.group(1)), int(m.group(4)), int(m.group(5)), tzinfo=BRT)
    return None


def _compute_rain_windows_from_15m(series_asc, ref_dt, official_vals):
    """Calcula janelas complementares (Hoje, 6h, 12h, 36h, 48h) sobre leituras de 15 min."""
    c1 = round(_safe_float(official_vals.get("chuva_1h"), 0.0) or 0.0, 1)
    c4 = max(c1, round(_safe_float(official_vals.get("chuva_4h"), 0.0) or 0.0, 1))
    c24_off = round(_safe_float(official_vals.get("chuva_24h"), 0.0) or 0.0, 1)
    c96_off = round(_safe_float(official_vals.get("chuva_96h"), 0.0) or 0.0, 1)
    c30d = round(_safe_float(official_vals.get("chuva_30d"), 0.0) or 0.0, 1)

    if not series_asc or ref_dt is None:
        return {
            "chuva_1h": c1,
            "chuva_4h": c4,
            "chuva_6h": c4,
            "chuva_12h": c4,
            "chuva_24h": max(c4, c24_off),
            "chuva_36h": max(c4, c24_off),
            "chuva_48h": max(c4, c24_off),
            "chuva_96h": max(c4, c24_off, c96_off),
            "chuva_30d": c30d,
            "chuva_hoje": 0.0,
            "inicio_chuva_hoje": None,
        }

    def _sum_hrs(hrs):
        cutoff = ref_dt - timedelta(hours=hrs)
        return round(
            sum(
                max(0.0, item.get("chuva_15min") or 0.0)
                for item in series_asc
                if item.get("dt_brt") is not None and cutoff < item["dt_brt"] <= ref_dt
            ),
            1,
        )

    midnight_today = ref_dt.replace(hour=0, minute=0, second=0, microsecond=0)
    today_pts = [
        item for item in series_asc
        if item.get("dt_brt") is not None and midnight_today < item["dt_brt"] <= ref_dt
    ]
    chuva_hoje = round(sum(max(0.0, item.get("chuva_15min") or 0.0) for item in today_pts), 1)
    first_rain = next((item for item in today_pts if (item.get("chuva_15min") or 0.0) > 0.0), None)
    inicio_hoje = first_rain["dt_brt"].strftime("%H:%M") if first_rain else None

    c6 = max(c4, _sum_hrs(6))
    c12 = max(c6, _sum_hrs(12))
    c24 = max(c12, c24_off, _sum_hrs(24), chuva_hoje)
    c36 = max(c24, _sum_hrs(36))
    c48 = max(c36, _sum_hrs(48))
    c96 = max(c48, c96_off, _sum_hrs(96))

    return {
        "chuva_1h": c1,
        "chuva_4h": c4,
        "chuva_6h": c6,
        "chuva_12h": c12,
        "chuva_24h": c24,
        "chuva_36h": c36,
        "chuva_48h": c48,
        "chuva_96h": c96,
        "chuva_30d": c30d,
        "chuva_hoje": chuva_hoje,
        "inicio_chuva_hoje": inicio_hoje,
    }


def _fetch_jundia_official_xml(d_dir, save_10d=False):
    """
    Consulta o feed oficial XML em tempo real do INEA RJ (alertadecheias.inea.rj.gov.br):
    contém séries completas de 10 dias a cada 15 minutos com cota e acumulados oficiais (15m/1h/4h/24h/96h/30d).
    """
    xml_txt = _fetch_text("https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.xml", timeout=15)
    root = ET.fromstring(xml_txt.encode("utf-8"))
    regs = root.findall(".//registro")
    if not regs:
        return None, None

    parsed = []
    for r in regs:
        dh_raw = (r.findtext("data_hora") or "").strip()
        dt_brt = _parse_br_datetime(dh_raw)
        if dt_brt is None:
            continue
        nv = _safe_float(r.findtext("nivel_rio_ultimo"))
        if nv is not None and nv > 10.0:
            nv = round(nv / 100.0, 2)
        c15 = _safe_float(r.findtext("chuva_ultimo"))
        c1 = _safe_float(r.findtext("chuva_1h"))
        c4 = _safe_float(r.findtext("chuva_4h"))
        c24 = _safe_float(r.findtext("chuva_24h"))
        c96 = _safe_float(r.findtext("chuva_96h"))
        c30d = _safe_float(r.findtext("chuva_30d"))
        parsed.append({
            "dt_brt": dt_brt,
            "data_hora": dt_brt.strftime("%d/%m/%Y %H:%M"),
            "nivel": round(nv, 2) if nv is not None else None,
            "chuva_15min": round(max(0.0, c15), 1) if c15 is not None else None,
            "chuva_1h": round(max(0.0, c1), 1) if c1 is not None else None,
            "chuva_4h": round(max(0.0, c4), 1) if c4 is not None else None,
            "chuva_24h": round(max(0.0, c24), 1) if c24 is not None else None,
            "chuva_96h": round(max(0.0, c96), 1) if c96 is not None else None,
            "chuva_30d": round(max(0.0, c30d), 1) if c30d is not None else None,
        })

    if not parsed:
        return None, None

    parsed.sort(key=lambda x: x["dt_brt"])
    valid_levels = [p for p in parsed if p["nivel"] is not None]
    if not valid_levels:
        return None, None

    last_lvl_pt = valid_levels[-1]
    prev_idx = max(0, len(valid_levels) - 4)
    prev_lvl_pt = valid_levels[prev_idx]
    delta = last_lvl_pt["nivel"] - prev_lvl_pt["nivel"]
    cls = classify_jundia_level(last_lvl_pt["nivel"], delta)
    if not cls:
        return None, None

    def _latest_valid(field, default=0.0):
        for p in reversed(parsed):
            if p.get(field) is not None:
                return p[field]
        return default

    ref_pt = parsed[-1]
    ref_dt = last_lvl_pt["dt_brt"] if last_lvl_pt["dt_brt"] >= ref_pt["dt_brt"] else ref_pt["dt_brt"]
    official_vals = {
        "chuva_1h": _latest_valid("chuva_1h", 0.0),
        "chuva_4h": _latest_valid("chuva_4h", 0.0),
        "chuva_24h": _latest_valid("chuva_24h", 0.0),
        "chuva_96h": _latest_valid("chuva_96h", 0.0),
        "chuva_30d": _latest_valid("chuva_30d", 0.0),
    }
    rain_windows = _compute_rain_windows_from_15m(parsed, ref_dt, official_vals)

    # Constroi payload compativel com data/inea_jundia_10d.json
    daily_totals = {}
    dados_payload = []
    last_nv = valid_levels[0]["nivel"]
    for p in parsed:
        if p["nivel"] is not None:
            last_nv = p["nivel"]
        dt_b = p["dt_brt"]
        dt_utc = dt_b + timedelta(hours=3)
        c15_v = round(p["chuva_15min"] or 0.0, 1)
        d_iso = dt_b.strftime("%Y-%m-%d")
        daily_totals[d_iso] = round(daily_totals.get(d_iso, 0.0) + c15_v, 1)
        dados_payload.append({
            "chuva": c15_v,
            "chuva_15min": c15_v,
            "chuva_1h": p["chuva_1h"] if p["chuva_1h"] is not None else 0.0,
            "chuva_4h": p["chuva_4h"] if p["chuva_4h"] is not None else 0.0,
            "chuva_24h": p["chuva_24h"] if p["chuva_24h"] is not None else 0.0,
            "chuva_96h": p["chuva_96h"] if p["chuva_96h"] is not None else 0.0,
            "chuva_30d": p["chuva_30d"] if p["chuva_30d"] is not None else official_vals["chuva_30d"],
            "datai": int(dt_utc.strftime("%Y%m%d%H%M")),
            "datetime_brt": dt_b.strftime("%Y-%m-%dT%H:%M:00-03:00"),
            "nivel": last_nv,
        })

    # Preserva dias anteriores em chuva_diaria se inea_jundia_10d.json ja existia
    existing_daily = {}
    p_10d = d_dir / "inea_jundia_10d.json"
    if p_10d.exists():
        try:
            with open(p_10d, "r", encoding="utf-8") as f:
                old_10d = json.load(f)
            if isinstance(old_10d.get("chuva_diaria"), dict):
                existing_daily = dict(old_10d["chuva_diaria"])
        except Exception:
            pass
    existing_daily.update(daily_totals)
    # Mantem janela recente de ~40 dias
    sorted_days = dict(sorted(existing_daily.items())[-45:])

    ten_d_obj = {
        "estacao": "2241036",
        "total_30d": official_vals["chuva_30d"],
        "chuva_diaria": sorted_days,
        "dados": dados_payload,
    }
    if save_10d:
        d_dir.mkdir(parents=True, exist_ok=True)
        with open(p_10d, "w", encoding="utf-8") as f:
            json.dump(ten_d_obj, f, ensure_ascii=False, indent=2)

    result = {
        **cls,
        "ultima_leitura": last_lvl_pt["data_hora"],
        **rain_windows,
        "historico_recente": dados_payload[-24:],
        "fonte": "alertadecheias.inea.rj.gov.br/alertadecheias/224103620.xml",
    }
    return result, last_lvl_pt["dt_brt"]


def fetch_jundia_realtime(data_dir=None, save_10d=False):
    """
    Obtém a telemetria real verificada do Rio Jundiá (INEA 2241036 / 224103620) com redundância:
      1) https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.xml (feed oficial 15 min INEA RJ)
      2) https://alertadecheias.com.br/stations/2241036/full
      3) https://alertadecheias.com.br/stations/2241036/10d
      4) Snapshot local recente (inea_jundia_10d.json / acumulados_estacoes.json)
    """
    d_dir = Path(data_dir) if data_dir else DEFAULT_DATA_DIR
    xml_result = None
    xml_dt = None
    try:
        xml_result, xml_dt = _fetch_jundia_official_xml(d_dir, save_10d=False)
    except Exception as e:
        print(f"[Jundiá Realtime] Aviso XML INEA 224103620: {e}")

    combr_result = None
    combr_dt = None

    # Endpoint /full (se responder dentro do timeout)
    try:
        full_json = _fetch_json("https://alertadecheias.com.br/stations/2241036/full", timeout=8)
        if isinstance(full_json, dict) and full_json.get("NIVEL_UTIMO") is not None:
            nv_now = _safe_float(full_json.get("NIVEL_UTIMO"))
            nv_45 = _safe_float(full_json.get("NIVEL_45"), nv_now)
            if nv_now is not None and nv_now > 10.0:
                nv_now = round(nv_now / 100.0, 2)
            if nv_45 is not None and nv_45 > 10.0:
                nv_45 = round(nv_45 / 100.0, 2)
            delta = (nv_now - nv_45) if (nv_now is not None and nv_45 is not None) else 0.0
            cls = classify_jundia_level(nv_now, delta)
            if cls:
                leitura_br = _normalize_leitura_br(full_json.get("DATA"))
                c1 = _safe_float(full_json.get("CHUVA_1H"), 0.0) or 0.0
                c4 = _safe_float(full_json.get("CHUVA_4H"), 0.0) or 0.0
                c24 = _safe_float(full_json.get("CHUVA_24H"), 0.0) or 0.0
                c96 = _safe_float(full_json.get("CHUVA_96H"), 0.0) or 0.0
                c30d = _safe_float(full_json.get("CHUVA_30D"), 0.0) or 0.0
                combr_result = {
                    **cls,
                    "ultima_leitura": leitura_br,
                    "chuva_1h": round(c1, 1),
                    "chuva_4h": round(c4, 1),
                    "chuva_6h": round(max(c4, c1), 1),
                    "chuva_12h": round(max(c4, c1), 1),
                    "chuva_24h": round(c24, 1),
                    "chuva_36h": round(max(c24, c4), 1),
                    "chuva_48h": round(max(c24, c4), 1),
                    "chuva_96h": round(c96, 1),
                    "chuva_30d": round(c30d, 1),
                    "chuva_hoje": 0.0,
                    "inicio_chuva_hoje": None,
                    "fonte": "alertadecheias.com.br/stations/2241036/full",
                }
                combr_dt = _parse_br_datetime(leitura_br)
    except Exception as e:
        print(f"[Jundiá Realtime] Aviso /full: {e}")

    # Prefere a fonte MAIS RECENTE e com chuva nao zerada quando a outra zerou
    result = None
    if xml_result and combr_result:
        combr_zero_rain = (combr_result.get("chuva_24h", 0.0) == 0.0 and combr_result.get("chuva_96h", 0.0) == 0.0)
        xml_has_rain = (xml_result.get("chuva_24h", 0.0) > 0.0 or xml_result.get("chuva_96h", 0.0) > 0.0)
        xml_newer_or_equal = (xml_dt is not None and (combr_dt is None or xml_dt >= combr_dt))
        if xml_newer_or_equal or (combr_zero_rain and xml_has_rain):
            result = xml_result
        else:
            result = combr_result
    elif xml_result:
        result = xml_result
    elif combr_result:
        result = combr_result

    # Se XML foi escolhido e save_10d=True, grava o 10d direto do XML oficial (sem zeros/atrasos do espelho /10d)
    if result is xml_result and xml_result is not None and save_10d:
        try:
            _fetch_jundia_official_xml(d_dir, save_10d=True)
        except Exception:
            pass
    elif save_10d or result is None:
        # Fallback /10d quando XML nao respondeu
        try:
            ten_json = _fetch_json("https://alertadecheias.com.br/stations/2241036/10d", timeout=10)
            if isinstance(ten_json, dict) and isinstance(ten_json.get("dados"), list) and ten_json["dados"]:
                dados = ten_json["dados"]
                last_item = dados[-1]
                prev_item = dados[-4] if len(dados) >= 4 else dados[0]
                nv_last = _safe_float(last_item.get("nivel"))
                nv_prev = _safe_float(prev_item.get("nivel"), nv_last)
                if nv_last is not None and nv_last > 10.0:
                    nv_last = round(nv_last / 100.0, 2)
                if nv_prev is not None and nv_prev > 10.0:
                    nv_prev = round(nv_prev / 100.0, 2)
                delta = (nv_last - nv_prev) if (nv_last is not None and nv_prev is not None) else 0.0
                cls = classify_jundia_level(nv_last, delta)
                if result is None and cls:
                    if save_10d:
                        d_dir.mkdir(parents=True, exist_ok=True)
                        with open(d_dir / "inea_jundia_10d.json", "w", encoding="utf-8") as f:
                            json.dump(ten_json, f, ensure_ascii=False, indent=2)
                    result = {
                        **cls,
                        "ultima_leitura": _normalize_leitura_br(last_item.get("datetime_brt")),
                        "chuva_1h": round(_safe_float(last_item.get("chuva_1h"), 0.0) or 0.0, 1),
                        "chuva_4h": round(_safe_float(last_item.get("chuva_4h"), 0.0) or 0.0, 1),
                        "chuva_24h": round(_safe_float(last_item.get("chuva_24h"), 0.0) or 0.0, 1),
                        "chuva_96h": round(_safe_float(last_item.get("chuva_96h"), 0.0) or 0.0, 1),
                        "chuva_30d": round(_safe_float(last_item.get("chuva_30d"), 0.0) or 0.0, 1),
                        "historico_recente": dados[-24:],
                        "fonte": "alertadecheias.com.br/stations/2241036/10d",
                    }
        except Exception as e:
            print(f"[Jundiá Realtime] Aviso /10d: {e}")

    # 3. Fallback local: inea_jundia_10d.json ou acumulados_estacoes.json
    if result is None:
        p_10d = d_dir / "inea_jundia_10d.json"
        if p_10d.exists():
            try:
                with open(p_10d, "r", encoding="utf-8") as f:
                    local_10d = json.load(f)
                dados = local_10d.get("dados", [])
                if dados:
                    last_item = dados[-1]
                    prev_item = dados[-4] if len(dados) >= 4 else dados[0]
                    nv_last = _safe_float(last_item.get("nivel"))
                    nv_prev = _safe_float(prev_item.get("nivel"), nv_last)
                    delta = (nv_last - nv_prev) if (nv_last is not None and nv_prev is not None) else 0.0
                    cls = classify_jundia_level(nv_last, delta)
                    if cls:
                        result = {
                            **cls,
                            "ultima_leitura": _normalize_leitura_br(last_item.get("datetime_brt")),
                            "chuva_1h": round(_safe_float(last_item.get("chuva_1h"), 0.0) or 0.0, 1),
                            "chuva_4h": round(_safe_float(last_item.get("chuva_4h"), 0.0) or 0.0, 1),
                            "chuva_24h": round(_safe_float(last_item.get("chuva_24h"), 0.0) or 0.0, 1),
                            "chuva_96h": round(_safe_float(last_item.get("chuva_96h"), 0.0) or 0.0, 1),
                            "chuva_30d": round(_safe_float(last_item.get("chuva_30d"), 0.0) or 0.0, 1),
                            "historico_recente": dados[-24:],
                            "fonte": "local/inea_jundia_10d.json",
                        }
            except Exception:
                pass

    if result is None:
        p_acc = d_dir / "acumulados_estacoes.json"
        if p_acc.exists():
            try:
                with open(p_acc, "r", encoding="utf-8") as f:
                    acc = json.load(f)
                j_st = acc.get("estacao_rio_jundia") if isinstance(acc, dict) else None
                if j_st:
                    cls = classify_jundia_level(j_st.get("nivel_rio"), 0.0)
                    if cls:
                        result = {
                            **cls,
                            "ultima_leitura": _normalize_leitura_br(j_st.get("ultima_leitura")),
                            "chuva_1h": 0.0,
                            "chuva_4h": 0.0,
                            "chuva_24h": 0.0,
                            "chuva_96h": 0.0,
                            "chuva_30d": 0.0,
                            "fonte": "local/acumulados_estacoes.json",
                        }
            except Exception:
                pass

    return result


def patch_jundia_in_text(text, j_info):
    """
    Atualiza qualquer menção de cota, status, ocupação de calha e margem do Rio Jundiá
    dentro de textos sinóticos ou resumos diários com os dados reais verificados.
    """
    if not text or not j_info:
        return text

    out = str(text)
    # 1. Substitui a frase hidrológica completa do Panorama Sinótico Geral (Parágrafo 2)
    out = re.sub(
        r"No monitoramento hidrometeorol[óo]gico,\s*a Bacia Hidrogr[áa]fica do Rio Jundi[áa][^.]*?(?:canais urbanos|setores ribeirinhos|[áa]reas ribeirinhas|drenagem urbana)\.",
        j_info["frase_sinopse"],
        out,
        flags=re.IGNORECASE | re.DOTALL,
    )

    # 2. Substitui menções curtas em resumos/cards ("cota de X.XX m (Status: ...)" ou "cota em X.XX m (Status: ...)")
    out = re.sub(
        r"(Rio Jundi[áa][^.\n]{0,60}?cota\s+(?:de|em)\s+)\d+[.,]\d+\s*m(?:\s*\(Status:\s*[^)]+\))?",
        rf"\g<1>{j_info['nivel_dot']} m (Status: {j_info['status_title']})",
        out,
        flags=re.IGNORECASE,
    )
    out = re.sub(
        r"(Rio Jundi[áa][^.\n]{0,60}?n[íi]vel\s+(?:de\s+|atual\s+|seguro\s*\()?)\d+[.,]\d+\s*m",
        rf"\g<1>{j_info['nivel_dot']} m",
        out,
        flags=re.IGNORECASE,
    )
    return out


def patch_metadata_with_jundia(metadata, j_info):
    """Sincroniza todos os campos de boletim_metadata.json com a telemetria real do Rio Jundiá."""
    if not isinstance(metadata, dict) or not j_info:
        return metadata

    nv_dot = j_info["nivel_dot"]
    nv_comma = j_info["nivel_comma"]
    st_title = j_info["status_title"]
    st_upper = j_info["status_upper"]

    if "kpis" in metadata and isinstance(metadata["kpis"], dict):
        metadata["kpis"]["jundia_nivel"] = f"{nv_dot} m"
        metadata["kpis"]["jundia_status"] = st_title

    if metadata.get("sinopse_geral"):
        metadata["sinopse_geral"] = patch_jundia_in_text(metadata["sinopse_geral"], j_info)

    if metadata.get("informe_alerta"):
        metadata["informe_alerta"] = patch_jundia_in_text(metadata["informe_alerta"], j_info)

    se = metadata.get("sinopse_estruturada")
    if isinstance(se, dict):
        o2 = se.get("ordem_2_hidrologia_costa")
        if isinstance(o2, dict):
            o2["badge"] = j_info["badge_estruturada"]
            o2["cota"] = f"{nv_dot} m"
            o2["status"] = st_title
            if o2.get("texto"):
                o2["texto"] = patch_jundia_in_text(o2["texto"], j_info)
            if isinstance(o2.get("estacoes"), list):
                for est in o2["estacoes"]:
                    if "jundi" in str(est.get("nome", "")).lower():
                        ch24_str = f"{j_info.get('chuva_24h', 0.0):.1f}".replace(".", ",")
                        est["valor"] = f"{nv_comma} m ({ch24_str} mm 24h)"

    if isinstance(metadata.get("alertas_estruturados"), list):
        for al in metadata["alertas_estruturados"]:
            if al.get("tipo") == "hidrologico" or "jundi" in str(al.get("titulo", "")).lower():
                al["status"] = st_upper
                al["badge"] = (
                    "danger"
                    if j_info["nivel_float"] >= COTA_TRANSBORDO
                    else ("warning" if j_info["nivel_float"] >= COTA_ATENCAO else "success")
                )
                al["detalhe"] = f"Cota: {nv_comma} m ({j_info['pct_calha']}% da calha • Transbordo: 2,84 m)"
                if j_info["nivel_float"] < COTA_ATENCAO:
                    al["impacto"] = (
                        f"Calha em regime seguro ({j_info['tendencia'].lower()}), com margem de "
                        f"{j_info['margem_comma']} m abaixo do transbordo. Escoamento normalizado."
                    )

    obs = metadata.get("analise_precipitacao_multifonte", {}).get("observado_recente", {})
    if isinstance(obs, dict) and isinstance(obs.get("inea_rio_jundia"), dict):
        obs["inea_rio_jundia"]["nivel_m"] = nv_dot
        obs["inea_rio_jundia"]["status"] = st_title
        obs["inea_rio_jundia"]["chuva_1h"] = j_info.get("chuva_1h", 0.0)
        obs["inea_rio_jundia"]["chuva_24h"] = j_info.get("chuva_24h", 0.0)
        obs["inea_rio_jundia"]["chuva_96h"] = j_info.get("chuva_96h", 0.0)

    if isinstance(metadata.get("dias_resumo"), list):
        for d in metadata["dias_resumo"]:
            if d.get("descricao"):
                d["descricao"] = patch_jundia_in_text(d["descricao"], j_info)
            if isinstance(d.get("informe_populacao"), list):
                d["informe_populacao"] = [patch_jundia_in_text(item, j_info) for item in d["informe_populacao"]]

    if isinstance(metadata.get("impactos_bairros"), list):
        for imp in metadata["impactos_bairros"]:
            if imp.get("impactos") and "jundi" in str(imp.get("impactos", "")).lower():
                imp["impactos"] = re.sub(
                    r"\(\d+[.,]\d+\s*m\)",
                    f"({nv_comma} m)",
                    imp["impactos"],
                )

    return metadata
