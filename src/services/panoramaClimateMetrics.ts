import type { HistoricoResumoDiario } from './siteData';

export interface PanoramaStationRank {
  code: string;
  nome: string;
  chuva_mm: number;
  vento_max_kmh: number;
  rajada_max_kmh: number;
  dias_chuva: number;
  active_days: number;
  dia_mais_chuvoso_mm: number;
  dia_mais_chuvoso_iso: string | null;
  dia_mais_chuvoso_label: string | null;
}

export interface PanoramaSeriesPoint {
  key: string;
  label: string;
  fullLabel: string;
  dataIso: string;
  horario?: string;
  tempMin: number | null;
  tempAvg: number | null;
  tempMax: number | null;
  humidityMin: number | null;
  humidityAvg: number | null;
  humidityMax: number | null;
  pressureMin: number | null;
  pressureAvg: number | null;
  pressureMax: number | null;
  windAvg: number | null;
  windMax: number | null;
  gustMax: number | null;
  windDir: string | null;
  rainMm: number;
}

export interface PanoramaExtremeMeta {
  value: number;
  dateLabel: string;
  timeLabel?: string | null;
  stationName?: string | null;
}

export interface PanoramaClimateData {
  start: string;
  end: string;
  labelPeriodo: string;
  granularity: 'hourly' | 'daily';
  totalDias: number;
  diasComChuva: number;
  mediaMunicipal: number;
  maiorEstacaoNome: string;
  maiorEstacaoChuva: number;
  rankingEstacoes: PanoramaStationRank[];
  // Vento sustentado + Rajadas
  avgWind: number | null;
  maxWind: number;
  maxWindInfo: string;
  maxGust: number;
  gustInfo: string;
  predominantWindDir: string | null;
  // Temperatura (°C)
  minTemp: number | null;
  avgTemp: number | null;
  maxTemp: number | null;
  minTempMeta: PanoramaExtremeMeta | null;
  maxTempMeta: PanoramaExtremeMeta | null;
  // Umidade Relativa (%)
  minHumidity: number | null;
  avgHumidity: number | null;
  maxHumidity: number | null;
  minHumidityMeta: PanoramaExtremeMeta | null;
  maxHumidityMeta: PanoramaExtremeMeta | null;
  // Pressão Atmosférica (hPa)
  minPressure: number | null;
  avgPressure: number | null;
  maxPressure: number | null;
  pressureDelta: number | null;
  minPressureMeta: PanoramaExtremeMeta | null;
  maxPressureMeta: PanoramaExtremeMeta | null;
  // Série histórica (horária para dia único; diária para período)
  series: PanoramaSeriesPoint[];
  sistemas: string[];
  diasDetalhados: HistoricoResumoDiario[];
  isOutubroFull: boolean;
}

