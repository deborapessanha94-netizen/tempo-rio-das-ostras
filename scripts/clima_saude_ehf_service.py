"""
Coletor oficial da camada de Saúde Pública — Excesso de Calor para Rio das Ostras (IBGE 3304524).

Integra na mesma estrutura e sem duplicação:
1. Referência Estadual (principal quando disponível):
   Painel de Excesso de Calor da SES-RJ / CIS (https://cisshiny.saude.rj.gov.br/excesso_calor/).
   - Monitora a disponibilidade real do aplicativo Shiny sem chutar endpoints nem contornar
     qualquer proteção de acesso. Quando o aplicativo está fora do ar na origem (ex.: HTTP 500/502
     ou timeout na inicialização do Shiny Server), registra explicitamente status
     'upstream_unavailable' (ou preserva o último dado estadual bom marcado como desatualizado),
     sem inventar nível estadual e sem afetar o EHF nacional.
2. Conferência Nacional (Ministério da Saúde — SVSA/CNIE):
   Painel Clima e Saúde — modo EHF (https://clima.saude.gov.br/rj/rio-das-ostras?modo=ehf).
   - Busca sempre a data mais recente disponível (nunca fixa data na URL), coletando o dia atual
     e os próximos dias previstos (hoje + até 4 dias, base ECMWF IFS).

Regras operacionais:
- Mantém compatibilidade integral com quem já lê data/clima_saude_ehf.json (schema_version 1 -> 2)
  e com data/heat_indices.json.
- Falha independente: se uma das duas fontes falhar, a outra segue funcionando normalmente,
  com erro registrado e o dado antigo da fonte com falha marcado como desatualizado.
- Nunca tira média entre índices de saúde; quando as duas fontes estiverem ativas e divergirem,
  registra explicitamente a divergência em comparativo_fontes.
- Rota direta -> fallback via INEA_PROXY_URL (sem expor token em log).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUT_JSON = DATA_DIR / "clima_saude_ehf.json"

PORTAL_HOME_URL = "https://clima.saude.gov.br/?modo=ehf"
MUNICIPIO_URL = "https://clima.saude.gov.br/rj/rio-das-ostras?modo=ehf"
SESRJ_URL = "https://cisshiny.saude.rj.gov.br/excesso_calor/"
SESRJ_MONITORA_URL = "https://monitorar.saude.rj.gov.br/"
CD_MUN_RO = "3304524"
BRT = timezone(timedelta(hours=-3))

REQ_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,*/*",
    "Accept-Language": "pt-BR,pt;q=0.9",
}

ESCALA_OFICIAL_EHF = [
    {
        "codigo": "Normal",
        "rotulo": "Sem excesso",
        "faixa_ratio": "EHF / EHF99 < 0,85",
        "cor_hex": "#D6EDC4",
        "severidade_ordem": 0,
        "descricao": "Sem excesso de calor significativo em relação ao histórico climatológico de Rio das Ostras.",
    },
    {
        "codigo": "Baixo",
        "rotulo": "Baixo",
        "faixa_ratio": "0,85 ≤ EHF / EHF99 < 1,0",
        "cor_hex": "#E7C84A",
        "severidade_ordem": 1,
        "descricao": "Excesso de calor de baixa intensidade; atenção a grupos vulneráveis (idosos, crianças, gestantes e trabalhadores ao ar livre).",
    },
    {
        "codigo": "Severo",
        "rotulo": "Severo",
        "faixa_ratio": "1,0 ≤ EHF / EHF99 < 3,0",
        "cor_hex": "#F97316",
        "severidade_ordem": 2,
        "descricao": "Excesso de calor severo (igual ou acima do percentil 99 histórico local); risco elevado para saúde pública.",
    },
    {
        "codigo": "Extremo",
        "rotulo": "Extremo",
        "faixa_ratio": "EHF / EHF99 ≥ 3,0",
        "cor_hex": "#C62828",
        "severidade_ordem": 3,
        "descricao": "Excesso de calor extremo (3× ou mais acima do limiar histórico local); alto risco de estresse térmico e agravos à saúde.",
    },
]

CLASSE_META = {c["codigo"]: c for c in ESCALA_OFICIAL_EHF}

ORIENTACOES_SAUDE_OFICIAIS = [
    "Beba água com frequência ao longo do dia, mesmo sem sentir sede.",
    "Evite atividades físicas intensas ao ar livre nos horários de maior calor (especialmente entre 11h e 15h).",
    "Use roupas leves, claras, protetor solar e permaneça em locais ventilados ou sombreados sempre que possível.",
    "Redobre a atenção com idosos, crianças pequenas, gestantes, pessoas com doenças crônicas e trabalhadores expostos ao sol.",
    "Em caso de mal-estar, tontura, dor de cabeça forte ou sinais de desidratação, procure atendimento em uma unidade de saúde (ou SAMU 192).",
]


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _fmt_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _fmt_brt(dt: datetime) -> str:
    return dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")


def _fmt_date_br(iso_str: str | None) -> str | None:
    if not iso_str:
        return None
    try:
        return date.fromisoformat(iso_str[:10]).strftime("%d/%m/%Y")
    except Exception:
        return iso_str


def _proxy_base() -> str:
    return (os.environ.get("INEA_PROXY_URL") or "").strip()


def _sanitize_err(exc: Exception | str) -> str:
    msg = str(exc)
    pbase = _proxy_base()
    if pbase:
        msg = msg.replace(pbase, "[INEA_PROXY_URL]")
    if "token=" in msg:
        msg = msg.split("token=")[0] + "token=[REDACTED]"
    return msg[:240]


def _load_existing_cache() -> dict:
    if OUT_JSON.exists():
        try:
            return json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def fetch_html(url: str, *, allow_proxy: bool = True, timeout: int = 25) -> tuple[str, str]:
    ctx = _ssl_context()
    last_err = None
    try:
        req = urllib.request.Request(url, headers=REQ_HEADERS)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return r.read().decode("utf-8", errors="replace"), "direto"
    except Exception as exc:
        last_err = exc

    pbase = _proxy_base() if allow_proxy else ""
    if pbase:
        try:
            sep = "&" if "?" in pbase else "?"
            purl = f"{pbase}{sep}url={urllib.parse.quote(url, safe='')}"
            req = urllib.request.Request(purl, headers={"User-Agent": REQ_HEADERS["User-Agent"]})
            with urllib.request.urlopen(req, timeout=timeout + 8, context=ctx) as r:
                return r.read().decode("utf-8", errors="replace"), "proxy"
        except Exception as exc:
            last_err = exc

    raise RuntimeError(_sanitize_err(last_err))


def _js_obj_to_dict(raw_obj: str) -> dict:
    """Converte objeto JS simples embutido no SSR ($R[n]={...}) para dict Python."""
    s = raw_obj.strip()
    s = re.sub(r"\bvoid 0\b", "null", s)
    s = re.sub(r"!0\b", "true", s)
    s = re.sub(r"!1\b", "false", s)
    # Coloca aspas em chaves JS sem aspas (ex.: cd_mun:"3304524" -> "cd_mun":"3304524")
    s = re.sub(r'([{\s,])([A-Za-z_][A-Za-z0-9_]*)\s*:', r'\1"\2":', s)
    return json.loads(s)


def _extract_balanced_brace(text: str, start_brace_idx: int) -> str:
    depth = 0
    in_str = False
    esc = False
    for i in range(start_brace_idx, len(text)):
        ch = text[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        else:
            if ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    return text[start_brace_idx : i + 1]
    raise ValueError("Chave JSON desbalanceada no SSR")


def parse_clima_saude_html(html: str) -> dict:
    """Extrai operationalWindow, profile, risco e weeklySection de Rio das Ostras do SSR oficial."""
    m_ow = re.search(r"operationalWindow:\$R\[\d+\]=(\{[^}]+\})", html)
    if not m_ow:
        raise ValueError("operationalWindow não encontrado no HTML do painel Clima e Saúde")
    op_win = _js_obj_to_dict(m_ow.group(1))

    m_prof = re.search(r'profile:\$R\[\d+\]=(\{cd_mun:"' + CD_MUN_RO + r'".*?\})', html)
    if not m_prof:
        raise ValueError(f"Perfil do município {CD_MUN_RO} não encontrado no HTML do painel Clima e Saúde")
    profile = _js_obj_to_dict(_extract_balanced_brace(html, m_prof.start(1)))

    risco = {}
    m_risco = re.search(r'risco:\$R\[\d+\]=(\{cd_mun:"' + CD_MUN_RO + r'".*?\})', html)
    if m_risco:
        try:
            risco = _js_obj_to_dict(_extract_balanced_brace(html, m_risco.start(1)))
        except Exception:
            risco = {}

    weekly_days: list[dict] = []
    m_wk = re.search(r"weeklySection:\$R\[\d+\]=\{data:\$R\[\d+\]=\[(.*?)\],error:", html, re.S)
    if m_wk:
        raw_arr = m_wk.group(1)
        for m_item in re.finditer(r"\$R\[\d+\]=(\{[^}]+\})", raw_arr):
            try:
                weekly_days.append(_js_obj_to_dict(m_item.group(1)))
            except Exception:
                continue

    if not weekly_days:
        raise ValueError("weeklySection de Rio das Ostras não encontrada no HTML do painel Clima e Saúde")

    ts_by_date: dict[str, dict] = {}
    for m_ts in re.finditer(r'\{cd_mun:"' + CD_MUN_RO + r'",nm_mun:"Rio das Ostras"[^}]+\}', html):
        try:
            obj = _js_obj_to_dict(m_ts.group(0))
            if obj.get("data"):
                ts_by_date[obj["data"]] = obj
        except Exception:
            continue

    return {
        "operational_window": op_win,
        "profile": profile,
        "risco": risco,
        "weekly_days": weekly_days,
        "ts_by_date": ts_by_date,
    }


def _round_or_none(v, ndigits=2):
    if v is None:
        return None
    try:
        return round(float(v), ndigits)
    except Exception:
        return None


def _age_hours_from_iso(utc_iso: str | None, now_utc: datetime) -> float | None:
    if not utc_iso:
        return None
    try:
        dt = datetime.fromisoformat(str(utc_iso).replace("Z", "+00:00"))
        return round(max(0.0, (now_utc - dt).total_seconds() / 3600.0), 1)
    except Exception:
        return None


def collect_ses_rj_status(
    *,
    old_ses: dict | None,
    now_utc: datetime,
    allow_proxy: bool = True,
    simulate_failure: bool = False,
    timeout: int = 18,
) -> dict:
    """
    Verifica a disponibilidade real do painel Shiny estadual da SES-RJ
    (https://cisshiny.saude.rj.gov.br/excesso_calor/) sem chutar endpoints nem contornar
    proteções. Preserva cache anterior marcado como desatualizado se existir; nunca inventa nível.
    """
    old = dict(old_ses or {})
    base_meta = {
        "fonte": "Secretaria de Estado de Saúde do RJ (SES-RJ / CIS) — Painel Excesso de Calor",
        "papel": "referencia_estadual_principal",
        "portal_url": SESRJ_URL,
        "monitora_rj_url": SESRJ_MONITORA_URL,
        "municipio": {
            "cd_mun": CD_MUN_RO,
            "nome": "Rio das Ostras",
            "uf": "RJ",
            "regiao_saude": "Baixada Litorânea",
        },
        "ultima_verificacao_utc": _fmt_utc(now_utc),
        "ultima_verificacao_brt": _fmt_brt(now_utc),
    }

    if simulate_failure:
        has_prev = bool(old.get("hoje"))
        return {
            **old,
            **base_meta,
            "disponivel": has_prev,
            "status_coleta": "degraded_cache" if has_prev else "upstream_unavailable",
            "desatualizado": True,
            "rota_usada": old.get("rota_usada") or "direto",
            "http_status": None,
            "idade_horas": _age_hours_from_iso(old.get("ultima_coleta_sucesso_utc"), now_utc),
            "erro_coleta": "Falha simulada SES-RJ (--simulate-failure-sesrj) para teste de resiliência",
            "nota_status": (
                "Coleta estadual SES-RJ em falha simulada; o EHF nacional (Ministério da Saúde) segue ativo como conferência."
            ),
            "hoje": old.get("hoje"),
            "proximos_dias": old.get("proximos_dias") or [],
            "escala_oficial": old.get("escala_oficial") or [],
            "orientacoes_oficiais": old.get("orientacoes_oficiais") or [],
        }

    ctx = _ssl_context()
    http_status = None
    rota = "direto"
    err_msg = None
    body = ""

    try:
        req = urllib.request.Request(SESRJ_URL, headers=REQ_HEADERS)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            http_status = getattr(resp, "status", 200)
            body = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        http_status = exc.code
        snippet = ""
        try:
            raw_err = exc.read().decode("utf-8", errors="replace")
            if "The application failed to start" in raw_err:
                snippet = " (Shiny Server: The application failed to start / took too long to respond)"
            elif "502 Bad Gateway" in raw_err:
                snippet = " (nginx: 502 Bad Gateway na inicialização do Shiny)"
        except Exception:
            pass
        err_msg = f"HTTP {exc.code} {exc.reason}{snippet}"
        # Só tenta proxy se houver bloqueio de IP de nuvem (403/429), não para 500/502 do próprio Shiny
        if exc.code in (403, 429) and allow_proxy and _proxy_base():
            try:
                body, rota = fetch_html(SESRJ_URL, allow_proxy=True, timeout=timeout)
                http_status = 200
                err_msg = None
            except Exception as pexc:
                err_msg = f"HTTP {exc.code} direto; proxy falhou: {_sanitize_err(pexc)}"
    except Exception as exc:
        err_msg = f"{type(exc).__name__}: {_sanitize_err(exc)}"

    if err_msg is None and body:
        if "The application failed to start" in body or "502 Bad Gateway" in body:
            err_msg = "Shiny Server retornou página de erro de inicialização (The application failed to start)"
        else:
            # Painel respondeu HTTP 200 com HTML real! Não chutamos parser: sinalizamos para inspeção/ativação segura.
            has_prev = bool(old.get("hoje"))
            return {
                **old,
                **base_meta,
                "disponivel": has_prev,
                "status_coleta": "online_pending_parser",
                "desatualizado": not has_prev,
                "rota_usada": rota,
                "http_status": http_status,
                "idade_horas": _age_hours_from_iso(old.get("ultima_coleta_sucesso_utc"), now_utc),
                "erro_coleta": None,
                "nota_status": (
                    "O aplicativo Shiny da SES-RJ voltou a responder HTTP 200 e está pronto para inspeção dos campos/escala oficiais e ativação do extrator estadual."
                ),
                "hoje": old.get("hoje"),
                "proximos_dias": old.get("proximos_dias") or [],
                "escala_oficial": old.get("escala_oficial") or [],
                "orientacoes_oficiais": old.get("orientacoes_oficiais") or [],
            }

    # Origem indisponível: preserva último cache bom marcado como desatualizado, sem inventar nível
    has_prev = bool(old.get("hoje"))
    return {
        **old,
        **base_meta,
        "disponivel": False,
        "status_coleta": "degraded_cache" if has_prev else "upstream_unavailable",
        "desatualizado": True,
        "rota_usada": rota,
        "http_status": http_status,
        "idade_horas": _age_hours_from_iso(old.get("ultima_coleta_sucesso_utc"), now_utc),
        "erro_coleta": err_msg or "Painel estadual SES-RJ indisponível na origem",
        "nota_status": (
            "O painel oficial de Excesso de Calor da SES-RJ (cisshiny.saude.rj.gov.br/excesso_calor/) "
            "está temporariamente indisponível na origem (erro na inicialização do servidor Shiny). "
            "Enquanto o serviço estadual não é restabelecido, exibimos o EHF nacional oficial do Ministério da Saúde "
            "como referência ativa — sem inventar nível estadual."
        ),
        "hoje": old.get("hoje"),
        "proximos_dias": old.get("proximos_dias") or [],
        "escala_oficial": old.get("escala_oficial") or [],
        "orientacoes_oficiais": old.get("orientacoes_oficiais") or [],
    }


def _build_sources_comparison(ses_rj: dict, ehf_hoje: dict | None, ehf_stale: bool) -> dict:
    """Compara SES-RJ (principal) x Clima e Saúde MS (conferência) sem tirar média."""
    ses_ok = bool(ses_rj.get("disponivel") and not ses_rj.get("desatualizado") and ses_rj.get("hoje"))
    ehf_ok = bool(ehf_hoje and not ehf_stale)

    if ses_ok and ehf_ok:
        ses_ord = int((ses_rj.get("hoje") or {}).get("severidade_ordem") or 0)
        ehf_ord = int((ehf_hoje or {}).get("severidade_ordem") or 0)
        ses_lbl = (ses_rj.get("hoje") or {}).get("severidade_label") or "--"
        ehf_lbl = (ehf_hoje or {}).get("severidade_label") or "--"
        divergem = ses_ord != ehf_ord
        if divergem:
            resumo = (
                f"Divergência entre as duas fontes oficiais: o painel estadual SES-RJ indica '{ses_lbl}' "
                f"(referência principal para Rio das Ostras), enquanto o EHF nacional do Ministério da Saúde "
                f"indica '{ehf_lbl}'. Os dois níveis são exibidos separadamente, sem média."
            )
        else:
            resumo = (
                f"Convergência entre o painel estadual SES-RJ ('{ses_lbl}') e o EHF nacional do Ministério da Saúde ('{ehf_lbl}') para Rio das Ostras."
            )
        return {
            "fonte_ativa_principal": "ses_rj",
            "ambas_disponiveis": True,
            "divergem": divergem,
            "resumo": resumo,
        }

    if ehf_ok and not ses_ok:
        ehf_lbl = (ehf_hoje or {}).get("severidade_label") or "--"
        return {
            "fonte_ativa_principal": "nacional_ehf_contingencia",
            "ambas_disponiveis": False,
            "divergem": False,
            "resumo": (
                f"Painel estadual SES-RJ indisponível na origem no momento; a referência oficial ativa de saúde "
                f"é o EHF nacional do Ministério da Saúde ('{ehf_lbl}' hoje)."
            ),
        }

    if ses_ok and not ehf_ok:
        ses_lbl = (ses_rj.get("hoje") or {}).get("severidade_label") or "--"
        return {
            "fonte_ativa_principal": "ses_rj",
            "ambas_disponiveis": False,
            "divergem": False,
            "resumo": (
                f"Referência estadual SES-RJ ativa ('{ses_lbl}' hoje); o EHF nacional do Ministério da Saúde "
                f"está temporariamente desatualizado."
            ),
        }

    return {
        "fonte_ativa_principal": "nenhuma_atualizada",
        "ambas_disponiveis": False,
        "divergem": False,
        "resumo": (
            "As duas fontes oficiais de excesso de calor (SES-RJ e Ministério da Saúde) estão indisponíveis ou "
            "desatualizadas nesta coleta; consulte a sensação térmica e os avisos do INMET enquanto a sincronização se normaliza."
        ),
    }


def _build_portal_cross_check(
    hoje_rec: dict | None,
    proximos: list[dict],
    limiares: dict,
) -> dict:
    """Cruza o EHF oficial do Ministério da Saúde com heat_indices.json, avisos INMET e CPTEC."""
    heat_hoje = None
    heat_max_ic_prox = None
    heat_cor_hoje = None
    local_stations = None
    try:
        hi = json.loads((DATA_DIR / "heat_indices.json").read_text(encoding="utf-8"))
        prev8 = hi.get("previsao_8dias_calor") or []
        hoje_iso = (hoje_rec or {}).get("data_iso")
        heat_hoje = next((d for d in prev8 if d.get("data_iso") == hoje_iso), prev8[0] if prev8 else None)
        if heat_hoje:
            heat_cor_hoje = heat_hoje.get("cor_nome") or heat_hoje.get("cor_nivel")
        prox_isos = {p["data_iso"] for p in proximos}
        prox_ics = [float(d.get("ic_max_c")) for d in prev8 if d.get("data_iso") in prox_isos and d.get("ic_max_c") is not None]
        if prox_ics:
            heat_max_ic_prox = round(max(prox_ics), 1)
        loc = hi.get("ses_rj_ehf_local") or {}
        if loc:
            local_stations = {
                "dias_observados_base": loc.get("dias_observados_base"),
                "t30d_estacoes_media_c": _round_or_none(loc.get("t30d_estacoes_media_c"), 1),
                "t3d_media_c": _round_or_none((loc.get("hoje") or {}).get("t3d_media_c"), 1),
                "tmax_3d_media_c": _round_or_none((loc.get("hoje") or {}).get("tmax_3d_media_c"), 1),
            }
    except Exception:
        pass

    avisos_calor_inmet = []
    try:
        av = json.loads((DATA_DIR / "inmet_avisos.json").read_text(encoding="utf-8"))
        for a in (av if isinstance(av, list) else []):
            if isinstance(a, dict) and a.get("eh_direto_ostras"):
                desc = str(a.get("descricao") or a.get("evento") or "")
                if any(k in desc.lower() for k in ("onda de calor", "calor", "temperatura")):
                    avisos_calor_inmet.append(f"{desc} ({a.get('severidade') or a.get('cor_nome') or ''})".strip())
    except Exception:
        pass

    ehf_hoje_cod = (hoje_rec or {}).get("severidade_codigo") or "Normal"
    ehf_hoje_lbl = (hoje_rec or {}).get("severidade_label") or "Sem excesso"
    ehf_max_prox = max((p.get("ehf") or 0.0 for p in proximos), default=0.0)
    ord_max_prox = max((p.get("severidade_ordem") or 0 for p in proximos), default=0)
    pior_prox = max(proximos, key=lambda p: (p.get("severidade_ordem") or 0, p.get("ehf") or 0.0), default=None)

    partes = []
    if heat_hoje:
        ic_h = heat_hoje.get("ic_max_c")
        tmax_h = heat_hoje.get("t_max_c")
        if ord_max_prox >= 2 and (tmax_h is not None and float(tmax_h) < 34.0):
            partes.append(
                f"Mesmo sem máxima extrema isolada ({tmax_h:.0f}°C), o EHF elevado indica calor acumulado nos últimos dias e noites quentes acima do padrão histórico local (T média p95 de {limiares.get('tmean_p95_c', 28.8):.1f}°C)."
            )
        elif ehf_hoje_cod == "Normal" and ic_h is not None and float(ic_h) >= 36.0:
            partes.append(
                f"Hoje a sensação térmica/IC local chega a {float(ic_h):.0f}°C ({heat_cor_hoje or 'calor elevado'}) pelo abafamento no pico da tarde, enquanto o EHF oficial segue em '{ehf_hoje_lbl}' — pois o EHF avalia a persistência de 3 dias de temperatura média acima do extremo histórico de Rio das Ostras ({limiares.get('tmean_p95_c', 28.8):.1f}°C), não apenas o pico horário."
            )
        else:
            partes.append(
                f"Sensação térmica prevista de até {float(ic_h):.0f}°C ({heat_cor_hoje or 'monitoramento'}) em sintonia com o EHF oficial ({ehf_hoje_lbl})."
                if ic_h is not None
                else f"EHF oficial em '{ehf_hoje_lbl}' para hoje."
            )

    if pior_prox and (pior_prox.get("severidade_ordem", 0) >= 1 or ehf_max_prox > 0):
        if pior_prox.get("severidade_ordem", 0) >= 1:
            partes.append(
                f"Nos próximos dias, o maior nível EHF previsto é '{pior_prox['severidade_label']}' em {pior_prox['data_br']} (EHF {pior_prox['ehf']:.2f})."
            )
        else:
            partes.append(
                f"Nos próximos dias, o EHF volta a ficar positivo em {pior_prox['data_br']} (EHF {pior_prox['ehf']:.2f}, ainda na faixa 'Sem excesso' na régua EHF99), acompanhando a subida da temperatura média."
            )
    else:
        partes.append("Para os próximos dias da janela operacional (ECMWF), o painel mantém nível 'Sem excesso' em Rio das Ostras.")

    if avisos_calor_inmet:
        partes.append(f"Aviso de onda de calor ativo no INMET para Rio das Ostras: {'; '.join(avisos_calor_inmet)}.")
    else:
        partes.append("Sem aviso ativo de onda de calor do INMET para Rio das Ostras no momento.")

    return {
        "disponivel": True,
        "sensacao_termica_hoje_max_c": _round_or_none((heat_hoje or {}).get("ic_max_c"), 1),
        "sensacao_termica_prox_max_c": heat_max_ic_prox,
        "cor_nivel_hoje": heat_cor_hoje,
        "avisos_onda_calor_inmet": avisos_calor_inmet,
        "estacoes_locais_apoio": local_stations,
        "explicacao_ehf_vs_sensacao": (
            "A sensação térmica (IC) mede o desconforto instantâneo de calor + umidade no pico da tarde; "
            "já o EHF do Ministério da Saúde mede o estresse térmico acumulado em janelas de 3 dias (incluindo noites quentes) "
            "comparado ao extremo histórico do próprio município e aos últimos 30 dias."
        ),
        "texto": " ".join(partes),
    }


def _build_degraded_national(old: dict, err_msg: str, now_utc: datetime) -> dict:
    payload = dict(old)
    payload["schema_version"] = 2
    payload["atualizado_em_utc"] = _fmt_utc(now_utc)
    payload["atualizado_em_brt"] = _fmt_brt(now_utc)
    payload["status_coleta"] = "degraded_cache" if payload.get("hoje") else "error"
    payload["desatualizado"] = True
    payload["erro_coleta"] = err_msg
    age = _age_hours_from_iso(payload.get("ultima_coleta_sucesso_utc"), now_utc)
    if age is not None:
        payload["idade_horas"] = age
    return payload


def collect_clima_saude_ehf(
    *,
    allow_proxy: bool = True,
    simulate_failure: bool = False,
    simulate_failure_ehf: bool = False,
    simulate_failure_sesrj: bool = False,
) -> dict:
    now_utc = datetime.now(timezone.utc)
    now_brt_date = now_utc.astimezone(BRT).date()
    old_cache = _load_existing_cache()

    fail_ehf = simulate_failure or simulate_failure_ehf
    fail_ses = simulate_failure or simulate_failure_sesrj

    # 1. Coleta/monitoramento independente da SES-RJ (referência estadual)
    ses_rj = collect_ses_rj_status(
        old_ses=old_cache.get("ses_rj"),
        now_utc=now_utc,
        allow_proxy=allow_proxy,
        simulate_failure=fail_ses,
    )

    # 2. Coleta independente do EHF Nacional (Ministério da Saúde)
    if fail_ehf:
        payload = _build_degraded_national(
            old_cache,
            "Falha simulada EHF nacional (--simulate-failure-ehf) para teste de resiliência",
            now_utc,
        )
    else:
        try:
            html, rota = fetch_html(MUNICIPIO_URL, allow_proxy=allow_proxy, timeout=25)
            parsed = parse_clima_saude_html(html)
        except Exception as exc:
            payload = _build_degraded_national(
                old_cache,
                f"Falha ao coletar {MUNICIPIO_URL}: {exc}",
                now_utc,
            )
        else:
            op_win = parsed["operational_window"]
            profile = parsed["profile"]
            risco = parsed["risco"]
            weekly_days = parsed["weekly_days"]
            ts_by_date = parsed["ts_by_date"]

            ehf99 = float(profile.get("ehf99") or 9.3385)
            limiares = {
                "tmean_p95_c": _round_or_none(profile.get("tmean_p95"), 2),
                "tmean_p99_c": _round_or_none(profile.get("tmean_p99"), 2),
                "ehf99": _round_or_none(ehf99, 2),
                "ehf85": _round_or_none(profile.get("ehf85"), 2),
                "tmax_pico_p75_c": _round_or_none(risco.get("tmax_pico_p75") or profile.get("tmax_pico_p75"), 2),
                "geoses": _round_or_none(profile.get("geoses"), 3),
            }

            serie_norm: list[dict] = []
            for row in weekly_days:
                iso = str(row.get("date") or "")
                if not iso:
                    continue
                ts_extra = ts_by_date.get(iso) or {}
                ehf_val = round(float(row.get("ehf") or 0.0), 2)
                ratio_val = ts_extra.get("ratio")
                if ratio_val is None and ehf99 > 0:
                    ratio_val = ehf_val / ehf99
                cls_code = str(row.get("classification") or ts_extra.get("classification_alerta") or "Normal")
                meta = CLASSE_META.get(cls_code, CLASSE_META["Normal"])
                serie_norm.append({
                    "data_iso": iso,
                    "data_br": _fmt_date_br(iso),
                    "ehf": ehf_val,
                    "ratio_ehf99": _round_or_none(ratio_val, 3),
                    "ehi_sig": _round_or_none(ts_extra.get("ehi_sig"), 2),
                    "ehi_accl": _round_or_none(ts_extra.get("ehi_accl"), 2),
                    "severidade_codigo": meta["codigo"],
                    "severidade_label": meta["rotulo"],
                    "severidade_cor": meta["cor_hex"],
                    "severidade_ordem": meta["severidade_ordem"],
                    "tmin_c": _round_or_none(row.get("tmin"), 1),
                    "tmean_c": _round_or_none(row.get("tmean"), 2),
                    "tmax_c": _round_or_none(row.get("tmax"), 1),
                    "regime": str(row.get("regime") or "operacional"),
                    "eh_hoje_painel": bool(row.get("isToday")),
                    "eh_previsao": bool(row.get("isForecast")),
                })

            serie_norm.sort(key=lambda x: x["data_iso"])

            hoje_iso_brt = now_brt_date.isoformat()
            hoje_rec = (
                next((x for x in serie_norm if x["data_iso"] == hoje_iso_brt), None)
                or next((x for x in serie_norm if x["eh_hoje_painel"]), None)
                or (serie_norm[-1] if serie_norm else None)
            )
            ref_iso = (hoje_rec or {}).get("data_iso") or str(profile.get("dataDate") or op_win.get("latestAvailableDate") or hoje_iso_brt)
            proximos_dias = [x for x in serie_norm if x["data_iso"] >= ref_iso]
            recentes_observados = [x for x in serie_norm if x["data_iso"] < ref_iso][-5:]

            resolved_at_utc = op_win.get("resolvedAt")
            idade_horas = _age_hours_from_iso(resolved_at_utc, now_utc) or 0.0

            latest_avail = op_win.get("latestAvailableDate")
            stale_by_date = False
            if latest_avail:
                try:
                    lag_days = (now_brt_date - date.fromisoformat(str(latest_avail)[:10])).days
                    if lag_days > 2:
                        stale_by_date = True
                        idade_horas = max(idade_horas, round(lag_days * 24.0, 1))
                except Exception:
                    pass

            max_ordem_prox = max((x["severidade_ordem"] for x in proximos_dias), default=0)
            nivel_alto_ativo = max_ordem_prox >= 2
            nivel_elevado_ativo = max_ordem_prox >= 1
            cruzamento = _build_portal_cross_check(hoje_rec, proximos_dias, limiares)

            payload = {
                "schema_version": 2,
                "fonte": "Ministério da Saúde (SVSA/CNIE) — Painel Clima e Saúde (clima.saude.gov.br)",
                "portal_url": MUNICIPIO_URL,
                "portal_home_url": PORTAL_HOME_URL,
                "modo": "ehf",
                "modo_descricao": "Excess Heat Factor (Fator de Excesso de Calor) — Monitoramento Operacional EHF99 com régua de alerta (ECMWF IFS)",
                "municipio": {
                    "cd_mun": CD_MUN_RO,
                    "nome": profile.get("nm_mun") or "Rio das Ostras",
                    "uf": profile.get("sigla_uf") or "RJ",
                    "regiao": profile.get("nm_regiao") or "Sudeste",
                },
                "data_referencia_iso": ref_iso,
                "data_referencia_br": _fmt_date_br(ref_iso),
                "janela_operacional": {
                    "min_date": op_win.get("minDate"),
                    "ultima_consolidada_iso": op_win.get("latestAvailableDate"),
                    "ultima_consolidada_br": _fmt_date_br(op_win.get("latestAvailableDate")),
                    "previsao_ate_iso": op_win.get("forecastMaxDate"),
                    "previsao_ate_br": _fmt_date_br(op_win.get("forecastMaxDate")),
                    "resolvido_em_utc": resolved_at_utc,
                    "frequencia_atualizacao": "Diária (consolidada após 04h BRT; previsão de hoje + até 4 dias via ECMWF IFS)",
                },
                "atualizado_em_utc": _fmt_utc(now_utc),
                "atualizado_em_brt": _fmt_brt(now_utc),
                "ultima_coleta_sucesso_utc": _fmt_utc(now_utc),
                "idade_horas": idade_horas,
                "status_coleta": "stale_upstream" if stale_by_date else "ok",
                "desatualizado": stale_by_date,
                "rota_usada": rota,
                "erro_coleta": (
                    f"Painel Clima e Saúde com data consolidada atrasada ({latest_avail})"
                    if stale_by_date
                    else None
                ),
                "nivel_alto_ativo": nivel_alto_ativo,
                "nivel_elevado_ativo": nivel_elevado_ativo,
                "limiares_municipio": limiares,
                "hoje": hoje_rec,
                "proximos_dias": proximos_dias,
                "observados_recentes": recentes_observados,
                "outros_modos_painel": {
                    "risco_combinado_disponivel": True,
                    "risco_combinado_url": "https://clima.saude.gov.br/rj/rio-das-ostras?modo=risco",
                    "descricao": "Modo Risco Combinado (50% EHF + 50% vulnerabilidade social GeoSES/FSP-USP, escala de 5 níveis: Sem Risco, Baixo, Moderado, Alto, Muito Alto).",
                    "snapshot_risco_hoje": {
                        "risco_classe": risco.get("risco_classe"),
                        "geoses": limiares.get("geoses"),
                        "vulnerabilidade": _round_or_none(risco.get("vulnerabilidade"), 3),
                    } if risco else None,
                },
                "escala_oficial_ehf": ESCALA_OFICIAL_EHF,
                "cruzamento_portal": cruzamento,
                "orientacoes_saude": ORIENTACOES_SAUDE_OFICIAIS,
            }

    # 3. Anexa a camada estadual SES-RJ e o comparativo unificado sem alterar as chaves legadas
    payload["ses_rj"] = ses_rj
    payload["status_fontes"] = {
        "ses_rj": ses_rj.get("status_coleta"),
        "nacional_ehf": payload.get("status_coleta"),
    }
    payload["comparativo_fontes"] = _build_sources_comparison(
        ses_rj,
        payload.get("hoje"),
        bool(payload.get("desatualizado")),
    )

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor unificado de Excesso de Calor (SES-RJ + Clima e Saúde/MS) para Rio das Ostras")
    parser.add_argument("--no-proxy", action="store_true", help="Desabilita fallback via INEA_PROXY_URL")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha das duas fontes para teste")
    parser.add_argument("--simulate-failure-ehf", action="store_true", help="Simula falha apenas do EHF nacional (MS)")
    parser.add_argument("--simulate-failure-sesrj", action="store_true", help="Simula falha apenas do painel estadual (SES-RJ)")
    args = parser.parse_args()

    res = collect_clima_saude_ehf(
        allow_proxy=not args.no_proxy,
        simulate_failure=args.simulate_failure,
        simulate_failure_ehf=args.simulate_failure_ehf,
        simulate_failure_sesrj=args.simulate_failure_sesrj,
    )
    h = res.get("hoje") or {}
    prox = res.get("proximos_dias") or []
    prox_str = ", ".join(f"{p['data_br']}={p['ehf']}({p['severidade_label']})" for p in prox)
    ses = res.get("ses_rj") or {}
    print(
        f"[CLIMA E SAUDE EHF] nacional={res.get('status_coleta')}({res.get('rota_usada')}) "
        f"ref={res.get('data_referencia_br')} hoje={h.get('ehf')}({h.get('severidade_label')}) "
        f"dias=[{prox_str}] desatualizado={res.get('desatualizado')}"
    )
    print(
        f"[SES-RJ EXCESSO CALOR] status={ses.get('status_coleta')} http={ses.get('http_status')} "
        f"disponivel={ses.get('disponivel')} desatualizado={ses.get('desatualizado')}"
        + (f" erro={ses.get('erro_coleta')}" if ses.get("erro_coleta") else "")
    )
    if res.get("erro_coleta"):
        print(f"[CLIMA E SAUDE EHF] aviso nacional: {res['erro_coleta']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
