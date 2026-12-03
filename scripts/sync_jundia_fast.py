#!/usr/bin/env python3
"""
Sincronização rápida e dedicada da telemetria fluvial em tempo real do Rio Jundiá (INEA 2241036).
Executa em poucos segundos no fluxo rápido (5 min) sem esperar o pipeline pesado de estações/PDFs,
mantendo acumulados_estacoes.json, inea_cheias.json, inea_macae_ostras.json,
inea_jundia_10d.json e boletim_metadata.json sempre sincronizados com a leitura oficial mais recente.
"""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
import time

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
BRT = timezone(timedelta(hours=-3))

sys.path.insert(0, str(BASE_DIR))

try:
    from scripts.jundia_telemetry import (
        fetch_jundia_realtime,
        patch_metadata_with_jundia,
        _parse_br_datetime,
    )
    from scripts.sync_data import sync_inea_cheias
except ImportError:
    from jundia_telemetry import (
        fetch_jundia_realtime,
        patch_metadata_with_jundia,
        _parse_br_datetime,
    )
    from sync_data import sync_inea_cheias


def _build_inea_station_entry(base_entry, j_live):
    entry = dict(base_entry) if isinstance(base_entry, dict) else {
        "codigo": "INEA 2241036",
        "nome": "INEA Rio Jundiá (Cantagalo / Rio das Ostras) - 2241036",
        "nome_curto": "Rio Jundiá (Cantagalo)",
        "bairro": "Cantagalo / Sede Municipal",
        "rede": "INEA Alerta de Cheias",
        "categoria": "inea",
        "tipo": "hidrologica",
        "tipo_label": "Nível do Rio (Telemetria Fluvial)",
        "cota_transbordo": "2.84 m",
        "cota_atencao": "1.99 m",
        "cota_alerta": "2.27 m",
        "online": True,
    }
    entry["url"] = "https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html"
    entry["url_portal"] = "https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php"
    entry["nivel_rio"] = f"{j_live['nivel_dot']} m"
    entry["cota_transbordo"] = "2.84 m"
    entry["cota_atencao"] = "1.99 m"
    entry["cota_alerta"] = "2.27 m"
    entry["alerta_maximo_pct"] = float(j_live["pct_calha"])
    entry["status_rio"] = j_live["status_upper"]
    entry["tendencia_rio"] = j_live["tendencia"]
    entry["ultima_leitura"] = j_live["ultima_leitura"]
    entry["online"] = True
    entry["chuva_hoje"] = j_live.get("chuva_hoje", entry.get("chuva_hoje", 0.0))
    entry["inicio_chuva_hoje"] = j_live.get("inicio_chuva_hoje")
    entry["chuva_pluvio_1h"] = j_live.get("chuva_1h", 0.0)
    entry["chuva_pluvio_4h"] = j_live.get("chuva_4h", 0.0)
    entry["chuva_pluvio_24h"] = j_live.get("chuva_24h", 0.0)
    entry["chuva_pluvio_96h"] = j_live.get("chuva_96h", 0.0)
    entry["chuva_pluvio_30d"] = j_live.get("chuva_30d", 0.0)
    if j_live.get("historico_recente"):
        entry["historico_recente"] = j_live["historico_recente"]
    return entry


