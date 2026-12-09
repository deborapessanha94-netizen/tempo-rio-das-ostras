#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Publicador das Imagens Diárias 6K (3375 x 6000 px) no Portal — 06:00 e 18:00 BRT.

Modos:
  --check-guard-only   Verificação ultraleve (apenas biblioteca padrão) para GitHub Actions;
                       evita execuções duplicadas nas janelas de backup do mesmo turno.
  --turno=auto|manha|noite
                       manha (06:00 BRT): Previsão + Alertas de HOJE.
                       noite (18:00 BRT): Previsão + Alertas de AMANHÃ.
                       auto: usa manha entre 05:00 e 17:59 BRT e noite a partir das 18:00 BRT.
  --force              Ignora a trava idempotente do slot e regera as imagens.
  --skip-guard         Não bloqueia caso o mesmo slot já exista.
"""

import json
import os
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
MANIFEST_PATH = DATA_DIR / "imagens_diarias.json"
SITE_IMG_DIR = BASE_DIR / "img" / "imagens_diarias"
SCRIPTS_DIR = Path(__file__).resolve().parent


def parse_args():
    turno = "auto"
    force = "--force" in sys.argv
    check_guard_only = "--check-guard-only" in sys.argv
    skip_guard = "--skip-guard" in sys.argv
    for arg in sys.argv[1:]:
        if arg.startswith("--turno="):
            val = arg.split("=", 1)[1].strip().lower()
            if val in ("auto", "manha", "noite"):
                turno = val
    return turno, force, check_guard_only, skip_guard


def resolve_slot(turno_arg="auto"):
    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc - timedelta(hours=3)
    if turno_arg == "manha":
        eff_turno = "manha"
    elif turno_arg == "noite":
        eff_turno = "noite"
    else:
        # 06h window & daytime -> manha (hoje); 18h window & night -> noite (amanha)
        eff_turno = "noite" if (now_brt.hour >= 18 or now_brt.hour < 5) else "manha"

    if eff_turno == "manha":
        horario_prog = "06:00"
        slot_suffix = "06h"
        target_date = now_brt.date()
        turno_titulo = "Edição Manhã (06:00) · Hoje"
        proxima_atualizacao = "Hoje às 18:00 BRT (Edição de Amanhã)"
    else:
        horario_prog = "18:00"
        slot_suffix = "18h"
        target_date = (now_brt + timedelta(days=1)).date()
        turno_titulo = "Edição Noite (18:00) · Amanhã"
        proxima_atualizacao = "Amanhã às 06:00 BRT (Edição de Hoje)"

    slot_key = f"{now_brt.date().isoformat()}_{slot_suffix}"
    return {
        "now_utc": now_utc,
        "now_brt": now_brt,
        "turno": eff_turno,
        "horario_programado": horario_prog,
        "slot_key": slot_key,
        "target_date": target_date,
        "turno_titulo": turno_titulo,
        "proxima_atualizacao": proxima_atualizacao,
    }


def write_gh_output(pairs):
    gh_out = os.environ.get("GITHUB_OUTPUT")
    if gh_out:
        with open(gh_out, "a", encoding="utf-8") as fh:
            for k, v in pairs.items():
                fh.write(f"{k}={v}\n")


def already_published_slot(slot_key):
    if not MANIFEST_PATH.exists():
        return False
    try:
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        return data.get("slot_key") == slot_key and bool(data.get("cards"))
    except Exception:
        return False


def main():
    turno_arg, force, check_guard_only, skip_guard = parse_args()
    slot = resolve_slot(turno_arg)

    if check_guard_only:
        dup = (not force) and already_published_slot(slot["slot_key"])
        if dup:
            print(f"[GUARD] Slot {slot['slot_key']} ({slot['turno_titulo']}) já publicado no site. Ignorando backup duplicado.")
        else:
            print(f"[GUARD] Liberado para gerar imagens 6K: slot={slot['slot_key']} ({slot['turno_titulo']}, alvo={slot['target_date'].isoformat()})")
        write_gh_output({"should_run": "false" if dup else "true", "slot_key": slot["slot_key"], "turno": slot["turno"]})
        return

    if (not force) and (not skip_guard) and already_published_slot(slot["slot_key"]):
        print(f"[INFO] Slot {slot['slot_key']} já publicado. Use --force para regerar.")
        return

    if str(SCRIPTS_DIR) not in sys.path:
        sys.path.insert(0, str(SCRIPTS_DIR))

    import gerar_imagens_diarias_6k as gen

    blue_tpl, white_tpl = gen.ensure_master_templates()
    stage_dir = gen.OUTPUT_DIR / "_stage_site"
    if stage_dir.exists():
        shutil.rmtree(stage_dir)
    stage_dir.mkdir(parents=True, exist_ok=True)

    boletim_meta = gen.load_data_json_prefer_local(
        "data/boletim_metadata.json",
        "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/boletim_metadata.json",
        prefer_local=True,
    )

    target_date = slot["target_date"]
    cards_manifest = []
    staged_pairs = []

    print(f"=== GERANDO IMAGENS DIÁRIAS 6K PARA O PORTAL ({slot['turno_titulo']} · alvo {target_date.isoformat()}) ===")
    diario_path, diario_meta = gen.generate_daily_forecast_card(
        blue_tpl,
        boletim_meta,
        target_date=target_date,
        out_dir=stage_dir,
        mirror_downloads=False,
        return_meta=True,
    )
    if diario_path and Path(diario_path).exists():
        staged_pairs.append(("diario_atual.png", Path(diario_path), diario_meta))

    inmet_paths, _, inmet_metas = gen.generate_inmet_alert_cards(
        white_tpl,
        skip_sent=None,
        target_date=target_date,
        out_dir=stage_dir,
        mirror_downloads=False,
        return_meta=True,
        prefer_local_fallback=True,
    )
    for idx, (p, meta) in enumerate(zip(inmet_paths, inmet_metas), 1):
        if p and Path(p).exists():
            staged_pairs.append((f"inmet_atual_{idx}.png", Path(p), meta))

    marinha_paths, _, marinha_metas = gen.generate_marinha_alert_cards(
        white_tpl,
        force_test=False,
        skip_sent=None,
        target_date=target_date,
        out_dir=stage_dir,
        mirror_downloads=False,
        return_meta=True,
        prefer_local_fallback=True,
    )
    for idx, (p, meta) in enumerate(zip(marinha_paths, marinha_metas), 1):
        if p and Path(p).exists():
            staged_pairs.append((f"marinha_atual_{idx}.png", Path(p), meta))

    SITE_IMG_DIR.mkdir(parents=True, exist_ok=True)
    for old_png in SITE_IMG_DIR.glob("*.png"):
        old_png.unlink()

    for web_name, src_path, meta in staged_pairs:
        dest_path = SITE_IMG_DIR / web_name
        shutil.copy2(src_path, dest_path)
        item = dict(meta)
        item["arquivo_rel"] = f"img/imagens_diarias/{web_name}"
        item["tamanho_bytes"] = dest_path.stat().st_size
        cards_manifest.append(item)

    now_utc = datetime.now(timezone.utc)
    now_brt = now_utc - timedelta(hours=3)
    manifest = {
        "versao": 1,
        "slot_key": slot["slot_key"],
        "turno": slot["turno"],
        "turno_titulo": slot["turno_titulo"],
        "horario_programado": slot["horario_programado"],
        "proxima_atualizacao_label": slot["proxima_atualizacao"],
        "atualizado_em_brt": now_brt.strftime("%d/%m/%Y às %H:%M BRT"),
        "atualizado_em_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "boletim_emissao": boletim_meta.get("emissao", ""),
        "data_alvo_iso": target_date.isoformat(),
        "data_alvo_br": diario_meta.get("data_br") or target_date.strftime("%d/%m/%Y"),
        "dia_semana": diario_meta.get("dia_semana") or "",
        "formato_padrao": "3375 × 6000 px (PNG 6K · 9:16)",
        "total_imagens": len(cards_manifest),
        "status_fontes": {
            "diario_gerado": any(c["categoria"] == "diario" for c in cards_manifest),
            "inmet_ativos": sum(1 for c in cards_manifest if c["categoria"] == "inmet"),
            "marinha_delta_ativos": sum(1 for c in cards_manifest if c["categoria"] == "marinha"),
        },
        "cards": cards_manifest,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"=== PUBLICADO NO PORTAL: {len(cards_manifest)} imagem(ns) 6K em {SITE_IMG_DIR} ===")
    for c in cards_manifest:
        mb = c["tamanho_bytes"] / (1024 * 1024)
        print(f"  - [{c['categoria'].upper()}] {c['arquivo_rel']} ({c['largura']}x{c['altura']}, {mb:.2f} MB) -> download={c['download_filename']}")


if __name__ == "__main__":
    main()
