#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
========================================================================================
AUTOMAÇÃO DIÁRIA DE IMAGENS 6K (3375 x 6000 px) — TEMPO EM RIO DAS OSTRAS
========================================================================================
Executado diariamente às 06:30 (America/Sao_Paulo):
1. Coleta dados do portal https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/
2. Produz o card 6K da Previsão Diária no modelo azul oficial.
3. Verifica se há Alerta do INMET ativo para Rio das Ostras (código IBGE 3304524):
   - Se ativo, captura automaticamente o mapa oficial do alerta (Leaflet/OSM + Polígono INMET)
     via Microsoft Edge Headless e gera o card 6K "Alerta - INMET" no modelo branco oficial.
4. Verifica se há Aviso de Mau Tempo da Marinha do Brasil (CHM) ativo para a Área Delta:
   - Se ativo, captura automaticamente o mapa oficial do aviso em
     https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo
     via Microsoft Edge Headless e gera o card 6K "Alerta - MARINHA" no modelo branco oficial.
5. Salva as imagens em C:/Users/debor/Downloads/ e envia via API/Bot de WhatsApp se configurado.
========================================================================================
"""

import os
import re
import ssl
import sys
import json
import base64
import shutil
import tempfile
import subprocess
import urllib.request
import unicodedata
from datetime import datetime, timezone, timedelta
from html.parser import HTMLParser
from pathlib import Path

import matplotlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

BASE_DIR = Path(__file__).resolve().parent.parent
TEMPLATES_DIR = BASE_DIR / "templates"
OUTPUT_DIR = BASE_DIR / "output_diario"
STATE_FILE = BASE_DIR / "state" / "sent_alerts.json"
_WIN_DOWNLOADS = Path(r"C:/Users/debor/Downloads")
DOWNLOADS_DIR = _WIN_DOWNLOADS if (os.name == "nt" and _WIN_DOWNLOADS.exists()) else OUTPUT_DIR
BRAIN_DIR = Path(r"C:/Users/debor/.gemini/antigravity/brain/04807438-8bbe-44ef-acc5-d7cf6a9e8d58")
WHATSAPP_CONFIG_PATH = BASE_DIR / "whatsapp_config.json"

TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def find_headless_browser():
    """Localiza navegador Chromium/Chrome/Edge compatível com --headless=new em Windows ou Linux."""
    env_bin = os.environ.get("HEADLESS_BROWSER")
    if env_bin and Path(env_bin).exists():
        return env_bin
    if os.name == "nt":
        for cand in (
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ):
            if Path(cand).exists():
                return cand
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "msedge"):
        found = shutil.which(name)
        if found:
            return found
    raise FileNotFoundError("Nenhum navegador Chromium/Chrome/Edge encontrado para captura headless.")


def run_headless_screenshot(html_path, out_png_path, window_size, virtual_time_ms=4500):
    """Captura screenshot headless de forma compatível com Linux (GitHub Actions) e Windows."""
    browser = find_headless_browser()
    if out_png_path.exists():
        out_png_path.unlink()
    with tempfile.TemporaryDirectory() as tmp_profile:
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-sync",
            f"--user-data-dir={tmp_profile}",
            "--force-device-scale-factor=1",
            "--hide-scrollbars",
            f"--window-size={window_size}",
            f"--virtual-time-budget={virtual_time_ms}",
            f"--screenshot={out_png_path}",
            html_path.as_uri(),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if not out_png_path.exists():
        print(f"[AVISO] Captura headless falhou (code={res.returncode}): {(res.stderr or '')[:500]}")
        return False
    return True


def save_card_image(im, filename, out_dir=None, mirror_downloads=True):
    """Salva o card 6K em OUTPUT_DIR (ou out_dir) e opcionalmente espelha em Downloads no Windows."""
    dest_dir = Path(out_dir) if out_dir else OUTPUT_DIR
    dest_dir.mkdir(parents=True, exist_ok=True)
    out_local = dest_dir / filename
    im.save(out_local, format="PNG", optimize=False)
    if mirror_downloads and out_dir is None:
        out_dl = DOWNLOADS_DIR / filename
        if out_dl.resolve() != out_local.resolve():
            im.save(out_dl, format="PNG", optimize=False)
            return out_dl
    return out_local

mpl_fonts = os.path.join(os.path.dirname(matplotlib.__file__), "mpl-data", "fonts", "ttf")
FONT_REG_PATH = os.path.join(mpl_fonts, "DejaVuSerif.ttf")
FONT_BOLD_PATH = os.path.join(mpl_fonts, "DejaVuSerif-Bold.ttf")

WHITE = (255, 255, 255)
BLUE = (60, 123, 196)     # #3C7BC4
ORANGE = (255, 130, 68)   # #FF8244
YELLOW = (238, 241, 62)   # #EEF13E
RED = (239, 68, 68)       # #EF4444
BG_BLUE = (40, 57, 100)   # #283964

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Cache-Control": "no-cache"
}


def target_date_brt(target_override=None):
    """Dia-alvo das imagens: AMANHÃ (horário de Brasília). Use --hoje ou target_override para gerar para hoje."""
    if target_override is not None:
        return target_override
    now_brt = datetime.now(timezone.utc) - timedelta(hours=3)
    if "--hoje" in sys.argv:
        return now_brt.date()
    return (now_brt + timedelta(days=1)).date()


def _extract_json_freshness_ts(payload):
    if not isinstance(payload, dict):
        return 0.0
    try:
        ep = payload.get("generation_epoch_ms")
        if ep:
            return float(ep) / 1000.0
    except Exception:
        pass
    for key in ("emissao_iso", "atualizacao_utc", "atualizado_em_utc", "atualizado_em", "atualizacao", "gerado_em"):
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            s = val.strip()
            try:
                _brt = timezone(timedelta(hours=-3))
                if "T" in s:
                    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=_brt)
                    return dt.timestamp()
                if re.match(r"^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}", s):
                    dt = datetime.strptime(s[:16], "%Y-%m-%d %H:%M").replace(tzinfo=_brt)
                    return dt.timestamp()
            except Exception:
                pass
    cs_res = payload.get("cartas_sinoticas_resumo")
    if isinstance(cs_res, dict) and cs_res.get("carta_atual_emitida_utc"):
        try:
            return datetime.fromisoformat(str(cs_res["carta_atual_emitida_utc"]).replace("Z", "+00:00")).timestamp()
        except Exception:
            pass
    return 0.0


def load_data_json_prefer_local(rel_path, remote_url, prefer_local=True, timeout=15):
    """Lê JSON local em data/ ou do site publicado, priorizando sempre o payload mais recente."""
    local_path = BASE_DIR / rel_path
    local_data = None
    if local_path.exists():
        try:
            local_data = json.loads(local_path.read_text(encoding="utf-8"))
        except Exception:
            local_data = None
    if not remote_url:
        if local_data is not None:
            return local_data
        raise FileNotFoundError(rel_path)

    remote_data = None
    try:
        sep = "&" if "?" in remote_url else "?"
        remote_data = fetch_json(f"{remote_url}{sep}cb={int(datetime.now(timezone.utc).timestamp())}", timeout=timeout)
    except Exception:
        remote_data = None

    if local_data is not None and remote_data is not None:
        ts_loc = _extract_json_freshness_ts(local_data)
        ts_rem = _extract_json_freshness_ts(remote_data)
        if ts_rem > ts_loc + 60.0:
            return remote_data
        return local_data if prefer_local else remote_data
    if local_data is not None:
        return local_data
    if remote_data is not None:
        return remote_data
    raise RuntimeError(f"Nao foi possivel carregar {rel_path} nem {remote_url}")


def fetch_json(url, timeout=15):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_text(url, timeout=18):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def ensure_master_templates():
    """Garante que os templates 6K (azul e branco) estejam disponíveis em templates/."""
    blue_tpl = TEMPLATES_DIR / "master_diario_azul_6k.png"
    white_tpl = TEMPLATES_DIR / "master_alerta_branco_6k.png"

    if not blue_tpl.exists():
        src_blue = BRAIN_DIR / "previsao_quinta_19_11.png"
        if src_blue.exists():
            im = Image.open(src_blue).convert("RGB")
            arr = np.array(im)
            arr[1217:5445, :, :] = BG_BLUE
            Image.fromarray(arr).save(blue_tpl, quality=100)

    if not white_tpl.exists():
        src_white = BRAIN_DIR / "aviso_marinha_17_11.png"
        if src_white.exists():
            im = Image.open(src_white).convert("RGB")
            arr = np.array(im)
            arr[1220:5545, :, :] = 255
            Image.fromarray(arr).save(white_tpl, quality=100)

    return blue_tpl, white_tpl


# ==============================================================================
# UTILITÁRIOS TIPOGRÁFICOS (DEJAVU SERIF JUSTIFICADO 6K)
# ==============================================================================
def parse_paragraph_to_words(text, font_reg, font_bold):
    pattern = re.compile(r"(\*\*.*?\*\*)")
    raw_parts = pattern.split(text)
    words = []
    current_word = []

    for part in raw_parts:
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            content = part[2:-2]
            is_hi = True
        else:
            content = part
            is_hi = False

        subparts = re.split(r"( +)", content)
        for sp in subparts:
            if not sp:
                continue
            if sp.startswith(" "):
                if current_word:
                    words.append(current_word)
                    current_word = []
            else:
                disp = sp.replace("\u00A0", " ")
                f = font_bold if is_hi else font_reg
                c = ORANGE if is_hi else WHITE
                w = f.getlength(disp)
                current_word.append((disp, c, f, w))

    if current_word:
        words.append(current_word)

    return [(w_segs, sum(seg[3] for seg in w_segs)) for w_segs in words]


def wrap_words(words, max_width, space_w):
    lines = []
    cur_line = []
    cur_w = 0.0
    for w_segs, w_len in words:
        if not cur_line:
            cur_line.append((w_segs, w_len))
            cur_w = w_len
        else:
            if cur_w + space_w + w_len <= max_width:
                cur_line.append((w_segs, w_len))
                cur_w += space_w + w_len
            else:
                lines.append((cur_line, False))
                cur_line = [(w_segs, w_len)]
                cur_w = w_len
    if cur_line:
        lines.append((cur_line, True))
    return lines


def draw_justified_segments(draw, segments, x_left, x_right, y, is_last, space_w):
    word_items = []
    for item in segments:
        if isinstance(item, tuple):
            w = item[2].getlength(item[0])
            word_items.append(([item], w))
        else:
            w = sum(sub[2].getlength(sub[0]) for sub in item)
            word_items.append((item, w))

    max_w = x_right - x_left
    if is_last or len(word_items) == 1:
        cur_x = float(x_left)
        for subs, _ in word_items:
            for txt, col, f_obj in subs:
                draw.text((int(round(cur_x)), y), txt, font=f_obj, fill=col)
                cur_x += f_obj.getlength(txt)
            cur_x += space_w
    else:
        tot_w = sum(w for _, w in word_items)
        gaps = len(word_items) - 1
        gap_w = (max_w - tot_w) / gaps
        cur_x = float(x_left)
        for subs, _ in word_items:
            for txt, col, f_obj in subs:
                draw.text((int(round(cur_x)), y), txt, font=f_obj, fill=col)
                cur_x += f_obj.getlength(txt)
            cur_x += gap_w


# ==============================================================================
# 1. GERAÇÃO DO CARD DE PREVISÃO DIÁRIA (6K AZUL)
# ==============================================================================
def simplify_overview(raw, dia_resumo):
    """
    Traduz o 1º parágrafo técnico do portal para linguagem acessível à população,
    preservando integralmente todo o conteúdo meteorológico descrito no site.
    """
    txt = (raw or "").strip()
    if not txt:
        insp = dia_resumo.get("inspecao_tempo_severo", {}) or {}
        dia = (insp.get("dia_semana") or "").lower()
        abertura = f"Neste {dia}," if dia in ("sábado", "domingo") else (f"Nesta {dia}," if dia else "Neste dia,")
        return f"{abertura} o tempo segue com variação de nuvens e umidade vinda do mar."

    # 1. Preserva menção a ciclone em linguagem simples antes de limpar parênteses técnicos
    txt = re.sub(
        r"\(retaguarda da frente fria associada a um ciclone extratropical em alto-mar\)",
        "ligada a um ciclone em alto-mar",
        txt,
        flags=re.I,
    )
    txt = re.sub(
        r"\(sistema pós-frontal associada a um ciclone extratropical em alto-mar\)",
        "ligada a um ciclone em alto-mar",
        txt,
        flags=re.I,
    )
    txt = re.sub(
        r"\(sistema pós-frontal associado a um ciclone extratropical em alto-mar\)",
        "ligado a um ciclone em alto-mar",
        txt,
        flags=re.I,
    )
    txt = re.sub(
        r"associada a (?:um )?ciclone extratropical (?:em alto-mar|no Atlântico Sul)",
        "ligada a um ciclone em alto-mar",
        txt,
        flags=re.I,
    )

    # Detecta se o dia permanece quente (Tmax >= 30°C) para nunca falar em "ar mais frio" / "queda nas temperaturas" com 32°C+
    _tmax_day = None
    _pilar_t = str(((dia_resumo or {}).get("pilares") or {}).get("temp", {}).get("val") or "")
    _mt = re.search(r"a\s*(\d+(?:[.,]\d+)?)\s*°?C", _pilar_t, re.I)
    if _mt:
        try:
            _tmax_day = float(_mt.group(1).replace(",", "."))
        except Exception:
            _tmax_day = None
    _dia_quente = (_tmax_day is not None and _tmax_day >= 30.0)

    # 2. Substituições ordenadas (mais específicas primeiro) mantendo TODO o conteúdo original
    replacements = [
        # Sistemas pós-frontais (se Tmax >= 30°C, evita falar em "ar mais frio")
        (
            r"a atuação do sistema pós-frontal \(retaguarda da frente fria\)",
            "a umidade vinda do mar após a passagem da frente fria" if _dia_quente else "o ar mais frio que fica após a passagem da frente fria",
        ),
        (
            r"a atuação do sistema pós-frontal",
            "a umidade vinda do mar após a passagem da frente fria" if _dia_quente else "o ar mais frio que fica após a passagem da frente fria",
        ),
        (
            r"a massa de ar frio e úmido na retaguarda da frente fria \(sistema pós-frontal\)",
            "a umidade vinda do mar após a passagem da frente fria" if _dia_quente else "o ar frio e úmido que fica após a passagem da frente fria",
        ),
        (
            r"a massa de ar frio e úmido na retaguarda da frente fria",
            "a umidade vinda do mar após a passagem da frente fria" if _dia_quente else "o ar frio e úmido que fica após a passagem da frente fria",
        ),
        (
            r"o afastamento do sistema pós-frontal para o oceano e o ingresso de uma massa de ar mais estável associada à alta pressão migratória",
            "o afastamento da frente fria para o oceano e a entrada de uma massa de ar mais firme",
        ),
        # Frentes frias
        (
            r"a aproximação e atuação de um novo sistema frontal na costa fluminense",
            "a aproximação e a passagem de uma nova frente fria pela região",
        ),
        (
            r"a aproximação e passagem de uma frente fria",
            "a aproximação e a passagem de uma frente fria",
        ),
        (
            r"um novo sistema frontal na costa fluminense",
            "uma nova frente fria na região",
        ),
        # Cavados e convecção
        (
            r"o forte aquecimento diurno somado à passagem de um cavado em médios níveis da atmosfera e à elevada umidade favorece nuvens de desenvolvimento vertical \(Cumulonimbus\)",
            "o calor forte e a alta umidade, somados a áreas de instabilidade na atmosfera, favorecem a formação de nuvens carregadas",
        ),
        (
            r"a atuação persistente de cavados atmosféricos acoplados a um canal de umidade tropical alimenta áreas de instabilidade contínuas,\s*mantendo",
            "um corredor de umidade mantém áreas de instabilidade contínuas sobre a região, com",
        ),
        (
            r"a atuação persistente de cavados atmosféricos acoplados a um canal de umidade tropical alimenta áreas de instabilidade contínuas",
            "um corredor de umidade mantém áreas de instabilidade contínuas sobre a região",
        ),
        (
            r"a passagem de um cavado costeiro induz rotação dos ventos do quadrante Norte para Sul/Sudoeste",
            "uma área de baixa pressão na costa muda a direção dos ventos de norte para sul",
        ),
        (
            r"passagem de um cavado em médios níveis da atmosfera",
            "áreas de instabilidade na atmosfera",
        ),
        (
            r"nuvens de desenvolvimento vertical \(Cumulonimbus\)",
            "nuvens carregadas",
        ),
        (
            r"nuvens de desenvolvimento vertical",
            "nuvens carregadas",
        ),
        # Alta pressão / ASAS
        (
            r"o avanço de uma alta pressão costeira na retaguarda do cavado estabelece",
            "a chegada de uma massa de ar mais firme traz",
        ),
        (
            r"o fortalecimento de crista atmosférica na borda da Alta Subtropical do Atlântico Sul \(ASAS\), em padrão pré-frontal",
            "um sistema de alta pressão antes da mudança no tempo",
        ),
        (
            r"o predomínio da borda ocidental da Alta Subtropical do Atlântico Sul \(ASAS\)",
            "um sistema de alta pressão",
        ),
        (
            r"a atuação da borda ocidental da Alta Subtropical do Atlântico Sul \(ASAS\)",
            "um sistema de alta pressão",
        ),
        (
            r"Alta Subtropical do Atlântico Sul \(ASAS\)",
            "sistema de alta pressão",
        ),
        (r"com subsidência atmosférica,\s*", ", "),
        (r"favorece advecção de ar quente", "traz ar mais quente"),
        (r"advecção de ar quente", "entrada de ar mais quente"),
        # Ventos e circulação no 1º parágrafo
        (r"promove rotação dos ventos\s*(?:\([^)]*\))?\s*e convergência de umidade", "mudam a direção dos ventos e aumentam a umidade"),
        (r"provoca rotação gradual dos ventos\s*(?:\([^)]*\))?", "mudam aos poucos a direção dos ventos"),
        (r"favorecem a rotação gradual dos ventos\s*(?:\([^)]*\))?", "mudam aos poucos a direção dos ventos"),
        (r"ventos persistentes do quadrante Sul/Sudoeste\s*(?:\([^)]*\))?\s*transportando umidade do oceano para a costa", "ventos constantes vindos do sul trazendo umidade do mar"),
        (r"direciona ventos marítimos\s*(?:\([^)]*\))?\s*para o litoral", "traz ventos do mar para a cidade"),
        (r"mantém circulação marítimos de Sudeste/Leste\s*(?:\([^)]*\))?", "mantém ventos vindos do mar"),
        (r"sustenta fluxo marítimos de Sudeste/Leste\s*(?:\([^)]*\))?", "mantém ventos vindos do mar"),
        (r"estabelece ventos marítimos de Sudeste/Leste\s*(?:\([^)]*\))?", "traz ventos vindos do mar"),
        (r"mantém circulação de Leste/Nordeste\s*(?:\([^)]*\))?", "mantém ventos vindos do mar"),
        (r"sustenta fluxo de Leste/Nordeste\s*(?:\([^)]*\))?", "mantém ventos vindos do mar"),
        (r"mantém circulação do quadrante Norte/Nordeste\s*(?:\([^)]*\))?", "mantém ventos vindos de norte e nordeste"),
        (r"sustenta fluxo do quadrante Norte/Nordeste\s*(?:\([^)]*\))?", "mantém ventos vindos de norte e nordeste"),
        (r"mantém circulação do quadrante Sul/Sudoeste\s*(?:\([^)]*\))?", "mantém ventos vindos do sul"),
        (r"sustenta fluxo do quadrante Sul/Sudoeste\s*(?:\([^)]*\))?", "mantém ventos vindos do sul"),
        (r"ventos do quadrante Sul/Sudoeste", "ventos vindos do sul"),
        (r"ventos do quadrante Norte/Nordeste", "ventos vindos de norte e nordeste"),
        (r"ventos marítimos de Sudeste/Leste", "ventos vindos do mar"),
        (r"a circulação de umidade vinda do oceano com ventos costeiros", "a umidade vinda do mar com ventos"),
        (r"associada a perturbações em superfície", "junto a áreas de instabilidade"),
        # Vocabulário técnico geral -> acessível sem perder significado
        (r"\bdeclínio térmico\b", "tempo abafado" if _dia_quente else "queda nas temperaturas"),
        (r"\belevação térmica\b", "subida nas temperaturas"),
        (r"\balívio térmico\b", "clima mais ameno"),
        (r"\baumento da nebulosidade\b", "aumento de nuvens"),
        (r"\bnebulosidade variável\b", "variação de nuvens"),
        (r"\bchuva recorrente\b", "chuva frequente"),
        (r"\baquecimento vespertino\b", "calor da tarde"),
        (r"\bcalor acentuado\b", "calor forte"),
        (r"\bumidade relativa\b", "umidade do ar"),
        (r"\b(?:muito\s+)?isoladas\s+por efeito local\b", "muito isoladas"),
        (r"\bpor efeito local\b", "em pontos isolados"),
        (r"\bem mesoescala\b", ""),
    ]

    for pat, rep in replacements:
        txt = re.sub(pat, rep, txt, flags=re.I)

    # 3. Remove parênteses meramente técnicos de direções de bússola / siglas (ex.: "(de SE-S para N-NE)", "(NE)", "(ASAS)")
    txt = re.sub(
        r"\s*\((?:(?:de\s+)?[NSEW/-]+(?:\s+(?:para|rondando para)\s+[NSEW/-]+)?|fluxo de [^)]+|sistema pós-frontal|ASAS|Cumulonimbus)\)",
        "",
        txt,
        flags=re.I,
    )

    # 4. Limpeza final de espaços e pontuação
    txt = re.sub(r"antes da mudança no tempo,\s*traz", "antes da mudança no tempo traz", txt, flags=re.I)
    txt = re.sub(r"\s{2,}", " ", txt)
    txt = re.sub(r"\s+([,.;:])", r"\1", txt)
    txt = re.sub(r",\s*,", ",", txt)
    txt = txt.strip()
    if txt and not txt.endswith("."):
        txt += "."
    return txt


def build_wind_paragraph(raw_p5, dia_resumo):
    """
    Constrói o parágrafo de ventos seguindo fielmente a classificação do site
    (ventos médios + rajadas na Escala de Beaufort / PLANCON).
    """
    raw = (raw_p5 or "").strip()
    m_raj = re.search(r"até\s+(\d+)\s*km/h", raw, re.I)
    raj_val = int(m_raj.group(1)) if m_raj else None

    # Extrai classificação exata dos ventos e das rajadas do texto do portal
    m_wind = re.search(
        r"Ventos\s+(.+?)\s+(?:de\s+[NSEW/-]|predominantes|\()",
        raw,
        re.I,
    )
    wind_adj = m_wind.group(1).strip().lower() if m_wind else ""

    m_raj_adj = re.search(r"com\s+rajadas\s+(.+?)\s+de\s+até\s+\d+\s*km/h", raw, re.I)
    raj_adj = m_raj_adj.group(1).strip().lower() if m_raj_adj else ""

    # Fallback coerente com a Escala de Beaufort do portal caso falte no texto
    if not raj_adj and raj_val is not None:
        if raj_val < 20:
            raj_adj = "fracas"
        elif raj_val < 29:
            raj_adj = "fracas a moderadas"
        elif raj_val <= 40:
            raj_adj = "moderadas"
        elif raj_val <= 55:
            raj_adj = "moderadas a fortes"
        elif raj_val <= 75:
            raj_adj = "muito fortes"
        else:
            raj_adj = "tempestuosas (vendaval)"

    if not wind_adj:
        iv = (dia_resumo.get("intensidade_vento") or "").lower()
        if "muito forte" in iv or "vendaval" in iv:
            wind_adj = "muito fortes"
        elif "moderado a forte" in iv:
            wind_adj = "moderados a fortes"
        elif "moderado" in iv and "fraco" not in iv:
            wind_adj = "moderados"
        elif "fraco a moderado" in iv:
            wind_adj = "fracos a moderados"
        else:
            wind_adj = "fracos"

    if raj_val is None:
        return f"Os ventos estarão {wind_adj}."

    # Normaliza para comparar se o grau das rajadas coincide com o dos ventos
    norm_w = wind_adj.replace("calmos a muito fracos", "fracos")
    norm_r = (
        raj_adj.replace("fracas", "fracos")
        .replace("moderadas", "moderados")
        .replace("tempestuosas", "tempestuosos")
    )

    if norm_w == norm_r:
        return f"Os ventos estarão {wind_adj}, com rajadas de até {raj_val}\u00A0km/h."

    # Ex.: Ventos fracos + rajadas fracas a moderadas (até 24 km/h) -> "fracos a moderados, com rajadas de até 24 km/h."
    if norm_w == "fracos" and norm_r == "fracos a moderados":
        return f"Os ventos estarão fracos a moderados, com rajadas de até {raj_val}\u00A0km/h."

    # Se vento médio é fraco mas há rajada forte/muito forte ligada a tempestade/trovoada, contextualiza corretamente
    _ic = f"{(dia_resumo or {}).get('intensidade_chuva', '')} {(dia_resumo or {}).get('subtitulo', '')}".lower()
    if norm_w == "fracos" and raj_val >= 50 and any(k in _ic for k in ("tempestade", "trovoada", "pancada")):
        return f"Os ventos estarão {wind_adj}, com rajadas de até {raj_val}\u00A0km/h em caso de tempestade."

    # Demais combinações (ex.: Ventos fracos + rajadas moderadas / moderadas a fortes / muito fortes):
    # segue literalmente o que está descrito no site
    return f"Os ventos estarão {wind_adj}, com rajadas {raj_adj} de até {raj_val}\u00A0km/h."


_EXPLICIT_RAIN_INTENSITY_RE = re.compile(
    r"\b(?:chuvisco|garoa|muito\s+fracas?|fracas?(?:\s+a\s+moderadas?)?|moderadas?(?:\s+a\s+(?:fortes?|intensas?))?|muito\s+fortes?|fort[ií]ssimas?|fortes?)\b",
    re.I,
)


def _infer_rain_intensity_label(dia_resumo, raw_low=""):
    """
    Infere o rótulo explícito de intensidade da chuva (chuvisco, fraca, fraca a moderada,
    moderada, moderada a forte, forte ou fortíssima) a partir dos dados oficiais do portal
    (intensidade_chuva, média de consenso, taxa horária de pico e severidade de alerta).
    Garante que o card azul da Previsão Diária NUNCA omita a intensidade da chuva e nunca
    exagere o volume numérico previsto (ex.: consenso de 5 mm não vira moderada a forte).
    """
    int_chuva = (dia_resumo.get("intensidade_chuva") or "").lower()
    inspecao = dia_resumo.get("inspecao_tempo_severo") or {}
    chuva_info = inspecao.get("chuva") or {}
    alerta_cor = (dia_resumo.get("alerta_inmet_cor") or inspecao.get("alerta_cor") or "").lower()
    taxa_pico = (chuva_info.get("taxa_horaria_pico") or "").lower()

    # Tenta ler média diária em mm com múltiplos fallbacks para evitar dessincronia com o portal
    media_mm = None
    raw_media = chuva_info.get("media_continua_modelos_mm")
    if raw_media is not None:
        try:
            media_mm = float(raw_media)
        except Exception:
            media_mm = None
    if media_mm is None:
        pilar_chuva = str(((dia_resumo.get("pilares") or {}).get("chuva") or {}).get("val") or "")
        m_pil = re.search(r"(\d+(?:[.,]\d+)?)\s*mm\b", pilar_chuva, re.I)
        if m_pil:
            media_mm = float(m_pil.group(1).replace(",", "."))
    if media_mm is None and raw_low:
        m_mm = re.search(r"consenso(?:\s+p50)?\s+de\s+(\d+(?:[.,]\d+)?)\s*mm", raw_low, re.I)
        if m_mm:
            media_mm = float(m_mm.group(1).replace(",", "."))
    has_numeric_mm = media_mm is not None
    media_mm = float(media_mm or 0.0)

    teto_mm = 0.0
    try:
        teto_mm = float(chuva_info.get("teto_tempestade_alerta_mm") or 0.0)
    except Exception:
        teto_mm = 0.0

    # 1. Rótulos já explícitos em intensidade_chuva (calibrados com volume numérico em mm e alerta)
    if "fortíssima" in int_chuva or "fortissima" in int_chuva or "extrema" in int_chuva or "severa" in int_chuva:
        return "fortíssima"
    if "muito forte" in int_chuva:
        return "forte a fortíssima"
    if "moderada a forte" in int_chuva:
        return "moderada a forte"
    if "forte" in int_chuva and (not has_numeric_mm or media_mm >= 25.0):
        return "forte"
    if "fraca a moderada" in int_chuva:
        return "fraca a moderada"
    if "moderada" in int_chuva and not (("laranja" in alerta_cor or "30 a 60" in taxa_pico) and media_mm >= 12.0):
        return "moderada"
    if "chuvisco" in int_chuva or "garoa" in int_chuva:
        return "chuvisco"
    if "muito fraca" in int_chuva:
        return "muito fraca"
    if "fraca" in int_chuva:
        return "fraca"

    # 2. Severidade coerente com o volume numérico previsto (P50) e alertas INMET vigentes
    has_alert_signal = (
        "amarelo" in alerta_cor
        or "laranja" in alerta_cor
        or "vermelho" in alerta_cor
        or "20 a 30" in taxa_pico
        or "30 a 60" in taxa_pico
        or "tempestad" in int_chuva
        or "intens" in int_chuva
        or teto_mm >= 40.0
    )
    if ("vermelho" in alerta_cor or "grande perigo" in alerta_cor) and (media_mm >= 30.0 or not has_numeric_mm):
        return "fortíssima"
    if media_mm >= 80.0:
        return "fortíssima"
    if ("laranja" in alerta_cor or "30 a 60" in taxa_pico) and (media_mm >= 25.0 or not has_numeric_mm):
        return "forte"
    if media_mm >= 50.0 or (media_mm >= 35.0 and has_alert_signal):
        return "forte"
    if (
        media_mm >= 25.0
        or (media_mm >= 20.0 and has_alert_signal)
        or (("laranja" in alerta_cor or "30 a 60" in taxa_pico) and media_mm >= 12.0)
    ):
        return "moderada a forte"
    if media_mm >= 15.0 or (media_mm >= 10.0 and has_alert_signal):
        return "moderada"
    if media_mm >= 6.0:
        return "fraca a moderada"
    if media_mm >= 1.2 or has_alert_signal:
        return "fraca"
    return "chuvisco"


def _ensure_explicit_rain_intensity(txt, dia_resumo, raw_low=""):
    """Garante que a frase de chuva sempre contenha explicitamente a intensidade (chuvisco/fraca/moderada/forte/fortíssima)."""
    if not txt or txt.lower().startswith("não há previsão de chuva"):
        return txt
    if _EXPLICIT_RAIN_INTENSITY_RE.search(txt):
        return txt

    label = _infer_rain_intensity_label(dia_resumo, raw_low)

    # Caso 1: "chuvas intensas localizadas em forma de pancadas..." -> "chuva moderada a forte em forma de pancadas..."
    if re.search(r"\bchuvas intensas(?:\s+localizadas)?\b", txt, flags=re.I):
        return re.sub(r"\bchuvas intensas(?:\s+localizadas)?\b", f"chuva {label}", txt, count=1, flags=re.I)

    # Caso 2: "pancadas de chuva com risco de tempestade..." -> "pancadas de chuva moderada a forte, com risco de tempestade..."
    if re.search(r"\bpancadas de chuva\b", txt, flags=re.I):
        if label == "chuvisco":
            return re.sub(r"\bpancadas de chuva\b", "chuvisco isolado", txt, count=1, flags=re.I)
        return re.sub(
            r"\bpancadas de chuva(\s+com\b)?",
            lambda m: f"pancadas de chuva {label}" + (f",{m.group(1)}" if m.group(1) else ""),
            txt,
            count=1,
            flags=re.I,
        )

    # Caso 3: Menção genérica a "chuva" sem intensidade
    if re.search(r"\bchuva\b", txt, flags=re.I):
        repl = "chuvisco" if label == "chuvisco" else f"chuva {label}"
        return re.sub(r"\bchuva\b", repl, txt, count=1, flags=re.I)

    # Caso 4: Fallback seguro anexando a intensidade ao final da frase
    base = txt.rstrip(".")
    return f"{base} (intensidade {label})."


def build_rain_paragraph(raw_p2, dia_resumo):
    """
    Constrói o 2º parágrafo (chuva) de forma estritamente fiel ao texto oficial do site
    (informe_populacao[1]), removendo apenas volume em mm, probabilidade e janela horária
    já descrita no 1º parágrafo, traduzindo termos técnicos (ex.: pós-frontal) para
    linguagem acessível à população e GARANTINDO sempre a intensidade explícita da chuva
    (chuvisco, fraca, fraca a moderada, moderada, moderada a forte, forte ou fortíssima).
    """
    txt = (raw_p2 or "").strip()
    int_chuva = (dia_resumo.get("intensidade_chuva") or "").lower()

    if txt:
        raw_low = txt.lower()
        # 1. Dia sem chuva significativa (verificado antes de remover parênteses de consenso)
        if (
            "sem chuva significativa" in raw_low
            or "sem previsão de chuva" in raw_low
            or "tempo seco" in raw_low
            or (bool(re.search(r"(?<!\d)0[.,]0\s*mm\b", raw_low)) and "alerta" not in int_chuva)
        ):
            return "Não há previsão de chuva."

        # 2. Remove cláusula de consenso/volume/probabilidade em mm no final
        txt = re.sub(
            r"\s*\((?:consenso(?: P50)? de|m[eé]dia de|acumulado (?:estimado|previsto) de)[^)]*\)",
            "",
            txt,
            flags=re.I,
        ).strip()

        # 3. Remove parêntese secundário de janela ("(com maior intensidade entre ...)")
        txt = re.sub(r"\s*\(com maior intensidade [^)]*\)", "", txt, flags=re.I).strip()

        # 4. Converte "(com possibilidade de ...)" em oração fluida com vírgula
        txt = re.sub(r"\s*\((com possibilidade [^)]+)\)", r", \1", txt, flags=re.I)

        # 5. Remove janela temporal / turnos já detalhados no site
        txt = re.sub(
            r"\s+(?:"
            r"ao longo do dia|"
            r"entre a (?:madrugada|manhã|tarde) e a (?:manhã|tarde|noite)|"
            r"entre (?:madrugada|manhã|tarde) e (?:manhã|tarde|noite)|"
            r"concentrada no período da noite|"
            r"a partir da (?:manhã|tarde|noite)|"
            r"principalmente (?:pela manhã|à tarde|à noite|de madrugada)|"
            r"durante a (?:madrugada|manhã|tarde|noite)"
            r")\b",
            "",
            txt,
            flags=re.I,
        )

        # 6. Simplifica termos técnicos preservando integralmente a classificação de intensidade
        txt = re.sub(r"\s+sustentada pela umidade oceânica\b", "", txt, flags=re.I)
        txt = re.sub(r"\bchuva pós-frontal,\s*com\s+", "", txt, flags=re.I)
        txt = re.sub(r"\bchuva pós-frontal\s+", "chuva ", txt, flags=re.I)
        txt = re.sub(r"\bchuva extrema\s*/\s*muito forte\b", "chuva fortíssima", txt, flags=re.I)
        txt = re.sub(r"\bchuva significativa a forte\b", "chuva forte", txt, flags=re.I)
        txt = re.sub(r"\bchuva muito fraca ou chuvisco e\b", "chuvisco ou chuva muito fraca e", txt, flags=re.I)
        if re.search(r"\bpancadas\s+fortes\b", txt, flags=re.I):
            lbl_pf = _infer_rain_intensity_label(dia_resumo, raw_low=raw_low)
            txt = re.sub(
                r"\bpancadas\s+fortes(\s+com\b)?",
                lambda m: f"pancadas de chuva {lbl_pf}" + (f",{m.group(1)}" if m.group(1) else ""),
                txt,
                count=1,
                flags=re.I,
            )

        # 7. Garante SEMPRE intensidade explícita (chuvisco, fraca, moderada, forte, fortíssima)
        txt = _ensure_explicit_rain_intensity(txt, dia_resumo, raw_low=raw_low)

        # 8. Padroniza abertura clássica do card ("Há previsão de ...")
        txt = re.sub(r"^Previsão de\s+", "Há previsão de ", txt, flags=re.I)
        if not re.match(r"^(?:Há previsão|Não há previsão)\b", txt, flags=re.I):
            txt = "Há previsão de " + txt[0].lower() + txt[1:]

        # 9. Limpeza final de espaços e pontuação
        txt = re.sub(r"\s{2,}", " ", txt)
        txt = re.sub(r"\s+([,.;:])", r"\1", txt)
        txt = txt.strip().rstrip(",;:")
        if txt and not txt.endswith("."):
            txt += "."
        return txt

    # Fallback caso informe_populacao[1] esteja ausente
    if "sem chuva" in int_chuva:
        return "Não há previsão de chuva."
    label = _infer_rain_intensity_label(dia_resumo, "")
    if label == "chuvisco":
        return "Há previsão de chuvisco isolado."
    if "tempestad" in int_chuva:
        return f"Há previsão de pancadas de chuva {label}, com risco de tempestade."
    if "intens" in int_chuva:
        return f"Há previsão de pancadas de chuva {label}."
    return f"Há previsão de chuva {label}."


def build_daily_paragraphs_from_portal(dia_resumo, override_chuva=None):
    """Converte o objeto dias_resumo do portal nas frases padronizadas do card Diário."""
    inf = dia_resumo.get("informe_populacao", [])

    # Parágrafo 1: Panorama do dia em linguagem acessível sem perder o conteúdo do site
    p1 = simplify_overview(inf[0] if len(inf) > 0 else "", dia_resumo)

    # Parágrafo 2: Classificação da Chuva fiel ao texto oficial do site (sem mm/horários)
    p2 = build_rain_paragraph(inf[1] if len(inf) > 1 else "", dia_resumo)

    # Ajuste manual opcional de chuva (ex.: --override-chuva="chuva fraca a moderada")
    if override_chuva:
        ov = override_chuva.strip().rstrip(".")
        p2 = f"Há previsão de {ov}."
        p1_new = re.sub(
            r"(?:chance|possibilidade)\s+de\s+(?:chuvisco isolado|chuva[^,.;]*)",
            f"chance de {ov}",
            p1,
            flags=re.I,
        )
        if p1_new == p1:
            p1_new = re.sub(
                r"(?:chuvisco isolado|chuva frequente|pancadas de chuva(?: acompanhadas de raios e trovoadas| e trovoadas)?)",
                ov,
                p1,
                flags=re.I,
            )
        p1 = p1_new

    # Parágrafo 3: Temperaturas + Região Rural em laranja negrito
    if len(inf) > 2 and inf[2]:
        p3 = inf[2]
        # Remove trecho intermediário de sensação térmica (já há card dedicado) para manter texto enxuto e fonte grande
        p3 = re.sub(r",\s*(?:com|e)\s+sensação térmica[^.]+", "", p3, flags=re.I)
        p3 = re.sub(
            r"^Mesmo com leve recuo em relação ao dia anterior,\s*o tempo segue quente e abafado,\s*com temperaturas variando entre\s*",
            "O tempo segue quente e abafado, com ",
            p3,
            flags=re.I,
        )
        if not p3.startswith("As ") and p3.startswith("Temperaturas"):
            p3 = "As t" + p3[1:]
        # Se o dia segue quente (máxima >= 31°C), não fala em "queda" no texto do card
        _m_p3_max = re.search(r"máxima(?:\s+contida)?\s+de\s+(\d+(?:[.,]\d+)?)\s*°?C", p3, re.I)
        _p3_quente = bool(_m_p3_max and float(_m_p3_max.group(1).replace(",", ".")) >= 31.0)
        # Linguagem simples com concordância natural
        if _p3_quente:
            p3 = re.sub(
                r"^As temperaturas em declínio térmico,?\s*",
                "O tempo segue quente e abafado, com temperaturas ",
                p3,
                flags=re.I,
            )
            p3 = re.sub(r"em declínio térmico,?\s*", "seguem elevadas, ", p3, flags=re.I)
            p3 = re.sub(r"declínio térmico", "tempo abafado", p3, flags=re.I)
        else:
            p3 = re.sub(r"^As temperaturas em declínio térmico,?\s*", "As temperaturas ficam em queda, ", p3, flags=re.I)
            p3 = re.sub(r"em declínio térmico,?\s*", "em queda, ", p3, flags=re.I)
            p3 = re.sub(r"declínio térmico", "queda de temperatura", p3, flags=re.I)
        p3 = re.sub(r"^As temperaturas estáveis\b", "As temperaturas ficam estáveis", p3, flags=re.I)
        p3 = re.sub(r"máxima contida", "máxima", p3, flags=re.I)
        p3 = re.sub(r"\bmínima de\b", "mínima de", p3)
        p3 = p3.replace("região rural", "**região rural**")
        p3 = re.sub(r"e\s+(\d+°C\.)", "e\u00A0\\1", p3)
    else:
        p3 = "As temperaturas variam entre mínima de 22°C ao amanhecer e máxima de 30°C à tarde. Na **região rural**, oscilam entre 20°C e\u00A028°C."

    # Parágrafo 4: Umidade Relativa
    if len(inf) > 3 and inf[3]:
        p4 = re.sub(r"\s*\(Ar [^)]+\)", "", inf[3]).strip()
        p4 = p4.replace("nas horas mais quentes da tarde", "no período da tarde")
    else:
        p4 = "A umidade relativa do ar oscila entre 60% no período da tarde e 100% na madrugada."

    # Parágrafo 5: Ventos e Rajadas (fiel ao site e à escala de intensidade)
    raw_p5 = inf[4] if len(inf) > 4 else ""
    p5 = build_wind_paragraph(raw_p5, dia_resumo)

    # Parágrafo 6: Condição do Mar (ignorando menções negativas como "sem avisos de ressaca")
    raw_p6 = re.sub(r"\(sem avisos[^)]*\)", "", (inf[5] if len(inf) > 5 else ""), flags=re.I).lower()
    if "ressaca" in raw_p6 or "muito grosso" in raw_p6 or "mar grosso" in raw_p6:
        p6 = "O mar estará muito agitado com risco de ressaca."
    elif "agitado" in raw_p6:
        p6 = "O mar estará moderado a agitado."
    else:
        p6 = "O mar estará calmo a moderado."

    return [p1, p2, p3, p4, p5, p6]


def generate_daily_forecast_card(
    blue_tpl_path,
    boletim_metadata,
    override_chuva=None,
    target_date=None,
    out_dir=None,
    mirror_downloads=True,
    return_meta=False,
):
    dias = boletim_metadata.get("dias_resumo", [])
    if not dias:
        raise RuntimeError("dias_resumo vazio em boletim_metadata.json")
    alvo_date = target_date_brt(target_date)
    alvo_iso = alvo_date.isoformat()
    d0 = next((d for d in dias if str(d.get("data_iso", "")).startswith(alvo_iso)), None)
    if d0 is None:
        raise RuntimeError(f"Dia {alvo_iso} não encontrado em dias_resumo do portal")

    inspec = d0.get("inspecao_tempo_severo", {})
    dia_semana = inspec.get("dia_semana") or d0.get("dia", "Hoje").split("•")[0].strip().capitalize()
    data_br = inspec.get("data_br") or alvo_date.strftime("%d/%m/%Y")
    title_text = f"{dia_semana} {data_br}"

    paragraphs_raw = build_daily_paragraphs_from_portal(d0, override_chuva=override_chuva)

    im = Image.open(blue_tpl_path).convert("RGB")
    draw = ImageDraw.Draw(im)

    font_title = ImageFont.truetype(FONT_REG_PATH, 142)
    tbbox = font_title.getbbox(title_text)
    tw = tbbox[2] - tbbox[0]
    tx = int(1729 - tw / 2) - tbbox[0]
    ty = 1435 - tbbox[1]
    draw.text((tx, ty), title_text, font=font_title, fill=WHITE)

    margin_x = 172
    max_width = 3223 - margin_x
    avail_top = 1770
    avail_bot = 5240
    avail_h = avail_bot - avail_top

    best_fs = 122
    best_wrapped = None
    best_total_h = 0

    for fs in range(136, 100, -1):
        f_reg = ImageFont.truetype(FONT_REG_PATH, fs)
        f_bold = ImageFont.truetype(FONT_BOLD_PATH, fs)
        space_w = f_reg.getlength(" ")
        line_h = int(fs * 1.48)
        para_gap = int(fs * 1.05)

        all_wrapped = []
        total_h = 0
        has_orphan = False
        for p_idx, p_txt in enumerate(paragraphs_raw):
            words = parse_paragraph_to_words(p_txt, f_reg, f_bold)
            wlines = wrap_words(words, max_width, space_w)
            all_wrapped.append(wlines)
            if len(wlines) > 1 and len(wlines[-1][0]) == 1 and " " not in "".join(s[0] for s in wlines[-1][0][0][0]):
                has_orphan = True
            total_h += len(wlines) * line_h
            if p_idx < len(paragraphs_raw) - 1:
                total_h += para_gap

        p2_ok = (len(all_wrapped[1]) == 1) if len(paragraphs_raw[1]) <= 48 else (len(all_wrapped[1]) <= 2)
        if total_h <= avail_h and not has_orphan and p2_ok:
            best_fs = fs
            best_wrapped = all_wrapped
            best_total_h = total_h
            break

    if best_wrapped is None:
        best_fs = 116
        f_reg = ImageFont.truetype(FONT_REG_PATH, best_fs)
        f_bold = ImageFont.truetype(FONT_BOLD_PATH, best_fs)
        space_w = f_reg.getlength(" ")
        line_h = int(best_fs * 1.48)
        para_gap = int(best_fs * 1.05)
        best_wrapped = [wrap_words(parse_paragraph_to_words(p, f_reg, f_bold), max_width, space_w) for p in paragraphs_raw]
        best_total_h = sum(len(w) * line_h for w in best_wrapped) + (len(best_wrapped) - 1) * para_gap

    f_reg = ImageFont.truetype(FONT_REG_PATH, best_fs)
    f_bold = ImageFont.truetype(FONT_BOLD_PATH, best_fs)
    space_w = f_reg.getlength(" ")
    line_h = int(best_fs * 1.48)
    para_gap = int(best_fs * 1.05)

    cur_y = avail_top + (avail_h - best_total_h) // 2
    for wlines in best_wrapped:
        for line_words, is_last in wlines:
            if is_last or len(line_words) == 1:
                cur_x = float(margin_x)
                for w_segs, _ in line_words:
                    for substr, color, f_obj, seg_w in w_segs:
                        draw.text((int(round(cur_x)), cur_y), substr, font=f_obj, fill=color)
                        cur_x += seg_w
                    cur_x += space_w
            else:
                total_words_w = sum(w_len for _, w_len in line_words)
                gaps = len(line_words) - 1
                gap_w = (max_width - total_words_w) / gaps
                cur_x = float(margin_x)
                for w_segs, _ in line_words:
                    for substr, color, f_obj, seg_w in w_segs:
                        draw.text((int(round(cur_x)), cur_y), substr, font=f_obj, fill=color)
                        cur_x += seg_w
                    cur_x += gap_w
            cur_y += line_h
        cur_y += para_gap

    safe_date = data_br.replace("/", "_")
    fname = f"DIARIO_{safe_date}.png"
    out_path = save_card_image(im, fname, out_dir=out_dir, mirror_downloads=mirror_downloads)
    print(f"[OK] Previsão Diária 6K salva em: {out_path}")
    if return_meta:
        clean_resumo = " ".join(p.replace("**", "") for p in paragraphs_raw)
        return out_path, {
            "id": "diario",
            "categoria": "diario",
            "titulo": f"Previsão Diária — {title_text}",
            "subtitulo": "Panorama em linguagem acessível · Modelo Azul 6K",
            "fonte": "INMET, CPTEC, CHM, CEMADEN e INEA",
            "download_filename": fname,
            "data_br": data_br,
            "dia_semana": dia_semana,
            "data_iso": alvo_iso,
            "largura": im.size[0],
            "altura": im.size[1],
            "texto_resumo": clean_resumo,
            "paragrafos": [p.replace("**", "") for p in paragraphs_raw],
        }
    return out_path


# ==============================================================================
# 2. CAPTURA AUTOMÁTICA DO MAPA E GERAÇÃO DO ALERTA INMET (6K BRANCO)
# ==============================================================================
def capture_inmet_alert_map(polygons_with_colors, out_map_png):
    """
    Renderiza o mapa oficial Leaflet + OpenStreetMap + Polígonos GeoJSON do INMET
    centrado no Estado do Rio de Janeiro / Rio das Ostras e captura via Edge Headless.
    """
    features_js = []
    for poly_json, color_hex in polygons_with_colors:
        if not poly_json:
            continue
        try:
            geom = json.loads(poly_json) if isinstance(poly_json, str) else poly_json
            features_js.append(f"""
            L.geoJSON({json.dumps(geom)}, {{
                style: {{
                    color: '{color_hex}',
                    weight: 2,
                    opacity: 0.9,
                    fillColor: '{color_hex}',
                    fillOpacity: 0.55
                }}
            }}).addTo(map);
            """)
        except Exception:
            pass

    html_code = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body {{ margin: 0; padding: 0; width: 804px; height: 1026px; overflow: hidden; background: #aad3df; }}
    #map {{ width: 804px; height: 1026px; }}
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', {{
      zoomControl: true,
      attributionControl: true
    }}).setView([-22.05, -42.15], 8);

    L.tileLayer('https://{{s}}.tile.openstreetmap.org/{{z}}/{{x}}/{{y}}.png', {{
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }}).addTo(map);

    {''.join(features_js)}
  </script>
</body>
</html>"""

    tmp_html = OUTPUT_DIR / "_temp_inmet_map.html"
    tmp_raw_shot = OUTPUT_DIR / "_temp_inmet_raw.png"
    tmp_html.write_text(html_code, encoding="utf-8")

    if run_headless_screenshot(tmp_html, tmp_raw_shot, "820,1120", virtual_time_ms=6000):
        im_shot = Image.open(tmp_raw_shot).convert("RGB")
        im_crop = im_shot.crop((0, 0, 804, 1026))
        im_crop.save(out_map_png, quality=100)
        return True
    return False


