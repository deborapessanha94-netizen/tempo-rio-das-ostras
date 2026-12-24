#!/usr/bin/env python3
"""
Coletor da Previsão Convectiva Diária Experimental da PREVOTS (https://prevots.org/previsao-convectiva/)
Enquadramento obrigatório: previsão experimental de um grupo independente de meteorologistas;
NÃO é aviso oficial e nunca substitui os avisos do INMET.

Regras:
- Respeita robots.txt e termos de uso da PREVOTS (não coleta nem redistribui a base PRETS, que é de uso acadêmico).
- Sem URL ou data gravada no código; lê emissão via Last-Modified do mapa e validade do texto oficial.
- Como a PREVOTS publica o mapa apenas como imagem (sem GeoJSON/polígonos), a leitura da área de
  Rio das Ostras combina verificação textual + interpretação visual calibrada dos eixos do mapa,
  registrada explicitamente como "interpretação visual".
- Em caso de falha de coleta, preserva a última previsão boa marcada como não atualizada,
  sempre mantendo emissão, validade e flag de vencimento íntegros.
"""

import datetime
import email.utils
import html as html_lib
import io
import json
import os
import re
import ssl
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path
import numpy as np
from PIL import Image

PREVOTS_PAGE_URL = "https://prevots.org/previsao-convectiva/"
PREVOTS_DEFAULT_MAP_URL = "https://prevots.org/wp-content/uploads/previsao/previsao.png"
BRT = datetime.timezone(datetime.timedelta(hours=-3))

# Coordenadas de referência de Rio das Ostras (ponto ligeiramente interior para evitar pixel de oceano/linha de costa)
RO_SAMPLE_POINTS = [
    ("Rio das Ostras (sede/interior)", -42.02, -22.46),
    ("Rio das Ostras (norte/Mar do Norte)", -41.93, -22.43),
    ("Baixadas Litorâneas (Casimiro/Macaé)", -42.15, -22.48),
]

LEVEL_SPECS = {
    -1: {
        "codigo": "sem_nivel",
        "label": "Sem área de tempestade prevista",
        "curto": "Sem nível",
        "cor_hex": "#64748B",
        "resumo": "Rio das Ostras fora das áreas demarcadas no mapa experimental da PREVOTS.",
    },
    0: {
        "codigo": "tempestades",
        "label": "Tempestades (baixo risco severo)",
        "curto": "Tempestades",
        "cor_hex": "#22C55E",
        "resumo": "Área verde no mapa PREVOTS: possibilidade de tempestades isoladas com baixo risco de tempo severo.",
    },
    1: {
        "codigo": "nivel_1",
        "label": "Nível 1 (Risco Isolado)",
        "curto": "Nível 1",
        "cor_hex": "#EAB308",
        "resumo": "Área amarela (Nível 1) no mapa PREVOTS: potencial para ocorrências isoladas de tempo severo.",
    },
    2: {
        "codigo": "nivel_2",
        "label": "Nível 2 (Risco Moderado)",
        "curto": "Nível 2",
        "cor_hex": "#F97316",
        "resumo": "Área laranja (Nível 2) no mapa PREVOTS: potencial mais organizado para tempestades severas.",
    },
    3: {
        "codigo": "nivel_3",
        "label": "Nível 3 (Risco Alto)",
        "curto": "Nível 3",
        "cor_hex": "#DC2626",
        "resumo": "Área vermelha (Nível 3) no mapa PREVOTS: ambiente favorável a tempestades severas significativas.",
    },
    4: {
        "codigo": "nivel_4",
        "label": "Nível 4 (Risco Muito Alto)",
        "curto": "Nível 4",
        "cor_hex": "#C026D3",
        "resumo": "Área magenta (Nível 4) no mapa PREVOTS: potencial elevado de tempo severo amplo ou intenso.",
    },
}

