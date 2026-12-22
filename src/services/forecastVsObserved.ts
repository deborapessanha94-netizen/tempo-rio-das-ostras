/**
 * Motor de comparação Previsto × Realizado (Observado) para todas as variáveis
 * meteorológicas de Rio das Ostras: Temperatura, Chuva, Vento & Rajadas,
 * Umidade, Índice de Calor NOAA (sombra/vento fraco) e Pressão Atmosférica.
 *
 * Regras:
 * - Compara a previsão do mesmo recorte do dia (00h até a hora atual BRT) com
 *   o observado nas estações locais APROVADAS no controle de qualidade (QC).
 * - Preserva transparência: informa projeção do dia inteiro quando o dia ainda
 *   está em andamento e sinaliza quantas estações entraram no cálculo.
 * - Estação divergente/suspeita NÃO contamina temperatura nem Índice de Calor.
 */

import type { HourlyPoint } from '../components/HourlyChart';
import type { AcumuladosDataset, BoletimMetadata, HistoricoEstacoesDataset, OpenMeteoData } from './siteData';
import type { HeatIndicesDataset } from './heatIndex.ts';
import { computeRothfuszHeatIndexC } from './heatIndex.ts';
import { evaluateStationsQc, medianOf } from './stationQcEngine.ts';
import { getBrtDateParts } from './timezoneUtils.ts';

export type ComparisonStatus = 'dentro' | 'acima' | 'abaixo' | 'parcial' | 'sem_dado';

export interface ComparisonVariableCard {
  id: 'temp' | 'rain' | 'wind' | 'humidity' | 'heat_index' | 'pressure';
  label: string;
  unit: string;
  forecastDisplay: string;
  observedDisplay: string;
  forecastNum: number | null;
  observedNum: number | null;
  fullDayForecastNote?: string | null;
  deltaDisplay: string;
  deltaNum: number | null;
  status: ComparisonStatus;
  statusLabel: string;
  detailLine: string;
  accentHex: string;
}

export interface HourlyComparePoint {
  hora: string; // "00:00" .. "23:00"
  tempPrev: number | null;
  tempObs: number | null;
  rainPrev: number | null;
  rainObs: number | null;
  windPrev: number | null;
  windObs: number | null;
}

