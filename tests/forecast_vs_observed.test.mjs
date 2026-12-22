import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForecastVsObservedSummary } from '../src/services/forecastVsObserved.ts';

function makeHourlyPoints(dateIso, dayLabel, overrides = {}) {
  const pts = [];
  for (let h = 0; h < 24; h++) {
    const hh = String(h).padStart(2, '0');
    // Diurnal temp curve: min ~22 at 05h, max ~31 at 14h
    const baseTemp = 22 + 9 * Math.max(0, Math.sin(((h - 5) / 18) * Math.PI));
    const rainMm = overrides.rainByHour ? (overrides.rainByHour[h] ?? 0) : (h === 16 ? 6.0 : h === 17 ? 4.0 : 0);
    const windKmh = overrides.windByHour?.[h] ?? (h >= 12 && h <= 16 ? 24 : 14);
    const windGustKmh = overrides.gustByHour?.[h] ?? windKmh + 10;
    const humidity = overrides.humByHour?.[h] ?? (h >= 12 && h <= 15 ? 65 : 80);
    const pressureHpa = overrides.pressByHour?.[h] ?? 1013.5;
    pts.push({
      isoTime: `${dateIso}T${hh}:00`,
      hour: `${hh}:00`,
      dayLabel,
      temp: Math.round(baseTemp * 10) / 10,
      feelsLike: Math.round((baseTemp + 2.5) * 10) / 10,
      rainProb: rainMm > 0 ? 70 : 10,
      rainMm,
      windKmh,
      windGustKmh,
      windDir: 'NE',
      windDirDeg: 45,
      humidity,
      uv: h >= 10 && h <= 15 ? 8 : 0,
      pressureHpa,
    });
  }
  return pts;
}

function makeIsoBrt(dateIso, hh, mm = 0) {
  return Date.parse(`${dateIso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00-03:00`);
}

