import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPanoramaClimateData } from '../src/services/panoramaClimateMetrics.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const histPath = path.resolve(__dirname, '../data/historico_estacoes.json');
const hist = JSON.parse(fs.readFileSync(histPath, 'utf-8'));

test('Dia único 01/08/2026 retorna série horária (24h) com temperatura, umidade, pressão e vento sustentado + rajadas', () => {
  const res = buildPanoramaClimateData(
    hist.resumo_diario,
    hist.registros_horarios,
    '2026-08-01',
    '2026-08-01'
  );
  assert.ok(res, 'Panorama deve retornar objeto válido');
  assert.equal(res.granularity, 'hourly');
  assert.equal(res.series.length, 24);
  assert.equal(res.labelPeriodo, '01/08/2026 (Dia Único)');

  // Temperatura
  assert.equal(res.minTemp, 17.5);
  assert.equal(res.maxTemp, 25.7);
  assert.ok(res.avgTemp !== null && res.avgTemp > 17.5 && res.avgTemp < 25.7);

  // Umidade
  assert.ok(res.minHumidity !== null && res.maxHumidity !== null && res.avgHumidity !== null);
  assert.ok(res.minHumidity <= res.avgHumidity && res.avgHumidity <= res.maxHumidity);

  // Pressão
  assert.equal(res.minPressure, 1017.7);
  assert.equal(res.maxPressure, 1021.8);
  assert.equal(res.avgPressure, 1019.5);
  assert.equal(res.pressureDelta, 4.1);

  // Vento sustentado + Rajada
  assert.equal(res.avgWind, 27.1);
  assert.equal(res.maxWind, 42.8);
  assert.equal(res.maxGust, 51.5);
  assert.ok(res.maxGust >= res.maxWind);
  assert.equal(res.predominantWindDir, 'NNE');

  // Ranking por estação inclui vento sustentado + rajada
  const praiamar = res.rankingEstacoes.find((s) => s.code === 'ICASIM5');
  assert.ok(praiamar, 'Estação ICASIM5 deve constar no ranking');
  assert.ok(praiamar.vento_max_kmh > 0, 'Estação deve incluir vento sustentado máximo');
  assert.ok(praiamar.rajada_max_kmh >= praiamar.vento_max_kmh);
});

test('Mês completo Agosto/2026 retorna série diária (31 dias) com extremos de temp, umidade, pressão e vento+rajadas', () => {
  const res = buildPanoramaClimateData(
    hist.resumo_diario,
    hist.registros_horarios,
    '2026-08-01',
    '2026-08-31'
  );
  assert.ok(res);
  assert.equal(res.granularity, 'daily');
  assert.equal(res.series.length, 31);
  assert.equal(res.totalDias, 31);
  assert.ok(res.minTemp !== null && res.maxTemp !== null && res.maxTemp > res.minTemp);
  assert.ok(res.minHumidity !== null && res.maxHumidity !== null && res.maxHumidity > res.minHumidity);
  assert.ok(res.minPressure !== null && res.maxPressure !== null && res.maxPressure > res.minPressure);
  assert.ok(res.avgWind !== null && res.avgWind > 0);
  assert.ok(res.maxWind > 0 && res.maxGust >= res.maxWind);
  assert.ok(res.maxWindInfo.includes('km/h'));
  assert.ok(res.gustInfo.includes('km/h'));
});

test('Degradação segura quando faltam registros horários ou campos atmosféricos opcionais', () => {
  const minimalDaily = [
    {
      data_iso: '2026-12-10',
      data_br: '10/12/2026',
      chuva_total_media_mm: 5.0,
      vento_vel_media_kmh: 12.0,
      vento_vel_max_kmh: 22.5,
      vento_rajada_max_kmh: 34.0,
      temp_min_c: 21.0,
      temp_max_c: 30.0,
      estacoes_totais_dia: {
        IRIODA17: { nome: 'Praia da Tartaruga', chuva_mm: 5.0, vento_max_kmh: 22.5, rajada_max_kmh: 34.0, ativa: true },
      },
    },
  ];
  const res = buildPanoramaClimateData(minimalDaily, [], '2026-12-10', '2026-12-10');
  assert.ok(res);
  assert.equal(res.granularity, 'daily');
  assert.equal(res.minHumidity, null);
  assert.equal(res.avgPressure, null);
  assert.equal(res.maxWind, 22.5);
  assert.equal(res.maxGust, 34.0);
  assert.equal(res.rankingEstacoes[0].vento_max_kmh, 22.5);
  assert.equal(res.rankingEstacoes[0].rajada_max_kmh, 34.0);
});
