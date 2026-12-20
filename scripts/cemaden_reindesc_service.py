#!/usr/bin/env python3
"""
Coletor oficial do CEMADEN REINDESC (Registros de Eventos de Inundação e Deslizamentos).

Fonte pública oficial: https://reindesc.cemaden.gov.br/
API pública sem autenticação:
  - GET /api/meta
  - GET /api/occurrences/options
  - GET /api/occurrences?uf=RJ&cidade=...&page=...&pageSize=200

Escopo:
  - Município foco: Rio das Ostras (IBGE 3304524)
  - Contexto regional: demais 9 municípios da REDEC 1 - Baixadas Litorâneas
    (Macaé, Casimiro de Abreu, Cabo Frio, Armação dos Búzios, Arraial do Cabo,
     São Pedro da Aldeia, Iguaba Grande, Araruama, Saquarema).

Atenção conceitual:
  - REINDESC é histórico de ocorrências registradas no passado (NÃO é previsão
    e NÃO é risco atual).
  - A ausência de registro não comprova ausência de eventos — trata-se de base
    de registros homologados em municípios monitorados, sujeita a janela de corte
    dinâmica (90 dias antes da data atual, conforme regra do portal).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BRT = timezone(timedelta(hours=-3))
ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_JSON = ROOT_DIR / "data" / "cemaden_reindesc.json"

PORTAL_URL = "https://reindesc.cemaden.gov.br/"
API_BASE = "https://reindesc.cemaden.gov.br/api"
USER_AGENT = "TempoRioDasOstras/1.0 (+https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/)"

REDEC1_MUNICIPIOS: List[Dict[str, Any]] = [
    {"codibge": "3304524", "nome": "Rio das Ostras", "destaque": True},
    {"codibge": "3302403", "nome": "Macaé", "destaque": False},
    {"codibge": "3301306", "nome": "Casimiro de Abreu", "destaque": False},
    {"codibge": "3300704", "nome": "Cabo Frio", "destaque": False},
    {"codibge": "3300233", "nome": "Armação dos Búzios", "destaque": False},
    {"codibge": "3300258", "nome": "Arraial do Cabo", "destaque": False},
    {"codibge": "3305208", "nome": "São Pedro da Aldeia", "destaque": False},
    {"codibge": "3301876", "nome": "Iguaba Grande", "destaque": False},
    {"codibge": "3300209", "nome": "Araruama", "destaque": False},
    {"codibge": "3305505", "nome": "Saquarema", "destaque": False},
]

MAGNITUDE_LABELS = {
    "GP": "Grande porte",
    "MP": "Médio porte",
    "PP": "Pequeno porte",
}
MAGNITUDE_RANK = {"GP": 3, "MP": 2, "PP": 1}
NIVEL_RANK = {"muito alto": 4, "alto": 3, "moderado": 2, "baixo": 1}
MESES_PT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]

HUMAN_DAMAGE_FIELDS = [
    "danos_humanos_obitos",
    "danos_humanos_obitos_total_final",
    "danos_humanos_feridos_enfermos",
    "danos_humanos_feridos_enfermos_total_final",
    "danos_humanos_desabrigados",
    "danos_humanos_desabrigados_total_final",
    "danos_humanos_desalojados",
    "danos_humanos_desalojados_total_final",
    "danos_humanos_desaparecidos",
    "danos_humanos_desaparecidos_total_final",
    "danos_humanos_afetados",
    "danos_humanos_afetados_total_final",
    "danos_humanos_total_de_afetados",
]

RESSALVA_COMPLETUDE = (
    "O REINDESC/CEMADEN reúne ocorrências geo-hidrológicas registradas em municípios "
    "monitorados a partir de fontes oficiais e monitoramento do CEMADEN, com corte "
    "dinâmico de validação (90 dias antes da data atual). A ausência de registro em "
    "um município ou período não prova que nenhum evento tenha ocorrido — os números "
    "representam apenas as ocorrências homologadas nessa base, não um censo absoluto "
    "de desastres."
)


def _norm_key(text: str) -> str:
    s = unicodedata.normalize("NFKD", str(text or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return " ".join(s.upper().strip().split())


def _build_proxy_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


def _fetch_json(
    url: str,
    timeout: int = 30,
    allow_proxy: bool = True,
) -> Tuple[Any, str, List[Dict[str, Any]]]:
    """Busca JSON tentando rota direta primeiro e proxy INEA_PROXY_URL como fallback."""
    attempts: List[Dict[str, Any]] = []
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/plain, */*",
        "Referer": PORTAL_URL,
    }

    # 1) Direto
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            raw = resp.read().decode("utf-8")
            attempts.append({"rota": "direto", "status": status, "ok": True})
            return json.loads(raw), "direto", attempts
    except urllib.error.HTTPError as exc:
        attempts.append({"rota": "direto", "status": exc.code, "ok": False, "erro": f"HTTP {exc.code}"})
    except Exception as exc:
        attempts.append({"rota": "direto", "status": None, "ok": False, "erro": str(exc)[:180]})

    # 2) Proxy (sem jamais expor token em logs ou JSON)
    proxy_url = (os.environ.get("INEA_PROXY_URL") or "").strip() if allow_proxy else ""
    if proxy_url:
        try:
            proxied = _build_proxy_url(proxy_url, url)
            req = urllib.request.Request(proxied, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status = getattr(resp, "status", 200)
                raw = resp.read().decode("utf-8")
                attempts.append({"rota": "proxy", "status": status, "ok": True})
                return json.loads(raw), "proxy", attempts
        except urllib.error.HTTPError as exc:
            attempts.append({"rota": "proxy", "status": exc.code, "ok": False, "erro": f"HTTP {exc.code}"})
        except Exception as exc:
            attempts.append({"rota": "proxy", "status": None, "ok": False, "erro": str(exc)[:180]})
    elif allow_proxy:
        attempts.append({"rota": "proxy", "status": None, "ok": False, "erro": "INEA_PROXY_URL nao configurado"})

    last_err = "; ".join(f"{a['rota']}: {a.get('erro')}" for a in attempts)
    raise RuntimeError(f"Falha ao acessar {url} ({last_err})")


def _classify_process_categories(tipo_evento: Optional[str], tipologia: Optional[str]) -> List[str]:
    """
    Classifica a tipologia registrada em categorias padronizadas sem perder
    eventos compostos (ex.: 'Inundação-Alagamento' contribui para o tipo principal
    e também preserva a string bruta). Para soma fechada (total == soma dos tipos),
    retorna lista de categorias presentes e _primary_category escolhe a principal.
    """
    raw = _norm_key(tipo_evento or "")
    cats: List[str] = []
    if "INUNDAC" in raw:
        cats.append("Inundação")
    if "ENXURRAD" in raw:
        cats.append("Enxurrada")
    if "ALAGAMENT" in raw:
        cats.append("Alagamento")
    if any(k in raw for k in ["DESLIZAMENT", "MOVIMENTO DE MASSA", "QUEDA DE BLOCO", "QUEDA DE BARREIR", "EROSAO", "SOLAPAMENT", "TERRAS CAIDAS", "CORRIDA DE MASSA", "RASTEJO"]):
        cats.append("Movimento de Massa / Deslizamento")
    if not cats:
        tip = _norm_key(tipologia or "")
        if tip == "GEO":
            cats.append("Movimento de Massa / Deslizamento")
        elif tip == "HIDRO":
            cats.append("Outro Hidrológico")
        else:
            cats.append("Outro")
    return cats


def _primary_category(tipo_evento: Optional[str], tipologia: Optional[str]) -> str:
    """Categoria principal (1 por registro, garantindo soma exata == total_registros)."""
    raw = _norm_key(tipo_evento or "")
    # Eventos compostos hidro: prioriza o processo de maior impacto hidrodinâmico
    if "INUNDAC" in raw and "ALAGAMENT" in raw:
        return "Inundação / Alagamento"
    if "INUNDAC" in raw:
        return "Inundação"
    if "ENXURRAD" in raw:
        return "Enxurrada"
    if "ALAGAMENT" in raw:
        return "Alagamento"
    if any(k in raw for k in ["DESLIZAMENT", "MOVIMENTO DE MASSA", "QUEDA DE BLOCO", "QUEDA DE BARREIR", "EROSAO", "SOLAPAMENT", "TERRAS CAIDAS", "CORRIDA DE MASSA", "RASTEJO"]):
        return "Movimento de Massa / Deslizamento"
    tip = _norm_key(tipologia or "")
    if tip == "GEO":
        return "Movimento de Massa / Deslizamento"
    if tip == "HIDRO":
        return "Outro Hidrológico"
    return "Outro"


def _extract_human_damages(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Extrai danos humanos apenas se existirem campos populados no registro público."""
    mapping = {
        "obitos": ["danosHumanosObitos", "danosHumanosObitosTotalFinal", "danos_humanos_obitos", "danos_humanos_obitos_total_final"],
        "feridos": ["danosHumanosFeridosEnfermos", "danosHumanosFeridosEnfermosTotalFinal", "danos_humanos_feridos_enfermos"],
        "desabrigados": ["danosHumanosDesabrigados", "danosHumanosDesabrigadosTotalFinal", "danos_humanos_desabrigados"],
        "desalojados": ["danosHumanosDesalojados", "danosHumanosDesalojadosTotalFinal", "danos_humanos_desalojados"],
        "desaparecidos": ["danosHumanosDesaparecidos", "danosHumanosDesaparecidosTotalFinal", "danos_humanos_desaparecidos"],
        "afetados": ["danosHumanosAfetados", "danosHumanosTotalDeAfetados", "danos_humanos_afetados"],
    }
    found: Dict[str, Any] = {}
    for key, candidates in mapping.items():
        for cand in candidates:
            if cand in item and item[cand] not in (None, "", "SI", "NI"):
                found[key] = item[cand]
                break
    return found if found else None