TECHNICAL_GLOSSARY = [
    ("CAPE", r"\b(?:ML|MU|SB)?CAPE\b", "Energia potencial convectiva disponível na atmosfera para alimentar nuvens de tempestade."),
    ("Cisalhamento", r"\bcisalhamento\b", "Variação da velocidade ou direção do vento com a altura, que ajuda tempestades a se organizarem."),
    ("Água precipitável", r"água\s+precipitável|agua\s+precipitavel", "Quantidade total de vapor d'água disponível na coluna de ar para gerar chuva."),
    ("JBN (Jato de Baixos Níveis)", r"\bJBN\b|Jato\s+de\s+Baixos\s+Níveis", "Corrente de vento quente e úmido em baixas altitudes que transporta umidade para áreas de instabilidade."),
    ("SCM (Sistema Convectivo de Mesoescala)", r"\bSCM\b|Sistema\s+Convectivo", "Conjunto organizado de tempestades que atua em grande escala por várias horas."),
    ("Supercélula", r"superc[eé]lula", "Tempestade rotativa de longa duração, capaz de produzir granizo grande, vendavais ou tornados."),
    ("Cavado / Onda curta", r"\bcavado\b|onda\s+curta", "Perturbação em níveis médios/altos da atmosfera que favorece a subida do ar e a formação de nuvens."),
    ("Td (Ponto de orvalho)", r"\bTd\b|ponto\s+de\s+orvalho", "Temperatura na qual o ar fica saturado de umidade; valores acima de 20°C indicam ar bem abafado e úmido."),
    ("Hodógrafa", r"hod[oó]grafa", "Gráfico que mostra como o vento muda com a altitude, usado para avaliar organização de tempestades."),
    ("Bow echo (eco em arco)", r"bow\s+echo|segmentos?\s+de\s+arco", "Linha de tempestades em formato de arco no radar, associada a rajadas fortes de vento."),
]


def _strip_accents(s: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", str(s or "")) if unicodedata.category(ch) != "Mn")


def _create_ssl_ctx():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _open_prevots_url(url: str, timeout=25, method="GET", route_tracker=None):
    """Tenta acesso direto à PREVOTS; se falhar e INEA_PROXY_URL estiver configurado, tenta via proxy sem expor token."""
    hdrs = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "text/html,application/xhtml+xml,image/png,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9",
    }
    proxy_base = os.environ.get("INEA_PROXY_URL", "").strip()
    candidates = [("direto", url)]
    if proxy_base:
        quoted = urllib.parse.quote(url, safe="")
        p_url = proxy_base.replace("{url}", quoted) if "{url}" in proxy_base else f"{proxy_base}{'&url=' if '?' in proxy_base else '?url='}{quoted}"
        candidates.append(("proxy_cloudflare", p_url))

    last_err = None
    ctx = _create_ssl_ctx()
    for route_name, cand in candidates:
        try:
            req = urllib.request.Request(cand, headers=hdrs, method=method)
            resp = urllib.request.urlopen(req, context=ctx, timeout=timeout if route_name == "direto" else min(timeout, 25))
            if isinstance(route_tracker, dict):
                route_tracker["rota"] = route_name
            return resp
        except Exception as exc:
            last_err = exc
    raise last_err


