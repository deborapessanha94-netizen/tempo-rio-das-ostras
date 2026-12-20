"""
Coletor do Programa Queimadas do INPE (https://data.inpe.br/queimadas/situacao_atual/)
com foco em Rio das Ostras - RJ (IBGE 3304524) e entorno de 50 km.

Fontes oficiais reais inspecionadas diretamente nos servidores públicos do INPE:
1. Satélite de referência oficial:
   https://data.inpe.br/queimadas/situacao_atual/config-sa/satelite.yaml -> AQUA_M-T
2. Focos de calor (diários Brasil com 16 campos: lat, lon, data_hora_gmt, satelite,
   municipio, estado, municipio_id, bioma, risco_fogo, frp, etc. + arquivos 10 min):
   - https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/diario/Brasil/focos_diario_br_YYYYMMDD.csv
   - https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/10min/
3. Risco de Fogo oficial (grade 0,01° / ~1 km, previsto T0..T3 em Cloud-Optimized GeoTIFF):
   - https://dataserver-coids.inpe.br/queimadas/queimadas/riscofogo_meteorologia/previsto/risco_fogo/RF.PREV.T{0..3}.tif
   Lido via HTTP Range Request (~37 KB por horizonte, apenas o tile 256x256 de Rio das Ostras,
   decodificado em Python puro LZW sem dependências GDAL/rasterio).
   Escala oficial INPE (0 a 1):
   - Mínimo: < 0,15 | Baixo: 0,15 a 0,40 | Médio: 0,40 a 0,70 | Alto: 0,70 a 0,95 | Crítico: > 0,95
4. Fumaça / Aerossóis observados (AOD 469 nm, média diária CAMS/ECMWF escalonada 0–1 pelo INPE):
   - https://dataserver-coids.inpe.br/queimadas/queimadas/riscofogo_meteorologia/observado/fumaca_aod469/media_diaria_aod469_YYYYMMDD.tiff

Regras de contagem (anti-duplicação):
- Reporta separadamente:
  (a) Contagem oficial pelo satélite de referência (AQUA_M-T), compatível com a página situacao_atual;
  (b) Contagem deduplicada multi-satélite (eventos únicos): agrupa detecções de todos os satélites
      dentro de <= 3,0 km e <= 60 min como 1 único evento de calor, preservando o maior FRP e a
      lista de satélites que detectaram o ponto;
  (c) Total bruto de detecções (todos os satélites) para auditoria transparente.
"""

from __future__ import annotations

import argparse
import csv
import email.utils
import io
import json
import math
import os
import re
import ssl
import struct
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUT_JSON = DATA_DIR / "inpe_queimadas.json"
GEOM_JSON = DATA_DIR / "georisk_redec1_geom.json"

PORTAL_URL = "https://data.inpe.br/queimadas/situacao_atual/"
DATASERVER_BASE = "https://dataserver-coids.inpe.br/queimadas/queimadas"
SATELITE_CONFIG_URL = "https://data.inpe.br/queimadas/situacao_atual/config-sa/satelite.yaml"
FOCOS_ESTADO_REF_URL = "https://data.inpe.br/queimadas/situacao_atual/media/situacao_atual/aqua_m-t/focos_estado.json"

BRT = timezone(timedelta(hours=-3))

RO_IBGE = "3304524"
RO_LAT = -22.5269
RO_LON = -41.9450
RAIO_ENTORNO_KM = 50.0

# Parâmetros de deduplicação multi-satélite
DEDUP_DIST_KM = 3.0
DEDUP_TIME_MIN = 60.0

# Limite para considerar dado desatualizado (horas)
STALE_HOURS_FOCOS = 12.0
STALE_HOURS_RISCO = 48.0