def _normalize_record(item: Dict[str, Any], municipio_display: str) -> Dict[str, Any]:
    tipo_raw = (item.get("tipoEventoRegistrado") or "").strip() or "Não informado"
    tipologia = (item.get("tipologia") or "").strip() or "Não informada"
    mag = (item.get("magnitude") or "").strip().upper() or "NI"
    local_parts = []
    prec_info = (item.get("precisaoInformacoes") or "").strip()
    loc_desc = (item.get("localidadeDescricao") or "").strip()
    if prec_info:
        local_parts.append(prec_info)
    if loc_desc and _norm_key(loc_desc) != _norm_key(municipio_display) and _norm_key(loc_desc) != _norm_key(prec_info):
        local_parts.append(loc_desc)
    localizacao = " · ".join(local_parts) if local_parts else None

    nivel_rio = item.get("nivelRio")
    if isinstance(nivel_rio, (int, float)) and nivel_rio < 0:
        nivel_rio = None

    emerg = (item.get("municipioDeclarouEmergencia") or "").strip().upper() or None
    emerg_rotulo = {"S": "Sim", "N": "Não", "SI": "Sem informação", "NI": "Não informado"}.get(emerg or "", emerg)

    area_risco = (item.get("areaRiscoMapeada") or "").strip().upper() or None
    area_risco_rotulo = {"S": "Sim", "N": "Não", "SI": "Sem informação", "NI": "Não informado"}.get(area_risco or "", area_risco)

    return {
        "row_id": item.get("rowId"),
        "id_ocorrencia": item.get("idOcorrencia"),
        "data_ocorrencia": item.get("dataOcorrencia"),
        "horario_ocorrencia": item.get("horarioOcorrencia"),
        "precisao_horario": item.get("precisaoHorario"),
        "data_hora_registro": item.get("dataHoraRegistro"),
        "uf": item.get("uf") or "RJ",
        "municipio": municipio_display,
        "municipio_reindesc": item.get("cidade"),
        "codibge": str(item.get("codibge") or ""),
        "tipologia": tipologia,
        "tipo_evento_registrado": tipo_raw,
        "categoria_principal": _primary_category(tipo_raw, tipologia),
        "categorias_presentes": _classify_process_categories(tipo_raw, tipologia),
        "magnitude": mag,
        "magnitude_rotulo": MAGNITUDE_LABELS.get(mag, "Não informada"),
        "precisao_espacial": item.get("precisao"),
        "localizacao": localizacao,
        "latitude": item.get("latitude"),
        "longitude": item.get("longitude"),
        "evento_descricao": item.get("eventoDescricao"),
        "nivel_alerta_associado": item.get("nivelDescricao"),
        "declarou_emergencia": emerg,
        "declarou_emergencia_rotulo": emerg_rotulo,
        "area_risco_mapeada": area_risco,
        "area_risco_mapeada_rotulo": area_risco_rotulo,
        "nome_rio_corrego": item.get("nomeRioCorrego"),
        "nivel_rio": nivel_rio,
        "observacoes": (item.get("observacoes") or "").strip() or None,
        "id_alerta": item.get("idAlerta") if (item.get("idAlerta") or -1) > 0 else None,
        "danos_humanos": _extract_human_damages(item),
    }