test('calcula as 6 variaveis (temp, chuva, vento, umidade, indice de calor, pressao) e recorte parcial do dia', () => {
  const dateIso = '2026-12-21';
  const nowMs = makeIsoBrt(dateIso, 14, 30);
  const allHourlyPoints = makeHourlyPoints(dateIso, '21/12', {
    rainByHour: { 10: 2.0, 11: 3.0, 17: 10.0 }, // 5mm ate 14h, 15mm no dia inteiro
  });

  const acumulados = {
    estacoes: [
      {
        codigo: 'IRIODA17',
        nome: 'Praia da Tartaruga',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-21T14:20:00-03:00',
        temp_atual: 31.2,
        temp_min_hoje: 22.4,
        temp_max_hoje: 31.2,
        umidade_atual: 68,
        vento_atual: 22,
        vento_max_hoje: 24,
        rajada_atual: 33,
        rajada_max_hoje: 34,
        pressao_atual: 1013.2,
        chuva_hoje: 5.4,
        temp_curva_hoje: [
          { hora: '06:00', temp: 22.5 },
          { hora: '10:00', temp: 28.0 },
          { hora: '14:00', temp: 31.2 },
          { hora: '18:00', temp: 29.0 }, // futuro ignorado pelo cutoff 14:30
        ],
      },
      {
        codigo: 'IRIODA6',
        nome: 'Costazul',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-21T14:22:00-03:00',
        temp_atual: 31.6,
        temp_min_hoje: 22.6,
        temp_max_hoje: 31.6,
        umidade_atual: 66,
        vento_atual: 20,
        vento_max_hoje: 22,
        rajada_atual: 31,
        rajada_max_hoje: 32,
        pressao_atual: 1013.8,
        chuva_hoje: 4.8,
        temp_curva_hoje: [
          { hora: '06:00', temp: 22.8 },
          { hora: '14:00', temp: 31.6 },
        ],
      },
      {
        codigo: 'IRIODA24',
        nome: 'Centro',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-21T14:25:00-03:00',
        temp_atual: 31.0,
        temp_min_hoje: 22.2,
        temp_max_hoje: 31.0,
        umidade_atual: 69,
        vento_atual: 19,
        vento_max_hoje: 21,
        rajada_atual: 29,
        rajada_max_hoje: 30,
        pressao_atual: 1013.4,
        chuva_hoje: 5.0,
      },
    ],
  };

  const historico = {
    registros_horarios: [
      { data_iso: dateIso, horario: '06:00', temp_media_c: 22.6, umidade_media_pct: 81, pressao_media_hpa: 1014.0, chuva_mm_hora: 0, vento_velocidade_kmh: 12 },
      { data_iso: dateIso, horario: '10:00', temp_media_c: 28.0, umidade_media_pct: 74, pressao_media_hpa: 1013.8, chuva_mm_hora: 2.2, vento_velocidade_kmh: 16 },
      { data_iso: dateIso, horario: '11:00', temp_media_c: 29.4, umidade_media_pct: 71, pressao_media_hpa: 1013.5, chuva_mm_hora: 2.9, vento_velocidade_kmh: 18 },
      { data_iso: dateIso, horario: '14:00', temp_media_c: 31.2, umidade_media_pct: 68, pressao_media_hpa: 1013.2, chuva_mm_hora: 0, vento_velocidade_kmh: 22 },
    ],
  };

  const result = buildForecastVsObservedSummary({
    allHourlyPoints,
    boletimMeta: {
      dias_resumo: [{ data_iso: dateIso, pilares: { temp: { val: '22° a 31°C' }, umid: { val: '65% a 85%' } } }],
    },
    acumulados,
    historico,
    nowMs,
  });

  assert.equal(result.dateIso, dateIso);
  assert.equal(result.dateBr, '21/12/2026');
  assert.equal(result.cutoffHhmm, '14:30');
  assert.equal(result.isPartialDay, true);
  assert.equal(result.approvedStationsCount, 3);
  assert.equal(result.excludedStationNotes.length, 0);

  // All 6 variables present in expected order
  assert.deepEqual(
    result.variables.map((v) => v.id),
    ['temp', 'rain', 'wind', 'humidity', 'heat_index', 'pressure']
  );

  const byId = Object.fromEntries(result.variables.map((v) => [v.id, v]));
  assert.equal(byId.temp.status, 'dentro');
  assert.equal(byId.rain.status, 'dentro');
  assert.ok(byId.rain.fullDayForecastNote && byId.rain.fullDayForecastNote.includes('15,0 mm'), 'deve informar total previsto do dia inteiro');
  assert.equal(byId.wind.status, 'dentro');
  assert.equal(byId.humidity.status, 'dentro');
  assert.equal(byId.pressure.status, 'dentro');
  assert.notEqual(byId.heat_index.observedNum, null);

  // Hourly series has 24 points; future hours (>14h) must not fabricate observed values
  assert.equal(result.hourlySeries.length, 24);
  assert.notEqual(result.hourlySeries[14].tempObs, null);
  assert.equal(result.hourlySeries[15].tempObs, null);
  assert.equal(result.hourlySeries[18].tempObs, null);
  assert.equal(result.hourlySeries[20].rainObs, null);
});

