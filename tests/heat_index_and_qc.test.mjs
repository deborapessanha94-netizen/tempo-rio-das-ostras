import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHeatIndexBreakdown,
  computeRothfuszHeatIndexC,
  computeSteadmanSensacaoC,
  recomputeLiveHeatIndices,
} from '../src/services/heatIndex.ts';
import { evaluateStationsQc } from '../src/services/stationQcEngine.ts';

const NOAA_WPC_GRID = [
  [26.0, 70, 26.5],
  [28.0, 40, 27.7],
  [28.0, 60, 29.4],
  [28.0, 80, 32.1],
  [28.0, 90, 34.0],
  [28.0, 100, 36.4],
  [30.0, 40, 29.7],
  [30.0, 60, 32.8],
  [30.0, 80, 37.7],
  [30.0, 90, 40.8],
  [30.0, 100, 44.4],
  [32.0, 40, 32.3],
  [32.0, 60, 37.1],
  [32.0, 80, 44.4],
  [32.0, 100, 54.2],
  [34.0, 40, 35.4],
  [34.0, 60, 42.2],
  [34.0, 80, 52.2],
  [35.0, 10, 31.9],
  [36.0, 40, 39.1],
  [36.0, 60, 48.1],
  [36.0, 80, 61.2],
  [38.0, 40, 43.4],
  [38.0, 60, 55.0],
  [39.0, 55, 55.0], // Caso obrigatório Cantagalo 19/12/2026
  [40.0, 40, 48.3],
  [40.0, 60, 62.6],
];

test('Grade NOAA WPC (28°C–40°C x 40%–100% + ajustes UR baixa/alta) bate com tolerância <= 0.1°C', () => {
  for (const [tc, rh, expected] of NOAA_WPC_GRID) {
    const got = computeRothfuszHeatIndexC(tc, rh);
    assert.ok(got !== null, `Retorno nulo em T=${tc} RH=${rh}`);
    assert.ok(
      Math.abs(got - expected) <= 0.1,
      `Divergência NOAA em T=${tc}°C RH=${rh}%: obtido=${got}, esperado=${expected}`
    );
  }
});

test('Caso 39,0°C + 55% = 55,0°C (131,0°F) via Rothfusz direto', () => {
  const b = computeHeatIndexBreakdown(39.0, 55);
  assert.ok(b);
  assert.equal(b.officialWpcC, 55.0);
  assert.equal(b.officialWpcF, 131.0);
  assert.equal(b.methodUsed, 'rothfusz_direto');
});

test('Steadman (T/UR/vento) se diferencia do IC NOAA quando há vento', () => {
  const calmo = computeSteadmanSensacaoC(32, 70, 0);
  const vento = computeSteadmanSensacaoC(32, 70, 25);
  assert.ok(calmo !== null && vento !== null);
  assert.ok(vento < calmo);
});