def _severity_sort_key(rec: Dict[str, Any]) -> Tuple[int, int, int, int, str]:
    mag_r = MAGNITUDE_RANK.get(rec.get("magnitude") or "", 0)
    emerg_r = 1 if rec.get("declarou_emergencia") == "S" else 0
    has_damages = 1 if rec.get("danos_humanos") else 0
    niv_r = NIVEL_RANK.get((rec.get("nivel_alerta_associado") or "").strip().lower(), 0)
    dt = rec.get("data_ocorrencia") or ""
    return (has_damages, mag_r, emerg_r, niv_r, dt)


def _compute_stats(records: List[Dict[str, Any]], min_year: int, max_year: int) -> Dict[str, Any]:
    ordered_by_date = sorted(
        records,
        key=lambda r: (r.get("data_ocorrencia") or "", r.get("id_ocorrencia") or 0),
        reverse=True,
    )
    por_tipologia = {"Hidro": 0, "Geo": 0, "Outro": 0}
    por_tipo: Dict[str, int] = {}
    por_tipo_bruto: Dict[str, int] = {}
    por_magnitude = {"GP": 0, "MP": 0, "PP": 0}

    by_year: Dict[int, Dict[str, int]] = {
        y: {"ano": y, "total": 0, "hidro": 0, "geo": 0} for y in range(min_year, max_year + 1)
    }
    by_month: Dict[int, Dict[str, Any]] = {
        m: {"mes": m, "rotulo": MESES_PT[m - 1], "total": 0, "hidro": 0, "geo": 0} for m in range(1, 13)
    }

    for rec in records:
        tip = rec.get("tipologia") or "Outro"
        if tip in por_tipologia:
            por_tipologia[tip] += 1
        else:
            por_tipologia["Outro"] += 1

        cat = rec.get("categoria_principal") or "Outro"
        por_tipo[cat] = por_tipo.get(cat, 0) + 1

        raw_t = rec.get("tipo_evento_registrado") or "Não informado"
        por_tipo_bruto[raw_t] = por_tipo_bruto.get(raw_t, 0) + 1

        mag = rec.get("magnitude") or ""
        if mag in por_magnitude:
            por_magnitude[mag] += 1

        dt = rec.get("data_ocorrencia") or ""
        if len(dt) >= 7 and dt[:4].isdigit() and dt[5:7].isdigit():
            y = int(dt[:4])
            m = int(dt[5:7])
            if y not in by_year:
                by_year[y] = {"ano": y, "total": 0, "hidro": 0, "geo": 0}
            by_year[y]["total"] += 1
            if tip == "Hidro":
                by_year[y]["hidro"] += 1
            elif tip == "Geo":
                by_year[y]["geo"] += 1
            if 1 <= m <= 12:
                by_month[m]["total"] += 1
                if tip == "Hidro":
                    by_month[m]["hidro"] += 1
                elif tip == "Geo":
                    by_month[m]["geo"] += 1

    por_tipo_ordenado = [
        {"tipo": k, "total": v}
        for k, v in sorted(por_tipo.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    por_tipo_bruto_ordenado = [
        {"tipo": k, "total": v}
        for k, v in sorted(por_tipo_bruto.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    por_ano = [by_year[y] for y in sorted(by_year.keys())]
    por_mes = [by_month[m] for m in range(1, 13)]

    ranked_severe = sorted(records, key=_severity_sort_key, reverse=True)
    evento_mais_recente = ordered_by_date[0] if ordered_by_date else None
    eventos_mais_graves = ranked_severe[:5]

    return {
        "total_registros": len(records),
        "por_tipologia": {
            "Hidro": por_tipologia["Hidro"],
            "Geo": por_tipologia["Geo"],
            **({"Outro": por_tipologia["Outro"]} if por_tipologia["Outro"] > 0 else {}),
        },
        "por_tipo": por_tipo_ordenado,
        "por_tipo_bruto": por_tipo_bruto_ordenado,
        "por_magnitude": por_magnitude,
        "por_ano": por_ano,
        "por_mes": por_mes,
        "evento_mais_recente": evento_mais_recente,
        "eventos_mais_graves": eventos_mais_graves,
    }


def _fetch_city_records(
    city_reindesc_name: str,
    codibge: str,
    municipio_display: str,
    allow_proxy: bool,
) -> Tuple[List[Dict[str, Any]], str, List[Dict[str, Any]]]:
    records: List[Dict[str, Any]] = []
    all_attempts: List[Dict[str, Any]] = []
    route_used = "direto"
    page = 1
    page_size = 200
    while True:
        qs = urllib.parse.urlencode({
            "uf": "RJ",
            "cidade": city_reindesc_name,
            "page": page,
            "pageSize": page_size,
        })
        url = f"{API_BASE}/occurrences?{qs}"
        payload, route_used, attempts = _fetch_json(url, timeout=30, allow_proxy=allow_proxy)
        all_attempts.extend(attempts)
        items = payload.get("items") or []
        for it in items:
            # Garante correspondência estrita ao município/IBGE solicitado
            if str(it.get("codibge") or "") == codibge or _norm_key(it.get("cidade") or "") == _norm_key(city_reindesc_name):
                records.append(_normalize_record(it, municipio_display))
        total_pages = int(payload.get("totalPages") or 1)
        if page >= total_pages or not items:
            break
        page += 1
    return records, route_used, all_attempts


def _load_existing() -> Optional[Dict[str, Any]]:
    if not OUT_JSON.exists():
        return None
    try:
        return json.loads(OUT_JSON.read_text(encoding="utf-8"))
    except Exception:
        return None


def _parse_iso_utc(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except Exception:
        return None


def _should_skip_refresh(
    existing: Optional[Dict[str, Any]],
    min_interval_days: int,
    check_meta: bool,
    allow_proxy: bool,
) -> Tuple[bool, str]:
    if not existing or existing.get("status_coleta") != "ok":
        return False, "cache ausente ou nao ok"

    in_gha = os.environ.get("GITHUB_ACTIONS", "").lower() == "true"
    if in_gha and not existing.get("verificado_em_nuvem"):
        return False, "primeira verificacao direta em GitHub Actions"

    collected = _parse_iso_utc(existing.get("coletado_em_utc"))
    if not collected:
        return False, "sem timestamp de coleta"

    now_utc = datetime.now(timezone.utc)
    age_days = (now_utc - collected).total_seconds() / 86400.0
    if age_days >= min_interval_days:
        return False, f"idade {age_days:.1f}d >= {min_interval_days}d"

    if check_meta:
        # Só consulta /api/meta se última checagem foi há >= 7 dias (evita pesar em rodadas frequentes)
        last_check = _parse_iso_utc(existing.get("ultima_verificacao_meta_utc") or existing.get("coletado_em_utc"))
        check_age_days = (now_utc - last_check).total_seconds() / 86400.0 if last_check else 999.0
        if check_age_days >= 7.0:
            try:
                meta_raw, _, _ = _fetch_json(f"{API_BASE}/meta", timeout=20, allow_proxy=allow_proxy)
                meta_inner = meta_raw.get("meta") or {}
                prev_per = existing.get("periodo_coberto") or {}
                if (
                    meta_inner.get("effectiveCutoffDate") != prev_per.get("data_corte_efetiva")
                    or meta_inner.get("totalRows") != prev_per.get("total_registros_brasil")
                ):
                    return False, "novo registro ou nova data de corte detectada em /api/meta"
                existing["ultima_verificacao_meta_utc"] = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
                OUT_JSON.write_text(json.dumps(existing, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                # Não degrada cache válido em checagem periódica leve
                pass

    return True, f"historico recente ({age_days:.1f}d < {min_interval_days}d)"


def _mark_degraded_cache(existing: Optional[Dict[str, Any]], error_msg: str, attempts: List[Dict[str, Any]]) -> Dict[str, Any]:
    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc.astimezone(BRT)
    if existing:
        out = dict(existing)
        out["status_coleta"] = "degraded_cache"
        out["desatualizado"] = True
        out["erro_coleta"] = error_msg
        out["tentativa_falha_em_utc"] = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
        out["tentativa_falha_em_brt"] = now_brt.strftime("%d/%m/%Y %H:%M BRT")
        out["tentativas_coleta"] = attempts
        return out

    return {
        "schema_version": 1,
        "fonte": "CEMADEN / REINDESC — Registros de Eventos de Inundação e Deslizamentos",
        "credito": "CEMADEN / MCTI — Base Pública REINDESC",
        "portal_url": PORTAL_URL,
        "api_base": API_BASE,
        "natureza_dado": "historico_ocorrencias_passadas",
        "status_coleta": "error",
        "desatualizado": True,
        "rota_usada": "falha",
        "erro_coleta": error_msg,
        "coletado_em_utc": None,
        "coletado_em_brt": None,
        "tentativa_falha_em_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tentativa_falha_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
        "tentativas_coleta": attempts,
        "ressalva_completude": RESSALVA_COMPLETUDE,
        "danos_humanos_disponiveis": False,
        "rio_das_ostras": {"codibge": "3304524", "nome": "Rio das Ostras", "presente_no_reindesc": False, "estatisticas": _compute_stats([], 2016, now_brt.year), "registros": []},
        "redec1_regional": {"nome": "REDEC 1 — Baixadas Litorâneas", "estatisticas": _compute_stats([], 2016, now_brt.year), "resumo_por_municipio": [], "registros": []},
    }


def collect(
    force: bool = False,
    min_interval_days: int = 28,
    check_meta: bool = False,
    allow_proxy: bool = True,
    simulate_failure: bool = False,
    route_label_override: Optional[str] = None,
) -> Dict[str, Any]:
    existing = _load_existing()

    if simulate_failure:
        degraded = _mark_degraded_cache(
            existing,
            "Falha simulada para teste de resiliência (--simulate-failure)",
            [{"rota": "simulado", "status": 503, "ok": False, "erro": "Simulação controlada"}],
        )
        OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
        OUT_JSON.write_text(json.dumps(degraded, ensure_ascii=False, indent=2), encoding="utf-8")
        return degraded

    if not force:
        skip, reason = _should_skip_refresh(existing, min_interval_days, check_meta, allow_proxy)
        if skip and existing is not None:
            print(f"[REINDESC] Skip: {reason}")
            return existing

    attempts_summary: List[Dict[str, Any]] = []
    try:
        meta_raw, route_meta, att_meta = _fetch_json(f"{API_BASE}/meta", timeout=30, allow_proxy=allow_proxy)
        attempts_summary.extend(att_meta)

        opts_raw, route_opts, att_opts = _fetch_json(f"{API_BASE}/occurrences/options", timeout=30, allow_proxy=allow_proxy)
        attempts_summary.extend(att_opts)

        meta_inner = meta_raw.get("meta") or {}
        cutoff_rule = (meta_raw.get("businessRules") or {}).get("cutoff") or {}
        allowed_fields = meta_raw.get("allowedFields") or []

        implemented_fields = [
            f.get("name") for f in allowed_fields if str(f.get("implemented_now", "")).lower() == "yes"
        ]
        human_damage_impl = [
            f.get("name")
            for f in allowed_fields
            if f.get("name") in HUMAN_DAMAGE_FIELDS and str(f.get("implemented_now", "")).lower() == "yes"
        ]
        danos_humanos_disponiveis = len(human_damage_impl) > 0

        rj_cities = (opts_raw.get("cidadesPorUf") or {}).get("RJ") or []
        codibges_set = {str(c) for c in (opts_raw.get("codibges") or [])}
        rj_city_by_norm = {_norm_key(c): c for c in rj_cities}

        min_date = meta_inner.get("minDate") or "2016-01-01"
        max_date = meta_inner.get("maxDate")
        cutoff_date = meta_inner.get("effectiveCutoffDate") or cutoff_rule.get("inclusiveMaxDate")
        min_year = int(min_date[:4]) if len(min_date) >= 4 and min_date[:4].isdigit() else 2016
        end_ref = cutoff_date or max_date or datetime.now(BRT).strftime("%Y-%m-%d")
        max_year = int(end_ref[:4]) if len(end_ref) >= 4 and end_ref[:4].isdigit() else datetime.now(BRT).year

        ro_records: List[Dict[str, Any]] = []
        redec1_records: List[Dict[str, Any]] = []
        resumo_municipios: List[Dict[str, Any]] = []
        final_route = route_opts or route_meta

        for mun in REDEC1_MUNICIPIOS:
            code = mun["codibge"]
            nome = mun["nome"]
            norm_name = _norm_key(nome)
            reindesc_city = rj_city_by_norm.get(norm_name)
            present_in_base = bool(reindesc_city) or (code in codibges_set)

            mun_records: List[Dict[str, Any]] = []
            if present_in_base:
                query_city = reindesc_city or norm_name
                mun_records, r_used, _ = _fetch_city_records(query_city, code, nome, allow_proxy)
                final_route = r_used
            else:
                # Confirma explicitamente com a API que o codibge retorna 0
                qs_check = urllib.parse.urlencode({"uf": "RJ", "codibge": code, "pageSize": 5})
                chk, _, _ = _fetch_json(f"{API_BASE}/occurrences?{qs_check}", timeout=20, allow_proxy=allow_proxy)
                if (chk.get("total") or 0) > 0:
                    present_in_base = True
                    mun_records = [_normalize_record(it, nome) for it in (chk.get("items") or [])]

            mun_records.sort(key=lambda r: (r.get("data_ocorrencia") or "", r.get("id_ocorrencia") or 0), reverse=True)
            redec1_records.extend(mun_records)
            if mun["destaque"]:
                ro_records = mun_records

            hidro_n = sum(1 for r in mun_records if r.get("tipologia") == "Hidro")
            geo_n = sum(1 for r in mun_records if r.get("tipologia") == "Geo")
            mag_counts = {
                "GP": sum(1 for r in mun_records if r.get("magnitude") == "GP"),
                "MP": sum(1 for r in mun_records if r.get("magnitude") == "MP"),
                "PP": sum(1 for r in mun_records if r.get("magnitude") == "PP"),
            }
            resumo_municipios.append({
                "codibge": code,
                "nome": nome,
                "destaque": mun["destaque"],
                "presente_no_reindesc": present_in_base,
                "total_registros": len(mun_records),
                "hidro": hidro_n,
                "geo": geo_n,
                "por_magnitude": mag_counts,
                "ultimo_registro_data": mun_records[0]["data_ocorrencia"] if mun_records else None,
            })

        # Mantém Rio das Ostras primeiro, demais ordenados por total desc e nome asc
        ro_row = [m for m in resumo_municipios if m["destaque"]]
        other_rows = sorted(
            [m for m in resumo_municipios if not m["destaque"]],
            key=lambda m: (-m["total_registros"], m["nome"]),
        )
        resumo_municipios = ro_row + other_rows

        redec1_records.sort(key=lambda r: (r.get("data_ocorrencia") or "", r.get("id_ocorrencia") or 0), reverse=True)

        now_utc = datetime.now(timezone.utc)
        now_brt = now_utc.astimezone(BRT)
        in_gha = os.environ.get("GITHUB_ACTIONS", "").lower() == "true"
        rota_final = route_label_override or final_route

        ro_stats = _compute_stats(ro_records, min_year, max_year)
        redec1_stats = _compute_stats(redec1_records, min_year, max_year)

        nota_danos = (
            "Campos de danos humanos (óbitos, feridos, desabrigados e desalojados) disponíveis na base pública."
            if danos_humanos_disponiveis
            else (
                "Na API pública atual do REINDESC (/api/meta), os campos de danos humanos "
                "(óbitos, feridos, desabrigados, desalojados e afetados) constam como ainda "
                "não implementados publicamente (implemented_now: 'no'). Por isso, o portal "
                "exibe apenas os atributos efetivamente publicados na fonte (magnitude PP/MP/GP, "
                "tipologia, declaração de emergência e observações), sem estimar ou inventar vítimas."
            )
        )

        payload: Dict[str, Any] = {
            "schema_version": 1,
            "fonte": "CEMADEN / REINDESC — Registros de Eventos de Inundação e Deslizamentos",
            "credito": "CEMADEN / MCTI — Banco Público REINDESC",
            "portal_url": PORTAL_URL,
            "api_base": API_BASE,
            "natureza_dado": "historico_ocorrencias_passadas",
            "status_coleta": "ok",
            "desatualizado": False,
            "rota_usada": rota_final,
            "verificado_em_nuvem": bool(in_gha or (existing or {}).get("verificado_em_nuvem")),
            "erro_coleta": None,
            "coletado_em_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "coletado_em_brt": now_brt.strftime("%d/%m/%Y %H:%M BRT"),
            "ultima_verificacao_meta_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "tentativas_coleta": attempts_summary,
            "periodo_coberto": {
                "data_inicio": min_date,
                "data_fim_base": max_date,
                "data_corte_efetiva": cutoff_date,
                "nota_corte": cutoff_rule.get("note") or "Data de corte dinâmica: 90 dias antes da data atual.",
                "total_registros_brasil": meta_inner.get("totalRows"),
                "municipios_rj_na_base": len(rj_cities),
                "total_municipios_rj": 92,
            },
            "acesso_publico_sem_login": True,
            "danos_humanos_disponiveis": danos_humanos_disponiveis,
            "nota_danos_humanos": nota_danos,
            "campos_publicos_implementados": sorted(implemented_fields),
            "ressalva_completude": RESSALVA_COMPLETUDE,
            "rio_das_ostras": {
                "codibge": "3304524",
                "nome": "Rio das Ostras",
                "presente_no_reindesc": any(m["destaque"] and m["presente_no_reindesc"] for m in resumo_municipios),
                "observacao_local": (
                    "Rio das Ostras possui registros publicados no REINDESC/CEMADEN."
                    if ro_records
                    else (
                        "Rio das Ostras (IBGE 3304524) não possui ocorrências registradas no banco "
                        "público do REINDESC até a data de corte atual (o município não consta entre "
                        "os "
                        f"{len(rj_cities)} municípios fluminenses com registros publicados na base). "
                        "Isso não significa que não tenham ocorrido alagamentos, inundações ou "
                        "deslizamentos na cidade — indica apenas ausência de registro homologado "
                        "nesta base específica do CEMADEN."
                    )
                ),
                "estatisticas": ro_stats,
                "registros": ro_records,
            },
            "redec1_regional": {
                "nome": "REDEC 1 — Baixadas Litorâneas",
                "total_municipios_analisados": len(REDEC1_MUNICIPIOS),
                "municipios_com_registros": sum(1 for m in resumo_municipios if m["total_registros"] > 0),
                "estatisticas": redec1_stats,
                "resumo_por_municipio": resumo_municipios,
                "registros": redec1_records,
            },
        }

        OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
        OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        return payload

    except Exception as exc:
        degraded = _mark_degraded_cache(existing, str(exc), attempts_summary)
        OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
        OUT_JSON.write_text(json.dumps(degraded, ensure_ascii=False, indent=2), encoding="utf-8")
        return degraded


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor do histórico CEMADEN REINDESC (Rio das Ostras e REDEC 1)")
    parser.add_argument("--force", action="store_true", help="Força nova coleta completa ignorando intervalo mensal")
    parser.add_argument("--min-interval-days", type=int, default=28, help="Intervalo mínimo em dias entre coletas completas (padrão: 28)")
    parser.add_argument("--check-meta", action="store_true", help="Verifica /api/meta periodicamente (a cada 7d) para detectar novos registros")
    parser.add_argument("--no-proxy", action="store_true", help="Desativa tentativa de fallback via INEA_PROXY_URL")
    parser.add_argument("--route", type=str, default=None, help="Rótulo explícito da rota (ex.: tarefa_local)")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha de coleta preservando histórico em cache")
    args = parser.parse_args()

    res = collect(
        force=args.force,
        min_interval_days=args.min_interval_days,
        check_meta=args.check_meta,
        allow_proxy=not args.no_proxy,
        simulate_failure=args.simulate_failure,
        route_label_override=args.route,
    )
    ro_n = (res.get("rio_das_ostras") or {}).get("estatisticas", {}).get("total_registros", 0)
    r1_n = (res.get("redec1_regional") or {}).get("estatisticas", {}).get("total_registros", 0)
    per = res.get("periodo_coberto") or {}
    print(
        f"[REINDESC] status={res.get('status_coleta')} rota={res.get('rota_usada')} "
        f"periodo={per.get('data_inicio')}..{per.get('data_corte_efetiva')} "
        f"rio_das_ostras={ro_n} redec1={r1_n} danos_humanos={res.get('danos_humanos_disponiveis')}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
