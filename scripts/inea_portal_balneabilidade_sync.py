#!/usr/bin/env python3
"""
Sincronizador Oficial de Balneabilidade do INEA
Fonte Oficial Primária: https://www.inea.rj.gov.br/ar-agua-e-solo/balneabilidade-das-praias/
Boletim Semanal de Balneabilidade do Estado do Rio de Janeiro
"""

import datetime
import io
import json
import os
import re
import ssl
import sys
import urllib.parse
import urllib.request
from pathlib import Path
import numpy as np
from PIL import Image
from pypdf import PdfReader

INEA_PORTAL_URL = "https://www.inea.rj.gov.br/ar-agua-e-solo/balneabilidade-das-praias/"
SEIRHI_URL = "https://seirhi.inea.rj.gov.br/publico"

# Ponto coordinates in the INEA infographic maps for Rio das Ostras
# - bbox:     945x709 layout (Nov/2026 e anteriores)
# - bbox_891: 891x647 layout (Dez/2026+)
# (bbox: min_x, min_y, max_x, max_y)
MONITORED_POINTS_BBOX = [
    {
        "codigo": "RO0007",
        "codigo_seirhi": "02RJ01RO0007",
        "praia": "Praia das Tartarugas",
        "localizacao": "Em frente à Rua Jequitibá",
        "tipo": "praia",
        "bbox": (180, 450, 210, 480),
        "bbox_891": (152, 420, 179, 451),
    },
    {
        "codigo": "RO0008",
        "codigo_seirhi": "02RJ01RO0008",
        "praia": "Praia do Bosque",
        "localizacao": "Em frente à Rua Figueira",
        "tipo": "praia",
        "bbox": (220, 440, 250, 470),
        "bbox_891": (192, 409, 219, 439),
    },
    {
        "codigo": "RO0001",
        "codigo_seirhi": "02RJ01RO0001",
        "praia": "Praia do Centro (Av. Amazonas)",
        "localizacao": "Em frente à Avenida Estado do Amazonas",
        "tipo": "praia",
        "bbox": (280, 415, 310, 445),
        "bbox_891": (254, 386, 280, 416),
    },
    {
        "codigo": "RO0002",
        "codigo_seirhi": "02RJ01RO0002",
        "praia": "Praia do Centro (R. Bento Costa Jr)",
        "localizacao": "Em frente à Rua Bento Costa Junior",
        "tipo": "praia",
        "bbox": (330, 430, 360, 460),
        "bbox_891": (308, 400, 338, 428),
    },
    {
        "codigo": "RO0004",
        "codigo_seirhi": "02RJ01RO0004",
        "praia": "Praia do Cemitério",
        "localizacao": "Em frente à Rua da Prata",
        "tipo": "praia",
        "bbox": (340, 460, 370, 490),
        "bbox_891": (308, 428, 338, 458),
    },
    {
        "codigo": "RO0003",
        "codigo_seirhi": "02RJ01RO0003",
        "praia": "Boca da Barra",
        "localizacao": "Em frente à Rua Boca da Barra nº 248",
        "tipo": "foz",
        "motivo_impropria": "Desembocadura do Rio das Ostras / vazante pluvial",
        "bbox": (370, 475, 400, 505),
        "bbox_891": (344, 445, 368, 474),
    },
    {
        "codigo": "RO0009",
        "codigo_seirhi": "02RJ01RO0009",
        "praia": "Praia da Joana",
        "localizacao": "Em frente à Rua Maria Amélia",
        "tipo": "praia",
        "bbox": (375, 505, 405, 535),
        "bbox_891": (348, 474, 372, 504),
    },
    {
        "codigo": "RO0010",
        "codigo_seirhi": "02RJ01RO0010",
        "praia": "Praia da Areia Negra",
        "localizacao": "À esquerda da Rua Amaral, próximo às pedras",
        "tipo": "praia",
        "bbox": (470, 435, 505, 470),
        "bbox_891": (448, 407, 473, 437),
    },
    {
        "codigo": "RO0011",
        "codigo_seirhi": "02RJ01RO0011",
        "praia": "Praia do Remanso",
        "localizacao": "Canto direito da praia, próximo ao mirante",
        "tipo": "praia",
        "bbox": (515, 400, 545, 435),
        "bbox_891": (493, 372, 518, 402),
    },
    {
        "codigo": "RO0012",
        "codigo_seirhi": "02RJ01RO0012",
        "praia": "Praia de Costazul",
        "localizacao": "Em frente à Rua Servidão",
        "tipo": "praia",
        "bbox": (540, 355, 570, 390),
        "bbox_891": (516, 328, 541, 358),
    },
    {
        "codigo": "RO0013",
        "codigo_seirhi": "01RJ01RO0013",
        "praia": "Lagoa de Iriri (Coca-Cola)",
        "localizacao": "Em frente à Rua Belém",
        "tipo": "lagoa",
        "motivo_impropria": "Corpo lagunar com baixa renovação hídrica",
        "bbox": (600, 245, 630, 280),
        "bbox_891": (577, 217, 601, 247),
    },
    {
        "codigo": "RO0014",
        "codigo_seirhi": "02RJ01RO0014",
        "praia": "Praia do Mar do Norte",
        "localizacao": "Em frente à Rua F",
        "tipo": "praia",
        "bbox": (715, 105, 745, 140),
        "bbox_891": (692, 77, 716, 107),
    },
]