def _parse_inmet_brt_dt(date_part, time_part):
    d = str(date_part or "").split("T")[0].split(" ")[0].strip()
    t = str(time_part or "23:59").replace("h", "").strip()[:5]
    if not d:
        return None
    if ":" not in t:
        t = "23:59"
    try:
        dt = datetime.strptime(f"{d} {t}", "%Y-%m-%d %H:%M")
        return dt.replace(tzinfo=timezone(timedelta(hours=-3)))
    except Exception:
        return None


def make_inmet_fingerprint(a):
    aid = str(a.get("id") or a.get("codigo") or "")
    sev = str(a.get("severidade") or "").strip()
    d_ini = str(a.get("data_inicio", a.get("inicio", ""))).split("T")[0].split(" ")[0].strip()
    h_ini = str(a.get("hora_inicio") or (str(a.get("inicio", "")).split(" ")[1] if " " in str(a.get("inicio", "")) else "00:00")).replace("h", "").strip()[:5]
    d_fim = str(a.get("data_fim", a.get("fim", ""))).split("T")[0].split(" ")[0].strip()
    h_fim = str(a.get("hora_fim") or (str(a.get("fim", "")).split(" ")[1] if " " in str(a.get("fim", "")) else "23:59")).replace("h", "").strip()[:5]
    return f"inmet|{aid}|{sev}|{d_ini} {h_ini}|{d_fim} {h_fim}"