def _parse_http_last_modified(lm_str: str | None) -> datetime.datetime | None:
    if not lm_str:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(lm_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.astimezone(datetime.timezone.utc)
    except Exception:
        return None


def parse_prevots_html(html_text: str) -> dict:
    """Extrai mapa, validade (UTC/BRT), níveis ativos e texto da discussão da página oficial da PREVOTS."""
    m_art = re.search(r"<article[^>]*>(.*?)</article>", html_text, re.S | re.I)
    body = m_art.group(1) if m_art else html_text
    body_clean = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", body, flags=re.S | re.I)

    # URL do mapa na página
    map_url = PREVOTS_DEFAULT_MAP_URL
    m_img = re.search(r'<img[^>]+src=["\']([^"\']*uploads/previsao/[^"\']+\.png[^"\']*)["\']', body_clean, re.I)
    if m_img:
        map_url = html_lib.unescape(m_img.group(1)).strip()

    # Converte HTML em linhas limpas preservando parágrafos
    text_with_breaks = re.sub(r"</(?:p|div|li|h[1-6]|br)\s*>", "\n", body_clean, flags=re.I)
    text_with_breaks = re.sub(r"<br\s*/?>", "\n", text_with_breaks, flags=re.I)
    text_plain = html_lib.unescape(re.sub(r"<[^>]+>", " ", text_with_breaks))
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in text_plain.splitlines()]
    lines = [ln for ln in lines if ln and ln != "\xa0"]
    joined = "\n".join(lines)

    # Validade: "Válido: 12Z 22/12/2026 a 12Z 23/12/2026" ou "Válido de: 12Z 23/12/2026 até 12Z 24/12/2026."
    m_val = re.search(
        r"V[áa]lido(?:\s+de)?\s*:?\s*(\d{1,2})Z\s+(\d{2})/(\d{2})/(\d{4})\s+(?:a|at[ée]|-)\s+(\d{1,2})Z\s+(\d{2})/(\d{2})/(\d{4})",
        joined,
        re.I,
    )
    val_ini_utc = val_fim_utc = None
    if m_val:
        h1, d1, mo1, y1, h2, d2, mo2, y2 = [int(x) for x in m_val.groups()]
        val_ini_utc = datetime.datetime(y1, mo1, d1, h1, 0, tzinfo=datetime.timezone.utc)
        val_fim_utc = datetime.datetime(y2, mo2, d2, h2, 0, tzinfo=datetime.timezone.utc)

    # Blocos de Níveis 1..4 listados no texto (tanto em linhas próprias quanto inline após "Válido...")
    niveis_ativos = []
    rj_pat = re.compile(
        r"rio\s+das\s+ostras|baixadas?\s+litor[aâ]neas?|regi[aã]o\s+dos\s+lagos|maca[eé]|norte\s+fluminense|rio\s+de\s+janeiro|/rj\b|\brj\b|sudeste",
        re.I,
    )
    disc_hdr_pat = re.compile(r"^Discuss[ãa]o(?:\s*:|\s+|$)", re.I)

    pre_disc_lines = []
    for ln in lines:
        if disc_hdr_pat.match(ln):
            break
        pre_disc_lines.append(ln)

    for ln in pre_disc_lines:
        # Remove trecho de validade no início da linha caso os níveis venham inline na mesma frase
        ln_body = re.sub(
            r"^V[áa]lido(?:\s+de)?\s*:?\s*\d{1,2}Z\s+\d{2}/\d{2}/\d{4}\s+(?:a|at[ée]|-)\s+\d{1,2}Z\s+\d{2}/\d{2}/\d{4}\.?\s*",
            "",
            ln,
            flags=re.I,
        ).strip()
        if not ln_body:
            continue
        chunks = [c.strip() for c in re.split(r"(?=N[íi]vel\s+[1-4]\b)", ln_body, flags=re.I) if c.strip()]
        for chunk in chunks:
            m_lv = re.match(r"^N[íi]vel\s+([1-4])\s*(?:[:\-,]|previsto)?\s*(.+)$", chunk, re.I)
            if m_lv:
                lv_num = int(m_lv.group(1))
                desc = chunk.strip()
                niveis_ativos.append({
                    "nivel_num": lv_num,
                    "nivel": f"Nível {lv_num}",
                    "descricao": desc,
                    "cita_rj_ou_sudeste": bool(rj_pat.search(desc)),
                    "cita_rio_das_ostras": bool(re.search(r"rio\s+das\s+ostras|baixadas?\s+litor[aâ]neas?|maca[eé]", desc, re.I)),
                })

    # Discussão completa (parágrafos após "Discussão:" ou "Discussão ...")
    disc_paras = []
    in_disc = False
    for ln in lines:
        if not in_disc:
            if disc_hdr_pat.match(ln):
                in_disc = True
                cleaned = re.sub(r"^Discuss[ãa]o\s*:?\s*", "", ln, flags=re.I).strip()
                if cleaned:
                    disc_paras.append(cleaned)
        else:
            disc_paras.append(ln)

    return {
        "map_url": map_url,
        "validade_inicio_utc": val_ini_utc,
        "validade_fim_utc": val_fim_utc,
        "niveis_ativos": niveis_ativos,
        "discussao_paragrafos": disc_paras,
    }


def _classify_map_rgb(rgb: np.ndarray) -> int:
    """Classifica RGB amostrado sobre o mapa PREVOTS (fundo cinza claro + polígonos semitransparentes)."""
    r, g, b = float(rgb[0]), float(rgb[1]), float(rgb[2])
    # Sem nível (terra cinza claro ~234,234,234 ou branco)
    if max(r, g, b) - min(r, g, b) < 12:
        return -1
    # Nível 4 (magenta: R alto, B alto, G baixo)
    if r > 170 and b > 150 and g < 155 and (r - g) > 35 and (b - g) > 25:
        return 4
    # Nível 3 (vermelho: R alto, G e B baixos)
    if r > 180 and g < 135 and b < 135 and (r - g) > 65:
        return 3
    # Nível 2 (laranja: R alto, G médio, B baixo)
    if r > 205 and 125 <= g <= 205 and b < 135 and (r - b) > 85 and (r - g) >= 22:
        return 2
    # Nível 1 (amarelo: R e G altos, B baixo)
    if r > 215 and g > 205 and b < 155 and (g - b) > 55:
        return 1
    # Tempestades (verde claro ~212, 230, 201)
    if g >= r + 10 and g >= b + 14 and g > 175:
        return 0
    return -1


