"""
Camada de Controle de Qualidade (QC) para Estações Meteorológicas — TEMPO em Rio das Ostras.

Regras fundamentais:
- NUNCA apaga nem altera os dados brutos da estação; apenas adiciona diagnóstico auditável.
- Compara cada estação com vizinhas online no mesmo horário (levando em conta litoral vs interior)
  e com referências independentes disponíveis (previsão oficial municipal / Open-Meteo).
- Nunca condena uma estação com base em uma única referência fraca.
- Classifica cada estação em: "ok", "atencao", "suspeita", "divergente" ou "offline",
  sempre com motivo legível, diferença para a referência, horário (BRT e UTC) e idade da leitura.
- Aplica a mesma sinalização ao campo externo "feels like" do Weather Underground.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any, Optional

BRT = timezone(timedelta(hours=-3))
UTC = timezone.utc

# ==============================================================================
# LIMIARES EXPLÍCITOS E CONFIGURÁVEIS DO CONTROLE DE QUALIDADE
# Calibrados sobre a série histórica real de Rio das Ostras (IRIODA17 litoral,
# IRIODA6 urbano-costeiro, IRIODA16 Cantagalo interior, IRIODA15 Rocha Leão,
# ICASIM5 Praiamar) e critérios físicos da OMM/NOAA.
# ==============================================================================
STATION_QC_THRESHOLDS: dict[str, Any] = {
    # Idade e relógio
    "max_reading_age_minutes": 90.0,       # Leitura mais velha que 90 min -> offline/velha
    "max_future_skew_minutes": 15.0,       # Relógio > 15 min no futuro -> suspeita
    # Divergência de temperatura em relação à mediana comparável (após ajuste zonal litoral/interior)
    "temp_attention_diff_c": 2.5,          # 2,5 °C a <3,0 °C -> atenção
    "temp_suspect_diff_c": 3.0,            # >= 3,0 °C -> suspeita (ponto de partida solicitado e validado no histórico)
    "temp_divergent_diff_c": 5.0,          # >= 5,0 °C -> divergente (forte divergência)
    # Divergência persistente na curva horária do dia
    "persistent_hours_suspect": 2,         # >= 2h com excesso >= 3,0 °C -> suspeita persistente
    "persistent_hours_divergent": 3,       # >= 3h com excesso >= 3,5 °C (ou >= 2h >= 4,5 °C) -> divergente persistente
    "persistent_divergent_diff_c": 3.5,
    "persistent_strong_diff_c": 4.5,
    # Tolerância zonal máxima natural diurna (10h–17h BRT) entre interior e litoral
    "inland_daytime_allowance_c": 1.0,     # Histórico nublado 17–18/12 mostra +1,1 a +1,3 °C natural
    "urban_coastal_allowance_c": 0.5,
    # Divergência contra máxima oficial prevista (quando > 2 referências corroboram)
    "forecast_suspect_excess_c": 4.0,
    "forecast_divergent_excess_c": 5.5,
    # Salto brusco horário incompatível com vizinhas
    "temp_jump_threshold_c": 4.0,          # Variação >= 4,0 °C em 1h
    "neighbor_stable_max_c": 1.5,          # Enquanto vizinhas variaram <= 1,5 °C
    # Sensor travado / repetido
    "stuck_min_hours": 4,                  # >= 4h seguidas com variação <= 0,05 °C
    "stuck_epsilon_c": 0.05,
    "stuck_neighbor_min_range_c": 1.5,     # Enquanto vizinhas variaram >= 1,5 °C no mesmo período
    # Pico isolado sem sustentação
    "isolated_spike_diff_c": 2.5,          # Pico >= 2,5 °C acima das horas adjacentes ou da maior média horária
    # Umidade e ponto de orvalho (limites físicos costeiros RJ / OMM)
    "rh_min_valid_pct": 10.0,
    "rh_max_valid_pct": 100.0,
    "dew_point_diff_suspect_c": 4.0,       # Td >= 4,0 °C diferente da mediana das vizinhas
    "dew_point_physical_max_c": 30.5,      # Td > 30,5 °C (ex.: T>=36°C e UR>=75%) é fisicamente improvável no RJ
    "temp_min_physical_c": 5.0,
    "temp_max_physical_c": 46.0,
    # Mínimo de referências independentes para condenar por divergência de temperatura
    "min_independent_refs": 2,
}

# Perfil geográfico conhecido das estações de Rio das Ostras e entorno
STATION_ZONE_PROFILES: dict[str, dict[str, Any]] = {
    "IRIODA17": {"zona": "litoral", "allowance_day_c": 0.0, "rotulo": "Litoral (Praia da Tartaruga)"},
    "ICASIM5": {"zona": "litoral", "allowance_day_c": 0.0, "rotulo": "Litoral (Praiamar / Barra de São João)"},
    "IRIODA6": {"zona": "urbano_costeiro", "allowance_day_c": 0.5, "rotulo": "Urbano costeiro (Costazul)"},
    "IRIODA16": {"zona": "interior", "allowance_day_c": 1.0, "rotulo": "Interior urbano (Cantagalo)"},
    "IRIODA15": {"zona": "interior_rural", "allowance_day_c": 1.0, "rotulo": "Interior rural (Rocha Leão)"},
    "IRIODA5": {"zona": "urbano_costeiro", "allowance_day_c": 0.5, "rotulo": "Urbano costeiro (Centro)"},
}

QC_SEVERITY_RANK = {
    "ok": 0,
    "atencao": 1,
    "suspeita": 2,
    "divergente": 3,
    "offline": 4,
}

QC_STATUS_LABELS = {
    "ok": "Aprovada",
    "atencao": "Atenção",
    "suspeita": "Suspeita",
    "divergente": "Divergente",
    "offline": "Offline / Velha",
}


def compute_dew_point_c(temp_c: Optional[float], rh_pct: Optional[float]) -> Optional[float]:
    """Calcula o ponto de orvalho (°C) pela fórmula de Magnus-Tetens."""
    if temp_c is None or rh_pct is None:
        return None
    try:
        tc = float(temp_c)
        rh = float(rh_pct)
    except (TypeError, ValueError):
        return None
    if rh <= 0.0 or rh > 100.0:
        return None
    a, b = 17.625, 243.04
    gamma = math.log(rh / 100.0) + (a * tc) / (b + tc)
    td = (b * gamma) / (a - gamma)
    return round(td, 1)


def _parse_station_ts_utc(raw_ts: Any) -> Optional[datetime]:
    if not raw_ts:
        return None
    s = str(raw_ts).strip()
    if not s or "offline" in s.lower() or "sem dados" in s.lower():
        return None
    try:
        iso_s = s.replace(" ", "T", 1) if (" " in s and "T" not in s) else s
        if iso_s.endswith("Z"):
            iso_s = iso_s[:-1] + "+00:00"
        dt = datetime.fromisoformat(iso_s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=BRT)
        return dt.astimezone(UTC)
    except Exception:
        pass
    for fmt in ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=BRT).astimezone(UTC)
        except Exception:
            continue
    return None


def _is_daytime_hour(hhmm: Optional[str]) -> bool:
    if not hhmm or len(hhmm) < 2:
        return True
    try:
        hr = int(str(hhmm)[:2])
        return 9 <= hr <= 17
    except Exception:
        return True


def _zone_allowance_c(codigo: str, peer_codes: list[str], daytime: bool, cfg: dict[str, Any], diff_c: float = 1.0) -> float:
    """Retorna folga térmica natural (°C) para contraste litoral (brisa marítima) x interior durante o dia."""
    if not daytime:
        return 0.0
    prof = STATION_ZONE_PROFILES.get(codigo)
    if not prof:
        return 0.0
    own_allow = float(prof.get("allowance_day_c", 0.0))
    peer_allows = [float((STATION_ZONE_PROFILES.get(c) or {}).get("allowance_day_c", 0.0)) for c in peer_codes]
    peer_med_allow = median(peer_allows) if peer_allows else 0.0
    if diff_c >= 0:
        return max(0.0, min(float(cfg["inland_daytime_allowance_c"]), own_allow - peer_med_allow))
    # Estação litorânea pode ficar naturalmente ~1 °C mais fresca que interior/urbano sob brisa marítima
    return max(0.0, min(float(cfg["inland_daytime_allowance_c"]), peer_med_allow - own_allow))


def _upgrade_status(cur: str, cand: str) -> str:
    return cand if QC_SEVERITY_RANK.get(cand, 0) > QC_SEVERITY_RANK.get(cur, 0) else cur


def _extract_hourly_map(st: dict[str, Any]) -> dict[str, tuple[float, float]]:
    """Extrai mapa hora -> (temp_media, temp_max) da curva horária do dia sem modificar dados brutos."""
    out: dict[str, tuple[float, float]] = {}
    for pt in st.get("temp_curva_hoje") or []:
        if not isinstance(pt, dict):
            continue
        hr = str(pt.get("hora") or "")[:5]
        t_val = pt.get("temp")
        if not hr or t_val is None:
            continue
        try:
            t_avg = float(t_val)
            t_hi = float(pt["temp_max"]) if pt.get("temp_max") is not None else t_avg
            out[hr] = (t_avg, t_hi)
        except (TypeError, ValueError):
            continue
    return out


def evaluate_stations_qc(
    stations: list[dict[str, Any]],
    *,
    now_utc: Optional[datetime] = None,
    ref_temp_now_c: Optional[float] = None,
    ref_tmax_today_c: Optional[float] = None,
    ref_rh_now_pct: Optional[float] = None,
    ref_source_label: str = "Previsão oficial / Open-Meteo",
    thresholds: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """
    Avalia o controle de qualidade de um conjunto de estações meteorológicas.
    Retorna:
      - by_code: dict[codigo -> diagnostico_qc]
      - summary: resumo consolidado da rede (aprovadas, sinalizadas, referência)
      - thresholds: cópia dos limiares aplicados
    """
    cfg = {**STATION_QC_THRESHOLDS, **(thresholds or {})}
    now_u = now_utc.astimezone(UTC) if now_utc is not None else datetime.now(UTC)
    now_b = now_u.astimezone(BRT)
    today_brt_iso = now_b.strftime("%Y-%m-%d")

    # 1. Pré-leitura de tempos, idades, valores brutos e curvas horárias
    pre: dict[str, dict[str, Any]] = {}
    for st in stations or []:
        code = str(st.get("codigo") or st.get("nome") or "").strip()
        if not code:
            continue
        ts_u = _parse_station_ts_utc(st.get("ultima_leitura"))
        age_min = round((now_u - ts_u).total_seconds() / 60.0, 1) if ts_u is not None else None
        is_online_flag = st.get("online")
        tc = None
        if st.get("temp_atual") is not None:
            try:
                tc = float(st["temp_atual"])
            except (TypeError, ValueError):
                tc = None
        rh = None
        if st.get("umidade_atual") is not None:
            try:
                rh = float(st["umidade_atual"])
            except (TypeError, ValueError):
                rh = None
        tmax = None
        if st.get("temp_max_hoje") is not None:
            try:
                tmax = float(st["temp_max_hoje"])
            except (TypeError, ValueError):
                tmax = None
        td = compute_dew_point_c(tc, rh)
        hourly_map = _extract_hourly_map(st)
        is_fresh_online = (
            (is_online_flag is not False)
            and (tc is not None)
            and (age_min is None or (-cfg["max_future_skew_minutes"] <= age_min <= cfg["max_reading_age_minutes"]))
        )
        pre[code] = {
            "st": st,
            "code": code,
            "nome": st.get("nome_curto") or st.get("nome") or code,
            "ts_u": ts_u,
            "ts_brt": ts_u.astimezone(BRT) if ts_u is not None else None,
            "age_min": age_min,
            "tc": tc,
            "rh": rh,
            "td": td,
            "tmax": tmax,
            "hourly": hourly_map,
            "is_fresh_online": is_fresh_online,
            "zone": (STATION_ZONE_PROFILES.get(code) or {}).get("zona", "urbano_costeiro"),
        }

    # 1B. Pré-triagem robusta (Passo 1): evita que 1 estação fortemente anômala (ex.: Cantagalo +6°C)
    # contamine a mediana de referência das vizinhas saudáveis quando há poucas estações (N=3).
    prelim_outlier_codes: set[str] = set()
    fresh_entries = [p for p in pre.values() if p["is_fresh_online"]]
    if len(fresh_entries) >= 2:
        all_tcs = [p["tc"] for p in fresh_entries if p["tc"] is not None]
        if ref_temp_now_c is not None:
            all_tcs.append(float(ref_temp_now_c))
        net_med_now = median(all_tcs) if all_tcs else None

        all_tmaxs = [p["tmax"] for p in fresh_entries if p["tmax"] is not None]
        if ref_tmax_today_c is not None:
            all_tmaxs.append(float(ref_tmax_today_c))
        net_med_tmax = median(all_tmaxs) if all_tmaxs else None

        for p_item in fresh_entries:
            is_now_out = (
                net_med_now is not None
                and p_item["tc"] is not None
                and abs(p_item["tc"] - net_med_now) >= cfg["temp_suspect_diff_c"] + 0.8
            )
            is_tmax_out = (
                net_med_tmax is not None
                and p_item["tmax"] is not None
                and abs(p_item["tmax"] - net_med_tmax) >= cfg["temp_suspect_diff_c"] + 0.8
                and (ref_tmax_today_c is None or abs(p_item["tmax"] - float(ref_tmax_today_c)) >= cfg["forecast_suspect_excess_c"])
            )
            if is_now_out or is_tmax_out:
                prelim_outlier_codes.add(p_item["code"])

    # 2. Avaliação individual (Passo 2) comparando contra vizinhas comparáveis (sem outliers extremos) + referência oficial
    by_code: dict[str, dict[str, Any]] = {}
    for code, info in pre.items():
        st = info["st"]
        status = "ok"
        flags: list[str] = []
        motivos: list[str] = []

        ts_u = info["ts_u"]
        ts_b = info["ts_brt"]
        age_min = info["age_min"]
        tc = info["tc"]
        rh = info["rh"]
        td = info["td"]
        tmax = info["tmax"]
        hourly = info["hourly"]

        # 2A. Offline / leitura velha / relógio inconsistente
        if st.get("online") is False or tc is None:
            status = _upgrade_status(status, "offline")
            flags.append("offline_ou_sem_temperatura")
            motivos.append("Estação offline ou sem leitura válida de temperatura.")
        elif age_min is not None and age_min > cfg["max_reading_age_minutes"]:
            status = _upgrade_status(status, "offline")
            flags.append("leitura_velha")
            motivos.append(f"Leitura antiga ({age_min:.0f} min; limite {cfg['max_reading_age_minutes']:.0f} min).")
        elif age_min is not None and age_min < -cfg["max_future_skew_minutes"]:
            status = _upgrade_status(status, "suspeita")
            flags.append("relogio_inconsistente")
            motivos.append(f"Horário da estação {abs(age_min):.0f} min à frente do relógio oficial.")

        # 2B. Limites físicos básicos de temperatura e umidade
        if tc is not None and (tc < cfg["temp_min_physical_c"] or tc > cfg["temp_max_physical_c"]):
            status = _upgrade_status(status, "divergente")
            flags.append("temperatura_fora_faixa_fisica")
            motivos.append(f"Temperatura fora da faixa física plausível ({tc:.1f}°C).")
        if rh is not None and (rh < cfg["rh_min_valid_pct"] or rh > cfg["rh_max_valid_pct"]):
            status = _upgrade_status(status, "suspeita")
            flags.append("umidade_fora_faixa")
            motivos.append(f"Umidade relativa fora da faixa plausível ({rh:.0f}%).")
        if td is not None and td > cfg["dew_point_physical_max_c"]:
            status = _upgrade_status(status, "divergente")
            flags.append("ponto_orvalho_fisicamente_improvavel")
            motivos.append(
                f"Combinação T/UR fisicamente improvável (ponto de orvalho estimado {td:.1f}°C > {cfg['dew_point_physical_max_c']:.1f}°C)."
            )

        # Vizinhas online comparáveis (exclui outliers pré-identificados no Passo 1 para evitar efeito contaminação)
        all_peers = [p for c, p in pre.items() if c != code and p["is_fresh_online"]]
        clean_peers = [p for p in all_peers if p["code"] not in prelim_outlier_codes]
        peers = clean_peers if clean_peers else all_peers
        peer_codes = [p["code"] for p in peers]

        # 2C. Divergência de temperatura instantânea (atual) vs vizinhas + referência oficial
        ref_vals_now: list[float] = [p["tc"] for p in peers if p["tc"] is not None]
        if ref_temp_now_c is not None:
            ref_vals_now.append(float(ref_temp_now_c))
        peer_med_now = round(median([p["tc"] for p in peers if p["tc"] is not None]), 1) if peers else None
        ref_med_now = round(median(ref_vals_now), 1) if ref_vals_now else None
        diff_now_c = round(tc - ref_med_now, 1) if (tc is not None and ref_med_now is not None) else None

        daytime_now = _is_daytime_hour(ts_b.strftime("%H:%M") if ts_b else now_b.strftime("%H:%M"))
        allow_now = _zone_allowance_c(code, peer_codes, daytime_now, cfg, diff_now_c if diff_now_c is not None else 0.0)

        if tc is not None and status != "offline":
            if len(ref_vals_now) >= cfg["min_independent_refs"] and diff_now_c is not None:
                eff_diff_now = max(0.0, abs(diff_now_c) - allow_now)
                if eff_diff_now >= cfg["temp_divergent_diff_c"] or abs(diff_now_c) >= cfg["temp_divergent_diff_c"] + allow_now:
                    status = _upgrade_status(status, "divergente")
                    flags.append("divergencia_temp_atual_forte")
                    motivos.append(
                        f"Temperatura atual ({tc:.1f}°C) {diff_now_c:+.1f}°C em relação à referência comparável ({ref_med_now:.1f}°C)."
                    )
                elif eff_diff_now >= cfg["temp_suspect_diff_c"]:
                    status = _upgrade_status(status, "suspeita")
                    flags.append("divergencia_temp_atual")
                    motivos.append(
                        f"Temperatura atual ({tc:.1f}°C) {diff_now_c:+.1f}°C em relação à referência comparável ({ref_med_now:.1f}°C)."
                    )
                elif eff_diff_now >= cfg["temp_attention_diff_c"]:
                    status = _upgrade_status(status, "atencao")
                    flags.append("atencao_temp_atual")
                    motivos.append(
                        f"Temperatura atual ({tc:.1f}°C) {diff_now_c:+.1f}°C em relação à referência ({ref_med_now:.1f}°C)."
                    )
            elif len(ref_vals_now) == 0:
                status = _upgrade_status(status, "atencao")
                flags.append("sem_referencia_cruzada")
                motivos.append("Sem outras estações online ou referência oficial para validação cruzada.")

        # 2D. Ponto de orvalho muito divergente das vizinhas
        peer_tds = [p["td"] for p in peers if p["td"] is not None]
        if ref_temp_now_c is not None and ref_rh_now_pct is not None:
            ref_td = compute_dew_point_c(ref_temp_now_c, ref_rh_now_pct)
            if ref_td is not None:
                peer_tds.append(ref_td)
        td_diff_c = None
        if td is not None and len(peer_tds) >= cfg["min_independent_refs"]:
            med_td = round(median(peer_tds), 1)
            td_diff_c = round(td - med_td, 1)
            if abs(td_diff_c) >= cfg["dew_point_diff_suspect_c"]:
                status = _upgrade_status(status, "suspeita")
                flags.append("ponto_orvalho_divergente")
                motivos.append(
                    f"Ponto de orvalho estimado ({td:.1f}°C) diverge {td_diff_c:+.1f}°C da mediana das vizinhas ({med_td:.1f}°C)."
                )

        # 2E. Divergência persistente na curva horária do dia + Máxima do dia vs vizinhas e previsão oficial
        persistent_hours_ge_suspect = 0
        persistent_hours_ge_div = 0
        persistent_hours_ge_strong = 0
        max_hourly_diff_c: Optional[float] = None
        max_hourly_diff_hr: Optional[str] = None
        if hourly and status != "offline":
            _ph_raw = [p for c, p in pre.items() if c != code and p["hourly"]]
            _ph_clean = [p for p in _ph_raw if p["code"] not in prelim_outlier_codes]
            peer_hourly_all = _ph_clean if _ph_clean else _ph_raw
            for hr, (t_avg, t_hi) in sorted(hourly.items()):
                p_vals = [p["hourly"][hr][0] for p in peer_hourly_all if hr in p["hourly"]]
                if not p_vals:
                    continue
                p_med = median(p_vals)
                d_hr = round(t_avg - p_med, 2)
                allow_hr = _zone_allowance_c(
                    code,
                    [p["code"] for p in peer_hourly_all if hr in p["hourly"]],
                    _is_daytime_hour(hr),
                    cfg,
                    d_hr,
                )
                eff_hr = max(0.0, abs(d_hr) - allow_hr)
                if max_hourly_diff_c is None or abs(d_hr) > abs(max_hourly_diff_c):
                    max_hourly_diff_c = round(d_hr, 1)
                    max_hourly_diff_hr = hr
                if eff_hr >= cfg["temp_suspect_diff_c"]:
                    persistent_hours_ge_suspect += 1
                if eff_hr >= cfg["persistent_divergent_diff_c"]:
                    persistent_hours_ge_div += 1
                if eff_hr >= cfg["persistent_strong_diff_c"]:
                    persistent_hours_ge_strong += 1

            # Verifica confirmação por >=2 vizinhas OU 1 vizinha + previsão oficial
            has_multi_ref_day = (len(peer_hourly_all) >= 2) or (len(peer_hourly_all) >= 1 and ref_tmax_today_c is not None)
            if has_multi_ref_day:
                if (
                    persistent_hours_ge_div >= cfg["persistent_hours_divergent"]
                    or persistent_hours_ge_strong >= 2
                    or (max_hourly_diff_c is not None and abs(max_hourly_diff_c) >= cfg["temp_divergent_diff_c"])
                ):
                    status = _upgrade_status(status, "divergente")
                    flags.append("divergencia_persistente_horaria")
                    motivos.append(
                        f"Divergência persistente ao longo do dia: {persistent_hours_ge_suspect}h acima da faixa comparável "
                        f"(pico de {max_hourly_diff_c:+.1f}°C às {max_hourly_diff_hr} frente às vizinhas)."
                    )
                elif persistent_hours_ge_suspect >= cfg["persistent_hours_suspect"]:
                    status = _upgrade_status(status, "suspeita")
                    flags.append("divergencia_persistente_moderada")
                    motivos.append(
                        f"Aquecimento persistente em {persistent_hours_ge_suspect}h do dia "
                        f"(até {max_hourly_diff_c:+.1f}°C às {max_hourly_diff_hr} frente às vizinhas)."
                    )

        # Checagem complementar da máxima do dia (Tmax) vs vizinhas + previsão oficial
        peer_tmaxs = [p["tmax"] for p in peers if p["tmax"] is not None]
        tmax_refs = list(peer_tmaxs)
        if ref_tmax_today_c is not None:
            tmax_refs.append(float(ref_tmax_today_c))
        tmax_ref_med = round(median(tmax_refs), 1) if tmax_refs else None
        diff_tmax_c = round(tmax - tmax_ref_med, 1) if (tmax is not None and tmax_ref_med is not None) else None
        if tmax is not None and len(tmax_refs) >= cfg["min_independent_refs"] and diff_tmax_c is not None and status != "offline":
            allow_day = _zone_allowance_c(code, peer_codes, True, cfg, diff_tmax_c)
            eff_tmax_diff = max(0.0, abs(diff_tmax_c) - allow_day)
            if eff_tmax_diff >= cfg["temp_divergent_diff_c"]:
                status = _upgrade_status(status, "divergente")
                if "divergencia_persistente_horaria" not in flags:
                    flags.append("divergencia_tmax_hoje_forte")
                    motivos.append(
                        f"Máxima do dia ({tmax:.1f}°C) {diff_tmax_c:+.1f}°C acima da referência municipal/vizinhas ({tmax_ref_med:.1f}°C)."
                    )
            elif eff_tmax_diff >= cfg["temp_suspect_diff_c"] and (ref_tmax_today_c is None or (tmax - float(ref_tmax_today_c)) >= cfg["forecast_suspect_excess_c"]):
                status = _upgrade_status(status, "suspeita")
                if "divergencia_persistente_horaria" not in flags and "divergencia_persistente_moderada" not in flags:
                    flags.append("divergencia_tmax_hoje")
                    motivos.append(
                        f"Máxima do dia ({tmax:.1f}°C) {diff_tmax_c:+.1f}°C acima das estações comparáveis ({tmax_ref_med:.1f}°C)."
                    )

        # 2F. Salto brusco horário incompatível com vizinhas
        if len(hourly) >= 2 and status != "offline":
            hrs_sorted = sorted(hourly.keys())
            peer_hourly_all = [p for c, p in pre.items() if c != code and len(p["hourly"]) >= 2]
            for idx_h in range(1, len(hrs_sorted)):
                h_prev, h_cur = hrs_sorted[idx_h - 1], hrs_sorted[idx_h]
                dt_self = hourly[h_cur][0] - hourly[h_prev][0]
                if abs(dt_self) >= cfg["temp_jump_threshold_c"]:
                    p_deltas = [
                        abs(p["hourly"][h_cur][0] - p["hourly"][h_prev][0])
                        for p in peer_hourly_all
                        if h_prev in p["hourly"] and h_cur in p["hourly"]
                    ]
                    if p_deltas and max(p_deltas) <= cfg["neighbor_stable_max_c"]:
                        status = _upgrade_status(status, "suspeita")
                        flags.append("salto_brusco_incompativel")
                        motivos.append(
                            f"Salto brusco de {dt_self:+.1f}°C entre {h_prev} e {h_cur}, incompatível com as vizinhas (variação <= {max(p_deltas):.1f}°C)."
                        )
                        break

        # 2G. Valor travado/repetido por tempo improvável
        if len(hourly) >= cfg["stuck_min_hours"] and status != "offline":
            hrs_sorted = sorted(hourly.keys())
            run_len = 1
            max_run_len = 1
            stuck_window: list[str] = [hrs_sorted[0]]
            best_window: list[str] = [hrs_sorted[0]]
            for idx_h in range(1, len(hrs_sorted)):
                if abs(hourly[hrs_sorted[idx_h]][0] - hourly[hrs_sorted[idx_h - 1]][0]) <= cfg["stuck_epsilon_c"]:
                    run_len += 1
                    stuck_window.append(hrs_sorted[idx_h])
                    if run_len > max_run_len:
                        max_run_len = run_len
                        best_window = list(stuck_window)
                else:
                    run_len = 1
                    stuck_window = [hrs_sorted[idx_h]]
            if max_run_len >= cfg["stuck_min_hours"]:
                peer_hourly_all = [p for c, p in pre.items() if c != code and p["hourly"]]
                peer_ranges = []
                for p in peer_hourly_all:
                    vals = [p["hourly"][h][0] for h in best_window if h in p["hourly"]]
                    if len(vals) >= 3:
                        peer_ranges.append(max(vals) - min(vals))
                if peer_ranges and max(peer_ranges) >= cfg["stuck_neighbor_min_range_c"]:
                    status = _upgrade_status(status, "suspeita")
                    flags.append("valor_travado")
                    motivos.append(
                        f"Temperatura praticamente travada por {max_run_len}h consecutivas ({best_window[0]}–{best_window[-1]}), enquanto vizinhas variaram {max(peer_ranges):.1f}°C."
                    )

        # 2H. Pico isolado sem sustentação nas leituras vizinhas
        if status != "offline" and tmax is not None and hourly:
            max_sustained_avg = max(v[0] for v in hourly.values())
            if (tmax - max_sustained_avg) >= cfg["isolated_spike_diff_c"]:
                # Só sinaliza se o pico não se sustentou na média da própria hora nem nas adjacentes
                status = _upgrade_status(status, "suspeita")
                flags.append("pico_isolado_sem_sustentacao")
                motivos.append(
                    f"Pico instantâneo de {tmax:.1f}°C ({(tmax - max_sustained_avg):+.1f}°C acima da maior média horária sustentada de {max_sustained_avg:.1f}°C)."
                )
        elif status != "offline" and len(hourly) >= 3:
            hrs_sorted = sorted(hourly.keys())
            for idx_h in range(1, len(hrs_sorted) - 1):
                t_prev = hourly[hrs_sorted[idx_h - 1]][0]
                t_mid = hourly[hrs_sorted[idx_h]][0]
                t_next = hourly[hrs_sorted[idx_h + 1]][0]
                adj_avg = (t_prev + t_next) / 2.0
                if (t_mid - adj_avg) >= cfg["isolated_spike_diff_c"] and (t_mid - max(t_prev, t_next)) >= 2.0:
                    status = _upgrade_status(status, "suspeita")
                    flags.append("pico_isolado_sem_sustentacao")
                    motivos.append(
                        f"Pico isolado às {hrs_sorted[idx_h]} ({t_mid:.1f}°C) sem sustentação nas horas adjacentes ({t_prev:.1f}°C / {t_next:.1f}°C)."
                    )
                    break

        aprovada = status in ("ok", "atencao")
        # Estação em "atencao" por falta de vizinhas ainda pode informar com ressalva, mas suspeita/divergente/offline NUNCA comanda pico/alerta
        pode_comandar_pico = status == "ok"

        # Diferença principal reportada (prefere a maior divergência relevante: horária, tmax ou atual)
        ref_diff_principal = diff_now_c
        ref_temp_principal = ref_med_now
        if max_hourly_diff_c is not None and (ref_diff_principal is None or abs(max_hourly_diff_c) > abs(ref_diff_principal)):
            ref_diff_principal = max_hourly_diff_c
        if diff_tmax_c is not None and (ref_diff_principal is None or abs(diff_tmax_c) > abs(ref_diff_principal)):
            ref_diff_principal = diff_tmax_c
            ref_temp_principal = tmax_ref_med

        motivo_resumo = (
            motivos[0]
            if motivos
            else "Leitura coerente com estações vizinhas e referência municipal."
        )

        by_code[code] = {
            "codigo": code,
            "nome": info["nome"],
            "zona": info["zone"],
            "status": status,
            "status_label": QC_STATUS_LABELS[status],
            "aprovada": aprovada,
            "pode_comandar_pico": pode_comandar_pico,
            "feels_like_wu_sinalizado": not aprovada,
            "flags": flags,
            "motivo": motivo_resumo,
            "motivos": motivos,
            "temp_bruta_c": round(tc, 1) if tc is not None else None,
            "temp_max_bruta_c": round(tmax, 1) if tmax is not None else None,
            "ur_bruta_pct": int(round(rh)) if rh is not None else None,
            "ponto_orvalho_c": td,
            "ponto_orvalho_diff_c": td_diff_c,
            "referencia_temp_c": ref_temp_principal,
            "diferenca_referencia_c": ref_diff_principal,
            "diferenca_atual_c": diff_now_c,
            "diferenca_tmax_c": diff_tmax_c,
            "horas_divergentes_dia": persistent_hours_ge_suspect,
            "vizinhas_comparadas": len(peers),
            "referencia_externa_usada": ref_source_label if (ref_temp_now_c is not None or ref_tmax_today_c is not None) else None,
            "horario_leitura_brt": ts_b.strftime("%d/%m/%Y %H:%M BRT") if ts_b else str(st.get("ultima_leitura") or "--"),
            "horario_leitura_utc": ts_u.strftime("%Y-%m-%dT%H:%M:%SZ") if ts_u else None,
            "idade_minutos": age_min,
            "data_ref_brt": today_brt_iso,
        }

    aprovadas_ok = [v for v in by_code.values() if v["status"] == "ok"]
    aprovadas_all = [v for v in by_code.values() if v["aprovada"]]
    sinalizadas = [v for v in by_code.values() if not v["aprovada"]]

    if aprovadas_ok:
        metodo_agreg = "mediana_estacoes_aprovadas"
    elif aprovadas_all:
        metodo_agreg = "estacoes_com_atencao_ressalva"
    else:
        metodo_agreg = "limitado_sem_estacoes_aprovadas"

    summary = {
        "avaliado_em_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "avaliado_em_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
        "total_avaliadas": len(by_code),
        "total_aprovadas": len(aprovadas_ok) if aprovadas_ok else len(aprovadas_all),
        "total_ok": len(aprovadas_ok),
        "total_sinalizadas": len(sinalizadas),
        "metodo_agregacao": metodo_agreg,
        "estacoes_aprovadas": [
            {"codigo": v["codigo"], "nome": v["nome"], "status": v["status"]}
            for v in (aprovadas_ok if aprovadas_ok else aprovadas_all)
        ],
        "estacoes_sinalizadas": [
            {
                "codigo": v["codigo"],
                "nome": v["nome"],
                "status": v["status"],
                "status_label": v["status_label"],
                "motivo": v["motivo"],
                "diferenca_referencia_c": v["diferenca_referencia_c"],
                "idade_minutos": v["idade_minutos"],
                "horario_leitura_brt": v["horario_leitura_brt"],
            }
            for v in sinalizadas
        ],
        "referencia_municipal_atual_c": ref_temp_now_c,
        "referencia_municipal_tmax_c": ref_tmax_today_c,
        "referencia_fonte": ref_source_label if (ref_temp_now_c is not None or ref_tmax_today_c is not None) else None,
        "limiares_resumo": {
            "atencao_c": cfg["temp_attention_diff_c"],
            "suspeita_c": cfg["temp_suspect_diff_c"],
            "divergente_c": cfg["temp_divergent_diff_c"],
            "idade_max_min": cfg["max_reading_age_minutes"],
            "folga_interior_diurna_c": cfg["inland_daytime_allowance_c"],
            "ponto_orvalho_diff_c": cfg["dew_point_diff_suspect_c"],
        },
    }

    return {
        "by_code": by_code,
        "summary": summary,
        "thresholds": cfg,
    }
