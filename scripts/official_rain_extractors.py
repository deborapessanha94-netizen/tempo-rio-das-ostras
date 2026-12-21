"""
Extratores Numéricos e Probabilísticos das Fontes Oficiais Brasileiras — @tempoemriodasostras
Lê e extrai dados reais (sem estimativas sintéticas) de:
1. INMET Meteograma COSMO 7x7km (https://meteograma.inmet.gov.br/3304524/dinamico) - 12 UTC & 00 UTC
2. INMET VIME (https://vime.inmet.gov.br/SE) - COSMO 2.8km SE-RJ & COSMO 7km SE (prec24h, prec2dias, PWAT, CAPE)
3. CPTEC/INPE WRF Meteograma (3866.png) + Mapas Probabilísticos P>=5mm (24h/48h/72h) & Tempo Severo
4. INEA RadarTool / Alerta de Cheias (status_municipios.php)
"""

import base64
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
import ssl
import time
import urllib.request

import numpy as np
from PIL import Image, ImageOps

try:
    from scripts import inea_cheias_service as _inea_ocr
except ImportError:
    import inea_cheias_service as _inea_ocr

BRT = timezone(timedelta(hours=-3))
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
VIME_HEADERS = {**HEADERS, "Origin": "https://vime.inmet.gov.br", "Referer": "https://vime.inmet.gov.br/SE"}
CPTEC_HEADERS = {**HEADERS, "Referer": "https://www.cptec.inpe.br/"}

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

# Coordenadas pixel de Rio das Ostras (-22.5269, -41.9450) calibradas por imagem:
# VIME COSMO2P8 SE-RJ (683x680): 44W=166, 42W=498, 22S=312, Búzios=(518,442), Macaé=(532,376)
# VIME COSMO2P8 SE-RJ (base 683x680): pixels terrestres limpos de Rio das Ostras (entre Macaé e Búzios, escalados dinamicamente)
VIME_SE_RJ_POINTS = [
    (518, 405), (517, 404), (519, 404), (516, 405),
    (519, 405), (517, 406), (518, 403), (515, 406), (516, 403),
]
# VIME COSMO7 SE (700x700): pixels continentais limpos de Rio das Ostras (-22.5269S, -41.9450W, calibrado na grade 40W/50W/20S)
VIME_SE_COSMO7_POINTS = [
    (486, 473), (487, 473), (488, 473), (485, 474),
    (486, 474), (487, 474), (488, 472), (489, 472), (485, 473), (484, 474),
]
# CPTEC Mapas Multimodel Brasil (1238x1602): costa leste RJ (Rio das Ostras e interior adjacente livres de antialiasing de borda)
CPTEC_P05_POINTS = [
    (877, 1077), (878, 1077), (875, 1078),
    (866, 1076), (867, 1076), (866, 1077), (867, 1077),
]
# CPTEC Mapas Previsão Probabilística Nowcasting (1150x1025): Rio das Ostras / Litoral Leste RJ
CPTEC_NOWCAST_POINTS = [
    (819, 735), (820, 735), (821, 735),
    (820, 734), (821, 734), (818, 736),
]

VIME_PREC_BINS = [
    (0, 1), (1, 3), (3, 5), (5, 7), (7, 9), (9, 12), (12, 16), (16, 20),
    (20, 30), (30, 40), (40, 50), (50, 60), (60, 70), (70, 90), (90, 125), (125, 200), (200, 300),
]
VIME_PWAT_BINS = [
    (4, 6), (6, 8), (8, 10), (10, 12), (12, 14), (14, 16), (16, 18), (18, 20),
    (20, 25), (25, 30), (30, 35), (35, 40), (40, 45), (45, 50), (50, 55), (55, 60), (60, 80),
]
VIME_CAPE_BINS = [
    (0, 100), (100, 250), (250, 500), (500, 750), (750, 1000), (1000, 1500), (1500, 2000), (2000, 3500),
]


def _fetch_bytes(url, headers=None, timeout=14, retries=3):
    import urllib.error as _uerr
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers or HEADERS)
            with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as r:
                return r.read()
        except _uerr.HTTPError as e:
            last_err = e
            if attempt < retries - 1 and e.code in (429, 502, 503, 504):
                ra = e.headers.get("Retry-After") if e.headers else None
                try:
                    wait_s = min(35.0, float(ra)) if ra else (4.0 * (2 ** attempt))
                except Exception:
                    wait_s = 4.0 * (2 ** attempt)
                time.sleep(wait_s)
            else:
                raise
        except Exception as e:
            last_err = e
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
            else:
                raise
    raise last_err


def _build_optional_proxy_url(target_url: str):
    proxy_base = os.environ.get("INEA_PROXY_URL", "").strip()
    if not proxy_base:
        return None
    import urllib.parse as _up
    quoted = _up.quote(target_url, safe="")
    if "{url}" in proxy_base:
        return proxy_base.replace("{url}", quoted)
    sep = "&url=" if "?" in proxy_base else "?url="
    return f"{proxy_base}{sep}{quoted}"


def _fetch_json(url, headers=None, timeout=14, retries=3):
    return json.loads(_fetch_bytes(url, headers=headers, timeout=timeout, retries=retries).decode("utf-8"))


