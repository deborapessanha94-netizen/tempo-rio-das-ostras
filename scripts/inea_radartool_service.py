"""
Coletor dedicado do INEA RadarTool / Alerta de Cheias RJ (https://radartool.inea.rj.gov.br/radar-tool/).

Lê o estágio operacional oficial dos municípios monitorados pelo INEA via:
  https://radartool.inea.rj.gov.br/radar-tool/status_municipios.php

Regras operacionais (sem cache velho silencioso!):
- Rota de coleta: tenta direto primeiro (IP residencial/local); em falha/timeout (ex.: IP de nuvem
  no GitHub Actions), tenta automaticamente via INEA_PROXY_URL (sem nunca registrar URL/token em log).
- Guarda no data/radartool_cache.json, mantendo retrocompatibilidade total:
  * estagio, estagio_indice, disponivel, atualizado_em, url (campos legados)
  * coletado_em_utc / brt, horario_dado_utc / brt, idade_minutos, validade_minutos (120 min)
  * status_coleta ("ok" | "stale_source" | "degraded_cache" | "error"), desatualizado (bool)
  * rota_usada ("direto" | "proxy" | null), erro_coleta, tentativas_coleta
  * vizinhos_bacia (Macaé, Silva Jardim, Campos dos Goytacazes) e total_municipios_monitorados
- Se a coleta falhar OU se o timestamp generated_at devolvido pelo INEA tiver mais de 120 minutos,
  marca explicitamente desatualizado=True, disponivel=False e status_coleta="degraded_cache" / "stale_source",
  preservando o último valor apenas como referência histórica sem jamais apresentá-lo como estágio atual.
"""

from __future__ import annotations

import argparse
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUT_JSON = DATA_DIR / "radartool_cache.json"

PORTAL_URL = "https://radartool.inea.rj.gov.br/radar-tool/"
STATUS_ENDPOINT = "https://radartool.inea.rj.gov.br/radar-tool/status_municipios.php"
BRT = timezone(timedelta(hours=-3))

VALIDADE_MINUTOS = 120.0  # 2 horas: estágio operacional do INEA atualiza a cada minuto
DEFAULT_LABELS = ["Vigilância", "Atenção", "Alerta", "Alerta Máximo", "Transbordamento"]
DEFAULT_PALETTE = ["#70ad47", "#ffc000", "#ec7c30", "#ff0000", "#7030a0"]
VIZINHOS_CHAVE = ["MACAE", "SILVA JARDIM", "CAMPOS DOS GOYTACAZES"]

REQ_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Referer": PORTAL_URL,
}


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _fmt_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _fmt_brt(dt: datetime) -> str:
    return dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")


def _parse_iso(val: str | None) -> datetime | None:
    if not val:
        return None
    s = str(val).strip()
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=BRT)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _proxy_base() -> str:
    return (os.environ.get("INEA_PROXY_URL") or "").strip()


def _sanitize_error(exc: Exception) -> str:
    msg = str(exc)
    # Nunca vaza URL/token de proxy
    pbase = _proxy_base()
    if pbase:
        msg = msg.replace(pbase, "[INEA_PROXY_URL]")
    if "token=" in msg:
        msg = msg.split("token=")[0] + "token=[REDACTED]"
    return msg[:240]


