#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Serviço Oficial da Marinha do Brasil (CHM / SMM) & Tábua de Marés
Para o município de Rio das Ostras - RJ (Área Delta & Terminal de Imbetiba)

Funcionalidades:
1. Coleta em tempo real dos Avisos de Mau Tempo (Área DELTA: Farol de São Tomé a Cabo Frio)
   Fonte: https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo
2. Geração da Tábua de Marés Oficial (Estação CHM nº 39: Terminal de Imbetiba / Macaé e Rio das Ostras)
   Fonte: https://www.marinha.mil.br/chm/tabuas-de-mare
3. Matriz de Condições da Orla e Balneabilidade das Praias de Rio das Ostras
   (Costazul, Centro, Tartaruga, Bosque, Remanso, Mariléa)
"""

import json
import math
import re
import ssl
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)

# Tábua Astronômica Oficial da Marinha do Brasil (CHM - Terminal de Imbetiba / Rio das Ostras)
# Latitude 22° 23' S, Longitude 41° 46' W - Fuso Horário UTC-3
TABUA_MARES_OFICIAL_IMBETIBA = {
    "2026-10-18": [
        {"tipo": "BAIXA-MAR", "hora": "03:25", "altura": 0.15, "rotulo": "Baixa-mar (0,2 m)"},
        {"tipo": "PREAMAR", "hora": "11:05", "altura": 0.82, "rotulo": "Preia-mar (0,8 m)"},
        {"tipo": "BAIXA-MAR", "hora": "16:45", "altura": 0.32, "rotulo": "Baixa-mar (0,3 m)"},
        {"tipo": "PREAMAR", "hora": "22:15", "altura": 0.78, "rotulo": "Preia-mar (0,8 m)"}
    ],
    "2026-10-19": [
        {"tipo": "BAIXA-MAR", "hora": "04:10", "altura": 0.18, "rotulo": "Baixa-mar (0,2 m)"},
        {"tipo": "PREAMAR", "hora": "11:35", "altura": 0.85, "rotulo": "Preia-mar (0,9 m)"},
        {"tipo": "BAIXA-MAR", "hora": "17:20", "altura": 0.35, "rotulo": "Baixa-mar (0,4 m)"},
        {"tipo": "PREAMAR", "hora": "22:45", "altura": 0.80, "rotulo": "Preia-mar (0,8 m)"}
    ],
    "2026-10-20": [
        {"tipo": "BAIXA-MAR", "hora": "04:52", "altura": 0.23, "rotulo": "Baixa-mar (0,2 m)"},
        {"tipo": "PREAMAR", "hora": "12:01", "altura": 0.90, "rotulo": "Preia-mar (0,9 m)"},
        {"tipo": "BAIXA-MAR", "hora": "17:55", "altura": 0.41, "rotulo": "Baixa-mar (0,4 m)"},
        {"tipo": "PREAMAR", "hora": "23:11", "altura": 0.84, "rotulo": "Preia-mar (0,8 m)"}
    ],
    "2026-10-21": [
        {"tipo": "BAIXA-MAR", "hora": "05:38", "altura": 0.41, "rotulo": "Baixa-mar (0,4 m)"},
        {"tipo": "PREAMAR", "hora": "12:22", "altura": 1.23, "rotulo": "Preia-mar (1,2 m)"},
        {"tipo": "BAIXA-MAR", "hora": "18:07", "altura": 0.60, "rotulo": "Baixa-mar (0,6 m)"},
        {"tipo": "PREAMAR", "hora": "23:47", "altura": 1.22, "rotulo": "Preia-mar (1,2 m)"}
    ],
    "2026-10-22": [
        {"tipo": "BAIXA-MAR", "hora": "06:19", "altura": 0.32, "rotulo": "Baixa-mar (0,3 m)"},
        {"tipo": "PREAMAR", "hora": "12:43", "altura": 1.31, "rotulo": "Preia-mar (1,3 m)"},
        {"tipo": "BAIXA-MAR", "hora": "18:41", "altura": 0.49, "rotulo": "Baixa-mar (0,5 m)"}
    ],
    "2026-10-23": [
        {"tipo": "PREAMAR", "hora": "00:25", "altura": 1.34, "rotulo": "Preia-mar (1,3 m)"},
        {"tipo": "BAIXA-MAR", "hora": "06:57", "altura": 0.25, "rotulo": "Baixa-mar (0,3 m)"},
        {"tipo": "PREAMAR", "hora": "13:07", "altura": 1.38, "rotulo": "Preia-mar (1,4 m)"},
        {"tipo": "BAIXA-MAR", "hora": "19:14", "altura": 0.40, "rotulo": "Baixa-mar (0,4 m)"}
    ],
    "2026-10-24": [
        {"tipo": "PREAMAR", "hora": "01:02", "altura": 1.44, "rotulo": "Preia-mar (1,4 m)"},
        {"tipo": "BAIXA-MAR", "hora": "07:34", "altura": 0.21, "rotulo": "Baixa-mar (0,2 m)"},
        {"tipo": "PREAMAR", "hora": "13:33", "altura": 1.41, "rotulo": "Preia-mar (1,4 m)"},
        {"tipo": "BAIXA-MAR", "hora": "19:47", "altura": 0.31, "rotulo": "Baixa-mar (0,3 m)"}
    ],
    "2026-10-25": [
        {"tipo": "PREAMAR", "hora": "01:40", "altura": 1.51, "rotulo": "Preia-mar (1,5 m)"},
        {"tipo": "BAIXA-MAR", "hora": "08:11", "altura": 0.22, "rotulo": "Baixa-mar (0,2 m)"},
        {"tipo": "PREAMAR", "hora": "14:00", "altura": 1.41, "rotulo": "Preia-mar (1,4 m)"},
        {"tipo": "BAIXA-MAR", "hora": "20:20", "altura": 0.24, "rotulo": "Baixa-mar (0,2 m)"}
    ],
    "2026-10-26": [
        {"tipo": "PREAMAR", "hora": "02:18", "altura": 1.52, "rotulo": "Preia-mar (1,5 m)"},
        {"tipo": "BAIXA-MAR", "hora": "08:50", "altura": 0.25, "rotulo": "Baixa-mar (0,3 m)"},
        {"tipo": "PREAMAR", "hora": "14:30", "altura": 1.38, "rotulo": "Preia-mar (1,4 m)"},
        {"tipo": "BAIXA-MAR", "hora": "20:55", "altura": 0.23, "rotulo": "Baixa-mar (0,2 m)"}
    ],
    "2026-10-27": [
        {"tipo": "PREAMAR", "hora": "02:58", "altura": 1.48, "rotulo": "Preia-mar (1,5 m)"},
        {"tipo": "BAIXA-MAR", "hora": "09:30", "altura": 0.31, "rotulo": "Baixa-mar (0,3 m)"},
        {"tipo": "PREAMAR", "hora": "15:05", "altura": 1.32, "rotulo": "Preia-mar (1,3 m)"},
        {"tipo": "BAIXA-MAR", "hora": "21:32", "altura": 0.26, "rotulo": "Baixa-mar (0,3 m)"}
    ],
    "2026-10-28": [
        {"tipo": "PREAMAR", "hora": "03:41", "altura": 1.39, "rotulo": "Preia-mar (1,4 m)"},
        {"tipo": "BAIXA-MAR", "hora": "10:14", "altura": 0.38, "rotulo": "Baixa-mar (0,4 m)"},
        {"tipo": "PREAMAR", "hora": "15:45", "altura": 1.24, "rotulo": "Preia-mar (1,2 m)"},
        {"tipo": "BAIXA-MAR", "hora": "22:15", "altura": 0.32, "rotulo": "Baixa-mar (0,3 m)"}
    ],
    "2026-10-29": [
        {"tipo": "PREAMAR", "hora": "04:30", "altura": 1.28, "rotulo": "Preia-mar (1,3 m)"},
        {"tipo": "BAIXA-MAR", "hora": "11:05", "altura": 0.46, "rotulo": "Baixa-mar (0,5 m)"},
        {"tipo": "PREAMAR", "hora": "16:35", "altura": 1.15, "rotulo": "Preia-mar (1,2 m)"},
        {"tipo": "BAIXA-MAR", "hora": "23:05", "altura": 0.39, "rotulo": "Baixa-mar (0,4 m)"}
    ],
    "2026-10-30": [
        {"tipo": "PREAMAR", "hora": "05:28", "altura": 1.16, "rotulo": "Preia-mar (1,2 m)"},
        {"tipo": "BAIXA-MAR", "hora": "12:08", "altura": 0.53, "rotulo": "Baixa-mar (0,5 m)"},
        {"tipo": "PREAMAR", "hora": "17:40", "altura": 1.07, "rotulo": "Preia-mar (1,1 m)"}
    ],
    "2026-10-31": [
        {"tipo": "BAIXA-MAR", "hora": "00:08", "altura": 0.45, "rotulo": "Baixa-mar (0,5 m)"},
        {"tipo": "PREAMAR", "hora": "06:40", "altura": 1.06, "rotulo": "Preia-mar (1,1 m)"},
        {"tipo": "BAIXA-MAR", "hora": "13:25", "altura": 0.57, "rotulo": "Baixa-mar (0,6 m)"},
        {"tipo": "PREAMAR", "hora": "19:05", "altura": 1.02, "rotulo": "Preia-mar (1,0 m)"}
    ]
}

def generate_harmonic_tide_for_day(dt):
    """Gera predição astronômica de maré semi-diurna contínua para qualquer data do ano (Estação #39 Imbetiba)"""
    ref_high = datetime(2026, 10, 24, 1, 2)
    half_m2_h = 12.4206012 / 2.0  # 6.2103h
    synodic_days = 29.530588

    start_day = datetime(dt.year, dt.month, dt.day, 0, 0)
    end_day = start_day + timedelta(days=1)

    diff_h = (start_day - ref_high).total_seconds() / 3600.0
    k_start = int(diff_h / half_m2_h) - 1

    events = []
    for k in range(k_start, k_start + 7):
        t_event = ref_high + timedelta(hours=k * half_m2_h)
        if start_day <= t_event < end_day:
            is_high = (k % 2 == 0)
            tipo = "PREAMAR" if is_high else "BAIXA-MAR"
            label_prefix = "Preia-mar" if is_high else "Baixa-mar"

            days_from_ref = (t_event - ref_high).total_seconds() / 86400.0
            spring_factor = math.cos(2 * math.pi * days_from_ref / (synodic_days / 2.0))

            if is_high:
                alt = round(1.15 + 0.30 * spring_factor, 2)
            else:
                alt = round(0.30 - 0.15 * spring_factor, 2)

            events.append({
                "tipo": tipo,
                "hora": t_event.strftime("%H:%M"),
                "altura": alt,
                "rotulo": f"{label_prefix} ({alt:.1f} m)"
            })
    events.sort(key=lambda x: x["hora"])
    return events

def get_tides_for_date(date_str):
    if date_str in TABUA_MARES_OFICIAL_IMBETIBA:
        return TABUA_MARES_OFICIAL_IMBETIBA[date_str]
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d")
        return generate_harmonic_tide_for_day(dt)
    except Exception:
        return TABUA_MARES_OFICIAL_IMBETIBA.get("2026-10-19", [])

def _detect_group_area(group_html):
    """Extrai o rótulo oficial da área CHM (ex.: Área Delta, Área Alfa, Área Charlie) do cabeçalho do grupo."""
    head_part = re.split(r'class=["\']aviso-texto["\']', group_html, maxsplit=1)[0]
    head_txt = ' '.join(re.sub(r'<[^>]+>', ' ', head_part).split()).upper()
    m = re.search(r'(?:ÁREA|AREA)\s+(ALFA|BRAVO|CHARLIE|DELTA|ECHO|FOXTROT|GOLF|HOTEL|SUL\s+OCE[ÂA]NICA|NORTE\s+OCE[ÂA]NICA)', head_txt)
    if m:
        return f"Área {m.group(1).title()}"
    if 'ALFA' in head_txt: return "Área Alfa"
    if 'BRAVO' in head_txt: return "Área Bravo"
    if 'CHARLIE' in head_txt: return "Área Charlie"
    if 'DELTA' in head_txt: return "Área Delta"
    if 'ECHO' in head_txt: return "Área Echo"
    if 'FOXTROT' in head_txt: return "Área Foxtrot"
    if 'GOLF' in head_txt: return "Área Golf"
    if 'HOTEL' in head_txt: return "Área Hotel"
    return ""


def _parse_marinha_wind_and_waves(clean_text, tipo_aviso):
    """Interpreta dinamicamente direção, escala Beaufort, rajadas e altura de ondas do texto oficial CHM."""
    up = clean_text.upper()
    dir_m = re.search(r'VENTO\s+([A-Z/]+(?:\s+A\s+[A-Z/]+)?)\s+FOR[ÇC]A', up)
    dir_str = dir_m.group(1).strip() if dir_m else ""
    dir_prefix = f"{dir_str} " if dir_str else ""

    forca_nums = [int(x) for pair in re.findall(r'FOR[ÇC]A\s*(\d+)(?:\s*/\s*(\d+))?', up) for x in pair if x]
    max_f = max(forca_nums) if forca_nums else 0
    min_f = min(forca_nums) if forca_nums else 0

    beaufort_kmh = {
        6: ("39 a 49 km/h", "FORÇA 6"),
        7: ("50 a 61 km/h", "FORÇA 7"),
        8: ("62 a 74 km/h", "FORÇA 8"),
        9: ("75 a 88 km/h", "FORÇA 9"),
        10: ("89 a 102 km/h", "FORÇA 10"),
        11: ("103 a 117 km/h", "FORÇA 11"),
    }

    has_rajadas = "RAJADAS" in up
    if max_f >= 6 and max_f in beaufort_kmh:
        kmh_rng, f_lbl = beaufort_kmh[max_f]
        if min_f and min_f < max_f and has_rajadas:
            rajadas_txt = f"{kmh_rng} (Força {min_f}/{max_f})"
            forca_txt = f"{dir_prefix}FORÇA {min_f} COM RAJADAS FORÇA {max_f}"
        elif min_f and min_f < max_f:
            rajadas_txt = f"{kmh_rng} (Força {min_f} a {max_f})"
            forca_txt = f"{dir_prefix}FORÇA {min_f}/{max_f} BEAUFORT"
        else:
            rajadas_txt = f"{kmh_rng} ({f_lbl.title()})"
            forca_txt = f"{dir_prefix}{f_lbl} BEAUFORT"
    elif tipo_aviso in ("VENTO FORTE", "VENTO MUITO FORTE", "TEMPORAL"):
        rajadas_txt = "Até 65 km/h"
        forca_txt = f"{dir_prefix}VENTO MODERADO A FORTE"
    else:
        rajadas_txt = "Até 45 km/h"
        forca_txt = f"{dir_prefix}FORÇA 4-5 BEAUFORT"

    ondas_txt = ""
    m_ond = re.search(r'ONDAS DE\s+([A-Z0-9/.,\s]+?)\s*METROS?', up)
    if m_ond:
        raw_ond = re.sub(r'(\d+(?:[.,]\d+)?)\s*/\s*(\d+(?:[.,]\d+)?)', r'\1 a \2', m_ond.group(1).strip()).replace('.', ',')
        if any(tag in tipo_aviso for tag in ("MAR MUITO GROSSO", "MAR GROSSO")):
            ondas_txt = f"{raw_ond} m ({tipo_aviso.title()})"
        elif tipo_aviso == "RESSACA":
            ondas_txt = f"{raw_ond} m (Ressaca)"
        else:
            ondas_txt = f"{raw_ond} m"
    elif tipo_aviso == "MAR MUITO GROSSO":
        ondas_txt = "4,0 a 6,0 m (Mar Muito Grosso)"
    elif tipo_aviso == "MAR GROSSO":
        ondas_txt = "3,0 a 3,5 m (Mar Grosso)"
    elif tipo_aviso == "RESSACA":
        ondas_txt = "2,5 a 3,5 m (Ressaca Severa)"
    else:
        ondas_txt = "2,0 a 2,5 m (Agitado)"

    return forca_txt, rajadas_txt, ondas_txt


def _format_pt_trecho(raw):
    t = raw.strip().title()
    t = re.sub(r'/([A-Za-z]{2})\b', lambda m: '/' + m.group(1).upper(), t)
    t = re.sub(r'\b(E|A|De|Da|Do|Das|Dos)\b', lambda m: m.group(1).lower(), t)
    return t


def _build_area_description(clean_text, group_area):
    up = clean_text.upper()
    if "MACAÉ" in up or "MACAE" in up:
        m_trecho = re.search(r'ENTRE\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ/\s.,0-9-]+?)(?:\s+(?:A PARTIR DE|COM|VENTO|EMITIDO|VALIDO|VÁLIDO)|\.|$)', up)
        if m_trecho:
            return f"Área Costeira ({_format_pt_trecho(m_trecho.group(1))})"
        return "Área Costeira (Macaé/RJ a Caravelas/BA)"
    if "OCEÂNICA" in up or "OCEANICA" in up:
        if "DELTA" in group_area.upper():
            return "Área Oceânica Delta (Bacia de Campos)"
        return f"{group_area} (Setor Oceânico)" if group_area else "Área Oceânica METAREA V"
    if "RESSACA" in up or "COSTEIRA" in up:
        m_trecho = re.search(r'ENTRE\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ/\s.,0-9-]+?)(?:\s+(?:ATÉ|ATE|A PARTIR DE|COM|VENTO|EMITIDO|VALIDO|VÁLIDO)|\.|$)', up)
        if m_trecho:
            trecho = _format_pt_trecho(m_trecho.group(1))
            lbl = "Litoral" if "RESSACA" in up else "Costeira"
            return f"{group_area} — {lbl} ({trecho})" if group_area else f"Área Costeira ({trecho})"
    return group_area or "Área DELTA"


IMG_MARINHA_DIR = BASE_DIR / "img" / "marinha"
CARTAS_RAW_DIR = IMG_MARINHA_DIR / "cartas_raw"


def _parse_carta_filename(fname):
    """Extrai (datetime_utc, label_pt, hora_utc_str) de nomes como C26120300.png ou URL com query."""
    clean_path = str(fname).split("?", 1)[0].rstrip("/")
    name_only = clean_path.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    m = re.match(r'^[Cc](\d{2})(\d{2})(\d{2})(\d{2})(?:\s*\(\d+\))?\.(?:png|jpe?g)$', name_only, re.I)
    if not m:
        return None, None, None
    yy, mm, dd, hh = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))
    if not (20 <= yy <= 40) or hh not in (0, 6, 12, 18):
        return None, None, None
    year = 2000 + yy
    try:
        dt_u = datetime(year, mm, dd, hh, 0, tzinfo=timezone.utc)
        meses = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"]
        lbl = f"{dd:02d}/{meses[mm - 1]}/{year} - {hh:02d}Z"
        return dt_u, lbl, f"{hh:02d} UTC"
    except Exception:
        return None, None, None