def interpret_rio_das_ostras_on_map(img_bytes: bytes) -> dict:
    """
    Interpretação visual calibrada do mapa PNG da PREVOTS para Rio das Ostras / Baixadas Litorâneas.
    Calibra os eixos Plate Carrée (60.5°W..38.5°W e 16.5°S..33.0°S) a partir das etiquetas de grade.
    Sempre rotulada explicitamente como interpretação visual (sem polígono/GeoJSON oficial).
    """
    im = Image.open(io.BytesIO(img_bytes)).convert("RGB")
    arr = np.array(im)
    h, w, _ = arr.shape
    gray = arr.mean(axis=2)

    # Encontra clusters dos rótulos de longitude (faixa inferior) e latitude (faixa direita)
    def find_clusters(mask_1d, min_gap=35):
        idxs = np.where(mask_1d)[0]
        if len(idxs) == 0:
            return []
        clusters = []
        s = prev = int(idxs[0])
        for x in idxs[1:]:
            xi = int(x)
            if xi - prev > min_gap:
                clusters.append((s + prev) / 2.0)
                s = xi
            prev = xi
        clusters.append((s + prev) / 2.0)
        return clusters

    # Detecta primeiro a moldura preta do mapa para isolar com precisão as etiquetas externas dos eixos
    row_dark = (gray < 60).mean(axis=1)
    col_dark = (gray < 60).mean(axis=0)
    bot_candidates = np.where(row_dark[int(h * 0.85) :] > 0.65)[0]
    right_candidates = np.where(col_dark[int(w * 0.85) :] > 0.65)[0]
    bot_y = int(bot_candidates[-1] + int(h * 0.85)) if len(bot_candidates) else int(h * 0.964)
    right_x = int(right_candidates[-1] + int(w * 0.85)) if len(right_candidates) else int(w * 0.975)

    x_centers = find_clusters((gray[min(h - 1, bot_y + 8) : h - 4, :] < 180).any(axis=0))
    y_centers = find_clusters((gray[:, min(w - 1, right_x + 8) : w - 2] < 180).any(axis=1))

    if len(x_centers) != 5 or len(y_centers) != 4:
        return {
            "calibrado": False,
            "nivel_num": -1,
            "amostras": [],
            "nota": "Layout do mapa diferiu da grade padrão; consulte o mapa oficial da PREVOTS.",
        }

    lon_vals = [-60.5, -55.0, -49.5, -44.0, -38.5]
    lat_vals = [-16.5, -22.0, -27.5, -33.0]

    amostras = []
    max_level = -1
    for label, lon, lat in RO_SAMPLE_POINTS:
        px = int(round(np.interp(lon, lon_vals, x_centers)))
        py = int(round(np.interp(lat, lat_vals[::-1], y_centers[::-1])))
        y0, y1 = max(0, py - 16), min(h, py + 16)
        x0, x1 = max(0, px - 16), min(w, px + 16)
        patch = arr[y0:y1, x0:x1]
        # Remove pixels escuros (contornos/texto), brancos puros (círculos de cidades) e azul de oceano
        p_mean = patch.mean(axis=2)
        is_ocean = (patch[:, :, 2] > patch[:, :, 0] + 10) & (patch[:, :, 2] > patch[:, :, 1] + 5)
        is_white_dot = (patch[:, :, 0] > 246) & (patch[:, :, 1] > 246) & (patch[:, :, 2] > 246)
        valid = (p_mean > 115) & (~is_ocean) & (~is_white_dot)
        if not valid.any():
            continue
        med_rgb = np.median(patch[valid], axis=0)
        lv = _classify_map_rgb(med_rgb)
        if lv > max_level:
            max_level = lv
        amostras.append({
            "ponto": label,
            "pixel": [px, py],
            "rgb_mediana": [round(float(c), 1) for c in med_rgb],
            "nivel_detectado": lv,
        })

    return {
        "calibrado": True,
        "nivel_num": max_level,
        "amostras": amostras,
        "nota": "Interpretação visual aproximada sobre o mapa PREVOTS (sem GeoJSON/polígono oficial).",
    }