def make_marinha_fingerprint(av):
    num = str(av.get("numero") or "").strip()
    tipo = str(av.get("tipo_full") or "AVISO DE MAU TEMPO").upper().strip()
    ini = str(av.get("inicio_utc") or "").strip()
    fim = str(av.get("fim_utc") or "").strip()
    return f"marinha|{num}|{tipo}|{ini}|{fim}"


def load_full_state():
    if STATE_FILE.exists():
        try:
            data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {
                    "sent": data.get("sent", {}) if isinstance(data.get("sent"), dict) else {},
                    "daily_sent": data.get("daily_sent", {}) if isinstance(data.get("daily_sent"), dict) else {},
                }
        except Exception:
            pass
    return {"sent": {}, "daily_sent": {}}


def load_sent_alerts():
    return load_full_state()["sent"]


def save_sent_alerts(new_records=None, daily_target_iso=None):
    """Registra alertas e/ou previsão diária enviados em state/sent_alerts.json."""
    new_records = new_records or []
    if not new_records and not daily_target_iso:
        return
    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc - timedelta(hours=3)
    cutoff = now_utc - timedelta(days=7)
    full_state = load_full_state()
    sent_map = full_state["sent"]
    daily_sent = full_state["daily_sent"]

    pruned = {}
    for fp, meta in sent_map.items():
        try:
            exp = datetime.fromisoformat(str(meta.get("expires_utc", "")).replace("Z", "+00:00"))
            if exp > cutoff:
                pruned[fp] = meta
        except Exception:
            pruned[fp] = meta

    for rec in new_records:
        fp = rec.get("fingerprint")
        if fp:
            pruned[fp] = {
                "sent_at_brt": now_brt.strftime("%Y-%m-%d %H:%M"),
                "expires_utc": rec.get("expires_utc") or (now_utc + timedelta(days=2)).isoformat(),
            }

    if daily_target_iso:
        daily_sent[daily_target_iso] = now_brt.strftime("%Y-%m-%d %H:%M")
        # Mantém apenas os últimos 15 dias em daily_sent
        for k in sorted(daily_sent.keys())[:-15]:
            daily_sent.pop(k, None)

    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(
        json.dumps({"sent": pruned, "daily_sent": daily_sent}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"[STATE] Estado atualizado em {STATE_FILE} (alertas={len(new_records)}, diario={daily_target_iso or 'nao'}).")


def _render_single_inmet_card(white_tpl_path, chosen, out_dir=None, mirror_downloads=True, return_meta=False):
    """Renderiza um card 6K individual 'Alerta - INMET' com o mapa focado no polígono daquele aviso."""
    aid = str(chosen.get("id") or "").strip()
    sev = chosen.get("severidade", "Perigo Potencial")
    c_hex = "#EF4444" if sev == "Grande Perigo" else ("#FF8200" if sev == "Perigo" else "#EEF13E")

    poly_list = [(chosen.get("poligono"), c_hex)] if chosen.get("poligono") else []
    map_png = OUTPUT_DIR / f"inmet_map_{aid or 'today'}.png"
    capture_inmet_alert_map(poly_list, map_png)

    if sev == "Grande Perigo":
        alerta_w1, alerta_w2, alerta_col = "alerta", "vermelho", RED
    elif sev == "Perigo":
        alerta_w1, alerta_w2, alerta_col = "alerta", "laranja", ORANGE
    else:
        alerta_w1, alerta_w2, alerta_col = "alerta", "amarelo", YELLOW

    desc_raw = (chosen.get("descricao") or "tempestades").lower()
    if "acumulado" in desc_raw:
        tipo_txt = "acumulado de chuva"
    elif "tempestade" in desc_raw:
        tipo_txt = "tempestades"
    elif "chuvas intensas" in desc_raw or "chuva" in desc_raw:
        tipo_txt = "chuvas intensas"
    elif "vendaval" in desc_raw or "vento" in desc_raw:
        tipo_txt = "ventos costeiros"
    else:
        tipo_txt = desc_raw

    d_ini_raw = str(chosen.get("data_inicio", chosen.get("inicio", ""))).split("T")[0].split(" ")[0]
    h_ini_raw = str(chosen.get("hora_inicio") or (str(chosen.get("inicio", "")).split(" ")[1] if " " in str(chosen.get("inicio", "")) else "00:00")).replace("h", "").strip()[:5]
    d_fim_raw = str(chosen.get("data_fim", chosen.get("fim", ""))).split("T")[0].split(" ")[0]
    h_fim_raw = str(chosen.get("hora_fim") or (str(chosen.get("fim", "")).split(" ")[1] if " " in str(chosen.get("fim", "")) else "23:59")).replace("h", "").strip()[:5]

    def fmt_d(iso_d):
        parts = iso_d.split("-")
        return f"{parts[2]}/{parts[1]}/{parts[0]}" if len(parts) == 3 else iso_d

    ini_str = f"{fmt_d(d_ini_raw)} {h_ini_raw}"
    fim_str = f"{fmt_d(d_fim_raw)} {h_fim_raw}"

    riscos_list = chosen.get("riscos", [])
    risco_raw = riscos_list[0] if riscos_list else "Chuva entre 20 e 30 mm/h ou até 50 mm/dia, ventos intensos (40-60 km/h)."
    m_sent = re.search(r"(Chuva\s+entre[^.]+?\.)", risco_raw, re.I)
    risco_sentence = m_sent.group(1).strip() if m_sent else risco_raw.split(".")[0].strip() + "."

    im = Image.open(white_tpl_path).convert("RGB")
    draw = ImageDraw.Draw(im)
    W, _ = im.size

    f_title = ImageFont.truetype(FONT_BOLD_PATH, 152)
    title_txt = "Alerta - INMET"
    tbbox = f_title.getbbox(title_txt)
    tw = tbbox[2] - tbbox[0]
    draw.text((int((W - tw) / 2) - tbbox[0], 1407 - tbbox[1]), title_txt, font=f_title, fill=BLUE)

    if map_png.exists():
        im_map = Image.open(map_png).convert("RGB").resize((1607, 2053), Image.Resampling.LANCZOS)
        im_map = im_map.filter(ImageFilter.UnsharpMask(radius=1.2, percent=115, threshold=2))
        im.paste(im_map, (892, 1732))

    x_left, x_right = 158, 3214
    max_w = x_right - x_left
    avail_top, avail_bot = 3915, 5120  # Mantém >= 330px de respiro antes de "Fontes: INMET - Avisos" (y=5449)
    avail_h = avail_bot - avail_top

    rest_text = f"{tipo_txt} iniciando em: {ini_str}. {risco_sentence}"
    best_layout = None
    for fs in range(140, 108, -2):
        f_reg = ImageFont.truetype(FONT_REG_PATH, fs)
        f_bold = ImageFont.truetype(FONT_BOLD_PATH, fs)
        space_w = f_reg.getlength(" ")
        line_h = int(fs * 1.38)
        para_gap = int(fs * 0.95)

        tokens = [
            ("INMET", BLUE, f_reg),
            ("publica", BLUE, f_reg),
            ("aviso", BLUE, f_reg),
            [("(", BLUE, f_reg), (alerta_w1, alerta_col, f_bold)],
            [(alerta_w2, alerta_col, f_bold), (")", BLUE, f_reg)],
            ("de", BLUE, f_reg),
        ]
        for w in rest_text.split():
            tokens.append((w, BLUE, f_reg))

        lines = []
        cur_line = []
        cur_w = 0.0
        for tok in tokens:
            w = tok[2].getlength(tok[0]) if isinstance(tok, tuple) else sum(s[2].getlength(s[0]) for s in tok)
            if not cur_line:
                cur_line.append(tok)
                cur_w = w
            elif cur_w + space_w + w <= max_w:
                cur_line.append(tok)
                cur_w += space_w + w
            else:
                lines.append((cur_line, False))
                cur_line = [tok]
                cur_w = w
        if cur_line:
            lines.append((cur_line, True))

        total_h = len(lines) * line_h + para_gap + line_h
        if total_h <= avail_h or fs == 110:
            best_layout = (fs, f_reg, space_w, line_h, para_gap, lines, total_h)
            break

    fs, f_reg, space_w, line_h, para_gap, lines, total_h = best_layout
    y_off = f_reg.getbbox("I")[1]
    cur_y = avail_top + (avail_h - total_h) // 2
    for l_segs, is_last in lines:
        draw_justified_segments(draw, l_segs, x_left, x_right, cur_y - y_off, is_last, space_w)
        cur_y += line_h

    cur_y += para_gap
    p2_segs = [("Válido", BLUE, f_reg), ("até", BLUE, f_reg)] + [(w, BLUE, f_reg) for w in f"{fim_str}.".split()]
    draw_justified_segments(draw, p2_segs, x_left, x_right, cur_y - y_off, True, space_w)

    f_foot = ImageFont.truetype(FONT_REG_PATH, 88)
    foot_txt = "Fontes: INMET - Avisos"
    fbbox = f_foot.getbbox(foot_txt)
    fw = fbbox[2] - fbbox[0]
    draw.text((int((W - fw) / 2) - fbbox[0], 5449 - fbbox[1]), foot_txt, font=f_foot, fill=BLUE)

    safe_date = fmt_d(d_ini_raw).replace("/", "_")
    fname = f"INMET_{aid}_{safe_date}.png" if aid else f"INMET_{safe_date}.png"
    out_path = save_card_image(im, fname, out_dir=out_dir, mirror_downloads=mirror_downloads)
    print(f"[OK] Alerta INMET 6K ({aid or 'INMET'} — {sev}) salvo em: {out_path}")
    if return_meta:
        return out_path, {
            "id": f"inmet_{aid or safe_date}",
            "categoria": "inmet",
            "titulo": f"Alerta INMET — {tipo_txt.capitalize()} ({sev})",
            "subtitulo": f"Início: {ini_str} · Válido até {fim_str}",
            "fonte": "INMET - Avisos",
            "severidade": sev,
            "aviso_codigo": aid,
            "download_filename": fname,
            "largura": im.size[0],
            "altura": im.size[1],
            "texto_resumo": f"INMET publica aviso ({alerta_w1} {alerta_w2}) de {rest_text} Válido até {fim_str}.",
        }
    return out_path


def generate_inmet_alert_cards(
    white_tpl_path,
    only_fingerprints=None,
    skip_sent=None,
    include_all_active=False,
    target_date=None,
    out_dir=None,
    mirror_downloads=True,
    return_meta=False,
    prefer_local_fallback=True,
):
    """
    Verifica na API oficial do INMET TODOS os alertas ativos para Rio das Ostras (3304524)
    e gera 1 card 6K individual para CADA alerta vigente/novo.
    Retorna (lista_paths, lista_registros_envio[, lista_metas]).
    """
    try:
        raw_api = fetch_json("https://apiprevmet3.inmet.gov.br/avisos/ativos", timeout=15)
        all_a = list(raw_api.get("hoje", [])) + list(raw_api.get("futuro", []))
    except Exception as e:
        print(f"[AVISO] Falha ao consultar API direta do INMET ({e}); tentando inmet_avisos.json do portal...")
        fb = load_data_json_prefer_local(
            "data/inmet_avisos.json",
            "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/inmet_avisos.json",
            prefer_local=prefer_local_fallback,
        )
        all_a = fb if isinstance(fb, list) else list(fb.get("hoje", [])) + list(fb.get("futuro", []))

    now_utc = datetime.now(timezone.utc)
    today_iso = target_date_brt(target_date).isoformat()
    active_ostras = []
    seen_fps = set()

    for a in all_a:
        if a.get("encerrado") is True:
            continue
        geocodes = str(a.get("geocodes", "") or "")
        municipios = str(a.get("municipios", "") or "")
        eh_direto = ("3304524" in geocodes) or ("Rio das Ostras" in municipios) or bool(a.get("eh_direto_ostras"))
        if not eh_direto:
            continue

        d_ini = str(a.get("data_inicio", a.get("inicio", ""))).split("T")[0].split(" ")[0]
        d_fim = str(a.get("data_fim", a.get("fim", ""))).split("T")[0].split(" ")[0]
        h_fim = str(a.get("hora_fim") or (str(a.get("fim", "")).split(" ")[1] if " " in str(a.get("fim", "")) else "23:59")).replace("h", "").strip()[:5]
        fim_dt = _parse_inmet_brt_dt(d_fim, h_fim)
        if fim_dt and fim_dt.astimezone(timezone.utc) <= now_utc:
            continue

        if not include_all_active:
            if d_ini and not (d_ini <= today_iso <= d_fim):
                continue

        fp = make_inmet_fingerprint(a)
        if fp in seen_fps:
            continue
        seen_fps.add(fp)

        if only_fingerprints is not None and fp not in only_fingerprints:
            continue
        if skip_sent and fp in skip_sent:
            print(f"[INFO] Alerta INMET já enviado anteriormente, ignorando duplicata: {fp}")
            continue

        active_ostras.append((a, fp, fim_dt.astimezone(timezone.utc).isoformat() if fim_dt else (now_utc + timedelta(days=2)).isoformat()))

    if not active_ostras:
        print("[INFO] Nenhum alerta novo/vigente do INMET para gerar.")
        return ([], [], []) if return_meta else ([], [])

    # Ordena por maior severidade primeiro (Grande Perigo > Perigo > Perigo Potencial)
    sev_rank = {"Grande Perigo": 3, "Perigo": 2, "Perigo Potencial": 1}
    active_ostras.sort(key=lambda item: sev_rank.get(item[0].get("severidade", ""), 0), reverse=True)

    paths, records, metas = [], [], []
    for chosen, fp, exp_utc in active_ostras:
        res = _render_single_inmet_card(
            white_tpl_path,
            chosen,
            out_dir=out_dir,
            mirror_downloads=mirror_downloads,
            return_meta=return_meta,
        )
        if return_meta:
            out_p, meta = res
            paths.append(out_p)
            metas.append(meta)
        else:
            paths.append(res)
        records.append({"fingerprint": fp, "expires_utc": exp_utc})
    return (paths, records, metas) if return_meta else (paths, records)


# ==============================================================================
# 3. CAPTURA AUTOMÁTICA DO MAPA E GERAÇÃO DOS ALERTAS DA MARINHA (ÁREA DELTA)
# ==============================================================================
CHM_AVISOS_URL = "https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo"

BEAUFORT_KMH = {
    6: "39 a 49 km/h",
    7: "50 a 61 km/h",
    8: "62 a 74 km/h",
    9: "75 a 88 km/h",
    10: "89 a 102 km/h",
    11: "103 a 117 km/h",
    12: "acima de 118 km/h",
}


def _strip_accents_lower(s):
    nfkd = unicodedata.normalize("NFKD", s or "")
    return "".join(c for c in nfkd if not unicodedata.combining(c)).lower().strip()


class _CHMAreaDeltaParser(HTMLParser):
    """Extrai exclusivamente os avisos da seção oficial 'ÁREA DELTA' da página do CHM."""

    def __init__(self):
        super().__init__()
        self.in_group = False
        self.group_depth = 0
        self.in_aviso = False
        self.aviso_depth = 0
        self.in_strong_area = False
        self.cur_aviso = None
        self.groups = []

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        cls = d.get("class", "")
        if tag == "div" and "grupo-area-avisos" in cls:
            self.in_group = True
            self.group_depth = 1
            self.groups.append({"area": "", "avisos": []})
            return
        if self.in_group:
            if tag == "div":
                self.group_depth += 1
            if tag == "div" and "aviso-texto" in cls:
                self.in_aviso = True
                self.aviso_depth = 1
                self.cur_aviso = {
                    "numero": d.get("data-numero", "").strip(),
                    "inicio_utc": d.get("data-inicio-utc", "").strip(),
                    "fim_utc": d.get("data-fim-utc", "").strip(),
                    "lines": [""],
                }
                return
            if self.in_aviso:
                if tag == "div":
                    self.aviso_depth += 1
                elif tag == "br":
                    self.cur_aviso["lines"].append("")
            elif tag == "strong" and not self.groups[-1]["area"]:
                self.in_strong_area = True

    def handle_endtag(self, tag):
        if self.in_aviso:
            if tag == "div":
                self.aviso_depth -= 1
                if self.aviso_depth == 0:
                    self.in_aviso = False
                    self.cur_aviso["lines"] = [
                        re.sub(r"\s+", " ", ln).strip()
                        for ln in self.cur_aviso["lines"]
                        if ln.strip()
                    ]
                    self.groups[-1]["avisos"].append(self.cur_aviso)
                    self.cur_aviso = None
            return
        if self.in_strong_area and tag == "strong":
            self.in_strong_area = False
        if self.in_group and tag == "div":
            self.group_depth -= 1
            if self.group_depth == 0:
                self.in_group = False

    def handle_data(self, data):
        if self.in_aviso and self.cur_aviso is not None:
            self.cur_aviso["lines"][-1] += data
        elif self.in_strong_area:
            self.groups[-1]["area"] += data.strip()


def _format_chm_city_phrase(raw_segment):
    """Formata trechos costeiros do CHM (ex.: 'ILHABELA/SP E CAMPOS DOS GOYTACAZES/RJ') em português legível."""
    keep_lower = {"de", "da", "do", "das", "dos", "e"}
    words = raw_segment.strip().split()
    out = []
    for idx, w in enumerate(words):
        if "/" in w:
            city, uf = w.rsplit("/", 1)
            city_fmt = city.lower() if (idx > 0 and city.lower() in keep_lower) else city.capitalize()
            out.append(f"{city_fmt}/{uf.upper()}")
        else:
            wl = w.lower()
            out.append(wl if (idx > 0 and wl in keep_lower) else wl.capitalize())
    return " ".join(out)


def _parse_chm_notice_details(av_raw):
    """Extrai tipo, área afetada, vento/rajadas (se houver) e condições do mar diretamente do texto oficial do CHM."""
    lines = av_raw.get("lines") or []
    full_txt = " ".join(lines)
    numero = av_raw.get("numero") or ""
    if not numero:
        m_num = re.search(r"AVISO\s+NR\s+(\d+/\d+)", full_txt, re.I)
        numero = m_num.group(1) if m_num else ""

    # Tipo oficial do aviso (ex.: AVISO DE RESSACA, AVISO DE MAR GROSSO/MUITO GROSSO, AVISO DE VENTO FORTE)
    tipo_full = ""
    for ln in lines:
        if ln.upper().startswith("AVISO DE "):
            tipo_full = ln.upper().strip()
            break
    if not tipo_full:
        t_fallback = (av_raw.get("tipo") or "MAU TEMPO").upper().strip()
        tipo_full = t_fallback if t_fallback.startswith("AVISO DE") else f"AVISO DE {t_fallback}"

    # Área / trecho afetado
    area_str = ""
    m_trecho = re.search(r"ENTRE\s+([A-ZÀ-Ú\s]+/[A-Z]{2}\s+E\s+[A-ZÀ-Ú\s]+/[A-Z]{2})", full_txt, re.I)
    if m_trecho:
        area_str = f"Litoral entre {_format_chm_city_phrase(m_trecho.group(1))}."
    elif re.search(r"ÁREA\s+OCEÂNICA", full_txt, re.I):
        area_str = "Faixa oceânica da Área Delta (litoral do RJ)."
    else:
        area_str = "Área Delta (litoral do RJ, incluindo Rio das Ostras)."

    # Condições do mar (ondas)
    ondas_str = ""
    m_ond = re.search(r"ONDAS\s+DE\s+([A-Z/]+)\s+(\d+(?:[.,]\d+)?)\s*(?:/|A)\s*(\d+(?:[.,]\d+)?)\s*METROS?", full_txt, re.I)
    if m_ond:
        dir_o = m_ond.group(1).upper()
        h1 = m_ond.group(2).replace(".", ",")
        h2 = m_ond.group(3).replace(".", ",")
        if "RESSACA" in tipo_full:
            estado = "Ressaca"
        elif "MUITO GROSSO/ALTO" in tipo_full:
            estado = "Mar Muito Grosso a Alto"
        elif "MAR GROSSO/MUITO GROSSO" in tipo_full:
            estado = "Mar Grosso a Muito Grosso"
        elif "MAR GROSSO" in tipo_full:
            estado = "Mar Grosso"
        else:
            estado = "Mar Agitado"
        ondas_str = f"Ondas de {dir_o} entre {h1} e {h2}\u00A0m ({estado})."
    elif av_raw.get("mar_ondas"):
        ondas_str = str(av_raw["mar_ondas"]).rstrip(".") + "."

    # Vento e rajadas (somente quando o aviso oficial do CHM mencionar vento/força/rajadas)
    vento_str = ""
    m_vento = re.search(
        r"VENTO\s+([A-Z/]+)\s+FORÇA\s+(\d+)(?:\s*/\s*(\d+))?(?:\s+COM\s+RAJADAS\s+FORÇA\s+(\d+)(?:\s*/\s*(\d+))?)?",
        full_txt,
        re.I,
    )
    if m_vento:
        dir_v = m_vento.group(1).upper()
        f1 = int(m_vento.group(2))
        f2 = int(m_vento.group(3)) if m_vento.group(3) else None
        r1 = int(m_vento.group(4)) if m_vento.group(4) else None
        f_txt = f"Força {f1}/{f2}" if f2 else f"Força {f1}"
        kmh_v = BEAUFORT_KMH.get(f2 or f1, "")
        vento_str = f"{dir_v} {f_txt}" + (f" ({kmh_v})" if kmh_v else "")
        if r1:
            kmh_r = BEAUFORT_KMH.get(r1, "")
            vento_str += f", com rajadas Força {r1}" + (f" ({kmh_r})" if kmh_r else "")
        vento_str += "."
    elif re.search(r"VENTO|RAJADA|TEMPESTADE|CICLONE", tipo_full) and av_raw.get("rajadas"):
        vento_str = str(av_raw["rajadas"]).rstrip(".") + "."

    return {
        "numero": numero,
        "tipo_full": tipo_full,
        "inicio_utc": av_raw.get("inicio_utc", ""),
        "fim_utc": av_raw.get("fim_utc", ""),
        "area_str": area_str,
        "ondas_str": ondas_str,
        "vento_str": vento_str,
    }


def fetch_chm_area_delta_avisos():
    """
    Busca diretamente na página oficial da Marinha (CHM) TODOS os avisos listados em 'ÁREA DELTA'
    (área que engloba Rio das Ostras), retornando (html_chm, lista_de_avisos_area_delta).
    """
    html = fetch_text(CHM_AVISOS_URL, timeout=20)
    parser = _CHMAreaDeltaParser()
    parser.feed(html)

    delta_avisos = []
    seen_nums = set()
    for grp in parser.groups:
        area_norm = _strip_accents_lower(grp.get("area", ""))
        if area_norm == "area delta":
            for av in grp.get("avisos", []):
                num = av.get("numero", "")
                if num and num in seen_nums:
                    continue
                if num:
                    seen_nums.add(num)
                delta_avisos.append(_parse_chm_notice_details(av))
    return html, delta_avisos


def capture_marinha_chm_map(out_map_png, chm_html=None, aviso_numero=None):
    """
    Extrai o canvas vetorial oficial METAREA V (SVG base64 + polígonos de avisos ativos),
    destaca exclusivamente o aviso_numero (quando informado) na região da Área Delta
    e captura via navegador headless (Chrome/Edge).
    """
    html = chm_html or fetch_text(CHM_AVISOS_URL, timeout=20)
    m_canvas = re.search(r'(<div class="metarea-mapa-canvas".*?</div>)', html, re.S)
    if not m_canvas:
        return False

    canvas_html = m_canvas.group(1)
    styles = "\n".join(re.findall(r"<style[^>]*>.*?</style>", html, re.S))

    filter_css = ""
    if aviso_numero:
        safe_num = aviso_numero.replace('"', "").strip()
        filter_css = f"""
  .metarea-mapa-overlay .aviso {{ display: none !important; }}
  .metarea-mapa-overlay .aviso[data-numero="{safe_num}"] {{ display: inline !important; opacity: 1 !important; }}
"""

    page_html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
{styles}
<style>
  html, body {{ margin: 0; padding: 0; background: #ffffff; overflow: hidden; width: 1350px; height: 706px; }}
  .wrap {{
    position: relative;
    width: 1350px;
    height: 706px;
    overflow: hidden;
  }}
  /* Zoom focado na Área Delta (Ilhabela / Cabo Frio / Rio das Ostras / Macaé / Campos) no mapa METAREA V */
  .metarea-mapa-canvas {{
    position: absolute !important;
    width: 2200px !important;
    height: 2735px !important;
    left: -260px !important;
    top: -1450px !important;
    border: none !important;
  }}
  .metarea-mapa-canvas > img.metarea-mapa-imagem-escura {{ display: none !important; }}
  .metarea-mapa-canvas > img.metarea-mapa-imagem-clara,
  .metarea-mapa-canvas > svg.metarea-mapa-overlay {{
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }}{filter_css}
</style>
</head>
<body>
  <div class="wrap">{canvas_html}</div>
</body>
</html>"""

    tmp_html = OUTPUT_DIR / "_temp_marinha_map.html"
    tmp_shot = OUTPUT_DIR / "_temp_marinha_raw.png"
    tmp_html.write_text(page_html, encoding="utf-8")

    if run_headless_screenshot(tmp_html, tmp_shot, "1366,780", virtual_time_ms=3500):
        im_shot = Image.open(tmp_shot).convert("RGB")
        im_crop = im_shot.crop((0, 0, 1350, 706))
        im_crop.save(out_map_png, quality=100)
        return True
    return False


def _render_single_marinha_card(white_tpl_path, av, chm_html=None, out_dir=None, mirror_downloads=True, return_meta=False):
    """Renderiza um card 6K individual 'Alerta - MARINHA' para um aviso específico da Área Delta."""
    numero = av.get("numero", "")
    num_tag = numero.split("/")[0] if numero else "CHM"
    map_png = OUTPUT_DIR / f"marinha_map_{num_tag}.png"
    capture_marinha_chm_map(map_png, chm_html=chm_html, aviso_numero=numero or None)

    tipo_full = av.get("tipo_full") or "AVISO DE MAU TEMPO"

    def fmt_utc_to_brt(iso_str):
        brt_tz = timezone(timedelta(hours=-3))
        if not iso_str:
            return datetime.now(brt_tz).strftime("%d/%m/%Y %H:%M")
        dt = datetime.fromisoformat(str(iso_str).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(brt_tz).strftime("%d/%m/%Y %H:%M")

    ini_str = fmt_utc_to_brt(av.get("inicio_utc"))
    fim_str = fmt_utc_to_brt(av.get("fim_utc"))
    area_str = av.get("area_str", "")
    vento_str = av.get("vento_str", "")
    ondas_str = av.get("ondas_str", "")

    im = Image.open(white_tpl_path).convert("RGB")
    draw = ImageDraw.Draw(im)
    W, _ = im.size

    f_title = ImageFont.truetype(FONT_BOLD_PATH, 152)
    title_txt = "Alerta - MARINHA"
    tbbox = f_title.getbbox(title_txt)
    tw = tbbox[2] - tbbox[0]
    draw.text((int((W - tw) / 2) - tbbox[0], 1295 - tbbox[1]), title_txt, font=f_title, fill=BLUE)

    if map_png.exists():
        im_map = Image.open(map_png).convert("RGB").resize((2701, 1412), Image.Resampling.LANCZOS)
        im_map = im_map.filter(ImageFilter.UnsharpMask(radius=1.2, percent=110, threshold=2))
        im.paste(im_map, (337, 1647))

    # Zona de texto com respiro generoso (>= 350px) antes de "Fontes: CHM" (y=5450)
    x_left, x_right = 150, 3222
    max_w = x_right - x_left
    avail_top, avail_bot = 3230, 5090
    avail_h = avail_bot - avail_top

    def wrap_tokens(tok_list, space_w):
        out_lines = []
        cl, cw = [], 0.0
        for t in tok_list:
            w = t[2].getlength(t[0])
            if not cl:
                cl, cw = [t], w
            elif cw + space_w + w <= max_w:
                cl.append(t)
                cw += space_w + w
            else:
                out_lines.append((cl, False))
                cl, cw = [t], w
        if cl:
            out_lines.append((cl, True))
        return out_lines

    best_layout = None
    for fs in range(146, 114, -2):
        f_reg = ImageFont.truetype(FONT_REG_PATH, fs)
        f_bold = ImageFont.truetype(FONT_BOLD_PATH, fs)
        space_w = f_reg.getlength(" ")
        line_h = int(fs * 1.38)
        para_gap = int(fs * 1.10)

        # Bloco 1: Aviso na Área Delta + início
        tokens_p1 = [("MARINHA", BLUE, f_reg), ("publica", BLUE, f_reg)]
        for w in tipo_full.split():
            tokens_p1.append((w, ORANGE, f_bold))
        for w in f"para a Área Delta, iniciando em: {ini_str}.".split():
            tokens_p1.append((w, BLUE, f_reg))
        lines_p1 = wrap_tokens(tokens_p1, space_w)

        # Bloco 2: Detalhes específicos do aviso (Área afetada / Ventos / Condições do mar)
        lines_p2 = []
        if area_str:
            tok_area = [("Área", ORANGE, f_bold), ("afetada:", ORANGE, f_bold)] + [
                (w, BLUE, f_reg) for w in area_str.split()
            ]
            lines_p2.extend(wrap_tokens(tok_area, space_w))
        if vento_str:
            tok_vento = [("Ventos:", ORANGE, f_bold)] + [(w, BLUE, f_reg) for w in vento_str.split()]
            lines_p2.extend(wrap_tokens(tok_vento, space_w))
        if ondas_str:
            tok_mar = [("Condições", ORANGE, f_bold), ("do", ORANGE, f_bold), ("mar:", ORANGE, f_bold)] + [
                (w, BLUE, f_reg) for w in ondas_str.split()
            ]
            lines_p2.extend(wrap_tokens(tok_mar, space_w))

        # Bloco 3: Validade
        tokens_val = [(w, BLUE, f_reg) for w in f"Válido até {fim_str}.".split()]
        lines_p3 = wrap_tokens(tokens_val, space_w)

        blocks = [b for b in (lines_p1, lines_p2, lines_p3) if b]
        total_h = sum(len(b) * line_h for b in blocks) + (len(blocks) - 1) * para_gap

        if total_h <= avail_h or fs == 116:
            best_layout = (fs, f_reg, space_w, line_h, para_gap, blocks, total_h)
            break

    fs, f_reg, space_w, line_h, para_gap, blocks, total_h = best_layout
    y_off = f_reg.getbbox("M")[1]
    cur_y = avail_top + (avail_h - total_h) // 2
    for b_idx, b_lines in enumerate(blocks):
        for segs, is_last in b_lines:
            draw_justified_segments(draw, segs, x_left, x_right, cur_y - y_off, is_last, space_w)
            cur_y += line_h
        if b_idx < len(blocks) - 1:
            cur_y += para_gap

    f_foot = ImageFont.truetype(FONT_REG_PATH, 88)
    foot_txt = "Fontes: CHM"
    fbbox = f_foot.getbbox(foot_txt)
    fw = fbbox[2] - fbbox[0]
    draw.text((int((W - fw) / 2) - fbbox[0], 5450 - fbbox[1]), foot_txt, font=f_foot, fill=BLUE)

    safe_date = ini_str.split(" ")[0].replace("/", "_")
    fname = f"MARINHA_{num_tag}_{safe_date}.png" if numero else f"MARINHA_{safe_date}.png"
    out_path = save_card_image(im, fname, out_dir=out_dir, mirror_downloads=mirror_downloads)
    print(f"[OK] Alerta MARINHA 6K ({numero or 'CHM'} — {tipo_full}) salvo em: {out_path}")
    if return_meta:
        partes = [f"MARINHA publica {tipo_full} para a Área Delta, iniciando em: {ini_str}."]
        if area_str:
            partes.append(f"Área afetada: {area_str}")
        if vento_str:
            partes.append(f"Ventos: {vento_str}")
        if ondas_str:
            partes.append(f"Condições do mar: {ondas_str}")
        partes.append(f"Válido até {fim_str}.")
        return out_path, {
            "id": f"marinha_{num_tag}_{safe_date}",
            "categoria": "marinha",
            "titulo": f"Alerta Marinha — {tipo_full.title()}{f' (Aviso {numero})' if numero else ''}",
            "subtitulo": f"Área Delta · Início: {ini_str} · Válido até {fim_str}",
            "fonte": "CHM (Marinha do Brasil)",
            "aviso_codigo": numero,
            "download_filename": fname,
            "largura": im.size[0],
            "altura": im.size[1],
            "texto_resumo": " ".join(partes),
        }
    return out_path


def generate_marinha_alert_cards(
    white_tpl_path,
    force_test=False,
    only_fingerprints=None,
    skip_sent=None,
    include_all_active=False,
    target_date=None,
    out_dir=None,
    mirror_downloads=True,
    return_meta=False,
    prefer_local_fallback=True,
):
    """
    Verifica diretamente na página oficial da Marinha (CHM) TODOS os avisos ativos
    para a ÁREA DELTA (que engloba Rio das Ostras) e gera 1 imagem 6K para CADA aviso.
    Retorna (lista_paths, lista_registros_envio[, lista_metas]).
    """
    chm_html = None
    avisos_delta_all = []
    try:
        chm_html, avisos_delta_all = fetch_chm_area_delta_avisos()
        print(f"[INFO] CHM Área Delta: {len(avisos_delta_all)} aviso(s) listado(s) no site oficial.")
    except Exception as e:
        print(f"[AVISO] Falha ao ler HTML direto do CHM ({e}); usando marinha_avisos.json do portal...")
        mar_data = load_data_json_prefer_local(
            "data/marinha_avisos.json",
            "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/marinha_avisos.json",
            prefer_local=prefer_local_fallback,
        )
        for _av in mar_data.get("avisos_ativos", []):
            if _av.get("eh_area_delta", True):
                avisos_delta_all.append(_parse_chm_notice_details(_av))

    now_utc = datetime.now(timezone.utc)
    _alvo = target_date_brt(target_date)
    _ini_dia = datetime(_alvo.year, _alvo.month, _alvo.day, 3, 0, tzinfo=timezone.utc)  # 00:00 BRT em UTC
    _fim_dia = _ini_dia + timedelta(days=1)

    avisos_delta = []
    for _av in avisos_delta_all:
        try:
            _i = datetime.fromisoformat(_av["inicio_utc"].replace("Z", "+00:00"))
            _f = datetime.fromisoformat(_av["fim_utc"].replace("Z", "+00:00"))
            if _f <= now_utc:
                continue
            if not include_all_active and not (_i < _fim_dia and _f > _ini_dia):
                continue
            exp_utc = _f.isoformat()
        except Exception:
            exp_utc = (now_utc + timedelta(days=2)).isoformat()

        fp = make_marinha_fingerprint(_av)
        if only_fingerprints is not None and fp not in only_fingerprints:
            continue
        if skip_sent and fp in skip_sent:
            print(f"[INFO] Aviso Marinha Área Delta já enviado anteriormente, ignorando duplicata: {fp}")
            continue
        avisos_delta.append((_av, fp, exp_utc))

    if not avisos_delta and not force_test:
        print("[INFO] Nenhum aviso novo/vigente da Marinha para a Área Delta.")
        return ([], [], []) if return_meta else ([], [])

    if not avisos_delta and force_test:
        sample = avisos_delta_all[0] if avisos_delta_all else {
            "numero": "TESTE/2026",
            "tipo_full": "AVISO DE VENTO FORTE",
            "area_str": "Área Delta (litoral do RJ, incluindo Rio das Ostras).",
            "vento_str": "SW Força 7 (50 a 61 km/h).",
            "ondas_str": "Ondas de SW entre 2,0 e 2,5 m (Agitado).",
            "inicio_utc": _ini_dia.isoformat(),
            "fim_utc": _fim_dia.isoformat(),
        }
        avisos_delta = [(sample, make_marinha_fingerprint(sample), _fim_dia.isoformat())]

    out_paths, records, metas = [], [], []
    for av, fp, exp_utc in avisos_delta:
        res = _render_single_marinha_card(
            white_tpl_path,
            av,
            chm_html=chm_html,
            out_dir=out_dir,
            mirror_downloads=mirror_downloads,
            return_meta=return_meta,
        )
        if return_meta:
            out_p, meta = res
            paths_item = out_p
            out_paths.append(paths_item)
            metas.append(meta)
        else:
            out_paths.append(res)
        records.append({"fingerprint": fp, "expires_utc": exp_utc})
    return (out_paths, records, metas) if return_meta else (out_paths, records)


# ==============================================================================
# 4. ENVIO AUTOMÁTICO VIA API / BOT DE WHATSAPP
# ==============================================================================
def send_images_to_whatsapp(image_paths):
    """
    Envia as imagens geradas ao WhatsApp:
    - Padrão ('baileys_local'): usa a sessão local gratuita do WhatsApp conectada em .wpp_auth/ via Node.js Baileys.
    - Também suporta Evolution API e Z-API caso configurados em whatsapp_config.json.
    """
    valid_imgs = [str(Path(p)) for p in image_paths if p and Path(p).exists()]
    if not valid_imgs:
        return

    wpp_auth_creds = BASE_DIR / ".wpp_auth" / "creds.json"
    baileys_script = BASE_DIR / "scripts" / "send_whatsapp_baileys.mjs"

    cfg = {}
    if WHATSAPP_CONFIG_PATH.exists():
        try:
            cfg = json.loads(WHATSAPP_CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}

    provider = cfg.get("provider", "baileys_local")

    if provider == "baileys_local" or wpp_auth_creds.exists():
        if not wpp_auth_creds.exists():
            raise RuntimeError("[WHATSAPP] Sessão não pareada (.wpp_auth/creds.json ausente).")
        print(f"[WHATSAPP] Enviando {len(valid_imgs)} imagem(ns) via sessão direta do WhatsApp (Baileys)...")
        cmd = ["node", str(baileys_script)] + valid_imgs
        res = subprocess.run(cmd, cwd=str(BASE_DIR), capture_output=True, text=True, timeout=180)
        if res.stdout:
            print(res.stdout)
        if res.returncode != 0:
            if res.stderr:
                print("[WHATSAPP ERRO]", res.stderr)
            raise RuntimeError(f"Falha no envio via WhatsApp (exit code {res.returncode})")
        return

    if not cfg.get("enabled"):
        print(f"[WHATSAPP] Envio desativado em {WHATSAPP_CONFIG_PATH} ('enabled': false).")
        return

    phone = cfg.get("phone_number", "")

    for img_path in image_paths:
        if not img_path or not Path(img_path).exists():
            continue
        b64_img = base64.b64encode(Path(img_path).read_bytes()).decode("ascii")
        caption = f"TEMPO em Rio das Ostras — {Path(img_path).stem}"

        try:
            if provider == "evolution_api":
                ev = cfg.get("evolution_api", {})
                url = f"{ev['base_url'].rstrip('/')}/message/sendMedia/{ev['instance']}"
                payload = json.dumps({
                    "number": phone,
                    "mediatype": "image",
                    "mimetype": "image/png",
                    "caption": caption,
                    "media": b64_img,
                    "fileName": Path(img_path).name
                }).encode("utf-8")
                req = urllib.request.Request(url, data=payload, headers={
                    "Content-Type": "application/json",
                    "apikey": ev.get("apikey", "")
                }, method="POST")
                urllib.request.urlopen(req, context=SSL_CTX, timeout=30)
                print(f"[WHATSAPP] Enviado via Evolution API: {Path(img_path).name}")

            elif provider == "z_api":
                za = cfg.get("z_api", {})
                url = f"https://api.z-api.io/instances/{za['instance_id']}/token/{za['token']}/send-image"
                payload = json.dumps({
                    "phone": phone,
                    "image": f"data:image/png;base64,{b64_img}",
                    "caption": caption
                }).encode("utf-8")
                req = urllib.request.Request(url, data=payload, headers={
                    "Content-Type": "application/json",
                    "Client-Token": za.get("client_token", "")
                }, method="POST")
                urllib.request.urlopen(req, context=SSL_CTX, timeout=30)
                print(f"[WHATSAPP] Enviado via Z-API: {Path(img_path).name}")
        except Exception as e:
            print(f"[WHATSAPP] Erro ao enviar {Path(img_path).name}: {e}")


def main():
    force_marinha = "--test-marinha" in sys.argv
    only_diario = "--only-diario" in sys.argv
    only_marinha = "--only-marinha" in sys.argv
    only_inmet = "--only-inmet" in sys.argv
    only_alerts = "--only-alerts" in sys.argv
    force_daily = "--force-daily" in sys.argv
    also_daily = "--also-daily" in sys.argv
    no_send = "--no-send" in sys.argv

    pending_file = None
    override_chuva = None
    for i, arg in enumerate(sys.argv):
        if arg == "--send-pending" and i + 1 < len(sys.argv):
            pending_file = Path(sys.argv[i + 1])
        elif arg.startswith("--override-chuva="):
            override_chuva = arg.split("=", 1)[1].strip() or None

    blue_tpl, white_tpl = ensure_master_templates()
    generated = []
    alert_records = []
    sent_daily_iso = None
    alvo_iso = target_date_brt().isoformat()
    full_state = load_full_state()

    if pending_file is not None:
        if not pending_file.exists():
            print(f"[INFO] Arquivo de pendentes não encontrado: {pending_file}")
            return
        pdata = json.loads(pending_file.read_text(encoding="utf-8"))
        pending_list = pdata.get("pending", [])
        need_daily = bool(pdata.get("need_daily")) or also_daily

        if need_daily and alvo_iso not in full_state["daily_sent"]:
            print("0) Resgate 18h: gerando Previsão Diária 6K de amanhã...")
            boletim_meta = fetch_json("https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/boletim_metadata.json")
            diario_path = generate_daily_forecast_card(blue_tpl, boletim_meta, override_chuva=override_chuva)
            if diario_path:
                generated.append(diario_path)
                sent_daily_iso = alvo_iso

        inmet_fps = {p["fingerprint"] for p in pending_list if p.get("source") == "inmet"}
        mar_fps = {p["fingerprint"] for p in pending_list if p.get("source") == "marinha"}

        if inmet_fps:
            print(f"1) Gerando {len(inmet_fps)} novo(s) Alerta(s) INMET 6K...")
            p_in, r_in = generate_inmet_alert_cards(white_tpl, only_fingerprints=inmet_fps, include_all_active=True)
            generated.extend(p_in)
            alert_records.extend(r_in)

        if mar_fps:
            print(f"2) Gerando {len(mar_fps)} novo(s) Alerta(s) MARINHA (Área Delta) 6K...")
            p_ma, r_ma = generate_marinha_alert_cards(white_tpl, only_fingerprints=mar_fps, include_all_active=True)
            generated.extend(p_ma)
            alert_records.extend(r_ma)

        if not generated:
            print("[INFO] Nenhum card pendente para enviar.")
            return
    else:
        # Envio oficial unificado às 18:00: SEMPRE gera o pacote completo e mais atualizado de amanhã
        # (Previsão Diária + TODOS os alertas vigentes do INMET e da Marinha Área Delta, sem pular por histórico).
        skip_because_already_sent = (
            (not force_daily)
            and (not only_diario)
            and (not only_inmet)
            and (not only_marinha)
            and (not only_alerts)
            and (not no_send)
            and (alvo_iso in full_state["daily_sent"])
        )
        if skip_because_already_sent:
            print(f"[INFO] Pacote diário das 18h para {alvo_iso} já foi enviado em {full_state['daily_sent'][alvo_iso]}. Encerrando sem duplicar.")
            return

        if not only_marinha and not only_inmet and not only_alerts:
            print("1) Coletando dados do portal TEMPO em Rio das Ostras...")
            boletim_meta = fetch_json("https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/boletim_metadata.json")

            print("2) Gerando imagem 6K da Previsão Diária...")
            diario_path = generate_daily_forecast_card(blue_tpl, boletim_meta, override_chuva=override_chuva)
            if diario_path:
                generated.append(diario_path)
                sent_daily_iso = alvo_iso

        if not only_diario and not only_marinha:
            print("3) Verificando TODOS os alertas vigentes do INMET para Rio das Ostras (amanhã)...")
            p_in, r_in = generate_inmet_alert_cards(white_tpl, skip_sent=None)
            generated.extend(p_in)
            alert_records.extend(r_in)

        if not only_diario and not only_inmet:
            print("4) Verificando TODOS os avisos vigentes da Marinha para a Área Delta (amanhã)...")
            p_ma, r_ma = generate_marinha_alert_cards(white_tpl, force_test=force_marinha, skip_sent=None)
            generated.extend(p_ma)
            alert_records.extend(r_ma)

    if no_send:
        print("5) Modo --no-send ativo: envio para o WhatsApp ignorado.")
    else:
        print("5) Processando envio para o WhatsApp...")
        send_images_to_whatsapp(generated)
        if alert_records or sent_daily_iso:
            save_sent_alerts(alert_records, daily_target_iso=sent_daily_iso)

    print("\n=== RESUMO DA EXECUÇÃO AUTOMÁTICA ===")
    for p in generated:
        print(f" - {p}")


if __name__ == "__main__":
    main()