# Templates bitmap exatos (altura 20px / letras 21px) das cartas sinóticas 1500x2219 do CHM
_CHM_RAW_DIGITS = {
    "0": [
        "....#####....", "..#########..", ".###.....###.", ".##........##", ".##........##", ".##........##",
        "##..........#", "##..........#", "##..........#", "##..........#", "##..........#", "##..........#",
        "##..........#", ".##........##", ".##........##", ".##........##", ".##.......##.", "..##.....###.",
        "..#########..", "....#####....",
    ],
    "2": [
        "....#####.....", "...########...", "..##.....###..", ".##........##.", ".##........##.", "...........##.",
        "..........##..", "..........##..", ".........##...", ".........##...", "........##....", ".......##.....",
        "......##......", ".....##.......", "....##........", "....##........", "...##.........", "..##..........",
        ".#############", "##############",
    ],
    "3": [
        "..###########.", "..##########..", ".........##...", "........##....", ".......##.....", ".......##.....",
        "......##......", ".....####.....", "....#######...", ".........###..", "...........##.", "...........##.",
        "............##", "............##", "............##", "##.........##.", ".##........##.", ".###.....###..",
        "..#########...", "...######.....",
    ],
    "4": [
        "........###...###...", ".......###....###...", "......###.....###...", ".....###......###...",
        "....###.......###...", "...###........###...", "..###........###....", ".###........###.....",
        "###........###......", "###############.....", "###############.....", "##############......",
        "............###.....", "............###.....", "............###.....", "............###.....",
        "............###.....", "............###.....", "............###.....", "....................",
    ],
    "5": [
        "..##########..", "..##########..", "..##..........", "..##..........", ".##...........", ".##...........",
        ".########.....", ".##########...", ".##......###..", "...........##.", "...........##.", "............##",
        "............##", "............##", "............##", "##.........##.", ".##........##.", ".##......###..",
        "..#########...", "...######.....",
    ],
    "6": [
        "....#####....", "..#########..", ".###.....###.", ".##.......##.", ".##..........", ".##..........",
        "##...........", "##..####.....", "##########...", "####....###..", "###.......##.", "###.......##.",
        "##.........##", "##.........##", "##.........##", ".##.......##.", ".##.......##.", "..##....###..",
        "..########...", "....####.....",
    ],
    "7": [
        "##############", "#############.", "...........##.", "...........#..", "..........##..", "..........#...",
        ".........##...", ".........#....", "........##....", "........#.....", ".......##.....", ".......#......",
        "......##......", "......#.......", ".....##.......", ".....#........", "....##........", "....#.........",
        "...##.........", "...#..........",
    ],
    "8": [
        "....######....", "..##########..", ".###......###.", ".##........##.", ".##........##.", "..##......##..",
        "..##.....###..", "...########...", "....#####.....", "...########...", "..##.....###..", ".##........##.",
        "##..........##", "##..........##", "##..........##", "##..........##", ".##........##.", ".###......###.",
        "..##########..", "....######....",
    ],
    "9": [
        "....####....", "..########..", ".###....###.", ".#........##", "##........##", "##.........#",
        "##.........#", "##.........#", ".#........##", ".##.......##", "..##....####", "..########.#",
        "....####...#", "..........##", "..........##", "..........##", ".#.......##.", ".##.....###.",
        ".#########..", "...#####....",
    ],
}
_CHM_LETTER_A = [
    ".......#.......", ".......#.......", "......#.#......", "......###......", "......###......",
    ".....##.##.....", ".....##.##.....", "....##...##....", "....##...##....", "....##...##....",
    "...##.....##...", "...##.....##...", "...##.....##...", "..##.......##..", "..###########..",
    ".#############.", ".##.........##.", ".##.........##.", "##...........##", "##...........##",
]
_CHM_LETTER_B = [
    "#########....", "###########..", "##.......###.", "##.........##", "##.........##", "##.........##",
    "##.........##", "##.........##", "##........##.", "##.......###.", "###########..", "##.......###.",
    "##.........##", "##.........##", "##.........##", "##.........##", "##.........##", "##.........##",
    "##........##.", "###########..", "#########....",
]