MESES_PT = [
    "", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
]


def create_ssl_ctx():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _open_url_with_proxy(url, headers=None, timeout=25, method="GET"):
    """Abre URL do portal INEA com suporte automático a INEA_PROXY_URL e fallback HTTP/SSL."""
    hdrs = headers or {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
    proxy_base = os.environ.get("INEA_PROXY_URL", "").strip()
    candidates = [url]
    if proxy_base and "inea.rj.gov.br" in url:
        quoted = urllib.parse.quote(url, safe="")
        p_url = proxy_base.replace("{url}", quoted) if "{url}" in proxy_base else f"{proxy_base}{'&url=' if '?' in proxy_base else '?url='}{quoted}"
        candidates.append(p_url)

    last_err = None
    ctx = create_ssl_ctx()
    for cand in candidates:
        is_proxy = bool(proxy_base and cand != url)
        eff_timeout = timeout if (is_proxy or not proxy_base) else min(timeout, 10)
        try:
            req = urllib.request.Request(cand, headers=hdrs, method=method)
            return urllib.request.urlopen(req, context=ctx, timeout=eff_timeout)
        except Exception as e:
            last_err = e
    raise last_err


def fetch_portal_bulletin_pdf_url():
    """Scrapes INEA page and returns the current weekly bulletin PDF URL."""
    with _open_url_with_proxy(INEA_PORTAL_URL, timeout=22) as resp:
        html = resp.read().decode("utf-8", errors="replace")

    patterns = [
        r'href=["\'](https?://[^"\']*Boletim-de-Balneabilidade-do-Estado-do-RJ[^"\']*\.pdf)["\']',
        r'href=["\'](https?://[^"\']*Site-Boletim-de-Balneabilidade[^"\']*\.pdf)["\']',
        r'href=["\'](https?://[^"\']*wp-content/uploads/\d{4}/\d{2}/[^"\']*[Bb]oletim[^"\']*\.pdf)["\']',
    ]
    for pat in patterns:
        m = re.search(pat, html, re.I)
        if m:
            return m.group(1)

    raise RuntimeError("Link do PDF de Balneabilidade não encontrado no HTML oficial do INEA.")


def _resolve_bbox_for_image(item: dict, img_w: int, img_h: int):
    """Retorna bounding box exato para layouts conhecidos (891x647 e 945x709) ou escalado proporcionalmente."""
    if img_w == 891 and img_h == 647 and "bbox_891" in item:
        return item["bbox_891"]
    if img_w == 945 and img_h == 709:
        return item["bbox"]
    base = item.get("bbox_891") or item["bbox"]
    sx = img_w / 891.0
    sy = img_h / 647.0
    return (
        max(0, int(round(base[0] * sx))),
        max(0, int(round(base[1] * sy))),
        min(img_w, int(round(base[2] * sx))),
        min(img_h, int(round(base[3] * sy))),
    )


def _check_pdf_needs_download(pdf_url: str, pdf_temp_path: Path, meta_path: Path):
    prev_meta = {}
    if meta_path.exists():
        try:
            prev_meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            prev_meta = {}

    if not pdf_temp_path.exists() or pdf_temp_path.stat().st_size < 10000:
        return True, None, None, None
    if prev_meta.get("pdf_url") != pdf_url:
        return True, None, None, None

    head_len, head_lm, head_etag = None, None, None
    try:
        with _open_url_with_proxy(pdf_url, timeout=14, method="HEAD") as resp:
            cl = resp.headers.get("Content-Length")
            if cl and str(cl).strip().isdigit():
                head_len = int(str(cl).strip())
            head_lm = resp.headers.get("Last-Modified")
            head_etag = resp.headers.get("ETag")
    except Exception:
        pass

    if head_len and head_len != pdf_temp_path.stat().st_size:
        return True, head_len, head_lm, head_etag
    if head_lm and prev_meta.get("last_modified") and head_lm != prev_meta.get("last_modified"):
        return True, head_len, head_lm, head_etag
    if head_etag and prev_meta.get("etag") and head_etag != prev_meta.get("etag"):
        return True, head_len, head_lm, head_etag
    return False, head_len, head_lm, head_etag


def sync_portal_balneabilidade(data_dir=None, local_pdf_path=None):
    if data_dir is None:
        data_dir = Path(__file__).resolve().parent.parent / "data"
    else:
        data_dir = Path(data_dir)
    base_dir = data_dir.parent

    out_path = data_dir / "balneabilidade.json"
    prev_data = {}
    if out_path.exists():
        try:
            prev_data = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            prev_data = {}

    print(f">> [INEA Sync] Consultando página oficial: {INEA_PORTAL_URL}")
    pdf_url = fetch_portal_bulletin_pdf_url()
    print(f"   Boletim semanal oficial detectado: {pdf_url}")

    pdf_temp_path = data_dir / "boletim_balneabilidade_inea_temp.pdf"
    meta_path = data_dir / ".baln_pdf_meta.json"
    if local_pdf_path and Path(local_pdf_path).exists():
        pdf_to_read = Path(local_pdf_path)
    else:
        need_dl, head_len, head_lm, head_etag = _check_pdf_needs_download(pdf_url, pdf_temp_path, meta_path)
        if need_dl:
            print("   Baixando novo PDF oficial do boletim...")
            with _open_url_with_proxy(pdf_url, timeout=60) as resp:
                pdf_bytes = resp.read()
                resp_lm = resp.headers.get("Last-Modified") or head_lm
                resp_etag = resp.headers.get("ETag") or head_etag
            if len(pdf_bytes) < 10000 or pdf_bytes[:4] != b"%PDF":
                raise RuntimeError(f"Arquivo baixado do INEA inválido ({len(pdf_bytes)} bytes).")
            part_path = pdf_temp_path.with_suffix(".pdf.part")
            part_path.write_bytes(pdf_bytes)
            os.replace(part_path, pdf_temp_path)
            meta_obj = {
                "pdf_url": pdf_url,
                "content_length": len(pdf_bytes),
                "last_modified": resp_lm,
                "etag": resp_etag,
                "downloaded_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            }
            meta_path.write_text(json.dumps(meta_obj, indent=2), encoding="utf-8")
            print(f"   PDF atualizado ({len(pdf_bytes)} bytes)")
        else:
            print(f"   PDF em cache já corresponde ao boletim vigente ({pdf_temp_path.stat().st_size} bytes)")
        pdf_to_read = pdf_temp_path

    # Read PDF
    reader = PdfReader(str(pdf_to_read))
    data_amostragem_str = None
    data_iso = None

    ostras_page_idx = None
    for idx, page in enumerate(reader.pages):
        txt = page.extract_text() or ""
        if "RIO DAS OSTRAS" in txt.upper() and "AMOSTRAGEM" in txt.upper():
            ostras_page_idx = idx
            m_data = re.search(r'amostragem:\s*(\d{2})/(\d{2})/(\d{2,4})', txt, re.I)
            if m_data:
                d, m, y = m_data.group(1), m_data.group(2), m_data.group(3)
                if len(y) == 2:
                    y = "20" + y
                data_amostragem_str = f"{d}/{m}/{y}"
                data_iso = f"{y}-{m}-{d}"
            break

    if ostras_page_idx is None or not data_iso:
        raise RuntimeError("Página de Rio das Ostras ou data de amostragem não encontrada no PDF oficial do INEA.")

    print(f"   Rio das Ostras localizado na página {ostras_page_idx + 1}")
    print(f"   Data de amostragem oficial: {data_amostragem_str} (ISO: {data_iso})")

    # Guard against downgrading already newer dataset
    prev_iso = str(prev_data.get("data_coleta_iso") or "").strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", prev_iso) and prev_iso > data_iso:
        print(f"   [AVISO] PDF retorna amostragem {data_iso}, inferior à base atual {prev_iso} — preservando base vigente.")
        return prev_data

    # Extract Rio das Ostras map image cleanly from the PDF page itself
    ostras_img = None
    tartaruga_item = MONITORED_POINTS_BBOX[0]
    page = reader.pages[ostras_page_idx]
    for img_obj in page.images:
        try:
            img = Image.open(io.BytesIO(img_obj.data)).convert("RGB")
            ratio = img.width / max(img.height, 1)
            if not (600 <= img.width <= 2400 and 1.20 <= ratio <= 1.55):
                continue
            test_arr = np.array(img)
            x1, y1, x2, y2 = _resolve_bbox_for_image(tartaruga_item, img.width, img.height)
            sub = test_arr[y1:y2, x1:x2]
            g_px = np.sum((sub[:, :, 1] > 100) & (sub[:, :, 0] < 90) & (sub[:, :, 2] < 90))
            r_px = np.sum((sub[:, :, 0] > 160) & (sub[:, :, 1] < 60) & (sub[:, :, 2] < 60))
            if g_px > 40 or r_px > 40:
                ostras_img = img
                print(f"   Mapa de Rio das Ostras ({img.width}x{img.height}) identificado com sucesso no PDF!")
                break
        except Exception:
            continue

    if ostras_img is None:
        raise RuntimeError(f"Mapa de Rio das Ostras não identificado na página {ostras_page_idx + 1} do PDF.")

    # Publish extracted map PNGs so website and card generators display current map
    for rel_img in ("img/inea_mapa_balneabilidade.png", "assets/inea_mapa_balneabilidade.png"):
        dst = base_dir / rel_img
        if dst.parent.exists():
            ostras_img.save(str(dst), format="PNG")
    ostras_img.save(str(data_dir / "page12_img_1.png"), format="PNG")

    arr = np.array(ostras_img)
    prev_pts_by_code = {p.get("codigo"): p for p in (prev_data.get("pontos") or []) if p.get("codigo")}

    pontos = []
    for item in MONITORED_POINTS_BBOX:
        codigo = item["codigo"]
        praia = item["praia"]
        localizacao = item["localizacao"]
        tipo = item["tipo"]
        min_x, min_y, max_x, max_y = _resolve_bbox_for_image(item, ostras_img.width, ostras_img.height)

        sub = arr[min_y:max_y, min_x:max_x]
        green_px = int(np.sum((sub[:, :, 1] > 100) & (sub[:, :, 0] < 90) & (sub[:, :, 2] < 90)))
        red_px = int(np.sum((sub[:, :, 0] > 160) & (sub[:, :, 1] < 60) & (sub[:, :, 2] < 60)))

        if red_px > green_px and red_px >= 10:
            status = "IMPRÓPRIA"
        elif green_px >= 10:
            status = "PRÓPRIA"
        else:
            status = "PRÓPRIA"

        is_propria = (status == "PRÓPRIA")
        prev_pt = prev_pts_by_code.get(codigo) or {}
        same_date = (prev_pt.get("data_coleta_iso") == data_iso)

        motivo = None
        if same_date and prev_pt.get("motivo"):
            motivo = prev_pt.get("motivo")
        elif not is_propria:
            motivo = item.get("motivo_impropria") or "Classificada como Imprópria no boletim semanal oficial do INEA"

        pt_out = {
            "praia": praia,
            "codigo": codigo,
            "codigo_seirhi": item["codigo_seirhi"],
            "localizacao": localizacao,
            "status": status,
            "badge": "success" if is_propria else "danger",
            "tipo": tipo,
            "data_coleta_iso": data_iso,
            "data_coleta_br": data_amostragem_str,
            "motivo": motivo,
        }
        for static_k in ("praia_powerbi", "codigo_pbi", "categoria_anual", "pbp_anual_pct", "ano_qualificacao", "rh", "circuito", "latitude", "longitude"):
            if prev_pt.get(static_k) is not None:
                pt_out[static_k] = prev_pt[static_k]
        if same_date and prev_pt.get("enterococos_nmp") is not None:
            pt_out["enterococos_nmp"] = prev_pt["enterococos_nmp"]
            pt_out["enterococos_label"] = prev_pt.get("enterococos_label")
        pontos.append(pt_out)

    proprias_cnt = sum(1 for p in pontos if p["status"] == "PRÓPRIA")
    improprias_cnt = len(pontos) - proprias_cnt
    pct_proprias = round((proprias_cnt / len(pontos)) * 100)

    try:
        y, m, d = [int(x) for x in data_iso.split("-")]
        data_boletim_extenso = f"{d:02d} de {MESES_PT[m]} de {y}"
    except Exception:
        data_boletim_extenso = data_amostragem_str

    output = {
        "orgao": "Instituto Estadual do Ambiente - INEA",
        "sistema": "Portal Oficial INEA & SEIRHI — Balneabilidade das Praias",
        "norma_tecnica": "Resolução CONAMA nº 274/2000 (Enterococos ≤ 100 NMP/100 mL em 4 de 5 coletas e < 400 NMP/100 mL na última coleta)",
        "url_portal_inea": INEA_PORTAL_URL,
        "url_fonte": INEA_PORTAL_URL,
        "url_boletim_pdf": pdf_url,
        "url_seirhi": SEIRHI_URL,
        "url_powerbi": prev_data.get("url_powerbi"),
        "pagina_boletim_pdf": ostras_page_idx + 1,
        "regiao_hidrografica": prev_data.get("regiao_hidrografica") or "RH-VIII (Macaé e das Ostras)",
        "circuito": prev_data.get("circuito") or "Macaé e Rio das Ostras",
        "data_amostragem": data_amostragem_str,
        "data_coleta_iso": data_iso,
        "data_coleta_br": data_amostragem_str,
        "data_boletim": data_boletim_extenso,
        "data_boletim_curta": data_amostragem_str,
        "total_pontos": len(pontos),
        "total_proprias": proprias_cnt,
        "total_improprias": improprias_cnt,
        "percentual_proprias": pct_proprias,
        "criterio_conama": "Segundo a Resolução CONAMA nº 274/2000, um ponto é considerado próprio para banho se, em pelo menos 4 das últimas 5 campanhas, a concentração de Enterococos estiver abaixo de 100 NMP/100 mL, e se o resultado da coleta mais recente for inferior a 400 NMP/100 mL.",
        "observacao_tecnica": "Evitar o banho de mar nas primeiras horas após a ocorrência de chuvas e próximo à saída de galerias de águas pluviais ou canais de drenagem.",
        "portal_conectado": True,
        "atualizado_em": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "ultima_sincronizacao_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "ultima_sincronizacao_brt": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-3))).strftime("%d/%m/%Y %H:%M"),
        "pontos": pontos,
    }

    confirmacao_ig = prev_data.get("confirmacao_instagram_inea") or {}
    if str(confirmacao_ig.get("data_iso") or "") >= str(data_iso or ""):
        output["confirmacao_instagram_inea"] = confirmacao_ig

    out_path.write_text(json.dumps(output, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"   [SUCESSO] balneabilidade.json atualizado: {proprias_cnt}/{len(pontos)} próprias ({pct_proprias}%) • Coleta {data_amostragem_str}")
    return output


if __name__ == "__main__":
    sync_portal_balneabilidade()
