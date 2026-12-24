import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import prevots_service as pv


class TestPrevotsService(unittest.TestCase):
    def test_parse_html_validity_levels_and_discussion(self):
        sample = """
        <article>
          <img src="https://prevots.org/wp-content/uploads/previsao/previsao.png?v=123" />
          <p>Válido: 12Z 22/12/2026 a 12Z 23/12/2026</p>
          <p>Nível 2 previsto para o sul e Campanha do RS.</p>
          <p>Nível 1 previsto para o litoral do RJ, incluindo Rio das Ostras/RJ e Macaé/RJ.</p>
          <p>Discussão: Forte aquecimento e água precipitável &gt; 40 mm favorecem tempestades com rajadas de vento e granizo no Sudeste.</p>
        </article>
        """
        parsed = pv.parse_prevots_html(sample)
        self.assertEqual(parsed["validade_inicio_utc"].strftime("%Y-%m-%dT%H:%MZ"), "2026-12-22T12:00Z")
        self.assertEqual(parsed["validade_fim_utc"].strftime("%Y-%m-%dT%H:%MZ"), "2026-12-23T12:00Z")
        self.assertEqual(len(parsed["niveis_ativos"]), 2)
        self.assertTrue(parsed["niveis_ativos"][1]["cita_rio_das_ostras"])
        self.assertIn("água precipitável", parsed["discussao_paragrafos"][0])

    def test_parse_html_validity_valido_de_ate(self):
        sample = """
        <article>
          <p><strong>Válido de: </strong>12Z 23/12/2026 até 12Z 24/12/2026. Nível 2, no RS: Pelotas. Nível 1, no RS: Porto Alegre.</p>
          <p>Discussão Um máximo de escoamento com MLCAPE alto e CVV efetivo no Sul.</p>
        </article>
        """
        parsed = pv.parse_prevots_html(sample)
        self.assertEqual(parsed["validade_inicio_utc"].strftime("%Y-%m-%dT%H:%MZ"), "2026-12-23T12:00Z")
        self.assertEqual(parsed["validade_fim_utc"].strftime("%Y-%m-%dT%H:%MZ"), "2026-12-24T12:00Z")
        self.assertEqual(len(parsed["niveis_ativos"]), 2)
        self.assertEqual(parsed["niveis_ativos"][0]["nivel_num"], 2)
        self.assertEqual(parsed["niveis_ativos"][1]["nivel_num"], 1)
        self.assertEqual(len(parsed["discussao_paragrafos"]), 1)
        self.assertIn("MLCAPE", parsed["discussao_paragrafos"][0])

    def test_classify_map_colors(self):
        self.assertEqual(pv._classify_map_rgb(np.array([234, 234, 234])), -1)  # Sem nível
        self.assertEqual(pv._classify_map_rgb(np.array([212, 230, 201])), 0)   # Tempestades
        self.assertEqual(pv._classify_map_rgb(np.array([248, 245, 70])), 1)    # Nível 1
        self.assertEqual(pv._classify_map_rgb(np.array([245, 165, 55])), 2)    # Nível 2
        self.assertEqual(pv._classify_map_rgb(np.array([230, 60, 60])), 3)     # Nível 3
        self.assertEqual(pv._classify_map_rgb(np.array([230, 60, 230])), 4)    # Nível 4

    def test_live_json_valid_and_honest_experimental_framing(self):
        jpath = ROOT / "data" / "prevots.json"
        wpath = ROOT / "img" / "prevots_mapa_atual.webp"
        self.assertTrue(jpath.exists(), "data/prevots.json deve existir")
        self.assertTrue(wpath.exists(), "img/prevots_mapa_atual.webp deve existir")
        self.assertLess(wpath.stat().st_size, 450_000, "WebP otimizado não deve pesar o repositório")

        d = json.loads(jpath.read_text(encoding="utf-8"))
        self.assertTrue(d["carater_experimental"])
        self.assertIn("NÃO é aviso", d["aviso_enquadramento"])
        self.assertEqual(d["url_oficial"], "https://prevots.org/previsao-convectiva/")
        self.assertTrue(d["emissao_utc"].endswith("Z"))
        self.assertIn("BRT", d["emissao_brt"])
        self.assertTrue(d["validade_inicio_utc"].endswith("Z"))
        self.assertTrue(d["validade_fim_utc"].endswith("Z"))
        self.assertIn("BRT", d["validade_rotulo"])
        self.assertEqual(d["rio_das_ostras"]["metodo_determinacao"], "interpretacao_visual_mapa")
        self.assertTrue(d["rio_das_ostras"]["leitura_mapa_detalhes"]["calibrado"])
        self.assertEqual(d["rio_das_ostras"]["nivel_num"], 0)
        self.assertEqual(d["rio_das_ostras"]["nivel_codigo"], "tempestades")
        self.assertGreater(len(d["glossario_termos_citados"]), 0)

    def test_simulated_failure_and_expired_forecast(self):
        with tempfile.TemporaryDirectory() as td:
            data_dir = Path(td) / "data"
            data_dir.mkdir(parents=True, exist_ok=True)
            expired_seed = {
                "fonte": "PREVOTS — Previsão Experimental de Tempo Severo",
                "emissao_utc": "2026-12-20T15:00:00Z",
                "emissao_brt": "20/12/2026 12:00 BRT",
                "validade_inicio_utc": "2026-12-20T12:00:00Z",
                "validade_fim_utc": "2026-12-21T12:00:00Z",
                "validade_fim_brt": "21/12/2026 09:00 BRT",
                "validade_rotulo": "12Z 20/12/2026 a 12Z 21/12/2026",
                "vigente": True,
                "expirada": False,
                "rio_das_ostras": {"nivel_num": 2, "nivel_codigo": "nivel_2"},
            }
            (data_dir / "prevots.json").write_text(
                json.dumps(expired_seed, ensure_ascii=False), encoding="utf-8"
            )

            with mock.patch.object(pv, "_open_prevots_url", side_effect=RuntimeError("Simulação HTTP 503 PREVOTS")):
                res = pv.sync_prevots(data_dir=data_dir)

            # Previsão anterior mantida, marcada como NÃO atualizada e automaticamente marcada como VENCIDA
            self.assertFalse(res["coleta_status"]["atualizado_ok"])
            self.assertEqual(res["coleta_status"]["status"], "erro_mantendo_cache")
            self.assertIn("503", res["coleta_status"]["erro"])
            self.assertTrue(res["expirada"], "Previsão vencida deve sair do destaque automaticamente")
            self.assertFalse(res["vigente"])


if __name__ == "__main__":
    unittest.main()