export interface ForecastVsObservedDataset {
  dateIso: string;
  dateBr: string;
  cutoffHhmm: string;
  isPartialDay: boolean;
  periodBadge: string;
  approvedStationsCount: number;
  totalEvaluatedStations: number;
  approvedStationNames: string[];
  excludedStationNotes: string[];
  variables: ComparisonVariableCard[];
  hourlySeries: HourlyComparePoint[];
  sourcesFooter: string;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function fmtDelta(delta: number | null, unit: string, decimals = 1): string {
  if (delta === null || !Number.isFinite(delta)) return 'Sem base';
  const sign = delta > 0 ? '+' : '';
  const body = decimals === 0 ? String(Math.round(delta)) : delta.toFixed(decimals).replace('.', ',');
  return `${sign}${body}${unit}`;
}

function classifyDelta(
  delta: number | null,
  tolerance: number,
  isPartial = false
): { status: ComparisonStatus; label: string } {
  if (delta === null || !Number.isFinite(delta)) {
    return { status: 'sem_dado', label: 'Sem leitura local' };
  }
  if (Math.abs(delta) <= tolerance) {
    return { status: 'dentro', label: 'Dentro do previsto' };
  }
  if (delta > tolerance) {
    return { status: 'acima', label: 'Acima do previsto' };
  }
  return {
    status: isPartial ? 'parcial' : 'abaixo',
    label: isPartial ? 'Abaixo (dia em curso)' : 'Abaixo do previsto',
  };
}

function parseFirstTwoNumbers(raw?: string | null): [number | null, number | null] {
  if (!raw) return [null, null];
  const m = String(raw).match(/-?\d+(?:[.,]\d+)?/g);
  if (!m || !m.length) return [null, null];
  const n1 = Number(m[0].replace(',', '.'));
  const n2 = m.length >= 2 ? Number(m[1].replace(',', '.')) : null;
  return [Number.isFinite(n1) ? n1 : null, n2 !== null && Number.isFinite(n2) ? n2 : null];
}

export interface BuildForecastVsObservedInput {
  allHourlyPoints: HourlyPoint[];
  boletimMeta?: (BoletimMetadata & Record<string, any>) | null;
  acumulados?: AcumuladosDataset | null;
  historico?: HistoricoEstacoesDataset | null;
  liveHeat?: HeatIndicesDataset | null;
  openMeteo?: OpenMeteoData | null;
  nowMs?: number;
}

export function buildForecastVsObservedSummary(
  input: BuildForecastVsObservedInput
): ForecastVsObservedDataset {
  const nowMs = input.nowMs ?? Date.now();
  const nowBrt = getBrtDateParts(nowMs);
  const todayIso = nowBrt.dateIso;
  const todayBr = nowBrt.brShort;
  const todayShortLabel = todayBr.slice(0, 5); // "21/12"
  const cutoffHour = nowBrt.hour;
  const cutoffHhmm = nowBrt.hhmm;
  const isPartialDay = cutoffHour < 23;

  // 1. Filtra os pontos horários previstos de HOJE (00:00..23:00)
  const todayForecastHours = (input.allHourlyPoints || []).filter((p) => {
    const dl = String(p.dayLabel || '').trim();
    return dl === todayShortLabel || dl.startsWith(todayShortLabel);
  });
  const forecastUpToNow = todayForecastHours.filter((p) => {
    const hr = Number(String(p.hour || '').slice(0, 2));
    return Number.isFinite(hr) && hr <= cutoffHour;
  });
  const refForecastHours = forecastUpToNow.length ? forecastUpToNow : todayForecastHours;

  // 2. Controle de qualidade das estações (usa liveHeat se já calculado ou avalia na hora)
  const rawStations = input.acumulados?.estacoes || [];
  const pwsAll = rawStations.filter((s) => s.temp_atual != null || s.categoria === 'pws');
  const pluvioAll = rawStations.filter((s) => s.categoria !== 'inea');
  const todayBoletimDay = (input.boletimMeta?.dias_resumo || []).find((d: any) =>
    String(d?.data_iso || '').startsWith(todayIso)
  );
  const [bolTmin, bolTmax] = parseFirstTwoNumbers(todayBoletimDay?.pilares?.temp?.val);
  const [bolUmin, bolUmax] = parseFirstTwoNumbers(todayBoletimDay?.pilares?.umid?.val);

  const qcEval = evaluateStationsQc({
    stations: pwsAll,
    nowMs,
    refTempNowC: input.openMeteo?.current?.temperature_2m ?? null,
    refTmaxTodayC: bolTmax ?? input.liveHeat?.previsao_8dias_calor?.[0]?.t_max_c ?? null,
    refRhNowPct: input.openMeteo?.current?.relative_humidity_2m ?? null,
    refSourceLabel: 'Previsão municipal / Open-Meteo',
  });

  const approvedPws = pwsAll.filter((s) => {
    const q = qcEval.byCode[s.codigo];
    return q ? q.aprovada : s.online !== false && s.temp_atual != null;
  });
  const excludedNotes = qcEval.summary.estacoes_sinalizadas
    .filter((s) => s.status !== 'offline')
    .map((s) => `${s.nome} (${s.status_label})`);

  // Registros horários de HOJE em historico_estacoes.json (para chuva, vento, umidade e pressão observadas)
  const histHoursToday = (input.historico?.registros_horarios || []).filter(
    (r) => String(r.data_iso || '') === todayIso
  );
  const histDayToday = (input.historico?.resumo_diario || []).find(
    (r) => String(r.data_iso || '') === todayIso
  );

  // ============================================================================
  // 1. TEMPERATURA (°C)
  // ============================================================================
  const prevTempMinNow = refForecastHours.length ? round1(Math.min(...refForecastHours.map((p) => p.temp))) : bolTmin;
  const prevTempMaxNow = refForecastHours.length ? round1(Math.max(...refForecastHours.map((p) => p.temp))) : bolTmax;
  const prevTempMaxFull =
    bolTmax ?? (todayForecastHours.length ? round1(Math.max(...todayForecastHours.map((p) => p.temp))) : prevTempMaxNow);
  const prevTempMinFull =
    bolTmin ?? (todayForecastHours.length ? round1(Math.min(...todayForecastHours.map((p) => p.temp))) : prevTempMinNow);

  const obsTempMaxVals = approvedPws
    .map((s) => s.temp_max_hoje ?? s.temp_atual)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)))
    .map(Number);
  const obsTempMinVals = approvedPws
    .map((s) => s.temp_min_hoje ?? s.temp_atual)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)))
    .map(Number);

  const obsTempMax = obsTempMaxVals.length
    ? round1(medianOf(obsTempMaxVals)!)
    : histDayToday?.temp_max_c != null
      ? round1(Number(histDayToday.temp_max_c))
      : null;
  const obsTempMin = obsTempMinVals.length
    ? round1(medianOf(obsTempMinVals)!)
    : histDayToday?.temp_min_c != null
      ? round1(Number(histDayToday.temp_min_c))
      : null;

  const tempDelta = obsTempMax !== null && prevTempMaxNow !== null ? round1(obsTempMax - prevTempMaxNow) : null;
  const tempCls = classifyDelta(tempDelta, 1.5, isPartialDay);
  const tempCard: ComparisonVariableCard = {
    id: 'temp',
    label: 'Temperatura',
    unit: '°C',
    forecastDisplay:
      prevTempMinNow !== null && prevTempMaxNow !== null
        ? `${prevTempMinNow.toFixed(1).replace('.', ',')}° a ${prevTempMaxNow.toFixed(1).replace('.', ',')}°C`
        : '--',
    observedDisplay:
      obsTempMin !== null && obsTempMax !== null
        ? `${obsTempMin.toFixed(1).replace('.', ',')}° a ${obsTempMax.toFixed(1).replace('.', ',')}°C`
        : '--',
    forecastNum: prevTempMaxNow,
    observedNum: obsTempMax,
    fullDayForecastNote:
      isPartialDay && prevTempMinFull !== null && prevTempMaxFull !== null
        ? `Dia inteiro previsto: ${prevTempMinFull.toFixed(0)}° a ${prevTempMaxFull.toFixed(0)}°C`
        : null,
    deltaDisplay: fmtDelta(tempDelta, '°C (máx)'),
    deltaNum: tempDelta,
    status: tempCls.status,
    statusLabel: tempCls.label,
    detailLine: approvedPws.length
      ? `Mediana de ${approvedPws.length} estação(ões) aprovadas no QC`
      : 'Sem estação PWS aprovada no QC',
    accentHex: '#FF8244',
  };

  // ============================================================================
  // 2. CHUVA ACUMULADA (mm)
  // ============================================================================
  const prevRainNow = refForecastHours.length
    ? round1(refForecastHours.reduce((acc, p) => acc + Math.max(0, Number(p.rainMm || 0)), 0))
    : null;
  const prevRainFull = todayForecastHours.length
    ? round1(todayForecastHours.reduce((acc, p) => acc + Math.max(0, Number(p.rainMm || 0)), 0))
    : prevRainNow;

  const onlinePluvio = pluvioAll.filter((s) => s.online !== false && s.chuva_hoje != null && Number.isFinite(Number(s.chuva_hoje)));
  let obsRainAvg: number | null = null;
  let obsRainMax: number | null = null;
  let obsRainMaxName = '';
  if (onlinePluvio.length) {
    const vals = onlinePluvio.map((s) => Math.max(0, Number(s.chuva_hoje || 0)));
    obsRainAvg = round1(vals.reduce((a, b) => a + b, 0) / vals.length);
    const best = onlinePluvio.reduce((a, b) => (Number(b.chuva_hoje || 0) > Number(a.chuva_hoje || 0) ? b : a), onlinePluvio[0]);
    obsRainMax = round1(Math.max(0, Number(best.chuva_hoje || 0)));
    obsRainMaxName = best.nome_curto || best.nome;
  } else if (histDayToday?.chuva_total_media_mm != null) {
    obsRainAvg = round1(Number(histDayToday.chuva_total_media_mm));
    obsRainMax = histDayToday.chuva_maior_estacao_mm != null ? round1(Number(histDayToday.chuva_maior_estacao_mm)) : obsRainAvg;
    obsRainMaxName = histDayToday.chuva_maior_estacao_nome || '';
  }

  const rainDelta = obsRainAvg !== null && prevRainNow !== null ? round1(obsRainAvg - prevRainNow) : null;
  const rainTol = prevRainNow !== null && prevRainNow < 1 && (obsRainAvg ?? 0) < 1 ? 1.0 : 2.5;
  const rainCls = classifyDelta(rainDelta, rainTol, isPartialDay);
  const rainCard: ComparisonVariableCard = {
    id: 'rain',
    label: 'Chuva Acumulada',
    unit: ' mm',
    forecastDisplay: prevRainNow !== null ? `${prevRainNow.toFixed(1).replace('.', ',')} mm` : '--',
    observedDisplay: obsRainAvg !== null ? `${obsRainAvg.toFixed(1).replace('.', ',')} mm` : '--',
    forecastNum: prevRainNow,
    observedNum: obsRainAvg,
    fullDayForecastNote:
      isPartialDay && prevRainFull !== null && Math.abs(prevRainFull - (prevRainNow ?? 0)) >= 0.5
        ? `Total previsto no dia: ${prevRainFull.toFixed(1).replace('.', ',')} mm`
        : null,
    deltaDisplay: fmtDelta(rainDelta, ' mm'),
    deltaNum: rainDelta,
    status: rainCls.status,
    statusLabel: rainCls.label,
    detailLine:
      obsRainMax !== null && obsRainMax > 0
        ? `Maior ponto: ${obsRainMax.toFixed(1).replace('.', ',')} mm (${obsRainMaxName})`
        : onlinePluvio.length
          ? `Média de ${onlinePluvio.length} pluviômetros online (sem chuva hoje)`
          : 'Média da rede pluviométrica',
    accentHex: '#3B82F6',
  };

  // ============================================================================
  // 3. VENTO MÉDIO & RAJADAS (km/h)
  // ============================================================================
  const prevWindMaxNow = refForecastHours.length ? round1(Math.max(...refForecastHours.map((p) => p.windKmh || 0))) : null;
  const prevGustMaxNow = refForecastHours.length
    ? round1(Math.max(...refForecastHours.map((p) => p.windGustKmh ?? p.windKmh ?? 0)))
    : null;
  const prevGustMaxFull = todayForecastHours.length
    ? round1(Math.max(...todayForecastHours.map((p) => p.windGustKmh ?? p.windKmh ?? 0)))
    : prevGustMaxNow;

  const onlineWindSts = pwsAll.filter((s) => s.online !== false && (s.rajada_max_hoje != null || s.vento_max_hoje != null || s.vento_atual != null));
  let obsWindMax: number | null = null;
  let obsGustMax: number | null = null;
  let obsGustStation = '';
  if (onlineWindSts.length) {
    const wVals = onlineWindSts
      .map((s) => Number(s.vento_max_hoje ?? s.vento_atual ?? 0))
      .filter((v) => Number.isFinite(v));
    if (wVals.length) obsWindMax = round1(Math.max(...wVals));
    const bestG = onlineWindSts.reduce(
      (a, b) => (Number(b.rajada_max_hoje ?? b.rajada_atual ?? b.vento_max_hoje ?? 0) > Number(a.rajada_max_hoje ?? a.rajada_atual ?? a.vento_max_hoje ?? 0) ? b : a),
      onlineWindSts[0]
    );
    const gVal = Number(bestG.rajada_max_hoje ?? bestG.rajada_atual ?? bestG.vento_max_hoje ?? 0);
    if (Number.isFinite(gVal)) {
      obsGustMax = round1(gVal);
      obsGustStation = bestG.nome_curto || bestG.nome;
    }
  } else if (histDayToday?.vento_rajada_max_kmh != null) {
    obsGustMax = round1(Number(histDayToday.vento_rajada_max_kmh));
    obsWindMax = histDayToday.vento_vel_max_kmh != null ? round1(Number(histDayToday.vento_vel_max_kmh)) : null;
    obsGustStation = histDayToday.vento_rajada_max_estacao || '';
  }

  const gustDelta = obsGustMax !== null && prevGustMaxNow !== null ? round1(obsGustMax - prevGustMaxNow) : null;
  const windCls = classifyDelta(gustDelta, 6.0, isPartialDay);
  const windCard: ComparisonVariableCard = {
    id: 'wind',
    label: 'Vento & Rajadas',
    unit: ' km/h',
    forecastDisplay:
      prevWindMaxNow !== null && prevGustMaxNow !== null
        ? `${Math.round(prevWindMaxNow)} / raj. ${Math.round(prevGustMaxNow)} km/h`
        : '--',
    observedDisplay:
      obsGustMax !== null
        ? `${obsWindMax !== null ? `${Math.round(obsWindMax)} / ` : ''}raj. ${Math.round(obsGustMax)} km/h`
        : '--',
    forecastNum: prevGustMaxNow,
    observedNum: obsGustMax,
    fullDayForecastNote:
      isPartialDay && prevGustMaxFull !== null && prevGustMaxFull > (prevGustMaxNow ?? 0) + 3
        ? `Rajada prevista no dia: até ${Math.round(prevGustMaxFull)} km/h`
        : null,
    deltaDisplay: fmtDelta(gustDelta, ' km/h (raj.)', 0),
    deltaNum: gustDelta,
    status: windCls.status,
    statusLabel: windCls.label,
    detailLine: obsGustStation
      ? `Pico de rajada registrado em ${obsGustStation}`
      : 'Anemômetros da rede local',
    accentHex: '#10B981',
  };

  // ============================================================================
  // 4. UMIDADE RELATIVA (%)
  // ============================================================================
  const prevRhMinNow = refForecastHours.length ? Math.round(Math.min(...refForecastHours.map((p) => p.humidity))) : bolUmin;
  const prevRhMaxNow = refForecastHours.length ? Math.round(Math.max(...refForecastHours.map((p) => p.humidity))) : bolUmax;
  const prevRhAvgNow = refForecastHours.length
    ? Math.round(refForecastHours.reduce((a, p) => a + p.humidity, 0) / refForecastHours.length)
    : prevRhMinNow !== null && prevRhMaxNow !== null
      ? Math.round((prevRhMinNow + prevRhMaxNow) / 2)
      : null;

  const obsRhValsNow = approvedPws
    .map((s) => s.umidade_atual)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)))
    .map(Number);
  const obsRhHistVals = histHoursToday
    .map((r) => r.umidade_media_pct)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)))
    .map(Number);

  let obsRhAvg: number | null = null;
  let obsRhRange = '';
  if (obsRhHistVals.length >= 2) {
    const allRh = [...obsRhHistVals, ...obsRhValsNow];
    obsRhAvg = Math.round(allRh.reduce((a, b) => a + b, 0) / allRh.length);
    obsRhRange = `${Math.round(Math.min(...allRh))}% a ${Math.round(Math.max(...allRh))}%`;
  } else if (obsRhValsNow.length) {
    obsRhAvg = Math.round(medianOf(obsRhValsNow)!);
    obsRhRange = `${obsRhAvg}% (atual)`;
  }

  const rhDelta = obsRhAvg !== null && prevRhAvgNow !== null ? obsRhAvg - prevRhAvgNow : null;
  const rhCls = classifyDelta(rhDelta, 8, false);
  const humidityCard: ComparisonVariableCard = {
    id: 'humidity',
    label: 'Umidade Relativa',
    unit: '%',
    forecastDisplay:
      prevRhMinNow !== null && prevRhMaxNow !== null
        ? `${prevRhMinNow}% a ${prevRhMaxNow}%`
        : prevRhAvgNow !== null
          ? `${prevRhAvgNow}%`
          : '--',
    observedDisplay: obsRhRange || (obsRhAvg !== null ? `${obsRhAvg}%` : '--'),
    forecastNum: prevRhAvgNow,
    observedNum: obsRhAvg,
    fullDayForecastNote:
      prevRhAvgNow !== null && obsRhAvg !== null ? `Média prevista: ${prevRhAvgNow}% · Realizada: ${obsRhAvg}%` : null,
    deltaDisplay: fmtDelta(rhDelta, ' p.p.', 0),
    deltaNum: rhDelta,
    status: rhCls.status,
    statusLabel: rhCls.label,
    detailLine: approvedPws.length
      ? `Higrômetros de ${approvedPws.length} estação(ões) aprovadas`
      : 'Sem leitura local aprovada',
    accentHex: '#06B6D4',
  };

  // ============================================================================
  // 5. ÍNDICE DE CALOR NOAA (°C · sombra e vento fraco)
  // ============================================================================
  const prevIcHours = refForecastHours
    .map((p) => computeRothfuszHeatIndexC(p.temp, p.humidity))
    .filter((v): v is number => v !== null);
  const prevIcMaxNow = prevIcHours.length
    ? round1(Math.max(...prevIcHours))
    : input.liveHeat?.previsao_8dias_calor?.[0]?.ic_max_c ?? null;
  const prevIcMaxFull = todayForecastHours.length
    ? round1(
        Math.max(
          ...todayForecastHours
            .map((p) => computeRothfuszHeatIndexC(p.temp, p.humidity))
            .filter((v): v is number => v !== null)
        )
      )
    : prevIcMaxNow;

  const approvedPeak = input.liveHeat?.agora?.maior_pico_hoje;
  let obsIcMax: number | null =
    approvedPeak && approvedPeak.aprovado_qc !== false ? round1(approvedPeak.ic_max_c) : null;
  let obsIcDetail =
    approvedPeak && approvedPeak.aprovado_qc !== false
      ? `Pico aprovado: ${approvedPeak.nome} às ${approvedPeak.hora} BRT (sombra/vento fraco)`
      : '';

  if (obsIcMax === null && approvedPws.length) {
    const icCandidates = approvedPws
      .map((s) => ({
        nome: s.nome_curto || s.nome,
        hora: s.hora_ic_max_hoje || '--',
        val: s.ic_max_hoje ?? computeRothfuszHeatIndexC(s.temp_atual, s.umidade_atual),
      }))
      .filter((x): x is { nome: string; hora: string; val: number } => x.val !== null && Number.isFinite(x.val));
    if (icCandidates.length) {
      const best = icCandidates.reduce((a, b) => (b.val > a.val ? b : a), icCandidates[0]);
      obsIcMax = round1(best.val);
      obsIcDetail = `Pico aprovado: ${best.nome}${best.hora !== '--' ? ` às ${best.hora} BRT` : ''} (NOAA sombra)`;
    }
  }

  const icDelta = obsIcMax !== null && prevIcMaxNow !== null ? round1(obsIcMax - prevIcMaxNow) : null;
  const icCls = classifyDelta(icDelta, 2.5, isPartialDay);
  const heatIndexCard: ComparisonVariableCard = {
    id: 'heat_index',
    label: 'Índice de Calor (NOAA)',
    unit: '°C',
    forecastDisplay: prevIcMaxNow !== null ? `até ${prevIcMaxNow.toFixed(1).replace('.', ',')}°C` : '--',
    observedDisplay: obsIcMax !== null ? `${obsIcMax.toFixed(1).replace('.', ',')}°C` : '--',
    forecastNum: prevIcMaxNow,
    observedNum: obsIcMax,
    fullDayForecastNote:
      isPartialDay && prevIcMaxFull !== null && prevIcMaxFull > (prevIcMaxNow ?? 0) + 0.5
        ? `Pico previsto no dia: ${prevIcMaxFull.toFixed(1).replace('.', ',')}°C`
        : null,
    deltaDisplay: fmtDelta(icDelta, '°C'),
    deltaNum: icDelta,
    status: icCls.status,
    statusLabel: icCls.label,
    detailLine: obsIcDetail || 'Cálculo NOAA/Rothfusz (sombra e vento fraco)',
    accentHex: '#EA580C',
  };

  // ============================================================================
  // 6. PRESSÃO ATMOSFÉRICA (hPa)
  // ============================================================================
  const prevPresVals = refForecastHours
    .map((p) => p.pressureHpa)
    .filter((v) => Number.isFinite(v) && v > 900);
  const prevPresAvg = prevPresVals.length
    ? round1(prevPresVals.reduce((a, b) => a + b, 0) / prevPresVals.length)
    : null;

  const obsPresNowVals = approvedPws
    .map((s) => s.pressao_atual)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 900)
    .map(Number);
  const obsPresHistVals = histHoursToday
    .map((r) => r.pressao_media_hpa)
    .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 900)
    .map(Number);

  const allObsPres = [...obsPresHistVals, ...obsPresNowVals];
  const obsPresAvg = allObsPres.length ? round1(medianOf(allObsPres)!) : null;
  const presDelta = obsPresAvg !== null && prevPresAvg !== null ? round1(obsPresAvg - prevPresAvg) : null;
  const presCls = classifyDelta(presDelta, 2.0, false);
  const pressureCard: ComparisonVariableCard = {
    id: 'pressure',
    label: 'Pressão Atmosférica',
    unit: ' hPa',
    forecastDisplay: prevPresAvg !== null ? `${prevPresAvg.toFixed(1).replace('.', ',')} hPa` : '--',
    observedDisplay: obsPresAvg !== null ? `${obsPresAvg.toFixed(1).replace('.', ',')} hPa` : '--',
    forecastNum: prevPresAvg,
    observedNum: obsPresAvg,
    fullDayForecastNote:
      prevPresVals.length >= 2
        ? `Faixa prevista: ${Math.min(...prevPresVals).toFixed(0)} a ${Math.max(...prevPresVals).toFixed(0)} hPa`
        : null,
    deltaDisplay: fmtDelta(presDelta, ' hPa'),
    deltaNum: presDelta,
    status: presCls.status,
    statusLabel: presCls.label,
    detailLine: allObsPres.length
      ? 'Barômetros das estações aprovadas'
      : 'Sem barômetro ativo nas estações',
    accentHex: '#8B5CF6',
  };

  // ============================================================================
  // SÉRIE HORÁRIA COMPARATIVA (00:00..23:00 — Previsto × Observado)
  // ============================================================================
  const obsTempByHour = new Map<string, number[]>();
  for (const st of approvedPws) {
    for (const pt of st.temp_curva_hoje || []) {
      const hr = String(pt?.hora || '').slice(0, 5);
      const tVal = Number(pt?.temp);
      if (hr && Number.isFinite(tVal)) {
        const arr = obsTempByHour.get(hr) || [];
        arr.push(tVal);
        obsTempByHour.set(hr, arr);
      }
    }
  }
  const histByHour = new Map<string, (typeof histHoursToday)[number]>();
  for (const r of histHoursToday) {
    const hr = String(r.horario || '').slice(0, 5);
    if (hr) histByHour.set(hr, r);
  }

  const hourlySeries: HourlyComparePoint[] = todayForecastHours.map((p) => {
    const hr = String(p.hour || '').slice(0, 5);
    const hrNum = Number(hr.slice(0, 2));
    const hasPassed = Number.isFinite(hrNum) && hrNum <= cutoffHour;
    const tArr = obsTempByHour.get(hr);
    const hRec = histByHour.get(hr);
    const tObs = hasPassed
      ? tArr && tArr.length
        ? round1(medianOf(tArr)!)
        : hRec?.temp_media_c != null
          ? round1(Number(hRec.temp_media_c))
          : null
      : null;
    const rObs = hasPassed && hRec?.chuva_mm_hora != null ? round1(Number(hRec.chuva_mm_hora)) : null;
    const wObs =
      hasPassed && hRec?.vento_velocidade_kmh != null ? round1(Number(hRec.vento_velocidade_kmh)) : null;

    return {
      hora: hr,
      tempPrev: round1(p.temp),
      tempObs: tObs,
      rainPrev: round1(Math.max(0, p.rainMm || 0)),
      rainObs: rObs,
      windPrev: round1(p.windGustKmh ?? p.windKmh ?? 0),
      windObs: wObs,
    };
  });

  const periodBadge = isPartialDay
    ? `HOJE (${todayBr.slice(0, 5)}) · ATÉ ${cutoffHhmm} BRT`
    : `DIA FECHADO (${todayBr}) · 00h–23h BRT`;

  return {
    dateIso: todayIso,
    dateBr: todayBr,
    cutoffHhmm,
    isPartialDay,
    periodBadge,
    approvedStationsCount: approvedPws.length,
    totalEvaluatedStations: pwsAll.length,
    approvedStationNames: approvedPws.map((s) => s.nome_curto || s.nome),
    excludedStationNotes: excludedNotes,
    variables: [tempCard, rainCard, windCard, humidityCard, heatIndexCard, pressureCard],
    hourlySeries,
    sourcesFooter: `Previsão (INMET/CPTEC/Open-Meteo) × Estações Locais aprovadas no QC (${approvedPws.length}/${pwsAll.length}) · IC NOAA = sombra/vento fraco`,
  };
}
