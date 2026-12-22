"""
Testes automatizados de auditoria da fórmula NOAA WPC (Rothfusz 1990),
Temperatura Aparente de Steadman, Controle de Qualidade das Estações
e reprodução obrigatória do caso Cantagalo (19/12/2026).
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

import heat_indices_service as his  # noqa: E402
import station_qc_service as sqc  # noqa: E402

BRT = timezone(timedelta(hours=-3))


def noaa_wpc_reference_c(temp_c: float, rh_pct: float) -> float:
    """Referência independente da equação oficial NOAA/NWS WPC (heatindex_equation.shtml)."""
    tf = temp_c * 9.0 / 5.0 + 32.0
    hi_simple = 0.5 * (tf + 61.0 + (tf - 68.0) * 1.2 + rh_pct * 0.094)
    if hi_simple < 80.0:
        hi_f = hi_simple
    else:
        hi_f = (
            -42.379
            + 2.04901523 * tf
            + 10.14333127 * rh_pct
            - 0.22475541 * tf * rh_pct
            - 0.00683783 * tf * tf
            - 0.05481717 * rh_pct * rh_pct
            + 0.00122874 * tf * tf * rh_pct
            + 0.00085282 * tf * rh_pct * rh_pct
            - 0.00000199 * tf * tf * rh_pct * rh_pct
        )
        if rh_pct < 13.0 and 80.0 <= tf <= 112.0:
            hi_f -= ((13.0 - rh_pct) / 4.0) * math.sqrt((17.0 - abs(tf - 95.0)) / 17.0)
        elif rh_pct > 85.0 and 80.0 <= tf <= 87.0:
            hi_f += ((rh_pct - 85.0) / 10.0) * ((87.0 - tf) / 5.0)
    return round((hi_f - 32.0) * 5.0 / 9.0, 1)


# Grade oficial de referência NOAA WPC (28°C a 40°C x 40% a 100%, mais transição <80°F e ajuste UR baixa)
# Valores conferidos diretamente na equação oficial NWS/WPC (https://www.wpc.ncep.noaa.gov/html/heatindex.shtml)
NOAA_WPC_AUDIT_GRID = [
    # (T_C, RH_%, esperado_NOAA_WPC_C)
    (26.0, 70, 26.5),   # abaixo de 80°F (79.7°F) -> Steadman simples (sem salto espúrio)
    (28.0, 40, 27.7),
    (28.0, 60, 29.4),
    (28.0, 80, 32.1),
    (28.0, 90, 34.0),   # ajuste alta UR (>85%, 80-87°F)
    (28.0, 100, 36.4),  # ajuste alta UR (>85%, 80-87°F)
    (30.0, 40, 29.7),
    (30.0, 60, 32.8),
    (30.0, 80, 37.7),
    (30.0, 90, 40.8),   # ajuste alta UR (>85%, 86°F)
    (30.0, 100, 44.4),  # ajuste alta UR (>85%, 86°F)
    (32.0, 40, 32.3),
    (32.0, 60, 37.1),
    (32.0, 80, 44.4),
    (32.0, 100, 54.2),
    (34.0, 40, 35.4),
    (34.0, 60, 42.2),
    (34.0, 80, 52.2),
    (35.0, 10, 31.9),   # ajuste baixa UR (<=13%, 95°F)
    (36.0, 40, 39.1),
    (36.0, 60, 48.1),
    (36.0, 80, 61.2),
    (38.0, 40, 43.4),
    (38.0, 60, 55.0),
    (39.0, 55, 55.0),   # CASO OBRIGATÓRIO CANTAGALO 19/12/2026 13:44 (102.2°F, 55% -> 131.0°F = 55.0°C)
    (40.0, 40, 48.3),
    (40.0, 60, 62.6),
]


class TestNoaaHeatIndexAudit(unittest.TestCase):
    def test_grade_completa_noaa_wpc_tolerancia_01c(self):
        for tc, rh, expected_c in NOAA_WPC_AUDIT_GRID:
            got = his.compute_heat_index_c(tc, rh)
            ref = noaa_wpc_reference_c(tc, rh)
            self.assertIsNotNone(got)
            self.assertAlmostEqual(got, ref, delta=0.1, msg=f"Divergência vs eq. NOAA em T={tc}°C RH={rh}%")
            self.assertAlmostEqual(got, expected_c, delta=0.1, msg=f"Divergência vs tabela NOAA em T={tc}°C RH={rh}%")

    def test_caso_obrigatorio_39c_55pct_igual_55_0c(self):
        det = his.compute_heat_index_details_c(39.0, 55)
        self.assertIsNotNone(det)
        self.assertEqual(det["hi_c"], 55.0)
        self.assertEqual(det["hi_f"], 131.0)
        self.assertEqual(det["metodo"], "rothfusz_direto")

    def test_distincao_noaa_vs_steadman_com_vento(self):
        hi_noaa = his.compute_heat_index_c(32.0, 70)
        st_calmo = his.compute_steadman_sensacao_c(32.0, 70, wind_kmh=0.0)
        st_vento = his.compute_steadman_sensacao_c(32.0, 70, wind_kmh=25.0)
        self.assertIsNotNone(hi_noaa)
        self.assertIsNotNone(st_calmo)
        self.assertIsNotNone(st_vento)
        self.assertLess(st_vento, st_calmo)  # Steadman reduz com vento; NOAA não usa vento


class TestStationQualityControl(unittest.TestCase):
    def setUp(self):
        self.now_u = datetime(2026, 12, 19, 16, 45, 0, tzinfo=timezone.utc)  # 13:45 BRT

    def test_estacoes_normais_aprovadas(self):
        sts = [
            {"codigo": "IRIODA17", "nome_curto": "Praia da Tartaruga", "online": True, "temp_atual": 31.5, "umidade_atual": 70, "temp_max_hoje": 32.0, "ultima_leitura": "2026-12-19 13:40:00"},
            {"codigo": "IRIODA6", "nome_curto": "Costazul", "online": True, "temp_atual": 32.6, "umidade_atual": 67, "temp_max_hoje": 33.1, "ultima_leitura": "2026-12-19 13:41:00"},
            {"codigo": "IRIODA16", "nome_curto": "Cantagalo", "online": True, "temp_atual": 33.1, "umidade_atual": 64, "temp_max_hoje": 33.6, "ultima_leitura": "2026-12-19 13:42:00"},
        ]
        res = sqc.evaluate_stations_qc(sts, now_utc=self.now_u, ref_temp_now_c=32.0, ref_tmax_today_c=33.0)
        for code in ("IRIODA17", "IRIODA6", "IRIODA16"):
            self.assertEqual(res["by_code"][code]["status"], "ok")
            self.assertTrue(res["by_code"][code]["aprovada"])
            self.assertTrue(res["by_code"][code]["pode_comandar_pico"])
            self.assertFalse(res["by_code"][code]["feels_like_wu_sinalizado"])

    def test_divergencia_persistente_e_preservacao_dado_bruto(self):
        sts = [
            {"codigo": "IRIODA17", "nome_curto": "Praia da Tartaruga", "online": True, "temp_atual": 31.8, "umidade_atual": 71, "temp_max_hoje": 32.8, "ultima_leitura": "2026-12-19 13:44:00",
             "temp_curva_hoje": [{"hora": "11:00", "temp": 31.5}, {"hora": "12:00", "temp": 31.6}, {"hora": "13:00", "temp": 31.8}]},
            {"codigo": "IRIODA6", "nome_curto": "Costazul", "online": True, "temp_atual": 33.3, "umidade_atual": 66, "temp_max_hoje": 35.2, "ultima_leitura": "2026-12-19 13:44:00",
             "temp_curva_hoje": [{"hora": "11:00", "temp": 33.9}, {"hora": "12:00", "temp": 33.9}, {"hora": "13:00", "temp": 33.3}]},
            {"codigo": "IRIODA16", "nome_curto": "Cantagalo", "online": True, "temp_atual": 39.0, "umidade_atual": 55, "temp_max_hoje": 39.2, "ultima_leitura": "2026-12-19 13:44:00",
             "temp_curva_hoje": [{"hora": "11:00", "temp": 37.1}, {"hora": "12:00", "temp": 38.2}, {"hora": "13:00", "temp": 38.4}]},
        ]
        res = sqc.evaluate_stations_qc(sts, now_utc=self.now_u, ref_temp_now_c=33.0, ref_tmax_today_c=33.5)
        self.assertEqual(res["by_code"]["IRIODA16"]["status"], "divergente")
        self.assertFalse(res["by_code"]["IRIODA16"]["aprovada"])
        self.assertFalse(res["by_code"]["IRIODA16"]["pode_comandar_pico"])
        self.assertTrue(res["by_code"]["IRIODA16"]["feels_like_wu_sinalizado"])
        self.assertEqual(res["by_code"]["IRIODA16"]["temp_bruta_c"], 39.0)
        self.assertEqual(sts[2]["temp_atual"], 39.0)  # Dado bruto 100% preservado
        self.assertEqual(res["by_code"]["IRIODA17"]["status"], "ok")
        self.assertEqual(res["by_code"]["IRIODA6"]["status"], "ok")

    def test_pico_isolado_sem_sustentacao(self):
        sts = [
            {"codigo": "IRIODA17", "nome_curto": "Tartaruga", "online": True, "temp_atual": 31.0, "umidade_atual": 70, "temp_max_hoje": 31.5, "ultima_leitura": "2026-12-19 13:44:00",
             "temp_curva_hoje": [{"hora": "11:00", "temp": 30.8}, {"hora": "12:00", "temp": 31.2}, {"hora": "13:00", "temp": 31.0}]},
            {"codigo": "IRIODA6", "nome_curto": "Costazul", "online": True, "temp_atual": 31.4, "umidade_atual": 68, "temp_max_hoje": 35.2, "ultima_leitura": "2026-12-19 13:44:00",
             "temp_curva_hoje": [{"hora": "11:00", "temp": 31.0}, {"hora": "12:00", "temp": 31.3}, {"hora": "13:00", "temp": 31.4}]},
        ]
        res = sqc.evaluate_stations_qc(sts, now_utc=self.now_u, ref_temp_now_c=31.2, ref_tmax_today_c=32.0)
        self.assertEqual(res["by_code"]["IRIODA6"]["status"], "suspeita")
        self.assertIn("pico_isolado_sem_sustentacao", res["by_code"]["IRIODA6"]["flags"])

    def test_offline_leitura_velha_e_relogio_adiantado(self):
        sts = [
            {"codigo": "IRIODA17", "nome_curto": "Tartaruga", "online": True, "temp_atual": 31.0, "umidade_atual": 70, "ultima_leitura": "2026-12-19 13:44:00"},
            {"codigo": "IRIODA6", "nome_curto": "Costazul", "online": True, "temp_atual": 31.2, "umidade_atual": 68, "ultima_leitura": "2026-12-19 11:00:00"},  # 165 min velha
            {"codigo": "IRIODA15", "nome_curto": "Rocha Leão", "online": False, "temp_atual": None, "umidade_atual": None, "ultima_leitura": "Offline"},
            {"codigo": "ICASIM5", "nome_curto": "Praiamar", "online": True, "temp_atual": 31.1, "umidade_atual": 69, "ultima_leitura": "2026-12-19 14:25:00"},  # +40 min futuro
        ]
        res = sqc.evaluate_stations_qc(sts, now_utc=self.now_u, ref_temp_now_c=31.0)
        self.assertEqual(res["by_code"]["IRIODA6"]["status"], "offline")
        self.assertIn("leitura_velha", res["by_code"]["IRIODA6"]["flags"])
        self.assertEqual(res["by_code"]["IRIODA15"]["status"], "offline")
        self.assertEqual(res["by_code"]["ICASIM5"]["status"], "suspeita")
        self.assertIn("relogio_inconsistente", res["by_code"]["ICASIM5"]["flags"])

    def test_umidade_e_ponto_de_orvalho_suspeitos(self):
        sts = [
            {"codigo": "IRIODA17", "nome_curto": "Tartaruga", "online": True, "temp_atual": 32.0, "umidade_atual": 65, "ultima_leitura": "2026-12-19 13:44:00"},
            {"codigo": "IRIODA6", "nome_curto": "Costazul", "online": True, "temp_atual": 32.5, "umidade_atual": 64, "ultima_leitura": "2026-12-19 13:44:00"},
            {"codigo": "IRIODA16", "nome_curto": "Cantagalo", "online": True, "temp_atual": 37.0, "umidade_atual": 80, "ultima_leitura": "2026-12-19 13:44:00"},  # Td ~33°C impossível
        ]
        res = sqc.evaluate_stations_qc(sts, now_utc=self.now_u, ref_temp_now_c=32.0, ref_rh_now_pct=65)
        self.assertEqual(res["by_code"]["IRIODA16"]["status"], "divergente")
        self.assertIn("ponto_orvalho_fisicamente_improvavel", res["by_code"]["IRIODA16"]["flags"])

    def test_caso_obrigatorio_cantagalo_19_12_2026_dados_reais_e_pico_aprovado(self):
        # Carrega snapshot real do fechamento de 19/12/2026 (commit 100377ca) se disponível no git;
        # caso contrário usa fixture fiel com os números exatos do dia.
        ac = None
        try:
            raw = subprocess.run(
                ["git", "-C", str(ROOT), "show", "100377ca:data/acumulados_estacoes.json"],
                capture_output=True, text=True, encoding="utf-8", timeout=10,
            )
            if raw.returncode == 0 and raw.stdout.strip():
                ac = json.loads(raw.stdout)
        except Exception:
            ac = None

        if ac is None:
            ac = {
                "atualizacao": "2026-12-19 23:43:26",
                "estacoes": [
                    {
                        "codigo": "IRIODA6", "nome_curto": "Escola Jacinto (Costazul)", "categoria": "pws", "online": True,
                        "temp_atual": 25.5, "umidade_atual": 89.0, "vento_atual": 9.7,
                        "temp_max_hoje": 35.2, "hora_temp_max_hoje": "11:49",
                        "ic_max_hoje": 48.5, "hora_ic_max_hoje": "11:49", "temp_pico_ic_hoje": 35.1, "ur_pico_ic_hoje": 66,
                        "sensacao_atual": 26.4, "sensacao_max_hoje": 49.8, "ultima_leitura": "2026-12-19 23:43:19",
                        "temp_curva_hoje": [{"hora": "11:00", "temp": 33.9}, {"hora": "12:00", "temp": 33.9}, {"hora": "13:00", "temp": 33.3}, {"hora": "14:00", "temp": 32.8}],
                    },
                    {
                        "codigo": "IRIODA17", "nome_curto": "Praia da Tartaruga", "categoria": "pws", "online": True,
                        "temp_atual": 25.5, "umidade_atual": 84.0, "vento_atual": 13.7,
                        "temp_max_hoje": 32.8, "hora_temp_max_hoje": "14:04",
                        "ic_max_hoje": 42.1, "hora_ic_max_hoje": "14:04", "temp_pico_ic_hoje": 32.7, "ur_pico_ic_hoje": 69,
                        "sensacao_atual": 26.3, "sensacao_max_hoje": 42.2, "ultima_leitura": "2026-12-19 23:43:21",
                        "temp_curva_hoje": [{"hora": "11:00", "temp": 31.5}, {"hora": "12:00", "temp": 31.6}, {"hora": "13:00", "temp": 31.8}, {"hora": "14:00", "temp": 32.1}],
                    },
                    {
                        "codigo": "IRIODA16", "nome_curto": "Cantagalo", "categoria": "pws", "online": True,
                        "temp_atual": 27.8, "umidade_atual": 77.0, "vento_atual": 4.7,
                        "temp_max_hoje": 39.2, "hora_temp_max_hoje": "13:14",
                        "ic_max_hoje": 55.0, "hora_ic_max_hoje": "13:44", "temp_pico_ic_hoje": 39.0, "ur_pico_ic_hoje": 55,
                        "sensacao_atual": 31.1, "sensacao_max_hoje": 56.5, "ultima_leitura": "2026-12-19 23:41:27",
                        "temp_curva_hoje": [{"hora": "11:00", "temp": 37.1}, {"hora": "12:00", "temp": 38.2}, {"hora": "13:00", "temp": 38.4}, {"hora": "14:00", "temp": 36.1}],
                    },
                ],
            }

        # Executa compute_and_save_heat_indices congelado em 19/12/2026 23:44 BRT (sem tocar rede nem data/)
        fixed_utc = datetime(2026, 12, 20, 2, 44, 0, tzinfo=timezone.utc)

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed_utc.astimezone(tz) if tz else fixed_utc.replace(tzinfo=None)

        dias_prev = [{"date_iso": "2026-12-19", "t_min": 24.0, "t_max": 33.0}]
        hourly_om = {
            "time": ["2026-12-19T13:00", "2026-12-19T23:00"],
            "temperature_2m": [33.0, 25.5],
            "relative_humidity_2m": [62, 85],
        }

        with tempfile.TemporaryDirectory() as td:
            with mock.patch.object(his, "datetime", _FrozenDatetime), \
                 mock.patch.object(his, "fetch_clima_saude_rio_das_ostras", return_value={"disponivel": False}):
                payload = his.compute_and_save_heat_indices(
                    data_dir=td,
                    hourly_om=hourly_om,
                    dias_prev=dias_prev,
                    acumulados=ac,
                )

        agora = payload["agora"]
        pico = agora["maior_pico_hoje"]
        excl = agora["pico_sinalizado_excluido"]
        cantagalo = next(e for e in agora["estacoes_tempo_real"] if e["codigo"] == "IRIODA16")

        # 1) Cantagalo marcada como divergente, mas com dado bruto preservado
        self.assertEqual(cantagalo["qc"]["status"], "divergente")
        self.assertFalse(cantagalo["aprovada_qc"])
        self.assertTrue(cantagalo["feels_like_wu_sinalizado"])
        self.assertEqual(cantagalo["ic_max_hoje"], 55.0)
        self.assertEqual(cantagalo["feels_like_wu_max_hoje"], 56.5)

        # 2) Pico oficial da cidade NÃO é 55.0°C (Cantagalo), mas sim Costazul 48.5°C às 11:49 BRT
        self.assertIsNotNone(pico)
        self.assertEqual(pico["codigo"], "IRIODA6")
        self.assertEqual(pico["ic_max_c"], 48.5)
        self.assertEqual(pico["hora"], "11:49")
        self.assertEqual(pico["temp_c"], 35.1)
        self.assertEqual(pico["ur_pct"], 66)
        self.assertTrue(pico["aprovado_qc"])
        self.assertIn("NOAA", pico["metodo"])

        # 3) Pico excluído fica auditável em campo separado
        self.assertIsNotNone(excl)
        self.assertEqual(excl["codigo"], "IRIODA16")
        self.assertEqual(excl["ic_max_c"], 55.0)

    def test_sem_quebra_quando_faltam_estacoes_umidade_vento_ou_referencia(self):
        with tempfile.TemporaryDirectory() as td:
            with mock.patch.object(his, "fetch_clima_saude_rio_das_ostras", return_value={"disponivel": False}):
                res_empty = his.compute_and_save_heat_indices(
                    data_dir=td,
                    hourly_om={},
                    dias_prev=[],
                    acumulados={"estacoes": [{"codigo": "IRIODA15", "online": False, "temp_atual": None, "umidade_atual": None}]},
                )
        self.assertIn("agora", res_empty)
        self.assertIsNotNone(res_empty["agora"]["limitacao_qc"])
        self.assertIsNone(res_empty["agora"]["maior_pico_hoje"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