const MONTH_NAMES_PT = [
  '',
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function formatDayShort(iso: string, fallbackBr?: string): string {
  const parts = String(iso || '').split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
  return fallbackBr || iso;
}

function formatDayBr(iso: string, fallbackBr?: string): string {
  if (fallbackBr) return fallbackBr;
  const parts = String(iso || '').split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return iso;
}

export function buildPanoramaClimateData(
  diarios: HistoricoResumoDiario[],
  horarios: any[] | undefined | null,
  panoramaStart: string,
  panoramaEnd: string
): PanoramaClimateData | null {
  if (!Array.isArray(diarios) || diarios.length === 0) return null;

  const start = panoramaStart <= panoramaEnd ? panoramaStart : panoramaEnd;
  const end = panoramaStart <= panoramaEnd ? panoramaEnd : panoramaStart;

  const filtered = diarios
    .filter((d) => d.data_iso >= start && d.data_iso <= end)
    .sort((a, b) => a.data_iso.localeCompare(b.data_iso));
  if (filtered.length === 0) return null;

  const hourlyInRange = Array.isArray(horarios)
    ? horarios
        .filter((h) => h && typeof h.data_iso === 'string' && h.data_iso >= start && h.data_iso <= end)
        .sort((a, b) => {
          const dCmp = String(a.data_iso || '').localeCompare(String(b.data_iso || ''));
          if (dCmp !== 0) return dCmp;
          return String(a.horario || '').localeCompare(String(b.horario || ''));
        })
    : [];

  // Indexa registros horários por data_iso para enriquecer Mín/Máx diário de umidade, temp e pressão
  const hourlyByDay = new Map<string, any[]>();
  for (const h of hourlyInRange) {
    const arr = hourlyByDay.get(h.data_iso);
    if (arr) arr.push(h);
    else hourlyByDay.set(h.data_iso, [h]);
  }

  const totalDias = filtered.length;
  const diasComChuva = filtered.filter(
    (d) => (d.chuva_total_media_mm ?? d.media_mm ?? 0) > 0.05 || (d.horas_com_chuva ?? 0) > 0
  ).length;

  // Totais por estação (chuva + vento sustentado máx + rajada máx)
  const stationTotals: Record<string, Omit<PanoramaStationRank, 'code'>> = {};
  filtered.forEach((d) => {
    const ests = d.estacoes_totais_dia || {};
    const dayLabel = formatDayShort(d.data_iso, d.data_br);
    Object.entries(ests).forEach(([code, info]) => {
      if (!stationTotals[code]) {
        stationTotals[code] = {
          nome: info.nome || code,
          chuva_mm: 0,
          vento_max_kmh: 0,
          rajada_max_kmh: 0,
          dias_chuva: 0,
          active_days: 0,
          dia_mais_chuvoso_mm: 0,
          dia_mais_chuvoso_iso: null,
          dia_mais_chuvoso_label: null,
        };
      }
      const dayRain = Number(info.chuva_mm || 0);
      const dayGust = Number(info.rajada_max_kmh || 0);
      const dayWind = Number(info.vento_max_kmh || 0);
      if (info.ativa !== false || dayRain > 0 || dayGust > 0 || dayWind > 0) {
        stationTotals[code].active_days += 1;
      }
      stationTotals[code].chuva_mm += dayRain;
      if (dayRain > 0.05) {
        stationTotals[code].dias_chuva += 1;
      }
      if (dayRain > stationTotals[code].dia_mais_chuvoso_mm) {
        stationTotals[code].dia_mais_chuvoso_mm = dayRain;
        stationTotals[code].dia_mais_chuvoso_iso = d.data_iso;
        stationTotals[code].dia_mais_chuvoso_label = dayLabel;
      }
      if (dayWind > stationTotals[code].vento_max_kmh) {
        stationTotals[code].vento_max_kmh = round1(dayWind);
      }
      if (dayGust > stationTotals[code].rajada_max_kmh) {
        stationTotals[code].rajada_max_kmh = round1(dayGust);
      }
    });
  });

  const mediaMunicipal = filtered.reduce(
    (acc, d) => acc + (d.chuva_total_media_mm ?? d.media_mm ?? 0),
    0
  );

  const allStationsArr: PanoramaStationRank[] = Object.entries(stationTotals).map(([code, data]) => ({
    code,
    ...data,
    chuva_mm: round1(data.chuva_mm),
    vento_max_kmh: round1(data.vento_max_kmh),
    rajada_max_kmh: round1(data.rajada_max_kmh),
    dia_mais_chuvoso_mm: round1(data.dia_mais_chuvoso_mm),
  }));
  const activeStationsArr = allStationsArr.filter((s) => s.active_days > 0);
  const sortedStations = (activeStationsArr.length > 0 ? activeStationsArr : allStationsArr).sort(
    (a, b) => b.chuva_mm - a.chuva_mm
  );

  const maiorEstacao = sortedStations[0] || {
    nome: 'Rede Municipal',
    chuva_mm: 0,
    code: 'NONE',
  };

  // Extremos e médias atmosféricas no período
  let maxGust = 0;
  let gustInfo = '';
  let maxWind = 0;
  let maxWindInfo = '';
  const windAvgVals: number[] = [];
  const windDirCounts = new Map<string, number>();

  let minTempMeta: PanoramaExtremeMeta | null = null;
  let maxTempMeta: PanoramaExtremeMeta | null = null;
  const tempAvgVals: number[] = [];

  let minHumidityMeta: PanoramaExtremeMeta | null = null;
  let maxHumidityMeta: PanoramaExtremeMeta | null = null;
  const humAvgVals: number[] = [];

  let minPressureMeta: PanoramaExtremeMeta | null = null;
  let maxPressureMeta: PanoramaExtremeMeta | null = null;
  const pressAvgVals: number[] = [];

  const sistemasSet = new Set<string>();
  const dailySeries: PanoramaSeriesPoint[] = [];

  filtered.forEach((d) => {
    const dayBr = formatDayBr(d.data_iso, d.data_br);
    const dayShort = formatDayShort(d.data_iso, d.data_br);
    const dayHrs = hourlyByDay.get(d.data_iso) || [];

    // Vento sustentado e rajada
    const wAvg = numOrNull(d.vento_vel_media_kmh);
    const wMax = numOrNull(d.vento_vel_max_kmh);
    const gMax = numOrNull(d.vento_rajada_max_kmh);
    const dir = d.vento_dir_predominante && d.vento_dir_predominante !== 'N/D' ? String(d.vento_dir_predominante) : null;

    if (wAvg !== null && wAvg >= 0) windAvgVals.push(wAvg);
    if (dir) windDirCounts.set(dir, (windDirCounts.get(dir) || 0) + 1);

    if (wMax !== null && wMax > maxWind) {
      maxWind = wMax;
      maxWindInfo = `${wMax.toFixed(1)} km/h em ${dayBr}${
        d.vento_vel_max_horario ? ` às ${d.vento_vel_max_horario}` : ''
      }${d.vento_vel_max_estacao ? ` (${d.vento_vel_max_estacao})` : ''}`;
    }

    if (gMax !== null && gMax > maxGust) {
      maxGust = gMax;
      gustInfo = `${gMax.toFixed(1)} km/h em ${dayBr}${
        d.vento_rajada_max_horario ? ` às ${d.vento_rajada_max_horario}` : ''
      }${d.vento_rajada_max_estacao ? ` (${d.vento_rajada_max_estacao})` : ''}`;
    }

    // Temperatura diária (enriquecida com horário do extremo se houver série horária)
    const tMin = numOrNull(d.temp_min_c);
    const tMax = numOrNull(d.temp_max_c);
    const hrTemps = dayHrs
      .map((h) => ({ v: numOrNull(h.temperatura_c), t: String(h.horario || '') }))
      .filter((x): x is { v: number; t: string } => x.v !== null);
    const tAvg =
      hrTemps.length > 0
        ? round1(hrTemps.reduce((acc, x) => acc + x.v, 0) / hrTemps.length)
        : tMin !== null && tMax !== null
          ? round1((tMin + tMax) / 2)
          : tMax ?? tMin;

    if (tAvg !== null) tempAvgVals.push(tAvg);
    if (tMin !== null && (!minTempMeta || tMin < minTempMeta.value)) {
      const hrMin = hrTemps.length > 0 ? hrTemps.reduce((a, b) => (b.v < a.v ? b : a)) : null;
      minTempMeta = { value: round1(tMin), dateLabel: dayShort, timeLabel: hrMin?.t || null };
    }
    if (tMax !== null && (!maxTempMeta || tMax > maxTempMeta.value)) {
      const hrMax = hrTemps.length > 0 ? hrTemps.reduce((a, b) => (b.v > a.v ? b : a)) : null;
      maxTempMeta = { value: round1(tMax), dateLabel: dayShort, timeLabel: hrMax?.t || null };
    }

    // Umidade diária (Mín / Méd / Máx a partir dos registros horários quando disponíveis)
    const hrHums = dayHrs
      .map((h) => ({ v: numOrNull(h.umidade_pct), t: String(h.horario || '') }))
      .filter((x): x is { v: number; t: string } => x.v !== null && x.v >= 5 && x.v <= 100);
    const hAvgDay =
      numOrNull(d.umidade_media_pct) ??
      (hrHums.length > 0 ? round1(hrHums.reduce((acc, x) => acc + x.v, 0) / hrHums.length) : null);
    const hMinObj = hrHums.length > 0 ? hrHums.reduce((a, b) => (b.v < a.v ? b : a)) : null;
    const hMaxObj = hrHums.length > 0 ? hrHums.reduce((a, b) => (b.v > a.v ? b : a)) : null;
    const hMinDay = hMinObj ? round1(hMinObj.v) : hAvgDay;
    const hMaxDay = hMaxObj ? round1(hMaxObj.v) : hAvgDay;

    if (hAvgDay !== null) humAvgVals.push(hAvgDay);
    if (hMinDay !== null && (!minHumidityMeta || hMinDay < minHumidityMeta.value)) {
      minHumidityMeta = { value: round1(hMinDay), dateLabel: dayShort, timeLabel: hMinObj?.t || null };
    }
    if (hMaxDay !== null && (!maxHumidityMeta || hMaxDay > maxHumidityMeta.value)) {
      maxHumidityMeta = { value: round1(hMaxDay), dateLabel: dayShort, timeLabel: hMaxObj?.t || null };
    }

    // Pressão atmosférica diária (hPa)
    const hrPress = dayHrs
      .map((h) => ({ v: numOrNull(h.pressao_hpa), t: String(h.horario || '') }))
      .filter((x): x is { v: number; t: string } => x.v !== null && x.v >= 950 && x.v <= 1060);
    const pMinDay = numOrNull(d.pressao_min_hpa) ?? (hrPress.length > 0 ? round1(Math.min(...hrPress.map((x) => x.v))) : null);
    const pMaxDay = numOrNull(d.pressao_max_hpa) ?? (hrPress.length > 0 ? round1(Math.max(...hrPress.map((x) => x.v))) : null);
    const pAvgDay =
      numOrNull(d.pressao_media_hpa) ??
      (hrPress.length > 0
        ? round1(hrPress.reduce((acc, x) => acc + x.v, 0) / hrPress.length)
        : pMinDay !== null && pMaxDay !== null
          ? round1((pMinDay + pMaxDay) / 2)
          : null);

    if (pAvgDay !== null) pressAvgVals.push(pAvgDay);
    if (pMinDay !== null && (!minPressureMeta || pMinDay < minPressureMeta.value)) {
      const hrPMin = hrPress.length > 0 ? hrPress.reduce((a, b) => (b.v < a.v ? b : a)) : null;
      minPressureMeta = { value: round1(pMinDay), dateLabel: dayShort, timeLabel: hrPMin?.t || null };
    }
    if (pMaxDay !== null && (!maxPressureMeta || pMaxDay > maxPressureMeta.value)) {
      const hrPMax = hrPress.length > 0 ? hrPress.reduce((a, b) => (b.v > a.v ? b : a)) : null;
      maxPressureMeta = { value: round1(pMaxDay), dateLabel: dayShort, timeLabel: hrPMax?.t || null };
    }

    if (d.categoria_sistema) sistemasSet.add(d.categoria_sistema);
    else if (d.sistema_atuante_dia) sistemasSet.add(d.sistema_atuante_dia);

    dailySeries.push({
      key: d.data_iso,
      label: dayShort,
      fullLabel: dayBr,
      dataIso: d.data_iso,
      tempMin: tMin !== null ? round1(tMin) : null,
      tempAvg: tAvg,
      tempMax: tMax !== null ? round1(tMax) : null,
      humidityMin: hMinDay,
      humidityAvg: hAvgDay !== null ? round1(hAvgDay) : null,
      humidityMax: hMaxDay,
      pressureMin: pMinDay !== null ? round1(pMinDay) : null,
      pressureAvg: pAvgDay !== null ? round1(pAvgDay) : null,
      pressureMax: pMaxDay !== null ? round1(pMaxDay) : null,
      windAvg: wAvg !== null ? round1(wAvg) : null,
      windMax: wMax !== null ? round1(wMax) : null,
      gustMax: gMax !== null ? round1(gMax) : null,
      windDir: dir,
      rainMm: round1(Number(d.chuva_total_media_mm ?? d.media_mm ?? 0)),
    });
  });

  // Se for dia único e houver registros horários, usa a série horária (00h..23h BRT) para os gráficos e tabela!
  const isSingleDay = start === end;
  const useHourlySeries = isSingleDay && hourlyInRange.length >= 2;
  const series: PanoramaSeriesPoint[] = useHourlySeries
    ? hourlyInRange.map((h) => {
        const hh = String(h.horario || '00:00').slice(0, 5);
        const dayShort = formatDayShort(h.data_iso, h.data_br);
        const tVal = numOrNull(h.temperatura_c);
        const humVal = numOrNull(h.umidade_pct);
        const pressVal = numOrNull(h.pressao_hpa);
        const wAvgVal = numOrNull(h.vento_velocidade_media_kmh);
        const wMaxVal = numOrNull(h.vento_velocidade_kmh);
        const gVal = numOrNull(h.vento_rajada_kmh);
        const dirVal = h.vento_direcao_cardeal && h.vento_direcao_cardeal !== 'N/D' ? String(h.vento_direcao_cardeal) : null;
        return {
          key: `${h.data_iso}T${hh}`,
          label: `${hh.slice(0, 2)}h`,
          fullLabel: `${dayShort} · ${hh} BRT`,
          dataIso: h.data_iso,
          horario: hh,
          tempMin: tVal !== null ? round1(tVal) : null,
          tempAvg: tVal !== null ? round1(tVal) : null,
          tempMax: tVal !== null ? round1(tVal) : null,
          humidityMin: humVal !== null ? round1(humVal) : null,
          humidityAvg: humVal !== null ? round1(humVal) : null,
          humidityMax: humVal !== null ? round1(humVal) : null,
          pressureMin: pressVal !== null ? round1(pressVal) : null,
          pressureAvg: pressVal !== null ? round1(pressVal) : null,
          pressureMax: pressVal !== null ? round1(pressVal) : null,
          windAvg: wAvgVal !== null ? round1(wAvgVal) : null,
          windMax: wMaxVal !== null ? round1(wMaxVal) : null,
          gustMax: gVal !== null ? round1(gVal) : null,
          windDir: dirVal,
          rainMm: round1(Number(h.chuva_mm_hora ?? 0)),
        };
      })
    : dailySeries;

  let predominantWindDir: string | null = null;
  let bestDirCnt = 0;
  for (const [dKey, cnt] of windDirCounts.entries()) {
    if (cnt > bestDirCnt) {
      bestDirCnt = cnt;
      predominantWindDir = dKey;
    }
  }

  const avgWind = windAvgVals.length > 0 ? round1(windAvgVals.reduce((a, b) => a + b, 0) / windAvgVals.length) : null;
  const avgTemp = tempAvgVals.length > 0 ? round1(tempAvgVals.reduce((a, b) => a + b, 0) / tempAvgVals.length) : null;
  const avgHumidity = humAvgVals.length > 0 ? round1(humAvgVals.reduce((a, b) => a + b, 0) / humAvgVals.length) : null;
  const avgPressure = pressAvgVals.length > 0 ? round1(pressAvgVals.reduce((a, b) => a + b, 0) / pressAvgVals.length) : null;
  const pressureDelta =
    minPressureMeta && maxPressureMeta ? round1(maxPressureMeta.value - minPressureMeta.value) : null;

  const startParts = start.split('-');
  const endParts = end.split('-');
  let labelPeriodo = '';
  if (start === end) {
    labelPeriodo = `${startParts[2]}/${startParts[1]}/${startParts[0]} (Dia Único)`;
  } else if (startParts[1] === endParts[1] && startParts[0] === endParts[0]) {
    const mName = MONTH_NAMES_PT[parseInt(startParts[1], 10)] || startParts[1];
    labelPeriodo = `${startParts[2]} a ${endParts[2]} de ${mName}/${startParts[0]}`;
  } else {
    labelPeriodo = `${startParts[2]}/${startParts[1]} a ${endParts[2]}/${endParts[1]}/${endParts[0]}`;
  }

  return {
    start,
    end,
    labelPeriodo,
    granularity: useHourlySeries ? 'hourly' : 'daily',
    totalDias,
    diasComChuva,
    mediaMunicipal: round1(mediaMunicipal),
    maiorEstacaoNome: maiorEstacao.nome,
    maiorEstacaoChuva: round1(maiorEstacao.chuva_mm),
    rankingEstacoes: sortedStations,
    avgWind,
    maxWind: round1(maxWind),
    maxWindInfo,
    maxGust: round1(maxGust),
    gustInfo,
    predominantWindDir,
    minTemp: minTempMeta ? minTempMeta.value : null,
    avgTemp,
    maxTemp: maxTempMeta ? maxTempMeta.value : null,
    minTempMeta,
    maxTempMeta,
    minHumidity: minHumidityMeta ? minHumidityMeta.value : null,
    avgHumidity,
    maxHumidity: maxHumidityMeta ? maxHumidityMeta.value : null,
    minHumidityMeta,
    maxHumidityMeta,
    minPressure: minPressureMeta ? minPressureMeta.value : null,
    avgPressure,
    maxPressure: maxPressureMeta ? maxPressureMeta.value : null,
    pressureDelta,
    minPressureMeta,
    maxPressureMeta,
    series,
    sistemas: Array.from(sistemasSet),
    diasDetalhados: filtered,
    isOutubroFull: start === '2026-10-01' && end === '2026-10-31',
  };
}