test('exclui estacao divergente no QC (caso Cantagalo 39,0C / 55%) da temperatura e indice de calor observados', () => {
  const dateIso = '2026-12-19';
  const nowMs = makeIsoBrt(dateIso, 13, 50);
  const allHourlyPoints = makeHourlyPoints(dateIso, '19/12');

  const acumulados = {
    estacoes: [
      {
        codigo: 'IRIODA17',
        nome: 'Praia da Tartaruga',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-19T13:44:00-03:00',
        temp_atual: 32.0,
        temp_max_hoje: 32.2,
        temp_min_hoje: 23.0,
        umidade_atual: 68,
        vento_atual: 18,
        rajada_atual: 26,
      },
      {
        codigo: 'IRIODA6',
        nome: 'Escola Jacinto / Costazul',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-19T13:44:00-03:00',
        temp_atual: 32.4,
        temp_max_hoje: 32.6,
        temp_min_hoje: 23.2,
        umidade_atual: 66,
        vento_atual: 16,
        rajada_atual: 24,
      },
      {
        codigo: 'IRIODA24',
        nome: 'Centro',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-19T13:44:00-03:00',
        temp_atual: 32.2,
        temp_max_hoje: 32.4,
        temp_min_hoje: 23.1,
        umidade_atual: 67,
        vento_atual: 15,
        rajada_atual: 22,
      },
      {
        codigo: 'IRIODA16',
        nome: 'Cantagalo / Extensao do Bosque',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-19T13:44:00-03:00',
        temp_atual: 39.0,
        temp_max_hoje: 39.2,
        temp_min_hoje: 24.0,
        umidade_atual: 55,
        vento_atual: 8,
        rajada_atual: 12,
      },
    ],
  };

  const result = buildForecastVsObservedSummary({
    allHourlyPoints,
    boletimMeta: {
      dias_resumo: [{ data_iso: dateIso, pilares: { temp: { val: '23° a 33°C' } } }],
    },
    acumulados,
    nowMs,
  });

  assert.equal(result.approvedStationsCount, 3, 'somente as 3 estacoes coerentes devem ser aprovadas');
  assert.ok(
    result.excludedStationNotes.some((n) => n.includes('Cantagalo')),
    'Cantagalo deve aparecer explicitamente na lista de exclusoes do QC'
  );

  const tempCard = result.variables.find((v) => v.id === 'temp');
  const heatCard = result.variables.find((v) => v.id === 'heat_index');
  assert.ok(tempCard && tempCard.observedNum !== null && tempCard.observedNum < 34, `temp observada nao pode ser contaminada por 39C: ${tempCard?.observedNum}`);
  assert.ok(heatCard && heatCard.observedNum !== null && heatCard.observedNum < 44, `HI observado nao pode virar 55C por causa de Cantagalo: ${heatCard?.observedNum}`);
});

test('sinaliza chuva e vento acima do previsto quando observacao excede a tolerancia', () => {
  const dateIso = '2026-12-21';
  const nowMs = makeIsoBrt(dateIso, 23, 30);
  const allHourlyPoints = makeHourlyPoints(dateIso, '21/12', {
    rainByHour: { 15: 4.0 },
    windByHour: { 15: 18 },
    gustByHour: { 15: 25 },
  });

  const acumulados = {
    estacoes: [
      {
        codigo: 'IRIODA17',
        nome: 'Praia da Tartaruga',
        categoria: 'pws',
        online: true,
        ultima_leitura: '2026-12-21T23:20:00-03:00',
        temp_atual: 25.0,
        umidade_atual: 85,
        vento_atual: 38,
        vento_max_hoje: 40,
        rajada_atual: 62,
        rajada_max_hoje: 62,
        chuva_hoje: 24.0,
      },
    ],
  };

  const result = buildForecastVsObservedSummary({
    allHourlyPoints,
    acumulados,
    nowMs,
  });

  assert.equal(result.isPartialDay, false);
  const rainCard = result.variables.find((v) => v.id === 'rain');
  const windCard = result.variables.find((v) => v.id === 'wind');
  assert.equal(rainCard?.status, 'acima');
  assert.equal(windCard?.status, 'acima');
});

test('degrada com seguranca sem excecoes quando faltam estacoes e historico', () => {
  const dateIso = '2026-12-21';
  const nowMs = makeIsoBrt(dateIso, 12, 0);
  const allHourlyPoints = makeHourlyPoints(dateIso, '21/12');

  const result = buildForecastVsObservedSummary({
    allHourlyPoints,
    acumulados: null,
    historico: null,
    boletimMeta: null,
    nowMs,
  });

  assert.equal(result.variables.length, 6);
  for (const v of result.variables) {
    assert.equal(v.status, 'sem_dado');
    assert.equal(v.observedDisplay, '--');
  }
});