def sync_jundia_everywhere():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    j_live = fetch_jundia_realtime(DATA_DIR, save_10d=True)
    if not j_live:
        print("[Jundia Fast] Nenhuma leitura disponivel")
        return False

    new_dt = _parse_br_datetime(j_live.get("ultima_leitura"))
    now_brt_str = datetime.now(BRT).strftime("%Y-%m-%d %H:%M:%S")
    now_brt_short = datetime.now(BRT).strftime("%d/%m/%Y %H:%M")

    # 1. Atualiza data/acumulados_estacoes.json mantendo PWS e CEMADEN intactas
    acc_path = DATA_DIR / "acumulados_estacoes.json"
    if acc_path.exists():
        try:
            acc = json.loads(acc_path.read_text(encoding="utf-8"))
            if isinstance(acc, dict):
                old_rj = acc.get("estacao_rio_jundia") or {}
                old_dt = _parse_br_datetime(old_rj.get("ultima_leitura"))
                if new_dt is None or old_dt is None or new_dt >= old_dt or old_rj.get("nivel_rio") != f"{j_live['nivel_dot']} m":
                    updated_entry = _build_inea_station_entry(old_rj, j_live)
                    acc["estacao_rio_jundia"] = updated_entry
                    acc["atualizacao"] = now_brt_str
                    if isinstance(acc.get("resumo"), dict):
                        acc["resumo"]["rio_jundia_cota"] = updated_entry["nivel_rio"]
                        acc["resumo"]["rio_jundia_status"] = updated_entry["status_rio"]
                        acc["resumo"]["rio_jundia_pct"] = updated_entry["alerta_maximo_pct"]
                        acc["resumo"]["rio_jundia_tendencia"] = updated_entry["tendencia_rio"]
                    if isinstance(acc.get("estacoes"), list):
                        new_sts = []
                        replaced = False
                        for st in acc["estacoes"]:
                            if isinstance(st, dict) and st.get("categoria") == "inea":
                                st_upd = dict(updated_entry)
                                st_upd["ranking"] = None
                                st_upd["tipo"] = "hidrologica"
                                st_upd["tipo_label"] = "Nível do Rio"
                                new_sts.append(st_upd)
                                replaced = True
                            else:
                                new_sts.append(st)
                        if not replaced:
                            st_upd = dict(updated_entry)
                            st_upd["ranking"] = None
                            new_sts.append(st_upd)
                        acc["estacoes"] = new_sts
                    acc_path.write_text(json.dumps(acc, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as e:
            print(f"[Jundia Fast] Aviso acumulados_estacoes.json: {e}")

    # 2. Atualiza data/inea_cheias.json
    try:
        sync_inea_cheias()
    except Exception as e:
        print(f"[Jundia Fast] Aviso inea_cheias.json: {e}")

    # 3. Atualiza entrada Rio Jundia em data/inea_macae_ostras.json
    mo_path = DATA_DIR / "inea_macae_ostras.json"
    if mo_path.exists():
        try:
            mo = json.loads(mo_path.read_text(encoding="utf-8"))
            if isinstance(mo, dict):
                badge = (
                    "danger"
                    if j_live["nivel_float"] >= 2.84
                    else ("warning" if j_live["nivel_float"] >= 1.99 else "success")
                )
                patch_row = {
                    "municipio": "Rio das Ostras",
                    "curso_agua": "rio Jundiá",
                    "estacao": "Jundiá",
                    "tendencia": j_live["tendencia"],
                    "leitura": j_live["ultima_leitura"],
                    "status_bruto": j_live["status_upper"],
                    "status": j_live["status_upper"],
                    "cor_badge": badge,
                    "fora_limite_seguranca": bool(j_live["nivel_float"] >= 1.99),
                    "nivel_atual_m": j_live["nivel_dot"],
                    "nivel_15min_m": j_live["nivel_dot"],
                    "chuva_24h_mm": f"{j_live.get('chuva_24h', 0.0):.1f}",
                    "link": "https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html",
                }
                mo["atualizacao"] = now_brt_short
                if isinstance(mo.get("estacoes_rio_das_ostras"), list) and mo["estacoes_rio_das_ostras"]:
                    mo["estacoes_rio_das_ostras"][0].update(patch_row)
                else:
                    mo["estacoes_rio_das_ostras"] = [patch_row]
                if isinstance(mo.get("todas_estacoes"), list):
                    for idx, st in enumerate(mo["todas_estacoes"]):
                        if "jund" in str(st.get("estacao", "")).lower() or "jund" in str(st.get("curso_agua", "")).lower():
                            mo["todas_estacoes"][idx].update(patch_row)
                mo_path.write_text(json.dumps(mo, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as e:
            print(f"[Jundia Fast] Aviso inea_macae_ostras.json: {e}")

    # 4. Sincroniza KPIs e textos hidrológicos em data/boletim_metadata.json
    meta_path = DATA_DIR / "boletim_metadata.json"
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if isinstance(meta, dict):
                patch_metadata_with_jundia(meta, j_live)
                meta["generation_epoch_ms"] = int(time.time() * 1000)
                meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as e:
            print(f"[Jundia Fast] Aviso boletim_metadata.json: {e}")

    # 5. Sincroniza bloco hidrologia_jundia em data/inspecao_tempo_severo.json
    insp_path = DATA_DIR / "inspecao_tempo_severo.json"
    if insp_path.exists():
        try:
            insp = json.loads(insp_path.read_text(encoding="utf-8"))
            for dia_it in insp.get("dias_inspecionados", []):
                hj = (dia_it.get("chuva") or {}).get("hidrologia_jundia")
                if isinstance(hj, dict):
                    hj["cota_atual_m"] = j_live["nivel_dot"]
                    hj["status"] = j_live["status_upper"]
                    hj["tendencia"] = j_live["tendencia"]
                    hj["ultima_leitura"] = j_live["ultima_leitura"]
                    hj["ocupacao_calha_pct"] = j_live["pct_calha"]
            insp_path.write_text(json.dumps(insp, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as e:
            print(f"[Jundia Fast] Aviso inspecao_tempo_severo.json: {e}")

    print(
        f"[Jundia Fast] OK {j_live.get('ultima_leitura')} | "
        f"Nivel={j_live.get('nivel_dot')}m ({j_live.get('tendencia')} / {j_live.get('pct_calha')}%) | "
        f"24h={j_live.get('chuva_24h')}mm | Fonte={j_live.get('fonte')}"
    )
    return True


if __name__ == "__main__":
    sync_jundia_everywhere()