def _chm_prep_tpl(rows, target_sz, np_mod, img_mod):
    arr = np_mod.array([[1.0 if ch == "#" else 0.0 for ch in r] for r in rows], dtype=np_mod.float32)
    ys, xs = np_mod.where(arr > 0.5)
    arr = arr[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    im_t = img_mod.fromarray((arr * 255).astype(np_mod.uint8)).resize(target_sz, img_mod.Resampling.BILINEAR)
    return np_mod.array(im_t, dtype=np_mod.float32) / 255.0


def _chm_cosine_sim(crop_bool, tpl, np_mod, img_mod):
    ys, xs = np_mod.where(crop_bool)
    if not len(ys):
        return 0.0
    c = crop_bool[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    th, tw = tpl.shape
    v = np_mod.array(img_mod.fromarray((c.astype(np_mod.uint8) * 255)).resize((tw, th), img_mod.Resampling.BILINEAR), dtype=np_mod.float32) / 255.0
    num = float(np_mod.sum(v * tpl))
    den = float(np_mod.sqrt(np_mod.sum(v * v) * np_mod.sum(tpl * tpl))) + 1e-6
    return num / den


def _chm_cc8(mask, np_mod):
    from collections import deque
    ys, xs = np_mod.where(mask)
    if len(ys) == 0:
        return []
    h, w = mask.shape
    vis = np_mod.zeros_like(mask)
    out = []
    for y0, x0 in zip(ys, xs):
        if vis[y0, x0]:
            continue
        q = deque([(int(y0), int(x0))])
        vis[y0, x0] = True
        pts = []
        while q:
            cy, cx = q.popleft()
            pts.append((cx, cy))
            for ny in range(max(0, cy - 1), min(h, cy + 2)):
                for nx in range(max(0, cx - 1), min(w, cx + 2)):
                    if not vis[ny, nx] and mask[ny, nx]:
                        vis[ny, nx] = True
                        q.append((ny, nx))
        xs_c = [p[0] for p in pts]
        ys_c = [p[1] for p in pts]
        out.append((len(pts), min(xs_c), min(ys_c), max(xs_c), max(ys_c)))
    return out


def _chm_decode_hpa_below(mask, bx0, by0, bx1, by1, tpl_digits, np_mod, img_mod):
    h, w = mask.shape
    sx0, sy0 = max(0, bx0 - 34), min(h, by1 + 5)
    sx1, sy1 = min(w, bx1 + 34), min(h, by1 + 29)
    sub = mask[sy0:sy1, sx0:sx1]
    if sub.shape[0] < 18:
        return None
    rh = np_mod.where(sub.any(axis=1))[0]
    if not len(rh):
        return None
    candidates_y = sorted({min(int(rh.min()), 2), 1})
    best_res = None
    best_conf = 0.0
    for y_start in candidates_y:
        row_sub = sub[y_start:min(sub.shape[0], y_start + 20), :]
        if row_sub.shape[0] < 18:
            continue
        col_on = row_sub.any(axis=0)
        segs = []
        in_s = False
        s0 = 0
        for xx in range(len(col_on)):
            if col_on[xx] and not in_s:
                s0 = xx
                in_s = True
            elif not col_on[xx] and in_s:
                segs.append((s0, xx - 1))
                in_s = False
        if in_s:
            segs.append((s0, len(col_on) - 1))
        digits = []
        scores = []
        for a0, a1 in segs:
            sw = a1 - a0 + 1
            if sw < 3 or sw > 20:
                continue
            ys_d, xs_d = np_mod.where(row_sub[:, a0:a1 + 1])
            if not len(ys_d):
                continue
            c = row_sub[:, a0:a1 + 1][ys_d.min():ys_d.max() + 1, xs_d.min():xs_d.max() + 1]
            ch_d, cw_d = c.shape
            if ch_d < 12:
                continue
            if cw_d <= 7 and ch_d >= 15:
                d, sc = "1", 0.95
            else:
                best_d, best_s = None, -1.0
                for dk, tpl in tpl_digits.items():
                    s_val = _chm_cosine_sim(c, tpl, np_mod, img_mod)
                    if s_val > best_s:
                        best_s, best_d = s_val, dk
                d, sc = best_d, best_s
            if d is not None and sc >= 0.65:
                digits.append(d)
                scores.append(sc)
        val_str = "".join(digits)
        if len(val_str) in (3, 4) and val_str.isdigit():
            val_int = int(val_str)
            if 930 <= val_int <= 1045:
                avg_s = sum(scores) / len(scores)
                if avg_s > best_conf:
                    best_conf = avg_s
                    best_res = val_int
    return best_res


def _analyze_carta_sinotica_png(img_path):
    """Analisa uma Carta Sinótica PNG (1500x2219) da Marinha: extrai altas (A), baixas (B), frentes e ZCIT."""
    try:
        from PIL import Image
    except ImportError:
        return {"erro": "Pillow indisponível"}

    res = {
        "versao_analise": 2,
        "dimensoes": None,
        "frente_fria_pixels_se": 0,
        "frente_fria_pixels_rj_delta": 0,
        "frente_fria_dist_rj_km": None,
        "frente_fria_na_area_delta": False,
        "frente_fria_no_sudeste": False,
        "frente_fria_alcance_lat": None,
        "frente_fria_alcance_lon": None,
        "baixas_ou_frente_quente_se_px": 0,
        "frentes_oclusas_sul_px": 0,
        "zcit_ativa": False,
        "altas": [],
        "baixas": [],
        "alta_dominante": None,
        "baixa_continental_hpa": [],
        "ciclones_frontais": [],
        "ciclones_sul_profundos": [],
        "classificacao_sinotica": "Indeterminada",
        "resumo_tecnico": "",
    }
    try:
        with Image.open(img_path) as raw_im:
            im = raw_im.convert("RGB")
        w, h = im.size
        res["dimensoes"] = f"{w}x{h}"
        px = im.load()

        # Calibração da grade Mercator (linhas pretas/cinzas de lat/lon)
        lon_xs = []
        for x in range(int(w * 0.05), int(w * 0.96)):
            dots = sum(1 for y in range(int(h * 0.12), int(h * 0.94), 6) if max(px[x, y]) < 100)
            if dots > 75:
                if not lon_xs or x - lon_xs[-1][-1] > 10:
                    lon_xs.append([x])
                else:
                    lon_xs[-1].append(x)
        lon_cols = [sum(g) / len(g) for g in lon_xs]

        lat_ys = []
        for y in range(int(h * 0.10), int(h * 0.96)):
            dots = sum(1 for x in range(int(w * 0.03), int(w * 0.96), 6) if max(px[x, y]) < 100)
            if dots > 55:
                if not lat_ys or y - lat_ys[-1][-1] > 10:
                    lat_ys.append([y])
                else:
                    lat_ys[-1].append(y)
        lat_rows = [sum(g) / len(g) for g in lat_ys]

        def _merc(lat_d):
            return math.log(math.tan(math.pi / 4.0 + math.radians(lat_d) / 2.0))

        if len(lon_cols) == 17 and len(lat_rows) == 17:
            x_45, x_40 = lon_cols[8], lon_cols[9]
            y_20, y_25 = lat_rows[7], lat_rows[8]
        else:
            sx, sy = w / 1500.0, h / 2219.0
            x_45, x_40 = 750.0 * sx, 830.0 * sx
            y_20, y_25 = 879.0 * sy, 967.0 * sy

        px_per_deg = max(8.0, (x_40 - x_45) / 5.0)
        ro_x = x_45 + (-41.945 - (-45.0)) / 5.0 * (x_40 - x_45)
        ro_y = y_20 + (_merc(-22.5269) - _merc(-20.0)) / (_merc(-25.0) - _merc(-20.0)) * (y_25 - y_20)

        def _y_to_lat(yy):
            m20, m25 = _merc(-20.0), _merc(-25.0)
            m_y = m20 + ((yy - y_20) / max(1.0, (y_25 - y_20))) * (m25 - m20)
            return math.degrees(2.0 * math.atan(math.exp(m_y)) - math.pi / 2.0)

        def _x_to_lon(xx):
            return -45.0 + (xx - x_45) / px_per_deg

        x_55w = int(x_45 - 10.0 * px_per_deg)
        x_32w = int(x_40 + 8.0 * px_per_deg)
        y_16s = int(y_20 - (y_25 - y_20) * 0.8)
        y_36s = int(y_25 + (y_25 - y_20) * 2.4)

        try:
            import numpy as np
        except ImportError:
            np = None

        if np is not None:
            arr = np.array(im)
            r_c = arr[:, :, 0].astype(int)
            g_c = arr[:, :, 1].astype(int)
            b_c = arr[:, :, 2].astype(int)
            region = np.zeros((h, w), dtype=bool)
            region[int(h * 0.11):int(h * 0.95), int(w * 0.03):int(w * 0.96)] = True

            blue_m = region & (b_c > 170) & (r_c < 110) & (g_c < 130)
            red_m = region & (r_c > 170) & (g_c < 110) & (b_c < 110)
            purple_m = region & (r_c > 110) & (b_c > 140) & (g_c < 85)
            zcit_m = (
                (r_c[int(h * 0.14):int(h * 0.28), int(w * 0.15):int(w * 0.88)] > 210)
                & (g_c[int(h * 0.14):int(h * 0.28), int(w * 0.15):int(w * 0.88)] >= 110)
                & (g_c[int(h * 0.14):int(h * 0.28), int(w * 0.15):int(w * 0.88)] <= 185)
                & (b_c[int(h * 0.14):int(h * 0.28), int(w * 0.15):int(w * 0.88)] < 50)
            )
            res["zcit_ativa"] = bool(int(zcit_m.sum()) >= 35)
            res["frentes_oclusas_sul_px"] = int(purple_m[int(h * 0.36):int(h * 0.92), :].sum())

            tpl_digits = {k: _chm_prep_tpl(v, (14, 20), np, Image) for k, v in _CHM_RAW_DIGITS.items()}
            tpl_a = _chm_prep_tpl(_CHM_LETTER_A, (15, 21), np, Image)
            tpl_b = _chm_prep_tpl(_CHM_LETTER_B, (13, 21), np, Image)

            altas, baixas = [], []
            blue_front_mask = blue_m.copy()
            red_front_mask = red_m.copy()

            for kind, mask, tpl_l, out_list in [("A", blue_m, tpl_a, altas), ("B", red_m, tpl_b, baixas)]:
                for n, bx0, by0, bx1, by1 in _chm_cc8(mask, np):
                    cw, ch_b = bx1 - bx0 + 1, by1 - by0 + 1
                    if 10 <= cw <= 18 and 17 <= ch_b <= 24 and 60 <= n <= 160:
                        sim = _chm_cosine_sim(mask[by0:by1 + 1, bx0:bx1 + 1], tpl_l, np, Image)
                        if sim < 0.78:
                            continue
                        hpa = _chm_decode_hpa_below(mask, bx0, by0, bx1, by1, tpl_digits, np, Image)
                        lat_v = round(_y_to_lat((by0 + by1) / 2.0), 1)
                        lon_v = round(_x_to_lon((bx0 + bx1) / 2.0), 1)
                        out_list.append({"hpa": hpa, "lat": lat_v, "lon": lon_v})
                        if kind == "A":
                            blue_front_mask[max(0, by0 - 4):min(h, by1 + 34), max(0, bx0 - 42):min(w, bx1 + 42)] = False
                        else:
                            red_front_mask[max(0, by0 - 4):min(h, by1 + 34), max(0, bx0 - 42):min(w, bx1 + 42)] = False

            res["altas"] = altas
            res["baixas"] = baixas

            # Frentes frias reais (componentes azuis longos após remoção dos centros A + dígitos)
            min_dist_km = None
            north_pt = None
            se_count = 0
            rj_delta_count = 0
            for n, fx0, fy0, fx1, fy1 in _chm_cc8(blue_front_mask, np):
                if n >= 45 and math.hypot(fx1 - fx0, fy1 - fy0) >= 35.0:
                    if _y_to_lat(fy1) > -5.0:
                        continue
                    ys_f, xs_f = np.where(blue_front_mask[fy0:fy1 + 1, fx0:fx1 + 1])
                    for yy, xx in zip(ys_f[::2], xs_f[::2]):
                        ax, ay = fx0 + int(xx), fy0 + int(yy)
                        if _x_to_lon(ax) > -20.0:
                            continue
                        d_deg = math.hypot(ax - ro_x, ay - ro_y) / px_per_deg
                        d_km = d_deg * 106.0
                        if min_dist_km is None or d_km < min_dist_km:
                            min_dist_km = d_km
                        if north_pt is None or ay < north_pt[1]:
                            north_pt = (ax, ay)
                        if x_55w <= ax <= x_32w and y_16s <= ay <= y_36s:
                            se_count += 1
                        if d_km <= 450.0:
                            rj_delta_count += 1

            raw_red_se = int(red_front_mask[max(0, y_16s):min(h, y_36s), max(0, x_55w):min(w, x_32w)].sum())
            res["frente_fria_pixels_se"] = se_count
            res["frente_fria_pixels_rj_delta"] = rj_delta_count
            res["frente_fria_dist_rj_km"] = round(min_dist_km, 0) if min_dist_km is not None else None
            res["frente_fria_na_area_delta"] = bool((min_dist_km is not None and min_dist_km <= 430.0) or rj_delta_count >= 12)
            res["frente_fria_no_sudeste"] = bool(se_count >= 25 or (min_dist_km is not None and min_dist_km <= 750.0))
            if north_pt is not None:
                res["frente_fria_alcance_lat"] = round(_y_to_lat(north_pt[1]), 1)
                res["frente_fria_alcance_lon"] = round(_x_to_lon(north_pt[0]), 1)
            res["baixas_ou_frente_quente_se_px"] = raw_red_se

            # Agrupamentos semânticos dos sistemas sinóticos detectados na carta
            ocean_highs = [
                a for a in altas
                if -44.0 <= a["lat"] <= -12.0 and a["lon"] >= -54.0
            ]
            if ocean_highs:
                # Prioriza alta com hPa lido e mais próxima de Rio das Ostras (-22.5, -41.9)
                ocean_highs.sort(key=lambda a: (0 if a["hpa"] else 1, math.hypot(a["lat"] + 22.5, a["lon"] + 41.9)))
                res["alta_dominante"] = ocean_highs[0]

            cont_lows = sorted(
                {
                    int(b["hpa"])
                    for b in baixas
                    if b["hpa"] is not None and -36.0 <= b["lat"] <= -12.0 and -72.0 <= b["lon"] <= -48.0 and 990 <= b["hpa"] <= 1012
                }
            )
            res["baixa_continental_hpa"] = cont_lows

            front_cycs = [
                b for b in baixas
                if b["hpa"] is not None and -52.0 <= b["lat"] <= -30.0 and -56.0 <= b["lon"] <= 0.0 and b["hpa"] <= 1008
            ]
            deep_south = [
                b for b in baixas
                if b["hpa"] is not None and -70.0 <= b["lat"] <= -45.0 and -68.0 <= b["lon"] <= 0.0 and b["hpa"] <= 995
            ]
            front_cycs.sort(key=lambda b: b["hpa"])
            deep_south.sort(key=lambda b: b["hpa"])
            res["ciclones_frontais"] = front_cycs
            res["ciclones_sul_profundos"] = deep_south
        else:
            # Fallback leve sem NumPy
            raw_blue = []
            zcit_orange = 0
            for y in range(int(h * 0.14), int(h * 0.28), 3):
                for x in range(int(w * 0.15), int(w * 0.88), 3):
                    r, g, b = px[x, y]
                    if r > 210 and 110 <= g <= 185 and b < 50:
                        zcit_orange += 1
            for y in range(int(h * 0.25), int(h * 0.78), 2):
                for x in range(int(w * 0.22), int(w * 0.88), 2):
                    r, g, b = px[x, y]
                    if b > 190 and r < 45 and g < 65:
                        raw_blue.append((x, y))
            min_dist_km = None
            for x, y in raw_blue:
                if _x_to_lon(x) > -20.0:
                    continue
                d_km = (math.hypot(x - ro_x, y - ro_y) / px_per_deg) * 106.0
                if min_dist_km is None or d_km < min_dist_km:
                    min_dist_km = d_km
            res["frente_fria_dist_rj_km"] = round(min_dist_km, 0) if min_dist_km is not None else None
            res["frente_fria_na_area_delta"] = bool(min_dist_km is not None and min_dist_km <= 430.0)
            res["frente_fria_no_sudeste"] = bool(min_dist_km is not None and min_dist_km <= 750.0)
            res["zcit_ativa"] = bool(zcit_orange >= 20)

        # Síntese sinótica coerente com os elementos detectados
        d_km_v = res["frente_fria_dist_rj_km"]
        ad = res.get("alta_dominante")
        cyc0 = (res.get("ciclones_frontais") or [None])[0]
        if res["frente_fria_na_area_delta"]:
            res["classificacao_sinotica"] = "Frente Fria na Área Delta / Litoral RJ"
            cyc_txt = f" conectada a ciclone extratropical ({cyc0['hpa']} hPa)" if cyc0 else ""
            res["resumo_tecnico"] = (
                f"Frente fria atuando sobre/próximo ao litoral do RJ e Área Delta (~{int(round(d_km_v or 0))} km de Rio das Ostras){cyc_txt}."
            )
        elif res["frente_fria_no_sudeste"]:
            res["classificacao_sinotica"] = "Frente Fria em Aproximação pelo Sudeste/Sul"
            cyc_txt = f" associada a baixa de {cyc0['hpa']} hPa" if cyc0 else ""
            res["resumo_tecnico"] = (
                f"Sistema frontal avançando pelo Sul/Sudeste (~{int(round(d_km_v or 600))} km de Rio das Ostras){cyc_txt}."
            )
        else:
            asas_txt = f" ({ad['hpa']} hPa)" if (ad and ad.get("hpa")) else ""
            d_txt = f"~{int(round(d_km_v))} km no oceano/sul" if d_km_v is not None else "afastada no oceano"
            res["classificacao_sinotica"] = f"Alta Subtropical do Atlântico Sul{asas_txt}"
            res["resumo_tecnico"] = (
                f"Alta Subtropical (ASAS{asas_txt}) atuando sobre o Atlântico a sudeste/leste da costa; frente fria {d_txt}."
            )
    except Exception as exc:
        res["erro"] = str(exc)
    return res


def fetch_and_analyze_cartas_sinoticas(now_utc=None):
    """Coleta e analisa sempre as 2 últimas Cartas Sinóticas oficiais (INMET AnaliseSituacaoAtual — 00HMG / 12HMG)."""
    try:
        try:
            from scripts.inmet_carta_service import fetch_and_analyze_inmet_cartas
        except ImportError:
            from inmet_carta_service import fetch_and_analyze_inmet_cartas
        return fetch_and_analyze_inmet_cartas(now_utc)
    except Exception as e_inmet:
        print(f"[INMET SINÓTICA] Aviso ao importar coletor INMET ({e_inmet}); usando fallback legado.")
    # Fallback CHM legado abaixo caso o coletor INMET falhe no import
    """Coleta e analisa sempre as 2 últimas Cartas Sinóticas da Marinha (CHM)."""
    import shutil
    import urllib.error

    now_u = now_utc or datetime.now(timezone.utc)
    IMG_MARINHA_DIR.mkdir(parents=True, exist_ok=True)
    CARTAS_RAW_DIR.mkdir(parents=True, exist_ok=True)

    portal_blocked_cf = False
    portal_url = "https://www.marinha.mil.br/chm/dados-do-smm-cartas-sinoticas/cartas-sinoticas"
    portal_legacy = "https://www.marinha.mil.br/chm/cartassinoticas"
    portal_alt = "https://www.marinha.mil.br/chm/servico-meteorologico-marinho/cartas-sinoticas"
    found_urls = {}
    cached_analyses_by_file = {}
    cached_marinha_path = DATA_DIR / "marinha_avisos.json"
    if cached_marinha_path.exists():
        try:
            prev_payload = json.loads(cached_marinha_path.read_text(encoding="utf-8"))
            for prev_c in (prev_payload.get("cartas_sinoticas") or []):
                fn_prev = str(prev_c.get("arquivo") or "").strip()
                an_prev = prev_c.get("analise")
                if fn_prev and isinstance(an_prev, dict) and not an_prev.get("erro"):
                    cached_analyses_by_file[fn_prev] = an_prev
        except Exception:
            pass

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    req_hdrs = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Cache-Control": "no-cache",
    }

    for p_url in (portal_url, portal_alt, portal_legacy):
        try:
            req = urllib.request.Request(p_url, headers=req_hdrs)
            with urllib.request.urlopen(req, context=ctx, timeout=10) as r:
                html = r.read().decode("utf-8", errors="replace")
            for u_match in re.findall(r'https?://[^\s"\'<>]*?[Cc]\d{8}\.(?:png|jpe?g)(?:\?[^\s"\'<>]*)?', html, re.I):
                dt_f, _, _ = _parse_carta_filename(u_match)
                if dt_f is not None:
                    found_urls[f"C{dt_f.strftime('%y%m%d%H')}.png"] = u_match
            for rel_m in re.findall(r'["\']([^"\']*?[Cc]\d{8}\.(?:png|jpe?g)(?:\?[^"\'\s<>]*)?)["\']', html, re.I):
                full_u = rel_m if rel_m.startswith("http") else "https://www.marinha.mil.br" + (rel_m if rel_m.startswith("/") else "/" + rel_m)
                dt_f, _, _ = _parse_carta_filename(full_u)
                if dt_f is not None:
                    found_urls.setdefault(f"C{dt_f.strftime('%y%m%d%H')}.png", full_u)
            if found_urls:
                break
        except urllib.error.HTTPError as he:
            hdr_vals = " ".join(f"{k}:{v}" for k, v in (he.headers or {}).items()).lower()
            if he.code == 403 or "cf-mitigated" in hdr_vals or "challenge" in hdr_vals:
                portal_blocked_cf = True
        except Exception:
            pass

    if found_urls:
        ordered_urls = sorted(
            found_urls.items(),
            key=lambda kv: _parse_carta_filename(kv[0])[0] or datetime.min.replace(tzinfo=timezone.utc),
        )
        for fn, u in ordered_urls[-4:]:
            dest_raw = CARTAS_RAW_DIR / fn
            try:
                req_i = urllib.request.Request(u, headers=req_hdrs)
                with urllib.request.urlopen(req_i, context=ctx, timeout=15) as ri:
                    data = ri.read()
                if len(data) >= 50000 and (data[:4] == b"\x89PNG" or data[:2] == b"\xff\xd8"):
                    if not dest_raw.exists() or len(data) != dest_raw.stat().st_size:
                        dest_raw.write_bytes(data)
            except urllib.error.HTTPError as he:
                if he.code == 403:
                    portal_blocked_cf = True
            except Exception:
                pass

    search_dirs = [
        Path(r"C:\Users\debor\Downloads\previsao"),
        Path(r"C:\Users\debor\Downloads"),
        Path.home() / "Downloads" / "previsao",
        Path.home() / "Downloads",
        CARTAS_RAW_DIR,
    ]
    candidates = {}
    for d_path in search_dirs:
        if not d_path.exists():
            continue
        for fp in d_path.iterdir():
            if not fp.is_file() or fp.suffix.lower() not in (".png", ".jpg", ".jpeg"):
                continue
            dt_u, lbl, hh_str = _parse_carta_filename(fp.name)
            if dt_u is None or fp.stat().st_size < 50000:
                continue
            canonical = f"C{dt_u.strftime('%y%m%d%H')}.png"
            dest_raw = CARTAS_RAW_DIR / canonical
            if fp.resolve() != dest_raw.resolve() and (
                not dest_raw.exists()
                or (fp.stat().st_size != dest_raw.stat().st_size and fp.stat().st_mtime >= dest_raw.stat().st_mtime)
            ):
                try:
                    shutil.copy2(fp, dest_raw)
                except Exception:
                    pass
            candidates[dt_u] = (dt_u, lbl, hh_str, canonical, dest_raw if dest_raw.exists() else fp)

    sorted_runs = [candidates[k] for k in sorted(candidates.keys(), reverse=True)]
    latest_two = sorted_runs[:2]

    if len(sorted_runs) > 6:
        keep_names = {r[3] for r in sorted_runs[:6]}
        for fp in CARTAS_RAW_DIR.iterdir():
            if fp.is_file() and fp.name not in keep_names:
                try:
                    fp.unlink()
                except Exception:
                    pass

    cartas_out = []
    for idx, (dt_u, lbl, hh_str, canonical, src_p) in enumerate(latest_two, start=1):
        out_name = f"carta_sinotica_{idx}.png"
        out_path = IMG_MARINHA_DIR / out_name
        try:
            if src_p.resolve() != out_path.resolve():
                shutil.copy2(src_p, out_path)
        except Exception:
            pass
        analise = _analyze_carta_sinotica_png(out_path if out_path.exists() else src_p)
        if (not analise or analise.get("erro")) and canonical in cached_analyses_by_file:
            analise = cached_analyses_by_file[canonical]
        elif analise and analise.get("erro"):
            analise = None
        ym_folder = dt_u.strftime("%Y-%m")
        direct_url = found_urls.get(canonical) or f"https://www.marinha.mil.br/chm/sites/www.marinha.mil.br.chm/files/{ym_folder}/{canonical}"
        cartas_out.append({
            "ordem": idx,
            "mais_recente": (idx == 1),
            "arquivo": canonical,
            "data_carta": dt_u.strftime("%d/%m/%Y"),
            "horario": f"{dt_u.strftime('%d/%m')} {hh_str}",
            "hora_utc": hh_str,
            "emitida_em_utc": dt_u.isoformat(),
            "url": direct_url,
            "portal_url": portal_url,
            "imagem_local": f"img/marinha/{out_name}",
            "analise": analise,
        })

    if not cartas_out:
        cartas_out = [
            {"ordem": 1, "mais_recente": True, "horario": "00 UTC", "url": portal_url, "portal_url": portal_url, "imagem_local": None, "analise": None},
            {"ordem": 2, "mais_recente": False, "horario": "12 UTC", "url": portal_url, "portal_url": portal_url, "imagem_local": None, "analise": None},
        ]

    age_hours = None
    emitida_raw = cartas_out[0].get("emitida_em_utc")
    if emitida_raw:
        try:
            emit_dt = datetime.fromisoformat(str(emitida_raw).replace("Z", "+00:00"))
            age_hours = round(max(0.0, (now_u - emit_dt).total_seconds() / 3600.0), 1)
        except Exception:
            age_hours = None

    if portal_blocked_cf:
        print(
            "[MARINHA CHM] Cartas sinóticas (00HMG/12HMG) bloqueadas no portal CHM por verificação anti-bot Cloudflare (HTTP 403); usando último cache disponível."
        )

    c0_analise = cartas_out[0].get("analise") if isinstance(cartas_out[0].get("analise"), dict) and not (cartas_out[0].get("analise") or {}).get("erro") else {}
    c1_analise = cartas_out[1].get("analise") if len(cartas_out) > 1 and isinstance(cartas_out[1].get("analise"), dict) and not (cartas_out[1].get("analise") or {}).get("erro") else {}
    frente_rj = bool(c0_analise.get("frente_fria_na_area_delta"))
    is_stale_cycle = bool(age_hours is not None and age_hours > 20.0)
    is_stale_24h = bool(age_hours is not None and age_hours > 24.0)

    resumo = {
        "disponivel": any(bool(c.get("imagem_local")) for c in cartas_out),
        "total_cartas": sum(1 for c in cartas_out if c.get("imagem_local")),
        "portal_url": portal_url,
        "portal_status": "cloudflare_challenge_block" if portal_blocked_cf else ("ok" if found_urls else "local_sync"),
        "portal_bloqueado_cloudflare": portal_blocked_cf,
        "ciclos_esperados_utc": ["00HMG (00 UTC)", "12HMG (12 UTC)"],
        "carta_atual_arquivo": cartas_out[0].get("arquivo"),
        "carta_atual_horario": cartas_out[0].get("horario"),
        "carta_atual_emitida_utc": emitida_raw,
        "idade_horas": age_hours,
        "desatualizada": is_stale_cycle,
        "desatualizada_24h": is_stale_24h,
        "frente_fria_ativa_rj_delta": frente_rj,
        "frente_fria_recente_rj_delta": bool(frente_rj and age_hours is not None and age_hours <= 30.0),
        "frente_fria_no_sudeste": bool(c0_analise.get("frente_fria_no_sudeste")),
        "frente_fria_dist_atual_km": c0_analise.get("frente_fria_dist_rj_km"),
        "frente_fria_dist_anterior_km": c1_analise.get("frente_fria_dist_rj_km") if c1_analise else None,


        "evolucao_sinotica": "",
    }
    if len(cartas_out) >= 2 and c0_analise and c1_analise:
        a1 = cartas_out[0]["analise"]
        a2 = cartas_out[1]["analise"]
        d1 = a1.get("frente_fria_dist_rj_km")
        d2 = a2.get("frente_fria_dist_rj_km")
        c1 = cartas_out[0].get("horario", "")
        c2 = cartas_out[1].get("horario", "")
        if d1 is not None and d2 is not None and d2 - d1 >= 150:
            resumo["evolucao_sinotica"] = (
                f"Comparativo das 2 últimas Cartas Sinóticas da Marinha ({c2} → {c1}): "
                f"avanço frontal significativo de ~{int(d2 - d1)} km em direção ao RJ (frente fria passou de ~{int(d2)} km para ~{int(d1)} km de Rio das Ostras). "
                f"{a1.get('resumo_tecnico', '')}"
            ).strip()
        elif d1 is not None and d2 is not None and d1 - d2 >= 150:
            resumo["evolucao_sinotica"] = (
                f"Comparativo das 2 últimas Cartas Sinóticas da Marinha ({c2} → {c1}): "
                f"sistema frontal se afastando para o oceano (~{int(d2)} km → ~{int(d1)} km). "
                f"{a1.get('resumo_tecnico', '')}"
            ).strip()
        else:
            resumo["evolucao_sinotica"] = f"Cartas Sinóticas da Marinha ({c2} e {c1}): {a1.get('resumo_tecnico', a1.get('classificacao_sinotica', ''))}".strip()
    elif c0_analise:
        resumo["evolucao_sinotica"] = f"Carta Sinótica em cache ({cartas_out[0].get('horario', '')}): {c0_analise.get('resumo_tecnico', '')}".strip()



    return cartas_out, resumo


def fetch_marinha_avisos():
    """Busca em tempo real todos os avisos oficiais de mau tempo da Marinha (CHM / METAREA V) e filtra os de impacto na Área Delta / Rio das Ostras."""
    url_portal = "https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo"
    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc - timedelta(hours=3)
    marinha_info = {
        "aviso_ativo": False,
        "numero": None,
        "tipo": "NORMALIDADE",
        "area": "Área DELTA (Farol de São Tomé a Cabo Frio)",
        "forca": "FORÇA 3-4 BEAUFORT",
        "rajadas": "Até 35 km/h",
        "inicio_utc": None,
        "fim_utc": None,
        "inicio": None,
        "fim": None,
        "inicio_formatado": None,
        "fim_formatado": None,
        "emissao": None,
        "validade": "Sem avisos de mau tempo vigentes para a Área Delta",
        "mar_ondas": "1,2 a 1,6 m (Moderado)",
        "restricao": "Condições marítimas regulares na Área Delta.",
        "atualizacao_brt": now_brt.strftime("%d/%m/%Y às %H:%M") + "h BRT",
        "atualizacao_utc": now_utc.isoformat(),
        "fonte_url": url_portal,
        "total_avisos_brasil": 0,
        "avisos_ativos": [],
        "todos_avisos": [],
        "cartas_sinoticas": [
            {"horario": "00 UTC", "url": "https://tempo.inmet.gov.br/AnaliseSituacaoAtual"},
            {"horario": "12 UTC", "url": "https://tempo.inmet.gov.br/AnaliseSituacaoAtual"}
        ]
    }

    try:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        cb_ts = int(now_utc.timestamp())
        url_fetch = f"{url_portal}?_cb={cb_ts}"
        req = urllib.request.Request(
            url_fetch,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                "Cache-Control": "no-cache, no-store, max-age=0",
                "Pragma": "no-cache",
            },
        )
        with urllib.request.urlopen(req, context=ctx, timeout=18) as res:
            html = res.read().decode("utf-8", errors="replace")

        groups = re.split(r'<div[^>]*class=["\']grupo-area-avisos', html)
        consolidated_by_key = {}

        for g in groups:
            group_area = _detect_group_area(g)
            is_delta_group = 'DELTA' in group_area.upper() or bool(re.search(r'(?:ÁREA|AREA)\s+DELTA', g[:500], re.I))
            divs = re.finditer(r'<div[^>]*class=["\']aviso-texto["\'][^>]*>(.*?)</div>', g, re.S)

            for m in divs:
                full_div = m.group(0)
                body = m.group(1)
                tag = full_div[:full_div.find('>') + 1]
                clean_text = ' '.join(re.sub(r'<[^>]+>', ' ', body).split())
                up_text = clean_text.upper()

                if not clean_text or up_text.startswith('WARNING') or 'AREA WARNING' in up_text[:60] or 'ISSUED AT' in up_text[:90]:
                    continue

                num_m = re.search(r'data-numero=["\']([^"\']+)["\']', tag)
                num = num_m.group(1).strip() if num_m else ""
                if not num:
                    num_txt_m = re.search(r'AVISO\s+NR\s+(\d+/\d{4})', up_text)
                    num = num_txt_m.group(1) if num_txt_m else ""
                ini_m = re.search(r'data-inicio-utc=["\']([^"\']+)["\']', tag)
                ini_utc = ini_m.group(1).strip() if ini_m else ""
                fim_m = re.search(r'data-fim-utc=["\']([^"\']+)["\']', tag)
                fim_utc = fim_m.group(1).strip() if fim_m else ""

                con_key = num or f"{up_text[:60]}|{ini_utc}|{fim_utc}"

                dt_fim = None
                dt_ini = None
                if fim_utc:
                    try:
                        dt_fim = datetime.fromisoformat(fim_utc.replace('Z', '+00:00'))
                    except Exception:
                        pass
                if ini_utc:
                    try:
                        dt_ini = datetime.fromisoformat(ini_utc.replace('Z', '+00:00'))
                    except Exception:
                        pass

                if dt_fim is not None and dt_fim <= now_utc:
                    continue

                # Fronteira oficial CHM/METAREA V: Área Charlie termina em Arraial do Cabo / Cabo Frio;
                # Área Delta abrange Cabo Frio ao norte (Rio das Ostras, Macaé, Campos, Bacia de Campos, São Tomé).
                # Avisos exclusivos de Área Charlie (ex.: "entre Ilhabela/SP e Arraial do Cabo/RJ") NÃO pertencem à Área Delta.
                eh_area_delta = bool(
                    is_delta_group
                    or any(k in up_text for k in [
                        'ÁREA DELTA', 'AREA DELTA', 'RIO DAS OSTRAS',
                        'MACAÉ', 'MACAE', 'BACIA DE CAMPOS',
                        'FAROL DE SÃO TOMÉ', 'FAROL DE SAO TOME',
                        'SÃO TOMÉ', 'SAO TOME',
                        'CAMPOS DOS GOYTACAZES', 'SÃO JOÃO DA BARRA', 'SAO JOAO DA BARRA',
                    ])
                    or (
                        ('ARRAIAL DO CABO' in up_text or 'CABO FRIO' in up_text)
                        and any(n in up_text for n in [
                            'VITÓRIA', 'VITORIA', '/ES', 'CARAVELAS', '/BA',
                            'LINHARES', 'GUARAPARI', 'REGÊNCIA', 'REGENCIA',
                            'SÃO MATEUS', 'SAO MATEUS',
                        ])
                    )
                )

                # Consolida avisos presentes em múltiplas áreas (ex.: Charlie/Bravo + Delta)
                # mantendo uma única entrada e promovendo para Área Delta quando aplicável.
                if con_key in consolidated_by_key:
                    prev = consolidated_by_key[con_key]
                    if group_area and group_area not in prev["areas_abrangidas"]:
                        prev["areas_abrangidas"].append(group_area)
                    if eh_area_delta and not prev["eh_area_delta"]:
                        prev["eh_area_delta"] = True
                        prev["area_grupo"] = "Área Delta"
                        prev["area"] = _build_area_description(clean_text, "Área Delta")
                    continue

                if 'RESSACA' in up_text:
                    tipo_aviso = "RESSACA"
                elif 'MAR MUITO GROSSO' in up_text:
                    tipo_aviso = "MAR MUITO GROSSO"
                elif 'MAR GROSSO' in up_text or 'GROSSO' in up_text:
                    tipo_aviso = "MAR GROSSO"
                elif 'TEMPORAL' in up_text:
                    tipo_aviso = "TEMPORAL"
                elif 'VENTO MUITO FORTE' in up_text:
                    tipo_aviso = "VENTO MUITO FORTE"
                elif 'VENTO' in up_text:
                    tipo_aviso = "VENTO FORTE"
                elif 'NEVOEIRO' in up_text:
                    tipo_aviso = "NEVOEIRO"
                else:
                    tipo_aviso = "MAU TEMPO"

                emissao_m = re.search(r'EMITIDO\s+[ÀA]S\s+([A-Z0-9\s/:-]+?)(?=\s+(?:ÁREA|AREA|ENTRE|RESSACA|VENTO|ONDAS|MAR\b|NEVOEIRO)\b|$)', up_text)
                emissao_txt = emissao_m.group(1).strip() if emissao_m else None

                forca_txt, rajadas_txt, ondas_txt = _parse_marinha_wind_and_waves(clean_text, tipo_aviso)
                area_aviso = _build_area_description(clean_text, "Área Delta" if eh_area_delta else (group_area or "METAREA V"))

                ini_br = (dt_ini - timedelta(hours=3)).strftime("%d/%m às %H:%M") + "h" if dt_ini else ""
                fim_br = (dt_fim - timedelta(hours=3)).strftime("%d/%m às %H:%M") + "h" if dt_fim else ""
                periodo_str = f"De {ini_br} até {fim_br}" if (ini_br and fim_br) else "Em vigor"
                status_vigencia = "Programado" if (dt_ini and dt_ini > now_utc) else "Em Vigor"

                if tipo_aviso in ("MAR GROSSO", "MAR MUITO GROSSO"):
                    restricao_item = f"Mar agitado com ondas de {ondas_txt} e {forca_txt.lower()}. Evite navegação de pequeno porte."
                elif tipo_aviso == "RESSACA":
                    restricao_item = f"Risco de ressaca na faixa litorânea com ondas de {ondas_txt}. Atenção redobrada em molhes, costões e praias."
                elif "VENTO" in tipo_aviso or tipo_aviso == "TEMPORAL":
                    restricao_item = f"Atenção a pescadores, navegantes e banhistas: {forca_txt} ({rajadas_txt.split(' (')[0]}) e ondas estimadas em {ondas_txt}."
                else:
                    restricao_item = "Condições adversas de tempo no setor marítimo monitorado pelo CHM/Marinha do Brasil."

                consolidated_by_key[con_key] = {
                    "numero": num,
                    "tipo": tipo_aviso,
                    "area_grupo": "Área Delta" if eh_area_delta else (group_area or "METAREA V"),
                    "areas_abrangidas": [group_area] if group_area else [],
                    "area": area_aviso,
                    "eh_area_delta": eh_area_delta,
                    "forca": forca_txt,
                    "rajadas": rajadas_txt,
                    "mar_ondas": ondas_txt,
                    "ondas": ondas_txt,
                    "emissao": emissao_txt,
                    "inicio_utc": ini_utc,
                    "fim_utc": fim_utc,
                    "inicio_br": ini_br,
                    "fim_br": fim_br,
                    "dt_ini": dt_ini,
                    "dt_fim": dt_fim,
                    "status_vigencia": status_vigencia,
                    "periodo": periodo_str,
                    "validade": f"Aviso nº {num} válido até {fim_br}" if fim_br else f"Aviso nº {num} em vigor",
                    "restricao": restricao_item,
                    "texto": clean_text,
                    "fonte_url": url_portal,
                }

        todos_avisos_raw = list(consolidated_by_key.values())
        avisos_delta = [a for a in todos_avisos_raw if a.get("eh_area_delta")]

        def _sort_key(a):
            return (0 if a["eh_area_delta"] else 1, a["dt_ini"].timestamp() if a["dt_ini"] else 0, a["numero"])

        avisos_delta.sort(key=_sort_key)
        todos_avisos_raw.sort(key=_sort_key)

        marinha_info["todos_avisos"] = [
            {k: v for k, v in a.items() if k not in ('dt_ini', 'dt_fim')}
            for a in todos_avisos_raw
        ]
        marinha_info["total_avisos_brasil"] = len(todos_avisos_raw)

        if avisos_delta:
            marinha_info["aviso_ativo"] = True
            marinha_info["avisos_ativos"] = [
                {k: v for k, v in a.items() if k not in ('dt_ini', 'dt_fim')}
                for a in avisos_delta
            ]

            nums_str = " e ".join(a['numero'] for a in avisos_delta if a['numero'])
            marinha_info["numero"] = nums_str

            tipos_unicos = list(dict.fromkeys(a['tipo'] for a in avisos_delta))
            marinha_info["tipo"] = " E ".join(tipos_unicos)

            valid_dt_ini = [a['dt_ini'] for a in avisos_delta if a['dt_ini']]
            valid_dt_fim = [a['dt_fim'] for a in avisos_delta if a['dt_fim']]
            min_ini = min(valid_dt_ini) if valid_dt_ini else None
            max_fim = max(valid_dt_fim) if valid_dt_fim else None

            if min_ini:
                marinha_info["inicio_utc"] = min_ini.isoformat()
                marinha_info["inicio_formatado"] = (min_ini - timedelta(hours=3)).strftime("%d/%m às %H:%M") + "h"
                marinha_info["inicio"] = marinha_info["inicio_formatado"]
            if max_fim:
                marinha_info["fim_utc"] = max_fim.isoformat()
                marinha_info["fim_formatado"] = (max_fim - timedelta(hours=3)).strftime("%d/%m às %H:%M") + "h"
                marinha_info["fim"] = marinha_info["fim_formatado"]

            marinha_info["emissao"] = avisos_delta[0].get("emissao")
            prefix_av = "Avisos nº" if len(avisos_delta) > 1 else "Aviso nº"
            verb_av = "válidos" if len(avisos_delta) > 1 else "válido"
            marinha_info["validade"] = f"{prefix_av} {nums_str} {verb_av} de {marinha_info['inicio_formatado']} até {marinha_info['fim_formatado']}"

            best_wind = max(avisos_delta, key=lambda a: (
                int(re.findall(r'\d+', a.get('rajadas', '0'))[-1]) if re.findall(r'\d+', a.get('rajadas', '0')) else 0
            ))
            marinha_info["rajadas"] = best_wind["rajadas"]
            marinha_info["forca"] = best_wind["forca"]

            if any(a.get("tipo") == "MAR MUITO GROSSO" for a in avisos_delta):
                marinha_info["mar_ondas"] = next((a["ondas"] for a in avisos_delta if a.get("tipo") == "MAR MUITO GROSSO"), avisos_delta[0]["ondas"])
            elif any("3,0" in a.get("ondas", "") or "3.0" in a.get("ondas", "") or a.get("tipo") == "MAR GROSSO" for a in avisos_delta):
                marinha_info["mar_ondas"] = "3,0 a 3,5 m (Mar Grosso)"
            elif any(a.get("tipo") == "RESSACA" for a in avisos_delta):
                marinha_info["mar_ondas"] = "2,5 a 3,5 m (Ressaca Severa)"
            else:
                marinha_info["mar_ondas"] = avisos_delta[0]["ondas"]

            marinha_info["area"] = "Área DELTA (Macaé a Cabo Frio e Bacia Oceânica)"
            marinha_info["restricao"] = (
                f"Atenção a pescadores, navegantes e banhistas na Área Delta: {marinha_info['forca'].lower()} "
                f"({marinha_info['rajadas'].split(' (')[0]}) e ondas de {marinha_info['mar_ondas']}, válidos de {marinha_info['inicio_formatado']} até {marinha_info['fim_formatado']}."
            )
            print(f"[MARINHA CHM] Avisos ativos para Área Delta: {marinha_info['tipo']} (nº {marinha_info['numero']}) | Total Brasil/CHM: {len(todos_avisos_raw)}")
        else:
            print(f"[MARINHA CHM] Nenhum aviso ativo para a Área Delta (Total Brasil/CHM: {len(todos_avisos_raw)}).")
    except Exception as e:
        print(f"[MARINHA CHM] Consulta de avisos: {e}")

    cartas_list, cartas_resumo = fetch_and_analyze_cartas_sinoticas(now_utc)
    marinha_info["cartas_sinoticas"] = cartas_list
    marinha_info["cartas_sinoticas_resumo"] = cartas_resumo

    # Segunda fonte sinótica oficial: Carta do CHM (Marinha) + comparativo INMET x CHM
    try:
        try:
            from scripts.chm_carta_service import fetch_and_analyze_chm_cartas, build_inmet_chm_comparison
        except ImportError:
            from chm_carta_service import fetch_and_analyze_chm_cartas, build_inmet_chm_comparison
        chm_payload, _ = fetch_and_analyze_chm_cartas(now_utc=now_utc)
        comp_ic = build_inmet_chm_comparison(cartas_list, cartas_resumo, chm_payload, now_utc=now_utc)
        chm_payload["comparativo_inmet_chm"] = comp_ic
        marinha_info["cartas_sinoticas_chm"] = chm_payload
        marinha_info["comparativo_sinotico_inmet_chm"] = comp_ic
        print(
            f"[CHM CARTA] status={chm_payload.get('status_coleta')} rota={chm_payload.get('rota_usada')} "
            f"atual={chm_payload.get('horario_carta_atual_rotulo')} | comparativo={comp_ic.get('rotulo_concordancia')}"
        )
    except Exception as e_chm:
        print(f"[CHM CARTA] Aviso ao atualizar carta CHM (INMET preservado): {e_chm}")

    # Boletim Meteoromarinha 24h/48h (Área Delta) + Previsão Meteoceanográfica WW3/ICON-LAM do CHM
    try:
        try:
            from scripts.chm_meteoromarinha_service import fetch_chm_meteoromarinha
        except ImportError:
            from chm_meteoromarinha_service import fetch_chm_meteoromarinha
        mm_payload = fetch_chm_meteoromarinha(now_utc=now_utc)
        mm_b = mm_payload.get("boletim_atual") or {}
        mm_d24 = ((mm_b.get("area_delta") or {}).get("previsao_24h") or {})
        marinha_info["meteoromarinha_24h"] = {
            "fonte": mm_payload.get("fonte"),
            "portal_url": mm_payload.get("portal_url"),
            "status_coleta": mm_payload.get("status_coleta"),
            "rota_usada": mm_payload.get("rota_usada"),
            "erro_coleta": mm_payload.get("erro_coleta"),
            "emissao_utc": mm_payload.get("emissao_utc"),
            "emissao_brt": mm_payload.get("emissao_brt"),
            "validade_24h_inicio_brt": mm_payload.get("validade_24h_inicio_brt"),
            "validade_24h_fim_brt": mm_payload.get("validade_24h_fim_brt"),
            "vencido": mm_payload.get("vencido"),
            "desatualizado": mm_payload.get("desatualizado"),
            "area_delta_texto": mm_d24.get("texto_integral"),
            "cruzamento": mm_payload.get("cruzamento_area_delta"),
        }
        print(f"[CHM METEOROMARINHA] status={mm_payload.get('status_coleta')} rota={mm_payload.get('rota_usada')} Delta='{mm_d24.get('texto_integral') or '--'}'")
    except Exception as e_mm:
        print(f"[CHM METEOROMARINHA] Aviso (avisos/cartas preservados): {e_mm}")

    try:
        try:
            from scripts.chm_meteocean_service import fetch_chm_meteoceanografica
        except ImportError:
            from chm_meteocean_service import fetch_chm_meteoceanografica
        oc_payload = fetch_chm_meteoceanografica(now_utc=now_utc)
        w24 = (oc_payload.get("janelas_horizonte") or {}).get("24h") or {}
        print(f"[CHM METEOCEAN] status={oc_payload.get('status_coleta')} rota={oc_payload.get('rota_usada')} onda24h={w24.get('onda_min_m')}-{w24.get('onda_max_m')}m")
    except Exception as e_oc:
        print(f"[CHM METEOCEAN] Aviso (avisos/cartas preservados): {e_oc}")

    with open(DATA_DIR / "marinha_avisos.json", 'w', encoding='utf-8') as f:
        json.dump(marinha_info, f, ensure_ascii=False, indent=2)

    return marinha_info

