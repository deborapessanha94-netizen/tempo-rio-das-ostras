import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import inea_portal_balneabilidade_sync as baln


class TestIneaBalneabilidade(unittest.TestCase):
    def test_discover_links_dynamic_no_hardcoded_dates(self):
        sample_html = """
        <html><body><main>
          <a href="https://www.inea.rj.gov.br/wp-content/uploads/2027/01/Rio-das-Ostras-12-01-27.pdf">Último Boletim Divulgado</a>
          <a href="https://www.inea.rj.gov.br/wp-content/uploads/2027/01/rio_das_ostras_historico.pdf">2027</a>
          <a href="https://www.inea.rj.gov.br/wp-content/uploads/2026/12/rio_das_ostras_historico.pdf">2026</a>
          <a href="https://www.inea.rj.gov.br/wp-content/uploads/2026/03/Percentual-de-Boletins-Próprios-MRJ-Rio-das-Ostras-2025.pdf">Percentual de Boletins Próprios</a>
          <a href="https://www.inea.rj.gov.br/wp-content/uploads/2026/04/Qualificação-anual-das-praias.pdf_Rio-das-Ostras.pdf">Qualificação Anual</a>
          <img src="http://www.inea.rj.gov.br/wp-content/uploads/2019/01/Pontos-de-Amotragem-Rio-das-Ostras.jpg" />
        </main></body></html>
        """
        links = baln.discover_inea_municipio_links(sample_html)
        self.assertEqual(
            links["ultimo_boletim_url"],
            "https://www.inea.rj.gov.br/wp-content/uploads/2027/01/Rio-das-Ostras-12-01-27.pdf",
        )
        self.assertEqual(sorted(links["historico_urls_by_year"].keys()), ["2026", "2027"])
        self.assertIn("2025.pdf", links["pbp_url"])
        self.assertIn("Qualificação-anual", links["qualificacao_anual_url"])
        self.assertTrue(links["mapa_pontos_url"].startswith("https://www.inea.rj.gov.br/"))

    def test_live_json_valid_and_matches_official_12_points(self):
        baln_json = ROOT / "data" / "balneabilidade.json"
        hist_json = ROOT / "data" / "balneabilidade_historico.json"
        self.assertTrue(baln_json.exists(), "data/balneabilidade.json deve existir")
        self.assertTrue(hist_json.exists(), "data/balneabilidade_historico.json deve existir")

        d = json.loads(baln_json.read_text(encoding="utf-8"))
        h = json.loads(hist_json.read_text(encoding="utf-8"))

        self.assertEqual(d["url_pagina_municipio"], "https://www.inea.rj.gov.br/rio-das-ostras/")
        self.assertEqual(d["total_pontos"], 12)
        self.assertEqual(len(d["pontos"]), 12)
        self.assertIsNotNone(d.get("data_coleta_iso"))
        self.assertIsNotNone(d.get("idade_boletim_dias"))
        self.assertGreaterEqual(d["idade_boletim_dias"], 0)
        self.assertEqual(d["qualificacao_anual_resumo"]["ano_referencia"], "2025")
        self.assertEqual(d["pbp_resumo"]["ano_referencia"], "2025")

        by_code = {p["codigo"]: p for p in d["pontos"]}
        expected_codes = {
            "RO0007", "RO0008", "RO0001", "RO0002", "RO0004", "RO0003",
            "RO0009", "RO0010", "RO0011", "RO0012", "RO0014", "RO0013",
        }
        self.assertEqual(set(by_code.keys()), expected_codes)

        # Confere correção oficial da grafia em RO0009 e qualificação 2025 atualizada
        self.assertIn("Maria Amália", by_code["RO0009"]["localizacao"])
        self.assertEqual(by_code["RO0007"]["ano_qualificacao"], "2025")
        self.assertEqual(by_code["RO0007"]["categoria_anual"], "Boa")
        self.assertEqual(by_code["RO0007"]["pbp_anual_pct"], 100.0)
        self.assertEqual(by_code["RO0010"]["categoria_anual"], "Ótima")
        self.assertEqual(by_code["RO0003"]["categoria_anual"], "Má")
        self.assertEqual(by_code["RO0003"]["pbp_anual_pct"], 43.0)
        self.assertEqual(by_code["RO0013"]["categoria_anual"], "Péssima")
        self.assertEqual(by_code["RO0013"]["pbp_anual_pct"], 33.0)

        # Confere histórico do ano corrente e anos anteriores
        self.assertGreaterEqual(h["ano_corrente"]["total_campanhas"], 24)
        for yr in ("2023", "2024", "2025", "2026"):
            self.assertIn(yr, h["anos_resumo"])

    def test_recent_trend_classification(self):
        # 5/5 próprias estável
        c, _ = baln.compute_recent_trend([{"status": "PRÓPRIA"}] * 10)
        self.assertEqual(c, "estavel_propria")
        # Melhora recente: 5 impróprias -> 5 próprias
        c, _ = baln.compute_recent_trend([{"status": "IMPRÓPRIA"}] * 5 + [{"status": "PRÓPRIA"}] * 5)
        self.assertEqual(c, "melhora")
        # Piora recente: 5 próprias -> 5 impróprias
        c, _ = baln.compute_recent_trend([{"status": "PRÓPRIA"}] * 5 + [{"status": "IMPRÓPRIA"}] * 5)
        self.assertEqual(c, "piora")
        # Estável imprópria
        c, _ = baln.compute_recent_trend([{"status": "IMPRÓPRIA"}] * 10)
        self.assertEqual(c, "estavel_impropria")

    def test_simulated_failure_preserves_last_good_bulletin_with_age(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            data_dir = td_path / "data"
            data_dir.mkdir(parents=True, exist_ok=True)

            seed = {
                "orgao": "Instituto Estadual do Ambiente - INEA",
                "boletim_numero": "24",
                "data_amostragem": "08/12/2026",
                "data_coleta_iso": "2026-12-08",
                "data_coleta_br": "08/12/2026",
                "total_pontos": 12,
                "total_proprias": 7,
                "total_improprias": 5,
                "pontos": [{"codigo": "RO0007", "praia": "Praia das Tartarugas", "status": "PRÓPRIA"}],
            }
            (data_dir / "balneabilidade.json").write_text(
                json.dumps(seed, ensure_ascii=False), encoding="utf-8"
            )

            with mock.patch.object(baln, "_open_url_with_proxy", side_effect=RuntimeError("Simulação HTTP 503 INEA")):
                res = baln.sync_portal_balneabilidade(data_dir=data_dir)

            self.assertEqual(res["data_amostragem"], "08/12/2026")
            self.assertEqual(len(res["pontos"]), 1)
            self.assertFalse(res["portal_conectado"])
            self.assertFalse(res["coleta_status"]["atualizado_ok"])
            self.assertEqual(res["coleta_status"]["status"], "erro_mantendo_cache")
            self.assertIn("503", res["coleta_status"]["erro"])
            self.assertIsNotNone(res["idade_boletim_dias"])
            self.assertGreaterEqual(res["idade_boletim_dias"], 1)

            # Confirma persistência no disco sem corromper o JSON
            saved = json.loads((data_dir / "balneabilidade.json").read_text(encoding="utf-8"))
            self.assertEqual(saved["data_coleta_iso"], "2026-12-08")
            self.assertFalse(saved["coleta_status"]["atualizado_ok"])


if __name__ == "__main__":
    unittest.main()
