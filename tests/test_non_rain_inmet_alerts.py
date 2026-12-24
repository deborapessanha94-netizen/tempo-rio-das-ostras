import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import rain_consensus as rc
import auto_bulletin as ab


class TestNonRainInmetAlerts(unittest.TestCase):
    def test_is_rain_or_storm_alert_classification(self):
        non_rain = [
            {"id": 56826, "descricao": "Onda de Calor", "cor_nome": "Vermelho", "riscos": ["Temperatura 5ºC acima da média por período maior do que 05 dias."]},
            {"id": 50001, "descricao": "Baixa Umidade", "cor_nome": "Amarelo", "riscos": ["Umidade relativa do ar variando entre 30% e 20%."]},
            {"id": 50002, "descricao": "Declínio de Temperatura", "cor_nome": "Amarelo", "riscos": ["Declínio entre 3ºC e 5ºC."]},
            {"id": 50003, "descricao": "Geada", "cor_nome": "Amarelo", "riscos": ["Risco leve de perda de plantações."]},
            {"id": 50004, "descricao": "Ressaca", "cor_nome": "Amarelo", "riscos": ["Ondas até 2,5 m."]},
        ]
        for alert in non_rain:
            self.assertFalse(rc.is_rain_or_storm_alert(alert), f"Não deveria ser chuva: {alert['descricao']}")
            self.assertFalse(ab.is_rain_or_storm_alert(alert), f"auto_bulletin não deveria classificar como chuva: {alert['descricao']}")
            self.assertIsNone(ab.extract_alert_precipitation_limits(alert), f"extract_alert_precipitation_limits deve retornar None para {alert['descricao']}")

        rain_alerts = [
            {"id": 56821, "descricao": "Tempestade", "cor_nome": "Amarelo", "riscos": ["Chuva entre 20 e 30 mm/h ou até 50 mm/dia, ventos intensos (40-60 km/h), e queda de granizo."]},
            {"id": 56822, "descricao": "Chuvas Intensas", "cor_nome": "Laranja", "riscos": ["Chuva entre 30 e 60 mm/h ou 50 e 100 mm/dia."]},
            {"id": 56823, "descricao": "Acumulado de Chuva", "cor_nome": "Vermelho", "riscos": ["Chuva superior a 60 mm/h ou acima de 100 mm/dia."]},
        ]
        for alert in rain_alerts:
            self.assertTrue(rc.is_rain_or_storm_alert(alert), f"Deveria ser chuva: {alert['descricao']}")
            self.assertTrue(ab.is_rain_or_storm_alert(alert), f"auto_bulletin deveria classificar como chuva: {alert['descricao']}")
            limits = ab.extract_alert_precipitation_limits(alert)
            self.assertIsNotNone(limits)
            self.assertGreater(limits["acum_dia_max"], 0)

    def test_red_heat_wave_does_not_inject_fake_rain(self):
        onda_calor = [{
            "id": 56826,
            "descricao": "Onda de Calor",
            "severidade": "Grande Perigo",
            "cor_nome": "Vermelho",
            "eh_direto_ostras": True,
            "inicio": "2026-12-23 12:25:00",
            "fim": "2026-12-28 18:00:00",
            "riscos": ["Risco à saúde. Temperatura 5ºC acima da média por período maior do que 05 dias."],
        }]
        official_extractions = {
            "global_nwp": {
                "models": {
                    "ecmwf_ifs": {"daily_mm": {"2026-12-24": 0.0}, "daily_prob_pct": {"2026-12-24": 10}},
                    "gfs_seamless": {"daily_mm": {"2026-12-24": 0.0}, "daily_prob_pct": {"2026-12-24": 5}},
                    "icon_global": {"daily_mm": {"2026-12-24": 0.0}, "daily_prob_pct": {"2026-12-24": 10}},
                }
            },
            "inmet_cosmo_meteograma": {"daily_mm": {"2026-12-24": 0.0}},
            "inmet_vime": {"daily_cosmo28_mm": {"2026-12-24": 0.0}, "daily_cosmo7_mm": {"2026-12-24": 0.0}},
        }
        res = rc.compute_daily_rain_consensus(
            day_idx=1,
            day_date_iso="2026-12-24",
            dt_br_format="24/12/2026",
            official_extractions=official_extractions,
            mm_slots={},
            cptec_hoje=None,
            cptec_item_next={"probabilidade_chuva": 5},
            inmet_dia={"resumo": "Poucas nuvens"},
            day_alerts=onda_calor,
            inea_prev_dia=None,
            obs_today_info={"media_mm": 0.0, "max_mm": 0.0},
        )
        self.assertEqual(res["consensus_day_mm"], 0.0, "Onda de Calor não pode injetar 30 mm de chuva!")
        self.assertLessEqual(res["consensus_prob_day"], 20, "Onda de Calor não pode forçar 80% de chuva!")
        self.assertEqual(res["probabilistico"]["p90_teto_mm"], 0.0)
        self.assertEqual(res["fontes_dia"]["inmet_aviso_id"], 56826)
        self.assertEqual(res["fontes_dia"]["inmet_aviso_desc"], "Onda de Calor")
        self.assertFalse(res["fontes_dia"]["inmet_aviso_eh_chuva"])

    def test_red_storm_alert_still_enforces_rain_floor(self):
        tempestade = [{
            "id": 99999,
            "descricao": "Tempestade",
            "severidade": "Grande Perigo",
            "cor_nome": "Vermelho",
            "eh_direto_ostras": True,
            "inicio": "2026-12-24 12:00:00",
            "fim": "2026-12-24 23:59:00",
            "riscos": ["Chuva superior a 60 mm/h ou maior que 100 mm/dia, ventos superiores a 100 km/h, e grande queda de granizo."],
        }]
        official_extractions = {
            "global_nwp": {
                "models": {
                    "ecmwf_ifs": {"daily_mm": {"2026-12-24": 12.0}, "daily_prob_pct": {"2026-12-24": 60}},
                }
            },
        }
        res = rc.compute_daily_rain_consensus(
            day_idx=1,
            day_date_iso="2026-12-24",
            dt_br_format="24/12/2026",
            official_extractions=official_extractions,
            mm_slots={},
            cptec_hoje=None,
            cptec_item_next={"probabilidade_chuva": 60},
            inmet_dia={"resumo": "Muitas nuvens com pancadas de chuva e trovoadas"},
            day_alerts=tempestade,
            inea_prev_dia=None,
            obs_today_info={"media_mm": 0.0, "max_mm": 0.0},
        )
        self.assertGreaterEqual(res["consensus_day_mm"], 30.0)
        self.assertGreaterEqual(res["consensus_prob_day"], 80)
        self.assertTrue(res["fontes_dia"]["inmet_aviso_eh_chuva"])


if __name__ == "__main__":
    unittest.main()