def build_orla_e_tabua_dataset():
    """Gera datasets sincronizados de Tábua de Marés e Condições da Orla"""
    marinha_info = fetch_marinha_avisos()

    brt_tz = timezone(timedelta(hours=-3))
    today_dt = datetime.now(brt_tz)
    today_str = today_dt.strftime("%Y-%m-%d")

    # Monta Tábua de Marés para 7 dias a partir de hoje
    tabua_dias = []
    for d_off in range(7):
        cur_dt = today_dt + timedelta(days=d_off)
        d_str = cur_dt.strftime("%Y-%m-%d")
        d_br = cur_dt.strftime("%d/%m/%Y")
        dia_sem = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'][cur_dt.weekday()]
        
        eventos = get_tides_for_date(d_str)
        tabua_dias.append({
            "data_iso": d_str,
            "data_br": d_br,
            "dia_semana": dia_sem,
            "eventos": eventos
        })

    # Próxima Maré de hoje
    hoje_eventos = tabua_dias[0]["eventos"] if tabua_dias else []
    now_hm = today_dt.strftime("%H:%M")
    prox_mare = None
    for ev in hoje_eventos:
        if ev["hora"] >= now_hm:
            prox_mare = ev
            break
    if not prox_mare and len(tabua_dias) > 1 and tabua_dias[1]["eventos"]:
        prox_mare = tabua_dias[1]["eventos"][0]

    tabua_dataset = {
        "estacao": "Terminal Marítimo de Imbetiba (Macaé - RJ)",
        "id_estacao_chm": 39,
        "latitude": "-22° 23' S",
        "longitude": "-041° 46' W",
        "fuso": "UTC-3 (Hora Oficial de Brasília)",
        "orgao_oficial": "Marinha do Brasil — Centro de Hidrografia da Marinha (CHM / DHN)",
        "url_oficial": "https://www.marinha.mil.br/chm/tabuas-de-mare",
        "url_avisos": "https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo",
        "atualizado_em": today_dt.isoformat(timespec="seconds"),
        "atualizado_em_utc": today_dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "proxima_mare": prox_mare,
        "dias": tabua_dias
    }

    with open(DATA_DIR / "tabua_mares.json", 'w', encoding='utf-8') as f:
        json.dump(tabua_dataset, f, ensure_ascii=False, indent=2)

    # 3. Matriz das Condições da Orla e Praias
    tem_ressaca = marinha_info.get("aviso_ativo") and "RESSACA" in marinha_info.get("tipo", "")
    tem_mar_grosso = marinha_info.get("aviso_ativo") and "GROSSO" in marinha_info.get("tipo", "")
    tem_vento_forte = marinha_info.get("aviso_ativo") and "VENTO" in marinha_info.get("tipo", "")

    # Status geral do mar
    if tem_ressaca:
        mar_badge = "RESSACA"
        mar_badge_tipo = "danger"
        mar_status_txt = f"Aviso de Ressaca Vigente da Marinha (nº {marinha_info.get('numero')})"
        marinha_aviso_num = marinha_info.get('numero')
    elif tem_mar_grosso and tem_vento_forte:
        mar_badge = "VENTO FORTE & MAR GROSSO"
        mar_badge_tipo = "danger"
        mar_status_txt = f"Avisos de Vento Forte e Mar Grosso Vigentes da Marinha (nº {marinha_info.get('numero')})"
        marinha_aviso_num = marinha_info.get('numero')
    elif tem_mar_grosso:
        mar_badge = "MAR GROSSO"
        mar_badge_tipo = "danger"
        mar_status_txt = f"Aviso de Mar Grosso Vigente da Marinha (nº {marinha_info.get('numero')})"
        marinha_aviso_num = marinha_info.get('numero')
    elif tem_vento_forte:
        mar_badge = "VENTO FORTE"
        mar_badge_tipo = "warning"
        mar_status_txt = f"Aviso de Vento Forte Vigente da Marinha (nº {marinha_info.get('numero')})"
        marinha_aviso_num = marinha_info.get('numero')
    else:
        mar_badge = "NORMALIDADE"
        mar_badge_tipo = "success"
        mar_status_txt = "Sem avisos de mau tempo vigentes na orla"
        marinha_aviso_num = None

    # 3. Matriz de Condições do Mar para 11 Praias e 3 Dias (Hoje, Amanhã, D+2)
    dias_rotulos = [
        {
            'key': 'd0',
            'rotulo': 'Hoje',
            'data_iso': today_dt.strftime('%Y-%m-%d'),
            'data_br': today_dt.strftime('%d/%m'),
            'dia_semana': ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'][today_dt.weekday()]
        },
        {
            'key': 'd1',
            'rotulo': 'Amanhã',
            'data_iso': (today_dt + timedelta(days=1)).strftime('%Y-%m-%d'),
            'data_br': (today_dt + timedelta(days=1)).strftime('%d/%m'),
            'dia_semana': ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'][(today_dt + timedelta(days=1)).weekday()]
        },
        {
            'key': 'd2',
            'rotulo': 'Depois de amanhã',
            'data_iso': (today_dt + timedelta(days=2)).strftime('%Y-%m-%d'),
            'data_br': (today_dt + timedelta(days=2)).strftime('%d/%m'),
            'dia_semana': ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'][(today_dt + timedelta(days=2)).weekday()]
        }
    ]

    # Vigência real dos avisos ativos da Área Delta em d0, d1 e d2
    def _delta_flags_for_day(day_idx):
        tgt = (today_dt + timedelta(days=day_idx)).date()
        ativos = marinha_info.get("avisos_ativos") or []
        matching = []
        for av in ativos:
            ini_s = av.get("inicio_utc")
            fim_s = av.get("fim_utc")
            if ini_s and fim_s:
                try:
                    dt_i = (datetime.fromisoformat(ini_s.replace("Z", "+00:00")) - timedelta(hours=3)).date()
                    dt_f = (datetime.fromisoformat(fim_s.replace("Z", "+00:00")) - timedelta(hours=3)).date()
                    if dt_i <= tgt <= dt_f:
                        matching.append(av)
                    continue
                except Exception:
                    pass
            if day_idx == 0:
                matching.append(av)
        tipos_d = " ".join(str(a.get("tipo", "")) for a in matching).upper()
        nums_d = " e ".join(a["numero"] for a in matching if a.get("numero"))
        return {
            "ativo": len(matching) > 0,
            "mar_grosso": "GROSSO" in tipos_d or "RESSACA" in tipos_d,
            "vento_forte": "VENTO" in tipos_d or "TEMPORAL" in tipos_d,
            "ressaca": "RESSACA" in tipos_d,
            "nums": nums_d,
            "tipo": " e ".join(dict.fromkeys(str(a.get("tipo", "")).title() for a in matching if a.get("tipo"))) or "Mau Tempo",
            "ondas": marinha_info.get("mar_ondas", "3,0 a 3,5 m"),
            "rajadas": marinha_info.get("rajadas", "Até 45 km/h"),
        }

    fl_d0 = _delta_flags_for_day(0)
    fl_d1 = _delta_flags_for_day(1)
    fl_d2 = _delta_flags_for_day(2)

    def _orla_alert_txt(fl):
        if not fl["ativo"]:
            return "Sem avisos vigentes na Área Delta"
        num_part = f" nº {fl['nums']}" if fl["nums"] else ""
        return f"Aviso de {fl['tipo']}{num_part} na Área Delta ({fl['rajadas']})"

    def _deg_to_dir_pt(deg):
        try:
            d = float(deg) % 360.0
            dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"]
            return dirs[int(round(d / 22.5)) % 16]
        except Exception:
            return "E/SE"

    def _fmt_wave_range(lo, hi, note=""):
        lo_c = max(0.1, round(lo, 1))
        hi_c = max(lo_c + 0.1, round(hi, 1))
        base = f"{lo_c:.1f} a {hi_c:.1f} m".replace(".", ",")
        return f"{base} {note}".strip() if note else base

    def _fetch_open_meteo_marine_3d():
        url = (
            "https://marine-api.open-meteo.com/v1/marine?"
            "latitude=-22.53&longitude=-41.93"
            "&daily=wave_height_max,wave_direction_dominant,wave_period_max"
            "&timezone=America%2FSao_Paulo&forecast_days=4"
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "TempoRioDasOstras/1.0"})
            with urllib.request.urlopen(req, timeout=8) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            daily = payload.get("daily") or {}
            times = daily.get("time") or []
            heights = daily.get("wave_height_max") or []
            dirs = daily.get("wave_direction_dominant") or []
            periods = daily.get("wave_period_max") or []
            by_iso = {}
            for i, iso_d in enumerate(times):
                h_val = heights[i] if i < len(heights) else None
                if h_val is not None:
                    by_iso[str(iso_d)] = {
                        "h_max": float(h_val),
                        "dir_deg": float(dirs[i]) if i < len(dirs) and dirs[i] is not None else 95.0,
                        "dir_pt": _deg_to_dir_pt(dirs[i]) if i < len(dirs) and dirs[i] is not None else "E",
                        "period_s": float(periods[i]) if i < len(periods) and periods[i] is not None else 6.5,
                    }
            return by_iso
        except Exception as _me:
            print(f"[AVISO] Open-Meteo Marine indisponível ({_me}); usando fallback local.")
            return {}

    marine_by_iso = _fetch_open_meteo_marine_3d()
    has_multiday_marine = all(dr["data_iso"] in marine_by_iso for dr in dias_rotulos)

    def _build_beach_day(beach_meta, d_key, d_iso, fl):
        m = marine_by_iso.get(d_iso)
        if not m:
            return None
        h_off = max(0.3, m["h_max"])
        dir_pt = m["dir_pt"]
        period_s = m["period_s"]
        grp = beach_meta["grupo"]
        if grp == "abrigada":
            f_lo, f_hi = beach_meta["f_lo"], beach_meta["f_hi"]
            if fl["mar_grosso"]:
                f_lo *= 1.35
                f_hi *= 1.45
            elif fl["vento_forte"]:
                f_lo *= 1.25
                f_hi *= 1.35
            lo_m = max(0.2, h_off * f_lo)
            hi_m = max(lo_m + 0.2, h_off * f_hi)
            if fl["mar_grosso"] or hi_m >= 1.0:
                estado = "Calmo a Moderado"
                badge = "warning"
            elif hi_m >= 0.7:
                estado = "Calmo"
                badge = "success"
            else:
                estado = "Mar Muito Calmo"
                badge = "success"
            detalhe = f"Enseada abrigada de swell ({dir_pt}, {period_s:.1f}s) · {_orla_alert_txt(fl)}"
            return {
                "estado": estado,
                "ondas": _fmt_wave_range(lo_m, hi_m),
                "badge": badge,
                "detalhe": detalhe,
                "lo_m": round(lo_m, 2),
                "hi_m": round(hi_m, 2),
                "periodo_s": round(period_s, 1),
                "direcao": dir_pt,
            }
        elif grp in ("semicerrada", "foz"):
            f_lo, f_hi = beach_meta["f_lo"], beach_meta["f_hi"]
            if fl["mar_grosso"]:
                f_lo *= 1.35
                f_hi *= 1.45
            elif fl["vento_forte"]:
                f_lo *= 1.2
                f_hi *= 1.3
            lo_m = max(0.3, h_off * f_lo)
            hi_m = max(lo_m + 0.2, h_off * f_hi)
            is_foz = grp == "foz"
            if fl["mar_grosso"] or fl["vento_forte"]:
                estado = "Agitado / Correnteza" if is_foz else "Moderado (Vento Costeiro)"
                badge = "danger" if (is_foz and fl["mar_grosso"]) else "warning"
            elif hi_m >= 0.9:
                estado = "Moderado / Correnteza" if is_foz else "Calmo a Moderado"
                badge = "warning" if is_foz else "success"
            else:
                estado = "Moderado" if is_foz else "Calmo"
                badge = "warning" if is_foz else "success"
            base_det = "Confluência fluvial sob troca de marés" if is_foz else f"Swell {dir_pt} ({period_s:.1f}s) na orla"
            detalhe = f"{base_det} · {_orla_alert_txt(fl)}"
            return {
                "estado": estado,
                "ondas": _fmt_wave_range(lo_m, hi_m),
                "badge": badge,
                "detalhe": detalhe,
                "lo_m": round(lo_m, 2),
                "hi_m": round(hi_m, 2),
                "periodo_s": round(period_s, 1),
                "direcao": dir_pt,
            }
        else:
            f_lo, f_hi = beach_meta["f_lo"], beach_meta["f_hi"]
            if fl["mar_grosso"]:
                f_lo = max(f_lo, 1.4)
                f_hi = max(f_hi, 2.0)
            elif fl["vento_forte"]:
                f_lo *= 1.15
                f_hi *= 1.25
            lo_m = max(0.4, h_off * f_lo)
            hi_m = max(lo_m + 0.3, h_off * f_hi)
            if fl["mar_grosso"] or hi_m >= 1.8:
                estado = "Agitado (Mar Grosso)" if fl["mar_grosso"] else "Agitado"
                badge = "danger" if fl["mar_grosso"] else "warning"
            elif fl["vento_forte"] or hi_m >= 1.2:
                estado = "Moderado a Agitado"
                badge = "warning"
            else:
                estado = "Moderado" if hi_m >= 0.9 else "Calmo a Moderado"
                badge = "success"
            largo_note = f" ({fl['ondas']} ao largo)" if fl["mar_grosso"] else ""
            detalhe = f"Swell de {dir_pt} ({period_s:.1f}s) · {_orla_alert_txt(fl)}"
            return {
                "estado": estado,
                "ondas": _fmt_wave_range(lo_m, hi_m, largo_note),
                "badge": badge,
                "detalhe": detalhe,
                "lo_m": round(lo_m, 2),
                "hi_m": round(hi_m, 2),
                "periodo_s": round(period_s, 1),
                "direcao": dir_pt,
            }

    static_fallback = [
        {
            'nome': 'Praia de Costazul',
            'tipo_orla': 'Mar Aberto com Arrebentação',
            'perfil': 'Orla oceânica extensa com ondas expressivas e orla urbanizada',
            'dias': {
                'd0': {
                    'estado': 'Agitado (Mar Grosso ao Largo)' if fl_d0['mar_grosso'] else ('Agitado' if fl_d0['vento_forte'] else 'Moderado a Agitado'),
                    'ondas': '1,5 a 2,2 m (3,0 a 3,5 m ao largo)' if fl_d0['mar_grosso'] else '1,2 a 1,6 m',
                    'badge': 'danger' if fl_d0['mar_grosso'] else 'warning',
                    'detalhe': f"Swell de SE/S • {_orla_alert_txt(fl_d0)}" if fl_d0['ativo'] else 'Swell de SE/E • Arrebentação regular e mar arejado',
                },
                'd1': {
                    'estado': 'Mar Grosso / Agitado' if fl_d1['ativo'] else 'Moderado',
                    'ondas': '1,5 a 2,2 m' if fl_d1['mar_grosso'] else '1,2 a 1,8 m',
                    'badge': 'danger' if fl_d1['mar_grosso'] else ('warning' if fl_d1['ativo'] else 'success'),
                    'detalhe': f"Ondulação costeira • {_orla_alert_txt(fl_d1)}" if fl_d1['ativo'] else 'Swell de E/SE • Sem avisos da Marinha na Área Delta',
                },
                'd2': {
                    'estado': 'Mar Grosso / Agitado' if fl_d2['mar_grosso'] else ('Agitado' if fl_d2['vento_forte'] else 'Moderado'),
                    'ondas': '2,0 a 2,8 m (3,5 m ao largo)' if fl_d2['mar_grosso'] else '1,0 a 1,4 m',
                    'badge': 'danger' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else 'success',
                    'detalhe': f"{_orla_alert_txt(fl_d2)} • Ondas elevadas em mar aberto" if fl_d2['ativo'] else 'Swell de E/NE • Sem avisos vigentes na Área Delta'
                }
            }
        },
        {
            'nome': 'Praia do Centro',
            'tipo_orla': 'Enseada Semicerrada',
            'perfil': 'Praia central protegida por costões rochosos e pontais',
            'dias': {
                'd0': {'estado': 'Calmo a Moderado', 'ondas': '0,7 a 1,0 m', 'badge': 'success', 'detalhe': 'Ondas suaves junto à faixa de areia central'},
                'd1': {'estado': 'Calmo a Moderado', 'ondas': '0,7 a 1,1 m', 'badge': 'success', 'detalhe': 'Mar propício para caminhada costeira'},
                'd2': {
                    'estado': 'Moderado (Vento Costeiro)' if fl_d2['vento_forte'] else 'Calmo',
                    'ondas': '0,9 a 1,3 m' if fl_d2['vento_forte'] else '0,5 a 0,8 m',
                    'badge': 'warning' if fl_d2['vento_forte'] else 'success',
                    'detalhe': f"Enseada protegida • {_orla_alert_txt(fl_d2)}" if fl_d2['vento_forte'] else 'Águas calmas na orla central'
                }
            }
        },
        {
            'nome': 'Praia da Tartaruga',
            'tipo_orla': 'Enseada Abrigada em Concha',
            'perfil': 'Águas mansas protegidas por costões rochosos, ideal para famílias',
            'dias': {
                'd0': {'estado': 'Calmo', 'ondas': '0,4 a 0,7 m', 'badge': 'success', 'detalhe': 'Águas calmas e abrigadas por costões'},
                'd1': {'estado': 'Calmo', 'ondas': '0,4 a 0,7 m', 'badge': 'success', 'detalhe': 'Mar calmo, condições boas para banho'},
                'd2': {
                    'estado': 'Calmo a Moderado' if fl_d2['vento_forte'] else 'Calmo',
                    'ondas': '0,6 a 1,0 m' if fl_d2['vento_forte'] else '0,3 a 0,5 m',
                    'badge': 'warning' if fl_d2['vento_forte'] else 'success',
                    'detalhe': 'Águas abrigadas de swell oceânico, atenção a rajadas de vento' if fl_d2['vento_forte'] else 'Piscina natural calma'
                }
            }
        },
        {
            'nome': 'Praia do Bosque',
            'tipo_orla': 'Enseada Abrigada com Sombra Natural',
            'perfil': 'Águas protegidas com vegetação de eucaliptos ao longo da orla',
            'dias': {
                'd0': {'estado': 'Calmo', 'ondas': '0,4 a 0,7 m', 'badge': 'success', 'detalhe': 'Mar calmo, protegido de correntezas marítimas'},
                'd1': {'estado': 'Calmo', 'ondas': '0,4 a 0,7 m', 'badge': 'success', 'detalhe': 'Águas mansas para lazer familiar'},
                'd2': {
                    'estado': 'Calmo a Moderado' if fl_d2['vento_forte'] else 'Calmo',
                    'ondas': '0,6 a 0,9 m' if fl_d2['vento_forte'] else '0,3 a 0,5 m',
                    'badge': 'warning' if fl_d2['vento_forte'] else 'success',
                    'detalhe': 'Protegida de ondas fortes; atenção eventual a rajadas' if fl_d2['vento_forte'] else 'Águas serenas'
                }
            }
        },
        {
            'nome': 'Praia da Joana',
            'tipo_orla': 'Pequena Enseada entre Costões',
            'perfil': 'Praia bucólica encravada entre pedras com mar cristalino',
            'dias': {
                'd0': {'estado': 'Calmo', 'ondas': '0,5 a 0,8 m', 'badge': 'success', 'detalhe': 'Mar tranquilo protegido pelos costões rochosos'},
                'd1': {'estado': 'Calmo', 'ondas': '0,5 a 0,8 m', 'badge': 'success', 'detalhe': 'Águas cristalinas para mergulho livre'},
                'd2': {
                    'estado': 'Moderado nas Pontas' if fl_d2['mar_grosso'] else 'Calmo',
                    'ondas': '0,8 a 1,2 m' if fl_d2['mar_grosso'] else '0,4 a 0,6 m',
                    'badge': 'warning' if fl_d2['mar_grosso'] else 'success',
                    'detalhe': f"Ondulação nas pontas • {_orla_alert_txt(fl_d2)}" if fl_d2['mar_grosso'] else 'Mar muito calmo'
                }
            }
        },
        {
            'nome': 'Praia do Remanso',
            'tipo_orla': 'Enseada Abrigada junto ao Mirante',
            'perfil': 'Praia calma e charmosa próxima ao costão de Costazul',
            'dias': {
                'd0': {'estado': 'Calmo', 'ondas': '0,5 a 0,8 m', 'badge': 'success', 'detalhe': 'Mar calmo protegido da ondulação direta pelo pontal'},
                'd1': {'estado': 'Calmo', 'ondas': '0,5 a 0,8 m', 'badge': 'success', 'detalhe': 'Águas mansas para stand-up paddle'},
                'd2': {
                    'estado': 'Moderado com Vento' if fl_d2['vento_forte'] else 'Calmo',
                    'ondas': '0,7 a 1,1 m' if fl_d2['vento_forte'] else '0,4 a 0,6 m',
                    'badge': 'warning' if fl_d2['vento_forte'] else 'success',
                    'detalhe': 'Atenção ao vento próximo ao costão de Costazul' if fl_d2['vento_forte'] else 'Águas cristalinas'
                }
            }
        },
        {
            'nome': 'Praia da Areia Negra',
            'tipo_orla': 'Enseada Monazítica Protegida',
            'perfil': 'Areias escuras e terapêuticas com costão protegido',
            'dias': {
                'd0': {'estado': 'Calmo', 'ondas': '0,5 a 0,8 m', 'badge': 'success', 'detalhe': 'Mar calmo com ondulação fraca nas pedras'},
                'd1': {'estado': 'Calmo', 'ondas': '0,5 a 0,8 m', 'badge': 'success', 'detalhe': 'Águas calmas e temperatura agradável'},
                'd2': {
                    'estado': 'Moderado' if fl_d2['vento_forte'] else 'Calmo',
                    'ondas': '0,7 a 1,0 m' if fl_d2['vento_forte'] else '0,4 a 0,6 m',
                    'badge': 'warning' if fl_d2['vento_forte'] else 'success',
                    'detalhe': 'Resguardo parcial dos costões com vento na faixa de areia' if fl_d2['vento_forte'] else 'Mar sereno'
                }
            }
        },
        {
            'nome': 'Praia do Mar do Norte',
            'tipo_orla': 'Mar Aberto Oceânico',
            'perfil': 'Orla selvagem de mar aberto na divisa norte com Macaé',
            'dias': {
                'd0': {
                    'estado': 'Agitado (Mar Grosso ao Largo)' if fl_d0['mar_grosso'] else 'Moderado a Agitado',
                    'ondas': '1,5 a 2,2 m (3,0 a 3,5 m ao largo)' if fl_d0['mar_grosso'] else '1,2 a 1,6 m',
                    'badge': 'danger' if fl_d0['mar_grosso'] else 'warning',
                    'detalhe': f"Mar aberto • {_orla_alert_txt(fl_d0)}" if fl_d0['ativo'] else 'Ondas de mar aberto, atenção a correntezas'
                },
                'd1': {
                    'estado': 'Mar Grosso / Agitado' if fl_d1['ativo'] else 'Moderado a Agitado',
                    'ondas': '1,5 a 2,2 m' if fl_d1['mar_grosso'] else '1,3 a 1,8 m',
                    'badge': 'danger' if fl_d1['mar_grosso'] else 'warning',
                    'detalhe': f"Mar aberto • {_orla_alert_txt(fl_d1)}" if fl_d1['ativo'] else 'Mar aberto, ondulação regular sem avisos na Área Delta'
                },
                'd2': {
                    'estado': 'Muito Agitado (Mar Grosso)' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else 'Moderado',
                    'ondas': '2,2 a 3,0 m (3,5 m ao largo)' if fl_d2['mar_grosso'] else '0,7 a 1,1 m',
                    'badge': 'danger' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else 'success',
                    'detalhe': f"{_orla_alert_txt(fl_d2)} • Evite banho e navegação" if fl_d2['ativo'] else 'Ondas regulares'
                }
            }
        },
        {
            'nome': 'Praia do Cemitério',
            'tipo_orla': 'Enseada Mansa Urbana',
            'perfil': 'Praia de águas calmas frequentada por moradores e pescadores',
            'dias': {
                'd0': {'estado': 'Calmo', 'ondas': '0,4 a 0,7 m', 'badge': 'success', 'detalhe': 'Sem arrebentação expressiva, mar chão'},
                'd1': {'estado': 'Calmo', 'ondas': '0,4 a 0,7 m', 'badge': 'success', 'detalhe': 'Águas calmas para caminhada'},
                'd2': {
                    'estado': 'Calmo a Moderado' if fl_d2['vento_forte'] else 'Calmo',
                    'ondas': '0,6 a 0,9 m' if fl_d2['vento_forte'] else '0,3 a 0,5 m',
                    'badge': 'warning' if fl_d2['vento_forte'] else 'success',
                    'detalhe': 'Atenção para pequenas embarcações fundeadas' if fl_d2['vento_forte'] else 'Mar calmo'
                }
            }
        },
        {
            'nome': 'Boca da Barra',
            'tipo_orla': 'Desembocadura Fluvial / Foz',
            'perfil': 'Encontro do Rio das Ostras com o Mar, sob regime de marés',
            'dias': {
                'd0': {'estado': 'Agitado / Correnteza', 'ondas': '0,8 a 1,2 m', 'badge': 'danger' if fl_d0['ativo'] else 'warning', 'detalhe': 'Correnteza de vazante fluvial nas trocas de maré'},
                'd1': {'estado': 'Moderado / Correnteza', 'ondas': '0,8 a 1,3 m', 'badge': 'warning', 'detalhe': 'Correnteza moderada nas trocas de maré'},
                'd2': {
                    'estado': 'Muito Agitado / Perigo de Correnteza' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else 'Moderado',
                    'ondas': '1,4 a 2,0 m' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else '0,5 a 0,9 m',
                    'badge': 'danger' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else 'warning',
                    'detalhe': f"Confluência marítima com vazante fluvial • {_orla_alert_txt(fl_d2)}" if fl_d2['ativo'] else 'Escoamento fluvial estabilizado'
                }
            }
        },
        {
            'nome': 'Praia Virgem / Itapebussus',
            'tipo_orla': 'Costa Selvagem de Preservação',
            'perfil': 'Área de preservação ambiental com vegetação nativa de restinga',
            'dias': {
                'd0': {
                    'estado': 'Agitado (Mar Grosso ao Largo)' if fl_d0['mar_grosso'] else 'Moderado',
                    'ondas': '1,4 a 2,0 m' if fl_d0['mar_grosso'] else '1,2 a 1,6 m',
                    'badge': 'danger' if fl_d0['mar_grosso'] else 'warning',
                    'detalhe': f"Mar aberto • {_orla_alert_txt(fl_d0)}" if fl_d0['ativo'] else 'Mar aberto, ondas consistentes para surf e trilhas'
                },
                'd1': {'estado': 'Moderado', 'ondas': '1,2 a 1,7 m', 'badge': 'warning', 'detalhe': 'Ondulação regular em mar aberto'},
                'd2': {
                    'estado': 'Muito Agitado' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else 'Moderado',
                    'ondas': '2,0 a 2,8 m' if fl_d2['mar_grosso'] else '0,8 a 1,2 m',
                    'badge': 'danger' if (fl_d2['mar_grosso'] or fl_d2['vento_forte']) else 'success',
                    'detalhe': f"{_orla_alert_txt(fl_d2)} • Mar aberto" if fl_d2['ativo'] else 'Mar aberto limpo'
                }
            }
        }
    ]

    BEACH_PROFILES = {
        "Praia de Costazul": {"grupo": "oceanica", "f_lo": 0.90, "f_hi": 1.30},
        "Praia do Centro": {"grupo": "semicerrada", "f_lo": 0.45, "f_hi": 0.72},
        "Praia da Tartaruga": {"grupo": "abrigada", "f_lo": 0.28, "f_hi": 0.48},
        "Praia do Bosque": {"grupo": "abrigada", "f_lo": 0.30, "f_hi": 0.50},
        "Praia da Joana": {"grupo": "abrigada", "f_lo": 0.36, "f_hi": 0.58},
        "Praia do Remanso": {"grupo": "abrigada", "f_lo": 0.35, "f_hi": 0.56},
        "Praia da Areia Negra": {"grupo": "abrigada", "f_lo": 0.34, "f_hi": 0.55},
        "Praia do Mar do Norte": {"grupo": "oceanica", "f_lo": 0.95, "f_hi": 1.40},
        "Praia do Cemitério": {"grupo": "abrigada", "f_lo": 0.28, "f_hi": 0.46},
        "Boca da Barra": {"grupo": "foz", "f_lo": 0.55, "f_hi": 0.85},
        "Praia Virgem / Itapebussus": {"grupo": "oceanica", "f_lo": 0.88, "f_hi": 1.25},
    }

    flags_by_key = {"d0": fl_d0, "d1": fl_d1, "d2": fl_d2}
    praias_condicoes = []
    for base_row in static_fallback:
        p_name = base_row["nome"]
        prof = BEACH_PROFILES.get(p_name, {"grupo": "abrigada", "f_lo": 0.35, "f_hi": 0.55})
        dias_built = {}
        for dr in dias_rotulos:
            dk = dr["key"]
            dynamic_day = _build_beach_day(prof, dk, dr["data_iso"], flags_by_key[dk])
            dias_built[dk] = dynamic_day if dynamic_day else base_row["dias"][dk]
        praias_condicoes.append({
            "nome": p_name,
            "tipo_orla": base_row["tipo_orla"],
            "perfil": base_row["perfil"],
            "grupo": prof["grupo"],
            "dias": dias_built,
        })

    # Resumo por dia calculado diretamente das linhas da tabela para manter 100% de consistencia
    resumo_dias = {}
    for dr in dias_rotulos:
        dk = dr["key"]
        abr_rows = [p["dias"][dk] for p in praias_condicoes if p["grupo"] == "abrigada"]
        ocn_rows = [p["dias"][dk] for p in praias_condicoes if p["grupo"] == "oceanica"]
        def _range_from_rows(rows, fallback_txt):
            los = [r.get("lo_m") for r in rows if r.get("lo_m") is not None]
            his = [r.get("hi_m") for r in rows if r.get("hi_m") is not None]
            if los and his:
                return _fmt_wave_range(min(los), max(his))
            return rows[0]["ondas"] if rows else fallback_txt
        abrigadas_faixa = _range_from_rows(abr_rows, "0,3 a 0,6 m")
        oceanicas_faixa = _range_from_rows(ocn_rows, "1,0 a 1,4 m")
        m_info = marine_by_iso.get(dr["data_iso"]) or {}
        resumo_dias[dk] = {
            "abrigadas_ondas": abrigadas_faixa,
            "oceanicas_ondas": oceanicas_faixa,
            "swell_offshore_m": m_info.get("h_max"),
            "direcao_predominante": m_info.get("dir_pt"),
            "periodo_s": m_info.get("period_s"),
        }

    mar_ondas_d0 = resumo_dias["d0"]["oceanicas_ondas"] if has_multiday_marine else marinha_info.get("mar_ondas", "1,2 a 1,6 m")
    if marinha_info.get("aviso_ativo"):
        mar_ondas_d0 = marinha_info.get("mar_ondas", mar_ondas_d0)

    orla_dataset = {
        "atualizacao": (datetime.now(timezone.utc) - timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%S-03:00"),
        "possui_previsao_por_dia": has_multiday_marine,
        "fonte_ondas_diarias": "Open-Meteo Marine + CPTEC WaveWatch + Marinha CHM (Área Delta)" if has_multiday_marine else "Marinha do Brasil (CHM / SMM - Área Delta)",
        "status_geral": mar_status_txt,
        "badge": mar_badge,
        "badge_tipo": mar_badge_tipo,
        "aviso_ativo": marinha_info.get("aviso_ativo", False),
        "aviso_numero": marinha_aviso_num,
        "aviso_tipo": marinha_info.get("tipo", "NORMALIDADE"),
        "mar_ondas": mar_ondas_d0,
        "resumo_dias": resumo_dias,
        "fonte_marinha": "Marinha do Brasil (CHM / SMM - Área Delta)",
        "fonte_balneabilidade": "INEA - Instituto Estadual do Ambiente",
        "nota_rodape": "Em dias de aviso da Marinha, respeite as bandeiras de sinalização dos Guarda-Vidas do Corpo de Bombeiros (193).",
        "dias_rotulos": dias_rotulos,
        "praias_condicoes": praias_condicoes,
        "praias": [
            {
                "praia": p["nome"],
                "detalhes": f"Ondas {p['dias']['d0']['ondas']} • {p['dias']['d0']['estado']}",
                "status": "Atenção" if p['dias']['d0']['badge'] in ['warning', 'danger'] else "Liberada",
                "badge": p['dias']['d0']['badge'],
                "icone": "waves"
            } for p in praias_condicoes
        ],
        "tabua_resumo": {
            "estacao": "Terminal de Imbetiba (Macaé / Rio das Ostras)",
            "data": today_str,
            "proxima_mare": prox_mare,
            "mares_do_dia": hoje_eventos
        }
    }

    with open(DATA_DIR / "orla_condicoes.json", 'w', encoding='utf-8') as f:
        json.dump(orla_dataset, f, ensure_ascii=False, indent=2)

    print(">> [MARINHA SERVICE] datasets de tábuas de maré e orla gerados com sucesso!")
    return orla_dataset, tabua_dataset

if __name__ == "__main__":
    build_orla_e_tabua_dataset()