def _ocr_stitched(crops_list):
    """Concatena recortes pequenos em faixa larga em escala de cinza para leitura limpa em Windows/Linux."""
    strips = []
    for im in crops_list:
        gray = ImageOps.autocontrast(ImageOps.grayscale(im)).convert("RGB")
        pim = gray.resize((im.width * 4, im.height * 4), Image.Resampling.BICUBIC)
        strips.append(ImageOps.expand(pim, border=24, fill=(255, 255, 255)))
    total_w = sum(s.width for s in strips) + 40
    max_h = max(s.height for s in strips)
    canvas = Image.new("RGB", (total_w, max_h), (255, 255, 255))
    x = 20
    for s in strips:
        canvas.paste(s, (x, (max_h - s.height) // 2))
        x += s.width + 20

    for psm in (7, 6):
        res = _inea_ocr._ocr_crops_tesseract({"s": (canvas, psm)})
        if res.get("s"):
            return res["s"]
    res_w = _inea_ocr._ocr_crops_windows({"s": (canvas, 7)})
    return res_w.get("s", "")


def _b64_to_pil(b64_str):
    from io import BytesIO
    raw = b64_str.split(",", 1)[1] if "," in b64_str else b64_str
    return Image.open(BytesIO(base64.b64decode(raw))).convert("RGB")


def _sample_vime_colorbar(pil_img, bins, sample_points, max_dist=55.0):
    arr = np.array(pil_img.convert("RGB"))
    h, w, _ = arr.shape
    min_req = max(5, len(bins) // 2)
    bar_candidates = []
    for ry in range(max(0, h - 28), h - 4):
        uniq = len(set(tuple(arr[ry, x]) for x in range(20, w - 20, max(10, w // 18))))
        if uniq >= min_req:
            bar_candidates.append((uniq, ry))
    if bar_candidates:
        max_uniq = max(u for u, _ in bar_candidates)
        best_rows = [ry for u, ry in bar_candidates if u >= max_uniq - 1]
        bar_y = best_rows[len(best_rows) // 2]
    else:
        bar_y = h - 16

    step = w / float(len(bins))
    palette = []
    for i, (b0, b1) in enumerate(bins):
        cx = min(w - 3, max(2, int((i + 0.5) * step)))
        patch_bar = np.median(arr[max(0, bar_y - 2):min(h, bar_y + 3), cx - 2:cx + 3], axis=(0, 1))
        palette.append((b0, b1, patch_bar))

    votes = []
    for px, py in sample_points:
        if not (0 <= px < w and 0 <= py < h):
            continue
        rgb = arr[py, px].astype(float)
        # Ignora linhas pretas de contorno/divisa para não confundir com a faixa extrema da barra
        if float(rgb.max()) < 30.0:
            continue
        # Branco puro / quase branco no mapa de precipitação representa sempre a faixa mínima (0 a 1 mm)
        if bins[0][0] == 0 and bins[0][1] <= 1 and float(rgb.min()) >= 245.0:
            votes.append((bins[0][0], bins[0][1]))
            continue
        best = min(palette, key=lambda p: float(np.linalg.norm(rgb - p[2].astype(float))))
        dist = float(np.linalg.norm(rgb - best[2].astype(float)))
        if dist <= max_dist:
            votes.append((best[0], best[1]))

    if not votes:
        return None
    votes.sort(key=lambda t: (t[0] + t[1]) / 2.0)
    b0, b1 = votes[len(votes) // 2]
    if b0 == 0 and b1 <= 1:
        rep = 0.2
    elif b1 >= 200:
        rep = float(b0)
    else:
        rep = round((b0 + b1) / 2.0, 1)
    return {"min": b0, "max": b1, "rep": rep, "faixa": f"{b0} a {b1}"}


_INMET_GLYPHS_GRAY = {
    "0": np.array([[0.18,0.74,0.73,0.58,0.01],[0.76,0.15,0.00,0.58,0.33],[0.85,0.00,0.00,0.30,0.57],[0.80,0.00,0.00,0.24,0.65],[0.85,0.00,0.00,0.29,0.58],[0.79,0.11,0.00,0.55,0.34],[0.23,0.79,0.69,0.65,0.02]]),
    "1": np.array([[0.01,0.47,0.79,0.05,0.00],[0.35,0.40,0.85,0.05,0.00],[0.00,0.00,0.85,0.05,0.00],[0.00,0.00,0.85,0.05,0.00],[0.00,0.00,0.85,0.05,0.00],[0.00,0.00,0.85,0.05,0.00],[0.45,0.75,0.96,0.77,0.50]]),
    "2": np.array([[0.02,0.61,0.74,0.77,0.31],[0.28,0.55,0.00,0.08,0.87],[0.00,0.00,0.00,0.13,0.79],[0.00,0.00,0.08,0.75,0.22],[0.00,0.15,0.78,0.20,0.00],[0.06,0.78,0.13,0.00,0.00],[0.46,0.89,0.75,0.75,0.75]]),
    "3": np.array([[0.29,0.76,0.73,0.67,0.04],[0.73,0.06,0.00,0.59,0.36],[0.00,0.00,0.02,0.69,0.26],[0.00,0.35,0.87,0.62,0.01],[0.00,0.00,0.00,0.55,0.45],[0.73,0.02,0.00,0.40,0.55],[0.44,0.78,0.67,0.79,0.13]]),
    "4": np.array([[0.00,0.00,0.37,0.70,0.00],[0.00,0.11,0.71,0.80,0.00],[0.00,0.68,0.16,0.80,0.00],[0.41,0.41,0.03,0.80,0.00],[0.82,0.25,0.27,0.85,0.19],[0.44,0.44,0.45,0.89,0.33],[0.00,0.00,0.03,0.80,0.00]]),
    "5": np.array([[0.62,0.75,0.74,0.74,0.17],[0.76,0.09,0.00,0.00,0.00],[0.83,0.22,0.35,0.13,0.00],[0.73,0.53,0.39,0.83,0.23],[0.00,0.00,0.00,0.33,0.58],[0.54,0.01,0.00,0.44,0.49],[0.47,0.78,0.68,0.73,0.06]]),
    "6": np.array([[0.06,0.67,0.75,0.71,0.05],[0.57,0.31,0.00,0.32,0.16],[0.82,0.15,0.40,0.20,0.00],[0.92,0.51,0.28,0.78,0.26],[0.90,0.01,0.00,0.32,0.58],[0.69,0.18,0.00,0.43,0.49],[0.16,0.76,0.66,0.76,0.08]]),
    "7": np.array([[0.73,0.74,0.74,0.78,0.48],[0.00,0.00,0.00,0.67,0.16],[0.00,0.00,0.31,0.53,0.00],[0.00,0.00,0.77,0.06,0.00],[0.00,0.23,0.65,0.00,0.00],[0.00,0.52,0.38,0.00,0.00],[0.00,0.67,0.26,0.00,0.00]]),
    "8": np.array([[0.28,0.72,0.66,0.65,0.04],[0.84,0.08,0.00,0.54,0.38],[0.71,0.25,0.01,0.66,0.26],[0.26,0.84,0.73,0.73,0.04],[0.86,0.05,0.00,0.42,0.49],[0.89,0.02,0.00,0.38,0.55],[0.43,0.73,0.60,0.75,0.12]]),
    "9": np.array([[0.25,0.76,0.74,0.54,0.00],[0.84,0.10,0.00,0.65,0.26],[0.88,0.00,0.00,0.42,0.50],[0.75,0.33,0.13,0.74,0.57],[0.09,0.55,0.57,0.49,0.48],[0.34,0.05,0.00,0.68,0.21],[0.40,0.80,0.71,0.53,0.00]]),
}


def _match_inmet_digit_gray(patch):
    """Compara recorte 7x5 em tons de cinza com a fonte determinística do meteograma INMET."""
    if patch.shape != (7, 5):
        return None, 9.0
    best_d, best_err = None, 9.0
    for d, tmpl in _INMET_GLYPHS_GRAY.items():
        err = float(np.abs(patch - tmpl).mean())
        if err < best_err:
            best_err, best_d = err, d
    return best_d, best_err


def _decode_inmet_tick_gray(sub):
    """Decodifica um rótulo numérico do eixo Y (ex: 20.0, 17.5, 15.0, 100.0) preservando ponto decimal."""
    if sub.shape[0] < 7:
        padded = np.zeros((7, sub.shape[1]), dtype=float)
        padded[: sub.shape[0], :] = sub
        sub = padded
    else:
        sub = sub[:7]
    w = sub.shape[1]
    if w < 4:
        return None
    dec = None
    int_w = w
    if w >= 12:
        dot_slice = sub[:, max(0, w - 8) : w - 5]
        if dot_slice.shape[1] >= 2 and dot_slice[:5, :].max() < 0.20 and dot_slice[6, :].max() > 0.20:
            d_dec, err_dec = _match_inmet_digit_gray(sub[:, w - 5 : w])
            if err_dec < 0.25:
                dec = d_dec
                int_w = w - 8
                while int_w > 0 and sub[:, int_w - 1].max() < 0.12:
                    int_w -= 1
    if int_w < 3:
        return None
    if int_w <= 6:
        p = sub[:, :5] if int_w >= 5 else np.pad(sub[:, :int_w], ((0, 0), (0, 5 - int_w)))
        d, e = _match_inmet_digit_gray(p)
        s = d if e < 0.25 else None
    elif int_w <= 12:
        best_s, best_e = None, 9.0
        for sx1 in (0, 1):
            for sx2 in (max(4, int_w - 5), max(4, int_w - 6), 5, 6):
                if sx1 + 5 > w or sx2 + 5 > w or sx2 < sx1 + 4:
                    continue
                d1, e1 = _match_inmet_digit_gray(sub[:, sx1 : sx1 + 5])
                d2, e2 = _match_inmet_digit_gray(sub[:, sx2 : sx2 + 5])
                e = (e1 + e2) * 0.5
                if e < best_e:
                    best_e, best_s = e, d1 + d2
        s = best_s if best_e < 0.25 else None
    else:
        best_s, best_e = None, 9.0
        for sx2 in (5, 6):
            for sx3 in (max(9, int_w - 5), max(9, int_w - 6)):
                if sx3 + 5 > w or sx3 < sx2 + 4:
                    continue
                d1, e1 = _match_inmet_digit_gray(sub[:, 0:5])
                d2, e2 = _match_inmet_digit_gray(sub[:, sx2 : sx2 + 5])
                d3, e3 = _match_inmet_digit_gray(sub[:, sx3 : sx3 + 5])
                e = (e1 + e2 + e3) / 3.0
                if e < best_e:
                    best_e, best_s = e, d1 + d2 + d3
        s = best_s if best_e < 0.25 else None
    if s is None:
        return None
    return float(f"{s}.{dec}" if dec is not None else s)


def _read_inmet_y_max_accurate(arr_rgb, y_top, x_left):
    """Lê todos os ticks do eixo Y de precipitação e valida a progressão linear até o topo do gráfico."""
    gray = arr_rgb.astype(float).mean(axis=2)
    dark = np.clip((255.0 - gray) / 255.0, 0.0, 1.0)
    x_a = max(0, x_left - 34)
    x_b = max(4, x_left - 3)
    y_start = max(0, y_top - 8)
    y_end = min(arr_rgb.shape[0], y_top + 125)
    row_has = dark[:, x_a:x_b].max(axis=1) > 0.35
    ticks = []
    y = y_start
    while y < y_end:
        if row_has[y]:
            y0 = y
            while y < y_end and row_has[y]:
                y += 1
            if 5 <= (y - y0) <= 8:
                cols = np.where(dark[y0:y, x_a:x_b].max(axis=0) > 0.25)[0]
                if len(cols) >= 4:
                    val = _decode_inmet_tick_gray(dark[y0:y, x_a + int(cols[0]) : x_a + int(cols[-1]) + 1])
                    if val is not None:
                        ticks.append(((y0 + y) * 0.5, val))
        else:
            y += 1
    if not ticks:
        return None
    if len(ticks) >= 3:
        top_yc, top_val = ticks[0]
        diffs = [round(ticks[i][1] - ticks[i + 1][1], 2) for i in range(len(ticks) - 1)]
        pos_diffs = [d for d in diffs if d > 0]
        if pos_diffs:
            step = max(set(pos_diffs), key=pos_diffs.count)
            if abs((top_val - ticks[1][1]) - step) < 0.2 and top_yc <= y_top + 10:
                return round(float(top_val), 1)
            if abs((ticks[1][1] - ticks[2][1]) - step) < 0.2:
                return round(float(ticks[1][1] + step), 1)
    return round(float(ticks[0][1]), 1)


_INMET_GLYPHS_7X5 = {
    "0": ["01110", "10010", "10001", "10001", "10001", "10010", "01110"],
    "1": ["01100", "10100", "00100", "00100", "00100", "00100", "11111"],
    "2": ["01110", "10011", "00010", "00110", "01100", "11000", "11111"],
    "3": ["01110", "10010", "00010", "00110", "00011", "10011", "11110"],
    "4": ["00010", "00110", "01010", "11010", "10010", "11110", "00010"],
    "5": ["11110", "10000", "10000", "11110", "00001", "10011", "11110"],
    "6": ["01110", "10000", "10100", "11010", "10001", "10011", "01110"],
    "7": ["11111", "00010", "00010", "00100", "00100", "01100", "01000"],
    "8": ["01110", "10010", "10010", "01110", "10010", "10010", "01111"],
    "9": ["01110", "01001", "11001", "01001", "00101", "00001", "01110"],
}


def _read_inmet_y_max_bitmap(pil_img, y_top, x_left):
    """Lê o número inteiro no topo do eixo Y do meteograma INMET pelos glifos bitmap 5x7."""
    gray = np.array(pil_img.convert("L"))
    y0 = max(0, y_top - 8)
    y1 = min(gray.shape[0], y_top + 10)
    x0 = max(0, x_left - 28)
    x1 = max(x0 + 6, x_left - 1)
    mask = gray[y0:y1, x0:x1] < 160
    r_idx = np.where(mask.any(axis=1))[0]
    if len(r_idx) == 0:
        return None
    bands = []
    s = int(r_idx[0])
    p = s
    for r in r_idx[1:]:
        ri = int(r)
        if ri > p + 2:
            bands.append((s, p))
            s = ri
        p = ri
    bands.append((s, p))
    target_r = y_top - y0
    b0, b1 = min(bands, key=lambda b: abs(((b[0] + b[1]) / 2.0) - target_r))
    if (b1 - b0 + 1) < 5:
        return None
    band_m = mask[b0:b1 + 1, :]
    c_active = np.where(band_m.any(axis=0))[0]
    if len(c_active) == 0:
        return None

    col_segs = []
    cs = int(c_active[0])
    cp = cs
    for c in c_active[1:]:
        ci = int(c)
        if ci > cp + 1:
            col_segs.append((cs, cp))
            cs = ci
        cp = ci
    col_segs.append((cs, cp))

    digits = []
    for cx0, cx1 in col_segs:
        sub_segs = [(cx0, min(cx0 + 4, cx1)), (cx0 + 5, cx1)] if (cx1 - cx0 + 1) >= 9 else [(cx0, cx1)]
        for sx0, sx1 in sub_segs:
            g = band_m[:, sx0:sx1 + 1]
            gh, gw = g.shape
            norm = np.zeros((7, 5), dtype=float)
            for rr in range(7):
                src_r = min(gh - 1, int(round(rr * (gh - 1) / 6.0))) if gh > 1 else 0
                for cc in range(5):
                    src_c = min(gw - 1, int(round(cc * (gw - 1) / 4.0))) if gw > 1 else 0
                    norm[rr, cc] = 1.0 if g[src_r, src_c] else 0.0
            best_d, best_score = None, -1e9
            for dig, rows_t in _INMET_GLYPHS_7X5.items():
                tmpl = np.array([[1.0 if ch == "1" else 0.0 for ch in r_s] for r_s in rows_t])
                inter = float((norm * tmpl).sum())
                union = float(np.maximum(norm, tmpl).sum()) or 1.0
                score = inter / union
                if score > best_score:
                    best_score = score
                    best_d = dig
            if best_d is not None and best_score >= 0.45:
                digits.append(best_d)
    if digits:
        try:
            val = float(int("".join(digits)))
            if 1.0 <= val <= 500.0:
                return val
        except ValueError:
            pass
    return None


# ==============================================================================
# 1. INMET METEOGRAMA COSMO 7x7 KM (meteograma.inmet.gov.br/3304524/dinamico)
# ==============================================================================
def _parse_cosmo_meteograma_img(pil_img, data_rodada_utc, rodada_utc):
    """Digitaliza a curva vermelha acumulada e valida cobertura mínima (>= 4 dias)."""
    arr = np.array(pil_img)
    top = arr[:260, :, :]
    gray_line = ((np.abs(top[:, :, 0].astype(int) - top[:, :, 1].astype(int)) < 15) & (top[:, :, 0] < 175) & (top[:, :, 0] > 90)).sum(axis=1)
    rows_box = np.where(gray_line > 350)[0]
    if len(rows_box) < 2:
        return None
    y_top, y_bot = int(rows_box[0]), int(rows_box[-1])

    col_dark = ((np.abs(top[y_top + 2:y_bot - 1, :, 0].astype(int) - top[y_top + 2:y_bot - 1, :, 1].astype(int)) < 15) & (top[y_top + 2:y_bot - 1, :, 0] < 180)).sum(axis=0)
    v_cols = np.where(col_dark > max(40, (y_bot - y_top) * 0.65))[0]
    if len(v_cols) < 2:
        return None
    x_left, x_right = int(v_cols[0]), int(v_cols[-1])

    # Lê y_max real (priorizando leitor bitmap 5x7 determinístico + fallback OCR) e validade do cabeçalho
    ymin_crop = pil_img.crop((max(0, x_left - 24), max(0, y_top - 8), max(20, x_left - 1), min(arr.shape[0], y_top + 10)))
    hdr_crop = pil_img.crop((180, 34, 580, 62))
    y_bmp = _read_inmet_y_max_accurate(arr, y_top, x_left)
    if y_bmp is None:
        y_bmp = _read_inmet_y_max_bitmap(pil_img, y_top, x_left)
    hdr_txt = _ocr_stitched([hdr_crop])
    if y_bmp is not None:
        y_max = y_bmp
    else:
        ymax_txt = _ocr_stitched([ymin_crop])
        m_ymax = re.search(r"\b(\d{1,3}(?:[.,]\d+)?)\b", ymax_txt)
        y_max = float(m_ymax.group(1).replace(",", ".")) if m_ymax else 7.0
    if y_max <= 0 or y_max > 500:
        y_max = 7.0

    # Validade completa obrigatória: exige início e fim separados por >= 4 dias (descarta rodadas parciais recém-iniciadas)
    dates_all = re.findall(r"(\d{2})\D+(\d{2})\D+(20\d{2})", hdr_txt)
    if len(dates_all) < 2:
        return None
    d_s, m_s, y_s = dates_all[0]
    d_e, m_e, y_e = dates_all[-1]
    try:
        dt_start_d = datetime(int(y_s), int(m_s), int(d_s), tzinfo=timezone.utc)
        dt_end_d = datetime(int(y_e), int(m_e), int(d_e), tzinfo=timezone.utc)
    except ValueError:
        return None
    if (dt_end_d - dt_start_d).days < 4:
        return None

    h0 = 12 if "12" in rodada_utc else 0
    if "cache" in rodada_utc:
        h_m = re.search(r"20\d{2}\D+(\d{2})[:\"]", hdr_txt)
        h0 = int(h_m.group(1)) if h_m else 0
    start_utc = dt_start_d.replace(hour=h0)

    end_utc = start_utc + timedelta(hours=174)  # INMET COSMO meteograma completo cobre ~174h (7d+6h)

    sub = top[y_top:y_bot + 1, x_left + 1:x_right]
    H_sub, W_sub, _ = sub.shape
    cum_vals = []
    for col in range(W_sub):
        px = sub[:, col]
        rmask = (px[:, 0] > 140) & (px[:, 1] < 80) & (px[:, 2] < 80)
        if rmask.any():
            ym = float(np.mean(np.where(rmask)[0]))
            frac = max(0.0, min(1.0, 1.0 - ym / max(1, H_sub - 1)))
            cum_vals.append(round(frac * y_max, 3))
        else:
            cum_vals.append(cum_vals[-1] if cum_vals else 0.0)

    total_hours = int((end_utc - start_utc).total_seconds() // 3600)
    hourly_brt = {}
    prev_cum = 0.0
    for h_off in range(1, total_hours + 1):
        col_idx = min(W_sub - 1, int(round((h_off / float(total_hours)) * (W_sub - 1))))
        cur_cum = max(prev_cum, cum_vals[col_idx])
        inc = max(0.0, cur_cum - prev_cum)
        dt_brt = (start_utc + timedelta(hours=h_off)).astimezone(BRT)
        hourly_brt[(dt_brt.strftime("%Y-%m-%d"), dt_brt.hour)] = round(inc, 3)
        prev_cum = cur_cum

    daily_mm = {}
    daily_hours = {}
    for (d_iso, _hr), val in hourly_brt.items():
        daily_mm[d_iso] = round(daily_mm.get(d_iso, 0.0) + val, 2)
        daily_hours[d_iso] = daily_hours.get(d_iso, 0) + 1

    clean_daily = {}
    for d_iso, val in sorted(daily_mm.items()):
        if daily_hours.get(d_iso, 0) >= 12:
            clean_daily[d_iso] = round(val, 1)

    if len(clean_daily) < 4:
        return None

    return {
        "disponivel": True,
        "fonte": "INMET Meteograma Dinâmico COSMO 7x7km (3304524)",
        "url": "https://meteograma.inmet.gov.br/3304524/dinamico",
        "rodada_utc": rodada_utc,
        "data_rodada_utc": data_rodada_utc,
        "y_max_mm": y_max,
        "daily_mm": clean_daily,
        "hourly_brt": {f"{k[0]}T{k[1]:02d}": v for k, v in hourly_brt.items()},
    }


def extract_inmet_cosmo_meteograma(img_dir, data_dir):
    """Baixa a rodada completa mais recente (12 UTC ou 00 UTC) e digitaliza a curva vermelha de chuva acumulada."""
    now_utc = datetime.now(timezone.utc)
    candidates = [
        (now_utc.strftime("%Y-%m-%d"), "12"),
        (now_utc.strftime("%Y-%m-%d"), "00"),
        ((now_utc - timedelta(days=1)).strftime("%Y-%m-%d"), "12"),
        ((now_utc - timedelta(days=1)).strftime("%Y-%m-%d"), "00"),
    ]

    cache_json = Path(data_dir) / "inmet_cosmo_cache.json"
    direct_timed_out = False
    for d_str, rodada in candidates:
        url = f"https://apiprevmet3.inmet.gov.br/meteograma/3304524/{d_str}/{rodada}"
        payload = None
        if not direct_timed_out:
            try:
                payload = _fetch_json(url, timeout=8, retries=1)
            except Exception as _exc_dir:
                if "timed out" in str(_exc_dir).lower():
                    direct_timed_out = True
        if payload is None:
            purl = _build_optional_proxy_url(url)
            if purl:
                try:
                    payload = _fetch_json(purl, timeout=12, retries=1)
                except Exception:
                    payload = None
        try:
            if payload is None:
                continue
            b64_str = payload.get("base64") if isinstance(payload, dict) else (payload[0].get("base64") if isinstance(payload, list) and payload else None)
            if not b64_str:
                continue
            raw_b64 = b64_str.split(",", 1)[1] if "," in b64_str else b64_str
            img_bytes = base64.b64decode(raw_b64)
            if len(img_bytes) < 10000:
                continue
            out_path = Path(img_dir) / f"inmet_live_{rodada}utc.png"
            out_path.write_bytes(img_bytes)
            pil_img = Image.open(out_path).convert("RGB")
            parsed = _parse_cosmo_meteograma_img(pil_img, d_str, f"{rodada} UTC")
            if parsed:
                Path(img_dir, "meteograma_inmet.png").write_bytes(img_bytes)
                cache_json.write_text(json.dumps(parsed, ensure_ascii=False, indent=2), encoding="utf-8")
                return parsed
        except Exception:
            continue

    # Fallback para último cache completo validado em disco
    for fn in ["inmet_live_12utc.png", "inmet_live_00utc.png", "meteograma_inmet.png"]:
        fb = Path(img_dir) / fn
        if fb.exists():
            try:
                parsed = _parse_cosmo_meteograma_img(Image.open(fb).convert("RGB"), now_utc.strftime("%Y-%m-%d"), "cache")
                if parsed:
                    return parsed
            except Exception:
                pass
    if cache_json.exists():
        try:
            return json.loads(cache_json.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"disponivel": False}


# ==============================================================================
# 2. INMET VIME (vime.inmet.gov.br/SE e SE-RJ) — COSMO 2.8km & 7km, PWAT, CAPE
# ==============================================================================
# ==============================================================================
# 2. INMET VIME (COSMO 2.8km SE-RJ + COSMO 7km SE — EXTRAÇÃO INTEGRAL)
# ==============================================================================
_VIME_BINS = {
    "prec24h":     [(0,1),(1,3),(3,5),(5,7),(7,9),(9,12),(12,16),(16,20),(20,30),(30,40),(40,50),(50,60),(60,70),(70,90),(90,125),(125,200),(200,300)],
    "prec1h":      [(0,1),(1,3),(3,5),(5,7),(7,9),(9,11),(11,13),(13,15),(15,17),(17,19),(19,21),(21,23),(23,25),(25,35),(35,50),(50,70)],
    "prevento10m": [(0,0.5),(0.5,1),(1,2),(2,3),(3,4),(4,5),(5,6),(6,7),(7,8),(8,9),(9,10),(10,12),(12,15),(15,20),(20,25),(25,30),(30,40),(40,50)],
    "prec3h6h":    [(0,1),(1,3),(3,5),(5,7),(7,9),(9,12),(12,16),(16,20),(20,30),(30,40),(40,50),(50,60),(60,70),(70,80),(80,100),(100,150),(150,250)],
    "prec7dias":   [(0,1),(1,3),(3,7),(7,10),(10,20),(20,30),(30,40),(40,50),(50,60),(60,70),(70,80),(80,100),(100,150),(150,200),(200,300),(300,400),(400,600)],
    "rajada":      [(14,17),(17,20),(20,24),(24,28),(28,32),(32,36),(36,40),(40,44),(44,50)],
    "tmax_c28":    [(x,x+2) for x in range(6,44,2)],
    "tmin_c28":    [(x,x+2) for x in range(-2,38,2)],
    "t2m_c28":     [(x,x+2) for x in range(-8,40,2)],
    "tmax_c7":     [(-6,-2),(-2,2),(2,6),(6,10)] + [(x,x+2) for x in range(10,44,2)] + [(44,48)],
    "tmin_c7":     [(x,x+2) for x in range(-6,44,2)],
    "ur":          [(x,x+5) for x in range(10,100,5)],
    "kcape":       [(0,100),(100,250),(250,500),(500,750),(750,1000),(1000,1500),(1500,2000),(2000,3500)],
    "kshow":       [(-6,-5),(-5,-4),(-4,-3),(-3,-2),(-2,-1),(-1,0),(0,5)],
    "totals":      [(30,44),(44,50),(50,53),(53,56),(56,60),(60,68)],
    "pwat":        [(4,6),(6,8),(8,10),(10,12),(12,14),(14,16),(16,18),(18,20),(20,25),(25,30),(30,35),(35,40),(40,45),(45,50),(50,55),(55,60),(60,80)],
    "nuvem_tot":   [(0,55),(55,60),(60,70),(70,80),(80,90),(90,100)],
    "nuvem_lvl":   [(-1,0),(0,55),(55,60),(60,70),(70,80),(80,90),(90,100)],
    "cisal_lo":    [(-5,5),(5,10),(10,15),(15,20),(20,25),(25,30),(30,40)],
    "cisal_hi":    [(0,20),(20,25),(25,30),(30,35),(35,40),(40,45),(45,50),(50,55),(55,60),(60,75)],
    "jato200":     [(-1,0),(0,30),(30,40),(40,50),(50,60),(60,70),(70,80),(80,90),(90,120)],
    "omega":       [(-3.0,-2.0),(-2.0,-1.2),(-1.2,-1.0),(-1.0,-0.8),(-0.8,-0.6),(-0.6,-0.4),(-0.4,0.3),(0.3,0.5),(0.5,0.7),(0.7,1.0),(1.0,2.0)],
    "ur_lvl_c28":  [(0,70),(70,80),(80,90),(90,95),(95,100)],
    "ur_lvl_c7":   [(-1,0),(0,50),(50,70),(70,80),(80,90),(90,100)],
    "tend_press":  [(-35,-25),(-25,-16),(-16,-10),(-10,-6),(-6,-2),(-2,4),(4,6),(6,8),(8,12),(12,16),(16,24)],
    "tend_tsup":   [(-20,-16),(-16,-14),(-14,-12),(-12,-10),(-10,-8),(-8,-6),(-6,-4),(-4,-2),(-2,2),(2,4),(4,6),(6,8),(8,10),(10,12),(12,14),(14,16),(16,20)],
    "tend_t850":   [(-16,-12),(-12,-10),(-10,-8),(-8,-6),(-6,-4),(-4,-2),(-2,2),(2,4),(4,6),(6,8),(8,10),(10,12),(12,16),(16,20)],
    "tend_geop":   [(-330,-240),(-240,-210),(-210,-180),(-180,-150),(-150,-120),(-120,-90),(-90,-60),(-60,-30),(-30,30),(30,60),(60,90),(90,120),(120,150),(150,180),(180,210),(210,240),(240,330)],
    "vort500":     [(-14,-11),(-11,-8),(-8,-5),(-5,-2),(-2,2),(2,5),(5,8),(8,11),(11,14),(14,20)],
    "vort850":     [(-18,-14),(-14,-10),(-10,-6),(-6,-2),(-2,2),(2,6),(6,10),(10,14),(14,18),(18,24)],
    "neve24h":     [(0,0.1),(0.1,0.5),(0.5,1),(1,1.5),(1.5,2),(2,2.5),(2.5,3),(3,3.5),(3.5,4),(4,4.5),(4.5,5),(5,6),(6,7),(7,8),(8,9),(9,15)],
}


def _fetch_vime_json_retry(url, timeout=12, retries=2):
    """Busca JSON da apivime.inmet.gov.br sem retries aninhados (evita 3x3=9 tentativas) e com fallback de proxy."""
    last_err = None
    purl = _build_optional_proxy_url(url)
    eff_retries = 1 if purl else retries
    eff_timeout = min(timeout, 8) if purl else timeout
    for att in range(eff_retries):
        try:
            return _fetch_json(url, headers=VIME_HEADERS, timeout=eff_timeout, retries=1)
        except Exception as exc:
            last_err = exc
            if att < eff_retries - 1:
                time.sleep(0.9 + 0.8 * att)
    if purl:
        try:
            return _fetch_json(purl, headers={"User-Agent": HEADERS["User-Agent"]}, timeout=min(timeout, 12), retries=1)
        except Exception as exc_p:
            last_err = exc_p
    raise last_err


def _detect_vime_bar_geometry(arr, w, h):
    """Encontra dinamicamente o centro vertical (ymid) e limites [bx0..bx1] da barra inferior."""
    y_top_scan = max(20, h - 46)
    border_rows = []
    for y in range(y_top_scan, h - 4):
        dark_cnt = int((arr[y, 12:max(20, w - 12)].max(axis=1) < 55).sum())
        if dark_cnt > int((w - 24) * 0.72):
            border_rows.append(y)
    for i in range(len(border_rows)):
        for j in range(i + 1, len(border_rows)):
            dy = border_rows[j] - border_rows[i]
            if 8 <= dy <= 20:
                ym = (border_rows[i] + border_rows[j]) // 2
                row_cols = arr[ym, :]
                dark_cols = np.where((row_cols[:, 0] < 60) & (row_cols[:, 1] < 60) & (row_cols[:, 2] < 60))[0]
                bx0 = int(dark_cols[0]) + 1 if len(dark_cols) >= 2 and dark_cols[0] < 30 else 10
                bx1 = int(dark_cols[-1]) if len(dark_cols) >= 2 and dark_cols[-1] > w - 30 else (w - 10)
                if bx1 - bx0 > int(w * 0.65):
                    return ym, bx0, bx1
    ym_fb = 514 if h == 530 else max(4, h - 16)
    return ym_fb, 10, max(20, w - 10)


def _sample_vime_var_bar(
    img_rgb,
    bins,
    base_points,
    white_min_bin=False,
    allow_white_bin=False,
    max_dist=46.0,
    bar_x1_override=None,
    base_size=(700, 700),
    skip_neutral_grey=True,
    grey_patch_check=False,
):
    """Lê a barra de cores inferior dos mapas VIME com auto-detecção da geometria da barra e filtragem de barbelas."""
    arr = np.array(img_rgb.convert("RGB"))
    h, w, _ = arr.shape
    ymid, bx0, bx1_auto = _detect_vime_bar_geometry(arr, w, h)
    bx1 = bar_x1_override if bar_x1_override else bx1_auto
    span = max(20.0, float(bx1 - bx0))
    step = span / float(len(bins))
    palette = []
    for i, (b0, b1) in enumerate(bins):
        cx = min(w - 3, max(2, int(round(bx0 + (i + 0.5) * step))))
        patch = np.median(arr[max(0, ymid - 2):min(h, ymid + 3), max(0, cx - 2):min(w, cx + 3)], axis=(0, 1))
        palette.append((b0, b1, patch.astype(float)))

    sx = w / float(base_size[0])
    sy = h / float(base_size[1])
    pts = [(int(round(px * sx)), int(round(py * sy))) for px, py in base_points]

    votes = []
    for px, py in pts:
        if not (0 <= px < w and 0 <= py < h):
            continue
        if grey_patch_check:
            block = arr[max(0, py - 1):min(h, py + 2), max(0, px - 1):min(w, px + 2)].reshape(-1, 3)
            clean_px = [p for p in block if int(p.max()) >= 55]
            if len(clean_px) < 4:
                continue
            rgb = np.median(np.array(clean_px, dtype=float), axis=0)
        else:
            rgb = arr[py, px].astype(float)

        if float(rgb.max()) < 45.0:
            continue
        if float(rgb.min()) >= 244.0:
            if isinstance(white_min_bin, tuple):
                votes.append(white_min_bin)
            elif white_min_bin:
                votes.append(bins[0])
            elif allow_white_bin:
                best = min(palette, key=lambda p: float(np.linalg.norm(rgb - p[2])))
                if float(np.linalg.norm(rgb - best[2])) <= max_dist:
                    votes.append((best[0], best[1]))
            continue
        if skip_neutral_grey and (float(rgb.max()) - float(rgb.min())) < 18.0 and float(rgb.mean()) < 165.0:
            continue

        best = min(palette, key=lambda p: float(np.linalg.norm(rgb - p[2])))
        if float(np.linalg.norm(rgb - best[2])) <= max_dist:
            votes.append((best[0], best[1]))

    if not votes:
        return None
    votes.sort(key=lambda t: (t[0] + t[1]) / 2.0)
    b0, b1 = votes[len(votes) // 2]
    if isinstance(white_min_bin, tuple) and (b0, b1) == white_min_bin:
        rep = 0.0 if b1 <= 30 else round((b0 + b1) / 2.0, 2)
    elif white_min_bin == "zero" and (b0, b1) == bins[0]:
        rep = 0.0
    elif white_min_bin is True and (b0, b1) == bins[0]:
        rep = 0.2 if (b1 <= 1.0 and bins[0][0] == 0) else round((b0 + b1) / 2.0, 2)
    else:
        rep = round((b0 + b1) / 2.0, 2)
    return {"min": b0, "max": b1, "rep": rep, "faixa": f"{b0} a {b1}"}


def _detect_k_index_in_kcape(img_rgb, center_xy=(488, 473), base_size=(700, 700), radius=24):
    """Detecta isolinhas azuis do Índice K (30, 35, 40) nos mapas VIME Kcape/Kshow perto de Rio das Ostras."""
    arr = np.array(img_rgb.convert("RGB"))
    h, w, _ = arr.shape
    cx = int(round(center_xy[0] * w / float(base_size[0])))
    cy = int(round(center_xy[1] * h / float(base_size[1])))
    y0, y1 = max(50, cy - radius), min(h - 45, cy + radius + 1)
    x0, x1 = max(10, cx - radius), min(w - 10, cx + radius + 1)
    sub = arr[y0:y1, x0:x1]
    if sub.size == 0:
        return 24
    r, g, b = sub[:, :, 0].astype(int), sub[:, :, 1].astype(int), sub[:, :, 2].astype(int)
    k40 = int(((b > 110) & (b < 205) & (r < 40) & (g < 75)).sum())
    k35 = int(((b >= 205) & (r < 65) & (g >= 65) & (g < 145)).sum())
    k30 = int(((b >= 220) & (r >= 65) & (r < 155) & (g >= 145) & (g < 225)).sum())
    if k40 >= 4:
        return 40
    if k35 >= 4:
        return 35
    if k30 >= 4:
        return 30
    return 24


def _analyze_vime_pressure_chart(img_rgb):
    """Identifica centros H (Alta) e L (Baixa) de PNMM no Sudeste/RJ no mapa COSMO pressaoAnalise."""
    arr = np.array(img_rgb.convert("RGB"))
    h, w, _ = arr.shape
    x0, x1 = int(350 * w / 700.0), int(620 * w / 700.0)
    y0, y1 = int(350 * h / 700.0), int(565 * h / 700.0)
    sub = arr[y0:y1, x0:x1]
    r, g, b = sub[:, :, 0].astype(int), sub[:, :, 1].astype(int), sub[:, :, 2].astype(int)
    has_l = int(((r > 190) & (g < 65) & (b < 65)).sum()) >= 16
    has_h = int(((b > 190) & (r < 65) & (g < 95)).sum()) >= 16
    if has_l and has_h:
        sys_txt = "Gradiente Alta/Baixa no SE"
    elif has_l:
        sys_txt = "Baixa Pressão / Cavado no SE"
    elif has_h:
        sys_txt = "Alta Pressão sobre o SE"
    else:
        sys_txt = "Gradiente Barométrico Regular"
    return {
        "min": 1 if has_l else 0,
        "max": 1 if has_h else 0,
        "rep": 1.0 if has_l else (0.5 if has_h else 0.0),
        "faixa": sys_txt,
        "sistema": sys_txt,
        "tem_baixa_se": has_l,
        "tem_alta_se": has_h,
    }


def _estimate_vime_wind10m_barb(img_rgb, center_xy=(488, 473), base_size=(700, 700), radius=22):
    """Estima intensidade do vento em 10m a partir das barbelas azuis em VIME Vento10m (m/s e km/h)."""
    arr = np.array(img_rgb.convert("RGB"))
    h, w, _ = arr.shape
    cx = int(round(center_xy[0] * w / float(base_size[0])))
    cy = int(round(center_xy[1] * h / float(base_size[1])))
    sub = arr[max(55, cy - radius):min(h - 50, cy + radius + 1), max(10, cx - radius):min(w - 10, cx + radius + 1)]
    if sub.size == 0:
        return {"min": 3.0, "max": 4.0, "rep": 3.5, "faixa": "3.5 m/s (~13 km/h)"}
    r, g, b = sub[:, :, 0].astype(int), sub[:, :, 1].astype(int), sub[:, :, 2].astype(int)
    cnt = int(((b > r + 25) & (b > 85) & (r < 170)).sum())
    if cnt < 10:
        ms = 2.0
    elif cnt < 22:
        ms = 3.5
    elif cnt < 35:
        ms = 5.5
    elif cnt < 52:
        ms = 8.0
    else:
        ms = 10.5
    kmh = round(ms * 3.6, 1)
    return {"min": ms, "max": ms, "rep": ms, "faixa": f"{ms:.1f} m/s (~{kmh:.0f} km/h)"}


_VIME_DIV_BINS = [
    (-15.0, -12.0), (-12.0, -9.0), (-9.0, -6.0), (-6.0, -3.0),
    (-3.0, 3.0),  # faixa neutra (xadrez na barra; transparente no mapa)
    (3.0, 6.0), (6.0, 9.0), (9.0, 12.0), (12.0, 15.0), (15.0, 20.0),
]


def _sample_vime_divergence(img_rgb, base_points, base_size=(700, 700), max_dist=50.0):
    """Extrai divergência (10^-5 s^-1) da barra colorida superior dos mapas VIME VDivUR300/VDivUR850.

    Convenção meteorológica (idêntica à legenda oficial do INMET):
      - Valores negativos (< 0, tons de laranja/vermelho): convergência
      - Valores próximos de zero (-3 a +3, branco/cinza neutro): neutro
      - Valores positivos (> 0, tons de ciano/azul): divergência
    """
    arr = np.array(img_rgb.convert("RGB"))
    h, w, _ = arr.shape
    ymid = int(round(659 * h / 700.0))
    step = w / 10.0
    palette = []
    for i, (b0, b1) in enumerate(_VIME_DIV_BINS):
        if i == 4:  # caixa xadrez neutra
            continue
        cx = min(w - 4, max(3, int(round((i + 0.5) * step))))
        patch = np.median(arr[max(0, ymid - 2):min(h, ymid + 3), max(0, cx - 3):min(w, cx + 4)], axis=(0, 1))
        palette.append((b0, b1, patch.astype(float)))

    sx = w / float(base_size[0])
    sy = h / float(base_size[1])
    pts = [(int(round(px * sx)), int(round(py * sy))) for px, py in base_points]

    votes = []
    for px, py in pts:
        if not (0 <= px < w and 0 <= py < h):
            continue
        rgb = arr[py, px].astype(float)
        if float(rgb.max()) < 45.0:  # linha de corrente / costa preta
            continue
        chroma = float(rgb.max()) - float(rgb.min())
        if chroma < 20.0:
            # Branco ou cinza puro (somente UR de fundo) -> divergência neutra (-3 a +3)
            votes.append((-3.0, 3.0))
            continue
        best = min(palette, key=lambda p: float(np.linalg.norm(rgb - p[2])))
        if float(np.linalg.norm(rgb - best[2])) <= max_dist:
            votes.append((best[0], best[1]))

    if not votes:
        return None
    votes.sort(key=lambda t: (t[0] + t[1]) / 2.0)
    b0, b1 = votes[len(votes) // 2]
    rep = 0.0 if (b0, b1) == (-3.0, 3.0) else round((b0 + b1) / 2.0, 1)
    return {"min": b0, "max": b1, "rep": rep, "faixa": f"{b0:+.0f} a {b1:+.0f} (10^-5 s^-1)"}


_VIME_ESP_GLYPHS = {
    "0": np.array([[0,1,1,0],[1,0,0,1],[1,0,0,1],[1,0,0,1],[1,0,0,1],[0,1,1,0]], dtype=float),
    "1": np.array([[0,1,0,0],[1,1,0,0],[0,1,0,0],[0,1,0,0],[0,1,0,0],[1,1,1,0]], dtype=float),
    "2": np.array([[0,1,1,0],[1,0,0,1],[0,0,1,0],[0,1,0,0],[1,0,0,0],[1,1,1,1]], dtype=float),
    "3": np.array([[1,1,1,0],[0,0,0,1],[0,1,1,0],[0,0,0,1],[0,0,0,1],[1,1,1,0]], dtype=float),
    "4": np.array([[0,0,1,0],[0,1,1,0],[1,0,1,0],[1,1,1,1],[0,0,1,0],[0,0,1,0]], dtype=float),
    "5": np.array([[1,1,1,1],[1,0,0,0],[1,1,1,0],[0,0,0,1],[0,0,0,1],[1,1,1,0]], dtype=float),
    "6": np.array([[0,1,1,1],[1,0,0,0],[1,1,1,0],[1,0,0,1],[1,0,0,1],[0,1,1,0]], dtype=float),
    "7": np.array([[1,1,1,1],[0,0,0,1],[0,0,1,0],[0,1,0,0],[0,1,0,0],[0,1,0,0]], dtype=float),
    "8": np.array([[0,1,1,0],[1,0,0,1],[0,1,1,0],[1,0,0,1],[1,0,0,1],[0,1,1,0]], dtype=float),
    "9": np.array([[0,1,1,0],[1,0,0,1],[0,1,1,1],[0,0,0,1],[0,0,1,0],[1,1,0,0]], dtype=float),
}
_VIME_ESP_VALS = np.array(list(range(5280, 5910, 30)), dtype=int)
_VIME_ESP_TPL_CACHE = None


def _get_vime_esp_templates():
    global _VIME_ESP_TPL_CACHE
    if _VIME_ESP_TPL_CACHE is not None:
        return _VIME_ESP_TPL_CACHE
    tpls = {}
    for tw in (19, 21, 22):
        rows = []
        for val in _VIME_ESP_VALS:
            s = str(int(val))
            word = np.zeros((6, 19), dtype=float)
            for k, ch in enumerate(s):
                word[:, k * 5 : k * 5 + 4] = _VIME_ESP_GLYPHS[ch]
            if tw != 19:
                word = np.array(
                    Image.fromarray((word * 255).astype(np.uint8)).resize((tw, 6), Image.BILINEAR),
                    dtype=float,
                ) / 255.0
            wn = word.ravel()
            wn = wn - wn.mean()
            wn /= (float(np.linalg.norm(wn)) or 1.0)
            rows.append(wn)
        tpls[tw] = np.vstack(rows)
    _VIME_ESP_TPL_CACHE = tpls
    return tpls


def _sample_vime_espessura(img_rgb, center_xy=(488, 473), base_size=(700, 700)):
    """Extrai Espessura 500-1000 hPa (mgp) a partir das isolinhas vermelhas rotuladas do mapa VIME Espessura."""
    arr = np.array(img_rgb.convert("RGB"))
    h, w, _ = arr.shape
    cx_ro = center_xy[0] * w / float(base_size[0])
    cy_ro = center_xy[1] * h / float(base_size[1])
    r, g, b = arr[:, :, 0].astype(int), arr[:, :, 1].astype(int), arr[:, :, 2].astype(int)
    red_bin = ((r > 155) & (r - g > 55) & (r - b > 55)).astype(np.uint8)
    red_bin[: int(90 * h / 700.0), :] = 0
    red_bin[int(660 * h / 700.0) :, :] = 0
    red_img = Image.fromarray(red_bin * 255)

    # Integral image para localizar picos de densidade vermelha (rótulos 4 dígitos vs linha fina)
    kh, kw = 15, 15
    cs = np.pad(red_bin.astype(np.int32), ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)
    bs = cs[kh : h + 1, kw : w + 1] - cs[: h + 1 - kh, kw : w + 1] - cs[kh : h + 1, : w + 1 - kw] + cs[: h + 1 - kh, : w + 1 - kw]
    cand_ys, cand_xs = np.where(bs >= 30)
    if len(cand_xs) == 0:
        return None

    order = np.argsort(-bs[cand_ys, cand_xs])
    peaks = []
    for idx in order:
        cy = int(cand_ys[idx]) + 7
        cx = int(cand_xs[idx]) + 7
        if all(((cx - px) ** 2 + (cy - py) ** 2) >= 400 for px, py in peaks):
            peaks.append((cx, cy))
        if len(peaks) >= 22:
            break

    tpls = _get_vime_esp_templates()
    decoded = []
    for cx, cy in peaks:
        y0s, y1s = max(0, cy - 9), min(h, cy + 10)
        x0s, x1s = max(0, cx - 9), min(w, cx + 10)
        sub = red_bin[y0s:y1s, x0s:x1s]
        sy, sx = np.where(sub > 0)
        if len(sx) < 18:
            continue
        rcx = int(round(x0s + float(sx.mean())))
        rcy = int(round(y0s + float(sy.mean())))
        cov = np.cov(sx - sx.mean(), sy - sy.mean())
        evals, evecs = np.linalg.eigh(cov)
        vx, vy = evecs[:, int(np.argmax(evals))]
        ang = float(np.degrees(np.arctan2(vy, vx)))
        box = (rcx - 18, rcy - 18, rcx + 18, rcy + 18)

        best_v, best_s = None, -999.0
        for try_a in (ang, ang + 180.0):
            rot_f = np.array(red_img.crop(box).rotate(try_a, resample=Image.BILINEAR), dtype=float) / 255.0
            for tw, mat in tpls.items():
                x_base = 18 - tw // 2
                for dy in (-2, -1, 0, 1, 2):
                    yy = 15 + dy
                    for dx in (-2, -1, 0, 1, 2):
                        xx = x_base + dx
                        crop = rot_f[yy : yy + 6, xx : xx + tw].ravel()
                        if float(crop.sum()) < 15.0:
                            continue
                        cn = crop - crop.mean()
                        cnorm = float(np.linalg.norm(cn))
                        if cnorm < 0.5:
                            continue
                        dots = mat @ (cn / cnorm)
                        bi = int(np.argmax(dots))
                        sc = float(dots[bi])
                        if sc > best_s:
                            best_s = sc
                            best_v = int(_VIME_ESP_VALS[bi])
        if best_v is not None and best_s >= 0.45:
            dist = float(np.hypot(rcx - cx_ro, rcy - cy_ro))
            decoded.append((dist, best_v, best_s))

    if not decoded:
        return None
    med_v = float(np.median([t[1] for t in decoded]))
    clean = [t for t in decoded if abs(t[1] - med_v) <= 60] or decoded
    clean.sort(key=lambda t: t[0])
    top = clean[:3]
    num = sum(v * (sc ** 2) / (max(20.0, d) ** 1.5) for d, v, sc in top)
    den = sum((sc ** 2) / (max(20.0, d) ** 1.5) for d, _, sc in top)
    est = int(round(num / den))
    lo = min(t[1] for t in top)
    hi = max(t[1] for t in top)
    return {"min": lo, "max": hi, "rep": est, "faixa": f"{lo} a {hi} mgp" if lo != hi else f"{est} mgp"}


def _assign_vime_day_brt(base_utc, off_h, is_interval_h=0):
    dt_valid = base_utc + timedelta(hours=off_h)
    if is_interval_h > 0:
        dt_ref = dt_valid - timedelta(hours=is_interval_h / 2.0)
    else:
        dt_ref = dt_valid
    dt_brt = dt_ref.astimezone(BRT)
    return dt_brt.strftime("%Y-%m-%d"), dt_brt.hour, dt_brt.strftime("%Y-%m-%dT%H:00")


def _brt_turn_key(hour_brt):
    if 0 <= hour_brt < 6:
        return "madrugada"
    if 6 <= hour_brt < 12:
        return "manha"
    if 12 <= hour_brt < 18:
        return "tarde"
    return "noite"


def extract_inmet_vime_data(data_dir):
    """Consulta apivime.inmet.gov.br (COSMO 2.8km SE-RJ + COSMO 7km SE) e extrai TODAS as variáveis dos mapas para Rio das Ostras."""
    vime_path = Path(data_dir) / "inmet_vime.json"
    cached = None
    if vime_path.exists():
        try:
            cached = json.loads(vime_path.read_text(encoding="utf-8"))
        except Exception:
            cached = None

    now_brt = datetime.now(BRT)
    today_iso = now_brt.strftime("%Y-%m-%d")
    init_c28 = None
    init_c7 = None
    vime_unreachable = False
    vime_err_txt = None
    try:
        inits28 = _fetch_vime_json_retry("https://apivime.inmet.gov.br/inicializacao/COSMO2P8/SE-RJ/prec24h", timeout=9, retries=2)
        if inits28:
            init_c28 = max(inits28, key=lambda x: str(x.get("sigla", "")))["sigla"]
    except Exception as _e28:
        vime_err_txt = str(_e28)[:180]
    try:
        inits7 = _fetch_vime_json_retry("https://apivime.inmet.gov.br/inicializacao/COSMO7/SE/prec24h", timeout=9, retries=2)
        if inits7:
            init_c7 = max(inits7, key=lambda x: str(x.get("sigla", "")))["sigla"]
    except Exception as _e7:
        vime_err_txt = vime_err_txt or str(_e7)[:180]

    # Circuit-breaker: se os dois endpoints de inicialização falharam com bloqueio/timeout, não desperdiça 10 probes extras
    if not init_c28 and not init_c7 and vime_err_txt:
        err_l = vime_err_txt.lower()
        if any(tok in err_l for tok in ("timed out", "403", "forbidden", "connection refused", "unreachable")):
            vime_unreachable = True

    # Fallback determinístico de rodada caso /inicializacao/ falhe transitoriamente
    now_utc = datetime.now(timezone.utc)
    if (not vime_unreachable) and (not init_c28 or not init_c7):
        for hrs_back in (0, 6, 12, 18, 24):
            dt_cand = now_utc - timedelta(hours=hrs_back)
            hh = "12:00" if dt_cand.hour >= 12 else "00:00"
            sig_cand = f"{dt_cand.strftime('%Y-%m-%d')}H{hh}"
            if not init_c28:
                try:
                    probe = _fetch_vime_json_retry(f"https://apivime.inmet.gov.br/COSMO2P8/SE-RJ/prec24h/{sig_cand}", timeout=8, retries=1)
                    if probe:
                        init_c28 = sig_cand
                except Exception:
                    pass
            if not init_c7:
                try:
                    probe7 = _fetch_vime_json_retry(f"https://apivime.inmet.gov.br/COSMO7/SE/prec24h/{sig_cand}", timeout=8, retries=1)
                    if probe7:
                        init_c7 = sig_cand
                except Exception:
                    pass
            if init_c28 and init_c7:
                break

    cache_fresh = False
    if isinstance(cached, dict) and cached.get("atualizado_em_brt"):
        try:
            dt_c = datetime.strptime(str(cached["atualizado_em_brt"])[:16], "%Y-%m-%d %H:%M").replace(tzinfo=BRT)
            cache_fresh = (now_brt - dt_c).total_seconds() <= 10 * 3600
        except Exception:
            cache_fresh = False

    if (
        isinstance(cached, dict)
        and cached.get("disponivel")
        and cached.get("vime_schema_version") == 5
        and isinstance(cached.get("daily_vime_vars"), dict)
        and isinstance(cached.get("hourly_vime_vars"), dict)
        and len(cached["daily_vime_vars"]) >= 5
        and cache_fresh
        and today_iso in (cached.get("daily_cosmo28_mm") or {})
        and today_iso in (cached.get("daily_cosmo7_mm") or {})
        and (not init_c28 or cached.get("rodada_cosmo28") == init_c28)
        and (not init_c7 or cached.get("rodada_cosmo7") == init_c7)
    ):
        return cached

    result = {
        "vime_schema_version": 5,
        "disponivel": False,
        "url": "https://vime.inmet.gov.br/SE",
        "atualizado_em_brt": datetime.now(BRT).strftime("%Y-%m-%d %H:%M"),
        "rodada_cosmo28": init_c28,
        "rodada_cosmo7": init_c7,
        "daily_cosmo28_mm": {},
        "daily_cosmo28_faixa": {},
        "daily_cosmo28_prec1h_mm": {},
        "hourly_cosmo28_mm": {},
        "hourly_cosmo28_vars": {},
        "daily_cosmo7_mm": {},
        "daily_cosmo7_faixa": {},
        "daily_cosmo7_prec24h_peak_mm": {},
        "daily_cosmo7_prec6h_mm": {},
        "daily_cosmo7_prec3h_mm": {},
        "turn_cosmo7_prec_mm": {},
        "agua_precipitavel": None,
        "cape": None,
        "hourly_vime_vars": {},
        "daily_vime_vars": {},
        "resumo_variaveis_extraidas": {},
    }

    # Especificações completas de todos os parâmetros escalares sombreados e gráficos do VIME (0h a 174h):
    # (model, area, param, bins_key, wmin, allow_white, interval_h, skip_grey, grey_patch)
    specs = []
    if init_c28:
        specs.extend([
            ("COSMO2P8", "SE-RJ", "prec24h",          "prec24h",     "zero",   False, 24, False, False),
            ("COSMO2P8", "SE-RJ", "prec2dias",        "prec24h",     "zero",   False, 48, False, False),
            ("COSMO2P8", "SE-RJ", "prec1h",           "prec1h",      "zero",   False, 1,  False, False),
            ("COSMO2P8", "SE-RJ", "prevento10m",      "prevento10m", "zero",   False, 1,  True,  False),
            ("COSMO2P8", "SE-RJ", "Rajada10m",        "rajada",      (0, 14),  False, 0,  True,  False),
            ("COSMO2P8", "SE-RJ", "T2m",              "t2m_c28",     False,    True,  0,  True,  False),
            ("COSMO2P8", "SE-RJ", "TempMaxima",       "tmax_c28",    False,    True,  1,  True,  False),
            ("COSMO2P8", "SE-RJ", "TempMinima",       "tmin_c28",    False,    True,  1,  True,  False),
            ("COSMO2P8", "SE-RJ", "UR2m",             "ur",          False,    True,  0,  True,  False),
            ("COSMO2P8", "SE-RJ", "Kcape",            "kcape",       True,     False, 0,  True,  False),
            ("COSMO2P8", "SE-RJ", "Kshow",            "kshow",       False,    True,  0,  True,  False),
            ("COSMO2P8", "SE-RJ", "TotalsLifted",     "totals",      True,     False, 0,  True,  False),
            ("COSMO2P8", "SE-RJ", "aguaprecT850V850", "pwat",        False,    True,  0,  True,  False),
            ("COSMO2P8", "SE-RJ", "pressaoAnalise",   None,          False,    False, 0,  False, False),
            ("COSMO2P8", "SE-RJ", "Vento10m",         None,          False,    False, 0,  False, False),
            ("COSMO2P8", "SE-RJ", "VTUR850",          "ur_lvl_c28",  (0, 70),  False, 0,  True,  False),
            ("COSMO2P8", "SE-RJ", "VTUR700",          "ur_lvl_c28",  (0, 70),  False, 0,  True,  False),
            ("COSMO2P8", "SE-RJ", "VTUR500",          "ur_lvl_c28",  (0, 70),  False, 0,  True,  False),
            ("COSMO2P8", "SE-RJ", "VTUR925",          "ur_lvl_c28",  (0, 70),  False, 0,  True,  False),
            ("COSMO2P8", "SE-RJ", "V200Cisal250500",  "cisal_hi",    (0, 20),  True,  0,  True,  False),
        ])
    if init_c7:
        specs.extend([
            ("COSMO7", "SE", "prec24h",               "prec24h",    "zero",   False, 24, False, False),
            ("COSMO7", "SE", "prec7dias",             "prec7dias",  "zero",   False, 0,  False, False),
            ("COSMO7", "SE", "Prec6hPressV10m",       "prec3h6h",   "zero",   False, 6,  True,  False),
            ("COSMO7", "SE", "Prec3hPressV10m",       "prec3h6h",   "zero",   False, 3,  True,  False),
            ("COSMO7", "SE", "pressaoAnalise",        None,         False,    False, 0,  False, False),
            ("COSMO7", "SE", "Rajada10m",             "rajada",     (0, 14),  False, 0,  True,  False),
            ("COSMO7", "SE", "Vento10m",              None,         False,    False, 0,  False, False),
            ("COSMO7", "SE", "T2mPress",              "tmax_c7",    False,    True,  0,  True,  False),
            ("COSMO7", "SE", "TempMaximaV10m",        "tmax_c7",    False,    True,  3,  True,  False),
            ("COSMO7", "SE", "TempMinimaV10m",        "tmin_c7",    False,    True,  3,  True,  False),
            ("COSMO7", "SE", "UR2mV10m",              "ur",         False,    True,  0,  True,  False),
            ("COSMO7", "SE", "Kcape",                 "kcape",      True,     False, 0,  True,  False),
            ("COSMO7", "SE", "Kshow",                 "kshow",      False,    True,  0,  True,  False),
            ("COSMO7", "SE", "TotalsLifted",          "totals",     True,     False, 0,  True,  False),
            ("COSMO7", "SE", "aguaprecT850V850",      "pwat",       False,    True,  0,  True,  False),
            ("COSMO7", "SE", "NuvemTotalOmegaGeo700", "nuvem_tot",  True,     False, 0,  False, True),
            ("COSMO7", "SE", "NuvemBaixaGeoTemp850",  "nuvem_lvl",  (0, 55),  False, 0,  False, True),
            ("COSMO7", "SE", "NuvemMediaGeoTemp500",  "nuvem_lvl",  (0, 55),  False, 0,  False, True),
            ("COSMO7", "SE", "NuvemAltaV200j",        "nuvem_lvl",  (0, 55),  False, 0,  False, True),
            ("COSMO7", "SE", "O850Geo500",            "omega",      False,    True,  0,  True,  False),
            ("COSMO7", "SE", "V500Cisal700950",       "cisal_lo",   False,    True,  0,  True,  False),
            ("COSMO7", "SE", "V200Cisal250500",       "cisal_hi",   (0, 20),  True,  0,  True,  False),
            ("COSMO7", "SE", "V200j",                 "jato200",    (0, 30),  False, 0,  True,  False),
            ("COSMO7", "SE", "VTUR850",               "ur_lvl_c7",  (0, 50),  False, 0,  True,  False),
            ("COSMO7", "SE", "VTUR700",               "ur_lvl_c7",  (0, 50),  False, 0,  True,  False),
            ("COSMO7", "SE", "VTUR500",               "ur_lvl_c7",  (0, 50),  False, 0,  True,  False),
            ("COSMO7", "SE", "VTUR925",               "ur_lvl_c7",  (0, 50),  False, 0,  True,  False),
            ("COSMO7", "SE", "tendpress",             "tend_press", False,    True,  0,  True,  False),
            ("COSMO7", "SE", "tendTsup",              "tend_tsup",  False,    True,  0,  True,  False),
            ("COSMO7", "SE", "tendT850",              "tend_t850",  False,    True,  0,  True,  False),
            ("COSMO7", "SE", "tendgeop",              "tend_geop",  False,    True,  0,  True,  False),
            ("COSMO7", "SE", "VortGeo500",            "vort500",    False,    True,  0,  True,  False),
            ("COSMO7", "SE", "VortGeo850",            "vort850",    False,    True,  0,  True,  False),
            ("COSMO7", "SE", "Espessura",             None,         False,    False, 0,  False, False),
            ("COSMO7", "SE", "VDivUR300",             None,         False,    False, 0,  False, False),
            ("COSMO7", "SE", "VDivUR850",             None,         False,    False, 0,  False, False),
            ("COSMO7", "SE", "neve24h",               "neve24h",    "zero",   False, 24, False, False),
        ])

    def _run_param(spec):
        mod, area, par, bkey, wmin, awhite, int_h, skip_g, g_patch = spec
        sig = init_c28 if mod == "COSMO2P8" else init_c7
        base_u = datetime.strptime(sig, "%Y-%m-%dH%H:%M").replace(tzinfo=timezone.utc)
        pts = VIME_SE_RJ_POINTS if mod == "COSMO2P8" else VIME_SE_COSMO7_POINTS
        b_sz = (683, 680) if mod == "COSMO2P8" else (700, 700)
        bins = _VIME_BINS[bkey] if bkey else None
        frames = _fetch_vime_json_retry(f"https://apivime.inmet.gov.br/{mod}/{area}/{par}/{sig}", timeout=16, retries=3)
        rows = []
        for f in (frames or []):
            nome = str(f.get("nome", ""))
            m = re.search(r"\+(\d+)", nome)
            if not m or not f.get("base64"):
                continue
            off_h = int(m.group(1))
            if par == "prec2dias" and mod == "COSMO2P8" and off_h not in (24, 48):
                continue
            im_f = _b64_to_pil(f["base64"])
            if par == "pressaoAnalise":
                sample = _analyze_vime_pressure_chart(im_f)
            elif par == "Vento10m":
                c_xy = (518, 405) if mod == "COSMO2P8" else (488, 473)
                sample = _estimate_vime_wind10m_barb(im_f, center_xy=c_xy, base_size=b_sz)
            elif par == "Espessura":
                sample = _sample_vime_espessura(im_f, center_xy=(488, 473), base_size=b_sz)
            elif par in ("VDivUR300", "VDivUR850"):
                sample = _sample_vime_divergence(im_f, pts, base_size=b_sz)
            else:
                sample = _sample_vime_var_bar(
                    im_f,
                    bins,
                    pts,
                    white_min_bin=wmin,
                    allow_white_bin=awhite,
                    base_size=b_sz,
                    skip_neutral_grey=skip_g,
                    grey_patch_check=g_patch,
                )
            if not sample:
                continue
            if par in ("Kcape", "Kshow"):
                c_xy = (518, 405) if mod == "COSMO2P8" else (488, 473)
                sample["k_index"] = _detect_k_index_in_kcape(im_f, center_xy=c_xy, base_size=b_sz)
            day_iso, hr_brt, iso_hr = _assign_vime_day_brt(base_u, off_h, is_interval_h=int_h)
            rows.append({
                "off_h": off_h,
                "day_iso": day_iso,
                "hr_brt": hr_brt,
                "iso_hr": iso_hr,
                "validade": f.get("validade_extenso"),
                **sample,
            })
        return mod, par, rows

    raw_by_mod_par = {}
    if specs:
        with ThreadPoolExecutor(max_workers=3) as ex:
            futs = {ex.submit(_run_param, s): (s[0], s[2]) for s in specs}
            for fut in as_completed(futs):
                mod, par = futs[fut]
                try:
                    m, p, rows = fut.result()
                    if rows:
                        raw_by_mod_par[(m, p)] = rows
                        result["disponivel"] = True
                except Exception as exc:
                    print(f"[VIME {mod}/{par}] Aviso: {exc}")

    # Consolida COSMO2P8 precip24h / prec2dias / hourly prec1h
    c28_p24 = raw_by_mod_par.get(("COSMO2P8", "prec24h"), [])
    v24_rep = c28_p24[0] if c28_p24 else None
    if v24_rep:
        result["daily_cosmo28_mm"][v24_rep["day_iso"]] = v24_rep["rep"]
        result["daily_cosmo28_faixa"][v24_rep["day_iso"]] = f"{v24_rep['faixa']} mm"
    c28_p48 = raw_by_mod_par.get(("COSMO2P8", "prec2dias"), [])
    if c28_p48 and v24_rep:
        last48 = max(c28_p48, key=lambda x: x["off_h"])
        if last48["off_h"] >= 36:
            d1_iso = (datetime.strptime(init_c28, "%Y-%m-%dH%H:%M").replace(tzinfo=timezone.utc) + timedelta(hours=36)).astimezone(BRT).strftime("%Y-%m-%d")
            d1_val = round(max(0.0, last48["rep"] - v24_rep["rep"]), 1)
            result["daily_cosmo28_mm"][d1_iso] = d1_val
            result["daily_cosmo28_faixa"][d1_iso] = f"{max(0, last48['min'] - v24_rep['max'])} a {max(1, last48['max'] - v24_rep['min'])} mm"

    p1h_map = {r["iso_hr"]: r for r in raw_by_mod_par.get(("COSMO2P8", "prec1h"), [])}
    pv10_map = {r["iso_hr"]: r for r in raw_by_mod_par.get(("COSMO2P8", "prevento10m"), [])}
    day_1h_counts = {}
    for iso_hr, r1 in sorted(p1h_map.items()):
        v = r1["rep"]
        if v == 0.0:
            rp = pv10_map.get(iso_hr)
            if rp and 0.4 <= rp["rep"] <= 1.0:
                v = 0.6
        d_iso = r1["day_iso"]
        result["hourly_cosmo28_mm"][iso_hr] = round(v, 2)
        result["daily_cosmo28_prec1h_mm"][d_iso] = round(result["daily_cosmo28_prec1h_mm"].get(d_iso, 0.0) + v, 1)
        day_1h_counts[d_iso] = day_1h_counts.get(d_iso, 0) + 1
    # Mantém apenas dias completos (>=12h) no acumulado horário COSMO2P8 se menor que 12h pode complementar
    for d_iso in list(result["daily_cosmo28_prec1h_mm"].keys()):
        if day_1h_counts.get(d_iso, 0) < 10 and d_iso not in result["daily_cosmo28_mm"]:
            del result["daily_cosmo28_prec1h_mm"][d_iso]

    # Séries horárias auxiliares COSMO2P8 para enriquecimento de boletim/tooltip
    for par_name, fld in [("T2m", "temp_c"), ("UR2m", "ur_pct"), ("Rajada10m", "rajada_ms")]:
        for r in raw_by_mod_par.get(("COSMO2P8", par_name), []):
            result["hourly_cosmo28_vars"].setdefault(r["iso_hr"], {})[fld] = r["rep"]

    # Registra série horária completa de todas as variáveis VIME COSMO7 (0h até 174h!)
    c7_hourly_field_map = [
        ("aguaprecT850V850", "pwat_mm"),
        ("Kcape", "cape_jkg"),
        ("Kshow", "showalter"),
        ("TotalsLifted", "totals"),
        ("prec24h", "prec24h_mm"),
        ("Prec6hPressV10m", "prec6h_mm"),
        ("Prec3hPressV10m", "prec3h_mm"),
        ("T2mPress", "t2m_c"),
        ("TempMaximaV10m", "tmax_c"),
        ("TempMinimaV10m", "tmin_c"),
        ("UR2mV10m", "ur_pct"),
        ("Rajada10m", "rajada_ms"),
        ("Vento10m", "vento10m_ms"),
        ("V200Cisal250500", "cisal_250_500_ms"),
        ("V500Cisal700950", "cisal_700_950_ms"),
        ("VortGeo500", "vort500"),
        ("VortGeo850", "vort850"),
        ("O850Geo500", "omega850"),
        ("tendpress", "tend_press_hpa"),
        ("NuvemTotalOmegaGeo700", "nuvem_total_pct"),
        ("Espessura", "espessura_500_1000"),
        ("VDivUR300", "divergencia_300"),
        ("VDivUR850", "divergencia_850"),
        ("neve24h", "neve_24h_mm"),
    ]
    for par_name, fld in c7_hourly_field_map:
        for r in raw_by_mod_par.get(("COSMO7", par_name), []):
            slot = result["hourly_vime_vars"].setdefault(r["iso_hr"], {
                "off_h": r["off_h"],
                "day_iso": r["day_iso"],
                "hr_brt": r["hr_brt"],
                "validade": r.get("validade"),
            })
            slot[fld] = r["rep"]
            if "k_index" in r:
                slot["k_index"] = max(slot.get("k_index", 0), int(r["k_index"]))
            if par_name == "Vento10m":
                slot["vento10m_kmh"] = round(float(r["rep"]) * 3.6, 1)
            if par_name == "Rajada10m" and float(r["rep"]) >= 14.0:
                slot["rajada_kmh"] = round(float(r["rep"]) * 3.6, 1)
    for r in raw_by_mod_par.get(("COSMO7", "pressaoAnalise"), []):
        slot = result["hourly_vime_vars"].setdefault(r["iso_hr"], {
            "off_h": r["off_h"],
            "day_iso": r["day_iso"],
            "hr_brt": r["hr_brt"],
            "validade": r.get("validade"),
        })
        slot["pressao_sistema_se"] = r.get("sistema")

    # Consolida COSMO7 prec24h (múltiplos sinóticos 24h e picos móveis 24h..174h), prec6h e prec3h
    for r in raw_by_mod_par.get(("COSMO7", "prec24h"), []):
        d_iso = r["day_iso"]
        prev_pk = result["daily_cosmo7_prec24h_peak_mm"].get(d_iso, 0.0)
        if r["rep"] >= prev_pk:
            result["daily_cosmo7_prec24h_peak_mm"][d_iso] = r["rep"]
        if r["off_h"] % 24 == 0:
            result["daily_cosmo7_mm"][d_iso] = r["rep"]
            result["daily_cosmo7_faixa"][d_iso] = f"{r['faixa']} mm"
        elif d_iso not in result["daily_cosmo7_mm"] and r["hr_brt"] in (21, 0):
            result["daily_cosmo7_mm"][d_iso] = r["rep"]
            result["daily_cosmo7_faixa"][d_iso] = f"{r['faixa']} mm"

    for r in raw_by_mod_par.get(("COSMO7", "Prec6hPressV10m"), []):
        d_iso = r["day_iso"]
        tk = _brt_turn_key(r["hr_brt"])
        result["daily_cosmo7_prec6h_mm"][d_iso] = round(result["daily_cosmo7_prec6h_mm"].get(d_iso, 0.0) + r["rep"], 1)
        t_dict = result["turn_cosmo7_prec_mm"].setdefault(d_iso, {"madrugada": 0.0, "manha": 0.0, "tarde": 0.0, "noite": 0.0})
        t_dict[tk] = round(t_dict.get(tk, 0.0) + r["rep"], 1)

    for r in raw_by_mod_par.get(("COSMO7", "Prec3hPressV10m"), []):
        d_iso = r["day_iso"]
        result["daily_cosmo7_prec3h_mm"][d_iso] = round(result["daily_cosmo7_prec3h_mm"].get(d_iso, 0.0) + r["rep"], 1)

    # Retrocompatibilidade raiz: agua_precipitavel & cape
    pw_src = raw_by_mod_par.get(("COSMO2P8", "aguaprecT850V850")) or raw_by_mod_par.get(("COSMO7", "aguaprecT850V850")) or []
    if pw_src:
        best_pw = min(pw_src, key=lambda x: abs(x["off_h"] - 15))
        result["agua_precipitavel"] = {
            "min": best_pw["min"], "max": best_pw["max"], "rep": best_pw["rep"],
            "faixa": best_pw["faixa"], "unidade": "mm", "validade": best_pw.get("validade"),
        }
    kc_src = raw_by_mod_par.get(("COSMO2P8", "Kcape")) or raw_by_mod_par.get(("COSMO7", "Kcape")) or []
    if kc_src:
        day0_kc = sorted({r["day_iso"] for r in kc_src})[0]
        kc_today = [r for r in kc_src if r["day_iso"] == day0_kc] or kc_src[:4]
        best_c = max(kc_today, key=lambda x: x["rep"])
        result["cape"] = {"min": best_c["min"], "max": best_c["max"], "rep": best_c["rep"], "faixa": best_c["faixa"], "unidade": "J/kg"}

    # Agrega TODAS as variáveis por dia civil BRT em daily_vime_vars[day_iso]
    by_day = {}
    for (mod, par), rows in raw_by_mod_par.items():
        for r in rows:
            by_day.setdefault(r["day_iso"], {}).setdefault((mod, par), []).append(r)

    def _agg(bucket, mod, par, mode):
        rows = bucket.get((mod, par), [])
        if not rows:
            return None
        vals = [x["rep"] for x in rows]
        if mode == "min":
            return round(min(vals), 2)
        if mode == "max":
            return round(max(vals), 2)
        if mode == "mean":
            return round(sum(vals) / len(vals), 2)
        if mode == "sum":
            return round(sum(vals), 1)
        if mode == "peak_row":
            return max(rows, key=lambda x: x["rep"])
        return None

    for d_iso in sorted(by_day.keys()):
        b = by_day[d_iso]
        dv = {}
        # 1. Temperatura (prioriza T2m 2.8km em D+0/D+1 quando tiver >=12 frames; caso contrário T2mPress COSMO7)
        t2_c28 = b.get(("COSMO2P8", "T2m"), [])
        t2_c7 = b.get(("COSMO7", "T2mPress"), [])
        if len(t2_c28) >= 12:
            dv["fonte_termica"] = "COSMO2P8"
            dv["temp_min_c"] = round(min(x["rep"] for x in t2_c28), 1)
            dv["temp_max_c"] = round(max(x["rep"] for x in t2_c28), 1)
            dv["t2m_media_c"] = round(sum(x["rep"] for x in t2_c28) / len(t2_c28), 1)
        elif t2_c7:
            dv["fonte_termica"] = "COSMO7"
            dv["temp_min_c"] = round(min(x["rep"] for x in t2_c7), 1)
            dv["temp_max_c"] = round(max(x["rep"] for x in t2_c7), 1)
            dv["t2m_media_c"] = round(sum(x["rep"] for x in t2_c7) / len(t2_c7), 1)

        tmax_map = _agg(b, "COSMO2P8", "TempMaxima", "max")
        if tmax_map is None:
            tmax_map = _agg(b, "COSMO7", "TempMaximaV10m", "max")
        tmin_map = _agg(b, "COSMO2P8", "TempMinima", "min")
        if tmin_map is None:
            tmin_map = _agg(b, "COSMO7", "TempMinimaV10m", "min")
        if tmax_map is not None:
            dv["tmax_mapa_c"] = round(tmax_map, 1)
            dv.setdefault("temp_max_c", round(tmax_map, 1))
        if tmin_map is not None:
            dv["tmin_mapa_c"] = round(tmin_map, 1)
            dv.setdefault("temp_min_c", round(tmin_map, 1))

        # 2. Umidade 2m + níveis (925, 850, 700, 500 hPa)
        ur_c28 = b.get(("COSMO2P8", "UR2m"), [])
        ur_c7 = b.get(("COSMO7", "UR2mV10m"), [])
        ur_rows = ur_c28 if len(ur_c28) >= 12 else ur_c7
        if ur_rows:
            dv["ur_min_pct"] = int(round(min(x["rep"] for x in ur_rows)))
            dv["ur_max_pct"] = int(round(max(x["rep"] for x in ur_rows)))
            dv["ur_media_pct"] = int(round(sum(x["rep"] for x in ur_rows) / len(ur_rows)))
        for lvl, k in [("VTUR925", "ur925_max_pct"), ("VTUR850", "ur850_max_pct"), ("VTUR700", "ur700_max_pct"), ("VTUR500", "ur500_max_pct")]:
            v = _agg(b, "COSMO2P8", lvl, "max")
            if v is None:
                v = _agg(b, "COSMO7", lvl, "max")
            if v is not None:
                dv[k] = int(round(v))

        # 3. Vento em 10m (Vento10m) & Rajada máxima em 10m (Rajada10m >=14 m/s = 50.4 km/h)
        w10_c28 = b.get(("COSMO2P8", "Vento10m"), [])
        w10_c7 = b.get(("COSMO7", "Vento10m"), [])
        w10_rows = w10_c28 if len(w10_c28) >= 10 else w10_c7
        if w10_rows:
            w10_vals = [float(x["rep"]) for x in w10_rows]
            dv["vento10m_media_kmh"] = round((sum(w10_vals) / len(w10_vals)) * 3.6, 1)
            dv["vento10m_max_kmh"] = round(max(w10_vals) * 3.6, 1)

        rj28 = _agg(b, "COSMO2P8", "Rajada10m", "max")
        rj7 = _agg(b, "COSMO7", "Rajada10m", "max")
        rj_vals = [v for v in (rj28, rj7) if v is not None]
        if rj_vals:
            rj_ms = round(max(rj_vals), 1)
            dv["rajada_max_ms"] = rj_ms
            if rj_ms >= 14.0:
                dv["rajada_max_kmh"] = round(rj_ms * 3.6, 1)
                dv["rajada_abaixo_50kmh"] = False
                dv["rajada_limiar_txt"] = f"{dv['rajada_max_kmh']:.0f} km/h ({rj_ms:.0f} m/s)"
            else:
                dv["rajada_max_kmh"] = None
                dv["rajada_abaixo_50kmh"] = True
                dv["rajada_limiar_txt"] = "< 50 km/h (< 14 m/s)"

        # 3B. Pressão ao Nível Médio do Mar (pressaoAnalise)
        pa_rows = b.get(("COSMO2P8", "pressaoAnalise"), []) or b.get(("COSMO7", "pressaoAnalise"), [])
        if pa_rows:
            lows = sum(1 for x in pa_rows if x.get("tem_baixa_se"))
            highs = sum(1 for x in pa_rows if x.get("tem_alta_se"))
            if lows >= max(2, len(pa_rows) // 3):
                dv["pressao_sistema_se"] = "Baixa Pressão / Cavado no SE"
            elif highs >= max(2, len(pa_rows) // 3):
                dv["pressao_sistema_se"] = "Alta Pressão sobre o SE"
            else:
                dv["pressao_sistema_se"] = pa_rows[len(pa_rows) // 2].get("sistema", "Gradiente Barométrico Regular")

        # 4. Precipitações (1h, 3h, 6h, 24h) + turnos COSMO7
        if d_iso in result["daily_cosmo28_prec1h_mm"]:
            dv["prec1h_sum_mm"] = result["daily_cosmo28_prec1h_mm"][d_iso]
        p1h_max = _agg(b, "COSMO2P8", "prec1h", "max")
        if p1h_max is not None:
            dv["prec1h_max_mm"] = round(p1h_max, 1)
        if d_iso in result["daily_cosmo7_prec3h_mm"]:
            dv["prec3h_sum_mm"] = result["daily_cosmo7_prec3h_mm"][d_iso]
        if d_iso in result["daily_cosmo7_prec6h_mm"]:
            dv["prec6h_sum_mm"] = result["daily_cosmo7_prec6h_mm"][d_iso]
        if d_iso in result["daily_cosmo28_mm"]:
            dv["prec24h_cosmo28_mm"] = result["daily_cosmo28_mm"][d_iso]
        if d_iso in result["daily_cosmo7_mm"]:
            dv["prec24h_cosmo7_mm"] = result["daily_cosmo7_mm"][d_iso]
        if d_iso in result["daily_cosmo7_prec24h_peak_mm"]:
            dv["prec24h_cosmo7_peak_mm"] = result["daily_cosmo7_prec24h_peak_mm"][d_iso]
        p7d_max = _agg(b, "COSMO7", "prec7dias", "max")
        if p7d_max is not None:
            dv["prec7d_acum_mm"] = round(p7d_max, 1)
        if d_iso in result["turn_cosmo7_prec_mm"]:
            dv["turnos_prec_mm"] = result["turn_cosmo7_prec_mm"][d_iso]

        # 5. Instabilidade (CAPE + Índice K + Showalter + Total Totals) e Água Precipitável
        pw_rows = b.get(("COSMO2P8", "aguaprecT850V850"), []) or b.get(("COSMO7", "aguaprecT850V850"), [])
        if pw_rows:
            pk_pw = max(pw_rows, key=lambda x: x["rep"])
            dv["pwat_min_mm"] = round(min(x["rep"] for x in pw_rows), 1)
            dv["pwat_max_mm"] = round(pk_pw["rep"], 1)
            dv["pwat_media_mm"] = round(sum(x["rep"] for x in pw_rows) / len(pw_rows), 1)
            dv["pwat_faixa"] = f"{pk_pw['min']} a {pk_pw['max']} mm"

        kc_rows = b.get(("COSMO2P8", "Kcape"), []) or b.get(("COSMO7", "Kcape"), [])
        kshow_rows = b.get(("COSMO2P8", "Kshow"), []) or b.get(("COSMO7", "Kshow"), [])
        if kc_rows:
            pk_kc = max(kc_rows, key=lambda x: x["rep"])
            dv["cape_max_jkg"] = int(round(pk_kc["rep"]))
            dv["cape_faixa"] = f"{pk_kc['min']} a {pk_kc['max']} J/kg"
        k_vals = [int(x["k_index"]) for x in (kc_rows + kshow_rows) if "k_index" in x]
        if k_vals:
            dv["k_index_max"] = max(k_vals)
            dv["k_index_min"] = min(k_vals)

        ks = _agg(b, "COSMO2P8", "Kshow", "min")
        if ks is None:
            ks = _agg(b, "COSMO7", "Kshow", "min")
        if ks is not None:
            dv["showalter_min"] = round(ks, 1)

        tt = _agg(b, "COSMO2P8", "TotalsLifted", "max")
        if tt is None:
            tt = _agg(b, "COSMO7", "TotalsLifted", "max")
        if tt is not None:
            dv["total_totals_max"] = round(tt, 1)

        # 6. Nebulosidade, Movimento Vertical (Ômega), Cisalhamento, Jato 200 e Tendências Sinóticas (COSMO7)
        nt_mean = _agg(b, "COSMO7", "NuvemTotalOmegaGeo700", "mean")
        nt_max = _agg(b, "COSMO7", "NuvemTotalOmegaGeo700", "max")
        if nt_mean is not None:
            dv["nuvem_total_media_pct"] = int(round(nt_mean))
            dv["nuvem_total_max_pct"] = int(round(nt_max))
        for pcol, key in [("NuvemBaixaGeoTemp850", "nuvem_baixa_max_pct"), ("NuvemMediaGeoTemp500", "nuvem_media_max_pct"), ("NuvemAltaV200j", "nuvem_alta_max_pct")]:
            nv = _agg(b, "COSMO7", pcol, "max")
            if nv is not None:
                dv[key] = int(round(nv))

        om_min = _agg(b, "COSMO7", "O850Geo500", "min")
        om_max = _agg(b, "COSMO7", "O850Geo500", "max")
        if om_min is not None:
            dv["omega850_min_pas"] = round(om_min, 2)
            dv["omega850_max_pas"] = round(om_max, 2)

        c79 = _agg(b, "COSMO7", "V500Cisal700950", "max")
        if c79 is not None:
            dv["cisal_700_950_max_ms"] = round(c79, 1)

        c25 = _agg(b, "COSMO2P8", "V200Cisal250500", "max")
        c25_7 = _agg(b, "COSMO7", "V200Cisal250500", "max")
        c25_vals = [x for x in (c25, c25_7) if x is not None]
        if c25_vals:
            dv["cisal_250_500_max_ms"] = round(max(c25_vals), 1)

        j200 = _agg(b, "COSMO7", "V200j", "max")
        if j200 is not None:
            dv["jato200_max_ms"] = round(j200, 1)

        tp_min = _agg(b, "COSMO7", "tendpress", "min")
        tp_max = _agg(b, "COSMO7", "tendpress", "max")
        if tp_min is not None:
            dv["tend_press_min_hpa"] = round(tp_min, 1)
            dv["tend_press_max_hpa"] = round(tp_max, 1)

        tts_min = _agg(b, "COSMO7", "tendTsup", "min")
        tts_max = _agg(b, "COSMO7", "tendTsup", "max")
        if tts_min is not None:
            dv["tend_t2m_min_c"] = round(tts_min, 1)
            dv["tend_t2m_max_c"] = round(tts_max, 1)

        tt8_min = _agg(b, "COSMO7", "tendT850", "min")
        tt8_max = _agg(b, "COSMO7", "tendT850", "max")
        if tt8_min is not None:
            dv["tend_t850_min_c"] = round(tt8_min, 1)
            dv["tend_t850_max_c"] = round(tt8_max, 1)

        tg_min = _agg(b, "COSMO7", "tendgeop", "min")
        if tg_min is not None:
            dv["tend_geop500_min_mgp"] = round(tg_min, 1)

        v5_min = _agg(b, "COSMO7", "VortGeo500", "min")
        if v5_min is not None:
            dv["vort500_min"] = round(v5_min, 1)
        v8_min = _agg(b, "COSMO7", "VortGeo850", "min")
        if v8_min is not None:
            dv["vort850_min"] = round(v8_min, 1)

        # 7. Espessura 500-1000 hPa (mgp), Divergência 300/850 hPa (10^-5 s^-1) e Neve 24h (mm)
        esp_min = _agg(b, "COSMO7", "Espessura", "min")
        esp_max = _agg(b, "COSMO7", "Espessura", "max")
        esp_mean = _agg(b, "COSMO7", "Espessura", "mean")
        if esp_mean is not None:
            e_lo, e_hi, e_med = int(round(esp_min)), int(round(esp_max)), int(round(esp_mean))
            dv["espessura_500_1000_min_mgp"] = e_lo
            dv["espessura_500_1000_max_mgp"] = e_hi
            dv["espessura_500_1000_media_mgp"] = e_med
            dv["espessura_500_1000_faixa"] = f"{e_lo} a {e_hi} mgp" if e_lo != e_hi else f"{e_med} mgp"

        d3_min = _agg(b, "COSMO7", "VDivUR300", "min")
        d3_max = _agg(b, "COSMO7", "VDivUR300", "max")
        if d3_min is not None:
            dv["divergencia_300_min"] = round(d3_min, 1)
            dv["divergencia_300_max"] = round(d3_max, 1)
            if d3_max >= 3.0:
                dv["divergencia_300_sinal"] = f"Divergência positiva em altitude (até {d3_max:+.1f} x10^-5 s^-1)"
            elif d3_min <= -3.0:
                dv["divergencia_300_sinal"] = f"Convergência em altitude (até {d3_min:+.1f} x10^-5 s^-1)"
            else:
                dv["divergencia_300_sinal"] = "Neutro (-3 a +3 x10^-5 s^-1)"

        d8_min = _agg(b, "COSMO7", "VDivUR850", "min")
        d8_max = _agg(b, "COSMO7", "VDivUR850", "max")
        if d8_min is not None:
            dv["divergencia_850_min"] = round(d8_min, 1)
            dv["divergencia_850_max"] = round(d8_max, 1)
            if d8_min <= -3.0:
                dv["divergencia_850_sinal"] = f"Convergência em baixos níveis (até {d8_min:+.1f} x10^-5 s^-1)"
            elif d8_max >= 3.0:
                dv["divergencia_850_sinal"] = f"Divergência em baixos níveis (até {d8_max:+.1f} x10^-5 s^-1)"
            else:
                dv["divergencia_850_sinal"] = "Neutro (-3 a +3 x10^-5 s^-1)"

        nev_max = _agg(b, "COSMO7", "neve24h", "max")
        if nev_max is not None:
            dv["neve_24h_mm"] = round(float(nev_max), 1)

        dv["parametros_lidos"] = len(b)
        result["daily_vime_vars"][d_iso] = dv

    offs = [int(v.get("off_h", 0)) for v in result["hourly_vime_vars"].values()]
    result["resumo_variaveis_extraidas"] = {
        "cosmo2p8_parametros": sorted([p for (m, p) in raw_by_mod_par.keys() if m == "COSMO2P8"]),
        "cosmo7_parametros": sorted([p for (m, p) in raw_by_mod_par.keys() if m == "COSMO7"]),
        "total_endpoints_lidos": len(raw_by_mod_par),
        "horas_mapeadas": len(result["hourly_vime_vars"]),
        "horizonte_min_h": min(offs) if offs else 0,
        "horizonte_max_h": max(offs) if offs else 0,
        "dias_cobertos": sorted(result["daily_vime_vars"].keys()),
        "convencao_unidades_sinais": {
            "espessura_500_1000": "mgp (metros geopotenciais — isolinhas vermelhas 500-1000 hPa)",
            "divergencia_300": "10^-5 s^-1 (> 0 divergência em altitude favorece ascendência/chuva; < 0 convergência)",
            "divergencia_850": "10^-5 s^-1 (< 0 convergência em baixos níveis favorece ascendência/chuva; > 0 divergência)",
            "neve_24h_mm": "mm (neve acumulada em 24h)",
        },
    }

    if result["disponivel"]:
        try:
            vime_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass
    elif cached and cached.get("disponivel"):
        cached["cached_fallback"] = True
        cached["status_coleta"] = "degraded_cache"
        cached["ultima_tentativa_utc"] = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
        cached["ultima_tentativa_brt"] = now_brt.strftime("%d/%m/%Y %H:%M BRT")
        if vime_err_txt:
            cached["erro_coleta"] = vime_err_txt
        if cached.get("atualizado_em_brt"):
            try:
                _dt_c = datetime.strptime(str(cached["atualizado_em_brt"])[:16], "%Y-%m-%d %H:%M").replace(tzinfo=BRT)
                _age_h = round(max(0.0, (now_brt - _dt_c).total_seconds() / 3600.0), 1)
                cached["idade_horas"] = _age_h
                cached["desatualizado"] = _age_h > 14.0
            except Exception:
                cached["desatualizado"] = True
        try:
            vime_path.write_text(json.dumps(cached, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass
        return cached
    return result


_GRADS_GLYPHS_8X6 = {
    "0": ["011110", "110011", "110011", "110011", "110011", "110011", "110011", "011110"],
    "1": ["001100", "011100", "001100", "001100", "001100", "001100", "001100", "001100"],
    "2": ["011110", "110010", "000010", "000110", "001100", "011000", "110000", "111111"],
    "3": ["011110", "000011", "000010", "001110", "000011", "000011", "100011", "011110"],
    "4": ["001100", "001100", "001100", "011100", "110100", "111111", "000110", "000110"],
    "5": ["011110", "110000", "111100", "111110", "000011", "000011", "110011", "011110"],
    "6": ["011100", "111100", "110010", "111100", "111110", "110011", "110011", "010010"],
    "7": ["111111", "011111", "000010", "000110", "000100", "001100", "001100", "001000"],
    "8": ["011110", "110110", "110010", "011110", "011110", "110011", "110010", "011110"],
    "9": ["011110", "110110", "110010", "110010", "011110", "000110", "010010", "011110"],
}


def _read_wrf_y_max_bitmap(pil_img, yt, xl):
    """Lê determinísticamente o valor numérico do topo do eixo Y do meteograma GrADS WRF (CPTEC)."""
    gray = np.array(pil_img.convert("L"))
    y0 = max(0, yt - 3)
    y1 = min(gray.shape[0], yt + 5)
    x0 = max(0, xl - 36)
    x1 = max(x0 + 6, xl - 4)
    band_m = gray[y0:y1, x0:x1] < 165
    r_any = np.where(band_m.any(axis=1))[0]
    if len(r_any) == 0:
        return None
    band_m = band_m[r_any[0]:r_any[-1] + 1, :]
    c_active = np.where(band_m.any(axis=0))[0]
    if len(c_active) == 0:
        return None

    col_segs = []
    cs = int(c_active[0])
    cp = cs
    for c in c_active[1:]:
        ci = int(c)
        if ci > cp + 1:
            col_segs.append((cs, cp))
            cs = ci
        cp = ci
    col_segs.append((cs, cp))

    digits = []
    for cx0, cx1 in col_segs:
        seg_w = cx1 - cx0 + 1
        if seg_w >= 14:
            step = seg_w / 3.0
            sub_segs = [(int(round(cx0 + k * step)), int(round(cx0 + (k + 1) * step - 1))) for k in range(3)]
        elif seg_w >= 10:
            mid = cx0 + seg_w // 2
            sub_segs = [(cx0, mid - 1), (mid, cx1)]
        else:
            sub_segs = [(cx0, cx1)]
        for sx0, sx1 in sub_segs:
            g = band_m[:, sx0:sx1 + 1]
            ra = np.where(g.any(axis=1))[0]
            if len(ra) == 0:
                continue
            g = g[ra[0]:ra[-1] + 1, :]
            gh, gw = g.shape
            norm = np.zeros((8, 6), dtype=float)
            for rr in range(8):
                sr = min(gh - 1, int(round(rr * (gh - 1) / 7.0))) if gh > 1 else 0
                for cc in range(6):
                    sc = min(gw - 1, int(round(cc * (gw - 1) / 5.0))) if gw > 1 else 0
                    norm[rr, cc] = 1.0 if g[sr, sc] else 0.0
            best_d, best_score = None, -1e9
            for dig, rows_t in _GRADS_GLYPHS_8X6.items():
                tmpl = np.array([[1.0 if ch == "1" else 0.0 for ch in r_s] for r_s in rows_t])
                inter = float((norm * tmpl).sum())
                union = float(np.maximum(norm, tmpl).sum()) or 1.0
                score = inter / union
                if dig == "1" and gw <= 3:
                    score += 0.25
                elif dig != "1" and gw <= 3:
                    score -= 0.15
                if score > best_score:
                    best_score = score
                    best_d = dig
            if best_d is not None and best_score >= 0.45:
                digits.append(best_d)
    if digits:
        try:
            val = float(int("".join(digits)))
            if 1.0 <= val <= 300.0:
                return val
        except ValueError:
            pass
    return None


def _detect_wrf_grid_run_hour(sub_rgb):
    """Infere deterministicamente 00Z vs 12Z pela posição das grades verticais diárias 00Z no gráfico GrADS."""
    _h, w, _ = sub_rgb.shape
    if w < 140:
        return None
    dots = ((sub_rgb[:, :, 0] < 210) & (np.abs(sub_rgb[:, :, 0].astype(int) - sub_rgb[:, :, 2].astype(int)) < 20)).sum(axis=0)
    d00 = [int(dots[max(0, c - 2):min(w, c + 3)].max()) for hh in (24, 48, 72, 96, 120, 144) for c in [int(round((hh / 168.0) * w))]]
    d12 = [int(dots[max(0, c - 2):min(w, c + 3)].max()) for hh in (12, 36, 60, 84, 108, 132, 156) for c in [int(round((hh / 168.0) * w))]]
    med00 = float(np.median(d00)) if d00 else 0.0
    med12 = float(np.median(d12)) if d12 else 0.0
    if med00 - med12 >= 5.0:
        return 0
    if med12 - med00 >= 5.0:
        return 12
    return None


def _read_wrf_header_text(im_rgb):
    """Binariza apenas a linha 1 laranja ('DD/MM/YYYY HHZ') para OCR limpo em Linux/Windows."""
    arr = np.array(im_rgb.convert("RGB"))
    band = arr[12:30, 200:365]
    ink = (band[:, :, 0] > 150) & (band[:, :, 0].astype(int) - band[:, :, 2].astype(int) > 65)
    txt = ""
    if ink.any():
        bw_arr = np.where(ink, 0, 255).astype(np.uint8)
        bin_im = Image.fromarray(np.stack([bw_arr, bw_arr, bw_arr], axis=-1))
        txt = _ocr_stitched([bin_im])
    if not re.search(r"\d{2}[/.-]\d{2}[/.-]20\d{2}", txt):
        txt = _ocr_stitched([im_rgb.crop((200, 12, 365, 30))])
    return txt


# ==============================================================================
# 3. CPTEC/INPE WRF (3866.png) + PROBABILÍSTICA (P >= 5 mm)
# ==============================================================================
def _find_cptec_bar_row(arr, x0, x1):
    """Detecta a linha exata (y) da barra de cores inferior em mapas 1238x1602 do CPTEC Multimodel."""
    best_y, best_w = 1515, -1
    for y in range(1485, min(arr.shape[0] - 5, 1535)):
        sl = arr[y, x0:x1 + 1]
        colored = int(((sl[:, 0] < 252) | (sl[:, 1] < 252) | (sl[:, 2] < 252)).sum())
        if colored > best_w:
            best_w, best_y = colored, y
    return best_y


def _decode_cptec_multimodel_map(im_rgb, pts, vmin, vmax, bar_x0=56, bar_x1=989, white_below_val=None, skip_white=False):
    """Decodifica valor mediano em `pts` comparando RGB à colorbar própria da imagem CPTEC 1238x1602."""
    arr = np.array(im_rgb.convert("RGB"))
    bar_y = _find_cptec_bar_row(arr, bar_x0, bar_x1)
    bar_cols = arr[bar_y, bar_x0:bar_x1 + 1].astype(float)
    samples = []
    for px, py in pts:
        if not (0 <= px < arr.shape[1] and 0 <= py < arr.shape[0]):
            continue
        rgb = arr[py, px]
        if int(rgb.max()) < 70:
            continue  # ignora borda preta
        # Ignora pixels de antialiasing cinza da borda preta de divisas/costa (R≈G≈B < 245)
        if int(rgb.max()) - int(rgb.min()) <= 14 and float(rgb.mean()) < 244.0:
            continue
        if int(rgb.min()) >= 246:
            if skip_white:
                continue
            if white_below_val is not None:
                samples.append(float(white_below_val))
            continue
        dists = np.linalg.norm(bar_cols - rgb.astype(float), axis=1)
        idx_min = int(np.argmin(dists))
        if dists[idx_min] < 46.0:
            val = vmin + (idx_min / max(1, len(bar_cols) - 1)) * (vmax - vmin)
            samples.append(val)
    if not samples:
        return None
    samples.sort()
    return round(samples[len(samples) // 2], 1)


def _decode_cptec_nowcasting_prob(im_rgb, pts):
    """Decodifica nível de severidade (Tempestades, Nível 1..4) nos mapas probabilísticos CPTEC 1150x1025."""
    arr = np.array(im_rgb.convert("RGB"))
    levels = [
        (0.5, "Tempestades", np.array([174.0, 252.0, 164.0])),
        (1.0, "Nível 1",     np.array([254.0, 254.0,  20.0])),
        (1.0, "Nível 1",     np.array([255.0, 254.0,  96.0])),
        (2.0, "Nível 2",     np.array([253.0, 174.0,   1.0])),
        (2.0, "Nível 2",     np.array([255.0, 170.0,  67.0])),
        (3.0, "Nível 3",     np.array([255.0,  82.0,  82.0])),
        (4.0, "Nível 4",     np.array([214.0,  37.0, 152.0])),
    ]
    matched = []
    for px, py in pts:
        if not (0 <= px < arr.shape[1] and 0 <= py < arr.shape[0]):
            continue
        rgb = arr[py, px].astype(float)
        if rgb.min() >= 238 or (rgb[2] > 235 and rgb[0] > 180 and rgb[1] > 215):
            continue
        if abs(rgb[0] - rgb[1]) < 12 and abs(rgb[1] - rgb[2]) < 12 and 175 <= rgb[0] <= 215:
            matched.append((0.0, "Sem destaque"))
            continue
        best = min(levels, key=lambda it: float(np.linalg.norm(rgb - it[2])))
        if float(np.linalg.norm(rgb - best[2])) <= 60.0:
            matched.append((best[0], best[1]))
    if not matched:
        return {"nivel": 0.0, "rotulo": "Sem destaque"}
    top = max(matched, key=lambda t: t[0])
    return {"nivel": top[0], "rotulo": top[1]}


def _parse_cptec_multimodel_date(im_rgb, fallback_iso):
    try:
        hdr = _ocr_stitched([im_rgb.crop((0, 0, min(im_rgb.width, 820), 76))])
        m_prev = re.search(r"previs\w*\s+para\s+(\d{2})[/.-](\d{2})[/.-](20\d{2})", hdr, re.I)
        if m_prev:
            return f"{m_prev.group(3)}-{m_prev.group(2)}-{m_prev.group(1)}"
        dates = re.findall(r"(\d{2})[/.-](\d{2})[/.-](20\d{2})", hdr)
        if len(dates) >= 2:
            d_last = dates[-1]
            return f"{d_last[2]}-{d_last[1]}-{d_last[0]}"
    except Exception:
        pass
    return fallback_iso


def extract_cptec_wrf_and_prob(img_dir):
    """Digitaliza barras horárias do Meteograma WRF (3866.png) e amostras P>=5mm dos mapas probabilísticos."""
    wrf_res = {"disponivel": False, "daily_mm": {}, "hourly_brt": {}}
    wrf_path = Path(img_dir) / "cptec" / "meteograma_cptec_3866.png"
    wrf_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        wrf_bytes = _fetch_bytes("https://s1.cptec.inpe.br/grafico/Modelos/WRF/GHT/meteogramas/PPN/3866.png", headers=CPTEC_HEADERS, timeout=15)
        if len(wrf_bytes) > 5000:
            wrf_path.write_bytes(wrf_bytes)
    except Exception:
        pass

    if wrf_path.exists():
        try:
            im_w = Image.open(wrf_path).convert("RGB")
            arr_w = np.array(im_w)
            top_w = arr_w[:200, :, :]
            bw = (top_w[:, :, 0] < 145) & (top_w[:, :, 1] < 145) & (top_w[:, :, 2] < 145)
            hlw = np.where(bw.sum(axis=1) > 350)[0]
            if len(hlw) >= 2:
                yt = int(hlw[0])
                yb_cands = [int(r) for r in hlw if r >= yt + 65]
                if yb_cands:
                    yb = yb_cands[0]
                    col_sums = bw[yt:yb + 1, :].sum(axis=0)
                    vlw = [
                        int(c) for c in np.where(col_sums > max(40, (yb - yt) * 0.78))[0]
                        if bw[yt:yt + 3, c].any() and bw[yb - 2:yb + 1, c].any()
                    ]
                    if len(vlw) >= 2:
                        xl, xr = vlw[0], vlw[-1]
                    else:
                        fb = np.where(col_sums > max(40, (yb - yt) * 0.65))[0]
                        xl, xr = (int(fb[0]), int(fb[-1])) if len(fb) >= 2 else (0, 0)
                else:
                    xl, xr, yb = 0, 0, 0
                if xr > xl + 100:
                    y_bmp_w = _read_wrf_y_max_bitmap(im_w, yt, xl)
                    hdr_txt = _read_wrf_header_text(im_w)
                    if y_bmp_w is not None:
                        y_max_w = y_bmp_w
                    else:
                        ym_txt = _ocr_stitched([im_w.crop((max(0, xl - 36), max(0, yt - 3), max(12, xl - 4), yt + 5))])
                        m_ym = re.search(r"\b(\d{1,3})\b", ym_txt)
                        y_max_w = float(int(m_ym.group(1))) if m_ym else 3.0
                    if y_max_w <= 0 or y_max_w > 300:
                        y_max_w = 3.0

                    sub_w = top_w[yt + 1:yb, xl + 1:xr]
                    grid_hr = _detect_wrf_grid_run_hour(sub_w)

                    # Identifica data e hora inicial real do WRF (00Z ou 12Z) com âncora geométrica das grades 00Z
                    now_utc = datetime.now(timezone.utc)
                    fb_hr = grid_hr if grid_hr is not None else (0 if now_utc.hour < 14 else 12)
                    cands_wrf = [
                        now_utc.replace(hour=fb_hr, minute=0, second=0, microsecond=0),
                        (now_utc - timedelta(days=1)).replace(hour=fb_hr, minute=0, second=0, microsecond=0),
                    ]
                    start_wrf = next((c for c in cands_wrf if c <= now_utc + timedelta(hours=1)), cands_wrf[-1])
                    m_dt = re.search(r"(\d{2})[/.-](\d{2})[/.-](20\d{2})", hdr_txt)
                    if m_dt:
                        try:
                            m_hz = re.search(r"20\d{2}\D+(\d{2}|[oO]{2})\s*[zZ]?", hdr_txt)
                            hz_raw = m_hz.group(1).lower() if m_hz else None
                            wrf_hr = grid_hr if grid_hr is not None else (12 if hz_raw == "12" else 0)
                            start_wrf = datetime(int(m_dt.group(3)), int(m_dt.group(2)), int(m_dt.group(1)), wrf_hr, 0, tzinfo=timezone.utc)
                        except ValueError:
                            pass
                    Hw, Ww, _ = sub_w.shape
                    col_mm = []
                    for col in range(Ww):
                        cpx = sub_w[:, col]
                        bmask = (cpx[:, 0] < 70) & (cpx[:, 1] < 105) & (cpx[:, 2] > 190)
                        if bmask.any():
                            ymin = int(np.min(np.where(bmask)[0]))
                            frac = max(0.0, min(1.0, 1.0 - (ymin / max(1, Hw - 1))))
                            col_mm.append(round(frac * y_max_w, 3))
                        else:
                            col_mm.append(0.0)

                    hourly_brt = {}
                    daily_mm = {}
                    daily_hours = {}
                    for hh in range(168):
                        c0 = int(round((hh / 168.0) * Ww))
                        c1 = max(c0 + 1, int(round(((hh + 1) / 168.0) * Ww)))
                        val_h = max(col_mm[c0:c1]) if col_mm[c0:c1] else 0.0
                        dt_brt = (start_wrf + timedelta(hours=hh)).astimezone(BRT)
                        d_iso = dt_brt.strftime("%Y-%m-%d")
                        hourly_brt[f"{d_iso}T{dt_brt.hour:02d}"] = round(val_h, 3)
                        daily_mm[d_iso] = round(daily_mm.get(d_iso, 0.0) + val_h, 2)
                        daily_hours[d_iso] = daily_hours.get(d_iso, 0) + 1

                    wrf_res = {
                        "disponivel": True,
                        "fonte": "CPTEC/INPE Modelo Regional WRF (3866)",
                        "rodada": start_wrf.strftime("%Y-%m-%d %HZ"),
                        "y_max_mmh": y_max_w,
                        "daily_mm": {d: round(v, 1) for d, v in sorted(daily_mm.items()) if daily_hours.get(d, 0) >= 12},
                        "hourly_brt": hourly_brt,
                    }
        except Exception as e:
            print(f"[CPTEC WRF Parser] Aviso: {e}")

    # 1. Previsão Probabilística P >= 5 mm (024h, 048h, 072h)
    prob_p05_by_day = {}
    tmax_ext_by_day = {}
    tmin_ext_by_day = {}
    urmin_ext_by_day = {}
    today_brt = datetime.now(BRT).date()
    cptec_dir = Path(img_dir) / "cptec"
    cptec_dir.mkdir(parents=True, exist_ok=True)

    for d_off, fcode in [(0, "024"), (1, "048"), (2, "072")]:
        fb_iso = (today_brt + timedelta(days=d_off)).strftime("%Y-%m-%d")
        fb_p5_iso = (today_brt + timedelta(days=d_off + 1)).strftime("%Y-%m-%d")
        # Prob P>=5mm
        try:
            u = f"https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/figuras/prec/pro_bra_p05_{fcode}.png"
            out_m = cptec_dir / f"mapa_prob_p05_{fcode}.png"
            out_m.write_bytes(_fetch_bytes(u, headers=CPTEC_HEADERS, timeout=14))
            im_p5 = Image.open(out_m).convert("RGB")
            d_iso = _parse_cptec_multimodel_date(im_p5, fb_p5_iso)
            pct = _decode_cptec_multimodel_map(im_p5, CPTEC_P05_POINTS, 10.0, 90.0, bar_x0=56, bar_x1=989, white_below_val=5.0)
            if pct is not None:
                prob_p05_by_day[d_iso] = int(round(pct))
        except Exception as e:
            print(f"[CPTEC Prob P05 {fcode}] Aviso: {e}")

        # Temp Máxima Multimodel
        try:
            u_tx = f"https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/figuras/temperatura/tmax_bra_{fcode}.png"
            out_tx = cptec_dir / f"mapa_tmax_{fcode}.png"
            out_tx.write_bytes(_fetch_bytes(u_tx, headers=CPTEC_HEADERS, timeout=14))
            im_tx = Image.open(out_tx).convert("RGB")
            d_tx = _parse_cptec_multimodel_date(im_tx, fb_iso)
            v_tx = _decode_cptec_multimodel_map(im_tx, CPTEC_P05_POINTS, -5.0, 40.0, bar_x0=45, bar_x1=989, skip_white=True)
            if v_tx is not None:
                tmax_ext_by_day[d_tx] = round(v_tx, 1)
        except Exception as e:
            print(f"[CPTEC Tmax {fcode}] Aviso: {e}")

        # Temp Mínima Multimodel
        try:
            u_tn = f"https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/figuras/temperatura/tmin_bra_{fcode}.png"
            out_tn = cptec_dir / f"mapa_tmin_{fcode}.png"
            out_tn.write_bytes(_fetch_bytes(u_tn, headers=CPTEC_HEADERS, timeout=14))
            im_tn = Image.open(out_tn).convert("RGB")
            d_tn = _parse_cptec_multimodel_date(im_tn, fb_iso)
            v_tn = _decode_cptec_multimodel_map(im_tn, CPTEC_P05_POINTS, -15.0, 35.0, bar_x0=45, bar_x1=989, skip_white=True)
            if v_tn is not None:
                tmin_ext_by_day[d_tn] = round(v_tn, 1)
        except Exception as e:
            print(f"[CPTEC Tmin {fcode}] Aviso: {e}")

        # Umidade Relativa Mínima Multimodel
        try:
            u_ur = f"https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/figuras/ur/ur_min_bra_{fcode}.png"
            out_ur = cptec_dir / f"mapa_ur_min_{fcode}.png"
            out_ur.write_bytes(_fetch_bytes(u_ur, headers=CPTEC_HEADERS, timeout=14))
            im_ur = Image.open(out_ur).convert("RGB")
            d_ur = _parse_cptec_multimodel_date(im_ur, fb_iso)
            v_ur = _decode_cptec_multimodel_map(im_ur, CPTEC_P05_POINTS, 10.0, 90.0, bar_x0=45, bar_x1=989, skip_white=True)
            if v_ur is not None:
                urmin_ext_by_day[d_ur] = int(round(v_ur))
        except Exception as e:
            print(f"[CPTEC UR Min {fcode}] Aviso: {e}")

    # 2. Previsão Probabilística Nowcasting CPTEC (Chuva Intensa & Tempo Severo — 24h e 48h)
    nowcasting_prob = {"chuva_intensa": {}, "tempo_severo": {}, "disponivel": False}
    for tipo_key, slug in [("chuva_intensa", "chuvaintensa"), ("tempo_severo", "temposevero")]:
        for hz in ("24h", "48h"):
            try:
                u_nc = f"https://s1.cptec.inpe.br/nowcasting/NC/PREV/mapa_prev_prob_{hz}_{slug}.png"
                out_nc = cptec_dir / f"mapa_prev_prob_{hz}_{slug}.png"
                out_nc.write_bytes(_fetch_bytes(u_nc, headers=CPTEC_HEADERS, timeout=14))
                im_nc = Image.open(out_nc).convert("RGB")
                dec = _decode_cptec_nowcasting_prob(im_nc, CPTEC_NOWCAST_POINTS)
                hdr_nc = _ocr_stitched([im_nc.crop((0, 0, min(im_nc.width, 650), 68))])
                nowcasting_prob[tipo_key][hz] = {
                    **dec,
                    "imagem_local": f"img/cptec/mapa_prev_prob_{hz}_{slug}.png",
                    "url": u_nc,
                    "cabecalho_ocr": hdr_nc,
                }
                nowcasting_prob["disponivel"] = True
            except Exception as e:
                print(f"[CPTEC Nowcasting {slug} {hz}] Aviso: {e}")

    # 3. Mapas Multimodel Extremos & Acumulado >=50mm (7 dias, UR <=15% 5d, Frio Excessivo 24h, Onda de Calor)
    cptec_extremos = {
        "tmax_diario_c": tmax_ext_by_day,
        "tmin_diario_c": tmin_ext_by_day,
        "ur_min_diario_pct": urmin_ext_by_day,
        "prob_acum_50mm_7d_pct": None,
        "prob_ur_menor_15_5d_pct": None,
        "prob_frio_excessivo_24h_pct": None,
        "prob_onda_calor_pct": None,
        "mapas_locais": {},
    }
    ext_specs = [
        ("prob_acum_50mm_7d_pct",      "https://s3.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/figuras/prec/pro_acum_bra_p50.png",      "mapa_prob_acum_p50.png",         10.0, 90.0,  56,  5.0),
        ("prob_ur_menor_15_5d_pct",    "https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/figuras/ur/pro_urp_bra_p15_5d.png",        "mapa_prob_ur15_5d.png",          50.0, 100.0, 202, 0.0),
        ("prob_frio_excessivo_24h_pct","https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/figuras/onda_frio/prob_frio_excessivo_bra_024.png", "mapa_prob_frio_excessivo_24h.png", 50.0, 100.0, 131, 0.0),
        ("prob_onda_calor_pct",        "https://s1.cptec.inpe.br/grafico/Modelos/Multimodel/prob_diaria/onda_calor/prob_onda_calor_bra.png",        "mapa_prob_onda_calor.png",       30.0, 100.0, 163, 0.0),
    ]
    for e_key, e_url, e_fname, vmin, vmax, bx0, w_val in ext_specs:
        try:
            out_e = cptec_dir / e_fname
            out_e.write_bytes(_fetch_bytes(e_url, headers=CPTEC_HEADERS, timeout=14))
            im_e = Image.open(out_e).convert("RGB")
            val_e = _decode_cptec_multimodel_map(im_e, CPTEC_P05_POINTS, vmin, vmax, bar_x0=bx0, bar_x1=989, white_below_val=w_val)
            cptec_extremos[e_key] = int(round(val_e)) if val_e is not None else 0
            cptec_extremos["mapas_locais"][e_key] = f"img/cptec/{e_fname}"
        except Exception as e:
            print(f"[CPTEC Extremo {e_key}] Aviso: {e}")

    return {
        "wrf": wrf_res,
        "prob_p05_by_day": prob_p05_by_day,
        "probabilistico_nowcast": nowcasting_prob,
        "extremos_multimodel": cptec_extremos,
    }


# ==============================================================================
# 4. INEA RADARTOOL STATUS MUNICIPAL AO VIVO (radartool.inea.rj.gov.br)
# ==============================================================================
def extract_inea_radartool_status(data_dir=None):
    """Lê o estágio operacional oficial de Rio das Ostras no RadarTool INEA com suporte a proxy e status honesto de validade."""
    try:
        from inea_radartool_service import collect_radartool
        res = collect_radartool(data_dir=data_dir)
        if res.get("erro_coleta"):
            print(f"[INEA RadarTool] Aviso ({res.get('status_coleta')}): {res.get('erro_coleta')}")
        return res
    except Exception as e:
        print(f"[INEA RadarTool] Aviso: {e}")
        return {"disponivel": False, "desatualizado": True, "status_coleta": "error", "estagio": None, "erro_coleta": str(e)}


# ==============================================================================
# 5. MODELOS GLOBAIS (BASE WINDY: ECMWF IFS 9km, NOAA GFS, DWD ICON 13km)
# ==============================================================================
def extract_global_nwp_models(data_dir=None):
    """Coleta previsões horárias e diárias individuais (chuva e ventos) de ECMWF IFS (9km), NOAA GFS e DWD ICON (13km)."""
    cache_p = Path(data_dir) / "global_nwp_models.json" if data_dir else None
    url = (
        "https://api.open-meteo.com/v1/forecast?"
        "latitude=-22.5269&longitude=-41.9450"
        "&hourly=precipitation,precipitation_probability,temperature_2m,apparent_temperature,wind_speed_10m,wind_gusts_10m,wind_direction_10m"
        "&daily=precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max"
        "&forecast_days=8&timezone=America%2FSao_Paulo"
        "&models=ecmwf_ifs,gfs_seamless,icon_global"
    )
    model_defs = {
        "ecmwf_ifs": "ECMWF IFS (9 km)",
        "gfs_seamless": "NOAA GFS (13-25 km)",
        "icon_global": "DWD ICON (13 km)",
    }
    try:
        raw = _fetch_json(url, timeout=14)
        daily = raw.get("daily", {})
        hourly = raw.get("hourly", {})
        d_times = daily.get("time", [])
        h_times = hourly.get("time", [])

        models_out = {}
        for m_key, m_label in model_defs.items():
            d_mm = {}
            d_prob = {}
            d_wind_max = {}
            d_gust_max = {}
            p_arr = daily.get(f"precipitation_sum_{m_key}", [])
            pb_arr = daily.get(f"precipitation_probability_max_{m_key}", [])
            dw_arr = daily.get(f"wind_speed_10m_max_{m_key}", [])
            dg_arr = daily.get(f"wind_gusts_10m_max_{m_key}", [])
            for idx, d_iso in enumerate(d_times):
                if idx < len(p_arr) and p_arr[idx] is not None:
                    d_mm[d_iso] = round(float(p_arr[idx]), 1)
                if idx < len(pb_arr) and pb_arr[idx] is not None:
                    d_prob[d_iso] = int(round(float(pb_arr[idx])))
                if idx < len(dw_arr) and dw_arr[idx] is not None:
                    d_wind_max[d_iso] = round(float(dw_arr[idx]), 1)
                if idx < len(dg_arr) and dg_arr[idx] is not None:
                    d_gust_max[d_iso] = round(float(dg_arr[idx]), 1)

            h_brt = {}
            h_temp_brt = {}
            h_app_brt = {}
            h_wind_brt = {}
            h_gust_brt = {}
            h_dir_brt = {}
            hp_arr = hourly.get(f"precipitation_{m_key}", [])
            ht_arr = hourly.get(f"temperature_2m_{m_key}", [])
            ha_arr = hourly.get(f"apparent_temperature_{m_key}", [])
            hw_arr = hourly.get(f"wind_speed_10m_{m_key}", [])
            hg_arr = hourly.get(f"wind_gusts_10m_{m_key}", [])
            hd_arr = hourly.get(f"wind_direction_10m_{m_key}", [])
            for idx, t_str in enumerate(h_times):
                if "T" not in t_str:
                    continue
                tk = t_str[:13]
                if idx < len(hp_arr) and hp_arr[idx] is not None:
                    h_brt[tk] = round(float(hp_arr[idx]), 3)
                if idx < len(ht_arr) and ht_arr[idx] is not None:
                    h_temp_brt[tk] = round(float(ht_arr[idx]), 1)
                if idx < len(ha_arr) and ha_arr[idx] is not None:
                    h_app_brt[tk] = round(float(ha_arr[idx]), 1)
                if idx < len(hw_arr) and hw_arr[idx] is not None:
                    h_wind_brt[tk] = round(float(hw_arr[idx]), 1)
                if idx < len(hg_arr) and hg_arr[idx] is not None:
                    h_gust_brt[tk] = round(float(hg_arr[idx]), 1)
                if idx < len(hd_arr) and hd_arr[idx] is not None:
                    h_dir_brt[tk] = int(round(float(hd_arr[idx]))) % 360

            models_out[m_key] = {
                "nome": m_label,
                "daily_mm": d_mm,
                "daily_prob_pct": d_prob,
                "daily_wind_max_kmh": d_wind_max,
                "daily_gust_max_kmh": d_gust_max,
                "hourly_brt": h_brt,
                "hourly_temp_brt": h_temp_brt,
                "hourly_apparent_brt": h_app_brt,
                "hourly_wind_brt": h_wind_brt,
                "hourly_gust_brt": h_gust_brt,
                "hourly_dir_brt": h_dir_brt,
            }

        res = {
            "disponivel": any(bool(v["daily_mm"]) for v in models_out.values()),
            "atualizado_em": datetime.now(BRT).isoformat(timespec="seconds"),
            "models": models_out,
        }
        if cache_p and res["disponivel"]:
            try:
                cache_p.write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                pass
        return res
    except Exception as e:
        print(f"[Global NWP ECMWF/GFS/ICON] Aviso: {e}")
        if cache_p and cache_p.exists():
            try:
                cached = json.loads(cache_p.read_text(encoding="utf-8"))
                cached["cached_fallback"] = True
                return cached
            except Exception:
                pass
        return {"disponivel": False, "models": {}}



# ==============================================================================
# 6. DETECÇÃO DE RAIOS EM TEMPO REAL VIA SATÉLITE (NOAA GOES-19 GLM-L2-LCFA)
# ==============================================================================
def _azimuth_cardinal_br(dlat, dlon):
    import math
    ang = (math.degrees(math.atan2(dlon * math.cos(math.radians(-22.5269)), dlat)) + 360.0) % 360.0
    dirs = ["N", "NE", "L", "SE", "S", "SO", "O", "NO"]
    return dirs[int((ang + 22.5) // 45) % 8]


def extract_goes_glm_lightning(data_dir=None, window_minutes=20, radius_km=50.0):
    """Lê descargas elétricas reais detectadas pelo sensor GLM do satélite GOES-19 (NOAA S3)."""
    import io
    import math
    import xml.etree.ElementTree as ET

    now_u = datetime.now(timezone.utc)
    now_b = now_u.astimezone(BRT)
    res = {
        "disponivel": False,
        "fonte": "NOAA GOES-19 GLM-L2-LCFA (Satélite Geoestacionário)",
        "captura_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "captura_brt": now_b.strftime("%Y-%m-%d %H:%M"),
        "janela_minutos": int(window_minutes),
        "raio_busca_km": int(radius_km),
        "raios_25km": 0,
        "raios_50km": 0,
        "dist_min_km": None,
        "dir_min": None,
        "ultimo_raio_brt": None,
        "ultimo_raio_iso": None,
        "atividade_ativa": False,
    }
    try:
        import h5py
    except ImportError:
        return res

    target_lat, target_lon = -22.5269, -41.9450
    max_granules = max(15, int(window_minutes * 3))
    cache_p = Path(data_dir) / "glm_granules_cache.json" if data_dir else None
    gran_cache = {}
    if cache_p and cache_p.exists():
        try:
            gran_cache = json.loads(cache_p.read_text(encoding="utf-8"))
        except Exception:
            gran_cache = {}

    try:
        keys = []
        hours_check = sorted({
            (now_u.replace(minute=0, second=0, microsecond=0) - timedelta(hours=h))
            for h in (1, 0)
        })
        for dt_h in hours_check:
            y, j, hh = dt_h.strftime("%Y"), dt_h.strftime("%j"), dt_h.strftime("%H")
            list_url = f"https://noaa-goes19.s3.amazonaws.com/?list-type=2&prefix=GLM-L2-LCFA/{y}/{j}/{hh}/"
            req = urllib.request.Request(list_url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=10, context=SSL_CTX) as resp:
                root = ET.fromstring(resp.read())
            for el in root.findall(".//{http://s3.amazonaws.com/doc/2006-03-01/}Key"):
                if el.text and el.text.endswith(".nc"):
                    keys.append(el.text)
        keys = sorted(keys)[-max_granules:]
        if not keys:
            return res

        # Atualiza cache somente dos grânulos novos (20s cada)
        missing = [k for k in keys if k not in gran_cache]

        def _fetch_gran(k):
            g_url = f"https://noaa-goes19.s3.amazonaws.com/{k}"
            req_g = urllib.request.Request(g_url, headers=HEADERS)
            with urllib.request.urlopen(req_g, timeout=12, context=SSL_CTX) as rg:
                raw = rg.read()
            fname = k.split("/")[-1]
            t_str = fname.split("_s")[1][:13]
            dt_g_u = datetime.strptime(t_str, "%Y%j%H%M%S").replace(tzinfo=timezone.utc)
            pts = []
            with h5py.File(io.BytesIO(raw), "r") as ds:
                if "flash_lat" not in ds:
                    return k, []
                lats = np.array(ds["flash_lat"][:])
                lons = np.array(ds["flash_lon"][:])
                qflags = np.array(ds["flash_quality_flag"][:]) if "flash_quality_flag" in ds else np.zeros(len(lats))
                for la, lo, qf in zip(lats, lons, qflags):
                    if int(qf) != 0:
                        continue
                    fla, flo = float(la), float(lo)
                    if abs(fla - target_lat) > 1.2 or abs(flo - target_lon) > 1.2:
                        continue
                    p1, p2 = math.radians(fla), math.radians(target_lat)
                    dp, dl = math.radians(target_lat - fla), math.radians(target_lon - flo)
                    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
                    dist_km = round(2.0 * 6371.0 * math.asin(min(1.0, math.sqrt(a))), 1)
                    if dist_km <= max(60.0, float(radius_km)):
                        pts.append([
                            dt_g_u.isoformat(),
                            round(fla, 4),
                            round(flo, 4),
                            dist_km,
                            _azimuth_cardinal_br(fla - target_lat, flo - target_lon),
                        ])
            return k, pts

        if missing:
            with ThreadPoolExecutor(max_workers=6) as ex:
                for fut in [ex.submit(_fetch_gran, mk) for mk in missing]:
                    try:
                        k_res, pts_res = fut.result()
                        gran_cache[k_res] = pts_res
                    except Exception:
                        pass

        # Prune cache para manter no máximo últimos 90 grânulos
        trimmed = {k: gran_cache[k] for k in sorted(gran_cache.keys())[-90:] if k in gran_cache}
        if cache_p:
            try:
                cache_p.write_text(json.dumps(trimmed, ensure_ascii=False), encoding="utf-8")
            except Exception:
                pass

        flashes = []
        for k in keys:
            for item in trimmed.get(k, []):
                if item[3] <= radius_km:
                    flashes.append(item)

        res["disponivel"] = True
        cnt_50 = len(flashes)
        cnt_25 = sum(1 for f in flashes if f[3] <= 25.0)
        res["raios_25km"] = cnt_25
        res["raios_50km"] = cnt_50
        if flashes:
            closest = min(flashes, key=lambda x: x[3])
            latest = max(flashes, key=lambda x: x[0])
            dt_lat_brt = datetime.fromisoformat(latest[0]).astimezone(BRT)
            res["dist_min_km"] = closest[3]
            res["dir_min"] = closest[4]
            res["ultimo_raio_iso"] = dt_lat_brt.isoformat()
            res["ultimo_raio_brt"] = dt_lat_brt.strftime("%H:%M")
        res["atividade_ativa"] = bool(cnt_25 >= 1 or cnt_50 >= 2)
    except Exception as exc:
        print(f"[GOES-19 GLM Raios] Aviso: {exc}")
    return res


def extract_all_official_rain_sources(img_dir, data_dir):
    """Executa todos os extratores oficiais brasileiros e modelos globais (ECMWF/GFS/ICON) e consolida."""
    inmet_cosmo_met = extract_inmet_cosmo_meteograma(img_dir, data_dir)
    inmet_vime = extract_inmet_vime_data(data_dir)
    cptec_extra = extract_cptec_wrf_and_prob(img_dir)
    inea_radartool = extract_inea_radartool_status(data_dir)
    global_nwp = extract_global_nwp_models(data_dir)
    goes_glm_raios = extract_goes_glm_lightning(data_dir)
    return {
        "inmet_cosmo_meteograma": inmet_cosmo_met,
        "inmet_vime": inmet_vime,
        "cptec_wrf": cptec_extra["wrf"],
        "cptec_prob_p05": cptec_extra["prob_p05_by_day"],
        "cptec_probabilistico_nowcast": cptec_extra.get("probabilistico_nowcast", {}),
        "cptec_extremos_multimodel": cptec_extra.get("extremos_multimodel", {}),
        "inea_radartool": inea_radartool,
        "global_nwp": global_nwp,
        "atividade_raios": goes_glm_raios,
    }
