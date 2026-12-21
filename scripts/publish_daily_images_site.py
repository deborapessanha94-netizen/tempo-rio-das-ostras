#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Publicador Completo das Artes Oficiais do Portal (6K Lossless) — 06:00 e 18:00 BRT.

Organiza 5 grupos persistentes no portal (data/imagens_diarias.json + img/imagens_diarias/):
  1. diario_06_18    — 06h (Hoje) e 18h (Amanhã): Previsão Diária, Alertas INMET,
                       Alertas Marinha, Acumulados 24h, Carta Sinótica (2 slides),
                       Registro de Ventos (diário — pico da rede) e Sensação Térmica 4:5
                       (condicional IC >= 32°C / nível >= 2 nos próximos 3 dias).
  2. semanal_domingo — Sincronizado com a previsão semanal do portal (regerado
                       automaticamente sempre que dias_resumo/alertas ou domingos mudam):
                       Panorama Semanal (Stories 6K) + Carrossel Técnico 3 slides 4:5.
  3. balneabilidade  — Atualizado automaticamente sempre que data/balneabilidade.json
                       receber novo boletim INEA/SEIRHI (Stories 6K + Feed 4:5).
  4. mensal_elnino   — Atualizado 1x por mês (ou na carga inicial) com ONI/NOAA CPC
                       vivo (Feed 4:5).
  5. institucionais  — Encerramento Azul 4:5, Encerramento Branco 4:5, Informativo de
                       Fontes Oficiais 4:5 (sem selo Canva) e Cartão Horizontal do Portal.

Modos:
  --check-guard-only   Verificação ultraleve (apenas biblioteca padrão) para GitHub Actions;
                       impede reexecuções duplicadas nos crons de backup do mesmo turno.
  --turno=auto|manha|noite
  --force              Ignora travas idempotentes e regera TODOS os 5 grupos.
  --skip-guard         Não bloqueia pelo guard de slot_key no grupo diário.