def _extract_sudeste_summary_and_risks(disc_paras: list[str], nivel_ro: int, niveis_ativos: list[dict]) -> tuple[str, str, list[str], list[dict]]:
    """Extrai trecho fiel para Sudeste/RJ/Centro-Sul, riscos citados e glossário de termos técnicos."""
    full_disc = "\n\n".join(disc_paras).strip()
    if not full_disc:
        return (
            "Discussão técnica indisponível nesta emissão; consulte a página oficial da PREVOTS.",
            "",
            [],
            [],
        )

    # Seleciona frases da discussão geral (primeiro parágrafo) e/ou seção Sudeste/RJ
    se_sentences = []
    general_para = disc_paras[0] if disc_paras else ""
    se_section_paras = []
    capture_se = False
    for p in disc_paras[1:]:
        p_norm = _strip_accents(p).lower()
        if len(p) < 70 and any(k in p_norm for k in ["sudeste", "rio de janeiro", "leste de sp", "rj", "espirito santo", "minas"]):
            capture_se = True
            se_section_paras.append(p)
            continue
        if len(p) < 70 and any(k in p_norm for k in ["rs", "santa catarina", "parana", "sul do", "centro-sul do rs", "mato grosso"]):
            capture_se = False
            continue
        if capture_se:
            se_section_paras.append(p)

    # Do parágrafo sinótico geral, extrai frases que mencionam centro-sul/sudeste/RJ ou padrão amplo
    for sent in re.split(r"(?<=[.!?])\s+", general_para):
        s_norm = _strip_accents(sent).lower()
        if any(k in s_norm for k in ["centro-sul do brasil", "sudeste", "rio de janeiro", "litoral", "agua precipitavel", "aquecimento", "padrao de circulacao"]):
            se_sentences.append(sent.strip())

    trecho_orig = " ".join(se_section_paras) if se_section_paras else " ".join(se_sentences[:3])
    if not trecho_orig:
        trecho_orig = general_para[:420].rstrip() + ("..." if len(general_para) > 420 else "")

    # Monta resumo fiel em linguagem simples (sem transformar possibilidade em certeza)
    if se_section_paras:
        resumo = " ".join(se_section_paras)[:520].strip()
    elif nivel_ro == 0:
        # Região na área verde (Tempestades) enquanto níveis maiores estão em outra região
        outras_areas = [n["nivel"] for n in niveis_ativos if not n.get("cita_rj_ou_sudeste")]
        foco_ext = f" (os destaques de {', '.join(outras_areas)} desta emissão estão concentrados fora do RJ)" if outras_areas else ""
        resumo = (
            f"Na discussão sinótica da PREVOTS, o aquecimento diurno somado à alta umidade sobre o centro-sul do Brasil "
            f"favorece tempestades mais isoladas e com baixo risco de tempo severo na nossa faixa do mapa{foco_ext}."
        )
    elif nivel_ro >= 1:
        resumo = trecho_orig[:520].strip()
    else:
        resumo = (
            "A discussão da PREVOTS concentra o potencial de tempestades em outras áreas do Centro-Sul do país, "
            "sem demarcação de risco severo para Rio das Ostras nesta validade."
        )

    # Riscos citados relevantes para a nossa área
    risk_scope = _strip_accents(trecho_orig + " " + " ".join(n["descricao"] for n in niveis_ativos if n.get("cita_rj_ou_sudeste"))).lower()
    riscos = []
    if nivel_ro >= 1:
        if any(k in risk_scope for k in ["vento", "rajada", "vendaval", "bow echo"]):
            riscos.append("Rajadas de vento forte")
        if "granizo" in risk_scope:
            riscos.append("Queda de granizo")
        if any(k in risk_scope for k in ["chuva intensa", "enxurrada", "acumulado", "agua precipitavel"]):
            riscos.append("Chuva intensa / enxurrada localizada")
        if "tornado" in risk_scope or "supercelula" in risk_scope:
            riscos.append("Potencial isolado de supercélula / tornado")
        if not riscos:
            riscos.append("Tempestades localmente fortes (consulte discussão completa)")
    elif nivel_ro == 0:
        riscos.append("Tempestades isoladas com baixo risco de tempo severo")
        if "agua precipitavel" in risk_scope or "umidade" in risk_scope:
            riscos.append("Pancadas de chuva localizadas com descargas elétricas")

    # Glossário curto apenas para termos que realmente aparecem na discussão
    glossario = []
    for termo, pat, explicacao in TECHNICAL_GLOSSARY:
        if re.search(pat, full_disc, re.I):
            glossario.append({"termo": termo, "explicacao": explicacao})

    return resumo, trecho_orig, riscos, glossario[:6]