test('QC sinaliza Cantagalo (19/12/2026) como divergente, preserva dados brutos e usa Costazul como pico aprovado', () => {
  const nowMs = Date.parse('2026-12-19T16:45:00Z'); // 13:45 BRT
  const stations = [
    {
      codigo: 'IRIODA17',
      nome_curto: 'Praia da Tartaruga',
      categoria: 'pws',
      online: true,
      temp_atual: 32.7,
      umidade_atual: 69,
      vento_atual: 11.5,
      temp_max_hoje: 32.8,
      hora_temp_max_hoje: '13:40',
      ic_max_hoje: 42.1,
      hora_ic_max_hoje: '13:40',
      temp_pico_ic_hoje: 32.7,
      ur_pico_ic_hoje: 69,
      sensacao_atual: 42.2,
      sensacao_max_hoje: 42.2,
      ultima_leitura: '2026-12-19 13:44:00',
      temp_curva_hoje: [
        { hora: '11:00', temp: 31.5 },
        { hora: '12:00', temp: 31.6 },
        { hora: '13:00', temp: 31.8 },
      ],
    },
    {
      codigo: 'IRIODA6',
      nome_curto: 'Escola Jacinto (Costazul)',
      categoria: 'pws',
      online: true,
      temp_atual: 33.3,
      umidade_atual: 66,
      vento_atual: 2.1,
      temp_max_hoje: 35.2,
      hora_temp_max_hoje: '11:49',
      ic_max_hoje: 48.5,
      hora_ic_max_hoje: '11:49',
      temp_pico_ic_hoje: 35.1,
      ur_pico_ic_hoje: 66,
      sensacao_atual: 45.9,
      sensacao_max_hoje: 49.8,
      ultima_leitura: '2026-12-19 13:44:00',
      temp_curva_hoje: [
        { hora: '11:00', temp: 33.9 },
        { hora: '12:00', temp: 33.9 },
        { hora: '13:00', temp: 33.3 },
      ],
    },
    {
      codigo: 'IRIODA16',
      nome_curto: 'Cantagalo',
      categoria: 'pws',
      online: true,
      temp_atual: 39.0,
      umidade_atual: 55,
      vento_atual: 2.9,
      temp_max_hoje: 39.2,
      hora_temp_max_hoje: '13:14',
      ic_max_hoje: 55.0,
      hora_ic_max_hoje: '13:44',
      temp_pico_ic_hoje: 39.0,
      ur_pico_ic_hoje: 55,
      sensacao_atual: 56.5,
      sensacao_max_hoje: 56.5,
      ultima_leitura: '2026-12-19 13:44:00',
      temp_curva_hoje: [
        { hora: '11:00', temp: 37.1 },
        { hora: '12:00', temp: 38.2 },
        { hora: '13:00', temp: 38.4 },
      ],
    },
  ];

  const qc = evaluateStationsQc({
    stations,
    nowMs,
    refTempNowC: 33.0,
    refTmaxTodayC: 33.5,
  });

  assert.equal(qc.byCode.IRIODA16.status, 'divergente');
  assert.equal(qc.byCode.IRIODA16.aprovada, false);
  assert.equal(qc.byCode.IRIODA16.feels_like_wu_sinalizado, true);
  assert.equal(qc.byCode.IRIODA16.temp_bruta_c, 39.0);
  assert.equal(qc.byCode.IRIODA17.status, 'ok');
  assert.equal(qc.byCode.IRIODA6.status, 'ok');

  // Recomputação ao vivo com datas ajustadas para hoje (recomputeLiveHeatIndices usa Date.now())
  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const hhNow = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
  const liveStations = stations.map((s) => ({
    ...s,
    ultima_leitura: `${todayIso} ${hhNow}:00`,
  }));

  const res = recomputeLiveHeatIndices({
    acumulados: { atualizacao: `${todayIso} ${hhNow}:00`, resumo: {}, estacoes: liveStations },
    openMeteo: { current: { temperature_2m: 33.0, relative_humidity_2m: 66 }, hourly: { time: [], temperature_2m: [], relative_humidity_2m: [] } },
  });

  assert.ok(res);
  assert.equal(res.agora.maior_pico_hoje?.codigo, 'IRIODA6');
  assert.equal(res.agora.maior_pico_hoje?.ic_max_c, 48.5);
  assert.equal(res.agora.pico_sinalizado_excluido?.codigo, 'IRIODA16');
  assert.equal(res.agora.pico_sinalizado_excluido?.ic_max_c, 55.0);
  const cant = res.agora.estacoes_tempo_real.find((e) => e.codigo === 'IRIODA16');
  assert.equal(cant?.feels_like_wu_sinalizado, true);
  assert.equal(cant?.temp_c, 39.0);
});

test('QC lida com estação offline, leitura velha, pico isolado e ausência de referência sem quebrar', () => {
  const nowMs = Date.parse('2026-12-19T16:45:00Z');
  const qc = evaluateStationsQc({
    stations: [
      { codigo: 'IRIODA17', online: true, temp_atual: 30.0, umidade_atual: 70, ultima_leitura: '2026-12-19 10:00:00' },
      { codigo: 'IRIODA15', online: false, temp_atual: null, umidade_atual: null, ultima_leitura: 'Offline' },
    ],
    nowMs,
  });
  assert.equal(qc.byCode.IRIODA17.status, 'offline');
  assert.equal(qc.byCode.IRIODA15.status, 'offline');
  assert.equal(qc.summary.metodo_agregacao, 'limitado_sem_estacoes_aprovadas');
});