"""

import hashlib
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

INSTITUCIONAL_VERSION = "inst_v4_whatsapp"
SEMANAL_VERSION = "sem_v3"
DIARIO_VERSION = "dia_v6"


def _configure_stdio():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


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
    brt_mins = now_brt.hour * 60 + now_brt.minute
    if turno_arg == "manha":
        eff_turno = "manha"
    elif turno_arg == "noite":
        eff_turno = "noite"
    else:
        # Janela com antecipação de 10 min p/ absorver atrasos do agendador:
        # Manhã (06:00 BRT): 05:50..17:49 BRT | Noite (18:00 BRT · Amanhã): 17:50..05:49 BRT
        eff_turno = "noite" if (brt_mins >= 17 * 60 + 50 or brt_mins < 5 * 60 + 50) else "manha"

    if eff_turno == "manha":
        horario_prog = "06:00"
        slot_suffix = "06h"
        slot_date = now_brt.date()
        target_date = now_brt.date()
        turno_titulo = "Edição Manhã (06:00) · Hoje"
        proxima_atualizacao = "Hoje às 18:00 BRT (Edição de Amanhã)"
    else:
        horario_prog = "18:00"
        slot_suffix = "18h"
        # Se a recuperação da noite ocorrer após 00:00 (00:00..05:49 BRT), mantém a data-base do turno das 18h da véspera e alvo = hoje
        if brt_mins < 5 * 60 + 50:
            slot_date = (now_brt - timedelta(days=1)).date()
            target_date = now_brt.date()
        else:
            slot_date = now_brt.date()
            target_date = (now_brt + timedelta(days=1)).date()
        turno_titulo = "Edição Noite (18:00) · Amanhã"
        proxima_atualizacao = "Amanhã às 06:00 BRT (Edição de Hoje)"

    slot_key = f"{slot_date.isoformat()}_{slot_suffix}"
    return {
        "now_utc": now_utc,
        "now_brt": now_brt,
        "turno": eff_turno,
        "horario_programado": horario_prog,
        "slot_key": slot_key,
        "slot_date": slot_date,
        "next_day_date": slot_date + timedelta(days=1),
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


def load_local_json(rel_path):
    p = BASE_DIR / rel_path
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


def compute_balneabilidade_key(baln_data):
    num = str((baln_data or {}).get("boletim_numero") or "").strip()
    dt = str((baln_data or {}).get("data_coleta_iso") or "").strip()
    pts = [
        f"{p.get('codigo', '')}:{p.get('status', '')}"
        for p in sorted((baln_data or {}).get("pontos") or [], key=lambda x: str(x.get("codigo") or ""))
    ]
    confirmacao_ig = (baln_data or {}).get("confirmacao_instagram_inea") or {}
    confirmacao_sig = "|".join([
        str(confirmacao_ig.get("data_iso") or ""),
        str(confirmacao_ig.get("perfil") or ""),
        ",".join(confirmacao_ig.get("praias_proprias_rio_das_ostras") or []),
    ])
    digest = hashlib.sha256(("|".join(pts) + "||" + confirmacao_sig).encode("utf-8")).hexdigest()[:12]
    return f"b{num}_{dt}_{digest}"


def compute_carta_key():
    mar_local = load_local_json("data/marinha_avisos.json")
    cartas = list((mar_local or {}).get("cartas_sinoticas") or [])
    c0_arq = str((cartas[0] if cartas else {}).get("arquivo") or "")
    c0_path = BASE_DIR / str((cartas[0] if cartas else {}).get("imagem_local") or "img/marinha/carta_sinotica_1.png")
    c0_sig = ""
    if c0_path.exists():
        c0_sig = hashlib.sha256(c0_path.read_bytes()).hexdigest()[:8]
    chm_cur = ((mar_local or {}).get("cartas_sinoticas_chm") or {}).get("carta_atual") or {}
    chm_path = BASE_DIR / str(chm_cur.get("caminho_local") or "img/marinha/chm/carta_chm_atual.png")
    if chm_path.exists():
        chm_sig = hashlib.sha256(chm_path.read_bytes()).hexdigest()[:6]
        c0_sig = f"{c0_sig}_chm{chm_sig}".strip("_")

    # Inclui alertas oficiais vigentes p/ Rio das Ostras e Área Delta para regenerar automaticamente caso surja novo aviso
    inm_local = load_local_json("data/inmet_avisos.json")
    inm_ids = sorted(
        str(a.get("id") or a.get("aviso_id") or "")
        for a in (inm_local if isinstance(inm_local, list) else [])
        if isinstance(a, dict) and a.get("eh_direto_ostras") is True
    )
    mar_nums = sorted(
        str(a.get("numero") or "")
        for a in ((mar_local or {}).get("avisos_ativos") or [])
        if isinstance(a, dict) and a.get("eh_area_delta") is not False and a.get("numero")
    )
    alert_sig = hashlib.sha256(f"i:{','.join(inm_ids)}|m:{','.join(mar_nums)}".encode("utf-8")).hexdigest()[:6]
    base_k = f"{c0_arq}_{c0_sig}".strip("_")
    return f"{base_k}_{alert_sig}" if base_k else alert_sig


def compute_diario_key(slot, boletim_meta, carta_k=None, heat_data=None):
    target_iso = slot["target_date"].isoformat()
    next_iso = (slot.get("next_day_date") or (slot["now_brt"].date() + timedelta(days=1))).isoformat()
    dias = list((boletim_meta or {}).get("dias_resumo") or [])
    d_alvo = next((d for d in dias if str(d.get("data_iso") or "").startswith(target_iso)), None)
    h_ref = heat_data if heat_data is not None else load_local_json("data/heat_indices.json")
    h_next = next(
        (d for d in list((h_ref or {}).get("previsao_8dias_calor") or []) if str(d.get("data_iso") or "").startswith(next_iso)),
        None,
    )
    sig_part = ""
    snap = {}
    if isinstance(d_alvo, dict):
        pil = d_alvo.get("pilares") or {}
        snap["diario"] = {
            "iso": d_alvo.get("data_iso"),
            "sub": d_alvo.get("subtitulo"),
            "badge": d_alvo.get("badge"),
            "int": d_alvo.get("intensidade_chuva"),
            "temp": (pil.get("temp") or {}).get("val"),
            "chuva": (pil.get("chuva") or {}).get("val"),
            "vento": (pil.get("vento") or {}).get("val"),
            "inf": (d_alvo.get("informe_populacao") or [])[:6],
        }
    if isinstance(h_next, dict):
        snap["sens_amanha"] = {
            "iso": next_iso,
            "tmin": h_next.get("t_min_c"),
            "tmax": h_next.get("t_max_c"),
            "icmax": h_next.get("ic_max_c"),
            "icmin": h_next.get("ic_min_c"),
            "hpico": h_next.get("hora_pico_ic"),
            "cor": h_next.get("cor_nivel"),
        }
    acum_ref = load_local_json("data/acumulados_estacoes.json")
    best_v_sig = ("", 0)
    best_r_sig = ("", 0)
    for st_a in (acum_ref or {}).get("estacoes") or []:
        cod_a = str(st_a.get("codigo") or "")
        ve_a = max(float(st_a.get("vento_atual") or 0), float(st_a.get("vento_max_hoje") or 0))
        re_a = max(float(st_a.get("rajada_atual") or 0), float(st_a.get("rajada_max_hoje") or 0), ve_a)
        if int(round(ve_a)) > best_v_sig[1]:
            best_v_sig = (cod_a, int(round(ve_a)))
        if int(round(re_a)) > best_r_sig[1]:
            best_r_sig = (cod_a, int(round(re_a)))
    if best_v_sig[1] > 0 or best_r_sig[1] > 0:
        snap["vento_pico"] = {"v": list(best_v_sig), "r": list(best_r_sig)}
    if snap:
        sig_part = hashlib.sha256(json.dumps(snap, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:8]
    parts = [DIARIO_VERSION, slot["slot_key"]]
    if carta_k:
        parts.append(carta_k)
    if sig_part:
        parts.append(sig_part)
    return "_".join(parts)


def compute_semanal_key(slot, boletim_meta):
    dias = list((boletim_meta or {}).get("dias_resumo") or [])
    semanal_ref = slot["now_brt"].date() if slot["now_brt"].weekday() == 6 else slot["target_date"]
    start_iso = semanal_ref.isoformat()
    if not dias:
        return f"{SEMANAL_VERSION}_{start_iso}_empty"
    upcoming = [d for d in dias if str(d.get("data_iso") or "") >= start_iso]
    if len(upcoming) >= 7:
        selected = upcoming[1:7]
    else:
        selected = upcoming[:6] if len(upcoming) >= 6 else dias[:6]

    prev_map = {
        str(p.get("data_iso") or ""): p
        for p in ((boletim_meta or {}).get("analise_precipitacao_multifonte") or {}).get("previsto_por_dia") or []
        if isinstance(p, dict) and p.get("data_iso")
    }
    snap = []
    for d in selected:
        iso = str(d.get("data_iso") or "")
        pil = d.get("pilares") or {}
        pv = prev_map.get(iso) or {}
        snap.append(
            {
                "iso": iso,
                "sub": d.get("subtitulo"),
                "badge": d.get("badge"),
                "int": d.get("intensidade_chuva"),
                "aid": d.get("alerta_inmet_id"),
                "temp": (pil.get("temp") or {}).get("val"),
                "chuva": (pil.get("chuva") or {}).get("val"),
                "vento": (pil.get("vento") or {}).get("val"),
                "inf": (d.get("informe_populacao") or [])[:2],
                "pmm": pv.get("chuva_media_modelos_mm"),
                "pprob": pv.get("chuva_prob_pct"),
            }
        )
    raw_sig = json.dumps(
        {"days": snap, "sinopse": str((boletim_meta or {}).get("sinopse_geral") or "")[:400]},
        ensure_ascii=False,
        sort_keys=True,
    )
    digest = hashlib.sha256(raw_sig.encode("utf-8")).hexdigest()[:12]
    return f"{SEMANAL_VERSION}_{start_iso}_{digest}"


def compute_notas_key(notas_data):
    dest = (notas_data or {}).get("destaque_editorial_vigente") or (notas_data or {}).get("nota_destaque_vigente") or {}
    if not dest or not dest.get("vigente") or dest.get("relevancia_ro") not in ("rj_direto", "sudeste"):
        return "nt_v1_none"
    tipo_tag = "info_" if dest.get("tipo_editorial") == "informativo" else ""
    dedup_tag = "_dedup" if (dest.get("deduplicacao") or {}).get("ativo") else ""
    return f"nt_v2_{tipo_tag}{dest.get('id', 'x')}_{str(dest.get('publicado_em_utc') or '')[:10]}{dedup_tag}"


def compute_elnino_key(now_brt, notas_data):
    painel = (notas_data or {}).get("painel_enos") or {}
    nid = str(painel.get("fonte_nota_id") or "noaa")
    return f"enos_v2_{now_brt.strftime('%Y-%m')}_{nid}"


def compute_destaques_mes_key(now_brt, notas_data):
    first_cur = now_brt.replace(day=1)
    last_closed = (first_cur - timedelta(days=1)).strftime("%Y-%m")
    nm = (notas_data or {}).get("destaque_mensal_inmet") or {}
    nid = str(nm.get("id") or "local")
    return f"dmes_v1_{last_closed}_{nid}"


_SEASON_EVENTS_LIGHT_BRT = {
    2026: [
        ("outono", 3, 20),
        ("inverno", 6, 21),
        ("primavera", 9, 22),
        ("verao", 12, 21),
    ],
    2027: [
        ("outono", 3, 20),
        ("inverno", 6, 21),
        ("primavera", 9, 23),
        ("verao", 12, 21),
    ],
    2028: [
        ("outono", 3, 20),
        ("inverno", 6, 20),
        ("primavera", 9, 22),
        ("verao", 12, 21),
    ],
}


def compute_estacao_key(now_brt, days_before=2, days_after=10):
    """Calcula a chave da janela de mudança de estação em stdlib puro (sem importar matplotlib/card_generators_6k)."""
    today = now_brt.date() if hasattr(now_brt, "date") else now_brt
    candidates = []
    for yr in (today.year - 1, today.year, today.year + 1):
        evs = _SEASON_EVENTS_LIGHT_BRT.get(yr) or [
            ("outono", 3, 20),
            ("inverno", 6, 21),
            ("primavera", 9, 22),
            ("verao", 12, 21),
        ]
        for slug, mo, dy in evs:
            ev_date = datetime(yr, mo, dy).date()
            delta = (today - ev_date).days
            if -days_before <= delta <= days_after:
                candidates.append((abs(delta), slug, yr))
    if not candidates:
        return "est_v1_none"
    candidates.sort(key=lambda item: item[0])
    _, slug, yr = candidates[0]
    return f"est_v1_{slug}_{yr}"


def compute_group_needs(old_manifest, slot, baln_data, boletim_data=None, force=False, skip_guard=False):
    old_keys = (old_manifest or {}).get("grupos_chaves") or {}
    old_cards = list((old_manifest or {}).get("cards") or [])
    now_brt = slot["now_brt"]

    def group_files_ok(grupo_name):
        g_cards = [c for c in old_cards if c.get("grupo") == grupo_name]
        if not g_cards:
            return False
        return all((BASE_DIR / c["arquivo_rel"]).exists() for c in g_cards if c.get("arquivo_rel"))

    boletim_ref = boletim_data if boletim_data is not None else load_local_json("data/boletim_metadata.json")
    carta_k = compute_carta_key()
    diario_key = compute_diario_key(slot, boletim_ref, carta_k)
    semanal_target_key = compute_semanal_key(slot, boletim_ref)
    notas_local = load_local_json("data/inmet_notas_tecnicas.json")
    baln_key = compute_balneabilidade_key(baln_data)
    notas_key = compute_notas_key(notas_local)
    mensal_key = compute_elnino_key(now_brt, notas_local)
    estacao_key = compute_estacao_key(now_brt)
    dmes_key = compute_destaques_mes_key(now_brt, notas_local)
    inst_key = INSTITUCIONAL_VERSION

    need_diario = (
        force
        or skip_guard
        or old_manifest.get("slot_key") != slot["slot_key"]
        or old_keys.get("diario_06_18") != diario_key
        or not group_files_ok("diario_06_18")
    )
    need_semanal = (
        force
        or old_keys.get("semanal_domingo") != semanal_target_key
        or not group_files_ok("semanal_domingo")
    )
    need_baln = (
        force
        or old_keys.get("balneabilidade") != baln_key
        or not group_files_ok("balneabilidade")
    )
    need_estacao = (
        force
        or old_keys.get("mudanca_estacao") != estacao_key
        or (estacao_key != "est_v1_none" and not group_files_ok("mudanca_estacao"))
    )
    need_notas = (
        force
        or old_keys.get("notas_tecnicas_inmet") != notas_key
        or (notas_key != "nt_v1_none" and not group_files_ok("notas_tecnicas_inmet"))
    )
    need_mensal = (
        force
        or old_keys.get("mensal_elnino") != mensal_key
        or not group_files_ok("mensal_elnino")
    )
    need_dmes = (
        force
        or old_keys.get("destaques_mensais") != dmes_key
        or not group_files_ok("destaques_mensais")
    )
    need_inst = (
        force
        or old_keys.get("institucionais") != inst_key
        or not group_files_ok("institucionais")
    )

    return {
        "keys": {
            "diario_06_18": diario_key,
            "semanal_domingo": semanal_target_key,
            "balneabilidade": baln_key,
            "mudanca_estacao": estacao_key,
            "notas_tecnicas_inmet": notas_key,
            "mensal_elnino": mensal_key,
            "destaques_mensais": dmes_key,
            "institucionais": inst_key,
        },
        "needs": {
            "diario_06_18": need_diario,
            "semanal_domingo": need_semanal,
            "balneabilidade": need_baln,
            "mudanca_estacao": need_estacao,
            "notas_tecnicas_inmet": need_notas,
            "mensal_elnino": need_mensal,
            "destaques_mensais": need_dmes,
            "institucionais": need_inst,
        },
    }


def _norm_card_meta(meta, web_name, grupo_default, formato_default="story"):
    item = dict(meta)
    item.setdefault("grupo", grupo_default)
    item.setdefault("formato", formato_default)
    item["arquivo_rel"] = f"img/imagens_diarias/{web_name}"
    return item


def main():
    _configure_stdio()
    turno_arg, force, check_guard_only, skip_guard = parse_args()
    slot = resolve_slot(turno_arg)

    old_manifest = load_local_json("data/imagens_diarias.json")
    baln_local = load_local_json("data/balneabilidade.json")
    boletim_local = load_local_json("data/boletim_metadata.json")
    plan = compute_group_needs(old_manifest, slot, baln_local, boletim_data=boletim_local, force=force, skip_guard=skip_guard)
    needs = plan["needs"]
    any_needed = any(needs.values())

    if check_guard_only:
        pending = [k for k, v in needs.items() if v]
        if not any_needed:
            print(f"[GUARD] Slot {slot['slot_key']} ({slot['turno_titulo']}) e todos os grupos já estão atualizados. Ignorando backup duplicado.")
        else:
            print(f"[GUARD] Liberado para atualizar grupos={pending} · slot={slot['slot_key']} ({slot['turno_titulo']}, alvo={slot['target_date'].isoformat()})")
        write_gh_output({"should_run": "true" if any_needed else "false", "slot_key": slot["slot_key"], "turno": slot["turno"]})
        return

    if not any_needed:
        print(f"[INFO] Slot {slot['slot_key']} e todos os grupos já publicados. Use --force para regerar.")
        return

    if str(SCRIPTS_DIR) not in sys.path:
        sys.path.insert(0, str(SCRIPTS_DIR))

    import gerar_imagens_diarias_6k as gen
    import card_generators_6k as cg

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
    marinha_data = gen.load_data_json_prefer_local(
        "data/marinha_avisos.json",
        "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/marinha_avisos.json",
        prefer_local=True,
    )
    try:
        import marinha_service as ms
        fresh_cartas, fresh_resumo = ms.fetch_and_analyze_cartas_sinoticas(slot["now_utc"])
        existing_emit = str((((marinha_data or {}).get("cartas_sinoticas") or [{}])[0]).get("emitida_em_utc") or "")
        fresh_emit = str((fresh_cartas[0].get("emitida_em_utc") or "")) if fresh_cartas else ""
        if fresh_cartas and (fresh_cartas[0].get("imagem_local") or "").endswith("carta_sinotica_1.png") and (fresh_emit >= existing_emit):
            marinha_data = dict(marinha_data or {})
            marinha_data["cartas_sinoticas"] = fresh_cartas
            marinha_data["cartas_sinoticas_resumo"] = fresh_resumo
            (DATA_DIR / "marinha_avisos.json").write_text(
                json.dumps(marinha_data, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            carta_k_new = compute_carta_key()
            if carta_k_new:
                plan["keys"]["diario_06_18"] = compute_diario_key(slot, boletim_meta, carta_k_new)
                if (old_manifest or {}).get("grupos_chaves", {}).get("diario_06_18") != plan["keys"]["diario_06_18"]:
                    needs["diario_06_18"] = True
    except Exception as exc_cs:
        print(f"[AVISO] Sincronia local de Carta Sinótica: {exc_cs}")
    orla_data = gen.load_data_json_prefer_local(
        "data/orla_condicoes.json",
        "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/orla_condicoes.json",
        prefer_local=True,
    )
    acumulados_data = gen.load_data_json_prefer_local(
        "data/acumulados_estacoes.json",
        "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/acumulados_estacoes.json",
        prefer_local=True,
    )
    wind_rose_data = gen.load_data_json_prefer_local(
        "data/wind_rose.json",
        "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/wind_rose.json",
        prefer_local=True,
    )
    heat_data = gen.load_data_json_prefer_local(
        "data/heat_indices.json",
        "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/heat_indices.json",
        prefer_local=True,
    )
    baln_data = gen.load_data_json_prefer_local(
        "data/balneabilidade.json",
        "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/data/balneabilidade.json",
        prefer_local=True,
    ) or baln_local

    # Recalcula chaves caso prefer_local tenha trazido cópia atualizada
    plan["keys"]["balneabilidade"] = compute_balneabilidade_key(baln_data)
    plan["keys"]["diario_06_18"] = compute_diario_key(slot, boletim_meta, compute_carta_key())
    if (old_manifest or {}).get("grupos_chaves", {}).get("diario_06_18") != plan["keys"]["diario_06_18"]:
        needs["diario_06_18"] = True
    plan["keys"]["semanal_domingo"] = compute_semanal_key(slot, boletim_meta)
    if (old_manifest or {}).get("grupos_chaves", {}).get("semanal_domingo") != plan["keys"]["semanal_domingo"]:
        needs["semanal_domingo"] = True

    target_date = slot["target_date"]
    now_brt = slot["now_brt"]
    old_by_group = {}
    for c in (old_manifest or {}).get("cards") or []:
        g = c.get("grupo") or "diario_06_18"
        old_by_group.setdefault(g, []).append(c)

    staged_copies = []  # (web_name, src_path)
    cards_by_group = {}

    print(f"=== PUBLICANDO ARTES 6K DO PORTAL ({slot['turno_titulo']} · alvo {target_date.isoformat()}) ===")
    print(f"    Grupos a gerar agora: {[k for k, v in needs.items() if v]}")

    # --------------------------------------------------------------------------
    # GRUPO 1: DIÁRIAS 06H / 18H (+ CONDICIONAIS & CARTA SINÓTICA)
    # --------------------------------------------------------------------------
    diario_meta = {}
    if needs["diario_06_18"]:
        g1 = []
        # 1A. Previsão Diária 6K (Azul)
        d_path, d_meta = gen.generate_daily_forecast_card(
            blue_tpl,
            boletim_meta,
            target_date=target_date,
            out_dir=stage_dir,
            mirror_downloads=False,
            return_meta=True,
        )
        if d_path and Path(d_path).exists():
            diario_meta = dict(d_meta)
            staged_copies.append(("diario_atual.png", Path(d_path)))
            g1.append(_norm_card_meta(d_meta, "diario_atual.png", "diario_06_18", "story"))

        # 1B. Alertas INMET 6K (Branco)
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
                wn = f"inmet_atual_{idx}.png"
                staged_copies.append((wn, Path(p)))
                g1.append(_norm_card_meta(meta, wn, "diario_06_18", "story"))

        # 1C. Alertas MARINHA 6K (Branco)
        mar_paths, _, mar_metas = gen.generate_marinha_alert_cards(
            white_tpl,
            force_test=False,
            skip_sent=None,
            target_date=target_date,
            out_dir=stage_dir,
            mirror_downloads=False,
            return_meta=True,
            prefer_local_fallback=True,
        )
        for idx, (p, meta) in enumerate(zip(mar_paths, mar_metas), 1):
            if p and Path(p).exists():
                wn = f"marinha_atual_{idx}.png"
                staged_copies.append((wn, Path(p)))
                g1.append(_norm_card_meta(meta, wn, "diario_06_18", "story"))

        # 1D. Temperatura & Sensação Térmica do Dia Seguinte (Story 6K Branco — sempre gerado nos turnos 06h e 18h)
        next_day_date = slot.get("next_day_date") or (now_brt.date() + timedelta(days=1))
        p_sens_am, m_sens_am = cg.generate_sensacao_termica_amanha_card(
            white_tpl, heat_data, boletim_meta, next_day_date, stage_dir
        )
        if p_sens_am and Path(p_sens_am).exists():
            wn = Path(p_sens_am).name
            staged_copies.append((wn, Path(p_sens_am)))
            g1.append(_norm_card_meta(m_sens_am, wn, "diario_06_18", "story"))

        # 1D-bis. Atenção - Sensação Térmica 3 Dias (Post 4:5 Branco — condicional IC >= 32°C / NC >= 2)
        p_calor, m_calor = cg.generate_sensacao_termica_post(white_tpl, heat_data, target_date, stage_dir)
        if p_calor and Path(p_calor).exists():
            wn = Path(p_calor).name
            staged_copies.append((wn, Path(p_calor)))
            g1.append(_norm_card_meta(m_calor, wn, "diario_06_18", "post"))

        # 1E. Registro de Ventos do Dia (Stories 6K Azul — sempre exibe o maior pico da rede)
        p_vento, m_vento = cg.generate_vento_forte_card(blue_tpl, acumulados_data, wind_rose_data, stage_dir, min_threshold_kmh=0.0)
        if p_vento and Path(p_vento).exists():
            wn = Path(p_vento).name
            staged_copies.append((wn, Path(p_vento)))
            g1.append(_norm_card_meta(m_vento, wn, "diario_06_18", "story"))

        # 1F. Acumulados de Chuva 24h (Stories 6K Azul)
        p_acum, m_acum = cg.generate_acumulados_24h_card(blue_tpl, acumulados_data, stage_dir)
        if p_acum and Path(p_acum).exists():
            wn = Path(p_acum).name
            staged_copies.append((wn, Path(p_acum)))
            g1.append(_norm_card_meta(m_acum, wn, "diario_06_18", "story"))

        # 1G. Carta Sinótica CHM (2 slides Stories 6K Branco)
        cs_paths, cs_metas = cg.generate_carta_sinotica_cards(white_tpl, marinha_data, boletim_meta, orla_data, stage_dir)
        for p, meta in zip(cs_paths, cs_metas):
            if p and Path(p).exists():
                wn = Path(p).name
                staged_copies.append((wn, Path(p)))
                g1.append(_norm_card_meta(meta, wn, "diario_06_18", "story"))

        cards_by_group["diario_06_18"] = g1
    else:
        cards_by_group["diario_06_18"] = old_by_group.get("diario_06_18", [])
        for c in cards_by_group["diario_06_18"]:
            if c.get("categoria") == "diario":
                diario_meta = c
                break

    # --------------------------------------------------------------------------
    # GRUPO 2: DOMINGO — PANORAMA SEMANAL + CARROSSEL TÉCNICO 3 SLIDES
    # --------------------------------------------------------------------------
    if needs["semanal_domingo"]:
        g2 = []
        semanal_ref = now_brt.date() if now_brt.weekday() == 6 else target_date
        p_sem, m_sem = cg.generate_semanal_story(blue_tpl, boletim_meta, semanal_ref, stage_dir)
        if p_sem and Path(p_sem).exists():
            wn = Path(p_sem).name
            staged_copies.append((wn, Path(p_sem)))
            g2.append(_norm_card_meta(m_sem, wn, "semanal_domingo", "story"))

        tec_paths, tec_metas = cg.generate_tecnico_carousel_posts(blue_tpl, boletim_meta, semanal_ref, stage_dir)
        for p, meta in zip(tec_paths, tec_metas):
            if p and Path(p).exists():
                wn = Path(p).name
                staged_copies.append((wn, Path(p)))
                g2.append(_norm_card_meta(meta, wn, "semanal_domingo", "post"))
        cards_by_group["semanal_domingo"] = g2
    else:
        cards_by_group["semanal_domingo"] = old_by_group.get("semanal_domingo", [])

    # --------------------------------------------------------------------------
    # GRUPO 3: BALNEABILIDADE INEA/SEIRHI (STORIES + FEED 4:5)
    # --------------------------------------------------------------------------
    if needs["balneabilidade"]:
        g3 = []
        b_paths, b_metas = cg.generate_balneabilidade_cards(white_tpl, baln_data, stage_dir)
        for p, meta in zip(b_paths, b_metas):
            if p and Path(p).exists():
                wn = Path(p).name
                staged_copies.append((wn, Path(p)))
                g3.append(_norm_card_meta(meta, wn, "balneabilidade", meta.get("formato", "story")))
        cards_by_group["balneabilidade"] = g3
    else:
        cards_by_group["balneabilidade"] = old_by_group.get("balneabilidade", [])

    notas_data = load_local_json("data/inmet_notas_tecnicas.json")
    historico_data = load_local_json("data/historico_estacoes.json")
    jundia_data = load_local_json("data/inea_jundia_10d.json")

    # --------------------------------------------------------------------------
    # GRUPO 3B: MUDANÇA DE ESTAÇÃO (POST 4:5 + STORY 9:16 BRANCO — AUTOMÁTICO)
    # --------------------------------------------------------------------------
    if needs["mudanca_estacao"]:
        g_est = []
        est_paths, est_metas = cg.generate_mudanca_estacao_cards(white_tpl, now_brt, notas_data, stage_dir)
        for p_est, m_est in zip(est_paths, est_metas):
            if p_est and Path(p_est).exists():
                wn = Path(p_est).name
                staged_copies.append((wn, Path(p_est)))
                g_est.append(_norm_card_meta(m_est, wn, "mudanca_estacao", m_est.get("formato", "post")))
        cards_by_group["mudanca_estacao"] = g_est
    else:
        cards_by_group["mudanca_estacao"] = old_by_group.get("mudanca_estacao", [])

    # --------------------------------------------------------------------------
    # GRUPO 4A: NOTA TÉCNICA INMET EM DESTAQUE (POST 4:5 + STORY 9:16 AZUL)
    # --------------------------------------------------------------------------
    if needs["notas_tecnicas_inmet"]:
        g_nt = []
        nt_paths, nt_metas = cg.generate_nota_tecnica_cards(blue_tpl, notas_data, stage_dir)
        for p_nt, m_nt in zip(nt_paths, nt_metas):
            if p_nt and Path(p_nt).exists():
                wn = Path(p_nt).name
                staged_copies.append((wn, Path(p_nt)))
                g_nt.append(_norm_card_meta(m_nt, wn, "notas_tecnicas_inmet", m_nt.get("formato", "post")))
        cards_by_group["notas_tecnicas_inmet"] = g_nt
    else:
        cards_by_group["notas_tecnicas_inmet"] = old_by_group.get("notas_tecnicas_inmet", [])

    # --------------------------------------------------------------------------
    # GRUPO 4B: PAINEL EL NIÑO / LA NIÑA (POST 4:5 + STORY 9:16 AZUL)
    # --------------------------------------------------------------------------
    if needs["mensal_elnino"]:
        g4 = []
        en_paths, en_metas = cg.generate_el_nino_cards(blue_tpl, now_brt, stage_dir, notas_data=notas_data)
        for p_en, m_en in zip(en_paths, en_metas):
            if p_en and Path(p_en).exists():
                wn = Path(p_en).name
                staged_copies.append((wn, Path(p_en)))
                g4.append(_norm_card_meta(m_en, wn, "mensal_elnino", m_en.get("formato", "post")))
        cards_by_group["mensal_elnino"] = g4
    else:
        cards_by_group["mensal_elnino"] = old_by_group.get("mensal_elnino", [])

    # --------------------------------------------------------------------------
    # GRUPO 4C: DESTAQUES METEOROLÓGICOS DO MÊS (POST 4:5 + STORY 9:16 BRANCO)
    # --------------------------------------------------------------------------
    if needs["destaques_mensais"]:
        g_dm = []
        dm_paths, dm_metas = cg.generate_destaques_mes_cards(white_tpl, now_brt, historico_data, notas_data, jundia_data, stage_dir)
        for p_dm, m_dm in zip(dm_paths, dm_metas):
            if p_dm and Path(p_dm).exists():
                wn = Path(p_dm).name
                staged_copies.append((wn, Path(p_dm)))
                g_dm.append(_norm_card_meta(m_dm, wn, "destaques_mensais", m_dm.get("formato", "post")))
        cards_by_group["destaques_mensais"] = g_dm
    else:
        cards_by_group["destaques_mensais"] = old_by_group.get("destaques_mensais", [])

    # --------------------------------------------------------------------------
    # GRUPO 5: INSTITUCIONAIS & ENCERRAMENTOS
    # --------------------------------------------------------------------------
    if needs["institucionais"]:
        g5 = []
        inst_paths, inst_metas = cg.generate_institutional_cards(blue_tpl, white_tpl, stage_dir)
        for p, meta in zip(inst_paths, inst_metas):
            if p and Path(p).exists():
                wn = Path(p).name
                staged_copies.append((wn, Path(p)))
                g5.append(_norm_card_meta(meta, wn, "institucionais", meta.get("formato", "post")))
        cards_by_group["institucionais"] = g5
    else:
        cards_by_group["institucionais"] = old_by_group.get("institucionais", [])

    # --------------------------------------------------------------------------
    # SINCRONIZAÇÃO SEGURA EM img/imagens_diarias/ (mantém persistentes + limpa inativos)
    # --------------------------------------------------------------------------
    SITE_IMG_DIR.mkdir(parents=True, exist_ok=True)
    SITE_THUMBS_DIR = SITE_IMG_DIR / "thumbs"
    SITE_THUMBS_DIR.mkdir(parents=True, exist_ok=True)
    for web_name, src_path in staged_copies:
        shutil.copy2(src_path, SITE_IMG_DIR / web_name)

    def _ensure_webp_thumb(png_path: Path):
        thumb_name = f"{png_path.stem}.webp"
        thumb_path = SITE_THUMBS_DIR / thumb_name
        try:
            need_gen = (
                not thumb_path.exists()
                or thumb_path.stat().st_mtime < png_path.stat().st_mtime
                or thumb_path.stat().st_size > 290 * 1024
            )
            if need_gen:
                from PIL import Image as _PilImage
                with _PilImage.open(png_path) as im:
                    rgb = im.convert("RGB")
                    max_w = 880
                    if rgb.width > max_w:
                        new_h = max(1, int(round(rgb.height * (max_w / float(rgb.width)))))
                        rgb = rgb.resize((max_w, new_h), _PilImage.Resampling.LANCZOS)
                    for q in (80, 70, 60, 48):
                        rgb.save(thumb_path, format="WEBP", quality=q, method=6)
                        if thumb_path.stat().st_size <= 260 * 1024:
                            break
            return f"img/imagens_diarias/thumbs/{thumb_name}", thumb_path.stat().st_size
        except Exception as _te:
            print(f"[AVISO] Falha ao gerar thumb WebP de {png_path.name}: {_te}")
            return None, None

    ordered_groups = ["diario_06_18", "semanal_domingo", "balneabilidade", "mudanca_estacao", "notas_tecnicas_inmet", "mensal_elnino", "destaques_mensais", "institucionais"]
    cards_manifest = []
    active_web_names = set()
    active_thumb_names = set()
    for gname in ordered_groups:
        for item in cards_by_group.get(gname, []):
            rel = item.get("arquivo_rel") or ""
            dest_path = BASE_DIR / rel
            if dest_path.exists():
                c_out = dict(item)
                c_out["tamanho_bytes"] = dest_path.stat().st_size
                thumb_rel, thumb_bytes = _ensure_webp_thumb(dest_path)
                if thumb_rel:
                    c_out["thumb_rel"] = thumb_rel
                    if thumb_bytes is not None:
                        c_out["thumb_bytes"] = thumb_bytes
                    active_thumb_names.add(Path(thumb_rel).name)
                cards_manifest.append(c_out)
                active_web_names.add(dest_path.name)

    for existing_png in SITE_IMG_DIR.glob("*.png"):
        if existing_png.name not in active_web_names:
            existing_png.unlink()
    for existing_webp in SITE_THUMBS_DIR.glob("*.webp"):
        if existing_webp.name not in active_thumb_names:
            existing_webp.unlink()

    now_utc = datetime.now(timezone.utc)
    now_brt_done = now_utc - timedelta(hours=3)
    baln_num = str(baln_data.get("boletim_numero") or "").strip()
    baln_dt = str(baln_data.get("data_boletim_curta") or "").strip()
    baln_label = f"Boletim nº {baln_num} · {baln_dt}".strip(" ·") if (baln_num or baln_dt) else ""

    manifest = {
        "versao": 2,
        "slot_key": slot["slot_key"],
        "turno": slot["turno"],
        "turno_titulo": slot["turno_titulo"],
        "horario_programado": slot["horario_programado"],
        "proxima_atualizacao_label": slot["proxima_atualizacao"],
        "atualizado_em_brt": now_brt_done.strftime("%d/%m/%Y às %H:%M BRT"),
        "atualizado_em_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "boletim_emissao": boletim_meta.get("emissao", ""),
        "data_alvo_iso": target_date.isoformat(),
        "data_alvo_br": diario_meta.get("data_br") or target_date.strftime("%d/%m/%Y"),
        "dia_semana": diario_meta.get("dia_semana") or "",
        "formato_padrao": "Stories 6K (3375×6000 · 9:16) · Posts 4:5 (3375×4219) · Cartão Horizontal",
        "total_imagens": len(cards_manifest),
        "grupos_chaves": plan["keys"],
        "status_fontes": {
            "diario_gerado": any(c.get("categoria") == "diario" for c in cards_manifest),
            "inmet_ativos": sum(1 for c in cards_manifest if c.get("categoria") == "inmet"),
            "marinha_delta_ativos": sum(1 for c in cards_manifest if c.get("categoria") == "marinha"),
            "carta_sinotica_gerada": any(c.get("categoria") == "carta_sinotica" for c in cards_manifest),
            "acumulados_gerado": any(c.get("categoria") == "acumulados" for c in cards_manifest),
            "vento_forte_ativo": any(c.get("categoria") == "vento" for c in cards_manifest),
            "sensacao_termica_alerta": any(c.get("categoria") == "calor" for c in cards_manifest),
            "semanal_gerado": any(c.get("grupo") == "semanal_domingo" for c in cards_manifest),
            "balneabilidade_boletim": baln_label,
            "carta_sinotica_ref": next((c.get("titulo", "") for c in cards_manifest if c.get("id") == "carta_sinotica_01"), ""),
            "carta_sinotica_fonte": str(((marinha_data.get("cartas_sinoticas") or [{}])[0]).get("fonte") or "INMET"),
            "carta_sinotica_bloqueada_cf": bool((marinha_data.get("cartas_sinoticas_resumo") or {}).get("portal_bloqueado_cloudflare")),
            "carta_sinotica_desatualizada": bool((marinha_data.get("cartas_sinoticas_resumo") or {}).get("desatualizada")),
            "carta_sinotica_emitida_utc": (marinha_data.get("cartas_sinoticas_resumo") or {}).get("carta_atual_emitida_utc") or ((marinha_data.get("cartas_sinoticas") or [{}])[0].get("emitida_em_utc") or ""),
        },
        "cards": cards_manifest,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"=== PUBLICADO NO PORTAL: {len(cards_manifest)} arte(s) em {SITE_IMG_DIR} ===")
    for c in cards_manifest:
        mb = c["tamanho_bytes"] / (1024 * 1024)
        print(f"  - [{c.get('grupo')}/{c.get('categoria')}] {c['arquivo_rel']} ({c['largura']}x{c['altura']}, {mb:.2f} MB) -> {c['download_filename']}")


if __name__ == "__main__":
    main()