def _fetch_status_json(*, allow_proxy: bool = True) -> tuple[dict | None, str | None, list[dict]]:
    """Tenta buscar status_municipios.php direto e depois via INEA_PROXY_URL; registra tentativas sem vazar segredos."""
    ctx = _ssl_context()
    tentativas: list[dict] = []

    # 1. Direto
    try:
        req = urllib.request.Request(STATUS_ENDPOINT, headers=REQ_HEADERS)
        with urllib.request.urlopen(req, timeout=10, context=ctx) as r:
            body = r.read().decode("utf-8", errors="replace")
            data = json.loads(body)
            if isinstance(data, dict) and "status" in data:
                tentativas.append({"rota": "direto", "ok": True, "http_status": r.status, "erro": None})
                return data, "direto", tentativas
            raise RuntimeError("Resposta JSON inesperada (sem chave 'status')")
    except urllib.error.HTTPError as he:
        tentativas.append({"rota": "direto", "ok": False, "http_status": he.code, "erro": f"HTTP {he.code}: {he.reason}"})
    except Exception as exc:
        tentativas.append({"rota": "direto", "ok": False, "http_status": None, "erro": _sanitize_error(exc)})

    # 2. Proxy (INEA_PROXY_URL)
    pbase = _proxy_base() if allow_proxy else ""
    if not allow_proxy:
        tentativas.append({"rota": "proxy", "ok": False, "http_status": None, "erro": "Desabilitado por --no-proxy"})
    elif not pbase:
        tentativas.append({"rota": "proxy", "ok": False, "http_status": None, "erro": "INEA_PROXY_URL nao configurado"})
    else:
        try:
            sep = "&" if "?" in pbase else "?"
            purl = f"{pbase}{sep}url={urllib.parse.quote(STATUS_ENDPOINT, safe='')}"
            req = urllib.request.Request(purl, headers={"User-Agent": REQ_HEADERS["User-Agent"]})
            with urllib.request.urlopen(req, timeout=18, context=ctx) as r:
                body = r.read().decode("utf-8", errors="replace")
                data = json.loads(body)
                if isinstance(data, dict) and "status" in data:
                    tentativas.append({"rota": "proxy", "ok": True, "http_status": r.status, "erro": None})
                    return data, "proxy", tentativas
                raise RuntimeError("Resposta via proxy sem chave 'status'")
        except urllib.error.HTTPError as he:
            detail = ""
            try:
                detail = he.read().decode("utf-8", errors="replace").strip()[:120]
            except Exception:
                pass
            err_txt = f"HTTP {he.code}: {detail}" if detail else f"HTTP {he.code}: {he.reason}"
            tentativas.append({"rota": "proxy", "ok": False, "http_status": he.code, "erro": err_txt})
        except Exception as exc:
            tentativas.append({"rota": "proxy", "ok": False, "http_status": None, "erro": _sanitize_error(exc)})

    return None, None, tentativas


