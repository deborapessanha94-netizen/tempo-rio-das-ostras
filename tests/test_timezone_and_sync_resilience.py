"""
Testes automatizados de fuso horário (UTC / BRT), cálculo de idade de dado,
isolamento de falhas e execução do guard de imagens sem matplotlib.
"""

from __future__ import annotations

import builtins
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

import tz_utils  # noqa: E402
import publish_daily_images_site as pdis  # noqa: E402
import inmet_satelite_service as sat_svc  # noqa: E402
import inea_radartool_service as rt_svc  # noqa: E402


class TestTimezoneAndAgePython(unittest.TestCase):
    def test_virada_de_dia_2130_brt_vs_0030_utc(self):
        # 21:30 BRT de 21/12/2026 == 00:30 UTC de 22/12/2026
        dt_utc = datetime(2026, 12, 22, 0, 30, 0, tzinfo=timezone.utc)
        dt_brt = tz_utils.to_brt(dt_utc)
        self.assertEqual(dt_brt.strftime("%Y-%m-%d %H:%M"), "2026-12-21 21:30")
        self.assertEqual(tz_utils.format_brt_display(dt_utc), "21/12/2026 21:30 BRT")
        self.assertEqual(
            tz_utils.format_utc_and_brt_round(dt_utc),
            "22/12 00:30 UTC (21/12 21:30 BRT)",
        )

    def test_meia_noite_brt_exata(self):
        # 00:00 BRT de 22/12/2026 == 03:00 UTC de 22/12/2026
        dt_utc = datetime(2026, 12, 22, 3, 0, 0, tzinfo=timezone.utc)
        dt_brt = tz_utils.to_brt(dt_utc)
        self.assertEqual(dt_brt.strftime("%Y-%m-%d %H:%M"), "2026-12-22 00:00")
        self.assertEqual(tz_utils.format_brt_iso(dt_utc), "2026-12-22T00:00:00-03:00")
        self.assertEqual(
            tz_utils.format_utc_and_brt_round(dt_utc),
            "22/12 03:00 UTC (00:00 BRT)",
        )

    def test_carta_sinotica_00utc_e_12utc(self):
        c00 = datetime(2026, 12, 21, 0, 0, 0, tzinfo=timezone.utc)
        c12 = datetime(2026, 12, 21, 12, 0, 0, tzinfo=timezone.utc)
        self.assertEqual(tz_utils.format_utc_and_brt_round(c00), "21/12 00:00 UTC (20/12 21:00 BRT)")
        self.assertEqual(tz_utils.format_utc_and_brt_round(c12), "21/12 12:00 UTC (09:00 BRT)")

    def test_sem_conversao_dupla_de_carimbo_com_offset_brt(self):
        # Garante que carimbo já em -03:00 NÃO perde mais 3h
        brt_str = "2026-12-21T15:30:00-03:00"
        utc_dt = tz_utils.parse_timestamp_to_utc(brt_str)
        self.assertIsNotNone(utc_dt)
        self.assertEqual(tz_utils.format_utc_iso(utc_dt), "2026-12-21T18:30:00Z")
        self.assertEqual(tz_utils.format_brt_display(utc_dt), "21/12/2026 15:30 BRT")

    def test_carimbo_legado_sem_offset_interpretado_como_brt(self):
        # "2026-12-21 15:30:00" e "21/12/2026 15:30" devem bater exatamente com 18:30Z
        ref_utc = datetime(2026, 12, 21, 19, 0, 0, tzinfo=timezone.utc)
        for sample in (
            "2026-12-21T18:30:00Z",
            "2026-12-21T15:30:00-03:00",
            "2026-12-21 15:30:00",
            "21/12/2026 15:30",
            "21/12/2026 às 15:30 BRT",
        ):
            age = tz_utils.compute_age_minutes(sample, ref_utc=ref_utc)
            self.assertEqual(age, 30.0, f"Idade incorreta para {sample!r}: {age}")

    def test_idade_recalculada_no_cache_degradado_satelite_inmet(self):
        with tempfile.TemporaryDirectory() as td:
            tmp_json = Path(td) / "inmet_satelite.json"
            sample_cache = {
                "schema_version": 1,
                "status_coleta": "ok",
                "desatualizado": False,
                "horario_imagem_utc": "2026-12-19T03:40:00Z",
                "horario_imagem_brt": "19/12/2026 00:40 BRT",
                "idade_minutos": 17.0,
                "idade_max_minutos": 17.0,
                "parametros": {
                    "TN": {
                        "sigla": "TN",
                        "horario_utc": "2026-12-19T03:40:00Z",
                        "idade_minutos": 17.0,
                        "desatualizado": False,
                    }
                },
                "resumo_observacional": {"observacao_atual_valida": True},
            }
            tmp_json.write_text(json.dumps(sample_cache), encoding="utf-8")
            now_u = datetime(2026, 12, 21, 19, 40, 0, tzinfo=timezone.utc)  # +64 horas = 3840 min
            with mock.patch.object(sat_svc, "OUT_JSON", tmp_json):
                res = sat_svc._degrade_existing_cache("HTTP Error 403: Forbidden", now_u)
            self.assertEqual(res["status_coleta"], "degraded_cache")
            self.assertTrue(res["desatualizado"])
            self.assertEqual(res["idade_minutos"], 3840.0)
            self.assertEqual(res["idade_max_minutos"], 3840.0)
            self.assertEqual(res["parametros"]["TN"]["idade_minutos"], 3840.0)
            self.assertIn("64h", res["resumo_observacional"]["aviso_desatualizado"])

    def test_guard_imagens_roda_sem_matplotlib_nem_card_generators(self):
        # Simula ambiente limpo do GitHub Actions (sync_alerts.yml / imagens_diarias.yml)
        # onde matplotlib NÃO está instalado na etapa --check-guard-only.
        real_import = builtins.__import__

        def blocked_import(name, *args, **kwargs):
            if name in ("matplotlib", "card_generators_6k") or name.startswith("matplotlib."):
                raise ModuleNotFoundError(f"No module named '{name}'")
            return real_import(name, *args, **kwargs)

        with mock.patch("builtins.__import__", side_effect=blocked_import):
            key_verao = pdis.compute_estacao_key(datetime(2026, 12, 21, 18, 0, tzinfo=tz_utils.BRT))
            key_fora = pdis.compute_estacao_key(datetime(2026, 8, 10, 12, 0, tzinfo=tz_utils.BRT))
            self.assertEqual(key_verao, "est_v1_verao_2026")
            self.assertEqual(key_fora, "est_v1_none")

    def test_radartool_preserva_cache_local_valido_e_degrada_quando_expira(self):
        with tempfile.TemporaryDirectory() as td:
            tmp_json = Path(td) / "radartool_cache.json"
            tmp_json.write_text(
                json.dumps({
                    "estagio": "Vigilância",
                    "estagio_indice": 0,
                    "estagio_ultimo_valido": "Vigilância",
                    "estagio_indice_ultimo_valido": 0,
                    "horario_dado_utc": "2026-12-21T19:40:00Z",
                    "horario_dado_brt": "21/12/2026 16:40 BRT",
                    "rota_usada": "direto",
                }),
                encoding="utf-8",
            )
            # 15 min depois -> ainda dentro da validade oficial (120 min)
            res_fresh = rt_svc._build_degraded_payload(
                tmp_json,
                "proxy: HTTP 403",
                [],
                datetime(2026, 12, 21, 19, 55, 0, tzinfo=timezone.utc),
            )
            self.assertTrue(res_fresh["disponivel"])
            self.assertFalse(res_fresh["desatualizado"])
            self.assertEqual(res_fresh["idade_minutos"], 15.0)
            self.assertEqual(res_fresh["estagio"], "Vigilância")

            # 180 min depois -> expirado (> 120 min), marca explicitamente desatualizado
            res_stale = rt_svc._build_degraded_payload(
                tmp_json,
                "proxy: HTTP 403",
                [],
                datetime(2026, 12, 21, 22, 40, 0, tzinfo=timezone.utc),
            )
            self.assertFalse(res_stale["disponivel"])
            self.assertTrue(res_stale["desatualizado"])
            self.assertEqual(res_stale["status_coleta"], "degraded_cache")
            self.assertEqual(res_stale["idade_minutos"], 180.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