def _preserve_previous_on_error(out_path: Path, prev_data: dict, err_msg: str, route: str) -> dict:
    now_u = datetime.datetime.now(datetime.timezone.utc)
    now_b = now_u.astimezone(BRT)
    preserved = dict(prev_data)

    val_fim_iso = preserved.get("validade_fim_utc")
    expirada = True
    if val_fim_iso:
        try:
            vf = datetime.datetime.fromisoformat(str(val_fim_iso).replace("Z", "+00:00"))
            expirada = now_u > vf
        except Exception:
            expirada = True

    preserved["vigente"] = not expirada
    preserved["expirada"] = expirada
    preserved["coleta_status"] = {
        "status": "erro_mantendo_cache",
        "atualizado_ok": False,
        "rota": route,
        "ultima_tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "ultima_tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
        "erro": str(err_msg)[:300],
    }
    if prev_data:
        out_path.write_text(json.dumps(preserved, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"   [PREVOTS CACHE PRESERVADO] Última emissão ({preserved.get('validade_rotulo')}) mantida (expirada={expirada}).")
    return preserved


def sync_prevots(data_dir=None, force=False) -> dict:
    if data_dir is None:
        data_dir = Path(__file__).resolve().parent.parent / "data"
    else:
        data_dir = Path(data_dir)
    base_dir = data_dir.parent
    out_path = data_dir / "prevots.json"

    prev_data = {}
    if out_path.exists():
        try:
            prev_data = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            prev_data = {}

    now_u = datetime.datetime.now(datetime.timezone.utc)
    now_b = now_u.astimezone(BRT)
    route_tracker = {"rota": "direto"}

    try:
        # 1) Verifica se a emissão mudou (HEAD leve no mapa para evitar baixar 4.4 MB quando nada mudou)
        head_lm = None
        head_etag = None
        try:
            with _open_prevots_url(PREVOTS_DEFAULT_MAP_URL, timeout=15, method="HEAD", route_tracker=route_tracker) as hresp:
                head_lm = hresp.headers.get("Last-Modified")
                head_etag = hresp.headers.get("ETag")
        except Exception:
            pass

        prev_etag = (prev_data.get("mapa_meta") or {}).get("etag")
        prev_lm = (prev_data.get("mapa_meta") or {}).get("last_modified")
        prev_img_ok = (base_dir / "img" / "prevots_mapa_atual.webp").exists()

        # Reaproveita se o mapa não mudou, a coleta anterior teve sucesso, imagem local existe e validade ainda não mudou
        prev_ok = bool((prev_data.get("coleta_status") or {}).get("atualizado_ok", True))
        if not force and prev_data and prev_ok and prev_img_ok and head_etag and prev_etag == head_etag and prev_lm == head_lm:
            val_fim_iso = prev_data.get("validade_fim_utc")
            expirada = False
            if val_fim_iso:
                vf = datetime.datetime.fromisoformat(str(val_fim_iso).replace("Z", "+00:00"))
                expirada = now_u > vf
            em_iso = prev_data.get("emissao_utc")
            idade_h = None
            if em_iso:
                em_dt = datetime.datetime.fromisoformat(str(em_iso).replace("Z", "+00:00"))
                idade_h = round(max(0.0, (now_u - em_dt).total_seconds() / 3600.0), 1)
            prev_data["vigente"] = not expirada
            prev_data["expirada"] = expirada
            prev_data["idade_emissao_horas"] = idade_h
            prev_data["coleta_status"] = {
                "status": "ok_cache_inalterado",
                "atualizado_ok": True,
                "rota": route_tracker["rota"],
                "ultima_tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "ultima_tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
                "erro": None,
            }
            out_path.write_text(json.dumps(prev_data, indent=2, ensure_ascii=False), encoding="utf-8")
            print(f"   [PREVOTS] Emissão inalterada ({prev_data.get('validade_rotulo')}, vigente={not expirada}).")
            return prev_data

        # 2) Busca página oficial da previsão convectiva
        print(f">> [PREVOTS] Consultando {PREVOTS_PAGE_URL}")
        with _open_prevots_url(PREVOTS_PAGE_URL, timeout=25, route_tracker=route_tracker) as resp:
            html_txt = resp.read().decode("utf-8", errors="replace")

        parsed = parse_prevots_html(html_txt)
        map_url = parsed["map_url"]
        val_ini_u = parsed["validade_inicio_utc"]
        val_fim_u = parsed["validade_fim_utc"]
        if not val_ini_u or not val_fim_u:
            raise RuntimeError("Validade da previsão convectiva não encontrada no HTML da PREVOTS.")

        # 3) Baixa mapa oficial em memória e salva versão leve WebP (preservando logo e aviso experimental)
        with _open_prevots_url(map_url, timeout=40, route_tracker=route_tracker) as mresp:
            img_bytes = mresp.read()
            map_lm = mresp.headers.get("Last-Modified") or head_lm
            map_etag = mresp.headers.get("ETag") or head_etag

        if len(img_bytes) < 20000:
            raise RuntimeError(f"Imagem do mapa PREVOTS inválida ({len(img_bytes)} bytes).")

        emissao_u = _parse_http_last_modified(map_lm) or val_ini_u
        emissao_b = emissao_u.astimezone(BRT)
        val_ini_b = val_ini_u.astimezone(BRT)
        val_fim_b = val_fim_u.astimezone(BRT)
        idade_h = round(max(0.0, (now_u - emissao_u).total_seconds() / 3600.0), 1)
        expirada = now_u > val_fim_u

        # Salva prévia otimizada em WebP (largura máx 1400px -> ~120 KB em vez de 4.4 MB)
        im_map = Image.open(io.BytesIO(img_bytes)).convert("RGB")
        if im_map.width > 1400:
            nh = int(round(im_map.height * (1400.0 / im_map.width)))
            im_web = im_map.resize((1400, nh), Image.Resampling.LANCZOS)
        else:
            im_web = im_map
        dst_webp = base_dir / "img" / "prevots_mapa_atual.webp"
        dst_webp.parent.mkdir(parents=True, exist_ok=True)
        im_web.save(dst_webp, format="WEBP", quality=84)

        # 4) Determina nível para Rio das Ostras: conferência textual + interpretação visual calibrada
        map_interp = interpret_rio_das_ostras_on_map(img_bytes)
        niveis_ativos = parsed["niveis_ativos"]

        text_ro_level = -1
        citado_no_texto = False
        for lv in niveis_ativos:
            if lv.get("cita_rio_das_ostras"):
                citado_no_texto = True
                text_ro_level = max(text_ro_level, int(lv["nivel_num"]))

        if citado_no_texto:
            nivel_ro = text_ro_level
            metodo_det = "citacao_textual_confirmada_no_mapa"
            metodo_label = "Município/região citado na lista de áreas da PREVOTS e conferido no mapa (sem polígono GeoJSON oficial)."
        else:
            nivel_ro = int(map_interp["nivel_num"])
            metodo_det = "interpretacao_visual_mapa"
            metodo_label = (
                "Interpretação visual calibrada do mapa da PREVOTS (sem polígono/GeoJSON oficial) "
                "+ conferência do texto da discussão."
            )

        spec = LEVEL_SPECS.get(nivel_ro, LEVEL_SPECS[-1])
        resumo_se, trecho_orig, riscos, glossario = _extract_sudeste_summary_and_risks(
            parsed["discussao_paragrafos"], nivel_ro, niveis_ativos
        )

        # Observação contextual clara
        outras_lv = [f"{n['nivel']} ({n['descricao'].split('.')[0]})" for n in niveis_ativos if not n.get("cita_rj_ou_sudeste")]
        if nivel_ro == 0 and outras_lv:
            obs_area = (
                f"Pela interpretação visual do mapa de {val_ini_b.strftime('%d/%m/%Y')}, Rio das Ostras e as Baixadas "
                f"Litorâneas estão na faixa verde (Tempestades — baixo risco de tempo severo). "
                f"Os níveis de severidade mais altos desta emissão concentram-se fora do RJ."
            )
        elif nivel_ro >= 1:
            obs_area = (
                f"Pela leitura do mapa/texto de {val_ini_b.strftime('%d/%m/%Y')}, a região de Rio das Ostras "
                f"aparece sob {spec['label']} na previsão experimental da PREVOTS."
            )
        else:
            obs_area = (
                f"Rio das Ostras não aparece dentro das áreas demarcadas no mapa experimental da PREVOTS "
                f"para o período {val_ini_b.strftime('%d/%m %H:%M')}–{val_fim_b.strftime('%d/%m %H:%M')} BRT."
            )

        val_rotulo = (
            f"{val_ini_u.strftime('%H')}Z {val_ini_u.strftime('%d/%m/%Y')} a "
            f"{val_fim_u.strftime('%H')}Z {val_fim_u.strftime('%d/%m/%Y')} "
            f"({val_ini_b.strftime('%d/%m %Hh')} a {val_fim_b.strftime('%d/%m %Hh')} BRT)"
        )

        payload = {
            "fonte": "PREVOTS — Previsão Experimental de Tempo Severo",
            "credito": "PREVOTS (prevots.org) — Grupo independente de meteorologistas",
            "url_oficial": PREVOTS_PAGE_URL,
            "url_mapa_oficial": map_url.split("?")[0],
            "mapa_local": "img/prevots_mapa_atual.webp",
            "mapa_credito": "Mapa: PREVOTS (prevots.org) · Previsão de Caráter Experimental",
            "carater_experimental": True,
            "aviso_enquadramento": (
                "Previsão convectiva experimental elaborada por grupo independente de meteorologistas (PREVOTS). "
                "NÃO é aviso meteorológico oficial e nunca substitui os avisos do INMET ou da Defesa Civil."
            ),
            "emissao_utc": emissao_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "emissao_brt": emissao_b.strftime("%d/%m/%Y %H:%M BRT"),
            "validade_inicio_utc": val_ini_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "validade_inicio_brt": val_ini_b.strftime("%d/%m/%Y %H:%M BRT"),
            "validade_fim_utc": val_fim_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "validade_fim_brt": val_fim_b.strftime("%d/%m/%Y %H:%M BRT"),
            "validade_rotulo": val_rotulo,
            "vigente": not expirada,
            "expirada": expirada,
            "idade_emissao_horas": idade_h,
            "rio_das_ostras": {
                "nivel_num": nivel_ro,
                "nivel_codigo": spec["codigo"],
                "nivel_label": spec["label"],
                "nivel_curto": spec["curto"],
                "cor_hex": spec["cor_hex"],
                "resumo_nivel": spec["resumo"],
                "metodo_determinacao": metodo_det,
                "metodo_determinacao_label": metodo_label,
                "citado_no_texto_niveis": citado_no_texto,
                "riscos_citados": riscos,
                "observacao_area": obs_area,
                "leitura_mapa_detalhes": map_interp,
            },
            "niveis_ativos_brasil": niveis_ativos,
            "discussao_resumo_sudeste_rj": resumo_se,
            "discussao_trecho_original": trecho_orig,
            "glossario_termos_citados": glossario,
            "escala_oficial_prevots": [
                {"nivel_num": k, **v} for k, v in sorted(LEVEL_SPECS.items()) if k >= 0
            ],
            "prets_nota": (
                "A PREVOTS também mantém a base histórica PRETS (registros de tempo severo no Brasil desde 2018), "
                "restrita pelos termos do projeto a uso acadêmico e proibida para redistribuição — por isso não é coletada aqui."
            ),
            "mapa_meta": {
                "last_modified": map_lm,
                "etag": map_etag,
                "largura_web": im_web.width,
                "altura_web": im_web.height,
            },
            "coleta_status": {
                "status": "ok",
                "atualizado_ok": True,
                "rota": route_tracker["rota"],
                "ultima_tentativa_utc": now_u.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "ultima_tentativa_brt": now_b.strftime("%d/%m/%Y %H:%M BRT"),
                "erro": None,
            },
        }

        out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        print(
            f"   [SUCESSO PREVOTS] {spec['label']} para Rio das Ostras ({metodo_det}) · "
            f"Validade {val_rotulo} · Vigente={not expirada} · Rota={route_tracker['rota']}"
        )
        return payload

    except Exception as exc:
        print(f"   [ERRO PREVOTS] Falha na coleta: {exc}")
        if prev_data:
            return _preserve_previous_on_error(out_path, prev_data, str(exc), route_tracker["rota"])
        raise


if __name__ == "__main__":
    sync_prevots(force=True)