def _build_degraded_payload(
    cache_path: Path,
    err_msg: str,
    tentativas: list[dict],
    now_utc: datetime,
    *,
    force_degraded: bool = False,
) -> dict:
    """Preserva cache recente dentro da janela oficial (ex.: coleta local) e marca desatualizado quando expirar."""
    old = {}
    if cache_path.exists():
        try:
            old = json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            old = {}

    old_ts_iso = old.get("horario_dado_utc") or old.get("atualizado_em")
    old_dt = _parse_iso(old_ts_iso)
    idade_min = round(max(0.0, (now_utc - old_dt).total_seconds() / 60.0), 1) if old_dt else None

    has_old = bool(old.get("estagio") or old.get("estagio_ultimo_valido"))
    ultimo_estagio = old.get("estagio_ultimo_valido") or old.get("estagio")
    ultimo_idx = old.get("estagio_indice_ultimo_valido") if old.get("estagio_indice_ultimo_valido") is not None else old.get("estagio_indice")
    still_valid = (not force_degraded) and has_old and (idade_min is not None) and (idade_min <= VALIDADE_MINUTOS)

    payload = {
        "schema_version": 2,
        "fonte": "INEA — RadarTool / Alerta de Cheias RJ",
        "url": PORTAL_URL,
        "endpoint": STATUS_ENDPOINT,
        "disponivel": bool(still_valid),
        "status_coleta": "ok" if still_valid else ("degraded_cache" if has_old else "error"),
        "desatualizado": not still_valid,
        "cached_fallback": True,
        "estagio": ultimo_estagio if has_old else None,
        "estagio_indice": ultimo_idx if has_old else None,
        "estagio_ultimo_valido": ultimo_estagio,
        "estagio_indice_ultimo_valido": ultimo_idx,
        "atualizado_em": old.get("atualizado_em"),
        "horario_dado_utc": _fmt_utc(old_dt) if old_dt else old.get("horario_dado_utc"),
        "horario_dado_brt": _fmt_brt(old_dt) if old_dt else old.get("horario_dado_brt"),
        "coletado_em_utc": _fmt_utc(now_utc),
        "coletado_em_brt": _fmt_brt(now_utc),
        "idade_minutos": idade_min,
        "validade_minutos": VALIDADE_MINUTOS,
        "rota_usada": (old.get("rota_usada") or "cache_local") if still_valid else None,
        "erro_coleta": None if still_valid else err_msg,
        "erro_ultima_tentativa_nuvem": err_msg,
        "tentativas_coleta": tentativas,
        "labels": old.get("labels") or DEFAULT_LABELS,
        "palette": old.get("palette") or DEFAULT_PALETTE,
        "vizinhos_bacia": old.get("vizinhos_bacia") or {},
        "total_municipios_monitorados": old.get("total_municipios_monitorados") or 0,
    }
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def collect_radartool(
    data_dir: Path | str | None = None,
    *,
    allow_proxy: bool = True,
    simulate_failure: bool = False,
) -> dict:
    cache_path = (Path(data_dir) / "radartool_cache.json") if data_dir else OUT_JSON
    now_utc = datetime.now(timezone.utc)

    if simulate_failure:
        return _build_degraded_payload(
            cache_path,
            "Falha simulada (--simulate-failure) para teste de resiliência",
            [{"rota": "simulacao", "ok": False, "http_status": None, "erro": "Falha simulada"}],
            now_utc,
            force_degraded=True,
        )

    data, route, tentativas = _fetch_status_json(allow_proxy=allow_proxy)
    if data is None:
        err_summary = " | ".join(f"{t['rota']}: {t['erro']}" for t in tentativas if t.get("erro"))
        return _build_degraded_payload(cache_path, err_summary or "Falha de coleta no INEA RadarTool", tentativas, now_utc)

    labels = data.get("labels") or DEFAULT_LABELS
    palette = data.get("palette") or DEFAULT_PALETTE
    status_map = data.get("status") or {}

    idx_raw = status_map.get("RIO DAS OSTRAS")
    idx = int(idx_raw) if idx_raw is not None else None
    if idx is None or not (0 <= idx < len(labels)):
        return _build_degraded_payload(
            cache_path,
            f"Município RIO DAS OSTRAS ausente ou índice inválido ({idx_raw}) em status_municipios.php",
            tentativas,
            now_utc,
        )

    label = labels[idx]
    cor = palette[idx] if idx < len(palette) else "#70ad47"

    generated_at_raw = data.get("generated_at")
    dado_dt = _parse_iso(generated_at_raw) or now_utc
    idade_min = round(max(0.0, (now_utc - dado_dt).total_seconds() / 60.0), 1)
    is_stale_source = idade_min > VALIDADE_MINUTOS

    vizinhos = {}
    for mun in VIZINHOS_CHAVE:
        v_idx = status_map.get(mun)
        if v_idx is not None and 0 <= int(v_idx) < len(labels):
            vi = int(v_idx)
            vizinhos[mun] = {
                "estagio": labels[vi],
                "estagio_indice": vi,
                "cor": palette[vi] if vi < len(palette) else "#70ad47",
            }

    payload = {
        "schema_version": 2,
        "fonte": "INEA — RadarTool / Alerta de Cheias RJ",
        "url": PORTAL_URL,
        "endpoint": STATUS_ENDPOINT,
        "disponivel": not is_stale_source,
        "status_coleta": "stale_source" if is_stale_source else "ok",
        "desatualizado": is_stale_source,
        "cached_fallback": False,
        "estagio": label,
        "estagio_indice": idx,
        "estagio_cor": cor,
        "estagio_ultimo_valido": label,
        "estagio_indice_ultimo_valido": idx,
        "atualizado_em": generated_at_raw or _fmt_utc(dado_dt),
        "horario_dado_utc": _fmt_utc(dado_dt),
        "horario_dado_brt": _fmt_brt(dado_dt),
        "coletado_em_utc": _fmt_utc(now_utc),
        "coletado_em_brt": _fmt_brt(now_utc),
        "idade_minutos": idade_min,
        "validade_minutos": VALIDADE_MINUTOS,
        "rota_usada": route,
        "erro_coleta": f"Timestamp da fonte INEA excede {int(VALIDADE_MINUTOS)} min ({idade_min} min)" if is_stale_source else None,
        "tentativas_coleta": tentativas,
        "labels": labels,
        "palette": palette,
        "vizinhos_bacia": vizinhos,
        "total_municipios_monitorados": len(status_map),
    }

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor INEA RadarTool (estágio operacional de Rio das Ostras)")
    parser.add_argument("--no-proxy", action="store_true", help="Desabilita fallback via INEA_PROXY_URL")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha de coleta para testar cache degradado")
    args = parser.parse_args()

    res = collect_radartool(allow_proxy=not args.no_proxy, simulate_failure=args.simulate_failure)
    print(
        f"[INEA RADARTOOL] status={res.get('status_coleta')} rota={res.get('rota_usada')} "
        f"estagio={res.get('estagio')}({res.get('estagio_indice')}) "
        f"dado={res.get('horario_dado_brt')} idade={res.get('idade_minutos')}m "
        f"desatualizado={res.get('desatualizado')}"
    )
    if res.get("erro_coleta"):
        print(f"[INEA RADARTOOL] aviso/erro: {res['erro_coleta']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
