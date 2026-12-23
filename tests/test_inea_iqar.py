import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import inea_iqar_service as iqar_svc


class TestIneaIqar(unittest.TestCase):
    def test_official_conama_506_scale_and_formula(self):
        # 5 faixas oficiais da Resolução CONAMA nº 506/24 / INEA
        self.assertEqual(iqar_svc.classify_iqar(0)["classificacao"], "Boa")
        self.assertEqual(iqar_svc.classify_iqar(40)["classificacao"], "Boa")
        self.assertEqual(iqar_svc.classify_iqar(41)["classificacao"], "Moderada")
        self.assertEqual(iqar_svc.classify_iqar(80)["classificacao"], "Moderada")
        self.assertEqual(iqar_svc.classify_iqar(81)["classificacao"], "Ruim")
        self.assertEqual(iqar_svc.classify_iqar(120)["classificacao"], "Ruim")
        self.assertEqual(iqar_svc.classify_iqar(121)["classificacao"], "Muito Ruim")
        self.assertEqual(iqar_svc.classify_iqar(200)["classificacao"], "Muito Ruim")
        self.assertEqual(iqar_svc.classify_iqar(201)["classificacao"], "Péssima")
        self.assertEqual(iqar_svc.classify_iqar(None)["classificacao"], "Indisponível")

        # Fórmula linear oficial (tabela-quali-ar.jpg + iqar-calc.png)
        # O3 (8h): 77.5 µg/m³ -> 0 + (40/100)*77.5 = 31 (Boa)
        self.assertEqual(iqar_svc.calculate_pollutant_iqar("O3", 77.5), 31)
        # MP10 (24h): 23.6 µg/m³ -> 0 + (40/45)*23.6 = 21 (Boa)
        self.assertEqual(iqar_svc.calculate_pollutant_iqar("MP10", 23.6), 21)
        # MP2,5 (24h): 32.5 µg/m³ -> 41 + ((80-41)/(50-15))*(32.5-15) = 60.5 -> 60/61 (Moderada)
        mp25 = iqar_svc.calculate_pollutant_iqar("MP2,5", 32.5)
        self.assertTrue(60 <= mp25 <= 61)
        # CO (8h): 9 ppm -> 40 (Boa)
        self.assertEqual(iqar_svc.calculate_pollutant_iqar("CO", 9.0), 40)
        # NO2 (1h): 240 µg/m³ -> 80 (Moderada)
        self.assertEqual(iqar_svc.calculate_pollutant_iqar("NO2", 240.0), 80)
        # SO2 (24h): 50 µg/m³ -> 80 (Moderada)
        self.assertEqual(iqar_svc.calculate_pollutant_iqar("SO2", 50.0), 80)

    def test_live_json_contract_and_representativeness(self):
        p = ROOT / "data" / "inea_iqar.json"
        self.assertTrue(p.exists(), "data/inea_iqar.json deve existir")
        data = json.loads(p.read_text(encoding="utf-8"))

        # Nunca apresentar medição de Macaé como sendo de Rio das Ostras
        self.assertFalse(data["possui_estacao_em_rio_das_ostras"])
        self.assertIn("Macaé", data["aviso_representatividade"])

        princ = data["estacao_principal"]
        self.assertIsNotNone(princ)
        self.assertEqual(princ["nome"], "Mc - Pesagro")
        self.assertEqual(princ["municipio"], "Macaé")
        self.assertAlmostEqual(princ["distancia_rio_das_ostras_km"], 21.6, places=1)
        self.assertIsNotNone(princ["medicao_utc"])
        self.assertIsNotNone(princ["medicao_brt"])
        self.assertTrue(len(princ["poluentes"]) >= 3)
        for pol in princ["poluentes"]:
            self.assertIn(pol["unidade"], ("µg/m³", "ppm"))
            self.assertIn(pol["periodo_media"], ("1h", "8h", "24h"))

        # Confere consistência da classificação oficial
        if princ["iqar"] is not None:
            expected_cls = iqar_svc.classify_iqar(princ["iqar"])["classificacao"]
            self.assertEqual(princ["classificacao"], expected_cls)

        # Confere vizinhas (Fazenda Airis + Cabiúnas com MP10 + Imboassica monitorada)
        viz_names = {v["nome"] for v in data["estacoes_vizinhas"]}
        self.assertIn("Mc - Fazenda Airis", viz_names)
        self.assertIn("Mc - Cabiúnas", viz_names)
        self.assertIn("Mc - Imboassica", viz_names)
        cab = next(v for v in data["estacoes_vizinhas"] if v["nome"] == "Mc - Cabiúnas")
        self.assertIn("MP10", cab["poluentes_medidos"])

    def test_simulated_collection_failure_preserves_last_good_data(self):
        live_sample = json.loads((ROOT / "data" / "inea_iqar.json").read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as td:
            out_file = Path(td) / "inea_iqar.json"
            out_file.write_text(json.dumps(live_sample, ensure_ascii=False), encoding="utf-8")

            future_now = datetime(2026, 12, 24, 15, 0, 0, tzinfo=timezone.utc)
            with patch.object(iqar_svc, "fetch_regional_stations_live", side_effect=RuntimeError("HTTP 503 INEA")):
                res = iqar_svc.sync_inea_iqar(td, now_utc=future_now)

            self.assertTrue(res["desatualizado"])
            self.assertFalse(res["coleta_status"]["atualizado_ok"])
            self.assertIn("503", res["coleta_status"]["erro"])
            # Preserva estação original e horário original com idade recalculada (> 10h)
            self.assertEqual(res["estacao_principal"]["nome"], "Mc - Pesagro")
            self.assertEqual(res["estacao_principal"]["municipio"], "Macaé")
            self.assertEqual(res["estacao_principal"]["iqar"], live_sample["estacao_principal"]["iqar"])
            self.assertTrue(res["estacao_principal"]["desatualizado_medicao"])
            self.assertGreater(res["estacao_principal"]["idade_medicao_horas"], 10.0)

    def test_simulated_primary_station_offline_does_not_silently_swap_city(self):
        live_sample = json.loads((ROOT / "data" / "inea_iqar.json").read_text(encoding="utf-8"))
        prev_iqar = live_sample["estacao_principal"]["iqar"]
        prev_medicao = live_sample["estacao_principal"]["medicao_brt"]

        # Simula coleta bem-sucedida onde Mc - Pesagro saiu do ar, mas Fazenda Airis e Cabiúnas seguem online
        offline_princ = dict(live_sample["estacao_principal"])
        offline_princ.update({
            "online": False,
            "status_estacao": "fora_do_ar",
            "iqar": None,
            "nivel": "N/D",
            "classificacao": "Indisponível",
            "poluente_dominante": None,
            "medicao_utc": None,
            "medicao_brt": None,
            "idade_medicao_horas": None,
            "desatualizado_medicao": True,
        })
        simulated_live = {
            "last_reported_utc": "2026-12-24T12:00:00Z",
            "total_estacoes_rede_rj": 62,
            "estacoes": [offline_princ] + live_sample["estacoes_vizinhas"],
        }

        later = datetime(2026, 12, 24, 12, 30, 0, tzinfo=timezone.utc)
        res = iqar_svc.build_iqar_payload(simulated_live, previous_payload=live_sample, rota="direto", now_utc=later)

        self.assertFalse(res["estacao_principal_online"])
        self.assertTrue(res["desatualizado"])
        self.assertIn("fora do ar", res["aviso_estacao_principal"].lower())
        # Nunca substitui silenciosamente por outra estação
        self.assertEqual(res["estacao_principal"]["nome"], "Mc - Pesagro")
        self.assertEqual(res["estacao_principal"]["municipio"], "Macaé")
        self.assertEqual(res["estacao_principal"]["status_estacao"], "fora_do_ar")
        # Preserva último dado bom com idade visível
        self.assertTrue(res["estacao_principal"]["usando_ultimo_dado_bom"])
        self.assertEqual(res["estacao_principal"]["iqar"], prev_iqar)
        self.assertEqual(res["estacao_principal"]["medicao_brt"], prev_medicao)
        self.assertGreater(res["estacao_principal"]["idade_medicao_horas"], 10.0)
        # Vizinhas continuam presentes para conferência transparente
        self.assertTrue(any(v["nome"] == "Mc - Cabiúnas" and v["online"] for v in res["estacoes_vizinhas"]))

    def test_proxy_fallback_and_token_redaction(self):
        live_sample = json.loads((ROOT / "data" / "inea_iqar.json").read_text(encoding="utf-8"))
        secret_proxy = "https://tempo-ro-proxy.example.workers.dev/?token=SUPER_SECRET_TOKEN_999"
        with tempfile.TemporaryDirectory() as td:
            out_file = Path(td) / "inea_iqar.json"
            out_file.write_text(json.dumps(live_sample, ensure_ascii=False), encoding="utf-8")

            calls = []

            def fake_fetch(now_utc=None, proxy_url=None):
                calls.append(proxy_url)
                if proxy_url is None:
                    raise TimeoutError("timed out from cloud IP")
                raise RuntimeError(f"proxy error at {proxy_url}")

            with patch.dict("os.environ", {"INEA_PROXY_URL": secret_proxy}), patch.object(
                iqar_svc, "fetch_regional_stations_live", side_effect=fake_fetch
            ):
                res = iqar_svc.sync_inea_iqar(td)

            self.assertEqual(calls, [None, secret_proxy])
            self.assertEqual(res["coleta_status"]["rota"], "falha_direto_e_proxy")
            raw_saved = out_file.read_text(encoding="utf-8")
            self.assertNotIn("SUPER_SECRET_TOKEN_999", raw_saved)


if __name__ == "__main__":
    unittest.main()