REQ_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Accept": "*/*",
}

ESCALA_RISCO_FOGO_OFICIAL = [
    {"nivel": "Mínimo", "faixa": "< 0,15", "min": 0.0, "max": 0.15},
    {"nivel": "Baixo", "faixa": "0,15 a 0,40", "min": 0.15, "max": 0.40},
    {"nivel": "Médio", "faixa": "0,40 a 0,70", "min": 0.40, "max": 0.70},
    {"nivel": "Alto", "faixa": "0,70 a 0,95", "min": 0.70, "max": 0.95},
    {"nivel": "Crítico", "faixa": "> 0,95", "min": 0.95, "max": 1.0},
]


def _ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _proxy_base() -> str:
    return (os.environ.get("INEA_PROXY_URL") or "").strip()


def _build_proxy_url(proxy_base: str, target_url: str) -> str:
    sep = "&" if "?" in proxy_base else "?"
    return f"{proxy_base}{sep}url={urllib.parse.quote(target_url, safe='')}"


def fetch_bytes(
    url: str,
    *,
    allow_proxy: bool = True,
    timeout: int = 20,
    extra_headers: dict | None = None,
) -> tuple[bytes, dict, str]:
    """Busca bytes diretamente; se falhar tenta proxy INEA_PROXY_URL (sem expor token)."""
    ctx = _ssl_context()
    hdrs = dict(REQ_HEADERS)
    if extra_headers:
        hdrs.update(extra_headers)

    last_err = None
    try:
        req = urllib.request.Request(url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return r.read(), dict(r.headers), "direto"
    except Exception as exc:
        last_err = exc

    pbase = _proxy_base() if allow_proxy else ""
    if pbase:
        try:
            purl = _build_proxy_url(pbase, url)
            phdrs = {"User-Agent": REQ_HEADERS["User-Agent"]}
            if extra_headers and "Range" in extra_headers:
                phdrs["Range"] = extra_headers["Range"]
            req = urllib.request.Request(purl, headers=phdrs)
            with urllib.request.urlopen(req, timeout=timeout + 8, context=ctx) as r:
                return r.read(), dict(r.headers), "proxy"
        except Exception as exc:
            last_err = exc

    raise RuntimeError(str(last_err))


def fmt_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def fmt_brt(dt: datetime) -> str:
    return dt.astimezone(BRT).strftime("%d/%m/%Y %H:%M BRT")


def parse_http_last_modified(hdrs: dict) -> datetime | None:
    lm = hdrs.get("Last-Modified") or hdrs.get("last-modified")
    if not lm:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(lm)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def deg_to_cardinal(deg: float) -> str:
    dirs = ["N", "NE", "L", "SE", "S", "SO", "O", "NO"]
    return dirs[int((deg + 22.5) // 45) % 8]


def angular_diff_deg(a: float, b: float) -> float:
    d = abs(a - b) % 360.0
    return min(d, 360.0 - d)


def classify_inpe_fire_risk(val: float | None) -> str:
    """Classifica valor de Risco de Fogo (0 a 1) estritamente na escala oficial do INPE."""
    if val is None or not math.isfinite(val):
        return "Indisponível"
    if val < 0.15:
        return "Mínimo"
    if val <= 0.40:
        return "Baixo"
    if val <= 0.70:
        return "Médio"
    if val <= 0.95:
        return "Alto"
    return "Crítico"


def tiff_lzw_decode(data: bytes) -> bytes:
    """Decodificador LZW padrão TIFF (MSB-first, 9..12 bits, clear=256, EOI=257)."""
    out = bytearray()
    bit_buf = 0
    bit_cnt = 0
    pos = 0
    n = len(data)
    code_size = 9

    def read_code() -> int:
        nonlocal bit_buf, bit_cnt, pos
        while bit_cnt < code_size:
            if pos >= n:
                return 257
            bit_buf = (bit_buf << 8) | data[pos]
            pos += 1
            bit_cnt += 8
        bit_cnt -= code_size
        return (bit_buf >> bit_cnt) & ((1 << code_size) - 1)

    table = [bytes([i]) for i in range(256)] + [b"", b""]
    old_entry = None
    while True:
        code = read_code()
        if code == 257:
            break
        if code == 256:
            table = [bytes([i]) for i in range(256)] + [b"", b""]
            code_size = 9
            old_entry = None
            continue
        if code < len(table):
            entry = table[code]
        elif code == len(table) and old_entry is not None:
            entry = old_entry + old_entry[:1]
        else:
            raise RuntimeError(f"Código LZW inválido: {code}")
        out.extend(entry)
        if old_entry is not None:
            table.append(old_entry + entry[:1])
            tlen = len(table)
            if tlen == 511:
                code_size = 10
            elif tlen == 1023:
                code_size = 11
            elif tlen == 2047:
                code_size = 12
        old_entry = entry
    return bytes(out)


def _point_in_ring(lon: float, lat: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def _load_rio_das_ostras_polygon() -> list[list] | None:
    """Lê o contorno municipal IBGE de Rio das Ostras (3304524) já existente em data/georisk_redec1_geom.json."""
    if not GEOM_JSON.exists():
        return None
    try:
        raw = json.loads(GEOM_JSON.read_text(encoding="utf-8"))
        mr = raw.get("municipios_redec1")
        if isinstance(mr, dict) and RO_IBGE in mr:
            polys = mr[RO_IBGE].get("polygons")
            if isinstance(polys, list) and polys:
                return polys
    except Exception:
        pass
    return None


def read_inpe_fire_risk_cog(
    url: str,
    ro_rings: list[list] | None,
    *,
    allow_proxy: bool = True,
) -> tuple[dict, str]:
    """
    Lê apenas o tile COG 256x256 que cobre Rio das Ostras (~37 KB via Range Request)
    e extrai mediana/máximo municipal e regional (15 km em terra) na escala oficial do INPE.
    """
    head, hdrs, route = fetch_bytes(url, allow_proxy=allow_proxy, timeout=20, extra_headers={"Range": "bytes=0-65535"})
    endian = "<" if head[:2] == b"II" else ">"
    magic, ifd_off = struct.unpack(endian + "HI", head[2:8])
    if magic != 42:
        raise RuntimeError(f"GeoTIFF inválido (magic={magic})")

    def read_span(off: int, length: int) -> bytes:
        if off + length <= len(head):
            return head[off : off + length]
        b, _, _ = fetch_bytes(
            url,
            allow_proxy=allow_proxy,
            timeout=20,
            extra_headers={"Range": f"bytes={off}-{off + length - 1}"},
        )
        return b

    n_entries = struct.unpack(endian + "H", read_span(ifd_off, 2))[0]
    type_sizes = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8}
    type_fmts = {1: "B", 3: "H", 4: "I", 8: "h", 9: "i", 11: "f", 12: "d"}
    tags = {}
    for i in range(n_entries):
        entry = read_span(ifd_off + 2 + i * 12, 12)
        tag, typ, cnt, val_off = struct.unpack(endian + "HHII", entry)
        sz = type_sizes.get(typ, 1) * cnt
        raw_v = entry[8 : 8 + sz] if sz <= 4 else read_span(val_off, sz)
        if typ == 2:
            tags[tag] = raw_v.decode("utf-8", errors="replace").rstrip("\x00")
        elif typ in type_fmts:
            vals = struct.unpack(endian + f"{cnt}{type_fmts[typ]}", raw_v)
            tags[tag] = vals[0] if cnt == 1 else vals

    w, h = tags[256], tags[257]
    bps = tags.get(258, 64)
    comp = tags.get(259, 1)
    tw, th = tags[322], tags[323]
    sx, sy = tags[33550][0], tags[33550][1]
    _, _, _, ox, oy, _ = tags[33922][:6]

    col_ro = int((RO_LON - ox) / sx)
    row_ro = int((oy - RO_LAT) / sy)
    tx, ty = col_ro // tw, row_ro // th
    tidx = ty * ((w + tw - 1) // tw) + tx
    raw_tile = read_span(tags[324][tidx], tags[325][tidx])

    if comp == 5:
        decoded = tiff_lzw_decode(raw_tile)
    elif comp == 1:
        decoded = raw_tile
    else:
        import zlib
        decoded = zlib.decompress(raw_tile)

    dtype = (endian + "f8") if bps == 64 else (endian + "f4")
    tile_arr = np.frombuffer(decoded, dtype=dtype).reshape((th, tw))

    lr = row_ro % th
    lc = col_ro % tw

    # Extrai células válidas (0..1) estritamente dentro do polígono de Rio das Ostras
    mun_vals = []
    if ro_rings:
        for dr in range(-25, 26):
            rr = lr + dr
            if not (0 <= rr < th):
                continue
            lat_c = oy - ((ty * th + rr) + 0.5) * sy
            for dc in range(-25, 26):
                cc = lc + dc
                if not (0 <= cc < tw):
                    continue
                v = float(tile_arr[rr, cc])
                if not (math.isfinite(v) and 0.0 <= v <= 1.05):
                    continue
                lon_c = ox + ((tx * tw + cc) + 0.5) * sx
                if any(_point_in_ring(lon_c, lat_c, ring) for ring in ro_rings):
                    mun_vals.append(min(1.0, max(0.0, v)))

    # Fallback para raio terrestre ~15 km ao redor de Rio das Ostras caso o polígono não tenha células válidas
    patch = tile_arr[max(0, lr - 15) : min(th, lr + 16), max(0, lc - 15) : min(tw, lc + 16)]
    reg_valid = patch[np.isfinite(patch) & (patch >= 0.0) & (patch <= 1.05)]
    reg_vals = [float(min(1.0, max(0.0, x))) for x in reg_valid]

    use_vals = mun_vals if mun_vals else reg_vals
    if not use_vals:
        raise RuntimeError("Nenhuma célula terrestre válida de Risco de Fogo em Rio das Ostras")

    arr_u = np.array(use_vals, dtype=np.float64)
    med = round(float(np.median(arr_u)), 3)
    mean = round(float(np.mean(arr_u)), 3)
    vmax = round(float(np.max(arr_u)), 3)
    vmin = round(float(np.min(arr_u)), 3)
    lmod = parse_http_last_modified(hdrs)

    return {
        "valor_mediano": med,
        "valor_medio": mean,
        "valor_minimo": vmin,
        "valor_maximo": vmax,
        "nivel": classify_inpe_fire_risk(med),
        "nivel_maximo": classify_inpe_fire_risk(vmax),
        "celulas_validas_municipio": len(mun_vals),
        "celulas_validas_regiao_15km": len(reg_vals),
        "recorte": "poligono_ibge_3304524" if mun_vals else "entorno_terrestre_15km",
        "ultima_atualizacao_utc": fmt_utc(lmod) if lmod else None,
        "ultima_atualizacao_brt": fmt_brt(lmod) if lmod else None,
    }, route


def fetch_reference_satellite(*, allow_proxy: bool = True) -> tuple[str, str]:
    """Confirma o satélite de referência ativo em situacao_atual/config-sa/satelite.yaml."""
    try:
        raw, _, route = fetch_bytes(SATELITE_CONFIG_URL, allow_proxy=allow_proxy, timeout=12)
        txt = raw.decode("utf-8", errors="replace")
        m = re.search(r'pasta_do_satelite\s*:\s*["\']?([A-Za-z0-9_\-]+)', txt)
        if m:
            return m.group(1).upper(), route
    except Exception:
        pass
    return "AQUA_M-T", "direto"


def collect_aod_smoke(now_utc: datetime, *, allow_proxy: bool = True) -> tuple[dict, str]:
    """Lê o GeoTIFF mais recente de AOD 469 nm (fumaça/aerossóis observados, CAMS/INPE)."""
    for days_back in range(0, 5):
        dt_d = now_utc - timedelta(days=days_back)
        ymd = dt_d.strftime("%Y%m%d")
        url = f"{DATASERVER_BASE}/riscofogo_meteorologia/observado/fumaca_aod469/media_diaria_aod469_{ymd}.tiff"
        try:
            raw, hdrs, route = fetch_bytes(url, allow_proxy=allow_proxy, timeout=16)
            im = Image.open(io.BytesIO(raw))
            sx, sy = im.tag_v2[33550][0], im.tag_v2[33550][1]
            _, _, _, ox, oy, _ = im.tag_v2[33922][:6]
            arr = np.array(im, dtype=np.float32)
            c = int(round((RO_LON - ox) / sx))
            r = int(round((oy - RO_LAT) / sy))
            val = float(arr[r, c])
            if not math.isfinite(val):
                continue
            lmod = parse_http_last_modified(hdrs)
            age_h = round(max(0.0, (now_utc - lmod).total_seconds() / 3600.0), 1) if lmod else None
            # Escala informativa do índice AOD 469nm escalonado 0–1 do INPE (sem alarmismo)
            if val < 0.15:
                classe = "Baixa carga de aerossóis"
            elif val < 0.35:
                classe = "Carga moderada de aerossóis (inclui maresia/umidade/fumaça)"
            elif val < 0.60:
                classe = "Carga elevada de aerossóis"
            else:
                classe = "Carga muito elevada de aerossóis/fumaça"
            return {
                "disponivel": True,
                "produto": "media_diaria_aod469 (CAMS/ECMWF escalonado 0–1 pelo INPE)",
                "data_referencia": dt_d.strftime("%Y-%m-%d"),
                "aod469_escalonado_0_1": round(val, 3),
                "leitura_qualitativa": classe,
                "nota_metodologica": "Espessura óptica total de aerossóis em 469 nm (média diária em grade 0,4°); reflete a soma de maresia costeira, poeira, umidade e eventual fumaça.",
                "ultima_atualizacao_utc": fmt_utc(lmod) if lmod else None,
                "ultima_atualizacao_brt": fmt_brt(lmod) if lmod else None,
                "idade_horas": age_h,
            }, route
        except Exception:
            continue

    return {"disponivel": False, "nota_metodologica": "Arquivo diário AOD 469 nm indisponível nos últimos 5 dias."}, "direto"


def deduplicate_hotspots(raw_points: list[dict]) -> list[dict]:
    """
    Deduplica detecções multi-satélite que representam o mesmo foco de calor:
    agrupa pontos dentro de <= DEDUP_DIST_KM (3 km) e <= DEDUP_TIME_MIN (60 min)
    como 1 único evento, preservando o maior FRP, o horário mais recente e todos os satélites.
    """
    ordered = sorted(raw_points, key=lambda x: x["_dt_utc"], reverse=True)
    clusters: list[dict] = []

    for pt in ordered:
        matched = None
        for cl in clusters:
            dt_diff = abs((pt["_dt_utc"] - cl["_dt_utc"]).total_seconds()) / 60.0
            if dt_diff <= DEDUP_TIME_MIN:
                dist = haversine_km(pt["lat"], pt["lon"], cl["lat"], cl["lon"])
                if dist <= DEDUP_DIST_KM:
                    matched = cl
                    break
        if matched is None:
            clusters.append({
                "id": pt["id"],
                "lat": pt["lat"],
                "lon": pt["lon"],
                "horario_utc": pt["horario_utc"],
                "horario_brt": pt["horario_brt"],
                "municipio": pt["municipio"],
                "municipio_id": pt["municipio_id"],
                "estado": pt["estado"],
                "bioma": pt["bioma"],
                "em_rio_das_ostras": pt["em_rio_das_ostras"],
                "distancia_ro_km": pt["distancia_ro_km"],
                "azimute_desde_ro_deg": pt["azimute_desde_ro_deg"],
                "direcao_desde_ro": pt["direcao_desde_ro"],
                "frp_mw": pt["frp_mw"],
                "risco_fogo_ponto": pt["risco_fogo_ponto"],
                "satelite_principal": pt["satelite"],
                "satelites_detectores": [pt["satelite"]],
                "deteccoes_agrupadas": 1,
                "inclui_satelite_referencia": pt["eh_satelite_referencia"],
                "_dt_utc": pt["_dt_utc"],
            })
        else:
            matched["deteccoes_agrupadas"] += 1
            if pt["satelite"] not in matched["satelites_detectores"]:
                matched["satelites_detectores"].append(pt["satelite"])
            if pt["eh_satelite_referencia"]:
                matched["inclui_satelite_referencia"] = True
                matched["satelite_principal"] = pt["satelite"]
            if pt["frp_mw"] is not None and (matched["frp_mw"] is None or pt["frp_mw"] > matched["frp_mw"]):
                matched["frp_mw"] = pt["frp_mw"]
            if pt["em_rio_das_ostras"]:
                matched["em_rio_das_ostras"] = True

    cleaned = []
    for cl in clusters:
        c = {k: v for k, v in cl.items() if not k.startswith("_")}
        cleaned.append(c)
    return cleaned


def _parse_float(v) -> float | None:
    if v is None or v == "":
        return None
    try:
        f = float(str(v).replace(",", ".").replace("°", "").replace("%", "").replace("km/h", "").replace("mm", "").strip())
        return f if math.isfinite(f) else None
    except Exception:
        return None


def _cardinal_to_deg(card: str | None) -> float | None:
    if not card:
        return None
    m = {
        "N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5,
        "E": 90, "L": 90, "ESE": 112.5, "LSE": 112.5,
        "SE": 135, "SSE": 157.5, "S": 180, "SSW": 202.5, "SSO": 202.5,
        "SW": 225, "SO": 225, "WSW": 247.5, "OSO": 247.5,
        "W": 270, "O": 270, "WNW": 292.5, "ONO": 292.5,
        "NW": 315, "NO": 315, "NNW": 337.5, "NNO": 337.5,
    }
    return m.get(str(card).strip().upper())


def _read_local_weather_context() -> dict:
    """Lê temperatura, umidade, vento e chuva recente/prevista já coletados no portal."""
    ctx = {
        "temp_atual_c": None,
        "umidade_atual_pct": None,
        "vento_atual_kmh": None,
        "vento_direcao_deg": None,
        "vento_direcao_cardinal": None,
        "chuva_medida_24h_max_mm": None,
        "chuva_prevista_hoje_mm": None,
        "chuva_prevista_amanha_mm": None,
    }
    try:
        ac = json.loads((DATA_DIR / "acumulados_estacoes.json").read_text(encoding="utf-8"))
        max_24 = None
        for e in ac.get("estacoes") or []:
            v24 = _parse_float(e.get("chuva_24h") if e.get("chuva_24h") is not None else e.get("chuva_hoje"))
            if v24 is not None:
                max_24 = v24 if max_24 is None else max(max_24, v24)
            if ctx["temp_atual_c"] is None and e.get("temp_atual") is not None:
                ctx["temp_atual_c"] = _parse_float(e.get("temp_atual"))
            if ctx["umidade_atual_pct"] is None and e.get("umidade_atual") is not None:
                ctx["umidade_atual_pct"] = _parse_float(e.get("umidade_atual"))
            if ctx["vento_atual_kmh"] is None and e.get("vento_atual") is not None:
                ctx["vento_atual_kmh"] = _parse_float(e.get("vento_atual"))
        ctx["chuva_medida_24h_max_mm"] = round(max_24, 1) if max_24 is not None else None
    except Exception:
        pass

    try:
        om_raw = json.loads((DATA_DIR / "open_meteo_cache.json").read_text(encoding="utf-8"))
        om = om_raw.get("payload") if isinstance(om_raw.get("payload"), dict) else om_raw
        cur = om.get("current") or {}
        if ctx["temp_atual_c"] is None:
            ctx["temp_atual_c"] = _parse_float(cur.get("temperature_2m"))
        if ctx["umidade_atual_pct"] is None:
            ctx["umidade_atual_pct"] = _parse_float(cur.get("relative_humidity_2m"))
        if ctx["vento_atual_kmh"] is None:
            ctx["vento_atual_kmh"] = _parse_float(cur.get("wind_speed_10m"))
        wdir = _parse_float(cur.get("wind_direction_10m"))
        if wdir is not None:
            ctx["vento_direcao_deg"] = round(wdir, 0)
            ctx["vento_direcao_cardinal"] = deg_to_cardinal(wdir)
        daily = om.get("daily") or {}
        psums = daily.get("precipitation_sum") or []
        if len(psums) >= 1 and psums[0] is not None:
            ctx["chuva_prevista_hoje_mm"] = round(float(psums[0]), 1)
        if len(psums) >= 2 and psums[1] is not None:
            ctx["chuva_prevista_amanha_mm"] = round(float(psums[1]), 1)
    except Exception:
        pass

    try:
        wr = json.loads((DATA_DIR / "wind_rose.json").read_text(encoding="utf-8"))
        if ctx["vento_direcao_deg"] is None:
            dom = wr.get("direcao_predominante") or wr.get("predominante")
            ddeg = _cardinal_to_deg(dom)
            if ddeg is not None:
                ctx["vento_direcao_deg"] = ddeg
                ctx["vento_direcao_cardinal"] = dom
    except Exception:
        pass

    return ctx


def build_weather_cross_analysis(
    risco_hoje: dict | None,
    eventos_24h_cidade: list[dict],
    eventos_24h_raio: list[dict],
    eventos_48h_raio: list[dict],
    weather: dict,
) -> dict:
    """Cruza focos + risco de fogo com UR, vento e chuva recente/prevista, avaliando destaque e possível fumaça."""
    rf_nivel = (risco_hoje or {}).get("nivel") or "Indisponível"
    rf_val = (risco_hoje or {}).get("valor_mediano")
    ur = weather.get("umidade_atual_pct")
    temp = weather.get("temp_atual_c")
    vento = weather.get("vento_atual_kmh")
    wdir_deg = weather.get("vento_direcao_deg")
    wdir_card = weather.get("vento_direcao_cardinal")
    chuva24 = weather.get("chuva_medida_24h_max_mm")
    chuva_hoje = weather.get("chuva_prevista_hoje_mm")

    tempo_seco_quente_vento = bool(
        (ur is not None and ur <= 42.0)
        and ((temp is not None and temp >= 30.0) or (vento is not None and vento >= 18.0))
    )
    periodo_chuvoso_umido = bool(
        (chuva24 is not None and chuva24 >= 5.0)
        or (chuva_hoje is not None and chuva_hoje >= 5.0)
        or (ur is not None and ur >= 75.0)
    )

    # Verifica se há focos recentes (24h) com vento soprando DO foco EM DIREÇÃO a Rio das Ostras
    # Obs.: wdir_deg é a direção DE ONDE o vento sopra; azimute_desde_ro_deg é a direção ONDE está o foco.
    # Quando angular_diff(wdir_deg, azimute_desde_ro_deg) <= 40°, o vento vem do setor do foco para a cidade!
    focos_barlavento = []
    if wdir_deg is not None and eventos_24h_raio:
        for ev in eventos_24h_raio:
            az = ev.get("azimute_desde_ro_deg")
            if az is not None and angular_diff_deg(wdir_deg, az) <= 40.0:
                focos_barlavento.append(ev)

    possibilidade_fumaca = len(focos_barlavento) > 0

    # Define nível de destaque visual no site (discreto em períodos chuvosos sem focos!)
    if rf_nivel in ("Alto", "Crítico") or len(eventos_24h_cidade) > 0 or tempo_seco_quente_vento or possibilidade_fumaca:
        destaque = "destaque"
    elif rf_nivel == "Médio" or len(eventos_24h_raio) > 0:
        destaque = "moderado"
    else:
        destaque = "discreto"

    partes = []
    if len(eventos_24h_cidade) == 0 and len(eventos_24h_raio) == 0:
        partes.append(
            f"Nenhum foco de calor detectado por satélite em Rio das Ostras ou no raio de {int(RAIO_ENTORNO_KM)} km nas últimas 24h ({len(eventos_48h_raio)} evento(s) em 48h)."
        )
    else:
        partes.append(
            f"Foram detectados {len(eventos_24h_cidade)} evento(s) único(s) de calor em Rio das Ostras e {len(eventos_24h_raio)} no raio de {int(RAIO_ENTORNO_KM)} km nas últimas 24h ({len(eventos_48h_raio)} em 48h)."
        )

    if rf_val is not None:
        partes.append(f"O Risco de Fogo oficial do INPE hoje para o município está em nível {rf_nivel} (mediana {rf_val:.2f} na escala de 0 a 1).")

    if tempo_seco_quente_vento:
        partes.append(
            f"Atenção à combinação de ar mais seco ({ur:.0f}% UR), calor ({temp:.1f} °C) e vento ({vento:.0f} km/h), que favorece a propagação rápida de fogo em vegetação."
        )
    elif periodo_chuvoso_umido:
        chuva_txt = f"{chuva24:.1f} mm medidos em 24h" if chuva24 is not None else "umidade elevada"
        prev_txt = f" e previsão de {chuva_hoje:.1f} mm hoje" if (chuva_hoje is not None and chuva_hoje > 0) else ""
        partes.append(
            f"O cenário úmido/chuvoso ({chuva_txt}{prev_txt}) mantém o risco de propagação contido — lembrando que cobertura de nuvens também pode ocultar focos aos sensores orbitais."
        )

    aviso_fumaca = None
    if possibilidade_fumaca:
        ev0 = focos_barlavento[0]
        aviso_fumaca = (
            f"Com vento soprando de {wdir_card or f'{int(wdir_deg)}°'} e foco detectado a {ev0['distancia_ro_km']:.0f} km a {ev0['direcao_desde_ro']} ({ev0['municipio']}), "
            "há possibilidade de transporte de fumaça e redução temporária da qualidade do ar em Rio das Ostras (possibilidade, não certeza)."
        )
        partes.append(aviso_fumaca)

    return {
        "destaque_ui": destaque,
        "tempo_seco_quente_vento": tempo_seco_quente_vento,
        "periodo_chuvoso_umido": periodo_chuvoso_umido,
        "possibilidade_fumaca_vento": possibilidade_fumaca,
        "focos_na_direcao_do_vento_24h": len(focos_barlavento),
        "aviso_fumaca": aviso_fumaca,
        "meteorologia_referencia": weather,
        "resumo_integrado": " ".join(partes),
    }


def _mark_cache_degraded(err_msg: str) -> dict:
    """Preserva o último data/inpe_queimadas.json válido marcado como desatualizado sem quebrar nada."""
    now_utc = datetime.now(timezone.utc)
    if OUT_JSON.exists():
        try:
            old = json.loads(OUT_JSON.read_text(encoding="utf-8"))
        except Exception:
            old = {}
    else:
        old = {}

    old["atualizado_em_utc"] = fmt_utc(now_utc)
    old["atualizado_em_brt"] = fmt_brt(now_utc)
    old["status_coleta"] = "degraded_cache" if old.get("focos") else "error"
    old["desatualizado"] = True
    old["erro_coleta"] = err_msg
    if old.get("ultima_atualizacao_fonte_utc"):
        try:
            dt = datetime.fromisoformat(old["ultima_atualizacao_fonte_utc"].replace("Z", "+00:00"))
            old["idade_minutos"] = round(max(0.0, (now_utc - dt).total_seconds() / 60.0), 1)
        except Exception:
            pass
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(old, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return old


def collect_all(*, allow_proxy: bool = True, simulate_failure: bool = False) -> dict:
    if simulate_failure:
        return _mark_cache_degraded("Falha simulada (--simulate-failure) para teste de resiliência")

    now_utc = datetime.now(timezone.utc)
    cutoff_24h = now_utc - timedelta(hours=24)
    cutoff_48h = now_utc - timedelta(hours=48)
    rotas_usadas = set()
    erros = []

    # 1. Confirma satélite de referência oficial do programa Queimadas INPE
    sat_ref, r_sat = fetch_reference_satellite(allow_proxy=allow_proxy)
    rotas_usadas.add(r_sat)

    # 2. Coleta focos diários Brasil dos últimos 3 dias UTC (cobre exatamente janela móvel de 48h)
    raw_points_48h: list[dict] = []
    rj_ref_48h = 0
    rj_all_48h = 0
    rj_ref_24h = 0
    rj_all_24h = 0
    satellites_seen: set[str] = set()
    latest_csv_lmod: datetime | None = None
    csv_ok_count = 0

    for days_back in (0, 1, 2):
        day_dt = now_utc - timedelta(days=days_back)
        ymd = day_dt.strftime("%Y%m%d")
        url = f"{DATASERVER_BASE}/focos/csv/diario/Brasil/focos_diario_br_{ymd}.csv"
        try:
            raw_csv, hdrs, r_csv = fetch_bytes(url, allow_proxy=allow_proxy, timeout=25)
            rotas_usadas.add(r_csv)
            csv_ok_count += 1
            lmod = parse_http_last_modified(hdrs)
            if lmod and (latest_csv_lmod is None or lmod > latest_csv_lmod):
                latest_csv_lmod = lmod

            reader = csv.DictReader(io.StringIO(raw_csv.decode("utf-8", errors="replace")))
            for row in reader:
                dt_str = (row.get("data_hora_gmt") or "").strip()
                if not dt_str:
                    continue
                try:
                    dt_pt = datetime.strptime(dt_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
                except Exception:
                    continue
                if dt_pt < cutoff_48h or dt_pt > now_utc + timedelta(minutes=15):
                    continue

                sat = (row.get("satelite") or "").strip()
                if sat:
                    satellites_seen.add(sat)
                eh_ref = sat.upper() == sat_ref.upper()

                estado = (row.get("estado") or "").strip()
                if estado.upper() == "RIO DE JANEIRO":
                    rj_all_48h += 1
                    if eh_ref:
                        rj_ref_48h += 1
                    if dt_pt >= cutoff_24h:
                        rj_all_24h += 1
                        if eh_ref:
                            rj_ref_24h += 1

                try:
                    lat = float(row["lat"])
                    lon = float(row["lon"])
                except Exception:
                    continue

                mun_id = str(row.get("municipio_id") or "").strip()
                em_ro = mun_id == RO_IBGE or (row.get("municipio") or "").strip().upper() == "RIO DAS OSTRAS"
                dist = haversine_km(RO_LAT, RO_LON, lat, lon)
                if not em_ro and dist > RAIO_ENTORNO_KM:
                    continue

                az = bearing_deg(RO_LAT, RO_LON, lat, lon)
                raw_points_48h.append({
                    "id": row.get("id") or f"{ymd}_{lat:.4f}_{lon:.4f}",
                    "lat": round(lat, 5),
                    "lon": round(lon, 5),
                    "horario_utc": fmt_utc(dt_pt),
                    "horario_brt": fmt_brt(dt_pt),
                    "satelite": sat or "N/D",
                    "eh_satelite_referencia": eh_ref,
                    "municipio": (row.get("municipio") or "").strip().title() or "N/D",
                    "municipio_id": mun_id or None,
                    "estado": estado.title() or "Rio De Janeiro",
                    "bioma": (row.get("bioma") or "").strip() or "Mata Atlântica",
                    "em_rio_das_ostras": em_ro,
                    "distancia_ro_km": round(dist, 1),
                    "azimute_desde_ro_deg": round(az, 0),
                    "direcao_desde_ro": deg_to_cardinal(az),
                    "frp_mw": _parse_float(row.get("frp")),
                    "risco_fogo_ponto": _parse_float(row.get("risco_fogo")),
                    "dentro_24h": dt_pt >= cutoff_24h,
                    "_dt_utc": dt_pt,
                })
        except Exception as exc:
            # No início do dia UTC o arquivo de hoje pode ainda não ter sido gerado; só falha se nenhum CSV responder
            if days_back > 0:
                erros.append(f"focos_diario_{ymd}: {exc}")

    if csv_ok_count == 0:
        return _mark_cache_degraded(f"Falha ao baixar CSVs diários de focos do INPE: {'; '.join(erros)}")

    # 2b. Complementa com o último arquivo 10min (para capturar detecções dos últimos minutos se ainda não estiverem no CSV diário)
    latest_10m_file = None
    try:
        dir_raw, _, r_10 = fetch_bytes(f"{DATASERVER_BASE}/focos/csv/10min/", allow_proxy=allow_proxy, timeout=12)
        rotas_usadas.add(r_10)
        f10_list = re.findall(r'href="(focos_10min_\d{8}_\d{4}\.csv)"', dir_raw.decode("utf-8", errors="replace"))
        if f10_list:
            latest_10m_file = f10_list[-1]
            c10_raw, h10, _ = fetch_bytes(f"{DATASERVER_BASE}/focos/csv/10min/{latest_10m_file}", allow_proxy=allow_proxy, timeout=12)
            lmod10 = parse_http_last_modified(h10)
            if lmod10 and (latest_csv_lmod is None or lmod10 > latest_csv_lmod):
                latest_csv_lmod = lmod10
            for row in csv.DictReader(io.StringIO(c10_raw.decode("utf-8", errors="replace"))):
                try:
                    lat, lon = float(row["lat"]), float(row["lon"])
                except Exception:
                    continue
                dist = haversine_km(RO_LAT, RO_LON, lat, lon)
                if dist > RAIO_ENTORNO_KM:
                    continue
                try:
                    dt_pt = datetime.strptime(row["data"].strip(), "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
                except Exception:
                    continue
                sat = (row.get("satelite") or "").strip()
                az = bearing_deg(RO_LAT, RO_LON, lat, lon)
                raw_points_48h.append({
                    "id": f"10min_{dt_pt.strftime('%Y%m%d%H%M')}_{lat:.4f}_{lon:.4f}",
                    "lat": round(lat, 5),
                    "lon": round(lon, 5),
                    "horario_utc": fmt_utc(dt_pt),
                    "horario_brt": fmt_brt(dt_pt),
                    "satelite": sat or "N/D",
                    "eh_satelite_referencia": sat.upper() == sat_ref.upper(),
                    "municipio": "Entorno Rio das Ostras (10 min)",
                    "municipio_id": None,
                    "estado": "Rio de Janeiro",
                    "bioma": "Mata Atlântica",
                    "em_rio_das_ostras": dist <= 12.0,
                    "distancia_ro_km": round(dist, 1),
                    "azimute_desde_ro_deg": round(az, 0),
                    "direcao_desde_ro": deg_to_cardinal(az),
                    "frp_mw": None,
                    "risco_fogo_ponto": None,
                    "dentro_24h": dt_pt >= cutoff_24h,
                    "_dt_utc": dt_pt,
                })
    except Exception:
        pass

    # Separa 24h vs 48h e aplica deduplicação multi-satélite + contagem estrita satélite de referência
    raw_24h = [p for p in raw_points_48h if p["dentro_24h"]]
    eventos_24h = deduplicate_hotspots(raw_24h)
    eventos_48h = deduplicate_hotspots(raw_points_48h)

    ev_24h_cidade = [e for e in eventos_24h if e["em_rio_das_ostras"]]
    ev_48h_cidade = [e for e in eventos_48h if e["em_rio_das_ostras"]]

    ref_24h_cidade = sum(1 for p in raw_24h if p["em_rio_das_ostras"] and p["eh_satelite_referencia"])
    ref_48h_cidade = sum(1 for p in raw_points_48h if p["em_rio_das_ostras"] and p["eh_satelite_referencia"])
    ref_24h_raio = sum(1 for p in raw_24h if p["eh_satelite_referencia"])
    ref_48h_raio = sum(1 for p in raw_points_48h if p["eh_satelite_referencia"])

    # 3. Coleta Risco de Fogo oficial (T0 hoje, T1 amanhã, T2 +2d, T3 +3d) via Range Request COG
    ro_rings = _load_rio_das_ostras_polygon()
    risco_horizontes = {}
    risco_lmod_utc = None
    for idx, label in ((0, "hoje_T0"), (1, "amanha_T1"), (2, "dia2_T2"), (3, "dia3_T3")):
        url_rf = f"{DATASERVER_BASE}/riscofogo_meteorologia/previsto/risco_fogo/RF.PREV.T{idx}.tif"
        try:
            rf_obj, r_rf = read_inpe_fire_risk_cog(url_rf, ro_rings, allow_proxy=allow_proxy)
            rotas_usadas.add(r_rf)
            risco_horizontes[label] = rf_obj
            if idx == 0 and rf_obj.get("ultima_atualizacao_utc"):
                risco_lmod_utc = rf_obj["ultima_atualizacao_utc"]
        except Exception as exc:
            erros.append(f"risco_fogo_T{idx}: {exc}")

    # 4. Coleta Fumaça / Aerossóis AOD 469 nm (se disponível)
    aod_obj, r_aod = collect_aod_smoke(now_utc, allow_proxy=allow_proxy)
    if aod_obj.get("disponivel"):
        rotas_usadas.add(r_aod)

    # 5. Cruzamento com meteorologia atual/prevista do portal
    weather_ctx = _read_local_weather_context()
    risco_hoje = risco_horizontes.get("hoje_T0")
    cruzamento = build_weather_cross_analysis(
        risco_hoje,
        ev_24h_cidade,
        eventos_24h,
        eventos_48h,
        weather_ctx,
    )

    fonte_dt = latest_csv_lmod or now_utc
    idade_min = round(max(0.0, (now_utc - fonte_dt).total_seconds() / 60.0), 1)
    desatualizado = (idade_min / 60.0) > STALE_HOURS_FOCOS

    payload = {
        "schema_version": 1,
        "fonte": "INPE — Programa Queimadas (BDQueimadas / Risco de Fogo)",
        "portal_url": PORTAL_URL,
        "dataserver_url": f"{DATASERVER_BASE}/",
        "municipio_foco": {"nome": "Rio das Ostras", "uf": "RJ", "codigo_ibge": RO_IBGE, "lat": RO_LAT, "lon": RO_LON},
        "raio_entorno_km": RAIO_ENTORNO_KM,
        "atualizado_em_utc": fmt_utc(now_utc),
        "atualizado_em_brt": fmt_brt(now_utc),
        "ultima_atualizacao_fonte_utc": fmt_utc(fonte_dt),
        "ultima_atualizacao_fonte_brt": fmt_brt(fonte_dt),
        "idade_minutos": idade_min,
        "desatualizado": desatualizado,
        "status_coleta": "ok" if not desatualizado else "degraded_cache",
        "rota_usada": "proxy" if "proxy" in rotas_usadas else "direto",
        "erro_coleta": "; ".join(erros) if erros else None,
        "metodo_contagem": {
            "satelite_referencia_oficial": sat_ref,
            "deduplicacao_multi_satelite": f"Agrupa detecções de todos os satélites dentro de <= {DEDUP_DIST_KM:.0f} km e <= {int(DEDUP_TIME_MIN)} min como 1 único evento de calor, evitando contagem dupla do mesmo fogo por múltiplos sensores.",
            "satelites_ativos_nos_csvs": sorted(satellites_seen),
            "arquivo_10min_recente": latest_10m_file,
        },
        "aviso_interpretacao": (
            "Foco de calor é uma anomalia térmica detectada por satélite e não equivale automaticamente a incêndio florestal confirmado: "
            "pode corresponder a queimada controlada, fogo em pastagem ou outra fonte intensa de calor; da mesma forma, nuvens densas podem ocultar focos aos sensores orbitais."
        ),
        "focos": {
            "ultimas_24h": {
                "rio_das_ostras_eventos_unicos": len(ev_24h_cidade),
                "rio_das_ostras_satelite_referencia": ref_24h_cidade,
                "raio_50km_eventos_unicos": len(eventos_24h),
                "raio_50km_satelite_referencia": ref_24h_raio,
                "raio_50km_deteccoes_brutas": len(raw_24h),
                "estado_rj_satelite_referencia": rj_ref_24h,
                "estado_rj_deteccoes_brutas": rj_all_24h,
            },
            "ultimas_48h": {
                "rio_das_ostras_eventos_unicos": len(ev_48h_cidade),
                "rio_das_ostras_satelite_referencia": ref_48h_cidade,
                "raio_50km_eventos_unicos": len(eventos_48h),
                "raio_50km_satelite_referencia": ref_48h_raio,
                "raio_50km_deteccoes_brutas": len(raw_points_48h),
                "estado_rj_satelite_referencia": rj_ref_48h,
                "estado_rj_deteccoes_brutas": rj_all_48h,
            },
            "lista_recentes_48h": eventos_48h[:40],
        },
        "risco_fogo": {
            "disponivel": bool(risco_hoje),
            "fonte_grade": "INPE FireRisk Previsto (RF.PREV.T0..T3, resolução 0,01° ~ 1 km)",
            "escala_oficial_inpe": ESCALA_RISCO_FOGO_OFICIAL,
            "hoje": risco_hoje,
            "amanha": risco_horizontes.get("amanha_T1"),
            "dia2": risco_horizontes.get("dia2_T2"),
            "dia3": risco_horizontes.get("dia3_T3"),
            "ultima_atualizacao_utc": risco_lmod_utc,
        },
        "fumaca_aerossois": aod_obj,
        "cruzamento_meteorologico": cruzamento,
    }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor INPE Programa Queimadas (Rio das Ostras e raio 50 km)")
    parser.add_argument("--no-proxy", action="store_true", help="Desabilita fallback via INEA_PROXY_URL")
    parser.add_argument("--simulate-failure", action="store_true", help="Simula falha para testar cache degradado")
    args = parser.parse_args()

    res = collect_all(allow_proxy=not args.no_proxy, simulate_failure=args.simulate_failure)
    f24 = (res.get("focos") or {}).get("ultimas_24h") or {}
    f48 = (res.get("focos") or {}).get("ultimas_48h") or {}
    rf = ((res.get("risco_fogo") or {}).get("hoje") or {})
    print(
        f"[INPE QUEIMADAS] status={res.get('status_coleta')} rota={res.get('rota_usada')} "
        f"24h(RO={f24.get('rio_das_ostras_eventos_unicos')},50km={f24.get('raio_50km_eventos_unicos')}) "
        f"48h(RO={f48.get('rio_das_ostras_eventos_unicos')},50km={f48.get('raio_50km_eventos_unicos')}) "
        f"risco_hoje={rf.get('nivel')}({rf.get('valor_mediano')}) idade={res.get('idade_minutos')}m"
    )
    if res.get("erro_coleta"):
        print(f"[INPE QUEIMADAS] avisos: {res['erro_coleta']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
