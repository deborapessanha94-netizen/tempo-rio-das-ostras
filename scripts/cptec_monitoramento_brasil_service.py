"""
Coletor oficial do Monitoramento Brasil — CPTEC/INPE
(https://clima.cptec.inpe.br/monitoramentobrasil/pt).

Camada climática complementar (anomalias e contexto do mês — sem duplicar previsão diária,
meteograma nem previsão probabilística):
1. Último mês fechado (dados numéricos exatos via NetCDF4/HDF5 oficiais do CPTEC/INPE):
   - MERGE Precipitação Acumulada Mensal (0,1° ≈ 11 km; normal climatológica oficial 1998–2024)
   - SAMeT Temperatura Máxima e Mínima Mensais (0,05° ≈ 5,5 km; normal climatológica oficial 2000–2023)
   Recorte principal: célula de grade de Rio das Ostras (-22.55°, -41.95°), acompanhada
   separadamente pelos recortes de contexto Estado do RJ e Região Sudeste (nunca misturando
   anomalia do Sudeste/RJ como se fosse de Rio das Ostras).
2. Mês em andamento (atualização diária na origem):
   - Mapas oficiais PNG do CPTEC/INPE (Anomalia de Precipitação MERGE, Anomalia de Tmáx e Tmín
     SAMeT, além de SPI-03 do último mês fechado), salvos com nomes estáveis em
     img/cptec_monitoramento/ (sem acumular histórico e sem inventar número a partir de cor).
   - Climatologia oficial MERGE/SAMeT do mês em andamento na célula de Rio das Ostras, cruzada
     com os registros parciais das estações locais (data/historico_estacoes.json) e com as
     Notas Técnicas do INMET (data/inmet_notas_tecnicas.json).

Regras operacionais:
- Respeita a cadência real da fonte (--min-interval-hours); arquivos .nc do mês fechado só são
  baixados quando muda o último mês fechado (ou --force).
- Rota direta -> fallback via INEA_PROXY_URL (sem expor token em log ou commit).
- Em falha ou atraso superior a 72h, preserva o último dado bom marcado como desatualizado
  com período e idade visíveis, sem quebrar as sincronizações nem as imagens diárias.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import ssl
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

import h5py
import numpy as np
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
IMG_DIR = ROOT_DIR / "img" / "cptec_monitoramento"
OUT_JSON = DATA_DIR / "cptec_monitoramento_brasil.json"

PORTAL_URL = "https://clima.cptec.inpe.br/monitoramentobrasil/pt"
PORTAL_GLOBAL_URL = "https://clima.cptec.inpe.br/monitoramentoglobal/pt"

RO_LAT = -22.5269
RO_LON = -41.9450
RJ_BBOX = (-23.4, -20.7, -44.9, -40.9)   # lat_min, lat_max, lon_min, lon_max
SE_BBOX = (-25.3, -14.2, -53.1, -39.7)

BRT = timezone(timedelta(hours=-3))
MONTH_EN = ["", "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
MONTH_PT = [
    "",
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
]
MONTH_PT_ABBR = ["", "Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]

REQ_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept": "*/*",
    "Accept-Language": "pt-BR,pt;q=0.9",
}

CATALOGO_PRODUTOS_PORTAL = {
    "dados_diarios": [
        "Precipitação (MERGE)",
        "Precipitação Observada",
        "Temperatura Máxima (SAMeT)",
        "Temperatura Mínima (SAMeT)",
        "Temperatura Máxima Observada",
        "Temperatura Mínima Observada",
    ],
    "dados_mensais": [
        "Precipitação Total (MERGE)",
        "Anomalia de Precipitação (MERGE, normal 1998–2024)",
        "Temperatura Máxima e Anomalia (SAMeT, normal 2000–2023)",
        "Temperatura Mínima e Anomalia (SAMeT, normal 2000–2023)",
        "Climatologias Mensais (Precipitação, Tmáx, Tmín)",
    ],
    "climatologia_trimestral": [
        "Precipitação Trimestral (MERGE)",
        "Temperatura Máxima Trimestral (SAMeT)",
        "Temperatura Mínima Trimestral (SAMeT)",
    ],
    "indices": [
        "Precipitação Acumulada (últimos 5, 7, 10 e 15 dias)",
        "SPI — Índice Padronizado de Precipitação (1, 3, 6, 9, 12, 24, 48 e 60 meses)",
        "SPEI — Índice Padronizado de Precipitação-Evapotranspiração (1 a 60 meses)",
        "PET — Evapotranspiração Potencial",
        "DD — Dias sem precipitação",
        "CDD — Dias consecutivos sem precipitação",
    ],
    "monitoramento_global_vinculado": [
        "Anomalia de TSM global e Evolução ENOS (https://clima.cptec.inpe.br/monitoramentoglobal/pt)",
    ],
}


def _ssl_ctx() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _fmt_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _fmt_brt(dt: datetime) -> str:
    return dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")


def _proxy_base() -> str:
    return (os.environ.get("INEA_PROXY_URL") or "").strip()


def _sanitize_err(exc: Exception | str) -> str:
    msg = str(exc)
    pb = _proxy_base()
    if pb:
        msg = msg.replace(pb, "[INEA_PROXY_URL]")
    if "token=" in msg:
        msg = msg.split("token=")[0] + "token=[REDACTED]"
    return msg[:240]


def _fetch_bytes(url: str, *, allow_proxy: bool = True, timeout: int = 35) -> tuple[bytes, dict, str]:
    ctx = _ssl_ctx()
    last_err = None
    try:
        req = urllib.request.Request(url, headers=REQ_HEADERS)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            return resp.read(), dict(resp.headers.items()), "direto"
    except Exception as exc:
        last_err = exc

    pbase = _proxy_base() if allow_proxy else ""
    if pbase:
        try:
            sep = "&" if "?" in pbase else "?"
            purl = f"{pbase}{sep}url={urllib.parse.quote(url, safe='')}"
            req = urllib.request.Request(purl, headers={"User-Agent": REQ_HEADERS["User-Agent"]})
            with urllib.request.urlopen(req, timeout=timeout + 10, context=ctx) as resp:
                return resp.read(), dict(resp.headers.items()), "proxy"
        except Exception as exc:
            last_err = exc

    raise RuntimeError(_sanitize_err(last_err))


def _parse_last_modified(headers: dict) -> datetime | None:
    lm = headers.get("Last-Modified") or headers.get("last-modified")
    if not lm:
        return None
    try:
        dt = parsedate_to_datetime(lm)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _extract_grid_stats(nc_bytes: bytes) -> dict:
    """Lê um arquivo NetCDF4/HDF5 do CPTEC (MERGE ou SAMeT) e extrai célula de RO, RJ e Sudeste."""
    with tempfile.NamedTemporaryFile(suffix=".nc", delete=False) as tmp:
        tmp.write(nc_bytes)
        tmp_path = Path(tmp.name)

    try:
        with h5py.File(tmp_path, "r") as f:
            keys = list(f.keys())
            lat_k = next((k for k in keys if k.lower() in ("lat", "latitude", "y")), None)
            lon_k = next((k for k in keys if k.lower() in ("lon", "longitude", "x")), None)
            data_k = next(
                (k for k in keys if k.lower() not in ("lat", "latitude", "y", "lon", "longitude", "x", "time", "lev")),
                None,
            )
            if not (lat_k and lon_k and data_k):
                raise ValueError(f"Variáveis esperadas não encontradas no NetCDF ({keys})")

            lats = np.array(f[lat_k][:], dtype=np.float64)
            lons = np.array(f[lon_k][:], dtype=np.float64)
            lons_norm = np.where(lons > 180.0, lons - 360.0, lons)

            arr = np.array(f[data_k][:], dtype=np.float64)
            if arr.ndim == 3:
                arr = arr[0]

            fill = f[data_k].attrs.get("_FillValue")
            if fill is not None:
                fill_v = float(np.array(fill).flat[0])
                arr = np.where(np.isclose(arr, fill_v) | (np.abs(arr) > 1e10), np.nan, arr)
            else:
                arr = np.where(np.abs(arr) > 1e10, np.nan, arr)

            ilat = int(np.argmin(np.abs(lats - RO_LAT)))
            ilon = int(np.argmin(np.abs(lons_norm - RO_LON)))
            val_ro = float(arr[ilat, ilon])
            if np.isnan(val_ro):
                sub = arr[max(0, ilat - 1) : ilat + 2, max(0, ilon - 1) : ilon + 2]
                val_ro = float(np.nanmean(sub)) if not np.all(np.isnan(sub)) else float("nan")

            rj_mask_lat = (lats >= RJ_BBOX[0]) & (lats <= RJ_BBOX[1])
            rj_mask_lon = (lons_norm >= RJ_BBOX[2]) & (lons_norm <= RJ_BBOX[3])
            val_rj = float(np.nanmean(arr[np.ix_(rj_mask_lat, rj_mask_lon)]))

            se_mask_lat = (lats >= SE_BBOX[0]) & (lats <= SE_BBOX[1])
            se_mask_lon = (lons_norm >= SE_BBOX[2]) & (lons_norm <= SE_BBOX[3])
            val_se = float(np.nanmean(arr[np.ix_(se_mask_lat, se_mask_lon)]))

            res_deg = round(abs(float(lats[1] - lats[0])), 3)
            return {
                "var_name": data_k,
                "resolucao_graus": res_deg,
                "resolucao_km_aprox": round(res_deg * 111.0, 1),
                "celula_ro_lat": round(float(lats[ilat]), 3),
                "celula_ro_lon": round(float(lons_norm[ilon]), 3),
                "rio_das_ostras": None if np.isnan(val_ro) else round(val_ro, 2),
                "estado_rj": None if np.isnan(val_rj) else round(val_rj, 2),
                "sudeste": None if np.isnan(val_se) else round(val_se, 2),
            }
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass


def _classify_precip_anom(pct: float | None) -> str:
    if pct is None:
        return "Indisponível"
    if pct >= 30.0:
        return "Muito acima da normal"
    if pct >= 10.0:
        return "Acima da normal"
    if pct <= -30.0:
        return "Muito abaixo da normal"
    if pct <= -10.0:
        return "Abaixo da normal"
    return "Dentro da normalidade"


def _classify_temp_anom(diff_c: float | None) -> str:
    if diff_c is None:
        return "Indisponível"
    if diff_c >= 1.5:
        return "Muito acima da normal"
    if diff_c >= 0.5:
        return "Acima da normal"
    if diff_c <= -1.5:
        return "Muito abaixo da normal"
    if diff_c <= -0.5:
        return "Abaixo da normal"
    return "Dentro da normalidade"


def _save_optimized_map(raw_png: bytes, dest_path: Path, max_width: int = 960) -> tuple[int, int]:
    """Salva o mapa oficial do CPTEC otimizado para web mantendo nitidez de legenda e fronteiras."""
    im = Image.open(io.BytesIO(raw_png)).convert("RGB")
    if im.width > max_width:
        ratio = max_width / float(im.width)
        im = im.resize((max_width, int(round(im.height * ratio))), Image.Resampling.LANCZOS)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    im.save(dest_path, format="PNG", optimize=True)
    return im.width, im.height


def _build_closed_month_metrics(closed_dt: date, *, allow_proxy: bool) -> tuple[dict, str]:
    """Coleta os arquivos NetCDF oficiais do último mês fechado (MERGE + SAMeT) e calcula anomalias exatas."""
    y = closed_dt.year
    m = closed_dt.month
    mon_en = MONTH_EN[m]
    ym = f"{y}-{m:02d}"
    periodo_label = f"{MONTH_PT[m].capitalize()}/{y}"

    urls = {
        "merge_obs": f"https://ftp.cptec.inpe.br/modelos/tempo/MERGE/GPM/CLIMATOLOGY/MONTHLY_ACCUMULATED_YEARLY/MERGE_CPTEC_acum_{mon_en}_{y}.nc",
        "merge_clim": f"https://ftp.cptec.inpe.br/modelos/tempo/MERGE/GPM/CLIMATOLOGY/MONTHLY_ACCUMULATED/MERGE_CPTEC_acum_{mon_en}.nc",
        "tmax_obs": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/CLIMATOLOGY/MONTHLY_AVERAGE_YEARLY/TMAX/SAMeT_CPTEC_TMAX_{y}_{mon_en}.nc",
        "tmax_clim": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/CLIMATOLOGY/MONTHLY_AVERAGE/TMAX/SAMeT_CPTEC_TMAX_mean_{mon_en}.nc",
        "tmin_obs": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/CLIMATOLOGY/MONTHLY_AVERAGE_YEARLY/TMIN/SAMeT_CPTEC_TMIN_{y}_{mon_en}.nc",
        "tmin_clim": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/CLIMATOLOGY/MONTHLY_AVERAGE/TMIN/SAMeT_CPTEC_TMIN_mean_{mon_en}.nc",
    }

    rotas = set()
    parsed = {}
    last_mods = {}
    for key, u in urls.items():
        raw, hdrs, rota = _fetch_bytes(u, allow_proxy=allow_proxy, timeout=45)
        rotas.add(rota)
        parsed[key] = _extract_grid_stats(raw)
        lm = _parse_last_modified(hdrs)
        if lm:
            last_mods[key] = _fmt_utc(lm)

    def _precip_block(scope: str) -> dict:
        obs = parsed["merge_obs"][scope]
        clim = parsed["merge_clim"][scope]
        anom_mm = round(obs - clim, 1) if (obs is not None and clim is not None) else None
        anom_pct = round((anom_mm / clim) * 100.0, 1) if (anom_mm is not None and clim and clim > 0) else None
        return {
            "observado_mm": round(obs, 1) if obs is not None else None,
            "normal_climatologica_mm": round(clim, 1) if clim is not None else None,
            "anomalia_mm": anom_mm,
            "anomalia_pct": anom_pct,
            "classificacao": _classify_precip_anom(anom_pct),
        }

    def _temp_block(obs_key: str, clim_key: str, scope: str) -> dict:
        obs = parsed[obs_key][scope]
        clim = parsed[clim_key][scope]
        anom_c = round(obs - clim, 2) if (obs is not None and clim is not None) else None
        return {
            "observado_c": round(obs, 1) if obs is not None else None,
            "normal_climatologica_c": round(clim, 1) if clim is not None else None,
            "anomalia_c": anom_c,
            "classificacao": _classify_temp_anom(anom_c),
        }

    ro_prec = _precip_block("rio_das_ostras")
    ro_tmax = _temp_block("tmax_obs", "tmax_clim", "rio_das_ostras")
    ro_tmin = _temp_block("tmin_obs", "tmin_clim", "rio_das_ostras")

    recorte_desc = (
        f"Célula de grade de Rio das Ostras ({parsed['merge_obs']['celula_ro_lat']}°, "
        f"{parsed['merge_obs']['celula_ro_lon']}°; MERGE {parsed['merge_obs']['resolucao_km_aprox']} km / "
        f"SAMeT {parsed['tmax_obs']['resolucao_km_aprox']} km)"
    )

    bloco = {
        "ano_mes": ym,
        "periodo_label": periodo_label,
        "recorte_principal": "municipio_celula_grade",
        "recorte_principal_label": recorte_desc,
        "precipitacao_merge": {
            "produto": "MERGE Precipitação Acumulada Mensal (CPTEC/INPE)",
            "normal_climatologica": "1998–2024 (27 anos — MERGE/GPM CPTEC)",
            "resolucao": f"{parsed['merge_obs']['resolucao_graus']}° (~{parsed['merge_obs']['resolucao_km_aprox']} km)",
            "celula_ro": [parsed["merge_obs"]["celula_ro_lat"], parsed["merge_obs"]["celula_ro_lon"]],
            "unidade": "mm",
            "atualizado_origem_utc": last_mods.get("merge_obs"),
            "url_obs_nc": urls["merge_obs"],
            "url_clim_nc": urls["merge_clim"],
            "rio_das_ostras": ro_prec,
            "contexto_estado_rj": _precip_block("estado_rj"),
            "contexto_sudeste": _precip_block("sudeste"),
        },
        "temperatura_maxima_samet": {
            "produto": "SAMeT Temperatura Máxima Mensal (CPTEC/INPE)",
            "normal_climatologica": "2000–2023 (24 anos — SAMeT CPTEC)",
            "resolucao": f"{parsed['tmax_obs']['resolucao_graus']}° (~{parsed['tmax_obs']['resolucao_km_aprox']} km)",
            "celula_ro": [parsed["tmax_obs"]["celula_ro_lat"], parsed["tmax_obs"]["celula_ro_lon"]],
            "unidade": "°C",
            "atualizado_origem_utc": last_mods.get("tmax_obs"),
            "url_obs_nc": urls["tmax_obs"],
            "url_clim_nc": urls["tmax_clim"],
            "rio_das_ostras": ro_tmax,
            "contexto_estado_rj": _temp_block("tmax_obs", "tmax_clim", "estado_rj"),
            "contexto_sudeste": _temp_block("tmax_obs", "tmax_clim", "sudeste"),
        },
        "temperatura_minima_samet": {
            "produto": "SAMeT Temperatura Mínima Mensal (CPTEC/INPE)",
            "normal_climatologica": "2000–2023 (24 anos — SAMeT CPTEC)",
            "resolucao": f"{parsed['tmin_obs']['resolucao_graus']}° (~{parsed['tmin_obs']['resolucao_km_aprox']} km)",
            "celula_ro": [parsed["tmin_obs"]["celula_ro_lat"], parsed["tmin_obs"]["celula_ro_lon"]],
            "unidade": "°C",
            "atualizado_origem_utc": last_mods.get("tmin_obs"),
            "url_obs_nc": urls["tmin_obs"],
            "url_clim_nc": urls["tmin_clim"],
            "rio_das_ostras": ro_tmin,
            "contexto_estado_rj": _temp_block("tmin_obs", "tmin_clim", "estado_rj"),
            "contexto_sudeste": _temp_block("tmin_obs", "tmin_clim", "sudeste"),
        },
    }
    return bloco, ("proxy" if "proxy" in rotas else "direto")


def _fetch_current_month_climatology(cur_dt: date, *, allow_proxy: bool) -> dict:
    """Extrai a normal climatológica oficial do mês em andamento na célula de Rio das Ostras."""
    mon_en = MONTH_EN[cur_dt.month]
    urls = {
        "merge_clim": f"https://ftp.cptec.inpe.br/modelos/tempo/MERGE/GPM/CLIMATOLOGY/MONTHLY_ACCUMULATED/MERGE_CPTEC_acum_{mon_en}.nc",
        "tmax_clim": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/CLIMATOLOGY/MONTHLY_AVERAGE/TMAX/SAMeT_CPTEC_TMAX_mean_{mon_en}.nc",
        "tmin_clim": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/CLIMATOLOGY/MONTHLY_AVERAGE/TMIN/SAMeT_CPTEC_TMIN_mean_{mon_en}.nc",
    }
    res = {}
    for k, u in urls.items():
        raw, _, _ = _fetch_bytes(u, allow_proxy=allow_proxy, timeout=45)
        res[k] = _extract_grid_stats(raw)

    return {
        "mes": cur_dt.month,
        "mes_label": MONTH_PT[cur_dt.month].capitalize(),
        "recorte": f"Célula de grade de Rio das Ostras ({res['merge_clim']['celula_ro_lat']}°, {res['merge_clim']['celula_ro_lon']}°)",
        "chuva_normal_mes_mm": round(res["merge_clim"]["rio_das_ostras"], 1) if res["merge_clim"]["rio_das_ostras"] is not None else None,
        "chuva_normal_referencia": "1998–2024 (MERGE/CPTEC)",
        "tmax_normal_mes_c": round(res["tmax_clim"]["rio_das_ostras"], 1) if res["tmax_clim"]["rio_das_ostras"] is not None else None,
        "tmin_normal_mes_c": round(res["tmin_clim"]["rio_das_ostras"], 1) if res["tmin_clim"]["rio_das_ostras"] is not None else None,
        "temp_normal_referencia": "2000–2023 (SAMeT/CPTEC)",
    }


def _read_local_current_month_obs(cur_ym: str, clim_cur: dict | None) -> dict | None:
    """Cruza a climatologia oficial CPTEC do mês corrente com as medições reais das estações locais."""
    try:
        hist = json.loads((DATA_DIR / "historico_estacoes.json").read_text(encoding="utf-8"))
        resumos = hist.get("resumo_mensal") or []
        rec = next((r for r in resumos if r.get("ano_mes") == cur_ym), None)
        if not rec:
            return None
        chuva_obs = rec.get("chuva_total_media_mm")
        chuva_norm = (clim_cur or {}).get("chuva_normal_mes_mm")
        pct_normal = round((float(chuva_obs) / float(chuva_norm)) * 100.0, 1) if (chuva_obs is not None and chuva_norm) else None
        return {
            "fonte": "Rede de estações locais de Rio das Ostras (data/historico_estacoes.json)",
            "ano_mes": cur_ym,
            "dias_registrados": rec.get("dias_registrados"),
            "chuva_acumulada_media_mm": round(float(chuva_obs), 1) if chuva_obs is not None else None,
            "pct_da_normal_mensal_cptec": pct_normal,
            "dias_com_chuva": rec.get("dias_com_chuva"),
            "temp_min_c": rec.get("temp_min_c"),
            "temp_max_c": rec.get("temp_max_c"),
        }
    except Exception:
        return None


def _build_inmet_notas_cross_check(fechado: dict, mapas_atual: list[dict]) -> dict:
    """Cruza o Monitoramento Brasil CPTEC com as Notas Técnicas do INMET e sinaliza divergências."""
    try:
        nt = json.loads((DATA_DIR / "inmet_notas_tecnicas.json").read_text(encoding="utf-8"))
    except Exception:
        return {"disponivel": False}

    destaque = nt.get("destaque_editorial_vigente") or nt.get("nota_destaque_vigente") or {}
    painel_enos = nt.get("painel_enos") or {}
    destaque_mes = nt.get("destaque_mensal_inmet") or {}

    if not destaque and not painel_enos:
        return {"disponivel": False}

    tit_nota = destaque.get("titulo") or painel_enos.get("fonte_nota_titulo") or "Nota Técnica INMET"
    data_nota = destaque.get("publicado_data_brt") or painel_enos.get("fonte_nota_data_curta") or "--"
    validade_nota = destaque.get("validade_label") or ""
    resumo_nota = str(destaque.get("resumo_regiao") or "")
    sistemas = destaque.get("sistemas") or []
    fase_enos = painel_enos.get("fase") or ("El Niño" if "El Niño" in sistemas else "")

    ro_p = (fechado.get("precipitacao_merge") or {}).get("rio_das_ostras") or {}
    rj_p = (fechado.get("precipitacao_merge") or {}).get("contexto_estado_rj") or {}
    ro_tx = (fechado.get("temperatura_maxima_samet") or {}).get("rio_das_ostras") or {}
    ro_tn = (fechado.get("temperatura_minima_samet") or {}).get("rio_das_ostras") or {}
    per_f = fechado.get("periodo_label") or "--"

    # Verifica se nota projeta chuva acima da média enquanto o último mês fechado em RO foi abaixo
    nota_espera_chuva_acima = "acima da média" in resumo_nota.lower() and "precipita" in resumo_nota.lower()
    ro_anom_pct = ro_p.get("anomalia_pct")
    divergencia = False
    divergencia_texto = None

    if nota_espera_chuva_acima and ro_anom_pct is not None and ro_anom_pct <= -15.0:
        divergencia = True
        rj_pct = rj_p.get("anomalia_pct")
        rj_part = f" (enquanto a média do Estado do RJ ficou em {rj_pct:+.1f}%)" if rj_pct is not None else ""
        divergencia_texto = (
            f"Atenção ao recorte e período: a nota '{tit_nota}' do INMET ({data_nota}) projeta tendência "
            f"de chuvas acima da média no Sudeste para {validade_nota or 'a estação'}, enquanto no último mês fechado "
            f"({per_f}) o monitoramento MERGE/CPTEC registrou chuva abaixo da normal na célula de Rio das Ostras "
            f"({ro_p.get('anomalia_mm'):+.1f} mm / {ro_anom_pct:+.1f}%{rj_part}). Os dois recortes são apresentados "
            f"separadamente — tendência sazonal regional não equivale ao comportamento isolado de um único mês na cidade."
        )

    partes = []
    if fase_enos:
        partes.append(f"Padrão oceânico-atmosférico atuante segundo INMET/INPE: {fase_enos}.")
    if ro_p.get("anomalia_mm") is not None and ro_tn.get("anomalia_c") is not None:
        partes.append(
            f"Em {per_f}, a grade oficial do CPTEC sobre Rio das Ostras registrou chuva de {ro_p['observado_mm']:.1f} mm "
            f"(anomalia de {ro_p['anomalia_mm']:+.1f} mm / {ro_p['anomalia_pct']:+.1f}% sobre a normal 1998–2024), "
            f"Tmáx de {ro_tx.get('observado_c'):.1f}°C ({ro_tx.get('anomalia_c'):+.1f}°C) e "
            f"Tmín de {ro_tn.get('observado_c'):.1f}°C ({ro_tn.get('anomalia_c'):+.1f}°C sobre a normal 2000–2023)."
        )
    if tit_nota:
        partes.append(
            f"Na nota vigente do INMET ('{tit_nota}', publicada em {data_nota}), o cenário para o Sudeste destaca "
            f"{', '.join(sistemas[:3]) if sistemas else 'variação típica da estação'}."
        )

    return {
        "disponivel": True,
        "nota_inmet_titulo": tit_nota,
        "nota_inmet_data_brt": data_nota,
        "nota_inmet_validade": validade_nota,
        "nota_inmet_url": destaque.get("url_pdf"),
        "destaque_mensal_inmet_titulo": destaque_mes.get("titulo"),
        "fase_enos_inmet": fase_enos,
        "divergem": divergencia,
        "divergencia_explicacao": divergencia_texto,
        "texto": " ".join(partes),
    }


def _degrade_cache(old: dict, err_msg: str, now_utc: datetime) -> dict:
    payload = dict(old)
    payload["schema_version"] = 1
    payload["atualizado_em_utc"] = _fmt_utc(now_utc)
    payload["atualizado_em_brt"] = _fmt_brt(now_utc)
    payload["status_coleta"] = "degraded_cache" if (payload.get("ultimo_mes_fechado") or payload.get("mes_em_andamento")) else "error"
    payload["desatualizado"] = True
    payload["erro_coleta"] = err_msg
    ref_ts = payload.get("ultima_atualizacao_origem_utc") or payload.get("ultima_coleta_sucesso_utc")
    if ref_ts:
        try:
            dt = datetime.fromisoformat(str(ref_ts).replace("Z", "+00:00"))
            payload["idade_horas"] = round(max(0.0, (now_utc - dt).total_seconds() / 3600.0), 1)
        except Exception:
            pass
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def collect_cptec_monitoramento(
    *,
    allow_proxy: bool = True,
    min_interval_hours: float = 0.0,
    force: bool = False,
    simulate_failure: bool = False,
) -> dict:
    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc.astimezone(BRT)
    today_brt = now_brt.date()

    old = {}
    if OUT_JSON.exists():
        try:
            old = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except Exception:
            old = {}

    if simulate_failure:
        return _degrade_cache(old, "Falha simulada (--simulate-failure) para teste de resiliência", now_utc)

    # Respeita cadência real da fonte (evita baixar mapas/NetCDFs em toda sincronização de 5 min)
    if not force and min_interval_hours > 0 and old.get("status_coleta") == "ok" and old.get("ultima_coleta_sucesso_utc"):
        try:
            last_ok = datetime.fromisoformat(str(old["ultima_coleta_sucesso_utc"]).replace("Z", "+00:00"))
            elapsed_h = (now_utc - last_ok).total_seconds() / 3600.0
            if elapsed_h < min_interval_hours:
                return {**old, "_skipped_fresh": True, "_elapsed_hours": round(elapsed_h, 2)}
        except Exception:
            pass

    cur_ym = today_brt.strftime("%Y-%m")
    cur_mon_en = MONTH_EN[today_brt.month]
    cur_year = today_brt.year
    closed_dt = today_brt.replace(day=1) - timedelta(days=1)
    closed_ym = closed_dt.strftime("%Y-%m")
    closed_yyyymm = closed_dt.strftime("%Y%m")

    rotas_used = set()
    erros_parciais = []

    # 1. Último mês fechado (NetCDF4 numéricos) — reusa cache se o mês fechado já foi coletado!
    old_fechado = old.get("ultimo_mes_fechado") or {}
    if not force and old_fechado.get("ano_mes") == closed_ym and (old_fechado.get("precipitacao_merge") or {}).get("rio_das_ostras"):
        fechado = old_fechado
        rotas_used.add(old.get("rota_usada") or "direto")
    else:
        try:
            fechado, r_closed = _build_closed_month_metrics(closed_dt, allow_proxy=allow_proxy)
            rotas_used.add(r_closed)
        except Exception as exc:
            # Tenta o mês anterior se o fechamento do mês recém-virado ainda não saiu (ex.: dia 1 do mês)
            prev_closed_dt = closed_dt.replace(day=1) - timedelta(days=1)
            try:
                fechado, r_closed = _build_closed_month_metrics(prev_closed_dt, allow_proxy=allow_proxy)
                rotas_used.add(r_closed)
                closed_dt = prev_closed_dt
                closed_ym = closed_dt.strftime("%Y-%m")
                closed_yyyymm = closed_dt.strftime("%Y%m")
            except Exception as exc2:
                if old_fechado:
                    fechado = old_fechado
                    erros_parciais.append(f"NetCDF mês fechado mantido em cache: {_sanitize_err(exc2)}")
                else:
                    return _degrade_cache(old, f"Falha ao coletar grades mensais CPTEC: {_sanitize_err(exc2)}", now_utc)

    # 2. Climatologia oficial do mês em andamento (cacheada por mês)
    old_clim_cur = (old.get("mes_em_andamento") or {}).get("climatologia_rio_das_ostras") or {}
    if not force and old_clim_cur.get("mes") == today_brt.month and old_clim_cur.get("chuva_normal_mes_mm") is not None:
        clim_cur = old_clim_cur
    else:
        try:
            clim_cur = _fetch_current_month_climatology(today_brt, allow_proxy=allow_proxy)
        except Exception as exc:
            clim_cur = old_clim_cur or None
            erros_parciais.append(f"Climatologia do mês atual indisponível: {_sanitize_err(exc)}")

    # 3. Mapas PNG oficiais do mês em andamento + SPI-03 do último mês fechado
    map_specs = [
        {
            "id": "anom_precip_mes_atual",
            "titulo": f"Anomalia de Precipitação — {MONTH_PT[today_brt.month].capitalize()}/{cur_year} (parcial)",
            "variavel": "Anomalia de Precipitação (mm)",
            "produto": "MERGE / CPTEC-INPE",
            "normal_climatologica": "1998–2024 (27 anos)",
            "recorte_mapa": "América do Sul / Brasil (destaque visual para o litoral do RJ / Sudeste)",
            "url": f"https://s3.cptec.inpe.br/ioper/tempo/MERGE/FIG/CLIMATOLOGY/MONTHLY_ACCUMULATED_ANOMALY/MERGE_CPTEC_ANOMALIA_{cur_mon_en}_{cur_year}.png",
            "dest": IMG_DIR / "anom_precip_mes_atual.png",
            "rel_path": "img/cptec_monitoramento/anom_precip_mes_atual.png",
            "eh_mes_atual": True,
        },
        {
            "id": "anom_tmax_mes_atual",
            "titulo": f"Anomalia de Temp. Máxima — {MONTH_PT[today_brt.month].capitalize()}/{cur_year} (parcial)",
            "variavel": "Anomalia de Temperatura Máxima (°C)",
            "produto": "SAMeT / CPTEC-INPE",
            "normal_climatologica": "2000–2023 (24 anos)",
            "recorte_mapa": "América do Sul / Brasil",
            "url": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/FIG/CLIMATOLOGY/MONTHLY_ANOMALY_YEARLY/TMAX/SAMeT_Anomaly_TMAX_{cur_mon_en}_{cur_year}.png",
            "dest": IMG_DIR / "anom_tmax_mes_atual.png",
            "rel_path": "img/cptec_monitoramento/anom_tmax_mes_atual.png",
            "eh_mes_atual": True,
        },
        {
            "id": "anom_tmin_mes_atual",
            "titulo": f"Anomalia de Temp. Mínima — {MONTH_PT[today_brt.month].capitalize()}/{cur_year} (parcial)",
            "variavel": "Anomalia de Temperatura Mínima (°C)",
            "produto": "SAMeT / CPTEC-INPE",
            "normal_climatologica": "2000–2023 (24 anos)",
            "recorte_mapa": "América do Sul / Brasil",
            "url": f"https://ftp.cptec.inpe.br/modelos/tempo/SAMeT/FIG/CLIMATOLOGY/MONTHLY_ANOMALY_YEARLY/TMIN/SAMeT_Anomaly_TMIN_{cur_mon_en}_{cur_year}.png",
            "dest": IMG_DIR / "anom_tmin_mes_atual.png",
            "rel_path": "img/cptec_monitoramento/anom_tmin_mes_atual.png",
            "eh_mes_atual": True,
        },
        {
            "id": "spi03_ultimo_mes",
            "titulo": f"Índice Padronizado de Precipitação (SPI-03) — {MONTH_PT[closed_dt.month].capitalize()}/{closed_dt.year}",
            "variavel": "SPI-03 (seca/umidade em 3 meses)",
            "produto": "MERGE SPI / CPTEC-INPE",
            "normal_climatologica": "Série histórica MERGE (desde 2000)",
            "recorte_mapa": "América do Sul / Brasil",
            "url": f"https://ftp.cptec.inpe.br/modelos/tempo/MERGE/FIG/CLIMATOLOGY/SPI/SPI_03_{closed_yyyymm}.png",
            "dest": IMG_DIR / "spi03_ultimo_mes.png",
            "rel_path": "img/cptec_monitoramento/spi03_ultimo_mes.png",
            "eh_mes_atual": False,
        },
    ]

    mapas_out = []
    latest_origin_dt: datetime | None = None
    ok_maps = 0

    for spec in map_specs:
        try:
            raw, hdrs, r_map = _fetch_bytes(spec["url"], allow_proxy=allow_proxy, timeout=35)
            rotas_used.add(r_map)
            w_px, h_px = _save_optimized_map(raw, spec["dest"])
            lm = _parse_last_modified(hdrs)
            if lm and spec["eh_mes_atual"]:
                if latest_origin_dt is None or lm > latest_origin_dt:
                    latest_origin_dt = lm
            mapas_out.append({
                "id": spec["id"],
                "titulo": spec["titulo"],
                "variavel": spec["variavel"],
                "produto": spec["produto"],
                "normal_climatologica": spec["normal_climatologica"],
                "recorte_mapa": spec["recorte_mapa"],
                "caminho_local": spec["rel_path"],
                "largura": w_px,
                "altura": h_px,
                "url_origem": spec["url"],
                "atualizado_origem_utc": _fmt_utc(lm) if lm else None,
                "atualizado_origem_brt": _fmt_brt(lm) if lm else None,
                "status": "ok",
            })
            ok_maps += 1
        except Exception as exc:
            erros_parciais.append(f"Mapa {spec['id']}: {_sanitize_err(exc)}")
            # Preserva entrada anterior se imagem local existir
            if spec["dest"].exists():
                prev_m = next((m for m in ((old.get("mes_em_andamento") or {}).get("mapas") or []) if m.get("id") == spec["id"]), None)
                mapas_out.append({
                    **(prev_m or {}),
                    "id": spec["id"],
                    "titulo": spec["titulo"],
                    "caminho_local": spec["rel_path"],
                    "status": "cached_stale",
                    "erro": _sanitize_err(exc),
                })

    if ok_maps == 0 and not fechado:
        return _degrade_cache(old, "; ".join(erros_parciais) or "Nenhum mapa ou grade obtido do CPTEC/INPE", now_utc)

    # Calcula idade real do dado a partir do Last-Modified do mapa diário mais recente
    idade_horas = 0.0
    if latest_origin_dt is not None:
        idade_horas = round(max(0.0, (now_utc - latest_origin_dt).total_seconds() / 3600.0), 1)
    stale_upstream = idade_horas > 72.0  # > 3 dias sem atualização no CPTEC

    local_obs_cur = _read_local_current_month_obs(cur_ym, clim_cur)
    cruz_inmet = _build_inmet_notas_cross_check(fechado, mapas_out)

    rota_final = "proxy" if "proxy" in rotas_used else "direto"
    status_final = "stale_upstream" if stale_upstream else ("partial" if erros_parciais and ok_maps < 3 else "ok")

    payload = {
        "schema_version": 1,
        "fonte": "CPTEC / INPE — Monitoramento Brasil (MERGE & SAMeT)",
        "portal_url": PORTAL_URL,
        "portal_global_url": PORTAL_GLOBAL_URL,
        "municipio_referencia": {
            "nome": "Rio das Ostras",
            "uf": "RJ",
            "lat": RO_LAT,
            "lon": RO_LON,
        },
        "catalogo_produtos_portal": CATALOGO_PRODUTOS_PORTAL,
        "atualizado_em_utc": _fmt_utc(now_utc),
        "atualizado_em_brt": _fmt_brt(now_utc),
        "ultima_coleta_sucesso_utc": _fmt_utc(now_utc),
        "ultima_atualizacao_origem_utc": _fmt_utc(latest_origin_dt) if latest_origin_dt else None,
        "ultima_atualizacao_origem_brt": _fmt_brt(latest_origin_dt) if latest_origin_dt else None,
        "idade_horas": idade_horas,
        "status_coleta": status_final,
        "desatualizado": stale_upstream,
        "rota_usada": rota_final,
        "erro_coleta": (
            f"Mapas do CPTEC com atualização atrasada ({idade_horas:.1f}h)"
            if stale_upstream
            else ("; ".join(erros_parciais) if erros_parciais else None)
        ),
        "frequencia_atualizacao": (
            "Mapas parciais do mês em andamento atualizados diariamente no CPTEC/INPE; "
            "grades numéricas consolidadas (MERGE/SAMeT) fechadas mensalmente no início do mês seguinte."
        ),
        "mes_em_andamento": {
            "ano_mes": cur_ym,
            "periodo_label": f"{MONTH_PT[today_brt.month].capitalize()}/{cur_year} (parcial até a última atualização da origem)",
            "nota_metodologica": (
                "Para o mês em andamento, o CPTEC publica mapas diários em imagem (sem NetCDF mensal fechado); "
                "nenhum número é estimado a partir da cor do mapa. Os números de acompanhamento parcial abaixo "
                "referem-se às estações locais de Rio das Ostras comparadas à normal climatológica oficial MERGE/SAMeT."
            ),
            "climatologia_rio_das_ostras": clim_cur,
            "acompanhamento_estacoes_locais": local_obs_cur,
            "mapas": mapas_out,
        },
        "ultimo_mes_fechado": fechado,
        "cruzamento_inmet_notas": cruz_inmet,
    }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor do Monitoramento Brasil CPTEC/INPE (MERGE & SAMeT)")
    parser.add_argument("--no-proxy", action="store_true", help="Desabilita fallback via INEA_PROXY_URL")
    parser.add_argument("--min-interval-hours", type=float, default=0.0, help="Intervalo mínimo entre coletas (h)")
    parser.add_argument("--force", action="store_true", help="Força recarregamento de grades e mapas")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha de coleta para teste")
    args = parser.parse_args()

    res = collect_cptec_monitoramento(
        allow_proxy=not args.no_proxy,
        min_interval_hours=args.min_interval_hours,
        force=args.force,
        simulate_failure=args.simulate_failure,
    )
    if res.get("_skipped_fresh"):
        print(
            f"[CPTEC MONITORAMENTO] pulado (cache recente: {res.get('_elapsed_hours')}h < {args.min_interval_hours}h) "
            f"status={res.get('status_coleta')}"
        )
        return 0

    fech = res.get("ultimo_mes_fechado") or {}
    rp = (fech.get("precipitacao_merge") or {}).get("rio_das_ostras") or {}
    rtx = (fech.get("temperatura_maxima_samet") or {}).get("rio_das_ostras") or {}
    rtn = (fech.get("temperatura_minima_samet") or {}).get("rio_das_ostras") or {}
    print(
        f"[CPTEC MONITORAMENTO] status={res.get('status_coleta')} rota={res.get('rota_usada')} "
        f"idade={res.get('idade_horas')}h desatualizado={res.get('desatualizado')} | "
        f"fechado={fech.get('periodo_label')} RO: chuva={rp.get('anomalia_mm')}mm({rp.get('anomalia_pct')}%), "
        f"tmax={rtx.get('anomalia_c')}C, tmin={rtn.get('anomalia_c')}C | "
        f"mapas={len((res.get('mes_em_andamento') or {}).get('mapas') or [])}"
    )
    if res.get("erro_coleta"):
        print(f"[CPTEC MONITORAMENTO] aviso: {res['erro_coleta']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
