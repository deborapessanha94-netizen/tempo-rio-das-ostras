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
# 2. REGISTRO DE VENTOS (PICO DIÁRIO DA REDE) — STORIES 6K
# ==============================================================================
def generate_vento_forte_card(blue_tpl_path, acumulados_data, wind_rose_data, out_dir, min_threshold_kmh=0.0):
    best = None
    for s in (acumulados_data or {}).get("estacoes") or []:
        v_now = s.get("vento_atual")
        v_max = s.get("vento_max_hoje")
        g_now = s.get("rajada_atual")
        g_max = s.get("rajada_max_hoje")
        if v_now is None and v_max is None and g_now is None and g_max is None:
            continue
        vento_eff = max(float(v_now or 0), float(v_max or 0))
        rajada_eff = max(float(g_now or 0), float(g_max or 0), vento_eff)
        peak = max(vento_eff, rajada_eff)
        if peak >= min_threshold_kmh:
            if best is None or peak > best["peak"]:
                best = {
                    "codigo": str(s.get("codigo") or "").strip(),
                    "nome": str(s.get("nome_curto") or s.get("nome") or "Estação Municipal").strip(),
                    "vento": vento_eff,
                    "rajada": rajada_eff,
                    "hora": s.get("hora_rajada_max_hoje") or s.get("hora_vento_max_hoje") or s.get("ultima_leitura") or "",
                    "peak": peak,
                }

    # Fallback em wind_rose.json se necessário
    if best is None and wind_rose_data:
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
            peak = max(v_val, r_val)
            if peak >= min_threshold_kmh and (best is None or peak > best["peak"]):
                best = {
                    "codigo": str(st.get("codigo") or "").strip(),
                    "nome": str(st.get("nome") or "Rede Municipal").strip(),
                    "vento": v_val,
                    "rajada": r_val,
                    "hora": "",
                    "peak": peak,
                }

    if best is None:
        return None, None

    is_forte = best["peak"] >= 40.0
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
    im.paste(ban, (335, 1620))

    draw = ImageDraw.Draw(im)
    f_big = ImageFont.truetype(FONT_REG, 178)
    f_sub = ImageFont.truetype(FONT_REG, 84)
    st_label = f"{best['codigo']} - {best['nome']}" if best["codigo"] else best["nome"]

    x_left, x_right = 385, 3020
    # Quebra título da estação em no máximo 2 linhas se longo
    words_st = st_label.split()
    st_lines = []
    cur = ""
    for w in words_st:
        cand = f"{cur} {w}".strip()
        if f_big.getlength(cand) <= (x_right - x_left) or not cur:
            cur = cand
        else:
            st_lines.append(cur)
            cur = w
    if cur:
        st_lines.append(cur)

    cur_y = 2470
    for ln in st_lines[:2]:
        bb = f_big.getbbox(ln)
        draw.text((x_left - bb[0], cur_y - bb[1]), ln, font=f_big, fill=WHITE)
        cur_y += int(178 * 1.32)

    cur_y += 140
    v_str = f"Vento: {_fmt_num_pt(best['vento'], 1)} km/h"
    bb = f_big.getbbox(v_str)
    draw.text((x_left - bb[0], cur_y - bb[1]), v_str, font=f_big, fill=WHITE)
    cur_y += int(178 * 1.32) + 120

    r_str = f"Rajada: {_fmt_num_pt(best['rajada'], 1)} km/h"
    bb = f_big.getbbox(r_str)
    draw.text((x_left - bb[0], cur_y - bb[1]), r_str, font=f_big, fill=ORANGE)

    if best["hora"]:
        raw_h = str(best["hora"]).strip()
        hora_lbl = f"Pico observado hoje às {raw_h}" if re.fullmatch(r"\d{2}:\d{2}", raw_h) else f"Registro observado em: {raw_h[:16]}"
        bb_h = f_sub.getbbox(hora_lbl)
        draw.text((x_left - bb_h[0], cur_y + 290 - bb_h[1]), hora_lbl, font=f_sub, fill=(203, 213, 225))

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    now_br = (datetime.now(timezone.utc) - timedelta(hours=3)).strftime("%d_%m_%Y")
    out_path = out_dir / "vento_forte_story.png"
    im.save(out_path, format="PNG", optimize=False)

    if is_forte:
        resumo_txt = (
            f"Registro de Ventos Fortes em {st_label}: vento de {_fmt_num_pt(best['vento'], 1)} km/h "
            f"e rajada de {_fmt_num_pt(best['rajada'], 1)} km/h."
        )
        card_title = f"Registro de Ventos Fortes — {st_label}"
        card_sub = f"Rajada máxima de {_fmt_num_pt(best['rajada'], 1)} km/h (≥ 40 km/h) · Stories 6K"
        dl_name = f"VENTOS_FORTES_{now_br}.png"
    else:
        resumo_txt = (
            f"Maior registro de vento do dia em {st_label}: vento de {_fmt_num_pt(best['vento'], 1)} km/h "
            f"e rajada máxima de {_fmt_num_pt(best['rajada'], 1)} km/h."
        )
        card_title = f"Registro de Ventos — {st_label}"
        card_sub = f"Maior pico hoje: rajada de {_fmt_num_pt(best['rajada'], 1)} km/h · Stories 6K"
        dl_name = f"VENTOS_{now_br}.png"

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
    safe_date = (data_carta or datetime.now().strftime("%d/%m/%Y")).replace("/", "_")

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

    # CARD 1: CARTA SINÓTICA 01 (imagem oficial CHM em 6K)
    im1 = _build_story_white_blank_template(white_tpl_path, with_footer=False)
    d1 = ImageDraw.Draw(im1)
    f_title = ImageFont.truetype(FONT_BOLD, 108)
    _draw_centered_multiline(d1, STORY_W, 1300, [header_label], f_title, BLUE)

    im_chart = Image.open(carta_img_path).convert("RGB")
    box_w, box_h = 2820, 4050
    ratio = min(box_w / im_chart.width, box_h / im_chart.height)
    nw, nh = int(round(im_chart.width * ratio)), int(round(im_chart.height * ratio))
    im_chart_r = im_chart.resize((nw, nh), Image.Resampling.LANCZOS).filter(
        ImageFilter.UnsharpMask(radius=1.0, percent=105, threshold=2)
    )
    im1.paste(im_chart_r, ((STORY_W - nw) // 2, 1510 + (box_h - nh) // 2))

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
                "titulo": f"{header_label}",
                "subtitulo": slide1_sub,
                "fonte": fonte_label,
                "download_filename": f"CARTA_SINOTICA_01_{safe_date}.png",
                "largura": STORY_W,
                "altura": STORY_H,
                "texto_resumo": (
                    f"{header_label} — Carta sinótica de superfície oficial do INMET (AnaliseSituacaoAtual)."
                    if is_inmet
                    else f"{header_label} — Carta de pressão ao nível do mar oficial da Marinha do Brasil (METAREA V)."
                ),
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
    f_t2 = ImageFont.truetype(FONT_BOLD, 102)
    _draw_centered_multiline(d2, STORY_W, 1300, [header_label, "DETALHAMENTO"], f_t2, BLUE, line_mult=1.35)

    paras_det = (
        _build_inmet_detalhamento_paragraphs(analise, dt_lbl, hh, marinha_data, orla_data)
        if is_inmet
        else [para1, para2, para3, para4, para5]
    )
    _draw_rich_paragraphs_block(
        d2,
        paras_det,
        x_left=165,
        x_right=STORY_W - 165,
        avail_top=1620,
        avail_bot=5560,
        base_color=BLUE,
        bold_color=BLUE,
        orange_color=ORANGE,
        fs_range=(122, 80, -2),
        line_mult=1.40,
        para_mult=0.88,
        justify=True,
        center_vertical=True,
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
                "titulo": f"{header_label} — Detalhamento",
                "subtitulo": slide2_sub,
                "fonte": fonte_label,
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
        f"sensação térmica de até @@{peak_round}ºC@@."
    )

    paras = [p_intro]
    for idx, d in enumerate(win):
        iso = str(d.get("data_iso") or "")
        br = str(d.get("data_br") or iso)
        dt_obj = datetime.strptime(iso, "%Y-%m-%d").date() if re.match(r"^\d{4}-\d{2}-\d{2}$", iso) else target_date + timedelta(days=idx)
        wname = WEEKDAYS_PT[dt_obj.weekday()]
        tmax = int(round(float(d.get("t_max_c") or 0)))
        icmax = int(round(float(d.get("ic_max_c") or tmax)))
        if idx == 0:
            paras.append(f"Na **{wname} {br}** as temperaturas podem chegar em até {tmax}ºC ao longo da tarde, com sensação de {icmax}ºC.")
        elif idx == 1:
            paras.append(f"Já na **{wname} {br}** as temperaturas alcançam {tmax}ºC ao longo da tarde com sensação de {icmax}ºC.")
        else:
            paras.append(f"E na **{wname} {br}** as temperaturas alcançam {tmax}ºC ao longo da tarde com sensação de {icmax}ºC.")

    paras.append(
        "**Recomendações:** Evitar exercícios físicos ao ar livre entre 11:00h e 15:00h, "
        "umidificar o ambiente, consumir bastante água, utilizar protetor solar adequado e "
        "se proteger do sol sempre que possível."
    )

    im = _build_post_white_template(white_tpl_path, with_footer=True, footer_line1="Fontes: INMET e CPTEC")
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
# 4B. TEMPERATURA & SENSAÇÃO TÉRMICA DO DIA SEGUINTE — STORY 6K (DIÁRIO 06h/18h)
# ==============================================================================
def _hex_to_rgb(hex_str, fallback=(255, 130, 68)):
    s = str(hex_str or "").strip().lstrip("#")
    if len(s) == 6:
        try:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
        except Exception:
            pass
    return fallback


def generate_sensacao_termica_amanha_card(white_tpl_path, heat_data, boletim_meta, next_date, out_dir):
    """
    Gera o card diário (Story 6K 3375x6000 · Modelo Branco) com Temperatura e
    Sensação Térmica previstas para o DIA SEGUINTE (sempre atualizado nos horários
    oficiais das previsões 06h e 18h BRT).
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
    rural_txt = ""
    if b_day is not None:
        inf_list = b_day.get("informe_populacao") or []
        p_temp = inf_list[2] if len(inf_list) > 2 else ""
        m_rur = re.search(r"regi[aã]o\s+rural,\s*oscilam\s+entre\s+(\d+°C\s*e\s*\d+°C)", str(p_temp), re.I)
        if m_rur:
            rural_txt = f"Região rural: {m_rur.group(1)}"

    # Umidade relativa prevista
    umid_txt = "--"
    if b_day is not None:
        u_pil = str(((b_day.get("pilares") or {}).get("umid") or {}).get("val") or "").strip()
        if u_pil:
            umid_txt = u_pil

    # Sensação térmica / Índice de Calor (NOAA/COR-Rio)
    ic_max = None
    ic_min = None
    hora_pico = "13:00"
    horas_ge_36 = 0
    cor_nivel = "NC1"
    cor_nome = "Calor 1 — Normalidade"
    faixa_pico = "Conforto Térmico"
    faixa_cor_hex = "#10B981"

    if h_day is not None:
        if h_day.get("ic_max_c") is not None:
            ic_max = int(round(float(h_day["ic_max_c"])))
        if h_day.get("ic_min_c") is not None:
            ic_min = int(round(float(h_day["ic_min_c"])))
        if h_day.get("hora_pico_ic"):
            hora_pico = str(h_day["hora_pico_ic"]).strip()
        horas_ge_36 = int(h_day.get("horas_ge_36") or 0)
        cor_nivel = str(h_day.get("cor_nivel") or "NC1").strip()
        cor_nome = str(h_day.get("cor_nome") or "Calor 1 — Normalidade").strip()
        faixa_pico = str(h_day.get("faixa_pico") or "Conforto Térmico").strip()
        faixa_cor_hex = str(h_day.get("faixa_pico_cor") or "#10B981").strip()

    if ic_max is None:
        ic_max = int(round(float((b_day or {}).get("sensacao_max") or t_max)))
    if ic_min is None:
        ic_min = int(round(float((b_day or {}).get("sensacao_min") or t_min)))

    # Esquema de cor dinâmico conforme severidade térmica
    if ic_max >= 44:
        heat_accent = (185, 28, 28)       # Vermelho escuro
        heat_bg = (254, 242, 242)
        heat_border = (248, 113, 113)
        status_title = "CALOR EXTREMO"
    elif ic_max >= 40:
        heat_accent = (220, 38, 38)       # Vermelho vivo
        heat_bg = (254, 242, 242)
        heat_border = (252, 165, 165)
        status_title = "CALOR MUITO ALTO"
    elif ic_max >= 36:
        heat_accent = (217, 78, 20)       # Laranja intenso
        heat_bg = (255, 244, 237)
        heat_border = (253, 186, 116)
        status_title = "CALOR ALTO · ATENÇÃO"
    elif ic_max >= 32:
        heat_accent = (234, 88, 12)       # Laranja
        heat_bg = (255, 247, 237)
        heat_border = (253, 186, 116)
        status_title = "CUIDADO COM O CALOR"
    else:
        heat_accent = (3, 105, 161)       # Azul ameno
        heat_bg = (240, 249, 255)
        heat_border = (125, 211, 252)
        status_title = "CONFORTO TÉRMICO"

    # Textos narrativos e recomendações adaptados ao nível de calor
    if ic_max >= 40:
        p1 = (
            f"Para **{wname_lc} ({data_br})**, a previsão indica calor intenso e forte abafamento, "
            f"com temperaturas entre **{t_min}°C** e **{t_max}°C** e sensação térmica podendo atingir "
            f"@@{ic_max}°C@@ por volta das **{hora_pico}h**."
        )
        p2 = (
            "**Recomendações:** Redobre a hidratação ao longo do dia, evite exposição solar e "
            "exercícios físicos ao ar livre entre 11:00h e 15:00h, use protetor solar e roupas "
            "leves, com atenção especial a crianças, idosos e animais."
        )
    elif ic_max >= 32:
        p1 = (
            f"Para **{wname_lc} ({data_br})**, os termômetros oscilam entre mínima de **{t_min}°C** "
            f"e máxima de **{t_max}°C**, com sensação térmica chegando a @@{ic_max}°C@@ no período "
            f"mais quente (pico previsto por volta das **{hora_pico}h**)."
        )
        p2 = (
            "**Recomendações:** Beba bastante água, dê preferência a roupas leves, use protetor "
            "solar adequado e evite esforço físico intenso sob sol forte entre 11:00h e 15:00h."
        )
    else:
        p1 = (
            f"Para **{wname_lc} ({data_br})**, o cenário é de temperaturas mais amenas em Rio das "
            f"Ostras, variando entre mínima de **{t_min}°C** ao amanhecer e máxima de **{t_max}°C** "
            f"à tarde, com sensação térmica máxima em torno de @@{ic_max}°C@@ (por volta das **{hora_pico}h**)."
        )
        p2 = (
            "**Recomendações:** Dia em condição de conforto térmico, sem alerta de calor extremo. "
            "Mantenha hidratação regular e proteção solar nos horários de maior incidência de sol."
        )

    im = _build_story_white_blank_template(
        white_tpl_path,
        with_footer=True,
        footer_line1="Fontes: INMET, CPTEC e NOAA (Rothfusz)",
    )
    draw = ImageDraw.Draw(im)

    # Fontes
    f_pill = ImageFont.truetype(FONT_SANS_BOLD, 64)
    f_title = ImageFont.truetype(FONT_BOLD, 134)
    f_sub = ImageFont.truetype(FONT_SANS, 66)
    f_card_lbl = ImageFont.truetype(FONT_SANS_BOLD, 62)
    f_hero_big = ImageFont.truetype(FONT_SANS_BOLD, 240)
    f_hero_mid = ImageFont.truetype(FONT_SANS_BOLD, 185)
    f_card_sub = ImageFont.truetype(FONT_SANS_BOLD, 60)
    f_card_note = ImageFont.truetype(FONT_SANS, 52)
    f_banner_badge = ImageFont.truetype(FONT_SANS_BOLD, 56)
    f_banner_txt = ImageFont.truetype(FONT_SANS_BOLD, 62)
    f_banner_sub = ImageFont.truetype(FONT_SANS, 52)
    f_kpi_lbl = ImageFont.truetype(FONT_SANS_BOLD, 48)
    f_kpi_val = ImageFont.truetype(FONT_SANS_BOLD, 82)

    # 1. Cabeçalho: Pill + Data do Dia Seguinte + Subtítulo
    pill_txt = "TEMPERATURA & SENSAÇÃO TÉRMICA"
    pw = int(f_pill.getlength(pill_txt)) + 130
    px0 = (STORY_W - pw) // 2
    draw.rounded_rectangle([px0, 1285, px0 + pw, 1405], radius=60, fill=BG_BLUE)
    _draw_centered_multiline(draw, STORY_W, 1312, [pill_txt], f_pill, WHITE)

    _draw_centered_multiline(draw, STORY_W, 1455, [f"{wname_cap} {data_br}"], f_title, BLUE)
    _draw_centered_multiline(draw, STORY_W, 1630, ["Previsão para o dia seguinte · Rio das Ostras (RJ)"], f_sub, (95, 112, 138))

    # 2. Dois cards principais lado a lado: TEMPERATURA (esq) e SENSAÇÃO TÉRMICA (dir)
    margin_x = 170
    gap_x = 85
    card_w = (STORY_W - 2 * margin_x - gap_x) // 2
    top_cards = 1790
    bot_cards = 2900

    # Card Esquerdo — Temperatura
    lx0, lx1 = margin_x, margin_x + card_w
    draw.rounded_rectangle([lx0, top_cards, lx1, bot_cards], radius=56, fill=(241, 247, 254), outline=(147, 197, 253), width=7)
    l_cx = (lx0 + lx1) // 2
    lbl_t = "TEMPERATURA"
    draw.text((int(l_cx - f_card_lbl.getlength(lbl_t) / 2), top_cards + 78), lbl_t, font=f_card_lbl, fill=BLUE)

    # Valor principal da temperatura (Máxima + Mínima)
    tmax_str = f"{t_max}°C"
    draw.text((int(l_cx - f_hero_big.getlength(tmax_str) / 2), top_cards + 235), tmax_str, font=f_hero_big, fill=BG_BLUE)
    sub_tmax = "MÁXIMA PREVISTA"
    draw.text((int(l_cx - f_card_note.getlength(sub_tmax) / 2), top_cards + 520), sub_tmax, font=f_card_note, fill=(90, 110, 140))

    # Pill interna com Mínima
    min_pill_txt = f"Mínima: {t_min}°C"
    mpw = int(f_card_sub.getlength(min_pill_txt)) + 120
    draw.rounded_rectangle([l_cx - mpw // 2, top_cards + 650, l_cx + mpw // 2, top_cards + 775], radius=40, fill=WHITE, outline=(147, 197, 253), width=5)
    draw.text((int(l_cx - f_card_sub.getlength(min_pill_txt) / 2), top_cards + 678), min_pill_txt, font=f_card_sub, fill=(3, 105, 161))

    foot_l = rural_txt if rural_txt else "Mín. ao amanhecer · Máx. à tarde"
    draw.text((int(l_cx - f_card_note.getlength(foot_l) / 2), top_cards + 850), foot_l, font=f_card_note, fill=(85, 102, 128))

    # Card Direito — Sensação Térmica
    rx0, rx1 = lx1 + gap_x, STORY_W - margin_x
    draw.rounded_rectangle([rx0, top_cards, rx1, bot_cards], radius=56, fill=heat_bg, outline=heat_border, width=7)
    r_cx = (rx0 + rx1) // 2
    lbl_s = "SENSAÇÃO TÉRMICA"
    draw.text((int(r_cx - f_card_lbl.getlength(lbl_s) / 2), top_cards + 78), lbl_s, font=f_card_lbl, fill=heat_accent)

    ic_str = f"{ic_max}°C"
    draw.text((int(r_cx - f_hero_big.getlength(ic_str) / 2), top_cards + 235), ic_str, font=f_hero_big, fill=heat_accent)
    sub_ic = "PICO DE SENSAÇÃO"
    draw.text((int(r_cx - f_card_note.getlength(sub_ic) / 2), top_cards + 520), sub_ic, font=f_card_note, fill=(130, 75, 58) if ic_max >= 32 else (70, 105, 130))

    min_ic_txt = f"Mínima: {ic_min}°C"
    miw = int(f_card_sub.getlength(min_ic_txt)) + 120
    draw.rounded_rectangle([r_cx - miw // 2, top_cards + 650, r_cx + miw // 2, top_cards + 775], radius=40, fill=WHITE, outline=heat_border, width=5)
    draw.text((int(r_cx - f_card_sub.getlength(min_ic_txt) / 2), top_cards + 678), min_ic_txt, font=f_card_sub, fill=heat_accent)

    foot_r = f"Pico previsto por volta das {hora_pico}h"
    draw.text((int(r_cx - f_card_note.getlength(foot_r) / 2), top_cards + 850), foot_r, font=f_card_note, fill=(110, 75, 65) if ic_max >= 32 else (75, 100, 125))

    # 3. Faixa de Classificação Térmica (COR-Rio / NOAA)
    ban_top = 2990
    ban_bot = 3420
    draw.rounded_rectangle([margin_x, ban_top, STORY_W - margin_x, ban_bot], radius=48, fill=heat_bg, outline=heat_border, width=6)

    badge_str = f"{status_title}  ·  {cor_nivel}"
    bw = int(f_banner_badge.getlength(badge_str)) + 110
    bx0 = (STORY_W - bw) // 2
    draw.rounded_rectangle([bx0, ban_top + 52, bx0 + bw, ban_top + 158], radius=50, fill=heat_accent)
    _draw_centered_multiline(draw, STORY_W, ban_top + 74, [badge_str], f_banner_badge, WHITE)

    faixa_clean = faixa_pico.replace("·", "•")
    _draw_centered_multiline(draw, STORY_W, ban_top + 195, [f"Faixa de pico: {faixa_clean}"], f_banner_txt, BG_BLUE)
    extra_dur = f"Projeção de {horas_ge_36} hora(s) com sensação igual ou acima de 36°C" if horas_ge_36 > 0 else cor_nome
    _draw_centered_multiline(draw, STORY_W, ban_top + 292, [extra_dur], f_banner_sub, (85, 102, 128))

    # 4. Três indicadores compactos: Horário de Pico | Umidade do Ar | Duração / Nível COR
    kpi_top = 3510
    kpi_bot = 3870
    kpi_gap = 65
    kpi_w = (STORY_W - 2 * margin_x - 2 * kpi_gap) // 3
    kpi_items = [
        ("HORÁRIO DE PICO", f"~{hora_pico}h", heat_accent),
        ("UMIDADE DO AR", umid_txt, BLUE),
        ("HORAS ≥ 36°C" if horas_ge_36 > 0 else "PROTOCOLO COR", f"{horas_ge_36}h" if horas_ge_36 > 0 else cor_nivel, BG_BLUE),
    ]
    for idx_k, (k_lbl, k_val, k_col) in enumerate(kpi_items):
        kx0 = margin_x + idx_k * (kpi_w + kpi_gap)
        kx1 = kx0 + kpi_w
        k_cx = (kx0 + kx1) // 2
        draw.rounded_rectangle([kx0, kpi_top, kx1, kpi_bot], radius=42, fill=(247, 249, 252), outline=(210, 222, 238), width=5)
        draw.text((int(k_cx - f_kpi_lbl.getlength(k_lbl) / 2), kpi_top + 68), k_lbl, font=f_kpi_lbl, fill=(95, 112, 138))
        # Reduz fonte levemente se texto for longo (ex: "50% a 100%")
        f_val_use = f_kpi_val if f_kpi_val.getlength(k_val) <= (kpi_w - 70) else ImageFont.truetype(FONT_SANS_BOLD, 68)
        draw.text((int(k_cx - f_val_use.getlength(k_val) / 2), kpi_top + 178), k_val, font=f_val_use, fill=k_col)

    # 5. Bloco de Resumo & Recomendações
    box_top = 3965
    box_bot = 5280
    draw.rounded_rectangle([margin_x, box_top, STORY_W - margin_x, box_bot], radius=52, fill=(247, 249, 252), outline=(210, 222, 238), width=5)

    _draw_rich_paragraphs_block(
        draw,
        [p1, p2],
        x_left=margin_x + 95,
        x_right=STORY_W - margin_x - 95,
        avail_top=box_top + 70,
        avail_bot=box_bot - 70,
        base_color=BG_BLUE,
        bold_color=BLUE,
        orange_color=heat_accent,
        fs_range=(88, 62, -2),
        line_mult=1.38,
        para_mult=0.95,
        justify=True,
        center_vertical=True,
    )

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_date = next_date.strftime("%d_%m_%Y")
    out_path = out_dir / "sensacao_termica_amanha_story.png"
    im.save(out_path, format="PNG", optimize=False)

    resumo_clean = " ".join(p.replace("**", "").replace("@@", "") for p in [p1, p2])
    return out_path, {
        "id": "sensacao_termica_amanha",
        "categoria": "calor",
        "grupo": "diario_06_18",
        "formato": "story",
        "titulo": f"Temperatura & Sensação Térmica — {wname_cap} {data_br}",
        "subtitulo": f"Previsão para amanhã · {t_min}°C a {t_max}°C · Sensação até {ic_max}°C · Story 6K",
        "fonte": "INMET, CPTEC e NOAA (Rothfusz)",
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
    boletim_num = (balneabilidade_data or {}).get("boletim_numero") or ""
    data_curta = str((balneabilidade_data or {}).get("data_boletim_curta") or "")
    safe_date = (data_curta or datetime.now().strftime("%d/%m/%Y")).replace("/", "_")
    sub_boletim = f"Boletim INEA nº {boletim_num} ({data_curta})" if boletim_num else f"Boletim INEA ({data_curta})"

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    im_box = Image.open(box_png).convert("RGB")
    res_paths, res_metas = [], []

    # 1. STORIES 6K (3375x6000)
    im_s = _build_story_white_blank_template(white_tpl_path, with_footer=True, footer_line1="Fonte: INEA")
    ds = ImageDraw.Draw(im_s)
    f_t_s = ImageFont.truetype(FONT_BOLD, 146)
    _draw_centered_multiline(ds, STORY_W, 1460, ["Boletim de Balneabilidade"], f_t_s, BLUE)

    _draw_rich_paragraphs_block(
        ds,
        ["Confira as praias próprias para banho em Rio das Ostras, de acordo com o INEA:"],
        x_left=300,
        x_right=STORY_W - 300,
        avail_top=1880,
        avail_bot=2620,
        base_color=BLUE,
        fs_range=(126, 98, -2),
        line_mult=1.36,
        justify=True,
        center_vertical=True,
    )

    bw_s = 1360
    bh_s = int(round(im_box.height * (bw_s / im_box.width)))
    if bh_s > 2180:
        bh_s = 2180
        bw_s = int(round(im_box.width * (bh_s / im_box.height)))
    im_s.paste(im_box.resize((bw_s, bh_s), Image.Resampling.LANCZOS), ((STORY_W - bw_s) // 2, 2820))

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
            "fonte": "INEA / SEIRHI",
            "download_filename": f"BALNEABILIDADE_STORY_{safe_date}.png",
            "largura": STORY_W,
            "altura": STORY_H,
            "texto_resumo": resumo_txt,
        }
    )

    # 2. POST FEED 4:5 (3375x4219)
    im_p = _build_post_white_template(white_tpl_path, with_footer=True, footer_line1="Fonte: INEA")
    dp = ImageDraw.Draw(im_p)
    f_t_p = ImageFont.truetype(FONT_BOLD, 128)
    _draw_centered_multiline(dp, POST_W, 730, ["Boletim de Balneabilidade"], f_t_p, BLUE)

    _draw_rich_paragraphs_block(
        dp,
        ["Confira as praias próprias para banho em Rio das Ostras, de acordo com o INEA:"],
        x_left=440,
        x_right=POST_W - 440,
        avail_top=1050,
        avail_bot=1520,
        base_color=BLUE,
        fs_range=(112, 88, -2),
        line_mult=1.34,
        justify=True,
        center_vertical=True,
    )

    bw_p = 1156
    bh_p = int(round(im_box.height * (bw_p / im_box.width)))
    if bh_p > 1860:
        bh_p = 1860
        bw_p = int(round(im_box.width * (bh_p / im_box.height)))
    im_p.paste(im_box.resize((bw_p, bh_p), Image.Resampling.LANCZOS), ((POST_W - bw_p) // 2, 1680))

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
            "fonte": "INEA / SEIRHI",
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
def generate_institutional_cards(blue_tpl_path, white_tpl_path, out_dir):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths, metas = [], []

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
