#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Geradores modulares em máxima resolução (Stories 6K 3375x6000 · Feed Post 4:5 3375x4219 · Cartão)
para a aba Imagens Diárias do portal TEMPO em Rio das Ostras.

Reutiliza os templates 6K oficiais e helpers de gerar_imagens_diarias_6k.py.
"""

import os
import re
import ssl
import html as html_lib
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import matplotlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

import gerar_imagens_diarias_6k as g6k

BASE_DIR = g6k.BASE_DIR
TEMPLATES_DIR = g6k.TEMPLATES_DIR
DATA_DIR = BASE_DIR / "data"
OUTPUT_DIR = g6k.OUTPUT_DIR

MPL_FONTS = os.path.join(os.path.dirname(matplotlib.__file__), "mpl-data", "fonts", "ttf")
FONT_REG = os.path.join(MPL_FONTS, "DejaVuSerif.ttf")
FONT_BOLD = os.path.join(MPL_FONTS, "DejaVuSerif-Bold.ttf")
FONT_ITALIC = os.path.join(MPL_FONTS, "DejaVuSerif-Italic.ttf")
FONT_BOLD_ITALIC = os.path.join(MPL_FONTS, "DejaVuSerif-BoldItalic.ttf")
FONT_SANS = os.path.join(MPL_FONTS, "DejaVuSans.ttf")
FONT_SANS_BOLD = os.path.join(MPL_FONTS, "DejaVuSans-Bold.ttf")

BG_BLUE = g6k.BG_BLUE       # (40, 57, 100) #283964
WHITE = g6k.WHITE           # (255, 255, 255)
BLUE = g6k.BLUE             # (60, 123, 196) #3C7BC4
ORANGE = g6k.ORANGE         # (255, 130, 68) #FF8244

POST_W, POST_H = 3375, 4219
STORY_W, STORY_H = 3375, 6000

WEEKDAYS_PT = [
    "segunda-feira",
    "terça-feira",
    "quarta-feira",
    "quinta-feira",
    "sexta-feira",
    "sábado",
    "domingo",
]
MONTHS_PT = [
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


# ==============================================================================
# UTILITÁRIOS DE TEMPLATES 6K & TIPOGRAFIA RICA
# ==============================================================================
def _build_post_blue_template(blue_tpl_path, with_footer=True, footer_line1=None):
    """Cria base 4:5 (3375x4219) azul-marinho com logo 6K nítido e rodapé opcional."""
    im = Image.new("RGB", (POST_W, POST_H), BG_BLUE)
    src = Image.open(blue_tpl_path).convert("RGB")
    logo_crop = src.crop((600, 325, 2745, 1135))
    tw = 1190
    th = int(round(logo_crop.height * (tw / logo_crop.width)))
    im.paste(logo_crop.resize((tw, th), Image.Resampling.LANCZOS), ((POST_W - tw) // 2, 118))

    if with_footer:
        draw = ImageDraw.Draw(im)
        _draw_footer_lines(draw, POST_W, 3850, WHITE, line1=footer_line1, fs=72)
    return im


def _build_post_white_template(white_tpl_path, with_footer=True, footer_line1=None):
    """Cria base 4:5 (3375x4219) branca com logo 6K nítido e rodapé opcional."""
    im = Image.new("RGB", (POST_W, POST_H), WHITE)
    src = Image.open(white_tpl_path).convert("RGB")
    logo_crop = src.crop((680, 290, 2790, 1120))
    tw = 1230
    th = int(round(logo_crop.height * (tw / logo_crop.width)))
    im.paste(logo_crop.resize((tw, th), Image.Resampling.LANCZOS), ((POST_W - tw) // 2, 110))

    if with_footer:
        draw = ImageDraw.Draw(im)
        _draw_footer_lines(draw, POST_W, 3860, BLUE, line1=footer_line1, fs=72)
    return im


def _build_story_white_blank_template(white_tpl_path, with_footer=False, footer_line1=None):
    """Cria base Story 6K (3375x6000) branca preservando logo superior + faixas tracejadas."""
    im_hd = Image.open(white_tpl_path).convert("RGB")
    arr = np.array(im_hd)
    arr[1220:5735, :, :] = 255
    im = Image.fromarray(arr)
    if with_footer:
        draw = ImageDraw.Draw(im)
        _draw_footer_lines(draw, STORY_W, 5410, BLUE, line1=footer_line1, fs=86)
    return im


def _build_story_blue_custom_footer(blue_tpl_path, footer_line1=None):
    """Carrega base Story 6K azul preservando logo e faixas tracejadas, substituindo o rodapé inferior."""
    im_hd = Image.open(blue_tpl_path).convert("RGB")
    arr = np.array(im_hd)
    arr[5410:5710, :, :] = BG_BLUE
    im = Image.fromarray(arr)
    draw = ImageDraw.Draw(im)
    _draw_footer_lines(draw, STORY_W, 5435, WHITE, line1=footer_line1, fs=86)
    return im


def _draw_footer_lines(draw, canvas_w, y_start, color, line1=None, fs=82):
    f_foot = ImageFont.truetype(FONT_REG, fs)
    l1 = line1 or "Fontes: INMET, CPTEC, CHM, CEMADEN e INEA"
    l2 = "Novas diretrizes serão informadas em caso de mudança de cenário."
    for idx, txt in enumerate((l1, l2)):
        bb = f_foot.getbbox(txt)
        tw = bb[2] - bb[0]
        y = y_start + idx * int(fs * 1.45) - bb[1]
        draw.text((int((canvas_w - tw) / 2) - bb[0], y), txt, font=f_foot, fill=color)


def _draw_centered_multiline(draw, canvas_w, y_top, lines, font, fill, line_mult=1.28):
    cur_y = y_top
    for txt in lines:
        bb = font.getbbox(txt)
        tw = bb[2] - bb[0]
        draw.text((int((canvas_w - tw) / 2) - bb[0], cur_y - bb[1]), txt, font=font, fill=fill)
        cur_y += int(font.size * line_mult)
    return cur_y


def _parse_rich_words(text, fonts, base_color, bold_color=None, orange_color=ORANGE):
    """Suporta @@laranja_negrito@@ e **base_negrito**."""
    b_col = bold_color or base_color
    pattern = re.compile(r"(@@.*?@@|\*\*.*?\*\*)")
    words = []
    cur_word = []
    for part in pattern.split(text):
        if not part:
            continue
        if part.startswith("@@") and part.endswith("@@"):
            content = part[2:-2]
            f, c = fonts["bold"], orange_color
        elif part.startswith("**") and part.endswith("**"):
            content = part[2:-2]
            f, c = fonts["bold"], b_col
        else:
            content = part
            f, c = fonts["reg"], base_color

        for sp in re.split(r"( +)", content):
            if not sp:
                continue
            if sp.startswith(" "):
                if cur_word:
                    words.append((cur_word, sum(s[3] for s in cur_word)))
                    cur_word = []
            else:
                disp = sp.replace("\u00A0", " ")
                cur_word.append((disp, c, f, f.getlength(disp)))
    if cur_word:
        words.append((cur_word, sum(s[3] for s in cur_word)))
    return words


def _draw_rich_paragraphs_block(
    draw,
    paragraphs,
    x_left,
    x_right,
    avail_top,
    avail_bot,
    base_color,
    bold_color=None,
    orange_color=ORANGE,
    fs_range=(120, 62, -2),
    line_mult=1.38,
    para_mult=0.90,
    justify=True,
    center_vertical=True,
):
    max_w = x_right - x_left
    avail_h = avail_bot - avail_top
    chosen = None

    for fs in range(fs_range[0], fs_range[1] - 1, fs_range[2]):
        fonts = {
            "reg": ImageFont.truetype(FONT_REG, fs),
            "bold": ImageFont.truetype(FONT_BOLD, fs),
        }
        space_w = fonts["reg"].getlength(" ")
        line_h = int(fs * line_mult)
        para_gap = int(fs * para_mult)

        wrapped_paras = []
        total_h = 0
        for p_idx, p_txt in enumerate(paragraphs):
            words = _parse_rich_words(p_txt, fonts, base_color, bold_color=bold_color, orange_color=orange_color)
            wlines = g6k.wrap_words(words, max_w, space_w)
            wrapped_paras.append(wlines)
            total_h += len(wlines) * line_h
            if p_idx < len(paragraphs) - 1:
                total_h += para_gap

        if total_h <= avail_h or fs <= fs_range[1]:
            chosen = (fs, fonts["reg"], space_w, line_h, para_gap, wrapped_paras, total_h)
            break

    fs, f_reg, space_w, line_h, para_gap, wrapped_paras, total_h = chosen
    y_off = f_reg.getbbox("M")[1]
    cur_y = (avail_top + max(0, (avail_h - total_h) // 2)) if center_vertical else avail_top

    for p_idx, wlines in enumerate(wrapped_paras):
        for line_words, is_last in wlines:
            if (not justify) or is_last or len(line_words) == 1:
                cur_x = float(x_left)
                for w_segs, _ in line_words:
                    for txt, col, f_obj, seg_w in w_segs:
                        draw.text((int(round(cur_x)), cur_y - y_off), txt, font=f_obj, fill=col)
                        cur_x += seg_w
                    cur_x += space_w
            else:
                tot_w = sum(wl for _, wl in line_words)
                gap_w = (max_w - tot_w) / (len(line_words) - 1)
                cur_x = float(x_left)
                for w_segs, _ in line_words:
                    for txt, col, f_obj, seg_w in w_segs:
                        draw.text((int(round(cur_x)), cur_y - y_off), txt, font=f_obj, fill=col)
                        cur_x += seg_w
                    cur_x += gap_w
            cur_y += line_h
        if p_idx < len(wrapped_paras) - 1:
            cur_y += para_gap
    return fs


def _render_html_at_scale3(html_content, css_w, css_h, out_png, tag="htmlcard"):
    """Renderiza HTML/CSS vetorial com zoom 3x em janela 3*css_w x 3*css_h para nitidez 6K."""
    scale = 3
    win_w = css_w * scale
    win_h = css_h * scale
    wrapped_html = html_content.replace("/*ZOOM_RULE*/", f"html {{ zoom: {scale}; }}")
    tmp_html = OUTPUT_DIR / f"_temp_{tag}.html"
    tmp_raw = OUTPUT_DIR / f"_temp_{tag}_raw.png"
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    tmp_html.write_text(wrapped_html, encoding="utf-8")

    ok = g6k.run_headless_screenshot(tmp_html, tmp_raw, f"{win_w},{win_h}", virtual_time_ms=2500)
    if not ok or not tmp_raw.exists():
        raise RuntimeError(f"Falha ao renderizar HTML 3x ({tag})")

    with Image.open(tmp_raw) as shot:
        im_rgb = shot.convert("RGB")
        cw = min(win_w, im_rgb.width)
        ch = min(win_h, im_rgb.height)
        im_crop = im_rgb.crop((0, 0, cw, ch))
        im_crop.save(out_png, format="PNG", optimize=False)
    return out_png


def _fmt_num_pt(val, decimals=1):
    try:
        return f"{float(val):.{decimals}f}".replace(".", ",")
    except Exception:
        return str(val)


# ==============================================================================
# 1. ACUMULADOS DE CHUVA 24H — STORIES 6K (STORIES/MODELO AZUL (2).png)
# ==============================================================================
def generate_acumulados_24h_card(blue_tpl_path, acumulados_data, out_dir):
    resumo = acumulados_data.get("resumo") or {}
    estacoes_raw = list(acumulados_data.get("estacoes") or [])
    rj = acumulados_data.get("estacao_rio_jundia")

    # Ordena estações pluvio por acumulado 24h decrescente (mostra top 7 para caber com folga igual ao card original)
    pluvio_rows = []
    for s in estacoes_raw:
        if rj and s.get("codigo") == rj.get("codigo"):
            continue
        c24 = s.get("chuva_24h")
        if c24 is None:
            continue
        pluvio_rows.append(
            {
                "nome": s.get("nome_curto") or s.get("nome") or s.get("codigo"),
                "sub": s.get("bairro") or s.get("nome_curto") or "",
                "codigo": s.get("codigo") or "",
                "val": float(c24),
            }
        )
    pluvio_rows.sort(key=lambda x: (-x["val"], str(x["nome"])))
    pluvio_rows = pluvio_rows[:7]

    atu = str(acumulados_data.get("atualizacao") or "")
    # Converte "2026-12-09 10:02:00" ou ISO em "09/12/2026 • 10:02 • 24 HORAS"
    m_dt = re.search(r"(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}:\d{2})", atu)
    if m_dt:
        header_stamp = f"{m_dt.group(3)}/{m_dt.group(2)}/{m_dt.group(1)} &bull; {m_dt.group(4)} &bull; 24 HORAS"
    else:
        now_brt = datetime.now(timezone.utc) - timedelta(hours=3)
        header_stamp = now_brt.strftime("%d/%m/%Y &bull; %H:%M &bull; 24 HORAS")

    rows_html = []
    for r in pluvio_rows:
        rows_html.append(
            f"""
            <div class="row">
              <div class="left">
                <div class="name">{html_lib.escape(str(r['nome']))}</div>
                <div class="sub">
                  <span class="badge">{html_lib.escape(str(r['codigo']))}</span>
                  <span>{html_lib.escape(str(r['sub']))}</span>
                </div>
              </div>
              <div class="right">
                <div class="val">{_fmt_num_pt(r['val'], 1)} mm</div>
                <div class="lbl">Acumulado 24 HORAS</div>
              </div>
            </div>"""
        )

    if rj:
        nivel = str(rj.get("nivel_rio") or "--").replace(" m", "").strip()
        status_r = str(rj.get("status_rio") or "Monitorado")
        rj_cod = str(rj.get("codigo") or "INEA 2241036")
        if not rj_cod.startswith("INEA") and rj_cod.isdigit():
            rj_cod = f"INEA {rj_cod}"
        rows_html.append(
            f"""
            <div class="row">
              <div class="left">
                <div class="name">Rio Jundiá (Cantagalo)</div>
                <div class="sub">
                  <span class="badge">{html_lib.escape(rj_cod)}</span>
                  <span>Cantagalo</span>
                </div>
              </div>
              <div class="right">
                <div class="val">{html_lib.escape(nivel.replace('.', ','))} m</div>
                <div class="lbl">NÍVEL DO RIO &middot; {html_lib.escape(status_r)}</div>
              </div>
            </div>"""
        )

    css_w = 900
    row_count = max(1, len(rows_html))
    css_h = 135 + row_count * 98 + 110
    card_html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<style>
/*ZOOM_RULE*/
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
body {{
  width: {css_w}px;
  height: {css_h}px;
  background: #202E54;
  font-family: 'DejaVu Sans', Arial, sans-serif;
  color: #FFFFFF;
  overflow: hidden;
}}
.card {{
  width: {css_w}px;
  height: {css_h}px;
  background: linear-gradient(180deg, #1E2C52 0%, #1B284B 100%);
  border: 1px solid rgba(56, 189, 248, 0.22);
  padding: 26px 34px 22px 34px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}}
.title-wrap {{ display: flex; align-items: stretch; gap: 14px; margin-bottom: 14px; }}
.bar {{ width: 8px; border-radius: 4px; background: #26D0CE; }}
.kicker {{ font-size: 22px; font-weight: 700; letter-spacing: 0.8px; color: #E2E8F0; line-height: 1.15; }}
.big-title {{ font-size: 46px; font-weight: 800; letter-spacing: 0.5px; color: #38D4D2; line-height: 1.05; }}
.meta-bar {{
  display: flex; justify-content: space-between; align-items: center;
  padding-bottom: 10px; border-bottom: 2px solid #26D0CE;
  font-size: 17px; font-weight: 700;
}}
.meta-left {{ color: #E2E8F0; }}
.meta-right {{ color: #38D4D2; letter-spacing: 0.3px; }}
.rows {{ flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; }}
.row {{
  display: flex; justify-content: space-between; align-items: center; gap: 14px;
  padding: 10px 0; border-bottom: 1px solid rgba(148, 163, 184, 0.24);
}}
.row:last-child {{ border-bottom: none; }}
.left {{ min-width: 0; flex: 1; }}
.name {{ font-size: 25px; font-weight: 700; color: #F8FAFC; margin-bottom: 5px; line-height: 1.15; }}
.sub {{ display: flex; align-items: center; gap: 10px; font-size: 17px; color: #CBD5E1; flex-wrap: nowrap; }}
.badge {{
  background: rgba(38, 208, 206, 0.18); color: #38D4D2;
  border: 1px solid rgba(38, 208, 206, 0.40);
  padding: 2px 9px; border-radius: 5px; font-weight: 700; font-size: 15px; white-space: nowrap;
}}
.right {{ text-align: right; flex-shrink: 0; }}
.val {{ font-size: 33px; font-weight: 800; color: #38D4D2; line-height: 1.05; white-space: nowrap; }}
.lbl {{ font-size: 14.5px; font-weight: 700; color: #38D4D2; opacity: 0.92; margin-top: 3px; letter-spacing: 0.25px; white-space: nowrap; }}
.foot {{
  border-top: 2px solid #26D0CE; padding-top: 10px;
  display: flex; flex-direction: column; gap: 3px;
}}
.handle {{ font-size: 17.5px; font-weight: 700; color: #F8FAFC; }}
.fsub {{ font-size: 14.5px; color: #CBD5E1; }}
</style>
</head>
<body>
  <div class="card">
    <div>
      <div class="title-wrap">
        <div class="bar"></div>
        <div>
          <div class="kicker">ACUMULADOS DE</div>
          <div class="big-title">CHUVA</div>
        </div>
      </div>
      <div class="meta-bar">
        <span class="meta-left">Estações Ativas da Rede Municipal</span>
        <span class="meta-right">{header_stamp}</span>
      </div>
    </div>
    <div class="rows">{''.join(rows_html)}</div>
    <div class="foot">
      <div class="handle">@tempoemriodasostras</div>
      <div class="fsub">Fontes: Estações em tempo real dos bairros &bull; Rio das Ostras - RJ</div>
    </div>
  </div>
</body>
</html>"""

    card_png = OUTPUT_DIR / "_acumulados_panel_3x.png"
    _render_html_at_scale3(card_html, css_w, css_h, card_png, tag="acumulados")

    im = _build_story_blue_custom_footer(blue_tpl_path, footer_line1="Fonte: Estações Meteorológicas do Município")
    draw = ImageDraw.Draw(im)
    f_head = ImageFont.truetype(FONT_REG, 126)
    _draw_centered_multiline(
        draw,
        STORY_W,
        1360,
        ["Acumulados de chuva em 24h", "registrados pelas estações:"],
        f_head,
        WHITE,
        line_mult=1.32,
    )

    panel = Image.open(card_png).convert("RGB")
    target_w = 3060
    target_h = int(round(panel.height * (target_w / panel.width)))
    max_panel_h = 3560
    if target_h > max_panel_h:
        target_h = max_panel_h
        target_w = int(round(panel.width * (target_h / panel.height)))
    panel_r = panel.resize((target_w, target_h), Image.Resampling.LANCZOS)
    px = (STORY_W - target_w) // 2
    py = 1775 + max(0, (3590 - target_h) // 2)
    im.paste(panel_r, (px, py))

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    now_br = (datetime.now(timezone.utc) - timedelta(hours=3)).strftime("%d_%m_%Y")
    out_path = out_dir / "acumulados_24h_story.png"
    im.save(out_path, format="PNG", optimize=False)

    media_24 = resumo.get("media_chuva_24h")
    maior_24 = resumo.get("maior_acumulado_24h")
    resumo_txt = (
        f"Acumulados de chuva nas últimas 24h em Rio das Ostras: média da rede de "
        f"{_fmt_num_pt(media_24 or 0)} mm e pico de {_fmt_num_pt(maior_24 or 0)} mm "
        f"entre {len(pluvio_rows)} pontos monitorados."
    )
    return out_path, {
        "id": "acumulados_24h",
        "categoria": "acumulados",
        "grupo": "diario_06_18",
        "formato": "story",
        "titulo": "Acumulados de Chuva (24h)",
        "subtitulo": "Estações da rede municipal + Rio Jundiá · Stories 6K",
        "fonte": "Estações Meteorológicas do Município",
        "download_filename": f"ACUMULADOS_CHUVA_24H_{now_br}.png",
        "largura": STORY_W,
        "altura": STORY_H,
        "texto_resumo": resumo_txt,
    }


# ==============================================================================
# 2. REGISTRO DE VENTOS (MAIOR VENTO & MAIOR RAJADA DA REDE) — STORIES 6K
# ==============================================================================
def _wrap_text_lines(text, font, max_w, max_lines=2):
    words = str(text or "").split()
    lines = []
    cur = ""
    for w in words:
        cand = f"{cur} {w}".strip()
        if font.getlength(cand) <= max_w or not cur:
            cur = cand
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines[:max_lines]


def _fmt_hora_vento(raw_h):
    s = str(raw_h or "").strip()
    if not s:
        return ""
    if re.fullmatch(r"\d{2}:\d{2}", s):
        return f"às {s}"
    m = re.search(r"(\d{2}:\d{2})", s)
    if m:
        return f"às {m.group(1)}"
    return s[:16]


def generate_vento_forte_card(blue_tpl_path, acumulados_data, wind_rose_data, out_dir, min_threshold_kmh=0.0):
    best_vento = None
    best_rajada = None
    active_stations = []

    for s in (acumulados_data or {}).get("estacoes") or []:
        v_now = s.get("vento_atual")
        v_max = s.get("vento_max_hoje")
        g_now = s.get("rajada_atual")
        g_max = s.get("rajada_max_hoje")
        if v_now is None and v_max is None and g_now is None and g_max is None:
            continue
        vento_eff = max(float(v_now or 0), float(v_max or 0))
        rajada_eff = max(float(g_now or 0), float(g_max or 0), vento_eff)
        codigo = str(s.get("codigo") or "").strip()
        nome = str(s.get("nome_curto") or s.get("nome") or "Estação Municipal").strip()
        hora_v = s.get("hora_vento_max_hoje") or s.get("ultima_leitura") or ""
        hora_r = s.get("hora_rajada_max_hoje") or s.get("hora_vento_max_hoje") or s.get("ultima_leitura") or ""

        rec = {
            "codigo": codigo,
            "nome": nome,
            "vento": vento_eff,
            "rajada": rajada_eff,
            "hora_vento": hora_v,
            "hora_rajada": hora_r,
            "peak": max(vento_eff, rajada_eff),
        }
        active_stations.append(rec)

        if vento_eff >= min_threshold_kmh:
            if best_vento is None or vento_eff > best_vento["vento"] or (
                vento_eff == best_vento["vento"] and rajada_eff > best_vento["rajada"]
            ):
                best_vento = rec
        if rajada_eff >= min_threshold_kmh:
            if best_rajada is None or rajada_eff > best_rajada["rajada"] or (
                rajada_eff == best_rajada["rajada"] and vento_eff > best_rajada["vento"]
            ):
                best_rajada = rec

    # Fallback em wind_rose.json se necessário
    if best_vento is None and best_rajada is None and wind_rose_data:
        wr_stations = wind_rose_data.get("estacoes") or (wind_rose_data.get("rede") or {}).get("estacoes") or []
        for st in wr_stations:
            raw_vals = [
                st.get("vento_max_hoje_kmh"),
                st.get("vento_atual_kmh"),
                st.get("vel_max_kmh"),
                st.get("vel_media_kmh"),
                st.get("rajada_max_hoje_kmh"),
                st.get("rajada_atual_kmh"),
                st.get("rajada_max_kmh"),
            ]
            if all(v is None for v in raw_vals):
                continue
            v_val = float(
                st.get("vento_max_hoje_kmh")
                or st.get("vento_atual_kmh")
                or st.get("vel_max_kmh")
                or st.get("vel_media_kmh")
                or 0
            )
            r_val = float(
                st.get("rajada_max_hoje_kmh")
                or st.get("rajada_atual_kmh")
                or st.get("rajada_max_kmh")
                or v_val
            )
            rec = {
                "codigo": str(st.get("codigo") or "").strip(),
                "nome": str(st.get("nome") or "Rede Municipal").strip(),
                "vento": v_val,
                "rajada": r_val,
                "hora_vento": "",
                "hora_rajada": "",
                "peak": max(v_val, r_val),
            }
            if v_val >= min_threshold_kmh and (best_vento is None or v_val > best_vento["vento"]):
                best_vento = rec
            if r_val >= min_threshold_kmh and (best_rajada is None or r_val > best_rajada["rajada"]):
                best_rajada = rec

    if best_vento is None and best_rajada is None:
        return None, None
    if best_vento is None:
        best_vento = best_rajada
    if best_rajada is None:
        best_rajada = best_vento

    peak_global = max(best_vento["vento"], best_rajada["rajada"])
    is_forte = peak_global >= 40.0
    banner_l2 = "VENTOS FORTES" if is_forte else "VENTOS DO DIA"

    # Banner 3x crisp no estilo STORIES/VENTO.png
    banner_html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
/*ZOOM_RULE*/
* {{ margin:0; padding:0; box-sizing:border-box; }}
body {{ width: 880px; height: 150px; background: #283964; font-family: 'DejaVu Sans', Arial, sans-serif; overflow:hidden; }}
.wrap {{ display:flex; align-items:center; gap:20px; height:150px; padding:10px 8px; }}
.bar {{ width: 14px; height: 112px; border-radius: 7px; background: linear-gradient(180deg, #00D2FF 0%, #26D0CE 100%); flex-shrink:0; }}
.txt {{ display:flex; flex-direction:column; gap:6px; }}
.l1 {{ font-size: 32px; font-weight: 800; color: #F8FAFC; letter-spacing: 0.6px; line-height: 1.05; }}
.l2 {{ font-size: 56px; font-weight: 900; color: #3AD6DA; letter-spacing: 0.8px; line-height: 1.0; }}
</style></head>
<body><div class="wrap"><div class="bar"></div><div class="txt"><div class="l1">REGISTRO DE</div><div class="l2">{banner_l2}</div></div></div></body></html>"""
    banner_png = OUTPUT_DIR / "_vento_banner_3x.png"
    _render_html_at_scale3(banner_html, 880, 150, banner_png, tag="vento_banner")

    im = _build_story_blue_custom_footer(blue_tpl_path, footer_line1="Fonte: Estações Meteorológicas do Município")
    ban = Image.open(banner_png).convert("RGB").resize((2640, 450), Image.Resampling.LANCZOS)
    im.paste(ban, (335, 1600))

    draw = ImageDraw.Draw(im)
    now_brt_dt = datetime.now(timezone.utc) - timedelta(hours=3)
    date_header = f"{now_brt_dt.strftime('%d/%m/%Y')} · Atualizado às {now_brt_dt.strftime('%H:%M')} BRT"

    f_date = ImageFont.truetype(FONT_REG, 82)
    f_lbl = ImageFont.truetype(FONT_SANS_BOLD, 92)
    f_val = ImageFont.truetype(FONT_BOLD, 210)
    f_st = ImageFont.truetype(FONT_REG, 118)
    f_sub = ImageFont.truetype(FONT_REG, 82)
    f_big = ImageFont.truetype(FONT_REG, 178)

    x_left, x_right = 385, 3020
    max_w = x_right - x_left
    CYAN_ACCENT = (58, 214, 218)
    MUTED_ICE = (203, 213, 225)
    DIV_LINE = (82, 108, 156)

    # Data logo abaixo do banner
    bb_d = f_date.getbbox(date_header)
    draw.text((x_left - bb_d[0], 2130 - bb_d[1]), date_header, font=f_date, fill=MUTED_ICE)

    st_v_label = f"{best_vento['codigo']} - {best_vento['nome']}" if best_vento["codigo"] else best_vento["nome"]
    st_r_label = f"{best_rajada['codigo']} - {best_rajada['nome']}" if best_rajada["codigo"] else best_rajada["nome"]
    same_station = (best_vento["codigo"] and best_vento["codigo"] == best_rajada["codigo"]) or (st_v_label == st_r_label)

    hv_txt = _fmt_hora_vento(best_vento["hora_vento"])
    hr_txt = _fmt_hora_vento(best_rajada["hora_rajada"])

    if same_station:
        cur_y = 2470
        for ln in _wrap_text_lines(st_r_label, f_big, max_w, max_lines=2):
            bb = f_big.getbbox(ln)
            draw.text((x_left - bb[0], cur_y - bb[1]), ln, font=f_big, fill=WHITE)
            cur_y += int(178 * 1.32)

        cur_y += 140
        v_str = f"Maior Vento: {_fmt_num_pt(best_vento['vento'], 1)} km/h"
        bb = f_big.getbbox(v_str)
        draw.text((x_left - bb[0], cur_y - bb[1]), v_str, font=f_big, fill=WHITE)
        if hv_txt:
            bb_h = f_sub.getbbox(f"Pico observado hoje {hv_txt}")
            draw.text((x_left - bb_h[0], cur_y + 235 - bb_h[1]), f"Pico observado hoje {hv_txt}", font=f_sub, fill=MUTED_ICE)
            cur_y += 120
        cur_y += int(178 * 1.32) + 120

        r_str = f"Maior Rajada: {_fmt_num_pt(best_rajada['rajada'], 1)} km/h"
        bb = f_big.getbbox(r_str)
        draw.text((x_left - bb[0], cur_y - bb[1]), r_str, font=f_big, fill=ORANGE)
        if hr_txt:
            bb_h = f_sub.getbbox(f"Pico observado hoje {hr_txt}")
            draw.text((x_left - bb_h[0], cur_y + 235 - bb_h[1]), f"Pico observado hoje {hr_txt}", font=f_sub, fill=MUTED_ICE)
    else:
        # Bloco 1: MAIOR VENTO
        cur_y = 2440
        lbl1 = "MAIOR VENTO SUSTENTADO"
        bb = f_lbl.getbbox(lbl1)
        draw.text((x_left - bb[0], cur_y - bb[1]), lbl1, font=f_lbl, fill=CYAN_ACCENT)
        cur_y += 135

        v_val_str = f"{_fmt_num_pt(best_vento['vento'], 1)} km/h"
        bb = f_val.getbbox(v_val_str)
        draw.text((x_left - bb[0], cur_y - bb[1]), v_val_str, font=f_val, fill=WHITE)
        cur_y += 265

        for ln in _wrap_text_lines(st_v_label, f_st, max_w, max_lines=2):
            bb = f_st.getbbox(ln)
            draw.text((x_left - bb[0], cur_y - bb[1]), ln, font=f_st, fill=WHITE)
            cur_y += int(118 * 1.32)

        if hv_txt:
            sub1 = f"Registrado hoje {hv_txt}"
            bb = f_sub.getbbox(sub1)
            draw.text((x_left - bb[0], cur_y + 18 - bb[1]), sub1, font=f_sub, fill=MUTED_ICE)
            cur_y += 125

        # Divisor sutil entre Maior Vento e Maior Rajada
        cur_y += 110
        draw.line([(x_left, cur_y), (x_right, cur_y)], fill=DIV_LINE, width=4)
        cur_y += 150

        # Bloco 2: MAIOR RAJADA
        lbl2 = "MAIOR RAJADA DE VENTO"
        bb = f_lbl.getbbox(lbl2)
        draw.text((x_left - bb[0], cur_y - bb[1]), lbl2, font=f_lbl, fill=ORANGE)
        cur_y += 135

        r_val_str = f"{_fmt_num_pt(best_rajada['rajada'], 1)} km/h"
        bb = f_val.getbbox(r_val_str)
        draw.text((x_left - bb[0], cur_y - bb[1]), r_val_str, font=f_val, fill=ORANGE)
        cur_y += 265

        for ln in _wrap_text_lines(st_r_label, f_st, max_w, max_lines=2):
            bb = f_st.getbbox(ln)
            draw.text((x_left - bb[0], cur_y - bb[1]), ln, font=f_st, fill=WHITE)
            cur_y += int(118 * 1.32)

        if hr_txt:
            sub2 = f"Registrada hoje {hr_txt}"
            bb = f_sub.getbbox(sub2)
            draw.text((x_left - bb[0], cur_y + 18 - bb[1]), sub2, font=f_sub, fill=MUTED_ICE)

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    now_br = now_brt_dt.strftime("%d_%m_%Y")
    out_path = out_dir / "vento_forte_story.png"
    im.save(out_path, format="PNG", optimize=False)

    if same_station:
        resumo_txt = (
            f"Maior registro de vento do dia em {st_r_label}: maior vento de {_fmt_num_pt(best_vento['vento'], 1)} km/h "
            f"e maior rajada de {_fmt_num_pt(best_rajada['rajada'], 1)} km/h."
        )
        card_title = f"Registro de {'Ventos Fortes' if is_forte else 'Ventos'} — {st_r_label}"
        card_sub = f"Maior vento: {_fmt_num_pt(best_vento['vento'], 1)} km/h · Maior rajada: {_fmt_num_pt(best_rajada['rajada'], 1)} km/h · Stories 6K"
    else:
        resumo_txt = (
            f"Maiores registros de vento hoje na rede: maior vento de {_fmt_num_pt(best_vento['vento'], 1)} km/h "
            f"({st_v_label}{(' ' + hv_txt) if hv_txt else ''}) e maior rajada de {_fmt_num_pt(best_rajada['rajada'], 1)} km/h "
            f"({st_r_label}{(' ' + hr_txt) if hr_txt else ''})."
        )
        card_title = f"Registro de {'Ventos Fortes' if is_forte else 'Ventos do Dia'} — Rede Municipal"
        card_sub = (
            f"Maior vento: {_fmt_num_pt(best_vento['vento'], 1)} km/h ({best_vento['codigo']}) · "
            f"Maior rajada: {_fmt_num_pt(best_rajada['rajada'], 1)} km/h ({best_rajada['codigo']}) · Stories 6K"
        )

    dl_name = f"{'VENTOS_FORTES' if is_forte else 'VENTOS'}_{now_br}.png"

    return out_path, {
        "id": "vento_forte",
        "categoria": "vento",
        "grupo": "diario_06_18",
        "formato": "story",
        "titulo": card_title,
        "subtitulo": card_sub,
        "fonte": "Estações Meteorológicas do Município",
        "download_filename": dl_name,
        "largura": STORY_W,
        "altura": STORY_H,
        "texto_resumo": resumo_txt,
    }

# ==============================================================================
# 3. CARTA SINÓTICA 01 + DETALHAMENTO — STORIES 6K
# ==============================================================================
def _ensure_carta_analysis(carta_meta, img_path):
    analise = carta_meta.get("analise") or {}
    if not analise or "erro" in analise or int(analise.get("versao_analise") or 0) < 2:
        try:
            import marinha_service as ms
            if Path(img_path).exists():
                analise = ms._analyze_carta_sinotica_png(Path(img_path))
        except Exception:
            pass
    return analise


def _build_inmet_detalhamento_paragraphs(analise, dt_lbl, hh, marinha_data, orla_data):
    """Constrói 5 parágrafos estruturados no modelo DETALHAMENTO a partir da análise oficial do INMET."""
    resp = str(analise.get("responsavel") or "").strip()
    resp_s = f" (análise de {resp})" if resp else ""
    frente_delta = bool(analise.get("frente_fria_na_area_delta"))
    cavado_rj = bool(analise.get("cavado_litoral_rj"))
    frente_se = bool(analise.get("frente_fria_no_sudeste"))
    frente_km = analise.get("frente_fria_dist_rj_km")
    asas = analise.get("asas_info") or {}
    bch = analise.get("bch_info") or {}
    alta_in = analise.get("alta_inibidora") or {}
    cyc_list = list(analise.get("ciclones_frontais") or [])
    cav_int = list(analise.get("cavados_interior_texto") or [])
    zcit_on = bool(analise.get("zcit_ativa"))
    zcit_faixa = str(analise.get("zcit_faixa") or "03°N a 07°N sobre o Atlântico").strip()

    if frente_delta:
        para1 = (
            f"Na carta sinótica oficial do INMET de **{dt_lbl}, {hh}Z**{resp_s}, o sistema que comanda o tempo em Rio das Ostras e na Área Delta "
            "é uma @@frente fria sobre o litoral do Rio de Janeiro@@, conectada a uma baixa pressão frontal sobre o Atlântico Sul."
        )
        para2 = (
            "A atuação frontal quebra o bloqueio atmosférico, aumenta a nebulosidade e organiza **pancadas de chuva e trovoadas**, "
            "com queda gradual das temperaturas. No mar, os ventos giram para o quadrante **S/SE**, moderados a fortes, deixando o "
            "**mar mais agitado** e reduzindo temporariamente a ressurgência costeira."
        )
    elif cavado_rj:
        extra_sul = f", enquanto a frente fria mais ativa atua ao sul (~{int(round(frente_km))} km)." if frente_km else "."
        para1 = (
            f"Na carta sinótica oficial do INMET de **{dt_lbl}, {hh}Z**{resp_s}, o litoral entre o Sul e @@Rio de Janeiro e Espírito Santo "
            f"sofre influência de um cavado invertido sobre o Atlântico@@{extra_sul}"
        )
        para2 = (
            "Esse cavado costeiro favorece o levantamento do ar e a formação de nuvens carregadas, mantendo o tempo abafado com "
            "chance de **pancadas isoladas de chuva e trovoadas entre a tarde e a noite**. No mar, os ventos sopram de **NE/E**, "
            "fracos a moderados, com mar calmo a moderado na orla."
        )
    elif frente_se:
        km_s = f" (~{int(round(frente_km))} km)" if frente_km else ""
        para1 = (
            f"Na carta sinótica oficial do INMET de **{dt_lbl}, {hh}Z**{resp_s}, o destaque sinótico é a "
            f"@@aproximação de uma frente fria pelo Sudeste@@{km_s}, já modulando o escoamento pré-frontal sobre o litoral fluminense."
        )
        para2 = (
            "Esse padrão favorece ventos pré-frontais de **N/NW**, elevando calor e abafamento antes da virada do tempo, com **aumento de nuvens** "
            "e risco de pancadas isoladas entre tarde e noite. No mar, o escoamento ainda predomina de NE/N antes do giro para sul."
        )
    else:
        asas_p = f" ({asas['hpa']} hPa)" if asas.get("hpa") else ""
        asas_c = f" centrada em {asas['coord']}" if asas.get("coord") else " sobre o Atlântico Sul"
        para1 = (
            f"Na carta sinótica oficial do INMET de **{dt_lbl}, {hh}Z**{resp_s}, o sistema que comanda o tempo em Rio das Ostras é a "
            f"@@Alta Subtropical do Atlântico Sul{asas_p}@@,{asas_c}."
        )
        para2 = (
            "A subsidência da alta pressão inibe nuvens de chuva organizadas, mantendo **céu claro a parcialmente nublado, calor e brisa marítima à tarde**. "
            "No mar, predomina vento de **NE/E, fraco a moderado**, com mar calmo a moderado e condição favorável à ressurgência."
        )

    p3_parts = []
    if asas.get("coord") or asas.get("hpa"):
        ah = f" ({asas['hpa']} hPa)" if asas.get("hpa") else ""
        ac = f" em torno de {asas['coord']}" if asas.get("coord") else ""
        p3_parts.append(f"No Atlântico Sul, a **ASAS{ah}** posiciona-se{ac}")
    if alta_in.get("hpa"):
        p3_parts.append(f"uma alta secundária ({alta_in['hpa']} hPa em {alta_in.get('coord') or 'MG/BA'}) inibe nuvens entre MG, sul da BA e norte do ES")
    if cav_int:
        p3_parts.append("cavados invertidos atuam entre o interior do Sudeste/Centro-Oeste/Nordeste concentrando calor e umidade")
    p3_head = "; ".join(p3_parts) + "." if p3_parts else "Ao redor do país, áreas de alta pressão no oceano contrastam com cavados sobre o continente aquecido."
    if zcit_on:
        p3_head += f" Mais ao norte, a **ZCIT** atua entre {zcit_faixa}, sem impacto direto no Rio de Janeiro."
    para3 = p3_head

    bch_hpa = f", {bch['hpa']} hPa" if bch.get("hpa") else ""
    bch_c = f" centrada em {bch['coord']}" if bch.get("coord") else " sobre o interior sul-americano"
    para4 = (
        f"No continente, a **Baixa do Chaco (BCH{bch_hpa})**{bch_c} conecta-se a áreas de cavado pelo oeste da América do Sul, "
        "reforçando a convergência de ar quente e úmido do Norte/Centro-Oeste para o Centro-Sul e sustentando o aquecimento pré-frontal no Sudeste."
    )

    cyc0 = cyc_list[0] if cyc_list else None
    if cyc0 and cyc0.get("coord"):
        hpa_c = f", {cyc0['hpa']} hPa" if cyc0.get("hpa") else ""
        km_c = f", a ~{int(round(cyc0['dist_rj_km']))} km de Rio das Ostras" if cyc0.get("dist_rj_km") else ""
        swell_intro = (
            f"Mais ao sul, o sistema frontal com ciclone no Atlântico ({cyc0['coord']}{hpa_c}{km_c}) segue afastado "
            "e não atinge diretamente a cidade agora, mas o **swell (ondulação de S/SE)** gerado por ele pode chegar à costa em 2 a 4 dias."
        )
    elif frente_km and frente_km > 700:
        swell_intro = (
            f"Os sistemas frontais e ciclones do Atlântico Sul estão afastados (~{int(round(frente_km))} km) e não afetam diretamente a cidade agora, "
            "podendo gerar **swell (ondulação de S/SE)** para a costa entre 2 e 4 dias."
        )
    else:
        swell_intro = (
            "Sobre o Atlântico Sul em médias e altas latitudes, ciclones oceânicos seguem gerando **swell (ondulação de S/SE)** "
            "com possível reflexo em séries mais espaçadas na costa entre 2 e 4 dias."
        )
    try:
        dt_chart = datetime.strptime(dt_lbl, "%d/%m/%Y").date() if "/" in dt_lbl else None
    except Exception:
        dt_chart = None
    is_recent = bool(dt_chart and abs(((datetime.now(timezone.utc) - timedelta(hours=3)).date() - dt_chart).days) <= 1)
    if is_recent and (marinha_data or {}).get("aviso_ativo"):
        mar_ond = (orla_data or {}).get("mar_ondas") or "ondas elevadas"
        swell_intro += f" Há aviso vigente da Marinha ({(marinha_data or {}).get('tipo') or 'Mau Tempo'}) na Área Delta ({mar_ond})."
    elif is_recent:
        swell_intro += " No momento, não há avisos de mau tempo da Marinha vigentes para a Área Delta."
    para5 = swell_intro
    return [para1, para2, para3, para4, para5]


def generate_carta_sinotica_cards(white_tpl_path, marinha_data, boletim_meta, orla_data, out_dir):
    cartas = list((marinha_data or {}).get("cartas_sinoticas") or [])
    if not cartas:
        return [], []
    c0 = cartas[0]
    img_rel = c0.get("imagem_local") or "img/marinha/carta_sinotica_1.png"
    carta_img_path = BASE_DIR / img_rel
    if not carta_img_path.exists():
        try:
            site_img_url = f"https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/{str(img_rel).lstrip('/')}"
            req_c = urllib.request.Request(site_img_url, headers={"User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache"})
            with urllib.request.urlopen(req_c, context=g6k.SSL_CTX, timeout=15) as rc:
                raw_img = rc.read()
            if len(raw_img) >= 50000:
                carta_img_path.parent.mkdir(parents=True, exist_ok=True)
                carta_img_path.write_bytes(raw_img)
        except Exception:
            pass
    if not carta_img_path.exists():
        return [], []

    data_carta = str(c0.get("data_carta") or "")
    hora_utc = str(c0.get("hora_utc") or "00 UTC")
    hh = hora_utc.split()[0].zfill(2)
    iso_part = ""
    if "/" in data_carta:
        dd, mm, yyyy = data_carta.split("/")
        iso_part = f"{yyyy}-{mm}-{dd}"
    else:
        iso_part = data_carta

    is_inmet = str(c0.get("fonte") or (c0.get("analise") or {}).get("fonte_carta") or "").upper().startswith("INMET") or str(c0.get("arquivo") or "").startswith("INMET_")
    fonte_tag = "INMET" if is_inmet else "CHM"
    fonte_label = "INMET (Análise Sinótica Oficial)" if is_inmet else "CHM (Marinha do Brasil)"
    header_label = f"Carta Sinótica {fonte_tag} - {hh}HMG {iso_part}".strip()
    safe_date = (data_carta or datetime.now(timezone(timedelta(hours=-3))).strftime("%d/%m/%Y")).replace("/", "_")

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    res_marinha = (marinha_data or {}).get("cartas_sinoticas_resumo") or {}
    is_cf_blocked = bool(res_marinha.get("portal_bloqueado_cloudflare"))
    is_stale_chart = bool(res_marinha.get("desatualizada"))
    emit_raw = c0.get("emitida_em_utc") or res_marinha.get("carta_atual_emitida_utc")
    if emit_raw and not is_stale_chart:
        try:
            emit_dt = datetime.fromisoformat(str(emit_raw).replace("Z", "+00:00"))
            is_stale_chart = ((datetime.now(timezone.utc) - emit_dt).total_seconds() > 20 * 3600)
        except Exception:
            pass
    if is_stale_chart:
        slide1_sub = (
            f"⚠ Última em cache ({data_carta} {hh}HMG) · Coleta automática 00HMG/12HMG bloqueada no portal CHM (Cloudflare)"
            if is_cf_blocked
            else f"⚠ Última em cache ({data_carta} {hh}HMG) · Aguardando atualização CHM"
        )
        slide2_sub = (
            f"⚠ Análise da última carta em cache ({data_carta} {hh}HMG) · Portal CHM bloqueado (Cloudflare)"
            if is_cf_blocked
            else f"⚠ Análise da carta em cache ({data_carta} {hh}HMG) · Aguardando atualização CHM"
        )
    else:
        slide1_sub = (
            "Carta Sinótica oficial do INMET (AnaliseSituacaoAtual) · Slide 1/2 (6K)"
            if is_inmet
            else "Carta Sinótica oficial da Marinha (CHM) · Slide 1/2 (6K)"
        )
        slide2_sub = (
            "Análise sinótica oficial do INMET e reflexo na costa · Slide 2/2 (6K)"
            if is_inmet
            else "Leitura sinótica dos sistemas e reflexo na costa · Slide 2/2 (6K)"
        )
    cards_out = []

    chm_block = (marinha_data or {}).get("cartas_sinoticas_chm") or {}
    chm_atual = chm_block.get("carta_atual") or {}
    chm_rel = chm_atual.get("caminho_local") or "img/marinha/chm/carta_chm_atual.png"
    chm_img_path = BASE_DIR / chm_rel
    has_chm_img = chm_img_path.exists()
    total_slides = 3 if has_chm_img else 2

    # CARD 1: CARTA SINÓTICA INMET (imagem oficial INMET em 6K)
    im1 = _build_story_white_blank_template(white_tpl_path, with_footer=False)
    d1 = ImageDraw.Draw(im1)
    f_title = ImageFont.truetype(FONT_BOLD, 102)
    f_sub_hdr = ImageFont.truetype(FONT_REG, 72)
    inmet_hdr = "CARTA SINÓTICA · INMET" if is_inmet else header_label
    inmet_sub_line = f"{data_carta or iso_part} · {hh}HMG ({hh} UTC)"
    _draw_centered_multiline(d1, STORY_W, 1285, [inmet_hdr], f_title, BLUE)
    _draw_centered_multiline(d1, STORY_W, 1410, [inmet_sub_line], f_sub_hdr, ORANGE)

    im_chart = Image.open(carta_img_path).convert("RGB")
    box_w, box_h = 2860, 3840
    ratio = min(box_w / im_chart.width, box_h / im_chart.height)
    nw, nh = int(round(im_chart.width * ratio)), int(round(im_chart.height * ratio))
    im_chart_r = im_chart.resize((nw, nh), Image.Resampling.LANCZOS).filter(
        ImageFilter.UnsharpMask(radius=1.0, percent=105, threshold=2)
    )
    im1.paste(im_chart_r, ((STORY_W - nw) // 2, 1540 + (box_h - nh) // 2))
    _draw_prognostico_footer(
        d1,
        STORY_W,
        5430,
        5545,
        f"Fonte: INMET — AnaliseSituacaoAtual · {data_carta or iso_part} {hh} UTC" if is_inmet else f"Fonte: {fonte_label}",
        BLUE,
        fs_src=56,
        fs_cta=76,
    )

    p1 = out_dir / "carta_sinotica_01.png"
    im1.save(p1, format="PNG", optimize=False)
    cards_out.append(
        (
            p1,
            {
                "id": "carta_sinotica_01",
                "categoria": "carta_sinotica",
                "grupo": "diario_06_18",
                "formato": "story",
                "titulo": f"Carta Sinótica INMET — {data_carta or iso_part} ({hh} UTC)",
                "subtitulo": f"Carta Sinótica oficial do INMET (AnaliseSituacaoAtual) · Slide 1/{total_slides} (6K)",
                "fonte": fonte_label,
                "download_filename": f"CARTA_SINOTICA_INMET_{safe_date}.png",
                "largura": STORY_W,
                "altura": STORY_H,
                "texto_resumo": f"Carta Sinótica INMET ({inmet_sub_line}) — Análise sinótica de superfície oficial do INMET.",
            },
        )
    )

    # CARD 2: CARTA SINÓTICA MARINHA DO BRASIL / CHM (METAREA V em 6K)
    if has_chm_img:
        chm_data = str(chm_atual.get("data_carta") or data_carta or iso_part)
        chm_hh = str(chm_atual.get("hora_utc") or "12 UTC").replace(" UTC", "").strip()
        chm_rot = str(chm_atual.get("horario_rotulo") or f"{chm_data} {chm_hh} UTC")
        chm_sub_line = f"{chm_data} · {chm_hh}HMG ({chm_hh} UTC)"
        chm_stale = bool(chm_block.get("desatualizada") or chm_atual.get("desatualizada"))
        chm_safe_date = chm_data.replace("/", "_") if "/" in chm_data else safe_date

        im_chm_card = _build_story_white_blank_template(white_tpl_path, with_footer=False)
        d_chm = ImageDraw.Draw(im_chm_card)
        _draw_centered_multiline(d_chm, STORY_W, 1285, ["CARTA SINÓTICA · MARINHA (CHM)"], f_title, BLUE)
        _draw_centered_multiline(
            d_chm,
            STORY_W,
            1410,
            [f"{chm_sub_line}{' · Cache' if chm_stale else ''}"],
            f_sub_hdr,
            ORANGE,
        )

        im_chm_src = Image.open(chm_img_path).convert("RGB")
        r_chm = min(box_w / im_chm_src.width, box_h / im_chm_src.height)
        nw_c, nh_c = int(round(im_chm_src.width * r_chm)), int(round(im_chm_src.height * r_chm))
        im_chm_r = im_chm_src.resize((nw_c, nh_c), Image.Resampling.LANCZOS).filter(
            ImageFilter.UnsharpMask(radius=1.0, percent=105, threshold=2)
        )
        im_chm_card.paste(im_chm_r, ((STORY_W - nw_c) // 2, 1540 + (box_h - nh_c) // 2))
        _draw_prognostico_footer(
            d_chm,
            STORY_W,
            5430,
            5545,
            f"Fonte: Marinha do Brasil — CHM / METAREA V · {chm_data} {chm_hh} UTC",
            BLUE,
            fs_src=56,
            fs_cta=76,
        )

        p_chm = out_dir / "carta_sinotica_chm_01.png"
        im_chm_card.save(p_chm, format="PNG", optimize=False)
        cards_out.append(
            (
                p_chm,
                {
                    "id": "carta_sinotica_chm_01",
                    "categoria": "carta_sinotica",
                    "grupo": "diario_06_18",
                    "formato": "story",
                    "titulo": f"Carta Sinótica Marinha (CHM) — {chm_data} ({chm_hh} UTC)",
                    "subtitulo": (
                        f"⚠ Última carta CHM em cache ({chm_rot}) · Slide 2/{total_slides} (6K)"
                        if chm_stale
                        else f"Carta Sinótica oficial da Marinha do Brasil (CHM / METAREA V) · Slide 2/{total_slides} (6K)"
                    ),
                    "fonte": "Marinha do Brasil — CHM (METAREA V)",
                    "download_filename": f"CARTA_SINOTICA_MARINHA_CHM_{chm_safe_date}.png",
                    "largura": STORY_W,
                    "altura": STORY_H,
                    "texto_resumo": f"Carta Sinótica da Marinha do Brasil / CHM ({chm_sub_line}) — Análise de pressão ao nível do mar na METAREA V.",
                },
            )
        )

    # CARD 2: CARTA SINÓTICA DETALHAMENTO — análise integral da própria carta (no estilo CARTA SINÓTICA DETALHAMENTO.png)
    analise = _ensure_carta_analysis(c0, carta_img_path)
    altas = list(analise.get("altas") or [])
    baixas = list(analise.get("baixas") or [])
    alta_dom = analise.get("alta_dominante")
    cont_lows = sorted(analise.get("baixa_continental_hpa") or [])
    cyc_front = list(analise.get("ciclones_frontais") or [])
    cyc_sul = list(analise.get("ciclones_sul_profundos") or [])
    zcit_on = bool(analise.get("zcit_ativa"))
    frente_delta = bool(analise.get("frente_fria_na_area_delta"))
    frente_se = bool(analise.get("frente_fria_no_sudeste"))
    frente_km = analise.get("frente_fria_dist_rj_km")
    frente_lat = analise.get("frente_fria_alcance_lat")
    dt_lbl = data_carta or iso_part

    def _fmt_hpa_range(vals):
        vals = sorted({int(v) for v in vals if v})
        if not vals:
            return "1000 a 1004 hPa"
        if len(vals) == 1:
            return f"{vals[0]} hPa"
        return f"{vals[0]} a {vals[-1]} hPa"

    def _describe_high(a_obj):
        if not a_obj:
            return ("Alta Subtropical do Atlântico Sul", "no oceano a sudeste da costa")
        hpa_s = f" ({a_obj['hpa']} hPa)" if a_obj.get("hpa") else ""
        lat_a = float(a_obj["lat"]) if a_obj.get("lat") is not None else -30.0; lon_a = float(a_obj["lon"]) if a_obj.get("lon") is not None else -35.0
        if lat_a <= -30.0 and lon_a <= -38.0:
            pos_s = "no oceano ao largo da costa Sul"
        elif lon_a >= -25.0:
            pos_s = "mais afastada a leste sobre o Atlântico Sul"
        else:
            pos_s = "no oceano a sudeste da costa"
        return f"Alta Subtropical do Atlântico Sul{hpa_s}", pos_s

    # Parágrafo 1: sistema sinótico dominante NA CARTA (data_carta, hhZ)
    if frente_delta:
        cyc0 = cyc_front[0] if cyc_front else None
        cyc_s = f" ligada a um ciclone extratropical em alto-mar ({cyc0['hpa']} hPa)" if cyc0 else " conectada a um sistema de baixa pressão em alto-mar"
        para1 = (
            f"Na carta de **{dt_lbl}, {hh}Z**, o sistema que comanda o tempo em Rio das Ostras é uma "
            f"@@frente fria sobre o litoral do Rio de Janeiro@@,{cyc_s} sobre o Atlântico Sul."
        )
        # Parágrafo 2: reflexo em tempo, vento e ressurgência para frente no RJ
        para2 = (
            "O avanço desse sistema frontal quebra o bloqueio seco, aumenta a nebulosidade e organiza "
            "**pancadas de chuva e trovoadas**, com queda gradual das temperaturas. No mar, os ventos giram "
            "para o quadrante **S/SE**, moderados a fortes na retaguarda da frente, deixando o **mar mais "
            "agitado** e desativando temporariamente a ressurgência costeira."
        )
    elif frente_se:
        cyc0 = cyc_front[0] if cyc_front else None
        cyc_s = f" associada a baixa de {cyc0['hpa']} hPa no oceano" if cyc0 else ""
        km_s = f" a cerca de {int(round(frente_km))} km" if frente_km else ""
        para1 = (
            f"Na carta de **{dt_lbl}, {hh}Z**, o destaque sinótico é a "
            f"@@aproximação de uma frente fria pelo Sul/Sudeste@@{km_s},{cyc_s}, enquanto a circulação pré-frontal "
            "já modula os ventos sobre o litoral fluminense."
        )
        para2 = (
            "Esse padrão favorece escoamento pré-frontal do quadrante **N/NW**, elevando as temperaturas "
            "e o abafamento antes da virada do tempo, com **aumento progressivo de nuvens** e risco de "
            "pancadas isoladas com trovoadas entre a tarde e a noite. No mar, os ventos ainda sopram de NE/N "
            "antes de girar para sul na chegada frontal."
        )
    else:
        asas_lbl, asas_pos = _describe_high(alta_dom) if alta_dom else ("Alta Subtropical do Atlântico Sul", "no oceano a sudeste da costa")
        para1 = (
            f"Na carta de **{dt_lbl}, {hh}Z**, o sistema que comanda o tempo em Rio das Ostras é a "
            f"@@{asas_lbl}@@, posicionada {asas_pos}."
        )
        para2 = (
            "O ar descendente da alta pressão inibe a formação de nuvens carregadas, deixando a cidade com "
            "**céu claro a parcialmente nublado, calor e brisa à tarde**. No mar, o vento é de **NE/E, fraco a "
            "moderado**, com mar calmo a moderado, padrão que favorece a ressurgência em Cabo Frio e na "
            "costa, com água mais fria."
        )

    # Parágrafo 3: demais sistemas presentes NA CARTA (Altas A pós-frontal/ASAS, baixas/instabilidade interior, ZCIT)
    other_highs = sorted(
        [a for a in altas if a.get("lat") is not None and -44.0 <= float(a["lat"]) <= -12.0 and a.get("hpa")],
        key=lambda x: float(x["lon"]) if x.get("lon") is not None else 0.0,
    )
    highs_notes = []
    if frente_delta or frente_se:
        if other_highs:
            if len(other_highs) == 1:
                highs_notes.append(
                    f"O centro de alta pressão ({other_highs[0]['hpa']} hPa) no Atlântico Sul e na retaguarda pós-frontal "
                    "regula o gradiente de pressão e impulsiona o transporte de umidade marítima em direção à costa."
                )
            else:
                h_desc = " e ".join(f"{a['hpa']} hPa" for a in other_highs[:2])
                highs_notes.append(
                    f"Os centros de alta pressão ({h_desc}) no Atlântico Sul e na retaguarda pós-frontal "
                    "regulam o gradiente de pressão e impulsionam o transporte de umidade marítima em direção à costa."
                )
    else:
        interior_lows = [b for b in baixas if b.get("lat") is not None and b.get("lon") is not None and -26.0 <= float(b["lat"]) <= -4.0 and -66.0 <= float(b["lon"]) <= -45.0 and b.get("hpa")]
        if interior_lows:
            il_rng = _fmt_hpa_range([b["hpa"] for b in interior_lows])
            highs_notes.append(
                f"Áreas de baixa pressão e cavados no interior do país ({il_rng}) concentram calor e umidade, "
                "podendo gerar **pancadas isoladas com trovoadas à tarde e à noite** que eventualmente alcançam a região de forma pontual."
            )
    if zcit_on:
        highs_notes.append(
            "Ao norte da METAREA V, a ZCIT segue ativa organizando instabilidades tropicais próximo à faixa equatorial, sem impacto direto no Rio de Janeiro."
        )
    para3 = " ".join(highs_notes).strip() or (
        "Ao redor da METAREA V, sistemas de pressão secundários mantêm o contraste entre o continente aquecido e a circulação marítima."
    )

    # Parágrafo 4: baixa térmica continental e gradiente pré-frontal
    cont_rng = _fmt_hpa_range(cont_lows)
    if frente_delta:
        para4 = (
            f"A baixa térmica no interior sul-americano e norte da Argentina ({cont_rng}) reforça a "
            "convergência de ar quente e úmido adiante da frente, sustentando nuvens de desenvolvimento vertical "
            "antes da entrada mais firme do ar pós-frontal."
        )
    else:
        para4 = (
            f"A baixa térmica no norte da Argentina, Paraguai e interior continental ({cont_rng}) reforça "
            "o escoamento de nordeste/norte e mantém o tempo quente e abafado. Quando uma frente fria volta a se "
            "aproximar pelo Sul, o vento tende a girar para N/NW antes da mudança."
        )

    # Parágrafo 5: ciclones profundos ao sul + swell (2 a 4 dias) + condição da carta/Área Delta
    deep_vals = sorted({int(c["hpa"]) for c in cyc_sul if c.get("hpa")})
    if deep_vals:
        deep_txt = " e ".join(f"{v} hPa" for v in deep_vals[:2])
        swell_intro = (
            f"No extremo Atlântico Sul, ciclones profundos e frentes oceânicas ({deep_txt}) seguem afastados "
            "e não atingem diretamente a cidade agora, mas o **swell (ondulação de S/SE)** gerado por eles pode "
            "chegar em 2 a 4 dias, com ondas maiores e séries mais espaçadas."
        )
    elif frente_km and frente_km > 700:
        swell_intro = (
            f"A frente oceânica e os ciclones do sul estão afastados (~{int(round(frente_km))} km) e não afetam "
            "a cidade agora, mas o **swell (ondulação de S/SE)** gerado por eles pode alcançar a costa em 2 a 4 dias."
        )
    else:
        swell_intro = (
            "Sobre o Atlântico Sul em latitudes mais altas, a pista de ventos dos ciclones oceânicos segue gerando "
            "**swell (ondulação de S/SE)** com reflexo gradual em séries mais espaçadas na costa entre 2 e 4 dias."
        )

    # Só anexa status ao vivo da Área Delta se a carta for de hoje/ontem
    try:
        dt_chart = datetime.strptime(dt_lbl, "%d/%m/%Y").date() if "/" in dt_lbl else None
    except Exception:
        dt_chart = None
    is_recent_chart = bool(dt_chart and abs(((datetime.now(timezone.utc) - timedelta(hours=3)).date() - dt_chart).days) <= 1)
    if is_recent_chart and (marinha_data or {}).get("aviso_ativo"):
        mar_ond = (orla_data or {}).get("mar_ondas") or "ondas elevadas"
        swell_intro += f" Há aviso vigente da Marinha ({(marinha_data or {}).get('tipo') or 'Mau Tempo'}) na Área Delta ({mar_ond})."
    elif is_recent_chart:
        swell_intro += " No momento, não há avisos de mau tempo da Marinha vigentes para a Área Delta."
    para5 = swell_intro

    im2 = _build_story_white_blank_template(white_tpl_path, with_footer=False)
    d2 = ImageDraw.Draw(im2)
    f_t2 = ImageFont.truetype(FONT_BOLD, 96)
    det_hdr_lines = (
        ["CARTA SINÓTICA · INMET E MARINHA", "DETALHAMENTO CONJUNTO"]
        if has_chm_img
        else [header_label, "DETALHAMENTO"]
    )
    _draw_centered_multiline(d2, STORY_W, 1295, det_hdr_lines, f_t2, BLUE, line_mult=1.30)

    paras_det = (
        _build_inmet_detalhamento_paragraphs(analise, dt_lbl, hh, marinha_data, orla_data)
        if is_inmet
        else [para1, para2, para3, para4, para5]
    )
    if has_chm_img:
        chm_an = chm_atual.get("analise") or {}
        comp = (marinha_data or {}).get("comparativo_sinotico_inmet_chm") or {}
        chm_desc = str(chm_an.get("descricao_oficial") or "").strip()
        chm_hh_lbl = str(chm_atual.get("horario_rotulo") or f"{dt_lbl} {hh} UTC")
        comp_txt = str(comp.get("impacto_12_24h") or "").strip()
        if chm_desc:
            chm_short = re.sub(r"\s+", " ", chm_desc)
            if len(chm_short) > 220:
                chm_short = chm_short[:220].rsplit(".", 1)[0] + "."
            p_chm_det = f"@@Na carta da Marinha/CHM ({chm_hh_lbl}):@@ {chm_short}"
            if comp_txt:
                p_chm_det += f" **Comparativo INMET × CHM:** {comp_txt}"
            # Mantém o bloco equilibrado e bem legível (4 a 5 parágrafos)
            paras_det = list(paras_det[:3]) + [p_chm_det] + (list(paras_det[-1:]) if len(paras_det) > 3 else [])

    _draw_rich_paragraphs_block(
        d2,
        paras_det,
        x_left=165,
        x_right=STORY_W - 165,
        avail_top=1620,
        avail_bot=5340,
        base_color=BLUE,
        bold_color=BLUE,
        orange_color=ORANGE,
        fs_range=(112, 74, -2),
        line_mult=1.36,
        para_mult=0.84,
        justify=True,
        center_vertical=True,
    )
    _draw_prognostico_footer(
        d2,
        STORY_W,
        5425,
        5545,
        "Fontes: INMET & Marinha do Brasil (CHM / METAREA V)" if has_chm_img else f"Fonte: {fonte_label}",
        BLUE,
        fs_src=56,
        fs_cta=76,
    )

    p2 = out_dir / "carta_sinotica_detalhamento.png"
    im2.save(p2, format="PNG", optimize=False)
    cards_out.append(
        (
            p2,
            {
                "id": "carta_sinotica_detalhamento",
                "categoria": "carta_sinotica",
                "grupo": "diario_06_18",
                "formato": "story",
                "titulo": (
                    f"Cartas Sinóticas INMET & Marinha (CHM) — Detalhamento"
                    if has_chm_img
                    else f"{header_label} — Detalhamento"
                ),
                "subtitulo": (
                    f"Análise conjunta INMET + Marinha/CHM e reflexo em Rio das Ostras · Slide {total_slides}/{total_slides} (6K)"
                    if has_chm_img
                    else slide2_sub
                ),
                "fonte": "INMET & Marinha do Brasil (CHM / METAREA V)" if has_chm_img else fonte_label,
                "download_filename": f"CARTA_SINOTICA_DETALHAMENTO_{safe_date}.png",
                "largura": STORY_W,
                "altura": STORY_H,
                "texto_resumo": " ".join(x.replace("**", "").replace("@@", "") for x in paras_det),
            },
        )
    )
    return [c[0] for c in cards_out], [c[1] for c in cards_out]


# ==============================================================================
# 4. ATENÇÃO - SENSAÇÃO TÉRMICA — POST 4:5 CONDICIONAL (IC >= 32°C / NC >= 2)
# ==============================================================================
def _get_high_ehf_clause(target_isos):
    """Retorna cláusula curta de saúde (SES-RJ principal; fallback Clima e Saúde / MS) SOMENTE em nível alto (Severo/Extremo) e atualizado."""
    try:
        ehf_p = Path(__file__).resolve().parent.parent / "data/clima_saude_ehf.json"
        if not ehf_p.exists():
            return None
        import json as _json
        ehf_d = _json.loads(ehf_p.read_text(encoding="utf-8"))

        # 1. Prioriza o painel estadual da SES-RJ quando disponível e atualizado
        ses = ehf_d.get("ses_rj") or {}
        if ses.get("disponivel") and not ses.get("desatualizado") and ses.get("status_coleta") == "ok":
            ses_dias = [
                d for d in (ses.get("proximos_dias") or [])
                if d.get("data_iso") in target_isos and int(d.get("severidade_ordem") or 0) >= 2
            ]
            if ses_dias:
                pior_s = max(ses_dias, key=lambda x: (int(x.get("severidade_ordem") or 0), float(x.get("ehf") or 0.0)))
                return (
                    f"**Alerta de Saúde (SES-RJ — Excesso de Calor):** nível estadual "
                    f"@@{pior_s.get('severidade_label', 'Severo')}@@ previsto para {pior_s.get('data_br', '')}, "
                    "refletindo calor acumulado e noites quentes."
                )

        # 2. Conferência / contingência: EHF nacional do Ministério da Saúde
        if ehf_d.get("desatualizado") or ehf_d.get("status_coleta") != "ok":
            return None
        dias = [
            d for d in (ehf_d.get("proximos_dias") or [])
            if d.get("data_iso") in target_isos and int(d.get("severidade_ordem") or 0) >= 2
        ]
        if not dias:
            return None
        pior = max(dias, key=lambda x: (int(x.get("severidade_ordem") or 0), float(x.get("ehf") or 0.0)))
        ehf_val = f"{float(pior.get('ehf') or 0.0):.1f}".replace(".", ",")
        return (
            f"**Alerta de Saúde (Clima e Saúde / MS):** o Fator de Excesso de Calor (EHF) atinge nível "
            f"@@{pior.get('severidade_label', 'Severo')}@@ (EHF {ehf_val} em {pior.get('data_br', '')}), "
            "refletindo calor acumulado e noites quentes."
        )
    except Exception:
        return None


def generate_sensacao_termica_post(white_tpl_path, heat_data, target_date, out_dir):
    previsao = list((heat_data or {}).get("previsao_8dias_calor") or [])
    if not previsao:
        return None, None

    alvo_iso = target_date.isoformat()
    start_idx = 0
    for idx, d in enumerate(previsao):
        if str(d.get("data_iso") or "") >= alvo_iso:
            start_idx = idx
            break
    win = previsao[start_idx : start_idx + 3]
    if not win:
        return None, None

    peak_ic = max(float(d.get("ic_max_c") or 0) for d in win)
    max_nc = max(int(d.get("cor_nivel_num") or 1) for d in win)
    if peak_ic < 32.0 and max_nc < 2:
        return None, None

    peak_round = int(round(peak_ic))
    p_intro = (
        f"Os próximos dias serão marcados por calor e abafamento, com temperaturas elevadas e "
        f"**Índice de Calor calculado pelo site (NOAA/Rothfusz)** de até @@{peak_round}ºC@@ "
        f"(referência à sombra com vento fraco; ao sol direto pode ser maior)."
    )

    paras = [p_intro]
    agora_block = (heat_data or {}).get("agora") or {}
    obs_pk = agora_block.get("maior_pico_hoje")
    if isinstance(obs_pk, dict) and obs_pk.get("aprovado_qc") is not False and obs_pk.get("ic_max_c") is not None:
        pk_nome = str(obs_pk.get("nome") or obs_pk.get("codigo") or "estação local")
        pk_hora = str(obs_pk.get("hora") or "--")
        pk_ic_s = f"{float(obs_pk['ic_max_c']):.1f}".replace(".", ",")
        wu_part = ""
        if obs_pk.get("feels_like_wu_max_hoje") is not None:
            wu_s = f"{float(obs_pk['feels_like_wu_max_hoje']):.1f}".replace(".", ",")
            wu_part = f" (feels like coletado da estação/Weather Underground: {wu_s}ºC)"
        excl_pk = agora_block.get("pico_sinalizado_excluido")
        excl_part = ""
        if isinstance(excl_pk, dict) and excl_pk.get("nome"):
            excl_part = f" Estação {excl_pk['nome']} foi sinalizada como {excl_pk.get('qc_status', 'divergente')} e mantida fora do pico oficial."
        paras.append(
            f"**Observado hoje (estação aprovada no QC):** pico de **{pk_ic_s}ºC** no Índice de Calor "
            f"calculado pelo site (NOAA) em **{pk_nome}** às **{pk_hora} BRT**{wu_part}.{excl_part}"
        )

    for idx, d in enumerate(win):
        iso = str(d.get("data_iso") or "")
        br = str(d.get("data_br") or iso)
        dt_obj = datetime.strptime(iso, "%Y-%m-%d").date() if re.match(r"^\d{4}-\d{2}-\d{2}$", iso) else target_date + timedelta(days=idx)
        wname = WEEKDAYS_PT[dt_obj.weekday()]
        tmax = int(round(float(d.get("t_max_c") or 0)))
        icmax = int(round(float(d.get("ic_max_c") or tmax)))
        if idx == 0:
            paras.append(f"Na **{wname} {br}** as temperaturas podem chegar em até {tmax}ºC ao longo da tarde, com Índice de Calor (NOAA) de {icmax}ºC.")
        elif idx == 1:
            paras.append(f"Já na **{wname} {br}** as temperaturas alcançam {tmax}ºC ao longo da tarde com Índice de Calor (NOAA) de {icmax}ºC.")
        else:
            paras.append(f"E na **{wname} {br}** as temperaturas alcançam {tmax}ºC ao longo da tarde com Índice de Calor (NOAA) de {icmax}ºC.")

    paras.append(
        "**Recomendações:** Evitar exercícios físicos ao ar livre entre 11:00h e 15:00h, "
        "umidificar o ambiente, consumir bastante água, utilizar protetor solar adequado e "
        "se proteger do sol sempre que possível."
    )

    ehf_clause = _get_high_ehf_clause({str(d.get("data_iso") or "")[:10] for d in win})
    if ehf_clause:
        paras.insert(-1, ehf_clause)

    footer_src = (
        "Fontes: INMET, CPTEC, Clima e Saúde (MS) · Cálculo do site (NOAA) e estação (Weather Underground)"
        if ehf_clause
        else "Fontes: INMET, CPTEC · Cálculo do site (NOAA, sombra/vento fraco) e estação (Weather Underground)"
    )
    im = _build_post_white_template(white_tpl_path, with_footer=True, footer_line1=footer_src)
    draw = ImageDraw.Draw(im)
    f_t = ImageFont.truetype(FONT_BOLD, 128)
    _draw_centered_multiline(draw, POST_W, 710, ["ATENÇÃO - SENSAÇÃO TÉRMICA"], f_t, BLUE)

    _draw_rich_paragraphs_block(
        draw,
        paras,
        x_left=155,
        x_right=POST_W - 155,
        avail_top=945,
        avail_bot=3740,
        base_color=BLUE,
        bold_color=BLUE,
        orange_color=ORANGE,
        fs_range=(116, 76, -2),
        line_mult=1.35,
        para_mult=0.88,
        justify=True,
        center_vertical=True,
    )

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_date = target_date.strftime("%d_%m_%Y")
    out_path = out_dir / "sensacao_termica_post.png"
    im.save(out_path, format="PNG", optimize=False)

    return out_path, {
        "id": "sensacao_termica",
        "categoria": "calor",
        "grupo": "diario_06_18",
        "formato": "post",
        "titulo": f"Atenção - Sensação Térmica (até {peak_round}ºC)",
        "subtitulo": f"Projeção de Índice de Calor para os próximos {len(win)} dias · Post 4:5",
        "fonte": "INMET e CPTEC",
        "download_filename": f"SENSACAO_TERMICA_{safe_date}.png",
        "largura": POST_W,
        "altura": POST_H,
        "texto_resumo": " ".join(p.replace("**", "").replace("@@", "") for p in paras),
    }




# ==============================================================================
# 4B. TEMPERATURA & SENSAÇÃO TÉRMICA DO DIA SEGUINTE — STORY 6K (PADRÃO OFICIAL)
# ==============================================================================
def generate_sensacao_termica_amanha_card(white_tpl_path, heat_data, boletim_meta, next_date, out_dir):
    """
    Gera o card diário (Story 6K 3375x6000 · Modelo Branco Oficial, no mesmo padrão
    tipográfico limpo das demais imagens do portal) com Temperatura e Sensação Térmica
    previstas para o DIA SEGUINTE (atualizado nos turnos 06h e 18h BRT).
    """
    alvo_iso = next_date.isoformat()
    previsao_calor = list((heat_data or {}).get("previsao_8dias_calor") or [])
    h_day = next((d for d in previsao_calor if str(d.get("data_iso") or "").startswith(alvo_iso)), None)

    dias_resumo = list((boletim_meta or {}).get("dias_resumo") or [])
    b_day = next((d for d in dias_resumo if str(d.get("data_iso") or "").startswith(alvo_iso)), None)

    if h_day is None and b_day is None:
        return None, None

    data_br = (h_day or {}).get("data_br") or next_date.strftime("%d/%m/%Y")
    wname_lc = WEEKDAYS_PT[next_date.weekday()]
    wname_cap = wname_lc[0].upper() + wname_lc[1:]
    # Artigo natural em português ("O sábado", "O domingo", "A quarta-feira"...)
    is_masc = next_date.weekday() in (5, 6)
    art_cap = "O" if is_masc else "A"
    prep_no = "No" if is_masc else "Na"
    marc_adj = "marcado" if is_masc else "marcada"

    # Temperatura mínima e máxima previstas
    t_min = None
    t_max = None
    if h_day is not None:
        if h_day.get("t_min_c") is not None:
            t_min = int(round(float(h_day["t_min_c"])))
        if h_day.get("t_max_c") is not None:
            t_max = int(round(float(h_day["t_max_c"])))

    if (t_min is None or t_max is None) and b_day is not None:
        temp_pil = str(((b_day.get("pilares") or {}).get("temp") or {}).get("val") or "")
        m_t = re.findall(r"(\d+(?:[.,]\d+)?)", temp_pil)
        if len(m_t) >= 2:
            if t_min is None:
                t_min = int(round(float(m_t[0].replace(",", "."))))
            if t_max is None:
                t_max = int(round(float(m_t[1].replace(",", "."))))

    if t_min is None:
        t_min = 20
    if t_max is None:
        t_max = max(t_min + 4, 28)

    # Faixa rural (se presente no informe da população)
    rural_clause = ""
    if b_day is not None:
        inf_list = b_day.get("informe_populacao") or []
        p_temp = inf_list[2] if len(inf_list) > 2 else ""
        m_rur = re.search(r"regi[aã]o\s+rural,\s*oscilam\s+entre\s+(\d+)°C\s*e\s*(\d+)°C", str(p_temp), re.I)
        if m_rur:
            rural_clause = f" Na @@região rural@@, oscilam entre {m_rur.group(1)}ºC e\u00A0{m_rur.group(2)}ºC."

    # Umidade relativa prevista
    umid_clause = ""
    if b_day is not None:
        u_pil = str(((b_day.get("pilares") or {}).get("umid") or {}).get("val") or "").strip()
        m_u = re.findall(r"(\d+%)", u_pil)
        if len(m_u) >= 2:
            umid_clause = f", com umidade relativa do ar entre {m_u[0]} e {m_u[1]}"

    # Sensação térmica / Índice de Calor (NOAA/COR-Rio)
    ic_max = None
    ic_min = None
    hora_pico = "13:00"
    if h_day is not None:
        if h_day.get("ic_max_c") is not None:
            ic_max = int(round(float(h_day["ic_max_c"])))
        if h_day.get("ic_min_c") is not None:
            ic_min = int(round(float(h_day["ic_min_c"])))
        if h_day.get("hora_pico_ic"):
            hora_pico = str(h_day["hora_pico_ic"]).strip()

    if ic_max is None:
        ic_max = int(round(float((b_day or {}).get("sensacao_max") or t_max)))
    if ic_min is None:
        ic_min = int(round(float((b_day or {}).get("sensacao_min") or t_min)))

    # Título e parágrafos no exato padrão editorial limpo do portal
    if ic_max >= 32:
        header_title = "ATENÇÃO - SENSAÇÃO TÉRMICA"
    else:
        header_title = "TEMPERATURA E SENSAÇÃO TÉRMICA"

    if ic_max >= 40:
        p1 = (
            f"{art_cap} **{wname_lc} {data_br}** será {marc_adj} por calor intenso e forte "
            f"abafamento em Rio das Ostras, com temperaturas elevadas e **Índice de Calor (NOAA)** de até @@{ic_max}ºC@@."
        )
    elif ic_max >= 32:
        p1 = (
            f"{art_cap} **{wname_lc} {data_br}** será {marc_adj} por calor e abafamento em "
            f"Rio das Ostras, com temperaturas elevadas e **Índice de Calor (NOAA)** de até @@{ic_max}ºC@@."
        )
    else:
        p1 = (
            f"{prep_no} **{wname_lc} {data_br}**, o cenário será de temperaturas mais amenas "
            f"em Rio das Ostras, com **Índice de Calor (NOAA)** máximo em torno de @@{ic_max}ºC@@."
        )

    p2 = (
        f"As temperaturas variam entre mínima de **{t_min}ºC** ao amanhecer e máxima de "
        f"**{t_max}ºC** ao longo da tarde.{rural_clause}"
    )

    p3 = (
        f"O Índice de Calor **calculado pelo site** (NOAA/Rothfusz, sombra e vento fraco) oscila entre mínima de **{ic_min}ºC** "
        f"nas primeiras horas e máxima de @@{ic_max}ºC@@ por volta das **{hora_pico}h BRT**{umid_clause} (ao sol direto pode ser maior)."
    )

    if ic_max >= 32:
        p4 = (
            "**Recomendações:** Evitar exercícios físicos ao ar livre entre 11:00h e 15:00h, "
            "umidificar o ambiente, consumir bastante água, utilizar protetor solar adequado e "
            "se proteger do sol sempre que possível."
        )
    else:
        p4 = (
            "**Recomendações:** Dia em condição de conforto térmico, sem alerta de calor extremo. "
            "Manter hidratação regular e proteção solar nos horários de maior incidência de sol."
        )

    paras = [p1, p2, p3, p4]

    ehf_am_clause = _get_high_ehf_clause({alvo_iso})
    if ehf_am_clause:
        paras.insert(-1, ehf_am_clause)

    footer_am_src = (
        "Fontes: INMET, CPTEC, Clima e Saúde (MS) · Índice de Calor calculado pelo site (NOAA)"
        if ehf_am_clause
        else "Fontes: INMET, CPTEC · Índice de Calor calculado pelo site (NOAA, sombra/vento fraco)"
    )
    im = _build_story_white_blank_template(
        white_tpl_path,
        with_footer=True,
        footer_line1=footer_am_src,
    )
    draw = ImageDraw.Draw(im)

    f_t = ImageFont.truetype(FONT_BOLD, 126)
    f_date = ImageFont.truetype(FONT_REG, 126)
    _draw_centered_multiline(draw, STORY_W, 1345, [header_title], f_t, BLUE)
    _draw_centered_multiline(draw, STORY_W, 1545, [f"{wname_cap} {data_br}"], f_date, ORANGE)

    _draw_rich_paragraphs_block(
        draw,
        paras,
        x_left=172,
        x_right=STORY_W - 172,
        avail_top=1810,
        avail_bot=5220,
        base_color=BLUE,
        bold_color=BLUE,
        orange_color=ORANGE,
        fs_range=(126, 92, -2),
        line_mult=1.44,
        para_mult=1.02,
        justify=True,
        center_vertical=True,
    )

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_date = next_date.strftime("%d_%m_%Y")
    out_path = out_dir / "sensacao_termica_amanha_story.png"
    im.save(out_path, format="PNG", optimize=False)

    resumo_clean = " ".join(p.replace("**", "").replace("@@", "") for p in paras)
    return out_path, {
        "id": "sensacao_termica_amanha",
        "categoria": "calor",
        "grupo": "diario_06_18",
        "formato": "story",
        "titulo": f"Sensação Térmica — {wname_cap} {data_br} (até {ic_max}ºC)",
        "subtitulo": f"Temperatura ({t_min}ºC a {t_max}ºC) e sensação térmica do dia seguinte · Story 6K",
        "fonte": "INMET e CPTEC",
        "data_br": data_br,
        "dia_semana": wname_cap,
        "data_iso": alvo_iso,
        "download_filename": f"SENSACAO_TERMICA_AMANHA_{safe_date}.png",
        "largura": STORY_W,
        "altura": STORY_H,
        "texto_resumo": resumo_clean,
    }


# ==============================================================================
# 5. BALNEABILIDADE — STORIES 6K (3375x6000) + POST 4:5 (3375x4219)
# ==============================================================================
def _render_inea_proprias_box_3x(balneabilidade_data):
    pontos = list((balneabilidade_data or {}).get("pontos") or [])
    proprias = []
    seen = set()
    for pt in pontos:
        st = str(pt.get("status") or "").upper()
        if ("PRÓPRIA" in st or "PROPRIA" in st) and "IMPRÓPRIA" not in st and "IMPROPRIA" not in st:
            name = str(pt.get("praia_powerbi") or pt.get("praia") or "").strip()
            name = re.sub(r"^Praia\s+(?:da|do|de|das|dos)\s+", "", name, flags=re.I)
            if name and name not in seen:
                seen.add(name)
                proprias.append(name)

    if not proprias:
        proprias = ["Sem pontos próprios no boletim atual"]

    items_html = []
    for name in proprias:
        items_html.append(
            f"""
            <div class="b-item">
              <svg class="chk" viewBox="0 0 24 24" width="26" height="26">
                <circle cx="12" cy="12" r="11" fill="#16A34A"/>
                <path d="M7 12.5l3.2 3.2L17.2 8.7" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
              </svg>
              <span>{html_lib.escape(name)}</span>
            </div>"""
        )

    css_w = 400
    css_h = max(470, 128 + len(proprias) * 48)
    box_html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
/*ZOOM_RULE*/
* {{ margin:0; padding:0; box-sizing:border-box; }}
body {{
  width:{css_w}px; height:{css_h}px; overflow:hidden;
  background: linear-gradient(155deg, #0047A8 0%, #0A67CC 55%, #064E9C 100%);
  font-family: 'DejaVu Sans', Arial, sans-serif;
}}
.outer {{
  width:{css_w}px; height:{css_h}px; padding: 24px 20px 20px 20px;
  position: relative; display:flex; flex-direction:column; align-items:center;
}}
.pill {{
  background: #041547; color: #FFFFFF; font-size: 27px; font-weight: 800;
  padding: 7px 34px; border-radius: 999px; z-index: 2;
  box-shadow: 0 3px 8px rgba(0,0,0,0.28); margin-bottom: -18px;
}}
.card {{
  width: 100%; flex: 1; background: #FFFFFF; border-radius: 28px;
  border: 3px solid #041547; padding: 30px 24px 18px 24px;
  display: flex; flex-direction: column; justify-content: space-evenly;
}}
.b-item {{
  display: flex; align-items: flex-start; gap: 12px;
  color: #06184C; font-size: 24px; font-weight: 800; line-height: 1.15;
}}
.chk {{ flex-shrink: 0; margin-top: 2px; }}
</style></head>
<body>
  <div class="outer">
    <div class="pill">Rio das Ostras</div>
    <div class="card">{''.join(items_html)}</div>
  </div>
</body></html>"""

    box_png = OUTPUT_DIR / "_inea_balneabilidade_3x.png"
    _render_html_at_scale3(box_html, css_w, css_h, box_png, tag="inea_baln")
    return box_png, proprias


def generate_balneabilidade_cards(white_tpl_path, balneabilidade_data, out_dir):
    box_png, proprias = _render_inea_proprias_box_3x(balneabilidade_data)
    boletim_num = str((balneabilidade_data or {}).get("boletim_numero") or "").strip()
    data_curta = str(
        (balneabilidade_data or {}).get("data_boletim_curta")
        or (balneabilidade_data or {}).get("data_amostragem")
        or ""
    ).strip()
    safe_date = (data_curta or datetime.now(timezone(timedelta(hours=-3))).strftime("%d/%m/%Y")).replace("/", "_")
    boletim_tag = (
        f"Boletim Oficial INEA nº {boletim_num} · Coleta {data_curta}"
        if boletim_num and data_curta
        else (f"Boletim Oficial INEA · Coleta {data_curta}" if data_curta else "Boletim Oficial INEA")
    )
    sub_boletim = f"Boletim INEA nº {boletim_num} ({data_curta})" if boletim_num else f"Boletim INEA ({data_curta})"
    footer_fonte = f"Fonte: INEA (inea.rj.gov.br/rio-das-ostras) · {sub_boletim}"
    prudencia_line = "Retrato da coleta oficial (não é previsão). Evite banho após chuvas fortes e perto de galerias."

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    im_box = Image.open(box_png).convert("RGB")
    res_paths, res_metas = [], []

    # 1. STORIES 6K (3375x6000)
    im_s = _build_story_white_blank_template(white_tpl_path, with_footer=True, footer_line1=footer_fonte)
    ds = ImageDraw.Draw(im_s)
    f_t_s = ImageFont.truetype(FONT_BOLD, 144)
    f_sub_s = ImageFont.truetype(FONT_BOLD, 82)
    _draw_centered_multiline(ds, STORY_W, 1390, ["Boletim de Balneabilidade"], f_t_s, BLUE)
    _draw_centered_multiline(ds, STORY_W, 1595, [boletim_tag], f_sub_s, ORANGE)

    _draw_rich_paragraphs_block(
        ds,
        ["Confira as praias próprias para banho em Rio das Ostras, de acordo com o INEA:"],
        x_left=300,
        x_right=STORY_W - 300,
        avail_top=1830,
        avail_bot=2490,
        base_color=BLUE,
        fs_range=(118, 92, -2),
        line_mult=1.36,
        justify=True,
        center_vertical=True,
    )

    bw_s = 1360
    bh_s = int(round(im_box.height * (bw_s / im_box.width)))
    if bh_s > 2180:
        bh_s = 2180
        bw_s = int(round(im_box.width * (bh_s / im_box.height)))
    box_top_s = 2640
    im_s.paste(im_box.resize((bw_s, bh_s), Image.Resampling.LANCZOS), ((STORY_W - bw_s) // 2, box_top_s))

    f_note_s = ImageFont.truetype(FONT_ITALIC, 62)
    _draw_centered_multiline(ds, STORY_W, box_top_s + bh_s + 115, [prudencia_line], f_note_s, BLUE)

    p_story = out_dir / "balneabilidade_story.png"
    im_s.save(p_story, format="PNG", optimize=False)
    resumo_txt = f"{sub_boletim}: {len(proprias)} praias próprias para banho em Rio das Ostras — {', '.join(proprias)}."
    res_paths.append(p_story)
    res_metas.append(
        {
            "id": "balneabilidade_story",
            "categoria": "balneabilidade",
            "grupo": "balneabilidade",
            "formato": "story",
            "titulo": f"Balneabilidade (Stories) — {data_curta}",
            "subtitulo": f"{sub_boletim} · {len(proprias)} praias próprias · Stories 6K",
            "fonte": f"INEA (Boletim {data_curta})",
            "download_filename": f"BALNEABILIDADE_STORY_{safe_date}.png",
            "largura": STORY_W,
            "altura": STORY_H,
            "texto_resumo": resumo_txt,
        }
    )

    # 2. POST FEED 4:5 (3375x4219)
    im_p = _build_post_white_template(white_tpl_path, with_footer=True, footer_line1=footer_fonte)
    dp = ImageDraw.Draw(im_p)
    f_t_p = ImageFont.truetype(FONT_BOLD, 124)
    f_sub_p = ImageFont.truetype(FONT_BOLD, 72)
    _draw_centered_multiline(dp, POST_W, 685, ["Boletim de Balneabilidade"], f_t_p, BLUE)
    _draw_centered_multiline(dp, POST_W, 855, [boletim_tag], f_sub_p, ORANGE)

    _draw_rich_paragraphs_block(
        dp,
        ["Confira as praias próprias para banho em Rio das Ostras, de acordo com o INEA:"],
        x_left=440,
        x_right=POST_W - 440,
        avail_top=1010,
        avail_bot=1420,
        base_color=BLUE,
        fs_range=(104, 82, -2),
        line_mult=1.34,
        justify=True,
        center_vertical=True,
    )

    bw_p = 1140
    bh_p = int(round(im_box.height * (bw_p / im_box.width)))
    if bh_p > 1840:
        bh_p = 1840
        bw_p = int(round(im_box.width * (bh_p / im_box.height)))
    box_top_p = 1525
    im_p.paste(im_box.resize((bw_p, bh_p), Image.Resampling.LANCZOS), ((POST_W - bw_p) // 2, box_top_p))

    f_note_p = ImageFont.truetype(FONT_ITALIC, 54)
    _draw_centered_multiline(dp, POST_W, box_top_p + bh_p + 70, [prudencia_line], f_note_p, BLUE)

    p_post = out_dir / "balneabilidade_post.png"
    im_p.save(p_post, format="PNG", optimize=False)
    res_paths.append(p_post)
    res_metas.append(
        {
            "id": "balneabilidade_post",
            "categoria": "balneabilidade",
            "grupo": "balneabilidade",
            "formato": "post",
            "titulo": f"Balneabilidade (Feed) — {data_curta}",
            "subtitulo": f"{sub_boletim} · Post Instagram 4:5 (3375×4219)",
            "fonte": f"INEA (Boletim {data_curta})",
            "download_filename": f"BALNEABILIDADE_POST_{safe_date}.png",
            "largura": POST_W,
            "altura": POST_H,
            "texto_resumo": resumo_txt,
        }
    )
    return res_paths, res_metas


# ==============================================================================
# 6. DOMINGO: PANORAMA SEMANAL (STORIES 6K) + CARROSSEL TÉCNICO 3 SLIDES (POST 4:5)
# ==============================================================================
def _extract_weekly_temp_label(dia_resumo):
    pil = dia_resumo.get("pilares") or {}
    t_val = str((pil.get("temp") or {}).get("val") or "")
    m = re.search(r"(-?\d+)\s*°?\s*(?:[Cº])?\s*a\s*(-?\d+)\s*°?\s*(?:[Cº])?", t_val, re.I)
    if m:
        tmin, tmax = int(m.group(1)), int(m.group(2))
        if tmin > tmax:
            tmin, tmax = tmax, tmin
        return f"{tmin}°C a {tmax}°C", tmin, tmax

    inspec = dia_resumo.get("inspecao_tempo_severo") or {}
    t_ins = inspec.get("temperatura") or {}
    if t_ins.get("minima") is not None and t_ins.get("maxima") is not None:
        tmin = int(round(float(t_ins["minima"])))
        tmax = int(round(float(t_ins["maxima"])))
        return f"{tmin}°C a {tmax}°C", tmin, tmax

    inf = dia_resumo.get("informe_populacao") or []
    inf2 = str(inf[2] if len(inf) > 2 else "")
    m2 = re.search(r"m[íi]nima\s+de\s+(-?\d+)\s*°?\s*C?.*?m[áa]xima(?:\s+contida)?\s+de\s+(-?\d+)", inf2, re.I)
    if m2:
        tmin, tmax = int(m2.group(1)), int(m2.group(2))
        return f"{tmin}°C a {tmax}°C", tmin, tmax
    return "", None, None


def _extract_weekly_rain_stats(dia_resumo, prev_dia=None):
    rain_mm = None
    rain_prob = None
    if isinstance(prev_dia, dict):
        if prev_dia.get("chuva_media_modelos_mm") is not None:
            try:
                rain_mm = float(prev_dia["chuva_media_modelos_mm"])
            except Exception:
                rain_mm = None
        prob_raw = (prev_dia.get("probabilistico") or {}).get("probabilidade_pct")
        if prob_raw is None:
            prob_raw = prev_dia.get("chuva_prob_pct")
        if prob_raw is not None:
            try:
                rain_prob = int(round(float(prob_raw)))
            except Exception:
                rain_prob = None

    chuva_val = str(((dia_resumo.get("pilares") or {}).get("chuva") or {}).get("val") or "")
    if rain_mm is None:
        m_mm = re.search(r"(\d+(?:[.,]\d+)?)\s*mm", chuva_val, re.I)
        if m_mm:
            rain_mm = float(m_mm.group(1).replace(",", "."))
    if rain_prob is None:
        m_pr = re.search(r"(\d+)\s*%", chuva_val)
        if m_pr:
            rain_prob = int(m_pr.group(1))
    return rain_mm, rain_prob


def _summarize_day_for_weekly(dia_resumo, prev_dia=None):
    inf = dia_resumo.get("informe_populacao") or []
    p0_raw = str(inf[0] if len(inf) > 0 else "").strip()
    p1_raw = str(inf[1] if len(inf) > 1 else "").strip()
    p0 = p0_raw.lower()
    p1 = p1_raw.lower()

    sub_raw = str(dia_resumo.get("subtitulo") or "").strip()
    sub_clean = re.sub(r"\s*\(Alerta INMET[^)]*\)\s*", "", sub_raw, flags=re.I).strip()
    sub_low = sub_clean.lower()
    alerta_id = dia_resumo.get("alerta_inmet_id")

    temp_lbl, _tmin, tmax = _extract_weekly_temp_label(dia_resumo)
    rain_mm, rain_prob = _extract_weekly_rain_stats(dia_resumo, prev_dia=prev_dia)
    p_wind = g6k.build_wind_paragraph(inf[4] if len(inf) > 4 else "", dia_resumo)
    wind_sentence = re.sub(r"^Os ventos estarão\s+", "Ventos ", p_wind, flags=re.I).strip()
    if not wind_sentence.endswith("."):
        wind_sentence += "."

    # 1. Panorama de céu e temperatura fiel ao portal (com fronteira de palavra em \bsol\b)
    has_sub_sol = bool(re.search(r"\bsol\b", sub_low)) and "nublado" not in sub_low and "muitas nuvens" not in sub_low
    if "forte aquecimento diurno" in p0 or "aquecimento pré-frontal" in p0:
        ceu_txt = "Sol entre nuvens e calor intenso" if (tmax is not None and tmax >= 34) else "Sol entre nuvens e aquecimento diurno"
    elif "aberturas de sol" in p0 or "parcialmente nublado" in sub_low:
        ceu_txt = "Parcialmente nublado com aberturas de sol"
    elif "céu aberto" in p0 or "predomínio de sol" in p0 or has_sub_sol:
        ceu_txt = "Sol com poucas nuvens"
    elif "muitas nuvens" in sub_low or "nebulosidade variável" in p0:
        ceu_txt = "Muitas nuvens e alívio térmico" if "alívio térmico" in p0 else "Muitas nuvens e nebulosidade variável"
    elif "encoberto" in p0:
        ceu_txt = "Céu nublado a encoberto com declínio térmico" if "declínio térmico" in p0 else "Céu nublado a encoberto"
    elif "nublado" in p0:
        ceu_txt = "Céu nublado a parcialmente nublado"
    elif sub_clean:
        ceu_txt = sub_clean
    else:
        ceu_txt = "Nebulosidade variável"

    # 2. Descrição da chuva fiel ao portal (preservando consenso mm, % e alerta INMET)
    stat_parts = []
    if rain_mm is not None:
        stat_parts.append(f"{_fmt_num_pt(rain_mm, 1)} mm")
    if rain_prob is not None:
        stat_parts.append(f"{int(round(rain_prob))}%")
    if alerta_id:
        stat_parts.append(f"Alerta INMET nº {alerta_id}")
    stats_sfx = f" ({' · '.join(stat_parts)})" if stat_parts else ""

    rain_clean = re.sub(r"^Previsão de\s+", "", p1_raw, flags=re.I).strip()
    rain_clean = re.sub(r"\s*\(consenso[^)]*\)", "", rain_clean, flags=re.I)
    rain_clean = re.sub(r"\s*\(m[eé]dia[^)]*\)", "", rain_clean, flags=re.I)
    rain_clean = re.sub(r"\s*sustentada pela umidade oceânica", "", rain_clean, flags=re.I)
    rain_clean = re.sub(r"\s*\(com maior intensidade[^)]*\)", "", rain_clean, flags=re.I)
    rain_clean = re.sub(r"\bchuva\s+p[oó]s-frontal,?\s+com\s+(?=(?:chuvas?|pancadas|garoa|chuvisco)\b)", "", rain_clean, flags=re.I)
    rain_clean = re.sub(r"\bchuva\s+p[oó]s-frontal,?\s*(?:com\s+)?", "chuva ", rain_clean, flags=re.I)
    rain_clean = re.sub(r"\bchuva\s+(chuvas?|pancadas de chuva)\b", lambda m: m.group(1), rain_clean, flags=re.I)
    rain_clean = re.sub(r"\bou\s+chuvisco\s+e\s+passageira\b", "ou chuvisco passageiro", rain_clean, flags=re.I)
    rain_clean = rain_clean.replace("(com possibilidade de pancadas pontuais e trovoadas)", "(chance de pancadas pontuais e trovoadas)")
    rain_clean = re.sub(r"\s{2,}", " ", rain_clean).strip().rstrip(".")

    is_dry_signal = (
        rain_mm is not None
        and rain_mm < 0.3
        and not alerta_id
        and ("sem chuva" in p1 or "sem previsão de chuva" in p1 or "tempo seco" in p1)
    )
    if is_dry_signal or not rain_clean:
        if rain_mm is not None and rain_mm < 0.3 and not alerta_id:
            if rain_prob is not None and rain_prob >= 25:
                cond_txt = f"baixa chance de chuva rápida{stats_sfx}"
            else:
                cond_txt = f"tempo firme e sem previsão de chuva{stats_sfx}"
        elif sub_clean:
            cond_txt = f"{sub_clean[0].lower()}{sub_clean[1:]}{stats_sfx}"
        else:
            cond_txt = f"sem previsão de chuva significativa{stats_sfx}"
    else:
        if "trovoad" in sub_low and not re.search(r"trovoad|tempestad|raios", rain_clean, re.I):
            rain_clean = re.sub(
                r"\s+(entre a|ao longo|a partir|no período|pela manhã|à tarde|à noite|de madrugada)",
                r" (com trovoadas isoladas) \1",
                rain_clean,
                count=1,
                flags=re.I,
            )
            if "trovoad" not in rain_clean.lower():
                rain_clean = f"{rain_clean} (com trovoadas isoladas)"
        cond_txt = f"{rain_clean[0].lower()}{rain_clean[1:]}{stats_sfx}"

    body = f"{ceu_txt}; {cond_txt}. {wind_sentence}"
    return temp_lbl, body


def generate_semanal_story(blue_tpl_path, boletim_meta, start_date, out_dir):
    dias = list((boletim_meta or {}).get("dias_resumo") or [])
    if not dias:
        return None, None
    start_iso = start_date.isoformat()
    upcoming = [d for d in dias if str(d.get("data_iso") or "") >= start_iso]
    if len(upcoming) >= 7:
        selected = upcoming[1:7]  # próximos 6 dias (seg a sáb quando gerado no domingo)
    else:
        selected = upcoming[:6] if len(upcoming) >= 6 else dias[:6]

    prev_map = {
        str(p.get("data_iso") or ""): p
        for p in ((boletim_meta or {}).get("analise_precipitacao_multifonte") or {}).get("previsto_por_dia") or []
        if isinstance(p, dict) and p.get("data_iso")
    }

    im = Image.open(blue_tpl_path).convert("RGB")
    draw = ImageDraw.Draw(im)
    f_title = ImageFont.truetype(FONT_REG, 134)
    _draw_centered_multiline(draw, STORY_W, 1310, ["Panorama Semanal"], f_title, WHITE)

    x_left, x_right = 200, STORY_W - 200
    max_w = x_right - x_left
    avail_top, avail_bot = 1620, 5220
    avail_h = avail_bot - avail_top

    entries = []
    for d in selected:
        inspec = d.get("inspecao_tempo_severo") or {}
        d_sem = inspec.get("dia_semana") or str(d.get("dia") or "Dia").split("•")[0].strip().capitalize()
        d_br = inspec.get("data_br") or ""
        short_br = d_br[:5] if len(d_br) >= 5 else d_br
        head = f"{d_sem} {short_br}".strip()
        temp_lbl, body = _summarize_day_for_weekly(d, prev_dia=prev_map.get(str(d.get("data_iso") or "")))
        entries.append((head, temp_lbl, body))

    best = None
    for fs in range(96, 62, -2):
        f_h = ImageFont.truetype(FONT_BOLD, fs)
        f_b = ImageFont.truetype(FONT_REG, fs)
        fonts = {"reg": f_b, "bold": f_h}
        sp = f_b.getlength(" ")
        lh = int(fs * 1.30)
        head_gap = int(fs * 0.14)
        block_gap = int(fs * 0.78)
        rendered = []
        tot_h = 0
        for idx, (head, temp_lbl, body) in enumerate(entries):
            head_rich = f"**{head}**  ·  @@{temp_lbl}@@" if temp_lbl else f"**{head}**"
            head_lines = g6k.wrap_words(_parse_rich_words(head_rich, fonts, WHITE, bold_color=WHITE, orange_color=ORANGE), max_w, sp)
            body_lines = g6k.wrap_words(_parse_rich_words(body, fonts, WHITE, bold_color=WHITE, orange_color=ORANGE), max_w, sp)
            rendered.append((head_lines, body_lines))
            tot_h += len(head_lines) * lh + head_gap + len(body_lines) * lh + (block_gap if idx < len(entries) - 1 else 0)
        if tot_h <= avail_h or fs <= 64:
            best = (fs, f_h, f_b, sp, lh, head_gap, block_gap, rendered, tot_h)
            break

    fs, f_h, f_b, sp, lh, head_gap, block_gap, rendered, tot_h = best
    y_off = f_b.getbbox("M")[1]
    cur_y = avail_top + max(0, (avail_h - tot_h) // 2)
    for idx, (head_lines, body_lines) in enumerate(rendered):
        for line_words, _is_last in head_lines:
            cx = float(x_left)
            for w_segs, _ in line_words:
                for sub, col, f_o, sw in w_segs:
                    draw.text((int(round(cx)), cur_y - y_off), sub, font=f_o, fill=col)
                    cx += sw
                cx += sp
            cur_y += lh
        cur_y += head_gap
        for line_words, is_last in body_lines:
            if is_last or len(line_words) == 1:
                cx = float(x_left)
                for w_segs, _ in line_words:
                    for sub, col, f_o, sw in w_segs:
                        draw.text((int(round(cx)), cur_y - y_off), sub, font=f_o, fill=col)
                        cx += sw
                    cx += sp
            else:
                tw = sum(wl for _, wl in line_words)
                gw = (max_w - tw) / (len(line_words) - 1)
                cx = float(x_left)
                for w_segs, _ in line_words:
                    for sub, col, f_o, sw in w_segs:
                        draw.text((int(round(cx)), cur_y - y_off), sub, font=f_o, fill=col)
                        cx += sw
                    cx += gw
            cur_y += lh
        if idx < len(rendered) - 1:
            cur_y += block_gap

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_date = start_date.strftime("%d_%m_%Y")
    out_path = out_dir / "semanal_story.png"
    im.save(out_path, format="PNG", optimize=False)

    return out_path, {
        "id": "semanal_story",
        "categoria": "semanal",
        "grupo": "semanal_domingo",
        "formato": "story",
        "titulo": "Panorama Semanal (Próximos 6 Dias)",
        "subtitulo": "Sincronizado com a previsão do portal · Stories 6K",
        "fonte": "INMET, CPTEC, CHM, CEMADEN e INEA",
        "download_filename": f"PANORAMA_SEMANAL_{safe_date}.png",
        "largura": STORY_W,
        "altura": STORY_H,
        "texto_resumo": " | ".join(
            f"{h} ({t}): {b}" if t else f"{h}: {b}" for h, t, b in entries
        ),
    }


def generate_tecnico_carousel_posts(blue_tpl_path, boletim_meta, ref_date, out_dir):
    sinopse = str((boletim_meta or {}).get("sinopse_geral") or "")
    parts = [p.strip() for p in sinopse.split("\n\n") if p.strip()]
    if len(parts) < 3:
        return [], []

    dias = list((boletim_meta or {}).get("dias_resumo") or [])
    if dias:
        ini_br = (dias[0].get("inspecao_tempo_severo") or {}).get("data_br") or ref_date.strftime("%d/%m/%Y")
        fim_br = (dias[-1].get("inspecao_tempo_severo") or {}).get("data_br") or (ref_date + timedelta(days=3)).strftime("%d/%m/%Y")
    else:
        ini_br = ref_date.strftime("%d/%m/%Y")
        fim_br = (ref_date + timedelta(days=3)).strftime("%d/%m/%Y")
    valido_txt = f"Válido de: {ini_br} até {fim_br}"
    safe_date = ref_date.strftime("%d_%m_%Y")

    slides_spec = [
        (
            "post_sinotica_01.png",
            "post_sinotica_01",
            "Sinótica — Configuração Regional",
            "Configuração Sinótica Regional, Campos de Pressão & Escoamento Troposférico",
            parts[0],
            f"CARROSSEL_01_SINOTICA_{safe_date}.png",
        ),
        (
            "post_termodinamica_02.png",
            "post_termodinamica_02",
            "Termodinâmica & Rio Jundiá",
            "Termodinâmica Atmosférica, Instabilidade Convectiva & Resposta Hidrológica do Rio Jundiá",
            parts[1],
            f"CARROSSEL_02_TERMODINAMICA_{safe_date}.png",
        ),
        (
            "post_modelagem_03.png",
            "post_modelagem_03",
            "Modelagem Numérica & Orla",
            "Prognóstico Numérico de Mesoescala (ECMWF/GFS), Oceanografia Costeira & Tendência",
            parts[2],
            f"CARROSSEL_03_MODELAGEM_{safe_date}.png",
        ),
    ]

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths, metas = [], []

    for web_fn, cid, card_title, sec_heading, body_txt, dl_name in slides_spec:
        im = _build_post_blue_template(blue_tpl_path, with_footer=False)
        draw = ImageDraw.Draw(im)

        f_val = ImageFont.truetype(FONT_BOLD, 108)
        _draw_centered_multiline(draw, POST_W, 715, [valido_txt], f_val, WHITE)

        # Heading esquerdo em 2 linhas
        f_sec = ImageFont.truetype(FONT_BOLD, 92)
        h_words = sec_heading.split()
        h_lines = []
        cur = ""
        for w in h_words:
            cand = f"{cur} {w}".strip()
            if f_sec.getlength(cand) <= (POST_W - 200) or not cur:
                cur = cand
            else:
                h_lines.append(cur)
                cur = w
        if cur:
            h_lines.append(cur)

        hy = 980
        for hln in h_lines[:2]:
            bb = f_sec.getbbox(hln)
            draw.text((100 - bb[0], hy - bb[1]), hln, font=f_sec, fill=WHITE)
            hy += int(92 * 1.28)

        _draw_rich_paragraphs_block(
            draw,
            [body_txt],
            x_left=155,
            x_right=POST_W - 155,
            avail_top=hy + 55,
            avail_bot=POST_H - 180,
            base_color=WHITE,
            bold_color=WHITE,
            orange_color=ORANGE,
            fs_range=(88, 60, -2),
            line_mult=1.34,
            justify=True,
            center_vertical=False,
        )

        out_p = out_dir / web_fn
        im.save(out_p, format="PNG", optimize=False)
        paths.append(out_p)
        metas.append(
            {
                "id": cid,
                "categoria": "tecnico_semanal",
                "grupo": "semanal_domingo",
                "formato": "post",
                "titulo": card_title,
                "subtitulo": f"{valido_txt} · Post Carrossel 4:5 (3375×4219)",
                "fonte": "INMET, ECMWF, GFS, CHM & INEA",
                "download_filename": dl_name,
                "largura": POST_W,
                "altura": POST_H,
                "texto_resumo": body_txt,
            }
        )
    return paths, metas


# ==============================================================================
# 7. MENSAL (1X/MÊS): PERSPECTIVAS DO EL NIÑO (POST 4:5 AZUL)
# ==============================================================================
def _fetch_live_noaa_enso():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    headers = {"User-Agent": "Mozilla/5.0"}

    oni_val = "+2,7°C"
    nino34 = "+2,5°C"
    chance_txt = "79%"
    trimestre_txt = "janeiro-fevereiro-março"
    fase_desc = "forte a muito forte"

    try:
        req = urllib.request.Request("https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt", headers=headers)
        with urllib.request.urlopen(req, context=ctx, timeout=10) as r:
            lines = [ln.strip() for ln in r.read().decode("utf-8", errors="ignore").splitlines() if ln.strip()]
        if lines:
            parts = lines[-1].split()
            if len(parts) >= 4:
                oni_num = float(parts[-1])
                oni_val = f"+{oni_num:.1f}°C".replace(".", ",") if oni_num >= 0 else f"{oni_num:.1f}°C".replace(".", ",")
                if oni_num >= 2.0:
                    fase_desc = "muito forte (Super El Niño)"
                elif oni_num >= 1.5:
                    fase_desc = "forte a muito forte"
                elif oni_num >= 1.0:
                    fase_desc = "moderado a forte"
                elif oni_num >= 0.5:
                    fase_desc = "fraco a moderado"
    except Exception:
        pass

    try:
        req2 = urllib.request.Request("https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.html", headers=headers)
        with urllib.request.urlopen(req2, context=ctx, timeout=10) as r2:
            raw = html_lib.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", r2.read().decode("utf-8", errors="ignore"))))
        m34 = re.search(r"([+-]?\d+\.\d+)[°\s]*C\s+in\s+Ni(?:ñ|n)o-3\.4", raw, re.I)
        if m34:
            v34 = float(m34.group(1))
            nino34 = f"+{v34:.1f}°C".replace(".", ",") if v34 >= 0 else f"{v34:.1f}°C".replace(".", ",")
        m_ch = re.search(r"greater than a (\d+%)\s+chance", raw, re.I)
        if m_ch:
            chance_txt = m_ch.group(1)
    except Exception:
        pass

    return {
        "oni": oni_val,
        "nino34": nino34,
        "chance": chance_txt,
        "trimestre": trimestre_txt,
        "fase": fase_desc,
    }


def generate_el_nino_post(blue_tpl_path, now_brt, out_dir):
    enso = _fetch_live_noaa_enso()
    mes_nome = MONTHS_PT[now_brt.month].upper()
    ano = now_brt.year

    p1 = (
        f"As previsões dos centros mundiais de meteorologia indicam a continuidade do aquecimento sobre o Pacífico "
        f"Equatorial para os próximos meses até, pelo menos, o primeiro trimestre de {ano + 1 if now_brt.month == 12 else ano}, "
        f"com intensidade @@{enso['fase']}@@ e redução gradual nos meses seguintes, mantendo impactos atmosféricos neste período."
    )
    p2 = (
        f"Para o trimestre seguinte, o acompanhamento do Climate Prediction Center da NOAA (CPC/NOAA) aponta índice "
        f"oceânico (ONI) de {enso['oni']} (e {enso['nino34']} na região Niño-3.4), configurando @@El Niño muito forte@@ "
        f"(probabilidade superior a {enso['chance']}). Em Rio das Ostras, o cenário favorece calor intenso, ondas de calor "
        f"e temporais convectivos isolados no verão."
    )

    im = _build_post_blue_template(blue_tpl_path, with_footer=False)
    draw = ImageDraw.Draw(im)
    f_t = ImageFont.truetype(FONT_BOLD, 98)
    _draw_centered_multiline(
        draw,
        POST_W,
        740,
        ["PERSPECTIVAS DO EL NIÑO", f"PANORAMA DO MÊS DE {mes_nome}"],
        f_t,
        WHITE,
        line_mult=1.35,
    )

    _draw_rich_paragraphs_block(
        draw,
        [p1, p2],
        x_left=155,
        x_right=POST_W - 155,
        avail_top=1130,
        avail_bot=POST_H - 180,
        base_color=WHITE,
        bold_color=WHITE,
        orange_color=ORANGE,
        fs_range=(106, 74, -2),
        line_mult=1.38,
        para_mult=1.05,
        justify=True,
        center_vertical=True,
    )

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "elnino_post.png"
    im.save(out_path, format="PNG", optimize=False)

    return out_path, {
        "id": "elnino_mensal",
        "categoria": "mensal",
        "grupo": "mensal_elnino",
        "formato": "post",
        "titulo": f"Perspectivas do El Niño — {MONTHS_PT[now_brt.month].capitalize()}/{ano}",
        "subtitulo": f"Atualização mensal (NOAA CPC · ONI {enso['oni']}) · Post 4:5 (3375×4219)",
        "fonte": "NOAA / CPC & Defesa Civil (PLANCON El Niño)",
        "download_filename": f"EL_NINO_{mes_nome}_{ano}.png",
        "largura": POST_W,
        "altura": POST_H,
        "texto_resumo": f"{p1} {p2}".replace("@@", ""),
    }


# ==============================================================================
# 8. INSTITUCIONAIS & SLIDES FINAIS ("CURTE, COMENTA E COMPARTILHA" / CARTÃO)
# ==============================================================================
WHATSAPP_CHANNEL_URL = "https://whatsapp.com/channel/0029VbEgoPeIt5rwfpbUYI1I"
WHATSAPP_CHANNEL_SHORT = "whatsapp.com/channel/0029VbEgoPeIt5rwfpbUYI1I"
# Matriz QR verificada (33x33, EC=M) para https://whatsapp.com/channel/0029VbEgoPeIt5rwfpbUYI1I
WHATSAPP_QR_MATRIX = [
    "111111100001001001111101001111111",
    "100000100111000110101010001000001",
    "101110101101101010011111101011101",
    "101110101011000000110010001011101",
    "101110101000101110101101001011101",
    "100000101011000001101100101000001",
    "111111101010101010101010101111111",
    "000000001001100010000111100000000",
    "101111100011110001000010001111100",
    "111010000001011001110111001101110",
    "011100101000011101001010100010110",
    "001000010110010111101100000011110",
    "000001111011001010011010010001001",
    "001110001010110101110111001001111",
    "110001111010111110101100011010010",
    "001110010101100100100100011011100",
    "101001110101001101010010010110001",
    "010011000000001010111111011101111",
    "110110111111001110101100010110100",
    "111110010010101110011100110111101",
    "110000100010001100110010010111000",
    "110010000011011110001101100000101",
    "101111100101100000101100110010010",
    "101010011101011010000100011001110",
    "100100110110001001010000111110110",
    "000000001101101011111100100010111",
    "111111100000100101001001101010100",
    "100000101100010011110101100011100",
    "101110101001111010001110111111000",
    "101110101100000101101010110011111",
    "101110101101110111001010001101100",
    "100000100101010100101101001011100",
    "111111101010000101000011110100010",
]


def _build_whatsapp_qr_svg(size_px=340, fg="#14213D"):
    n = len(WHATSAPP_QR_MATRIX)
    q = 2
    vb = n + 2 * q
    rects = []
    for r, row in enumerate(WHATSAPP_QR_MATRIX):
        c = 0
        while c < n:
            if row[c] == "1":
                c0 = c
                while c < n and row[c] == "1":
                    c += 1
                rects.append(f'<rect x="{c0 + q}" y="{r + q}" width="{c - c0}" height="1" rx="0.16" />')
            else:
                c += 1
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vb} {vb}" '
        f'width="{size_px}" height="{size_px}" shape-rendering="geometricPrecision">'
        f'<rect width="{vb}" height="{vb}" fill="#FFFFFF" />'
        f'<g fill="{fg}">{"".join(rects)}</g></svg>'
    )


def _generate_whatsapp_channel_card(blue_tpl_path, out_dir, formato="story"):
    is_story = formato == "story"
    css_w = 1125
    css_h = 2000 if is_story else 1406
    target_w = STORY_W if is_story else POST_W
    target_h = STORY_H if is_story else POST_H
    qr_px = 450 if is_story else 330
    qr_svg = _build_whatsapp_qr_svg(size_px=qr_px, fg="#14213D")

    wa_sz = 38 if is_story else 32
    wa_icon_svg = (
        f'<svg viewBox="0 0 32 32" width="{wa_sz}" height="{wa_sz}" fill="none" xmlns="http://www.w3.org/2000/svg">'
        '<path fill="#25D366" d="M16.01 3C8.84 3 3 8.83 3 16c0 2.52.72 4.98 2.09 7.1L3.7 28.9l5.96-1.56'
        'A12.94 12.94 0 0 0 16.01 29C23.18 29 29 23.17 29 16S23.18 3 16.01 3Z"/>'
        '<path fill="#FFFFFF" d="M22.58 19.34c-.36-.18-2.12-1.04-2.45-1.16-.33-.12-.57-.18-.81.18-.24.36'
        '-.92 1.16-1.13 1.4-.21.24-.42.27-.78.09-.36-.18-1.51-.56-2.88-1.78-1.06-.95-1.78-2.12-1.99-2.48'
        '-.21-.36-.02-.55.16-.73.16-.16.36-.42.54-.63.18-.21.24-.36.36-.6.12-.24.06-.45-.03-.63-.09-.18'
        '-.81-1.95-1.11-2.67-.29-.7-.59-.61-.81-.62h-.69c-.24 0-.63.09-.96.45-.33.36-1.26 1.23-1.26 3'
        's1.29 3.48 1.47 3.72c.18.24 2.54 3.88 6.16 5.44.86.37 1.53.59 2.05.76.86.27 1.65.23 2.27.14'
        '.69-.1 2.12-.87 2.42-1.71.3-.84.3-1.56.21-1.71-.09-.15-.33-.24-.69-.42Z"/></svg>'
    )

    pad_top = "385px" if is_story else "282px"
    pad_side = "56px" if is_story else "52px"
    hero_fs = "72px" if is_story else "64px"
    sub_fs = "38px" if is_story else "31px"
    gap_main = "36px" if is_story else "20px"
    qr_pad = "32px 34px 28px 34px" if is_story else "22px 26px 20px 26px"
    qr_rad = "34px" if is_story else "28px"
    card_w = "620px" if is_story else "470px"
    footer_bot = "58px" if is_story else "34px"

    html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
/*ZOOM_RULE*/
* {{ margin:0; padding:0; box-sizing:border-box; }}
body {{
  width: {css_w}px;
  height: {css_h}px;
  background: linear-gradient(180deg, #283964 0%, #283964 24%, #203056 62%, #172444 100%);
  font-family: 'Segoe UI', 'DejaVu Sans', Arial, sans-serif;
  color: #FFFFFF;
  position: relative;
  overflow: hidden;
}}
.glow-orange {{
  position: absolute;
  width: 820px;
  height: 820px;
  left: 50%;
  top: {"54%" if is_story else "55%"};
  transform: translate(-50%, -50%);
  background: radial-gradient(circle, rgba(255,130,68,0.16) 0%, rgba(255,130,68,0.04) 48%, rgba(255,130,68,0) 72%);
  pointer-events: none;
}}
.glow-green {{
  position: absolute;
  width: 540px;
  height: 540px;
  right: -110px;
  bottom: 100px;
  background: radial-gradient(circle, rgba(37,211,102,0.12) 0%, rgba(37,211,102,0) 70%);
  pointer-events: none;
}}
.frame {{
  position: absolute;
  inset: 30px;
  border: 1.5px solid rgba(255,255,255,0.10);
  border-radius: 34px;
  pointer-events: none;
}}
.content {{
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: {pad_top} {pad_side} {footer_bot} {pad_side};
  gap: {gap_main};
  text-align: center;
}}
.divider-top {{
  width: 820px;
  height: 2px;
  background: linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.48) 50%, rgba(255,255,255,0) 100%);
}}
.badge {{
  display: inline-flex;
  align-items: center;
  gap: 16px;
  padding: {"15px 34px" if is_story else "12px 28px"};
  border-radius: 999px;
  background: rgba(255,255,255,0.09);
  border: 2px solid rgba(37,211,102,0.58);
  font-size: {"29px" if is_story else "25px"};
  font-weight: 800;
  letter-spacing: 2px;
  color: #FFFFFF;
}}
.headline {{
  font-size: {hero_fs};
  font-weight: 900;
  line-height: 1.12;
  letter-spacing: -0.8px;
  color: #FFFFFF;
  max-width: 1010px;
}}
.headline .accent {{
  color: #FF8244;
  display: block;
}}
.subtitle {{
  font-size: {sub_fs};
  font-weight: 500;
  line-height: 1.38;
  color: #F1F5F9;
  max-width: 940px;
}}
.qr-card {{
  width: {card_w};
  background: #FFFFFF;
  border-radius: {qr_rad};
  padding: {qr_pad};
  box-shadow: 0 28px 72px rgba(8, 15, 34, 0.50);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: {"18px" if is_story else "12px"};
}}
.qr-wrap {{
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  overflow: hidden;
}}
.qr-meta {{
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}}
.qr-title {{
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-size: {"34px" if is_story else "27px"};
  font-weight: 900;
  color: #14213D;
}}
.dot-wa {{
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: #25D366;
  display: inline-block;
}}
.qr-sub {{
  font-size: {"27px" if is_story else "22px"};
  font-weight: 600;
  color: #334155;
}}
.cta-note {{
  font-size: {"33px" if is_story else "24px"};
  font-weight: 700;
  color: #FF8244;
  margin-top: -8px;
}}
.features {{
  display: flex;
  align-items: center;
  justify-content: center;
  gap: {"22px" if is_story else "18px"};
  flex-wrap: nowrap;
  padding: {"16px 26px" if is_story else "12px 22px"};
  border-top: 1.5px solid rgba(255,255,255,0.18);
  border-bottom: 1.5px solid rgba(255,255,255,0.18);
  font-size: {"29px" if is_story else "24px"};
  font-weight: 700;
  color: #F8FAFC;
  white-space: nowrap;
}}
.feat-sep {{
  color: #FF8244;
  font-weight: 900;
}}
.link-pill {{
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: {"18px 34px" if is_story else "14px 28px"};
  border-radius: 18px;
  background: rgba(11,19,36,0.72);
  border: 2px solid rgba(37,211,102,0.55);
  font-family: 'DejaVu Sans Mono', Consolas, monospace;
  font-size: {"28px" if is_story else "24px"};
  font-weight: 700;
  color: #FFFFFF;
  letter-spacing: 0.1px;
  white-space: nowrap;
}}
.footer {{
  margin-top: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  font-size: {"28px" if is_story else "24px"};
  font-weight: 600;
  color: rgba(226,232,240,0.88);
  letter-spacing: 0.3px;
}}
.footer-bar {{
  width: 170px;
  height: 5px;
  border-radius: 999px;
  background: #FF8244;
}}
</style></head>
<body>
  <div class="glow-orange"></div>
  <div class="glow-green"></div>
  <div class="frame"></div>
  <div class="content">
    <div class="divider-top"></div>
    <div class="badge">{wa_icon_svg}<span>CANAL OFICIAL NO WHATSAPP</span></div>
    <div class="headline">
      Tempo em Rio das Ostras
      <span class="accent">direto no seu WhatsApp.</span>
    </div>
    <div class="subtitle">
      Alertas oficiais, previsão diária e monitoramento em tempo real — 100% gratuito.
    </div>
    <div class="qr-card">
      <div class="qr-wrap">{qr_svg}</div>
      <div class="qr-meta">
        <div class="qr-title"><span class="dot-wa"></span>TEMPO em Rio das Ostras</div>
        <div class="qr-sub">Aponte a câmera para entrar</div>
      </div>
    </div>
    {"<div class='cta-note'>ou toque no link abaixo para seguir agora</div>" if is_story else ""}
    <div class="features">
      <span>Alertas INMET</span>
      <span class="feat-sep">·</span>
      <span>Previsão &amp; Calor</span>
      <span class="feat-sep">·</span>
      <span>Raios &amp; Estações</span>
    </div>
    <div class="link-pill">{WHATSAPP_CHANNEL_SHORT}</div>
    <div class="footer">
      <span>@tempoemriodasostras · Rio das Ostras - RJ</span>
      <div class="footer-bar"></div>
    </div>
  </div>
</body></html>"""

    tmp_png = OUTPUT_DIR / f"_whatsapp_{formato}_3x.png"
    _render_html_at_scale3(html, css_w, css_h, tmp_png, tag=f"whatsapp_{formato}")
    im = Image.open(tmp_png).convert("RGB")
    if im.size != (target_w, target_h):
        im = im.resize((target_w, target_h), Image.Resampling.LANCZOS)

    src_b = Image.open(blue_tpl_path).convert("RGB")
    logo_b = src_b.crop((600, 325, 2745, 1135))
    lw = 2040 if is_story else 1660
    lh = int(round(logo_b.height * (lw / logo_b.width)))
    logo_y = 265 if is_story else 165
    im.paste(logo_b.resize((lw, lh), Image.Resampling.LANCZOS), ((target_w - lw) // 2, logo_y))

    fname = "story_canal_whatsapp.png" if is_story else "post_canal_whatsapp.png"
    out_path = Path(out_dir) / fname
    im.save(out_path, format="PNG", optimize=False)

    meta = {
        "id": f"canal_whatsapp_{formato}",
        "categoria": "institucional",
        "grupo": "institucionais",
        "formato": formato,
        "titulo": "Canal Oficial no WhatsApp (Stories)" if is_story else "Canal Oficial no WhatsApp (Feed 4:5)",
        "subtitulo": (
            f"QR Code oficial do canal + convite moderno · {'Stories 9:16 (3375×6000)' if is_story else 'Post 4:5 (3375×4219)'}"
        ),
        "fonte": "TEMPO em Rio das Ostras · WhatsApp",
        "download_filename": "CANAL_WHATSAPP_STORY.png" if is_story else "CANAL_WHATSAPP_POST.png",
        "largura": target_w,
        "altura": target_h,
        "texto_resumo": f"Siga o canal oficial TEMPO em Rio das Ostras no WhatsApp e receba alertas, previsão diária e monitoramento em tempo real: {WHATSAPP_CHANNEL_URL}",
    }
    return out_path, meta

def generate_institutional_cards(blue_tpl_path, white_tpl_path, out_dir):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths, metas = [], []

    # 0. Canal Oficial no WhatsApp (Stories 9:16 + Feed 4:5 — QR Code oficial 6K)
    for wa_fmt in ("story", "post"):
        try:
            p_wa, m_wa = _generate_whatsapp_channel_card(blue_tpl_path, out_dir, formato=wa_fmt)
            paths.append(p_wa)
            metas.append(m_wa)
        except Exception as exc_wa:
            print(f"[AVISO] Falha ao gerar card WhatsApp ({wa_fmt}): {exc_wa}")

    # A. Slide Final Azul ("Curte, comenta e compartilha.")
    im_ca = Image.new("RGB", (POST_W, POST_H), BG_BLUE)
    src_b = Image.open(blue_tpl_path).convert("RGB")
    logo_b = src_b.crop((600, 325, 2745, 1135))
    lw = 2360
    lh = int(round(logo_b.height * (lw / logo_b.width)))
    im_ca.paste(logo_b.resize((lw, lh), Image.Resampling.LANCZOS), ((POST_W - lw) // 2, 1520))
    da = ImageDraw.Draw(im_ca)
    f_cta = ImageFont.truetype(FONT_REG, 118)
    _draw_centered_multiline(da, POST_W, 3720, ["Curte, comenta e compartilha."], f_cta, WHITE)
    p_ca = out_dir / "post_encerramento_azul.png"
    im_ca.save(p_ca, format="PNG", optimize=False)
    paths.append(p_ca)
    metas.append(
        {
            "id": "encerramento_azul",
            "categoria": "institucional",
            "grupo": "institucionais",
            "formato": "post",
            "titulo": "Encerramento Carrossel (Azul)",
            "subtitulo": "Slide final 'Curte, comenta e compartilha.' · Modelo Azul 4:5 (3375×4219)",
            "fonte": "TEMPO em Rio das Ostras",
            "download_filename": "ENCERRAMENTO_AZUL_POST.png",
            "largura": POST_W,
            "altura": POST_H,
            "texto_resumo": "Curte, comenta e compartilha.",
        }
    )

    # B. Slide Final Branco ("Curte, comenta e compartilha.")
    im_cb = Image.new("RGB", (POST_W, POST_H), WHITE)
    src_w = Image.open(white_tpl_path).convert("RGB")
    logo_w = src_w.crop((680, 290, 2790, 1120))
    lw_w = 2360
    lh_w = int(round(logo_w.height * (lw_w / logo_w.width)))
    im_cb.paste(logo_w.resize((lw_w, lh_w), Image.Resampling.LANCZOS), ((POST_W - lw_w) // 2, 1500))
    db = ImageDraw.Draw(im_cb)
    _draw_centered_multiline(db, POST_W, 3720, ["Curte, comenta e compartilha."], f_cta, BLUE)
    p_cb = out_dir / "post_encerramento_branco.png"
    im_cb.save(p_cb, format="PNG", optimize=False)
    paths.append(p_cb)
    metas.append(
        {
            "id": "encerramento_branco",
            "categoria": "institucional",
            "grupo": "institucionais",
            "formato": "post",
            "titulo": "Encerramento Carrossel (Branco)",
            "subtitulo": "Slide final 'Curte, comenta e compartilha.' · Modelo Branco 4:5 (3375×4219)",
            "fonte": "TEMPO em Rio das Ostras",
            "download_filename": "ENCERRAMENTO_BRANCO_POST.png",
            "largura": POST_W,
            "altura": POST_H,
            "texto_resumo": "Curte, comenta e compartilha.",
        }
    )

    # C. Post Informativo de Fontes Oficiais (limpo sem marca d'água Canva)
    im_inf = _build_post_white_template(white_tpl_path, with_footer=False)
    di = ImageDraw.Draw(im_inf)
    f_it = ImageFont.truetype(FONT_BOLD, 134)
    _draw_centered_multiline(di, POST_W, 740, ["INFORMATIVO:"], f_it, BLUE)

    inf_paras = [
        "Seriedade e responsabilidade com a informação são prioridades por aqui.\n"
        "Por isso, se faz necessário reforçar que: **TODAS** as previsões e dados compartilhados pela página "
        "são exclusivamente retirados dos sites oficiais e nacionais de Meteorologia.",
        "**Quais são essas fontes?**\n"
        "INMET, CPTEC, CHM (Marinha), CEMADEN, INEA e acesso aos dados coletados nas estações instaladas por "
        "estes mesmos órgãos pela cidade.",
        "@@Nada de achismos ou fontes duvidosas.@@ Aqui você encontra dados confiáveis em resumo, com a verdade "
        "sobre o Tempo e Clima de Rio das Ostras.",
    ]
    # Quebras manuais dentro dos parágrafos
    inf_split = []
    for p in inf_paras:
        inf_split.extend(p.split("\n"))

    _draw_rich_paragraphs_block(
        di,
        inf_split,
        x_left=240,
        x_right=POST_W - 240,
        avail_top=1040,
        avail_bot=3660,
        base_color=BLUE,
        bold_color=BLUE,
        orange_color=ORANGE,
        fs_range=(108, 76, -2),
        line_mult=1.34,
        para_mult=0.72,
        justify=True,
        center_vertical=True,
    )
    f_cta_i = ImageFont.truetype(FONT_REG, 110)
    _draw_centered_multiline(di, POST_W, 3830, ["Curte, comenta e compartilha."], f_cta_i, BLUE)

    p_inf = out_dir / "post_informativo_fontes.png"
    im_inf.save(p_inf, format="PNG", optimize=False)
    paths.append(p_inf)
    metas.append(
        {
            "id": "informativo_fontes",
            "categoria": "institucional",
            "grupo": "institucionais",
            "formato": "post",
            "titulo": "Informativo — Fontes Oficiais",
            "subtitulo": "Card institucional permanente · Post 4:5 (3375×4219)",
            "fonte": "INMET, CPTEC, CHM, CEMADEN e INEA",
            "download_filename": "INFORMATIVO_FONTES_OFICIAIS.png",
            "largura": POST_W,
            "altura": POST_H,
            "texto_resumo": "TODAS as previsões e dados compartilhados pela página são exclusivamente retirados dos sites oficiais: INMET, CPTEC, CHM (Marinha), CEMADEN e INEA.",
        }
    )

    # D. Cartão Horizontal do Portal
    src_cartao = TEMPLATES_DIR / "master_cartao_tempoemro.png"
    if src_cartao.exists():
        im_card = Image.open(src_cartao).convert("RGBA")
        # Mantém a arte nítida em 3x (3150x1800) fundo azul #283964 sólido sem transparência inesperada
        bg_card = Image.new("RGB", im_card.size, BG_BLUE)
        bg_card.paste(im_card, (0, 0), im_card)
        cw_hd, ch_hd = im_card.width * 3, im_card.height * 3
        bg_hd = bg_card.resize((cw_hd, ch_hd), Image.Resampling.LANCZOS)
        p_card = out_dir / "cartao_portal.png"
        bg_hd.save(p_card, format="PNG", optimize=False)
        paths.append(p_card)
        metas.append(
            {
                "id": "cartao_portal",
                "categoria": "institucional",
                "grupo": "institucionais",
                "formato": "cartao",
                "titulo": "Cartão Oficial do Portal (@tempoemriodasostras)",
                "subtitulo": "Identidade horizontal para capa e redes · PNG Alta Resolução",
                "fonte": "TEMPO em Rio das Ostras",
                "download_filename": "CARTAO_TEMPO_EM_RIO_DAS_OSTRAS.png",
                "largura": cw_hd,
                "altura": ch_hd,
                "texto_resumo": "PREVISÃO DO TEMPO — Monitoramento e Análises Atmosféricas • @tempoemriodasostras • @tempoemro",
            }
        )

    return paths, metas


# ==============================================================================
# 9. NOTAS TÉCNICAS INMET — DESTAQUE, PAINEL EL NIÑO/LA NIÑA & DESTAQUES DO MÊS
# ==============================================================================
def _draw_prognostico_footer(draw, canvas_w, y_source, y_cta, source_line, color, fs_src=62, fs_cta=76):
    f_src = ImageFont.truetype(FONT_REG, fs_src)
    f_cta = ImageFont.truetype(FONT_BOLD, fs_cta)
    _draw_centered_multiline(draw, canvas_w, y_source, [source_line], f_src, color, line_mult=1.2)
    _draw_centered_multiline(draw, canvas_w, y_cta, ["Curte, comenta e compartilha."], f_cta, ORANGE, line_mult=1.2)


def _wrap_title_lines(title: str, max_chars: int = 28) -> list[str]:
    words = title.split()
    lines, cur = [], []
    for w in words:
        cand = " ".join(cur + [w])
        if cur and len(cand) > max_chars:
            lines.append(" ".join(cur))
            cur = [w]
        else:
            cur.append(w)
    if cur:
        lines.append(" ".join(cur))
    return lines[:3]


def generate_nota_tecnica_cards(blue_tpl_path, notas_data, out_dir):
    """
    Gera Post 4:5 e Story 9:16 de destaque editorial do INMET (Nota Técnica ou Informativo)
    SOMENTE quando houver item vigente relevante para RJ/Sudeste. Sem item relevante, retorna listas vazias.
    """
    dest = (notas_data or {}).get("destaque_editorial_vigente") or (notas_data or {}).get("nota_destaque_vigente")
    if not dest or not dest.get("vigente") or dest.get("relevancia_ro") not in ("rj_direto", "sudeste"):
        return [], []

    is_info = dest.get("tipo_editorial") == "informativo"
    has_dedup = bool((dest.get("deduplicacao") or {}).get("ativo"))
    doc_label_upper = "INFORMATIVO INMET" if is_info else "NOTA TÉCNICA INMET"
    doc_label = "Informativo do INMET" if is_info else "Nota Técnica do INMET"
    doc_short = "Informativo" if is_info else "Nota"
    doc_ref_em = "no informativo" if is_info else "na nota"
    doc_pub_txt = "Informativo publicado em" if is_info else "Nota Técnica publicada em"
    if has_dedup:
        doc_label = "Nota Técnica e Informativo do INMET"
        doc_pub_txt = "Nota Técnica e Informativo publicados em"

    titulo = str(dest.get("titulo") or doc_label).strip()
    validade = str(dest.get("validade_label") or "").strip()
    pub_curta = str(dest.get("publicado_data_brt") or "").strip()
    regioes = ", ".join((dest.get("regioes_citadas") or ["Região Sudeste"])[:3])
    sistemas = ", ".join((dest.get("sistemas") or [])[:4])
    resumo = str(dest.get("resumo_regiao") or "").strip()
    cruz_txt = str(((notas_data or {}).get("cruzamento_portal") or {}).get("texto") or "").strip()

    is_verao_prog = (not is_info) and dest.get("tipo") == "prognostico_sazonal" and ("verão" in titulo.lower() or "verao" in titulo.lower())
    painel_enos = (notas_data or {}).get("painel_enos") or {}

    if is_verao_prog:
        anom_n34 = (painel_enos.get("anomalia_nino34") or "+2,29°C").replace(" °C", "°C")
        paras = [
            (
                f"**Período e El Niño:** o verão começa em 21/12 às 17h50 e vai até 20/03 às 17h25. "
                f"No Pacífico Equatorial, o @@El Niño@@ aproxima-se do pico (Niño 3.4 em @@{anom_n34}@@), "
                "com 49% de chance de intensidade forte e 32% de muito forte no trimestre jan–mar/2027 (NOAA/CPC)."
            ),
            (
                "**Previsão oficial INMET/INPE (Sudeste e RJ):** o consenso climático aponta **chuvas acima da média** "
                "em todos os estados do Sudeste — com risco de episódios de ZCAS gerando volumes expressivos — "
                "e **temperaturas acima da média** em toda a região, com desvios positivos de até @@+2,0°C@@."
            ),
            (
                "**Avaliação para Rio das Ostras:** os mapas oficiais JFM/2027 indicam anomalia positiva de chuva "
                "no litoral fluminense (faixa de +50 a +100 mm no trimestre) e calor persistente. A tendência local é de "
                "tardes muito quentes e abafadas (sensação térmica elevada), intercaladas com pancadas de verão, "
                "trovoadas e episódios de chuva forte por ZCAS e frentes frias — exigindo atenção ao **Rio Jundiá**, "
                "áreas alagáveis e avisos diários."
            ),
            (
                "**Importante:** trata-se de tendência climática para o trimestre, não previsão de um dia específico. "
                "Acompanhe diariamente o boletim e os alertas do portal."
            ),
        ]
        source_line = f"Fonte: Nota Técnica Conjunta INMET/INPE ({pub_curta or '18/12/2026'}) · Avaliação: Rio das Ostras"
        title_lines = ["PROGNÓSTICO CLIMÁTICO", "VERÃO 2026/2027 · RIO DAS OSTRAS"]
    else:
        p1 = f"@@Validade / Cenário:@@ {validade}. Regiões citadas: {regioes}."
        if sistemas:
            p1 += f" Sistemas abordados {doc_ref_em}: @@{sistemas}@@."
        p2 = resumo
        p3 = (
            f"@@Para Rio das Ostras e região:@@ trata-se de referência oficial de escala regional ({doc_label}); "
            f"acompanhe a previsão diária e os avisos vigentes no portal para o detalhamento hora a hora."
        )
        if cruz_txt and len(cruz_txt) < 290:
            p3 = f"@@Cruzamento local:@@ {cruz_txt}"
        paras = [p1, p2, p3]
        source_line = f"Fonte: INMET — {doc_pub_txt} {pub_curta or '--'} · portal.inmet.gov.br"
        title_lines = [doc_label_upper] + _wrap_title_lines(titulo.upper(), max_chars=28)

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths, metas = [], []

    for formato in ("post", "story"):
        is_story = formato == "story"
        if is_story:
            im = Image.open(blue_tpl_path).convert("RGB")
            arr = np.array(im)
            arr[1220:5735, :, :] = BG_BLUE
            im = Image.fromarray(arr)
            w, h = STORY_W, STORY_H
            y_title = 1320
            avail_top = 1320 + len(title_lines) * 128 + 110
            avail_bot = 5280
            y_src, y_cta = 5365, 5505
            fs_title, fs_range = 96, (98, 68, -2)
            x_pad = 180
            web_name = "nota_tecnica_story.png"
        else:
            im = _build_post_blue_template(blue_tpl_path, with_footer=False)
            w, h = POST_W, POST_H
            y_title = 680
            avail_top = 680 + len(title_lines) * 116 + 75
            avail_bot = 3680
            y_src, y_cta = 3760, 3895
            fs_title, fs_range = 88, (88, 62, -2)
            x_pad = 165
            web_name = "nota_tecnica_post.png"

        draw = ImageDraw.Draw(im)
        f_t = ImageFont.truetype(FONT_BOLD, fs_title)
        _draw_centered_multiline(draw, w, y_title, title_lines, f_t, WHITE, line_mult=1.26)

        _draw_rich_paragraphs_block(
            draw,
            paras,
            x_left=x_pad,
            x_right=w - x_pad,
            avail_top=avail_top,
            avail_bot=avail_bot,
            base_color=WHITE,
            bold_color=WHITE,
            orange_color=ORANGE,
            fs_range=(84, 56, -2) if (is_verao_prog and not is_story) else ((94, 64, -2) if is_verao_prog else fs_range),
            line_mult=1.32 if is_verao_prog else 1.35,
            para_mult=0.82 if is_verao_prog else 0.95,
            justify=True,
            center_vertical=True,
        )
        _draw_prognostico_footer(
            draw,
            w,
            y_src,
            y_cta,
            source_line,
            WHITE,
            fs_src=56 if not is_story else 64,
            fs_cta=74 if not is_story else 86,
        )

        out_p = out_dir / web_name
        im.save(out_p, format="PNG", optimize=False)
        paths.append(out_p)
        dl_prefix = "PROGNOSTICO_VERAO_RIO_DAS_OSTRAS" if is_verao_prog else ("INFORMATIVO_INMET" if is_info else "NOTA_TECNICA_INMET")
        card_titulo = (
            f"Prognóstico de Verão 2026/2027 — Avaliação para Rio das Ostras"
            if is_verao_prog
            else f"{'Informativo INMET' if is_info else 'Nota Técnica INMET'} — {titulo}"
        )
        card_sub = (
            f"Resumo oficial INMET/INPE ({pub_curta}) + avaliação local · {'Story 9:16 (3375×6000)' if is_story else 'Post 4:5 (3375×4219)'}"
            if is_verao_prog
            else f"{validade} · {doc_short} de {pub_curta} · {'Story 9:16 (3375×6000)' if is_story else 'Post 4:5 (3375×4219)'}"
        )
        metas.append({
            "id": f"nota_tecnica_{formato}",
            "categoria": "nota_tecnica",
            "grupo": "notas_tecnicas_inmet",
            "formato": formato,
            "titulo": card_titulo,
            "subtitulo": card_sub,
            "fonte": f"INMET / INPE ({doc_label} · {pub_curta})",
            "download_filename": f"{dl_prefix}_{formato.upper()}_{pub_curta.replace('/', '-')}.png",
            "largura": w,
            "altura": h,
            "texto_resumo": " ".join(paras).replace("@@", ""),
        })
    return paths, metas


def _load_cptec_monitoramento_brasil():
    """Carrega data/cptec_monitoramento_brasil.json se existir e estiver válido (não desatualizado)."""
    try:
        import json as _json
        p = Path(__file__).resolve().parent.parent / "data/cptec_monitoramento_brasil.json"
        if not p.exists():
            return None
        d = _json.loads(p.read_text(encoding="utf-8"))
        if d.get("desatualizado") or not d.get("ultimo_mes_fechado"):
            return None
        return d
    except Exception:
        return None


def generate_el_nino_cards(blue_tpl_path, now_brt, out_dir, notas_data=None):
    """
    Atualiza o Painel El Niño / La Niña em Post 4:5 e Story 9:16 combinando
    NOAA CPC, Nota Técnica oficial do INMET sobre ENOS e Monitoramento Brasil CPTEC/INPE.
    """
    enso_noaa = _fetch_live_noaa_enso()
    painel = (notas_data or {}).get("painel_enos") or {}
    cptec_mon = _load_cptec_monitoramento_brasil()
    mes_nome = MONTHS_PT[now_brt.month].upper()
    ano = now_brt.year

    fase_raw = str(painel.get("fase") or "").strip()
    if not fase_raw or fase_raw.lower() == "indefinida":
        fase = "El Niño" if "niño" in str(enso_noaa.get("fase", "")).lower() or "+" in str(enso_noaa.get("nino34", "+")) else "Neutralidade"
    else:
        fase = fase_raw
    anom = (painel.get("anomalia_nino34") or enso_noaa.get("nino34") or "").replace(" °C", "°C")
    tend = painel.get("intensidade_tendencia") or f"intensidade {enso_noaa.get('fase', 'forte a muito forte')}"
    chuva_se = painel.get("tendencia_sudeste_chuva")
    temp_se = painel.get("tendencia_sudeste_temp")
    nota_data = painel.get("fonte_nota_data_curta") or now_brt.strftime("%d/%m/%Y")
    nota_tit = painel.get("fonte_nota_titulo") or "Boletim ENOS INMET"
    boletim_en = painel.get("boletim_painel_titulo")

    p1 = (
        f"O monitoramento conjunto do INMET, INPE e NOAA/CPC confirma a fase atual de @@{fase}@@ no Oceano Pacífico Equatorial"
        + (f", com anomalia de temperatura da superfície do mar de @@{anom}@@ na região Niño 3.4" if anom else "")
        + f". A tendência probabilística aponta {tend}."
    )
    if chuva_se or temp_se:
        p2 = " ".join(x for x in (chuva_se, temp_se) if x)
        p2 = p2.replace("Na Região Sudeste,", "**Para o Sudeste e Rio de Janeiro:**")
    else:
        p2 = (
            f"**Para o Sudeste e Rio de Janeiro:** o cenário de {fase} tende a favorecer períodos mais quentes "
            "e episódios irregulares de chuva forte típicos da estação, conforme os boletins oficiais do INMET."
        )
    cptec_clause = ""
    cptec_src = ""
    if cptec_mon:
        fech = cptec_mon.get("ultimo_mes_fechado") or {}
        per_c = fech.get("periodo_label") or ""
        rp = (fech.get("precipitacao_merge") or {}).get("rio_das_ostras") or {}
        rtx = (fech.get("temperatura_maxima_samet") or {}).get("rio_das_ostras") or {}
        rtn = (fech.get("temperatura_minima_samet") or {}).get("rio_das_ostras") or {}
        if per_c and rp.get("anomalia_mm") is not None and rtn.get("anomalia_c") is not None:
            _fs = lambda v, dec=1: f"{'+' if float(v) > 0 else ''}{float(v):.{dec}f}".replace(".", ",")
            cptec_clause = (
                f"**Monitoramento CPTEC/INPE ({per_c} · Rio das Ostras):** "
                f"anomalia de chuva de {_fs(rp['anomalia_mm'], 1)} mm ({_fs(rp.get('anomalia_pct', 0), 0)}%), "
                f"Tmáx {_fs(rtx.get('anomalia_c', 0), 1)}°C e Tmín {_fs(rtn['anomalia_c'], 1)}°C frente à normal histórica."
            )
            cptec_src = f" · CPTEC/INPE ({per_c})"

    p3 = (
        (cptec_clause + " " if cptec_clause else "")
        + "**Importante:** tendência climática não é previsão do dia; acompanhe os boletins diários do portal."
    )

    source_line = f"Fontes: INMET (Nota {nota_data}) · NOAA/CPC{cptec_src}"

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths, metas = [], []

    for formato in ("post", "story"):
        is_story = formato == "story"
        if is_story:
            im = Image.open(blue_tpl_path).convert("RGB")
            arr = np.array(im)
            arr[1220:5735, :, :] = BG_BLUE
            im = Image.fromarray(arr)
            w, h = STORY_W, STORY_H
            y_title, avail_top, avail_bot = 1320, 1740, 5260
            y_src, y_cta = 5360, 5505
            fs_title, fs_range = 102, (98, 70, -2)
            x_pad = 180
            web_name = "elnino_story.png"
            cid = "elnino_mensal_story"
        else:
            im = _build_post_blue_template(blue_tpl_path, with_footer=False)
            w, h = POST_W, POST_H
            y_title, avail_top, avail_bot = 690, 1060, 3670
            y_src, y_cta = 3755, 3895
            fs_title, fs_range = 94, (90, 64, -2)
            x_pad = 160
            web_name = "elnino_post.png"
            cid = "elnino_mensal"

        draw = ImageDraw.Draw(im)
        f_t = ImageFont.truetype(FONT_BOLD, fs_title)
        _draw_centered_multiline(
            draw,
            w,
            y_title,
            [f"PAINEL {fase.upper()} / LA NIÑA", f"TENDÊNCIA CLIMÁTICA · {mes_nome}/{ano}"],
            f_t,
            WHITE,
            line_mult=1.30,
        )
        _draw_rich_paragraphs_block(
            draw,
            [p1, p2, p3],
            x_left=x_pad,
            x_right=w - x_pad,
            avail_top=avail_top,
            avail_bot=avail_bot,
            base_color=WHITE,
            bold_color=WHITE,
            orange_color=ORANGE,
            fs_range=fs_range,
            line_mult=1.35,
            para_mult=0.95,
            justify=True,
            center_vertical=True,
        )
        _draw_prognostico_footer(
            draw,
            w,
            y_src,
            y_cta,
            source_line,
            WHITE,
            fs_src=54 if not is_story else 62,
            fs_cta=74 if not is_story else 86,
        )
        out_p = out_dir / web_name
        im.save(out_p, format="PNG", optimize=False)
        paths.append(out_p)
        metas.append({
            "id": cid,
            "categoria": "mensal",
            "grupo": "mensal_elnino",
            "formato": formato,
            "titulo": f"Painel {fase} / La Niña — {MONTHS_PT[now_brt.month].capitalize()}/{ano}",
            "subtitulo": f"Tendência climática ({nota_tit}, {nota_data}) · {'Story 9:16 (3375×6000)' if is_story else 'Post 4:5 (3375×4219)'}",
            "fonte": f"INMET / INPE ({nota_data}) & NOAA CPC",
            "download_filename": f"PAINEL_ENOS_{mes_nome}_{ano}_{formato.upper()}.png",
            "largura": w,
            "altura": h,
            "texto_resumo": f"{p1} {p2} {p3}".replace("@@", ""),
        })
    return paths, metas


def generate_destaques_mes_cards(white_tpl_path, now_brt, historico_data, notas_data, jundia_data, out_dir):
    """
    Gera Post 4:5 e Story 9:16 dos Destaques Meteorológicos do último mês fechado,
    combinando exclusivamente números reais coletados pelo portal em Rio das Ostras
    com a nota oficial 'Destaques Meteorológicos' do INMET. Nunca estima dados ausentes.
    """
    # Último mês fechado (ex.: em dez/2026 -> 2026-11)
    first_of_cur = now_brt.replace(day=1)
    last_closed_dt = first_of_cur - timedelta(days=1)
    target_ym = last_closed_dt.strftime("%Y-%m")
    target_mes_cap = MONTHS_PT[last_closed_dt.month].capitalize()
    target_mes_up = MONTHS_PT[last_closed_dt.month].upper()
    target_ano = last_closed_dt.year
    expected_days = last_closed_dt.day

    resumos = list((historico_data or {}).get("resumo_mensal") or [])
    m_rec = next((r for r in resumos if r.get("ano_mes") == target_ym), None)
    nota_mes = (notas_data or {}).get("destaque_mensal_inmet") or {}

    if not m_rec and not nota_mes:
        return [], []

    # Verifica nível máximo do Rio Jundiá naquele mês fechado (somente se houver registros reais no arquivo!)
    jundia_max_m = None
    jundia_cobertura = False
    try:
        series = (jundia_data or {}).get("serie_horaria") or (jundia_data or {}).get("leituras") or []
        vals_j = []
        for pt in series:
            ts = str(pt.get("datetime_brt") or pt.get("data_hora") or "")
            if ts.startswith(target_ym):
                nv = pt.get("nivel") if pt.get("nivel") is not None else pt.get("nivel_m")
                if isinstance(nv, (int, float)):
                    vals_j.append(float(nv))
        if vals_j:
            jundia_max_m = max(vals_j)
            jundia_cobertura = True
    except Exception:
        pass

    paras = []
    if m_rec:
        dias_reg = int(m_rec.get("dias_registrados") or 0)
        completo = dias_reg >= expected_days - 1
        cob_txt = f"{dias_reg}/{expected_days} dias completos" if completo else f"cobertura parcial ({dias_reg} de {expected_days} dias coletados)"
        chuva_med = m_rec.get("chuva_total_media_mm")
        dias_ch = m_rec.get("dias_com_chuva")
        maior_est = m_rec.get("chuva_maior_estacao_nome")
        maior_mm = m_rec.get("chuva_maior_estacao_mm")
        dia_ch = m_rec.get("dia_mais_chuvoso")
        tmin = m_rec.get("temp_min_c")
        tmax = m_rec.get("temp_max_c")
        raj_det = m_rec.get("vento_rajada_max_detalhe")

        _f1 = lambda v: f"{v:.1f}".replace(".", ",")
        _f2 = lambda v: f"{v:.2f}".replace(".", ",")
        dia_ch_pt = str(dia_ch).replace(".", ",") if dia_ch else ""
        raj_det_pt = str(raj_det).replace(".", ",") if raj_det else ""
        p1 = (
            f"**Rio das Ostras ({cob_txt}):** a rede local monitorada pelo portal acumulou média de "
            f"@@{_f1(chuva_med)} mm@@ em {dias_ch} dias com chuva"
            + (f", com pico mensal de **{_f1(maior_mm)} mm** em {maior_est}" if (maior_mm is not None and maior_est) else "")
            + (f". Dia mais chuvoso: {dia_ch_pt}." if dia_ch_pt else ".")
        )
        p2_parts = []
        if tmin is not None and tmax is not None:
            p2_parts.append(f"**Extremos registrados na cidade:** temperaturas entre {_f1(tmin)}°C e @@{_f1(tmax)}°C@@")
        if raj_det_pt:
            p2_parts.append(f"rajada máxima de **{raj_det_pt}**")
        if jundia_cobertura and jundia_max_m is not None:
            p2_parts.append(f"pico de nível do Rio Jundiá em {_f2(jundia_max_m)} m")
        else:
            p2_parts.append("série mensal completa do Rio Jundiá não disponível neste fechamento (sem estimativa)")
        p2 = "; ".join(p2_parts) + "."

        sis = str(m_rec.get("sistema_atuante_mes") or "").strip()
        if sis:
            p2 += f" {sis}"
        paras.extend([p1, p2])
    else:
        paras.append(
            f"**Registro local em {target_mes_cap}/{target_ano}:** base mensal local incompleta no portal para este mês; "
            "nenhum número local foi estimado."
        )

    cptec_mon = _load_cptec_monitoramento_brasil()
    cptec_added = False
    if cptec_mon:
        fech = cptec_mon.get("ultimo_mes_fechado") or {}
        if fech.get("ano_mes") == target_ym:
            rp = (fech.get("precipitacao_merge") or {}).get("rio_das_ostras") or {}
            rtx = (fech.get("temperatura_maxima_samet") or {}).get("rio_das_ostras") or {}
            rtn = (fech.get("temperatura_minima_samet") or {}).get("rio_das_ostras") or {}
            if rp.get("anomalia_mm") is not None and rtn.get("anomalia_c") is not None:
                _fs = lambda v, dec=1: f"{'+' if float(v) > 0 else ''}{float(v):.{dec}f}".replace(".", ",")
                paras.append(
                    f"**Anomalia Climática CPTEC/INPE ({target_mes_cap}/{target_ano} · célula Rio das Ostras):** "
                    f"chuva de {_fs(rp['anomalia_mm'], 1)} mm ({_fs(rp.get('anomalia_pct', 0), 1)}% sobre a normal 1998–2024), "
                    f"Tmáx {_fs(rtx.get('anomalia_c', 0), 1)}°C e Tmín {_fs(rtn['anomalia_c'], 1)}°C (normal 2000–2023). "
                    "Balanço climático mensal (não é previsão do dia)."
                )
                cptec_added = True

    if nota_mes and nota_mes.get("resumo_regiao"):
        pub_m = nota_mes.get("publicado_data_brt") or "--"
        paras.append(
            f"**Balanço oficial INMET ({pub_m}):** {nota_mes['resumo_regiao']}"
        )

    nota_pub = nota_mes.get("publicado_data_brt") or now_brt.strftime("%d/%m/%Y")
    cptec_tag = " · CPTEC/INPE (MERGE/SAMeT)" if cptec_added else ""
    source_line = f"Fontes: Rede Local RO · INMET ({nota_pub}){cptec_tag}"

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths, metas = [], []

    for formato in ("post", "story"):
        is_story = formato == "story"
        if is_story:
            im = _build_story_white_blank_template(white_tpl_path, with_footer=False)
            w, h = STORY_W, STORY_H
            y_title, avail_top, avail_bot = 1310, 1730, 5260
            y_src, y_cta = 5360, 5505
            fs_title, fs_range = 98, (94, 66, -2)
            x_pad = 180
            web_name = "destaques_mes_story.png"
        else:
            im = _build_post_white_template(white_tpl_path, with_footer=False)
            w, h = POST_W, POST_H
            y_title, avail_top, avail_bot = 685, 1055, 3670
            y_src, y_cta = 3755, 3895
            fs_title, fs_range = 90, (84, 58, -2)
            x_pad = 160
            web_name = "destaques_mes_post.png"

        draw = ImageDraw.Draw(im)
        f_t = ImageFont.truetype(FONT_BOLD, fs_title)
        _draw_centered_multiline(
            draw,
            w,
            y_title,
            ["DESTAQUES METEOROLÓGICOS", f"{target_mes_up} DE {target_ano} · RIO DAS OSTRAS"],
            f_t,
            BLUE,
            line_mult=1.28,
        )
        _draw_rich_paragraphs_block(
            draw,
            paras,
            x_left=x_pad,
            x_right=w - x_pad,
            avail_top=avail_top,
            avail_bot=avail_bot,
            base_color=BLUE,
            bold_color=BLUE,
            orange_color=ORANGE,
            fs_range=fs_range,
            line_mult=1.34,
            para_mult=0.90,
            justify=True,
            center_vertical=True,
        )
        _draw_prognostico_footer(
            draw,
            w,
            y_src,
            y_cta,
            source_line,
            BLUE,
            fs_src=52 if not is_story else 60,
            fs_cta=74 if not is_story else 86,
        )

        out_p = out_dir / web_name
        im.save(out_p, format="PNG", optimize=False)
        paths.append(out_p)
        metas.append({
            "id": f"destaques_mes_{formato}",
            "categoria": "destaques_mes",
            "grupo": "destaques_mensais",
            "formato": formato,
            "titulo": f"Destaques Meteorológicos — {target_mes_cap}/{target_ano}",
            "subtitulo": f"Fechamento mensal (Rede Local + INMET) · {'Story 9:16 (3375×6000)' if is_story else 'Post 4:5 (3375×4219)'}",
            "fonte": f"Rede Rio das Ostras & INMET ({nota_pub})",
            "download_filename": f"DESTAQUES_{target_mes_up}_{target_ano}_{formato.upper()}.png",
            "largura": w,
            "altura": h,
            "texto_resumo": " ".join(paras).replace("@@", ""),
        })
    return paths, metas
# ==============================================================================
# 10. MUDANÇA DE ESTAÇÃO — POST 4:5 & STORY 9:16 (4 ESTAÇÕES · AUTOMÁTICO)
# ==============================================================================
# Datas e horários oficiais (BRT) das mudanças de estação no Hemisfério Sul (INMET / ON)
_SEASON_EVENTS_BRT = {
    2026: [
        ("outono", 3, 20, "11h46", "20/03/2026 às 11h46", "21/06/2026 às 05h24", "2026"),
        ("inverno", 6, 21, "05h24", "21/06/2026 às 05h24", "22/09/2026 às 21h05", "2026"),
        ("primavera", 9, 22, "21h05", "22/09/2026 às 21h05", "21/12/2026 às 17h50", "2026"),
        ("verao", 12, 21, "17h50", "21/12/2026 às 17h50", "20/03/2027 às 17h25", "2026/2027"),
    ],
    2027: [
        ("outono", 3, 20, "17h25", "20/03/2027 às 17h25", "21/06/2027 às 11h11", "2027"),
        ("inverno", 6, 21, "11h11", "21/06/2027 às 11h11", "23/09/2027 às 02h46", "2027"),
        ("primavera", 9, 23, "02h46", "23/09/2027 às 02h46", "21/12/2027 às 23h42", "2027"),
        ("verao", 12, 21, "23h42", "21/12/2027 às 23h42", "20/03/2028 às 23h17", "2027/2028"),
    ],
    2028: [
        ("outono", 3, 20, "23h17", "20/03/2028 às 23h17", "20/06/2028 às 17h02", "2028"),
        ("inverno", 6, 20, "17h02", "20/06/2028 às 17h02", "22/09/2028 às 08h45", "2028"),
        ("primavera", 9, 22, "08h45", "22/09/2028 às 08h45", "21/12/2028 às 05h19", "2028"),
        ("verao", 12, 21, "05h19", "21/12/2028 às 05h19", "20/03/2029 às 05h01", "2028/2029"),
    ],
}


def resolve_season_change_window(now_brt, days_before=2, days_after=10):
    """
    Retorna os dados da mudança de estação ativa se `now_brt` estiver entre
    `days_before` dias antes e `days_after` dias depois de um equinócio/solstício.
    Fora da janela, retorna None (nenhuma arte gerada).
    """
    today = now_brt.date() if hasattr(now_brt, "date") else now_brt
    candidates = []
    for yr in (today.year - 1, today.year, today.year + 1):
        evs = _SEASON_EVENTS_BRT.get(yr)
        if not evs:
            evs = [
                ("outono", 3, 20, "", f"20/03/{yr}", f"21/06/{yr}", str(yr)),
                ("inverno", 6, 21, "", f"21/06/{yr}", f"22/09/{yr}", str(yr)),
                ("primavera", 9, 22, "", f"22/09/{yr}", f"21/12/{yr}", str(yr)),
                ("verao", 12, 21, "", f"21/12/{yr}", f"20/03/{yr + 1}", f"{yr}/{yr + 1}"),
            ]
        for slug, mo, dy, hhmm, ini_lbl, fim_lbl, ciclo in evs:
            ev_date = datetime(yr, mo, dy).date()
            delta = (today - ev_date).days
            if -days_before <= delta <= days_after:
                candidates.append({
                    "slug": slug,
                    "ano": yr,
                    "ciclo": ciclo,
                    "data_iso": ev_date.isoformat(),
                    "data_br": ev_date.strftime("%d/%m/%Y"),
                    "hora_brt": hhmm,
                    "inicio_label": ini_lbl,
                    "fim_label": fim_lbl,
                    "delta_dias": delta,
                })
    if not candidates:
        return None
    candidates.sort(key=lambda c: abs(c["delta_dias"]))
    return candidates[0]


def generate_mudanca_estacao_cards(white_tpl_path, now_brt, notas_data, out_dir):
    """
    Gera Post 4:5 e Story 9:16 comemorativo e informativo a cada mudança de estação
    (Verão, Outono, Inverno e Primavera) com características climáticas, dicas práticas
    e orientações para Rio das Ostras. Fora da janela da mudança, retorna listas vazias.
    """
    ev = resolve_season_change_window(now_brt)
    if not ev:
        return [], []

    slug = ev["slug"]
    ciclo = ev["ciclo"]
    ini_lbl = ev["inicio_label"]
    fim_lbl = ev["fim_label"]
    painel_enos = (notas_data or {}).get("painel_enos") or {}
    enos_fase = painel_enos.get("fase")

    if slug == "verao":
        est_nome = "Verão"
        title_lines = [f"CHEGADA DO VERÃO {ciclo}", "RIO DAS OSTRAS · DICAS E ORIENTAÇÕES"]
        enos_clause = (
            f" Sob influência de **{enos_fase}**, o prognóstico INMET/INPE aponta temperaturas até +2,0°C acima da média "
            "e chuvas acima da média no Sudeste/RJ, com possibilidade de episódios de ZCAS."
            if enos_fase in ("El Niño", "La Niña")
            else " O prognóstico sazonal INMET/INPE reforça atenção para episódios de ZCAS e tempestades típicas da estação."
        )
        paras = [
            (
                f"**Chegada oficial:** o verão começa em @@{ini_lbl}@@ e segue até {fim_lbl}. "
                "Com dias mais longos e maior radiação solar, a estação em Rio das Ostras traz calor intenso, "
                "alto índice UV e pancadas de chuva com trovoadas, sobretudo entre a tarde e a noite."
            ),
            (
                f"**Cenário da estação:** espere tardes muito quentes e abafadas intercaladas com mudanças rápidas no tempo.{enos_clause}"
            ),
            (
                "**Dicas de saúde e bem-estar:** hidrate-se ao longo de todo o dia, evite exercícios físicos ao ar livre "
                "entre **11h e 15h**, use protetor solar, óculos escuros e roupas leves, e redobre o cuidado com "
                "crianças, idosos e animais nos dias de sensação térmica elevada."
            ),
            (
                "**Orientações na cidade e na orla:** ao sinal de trovoadas, saia imediatamente da praia e de áreas abertas; "
                "não enfrente ruas alagadas e acompanhe o nível do Rio Jundiá e os alertas do portal. "
                "Em emergências, acione a @@Defesa Civil (199)@@ ou os @@Bombeiros (193)@@."
            ),
        ]
    elif slug == "outono":
        est_nome = "Outono"
        title_lines = [f"CHEGADA DO OUTONO {ciclo}", "RIO DAS OSTRAS · DICAS E ORIENTAÇÕES"]
        paras = [
            (
                f"**Chegada oficial:** o outono começa em @@{ini_lbl}@@ e segue até {fim_lbl}. "
                "Estação de transição entre o verão chuvoso e o inverno seco, marcada em Rio das Ostras por "
                "dias ainda quentes, noites gradualmente mais amenas e redução progressiva das chuvas."
            ),
            (
                "**O que observar na cidade:** aumentam as chances de nevoeiro ao amanhecer na Rodovia Amaral Peixoto "
                "e na região rural, além da chegada de frentes frias que podem provocar ventos mais fortes de sul "
                "e ressaca nas praias oceânicas (Costazul e Mar do Norte)."
            ),
            (
                "**Dicas de saúde e bem-estar:** mantenha a hidratação mesmo nos dias mais frescos, lave as narinas "
                "com soro fisiológico quando o ar ficar mais seco e redobre o cuidado com mudanças bruscas de temperatura "
                "entre o fim da tarde e a madrugada."
            ),
            (
                "**Orientações na cidade e no mar:** em dias de nevoeiro, reduza a velocidade e use farol baixo; "
                "acompanhe os avisos da Marinha (Área Delta) antes de navegar ou pescar e confira diariamente "
                "a previsão no portal. Emergências: @@Defesa Civil (199)@@."
            ),
        ]
    elif slug == "inverno":
        est_nome = "Inverno"
        title_lines = [f"CHEGADA DO INVERNO {ciclo}", "RIO DAS OSTRAS · DICAS E ORIENTAÇÕES"]
        paras = [
            (
                f"**Chegada oficial:** o inverno começa em @@{ini_lbl}@@ e segue até {fim_lbl}. "
                "Com dias mais curtos e menos chuva, Rio das Ostras registra manhãs e noites frias — especialmente "
                "na **região rural (Cantagalo e Rocha Leão)** — e tardes geralmente ensolaradas e mais secas."
            ),
            (
                "**Sistemas típicos da estação:** a passagem de frentes frias e massas de ar polar provoca quedas "
                "de temperatura, ventos de sul/sudoeste e episódios de mar agitado e ressaca na orla, "
                "além de períodos de baixa umidade do ar à tarde."
            ),
            (
                "**Dicas de saúde e bem-estar:** agasalhe-se bem nas primeiras horas do dia e à noite, beba bastante água "
                "para compensar o ar mais seco, mantenha ambientes ventilados e dê atenção especial a crianças, idosos "
                "e pessoas com doenças respiratórias."
            ),
            (
                "**Orientações e prevenção:** o tempo mais seco aumenta o risco de incêndios em vegetação — não faça "
                "queimadas nem descarte bitucas em terrenos ou rodovias. Na orla, respeite os avisos de ressaca da "
                "Marinha. Emergências: @@Bombeiros (193)@@ e @@Defesa Civil (199)@@."
            ),
        ]
    else:  # primavera
        est_nome = "Primavera"
        title_lines = [f"CHEGADA DA PRIMAVERA {ciclo}", "RIO DAS OSTRAS · DICAS E ORIENTAÇÕES"]
        paras = [
            (
                f"**Chegada oficial:** a primavera começa em @@{ini_lbl}@@ e segue até {fim_lbl}. "
                "Marca a transição para o período quente e úmido, trazendo em Rio das Ostras elevação gradual "
                "das temperaturas, dias mais longos e o retorno progressivo das pancadas de chuva."
            ),
            (
                "**O que observar na cidade:** são comuns ventos moderados a fortes de nordeste na orla e "
                "temporais de transição com raios, rajadas de vento e eventual granizo isolado quando frentes frias "
                "encontram o ar mais aquecido."
            ),
            (
                "**Dicas de saúde e prevenção:** retome o uso diário de protetor solar com a subida do índice UV, "
                "mantenha boa hidratação e aproveite o início da estação para fazer a limpeza de calhas, ralos e telhados "
                "antes do período mais chuvoso."
            ),
            (
                "**Orientações de segurança:** em dias de ventania ou trovoadas, evite abrigo sob árvores e estruturas "
                "metálicas, recolha objetos soltos em varandas e acompanhe os alertas do INMET e da Marinha no portal. "
                "Emergências: @@Defesa Civil (199)@@ e @@Bombeiros (193)@@."
            ),
        ]

    source_line = f"Fontes: INMET, INPE e Defesa Civil · TEMPO em Rio das Ostras ({ev['data_br']})"
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths, metas = [], []

    for formato in ("post", "story"):
        is_story = formato == "story"
        if is_story:
            im = _build_story_white_blank_template(white_tpl_path, with_footer=False)
            w, h = STORY_W, STORY_H
            y_title, avail_top, avail_bot = 1300, 1715, 5260
            y_src, y_cta = 5360, 5505
            fs_title, fs_range = 94, (92, 64, -2)
            x_pad = 175
            web_name = "mudanca_estacao_story.png"
        else:
            im = _build_post_white_template(white_tpl_path, with_footer=False)
            w, h = POST_W, POST_H
            y_title, avail_top, avail_bot = 675, 1030, 3675
            y_src, y_cta = 3760, 3895
            fs_title, fs_range = 86, (82, 56, -2)
            x_pad = 160
            web_name = "mudanca_estacao_post.png"

        draw = ImageDraw.Draw(im)
        f_t = ImageFont.truetype(FONT_BOLD, fs_title)
        _draw_centered_multiline(draw, w, y_title, title_lines, f_t, BLUE, line_mult=1.28)
        _draw_rich_paragraphs_block(
            draw,
            paras,
            x_left=x_pad,
            x_right=w - x_pad,
            avail_top=avail_top,
            avail_bot=avail_bot,
            base_color=BLUE,
            bold_color=BLUE,
            orange_color=ORANGE,
            fs_range=fs_range,
            line_mult=1.32,
            para_mult=0.82,
            justify=True,
            center_vertical=True,
        )
        _draw_prognostico_footer(
            draw,
            w,
            y_src,
            y_cta,
            source_line,
            BLUE,
            fs_src=52 if not is_story else 60,
            fs_cta=74 if not is_story else 86,
        )
        out_p = out_dir / web_name
        im.save(out_p, format="PNG", optimize=False)
        paths.append(out_p)
        metas.append({
            "id": f"mudanca_estacao_{formato}",
            "categoria": "estacao",
            "grupo": "mudanca_estacao",
            "formato": formato,
            "titulo": f"Chegada do {est_nome} {ciclo} — Dicas e Orientações para Rio das Ostras",
            "subtitulo": f"Início oficial em {ini_lbl} · {'Story 9:16 (3375×6000)' if is_story else 'Post 4:5 (3375×4219)'}",
            "fonte": f"INMET, INPE & Defesa Civil ({ev['data_br']})",
            "download_filename": f"MUDANCA_ESTACAO_{slug.upper()}_{ciclo.replace('/', '_')}_{formato.upper()}.png",
            "largura": w,
            "altura": h,
            "texto_resumo": " ".join(paras).replace("@@", ""),
        })
    return paths, metas
