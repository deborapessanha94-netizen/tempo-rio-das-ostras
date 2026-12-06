import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  CloudRain,
  Compass,
  Download,
  Droplets,
  Gauge,
  MapPin,
  Monitor,
  Smartphone,
  Square,
  Thermometer,
  Wind,
} from 'lucide-react';
import type {
  AcumuladosDataset,
  HistoricoDiaEstacao,
  HistoricoEstacoesDataset,
  HistoricoResumoDiario,
  WindRoseDataset,
} from '../services/siteData';
import { classifyRainPlancon, classifyWindPlancon } from '../services/liveRainConsensus';
import { getLiveCalendarDailySnapshots, getLiveCalendarHourlyRows } from '../services/liveTelemetry';
import {
  exportCalendarToHighResPng,
  type CalendarExportFormat,
} from '../utils/exportCalendarInstagram';

export interface MergedDailyHistoryEntry extends HistoricoResumoDiario {
  is_live_today?: boolean;
  live_atualizacao?: string;
}

export interface CalendarCell {
  dayNum: number;
  dateIso: string;
}

const WEEKDAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS_PT = [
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
const MONTHS_SHORT_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export function getTodayBrtIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map: Record<string, string> = {};
  parts.forEach((p) => {
    map[p.type] = p.value;
  });
  return `${map.year}-${map.month}-${map.day}`;
}

export function buildCalendarMonthGrid(year: number, month1to12: number): Array<CalendarCell | null> {
  const firstDow = new Date(Date.UTC(year, month1to12 - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
  const cells: Array<CalendarCell | null> = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  const ym = `${year}-${String(month1to12).padStart(2, '0')}`;
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      dayNum: d,
      dateIso: `${ym}-${String(d).padStart(2, '0')}`,
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function normalizeHistStationKey(code?: string): string {
  if (!code) return '';
  if (code === 'PCD 18789') return 'PCD18789';
  return code;
}

function formatDateBrFromIso(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

export function shortenStationChipName(name?: string, id?: string): string {
  const base = (name || id || 'Estação').trim();
  if (/palmital/i.test(base) || id === 'PCD18789') return 'Palmital (CEMADEN)';
  return base
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*\/\s*REBIO União/i, '')
    .replace(/\s*\/\s*Extensão do Bosque/i, '')
    .replace(/\s*\/\s*Divisa Sul/i, '')
    .trim();
}

export interface ScopedDayMetrics {
  rainMm: number;
  rainStation: string;
  gustKmh: number;
  gustStation: string;
  sustKmh: number;
  sustStation: string;
  hasData: boolean;
}

export function resolveDayMetricsForScope(
  entry?: HistoricoResumoDiario | null,
  stationId: string = 'all',
  stationName?: string
): ScopedDayMetrics {
  if (!entry) {
    return {
      rainMm: 0,
      rainStation: stationName || 'Rede Municipal',
      gustKmh: 0,
      gustStation: stationName || 'Rede Municipal',
      sustKmh: 0,
      sustStation: stationName || 'Rede Municipal',
      hasData: false,
    };
  }
  if (!stationId || stationId === 'all') {
    const rainRec = resolveDayMaxRainRecord(entry);
    const gustRec = resolveDayMaxGustRecord(entry);
    const sustRec = resolveDayMaxSustainedRecord(entry);
    return {
      rainMm: rainRec.mm,
      rainStation: rainRec.stationName,
      gustKmh: gustRec.kmh,
      gustStation: gustRec.stationName,
      sustKmh: sustRec.kmh,
      sustStation: sustRec.stationName,
      hasData: true,
    };
  }
  const st = entry.estacoes_totais_dia?.[stationId];
  if (!st) {
    return {
      rainMm: 0,
      rainStation: stationName || stationId,
      gustKmh: 0,
      gustStation: stationName || stationId,
      sustKmh: 0,
      sustStation: stationName || stationId,
      hasData: false,
    };
  }
  const resolvedName = st.nome || stationName || stationId;
  const rainMm = Math.round(Math.max(0, Number(st.chuva_mm ?? 0)) * 10) / 10;
  const gustKmh = Math.round(Math.max(0, Number(st.rajada_max_kmh ?? 0)) * 10) / 10;
  const sustKmh = Math.round(Math.max(0, Number(st.vento_max_kmh ?? 0)) * 10) / 10;
  const isInactiveDay = st.ativa === false && rainMm === 0 && gustKmh === 0 && sustKmh === 0;
  return {
    rainMm,
    rainStation: resolvedName,
    gustKmh,
    gustStation: resolvedName,
    sustKmh,
    sustStation: resolvedName,
    hasData: !isInactiveDay,
  };
}

export interface MonthSummaryStatsResult {
  rainyDays: number;
  totalDays: number;
  hasDataInMonth: boolean;
  monthMeanTotalMm: number;
  monthMaxStationTotalMm: number;
  monthMaxStationName: string;
  wettestDay: MergedDailyHistoryEntry;
  wettestMaxMm: number;
  windiestDay: MergedDailyHistoryEntry;
  windiestMaxKmh: number;
}

export function computeMonthStatsForScope(
  monthDays: MergedDailyHistoryEntry[],
  historico: HistoricoEstacoesDataset | null | undefined,
  viewMonthYm: string,
  stationId: string = 'all',
  stationName?: string
): MonthSummaryStatsResult | null {
  if (monthDays.length === 0) return null;
  const isSingleStation = Boolean(stationId && stationId !== 'all');
  const getRain = (d: MergedDailyHistoryEntry) => resolveDayMetricsForScope(d, stationId, stationName).rainMm;
  const getGust = (d: MergedDailyHistoryEntry) => resolveDayMetricsForScope(d, stationId, stationName).gustKmh;

  const daysWithScopeData = isSingleStation
    ? monthDays.filter((d) => resolveDayMetricsForScope(d, stationId, stationName).hasData)
    : monthDays;
  const activePool = daysWithScopeData.length > 0 ? daysWithScopeData : monthDays;

  const rainyDays = activePool.filter((d) => getRain(d) > 0).length;
  const wettestDay = activePool.reduce((best, cur) => (getRain(cur) > getRain(best) ? cur : best), activePool[0]);
  const wettestMaxMm = getRain(wettestDay);
  const windiestDay = activePool.reduce((best, cur) => (getGust(cur) > getGust(best) ? cur : best), activePool[0]);
  const windiestMaxKmh = getGust(windiestDay);

  const liveMeanSum = monthDays.reduce((acc, d) => acc + Number(d.chuva_total_media_mm ?? 0), 0);
  const resumoMes = (historico?.resumo_mensal ?? []).find((m) => m.ano_mes === viewMonthYm);
  const monthMeanTotalMm =
    Math.round(Math.max(Number(resumoMes?.chuva_total_media_mm ?? 0), liveMeanSum) * 10) / 10;

  if (isSingleStation) {
    const liveStationSum = activePool.reduce((acc, d) => acc + getRain(d), 0);
    const resStationSum = Number(resumoMes?.estacoes_totais_mes?.[stationId] ?? 0);
    const monthMaxStationTotalMm = Math.round(Math.max(liveStationSum, resStationSum) * 10) / 10;
    const monthMaxStationName =
      stationName ||
      activePool.find((d) => d.estacoes_totais_dia?.[stationId]?.nome)?.estacoes_totais_dia?.[stationId]?.nome ||
      stationId;
    return {
      rainyDays: daysWithScopeData.length > 0 ? rainyDays : 0,
      totalDays: daysWithScopeData.length,
      hasDataInMonth: daysWithScopeData.length > 0,
      monthMeanTotalMm,
      monthMaxStationTotalMm,
      monthMaxStationName,
      wettestDay,
      wettestMaxMm,
      windiestDay,
      windiestMaxKmh,
    };
  }

  const stSumMap = new Map<string, { nome: string; total: number }>();
  for (const d of monthDays) {
    for (const [code, st] of Object.entries(d.estacoes_totais_dia || {})) {
      const cur = stSumMap.get(code) || { nome: st?.nome || code, total: 0 };
      cur.total += Number(st?.chuva_mm ?? 0);
      if (!cur.nome && st?.nome) cur.nome = st.nome;
      stSumMap.set(code, cur);
    }
  }
  let liveMaxStTotal = 0;
  let liveMaxStName = 'Rede Municipal';
  for (const v of stSumMap.values()) {
    if (v.total > liveMaxStTotal) {
      liveMaxStTotal = v.total;
      liveMaxStName = v.nome;
    }
  }
  const resMaxSt = Number(resumoMes?.chuva_maior_estacao_mm ?? 0);
  const useLiveSt = liveMaxStTotal >= resMaxSt;
  const monthMaxStationTotalMm = Math.round((useLiveSt ? liveMaxStTotal : resMaxSt) * 10) / 10;
  const monthMaxStationName = useLiveSt
    ? liveMaxStName
    : resumoMes?.chuva_maior_estacao_nome || liveMaxStName;

  return {
    rainyDays,
    totalDays: monthDays.length,
    hasDataInMonth: true,
    monthMeanTotalMm,
    monthMaxStationTotalMm,
    monthMaxStationName,
    wettestDay,
    wettestMaxMm,
    windiestDay,
    windiestMaxKmh,
  };
}

function formatWeekdayFullPt(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const label = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(dt);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Percorre todas as estações do dia para garantir o maior acumulado real registrado em 24h.
 */
export function resolveDayMaxRainRecord(entry?: HistoricoResumoDiario | null): {
  mm: number;
  stationName: string;
} {
  if (!entry) return { mm: 0, stationName: 'Rede Municipal' };
  let maxMm = Math.max(0, Number(entry.chuva_maior_estacao_mm ?? entry.maior_mm ?? 0));
  let stationName = entry.chuva_maior_estacao_nome || entry.estacao_maior || 'Rede Municipal';
  const ests = entry.estacoes_totais_dia || {};
  for (const [code, st] of Object.entries(ests)) {
    const val = Number(st?.chuva_mm ?? 0);
    if (Number.isFinite(val) && val > maxMm) {
      maxMm = val;
      stationName = st?.nome || code;
    }
  }
  return {
    mm: Math.round(maxMm * 10) / 10,
    stationName,
  };
}

/**
 * Percorre todas as estações do dia para garantir a maior rajada de vento registrada no dia.
 */
export function resolveDayMaxGustRecord(entry?: HistoricoResumoDiario | null): {
  kmh: number;
  stationName: string;
} {
  if (!entry) return { kmh: 0, stationName: 'Rede Municipal' };
  let maxKmh = Math.max(0, Number(entry.vento_rajada_max_kmh ?? 0));
  let stationName = entry.vento_rajada_max_estacao || 'Rede Municipal';
  const ests = entry.estacoes_totais_dia || {};
  for (const [code, st] of Object.entries(ests)) {
    const val = Number(st?.rajada_max_kmh ?? 0);
    if (Number.isFinite(val) && val > maxKmh) {
      maxKmh = val;
      stationName = st?.nome || code;
    }
  }
  return {
    kmh: Math.round(maxKmh * 10) / 10,
    stationName,
  };
}

/**
 * Percorre todas as estações do dia para garantir o maior vento sustentado registrado no dia.
 */
export function resolveDayMaxSustainedRecord(entry?: HistoricoResumoDiario | null): {
  kmh: number;
  stationName: string;
} {
  if (!entry) return { kmh: 0, stationName: 'Rede Municipal' };
  let maxKmh = Math.max(0, Number(entry.vento_vel_max_kmh ?? 0));
  let stationName = entry.vento_vel_max_estacao || entry.vento_rajada_max_estacao || 'Rede Municipal';
  const ests = entry.estacoes_totais_dia || {};
  for (const [code, st] of Object.entries(ests)) {
    const val = Number(st?.vento_max_kmh ?? 0);
    if (Number.isFinite(val) && val > maxKmh) {
      maxKmh = val;
      stationName = st?.nome || code;
    }
  }
  return {
    kmh: Math.round(maxKmh * 10) / 10,
    stationName,
  };
}

/**
 * Consolida a série histórica diária (resumo_diario) e concilia o dia atual (todayIso)
 * com as estações ao vivo de `acumulados` e `liveWindRose`.
 */
export function buildMergedDailyHistoryMap(
  historico: HistoricoEstacoesDataset | null | undefined,
  acumulados?: AcumuladosDataset | null,
  liveWindRose?: WindRoseDataset | null,
  todayIsoOverride?: string
): Map<string, MergedDailyHistoryEntry> {
  const windRoseDailyByIso = new Map<string, NonNullable<WindRoseDataset['serie_diaria']>[number]>();
  for (const wrRow of liveWindRose?.serie_diaria ?? []) {
    if (wrRow?.data_iso) {
      windRoseDailyByIso.set(wrRow.data_iso, wrRow);
    }
  }

  const todayIso = todayIsoOverride || getTodayBrtIso();

  const map = new Map<string, MergedDailyHistoryEntry>();
  const rows = historico?.resumo_diario ?? [];
  for (const row of rows) {
    if (!row?.data_iso) continue;
    const bestRain = resolveDayMaxRainRecord(row);
    const bestGust = resolveDayMaxGustRecord(row);
    const bestSust = resolveDayMaxSustainedRecord(row);
    const wrDay = row.data_iso !== todayIso ? windRoseDailyByIso.get(row.data_iso) : undefined;
    if (wrDay) {
      const wrGust = Number(wrDay.rajada_max_kmh ?? 0);
      if (Number.isFinite(wrGust) && wrGust > bestGust.kmh) {
        bestGust.kmh = Math.round(wrGust * 10) / 10;
      }
      const wrSust = Number(wrDay.vel_max_kmh ?? 0);
      if (Number.isFinite(wrSust) && wrSust > bestSust.kmh) {
        bestSust.kmh = Math.round(wrSust * 10) / 10;
      }
    }
    map.set(row.data_iso, {
      ...row,
      chuva_maior_estacao_mm: bestRain.mm,
      chuva_maior_estacao_nome: bestRain.stationName,
      vento_vel_max_kmh: bestSust.kmh,
      vento_vel_max_estacao: bestSust.stationName,
      vento_rajada_max_kmh: bestGust.kmh,
      vento_rajada_max_estacao: bestGust.stationName,
    });
  }

  // Concilia multi-dias ao vivo (ultimos 7d WU + 96h CEMADEN em memoria no navegador) antes do dia atual
  const liveMultiSnapshots = getLiveCalendarDailySnapshots();
  for (const [dIso, liveSnap] of liveMultiSnapshots.entries()) {
    if (dIso === todayIso) continue;
    const prevRow = map.get(dIso);
    if (!prevRow && liveSnap.horas_registradas < 12) continue;

    const mergedStations: Record<string, HistoricoDiaEstacao> = {
      ...(prevRow?.estacoes_totais_dia || {}),
    };
    for (const [stCode, liveSt] of Object.entries(liveSnap.estacoes_totais_dia)) {
      const curSt = mergedStations[stCode];
      mergedStations[stCode] = {
        nome: curSt?.nome || liveSt.nome,
        chuva_mm: Math.round(Math.max(Number(curSt?.chuva_mm ?? 0), liveSt.chuva_mm) * 10) / 10,
        rajada_max_kmh: Math.round(Math.max(Number(curSt?.rajada_max_kmh ?? 0), liveSt.rajada_max_kmh) * 10) / 10,
        vento_max_kmh: Math.round(Math.max(Number(curSt?.vento_max_kmh ?? 0), liveSt.vento_max_kmh) * 10) / 10,
        ativa: curSt?.ativa ?? true,
      };
    }
    const [yy, mm, dd] = dIso.split('-').map(Number);
    const baseMerged: MergedDailyHistoryEntry = prevRow
      ? { ...prevRow, estacoes_totais_dia: mergedStations }
      : {
          data_iso: dIso,
          data_br: formatDateBrFromIso(dIso),
          dia: dd,
          mes_num: mm,
          mes_nome: MONTHS_PT[(mm || 1) - 1],
          ano: yy,
          horas_registradas: liveSnap.horas_registradas,
          horas_com_chuva: liveSnap.horas_com_chuva,
          chuva_total_media_mm: liveSnap.chuva_total_media_mm,
          chuva_maior_estacao_mm: liveSnap.chuva_maior_estacao_mm,
          chuva_maior_estacao_nome: liveSnap.chuva_maior_estacao_nome,
          chuva_pico_hora_mm: liveSnap.chuva_pico_hora_mm,
          chuva_pico_horario: liveSnap.chuva_pico_horario,
          estacoes_totais_dia: mergedStations,
          vento_vel_media_kmh: liveSnap.vento_vel_media_kmh,
          vento_vel_max_kmh: liveSnap.vento_vel_max_kmh,
          vento_vel_max_horario: liveSnap.vento_vel_max_horario,
          vento_vel_max_estacao: liveSnap.vento_vel_max_estacao,
          vento_dir_predominante: liveSnap.vento_dir_predominante,
          giro_quadrante_sul: false,
          vento_rajada_max_kmh: liveSnap.vento_rajada_max_kmh,
          vento_rajada_max_horario: liveSnap.vento_rajada_max_horario,
          vento_rajada_max_estacao: liveSnap.vento_rajada_max_estacao,
          temp_min_c: liveSnap.temp_min_c,
          temp_max_c: liveSnap.temp_max_c,
          umidade_media_pct: liveSnap.umidade_media_pct,
          pressao_min_hpa: liveSnap.pressao_min_hpa,
          pressao_max_hpa: liveSnap.pressao_max_hpa,
          live_atualizacao: acumulados?.atualizacao,
        };

    const bestR = resolveDayMaxRainRecord(baseMerged);
    const bestG = resolveDayMaxGustRecord(baseMerged);
    const bestW = resolveDayMaxSustainedRecord(baseMerged);
    const stRainValues = Object.values(mergedStations).map((s) => Number(s?.chuva_mm ?? 0));
    const stMean =
      stRainValues.length > 0
        ? Math.round((stRainValues.reduce((a, b) => a + b, 0) / stRainValues.length) * 10) / 10
        : 0;
    baseMerged.chuva_maior_estacao_mm = bestR.mm;
    baseMerged.chuva_maior_estacao_nome = bestR.stationName;
    baseMerged.chuva_total_media_mm = Math.round(
      Math.max(Number(baseMerged.chuva_total_media_mm ?? 0), liveSnap.chuva_total_media_mm, stMean) * 10
    ) / 10;
    baseMerged.vento_rajada_max_kmh = bestG.kmh;
    baseMerged.vento_rajada_max_estacao = bestG.stationName;
    baseMerged.vento_vel_max_kmh = bestW.kmh;
    baseMerged.vento_vel_max_estacao = bestW.stationName;
    baseMerged.horas_registradas = Math.max(Number(baseMerged.horas_registradas ?? 0), liveSnap.horas_registradas);
    baseMerged.horas_com_chuva = Math.max(Number(baseMerged.horas_com_chuva ?? 0), liveSnap.horas_com_chuva);
    if (liveSnap.chuva_pico_hora_mm > Number(baseMerged.chuva_pico_hora_mm ?? 0)) {
      baseMerged.chuva_pico_hora_mm = liveSnap.chuva_pico_hora_mm;
      baseMerged.chuva_pico_horario = liveSnap.chuva_pico_horario;
    }
    map.set(dIso, baseMerged);
  }

  const onlineGauges = (acumulados?.estacoes ?? []).filter(
    (s) => s && s.categoria !== 'inea' && s.online !== false
  );
  const existingToday = map.get(todayIso);
  const liveTodaySnap = liveMultiSnapshots.get(todayIso);

  if (existingToday || liveTodaySnap || onlineGauges.length > 0 || liveWindRose?.rede?.periodos?.hoje) {
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const baseToday: MergedDailyHistoryEntry = existingToday
      ? {
          ...existingToday,
          estacoes_totais_dia: existingToday.estacoes_totais_dia
            ? { ...existingToday.estacoes_totais_dia }
            : {},
        }
      : {
          data_iso: todayIso,
          data_br: formatDateBrFromIso(todayIso),
          dia: td,
          mes_num: tm,
          mes_nome: MONTHS_PT[(tm || 1) - 1],
          ano: ty,
          horas_registradas: 0,
          horas_com_chuva: 0,
          chuva_total_media_mm: 0,
          chuva_maior_estacao_mm: 0,
          chuva_maior_estacao_nome: 'Rede Municipal',
          chuva_pico_hora_mm: 0,
          chuva_pico_horario: '--',
          estacoes_totais_dia: {},
          vento_vel_media_kmh: 0,
          vento_vel_max_kmh: 0,
          vento_vel_max_horario: '--',
          vento_vel_max_estacao: 'Rede Municipal',
          vento_dir_predominante: '--',
          giro_quadrante_sul: false,
          vento_rajada_max_kmh: 0,
          vento_rajada_max_horario: '--',
          vento_rajada_max_estacao: 'Rede Municipal',
        };

    const stTotals: Record<string, HistoricoDiaEstacao> = {
      ...(baseToday.estacoes_totais_dia || {}),
    };
    if (liveTodaySnap) {
      for (const [stCode, liveSt] of Object.entries(liveTodaySnap.estacoes_totais_dia)) {
        const curSt = stTotals[stCode];
        stTotals[stCode] = {
          nome: curSt?.nome || liveSt.nome,
          chuva_mm: Math.round(Math.max(Number(curSt?.chuva_mm ?? 0), liveSt.chuva_mm) * 10) / 10,
          rajada_max_kmh: Math.round(Math.max(Number(curSt?.rajada_max_kmh ?? 0), liveSt.rajada_max_kmh) * 10) / 10,
          vento_max_kmh: Math.round(Math.max(Number(curSt?.vento_max_kmh ?? 0), liveSt.vento_max_kmh) * 10) / 10,
          ativa: true,
        };
      }
      baseToday.horas_registradas = Math.max(Number(baseToday.horas_registradas ?? 0), liveTodaySnap.horas_registradas);
      baseToday.horas_com_chuva = Math.max(Number(baseToday.horas_com_chuva ?? 0), liveTodaySnap.horas_com_chuva);
      if (liveTodaySnap.chuva_pico_hora_mm > Number(baseToday.chuva_pico_hora_mm ?? 0)) {
        baseToday.chuva_pico_hora_mm = liveTodaySnap.chuva_pico_hora_mm;
        baseToday.chuva_pico_horario = liveTodaySnap.chuva_pico_horario;
      }
      if (liveTodaySnap.temp_min_c !== undefined) {
        baseToday.temp_min_c = baseToday.temp_min_c !== undefined
          ? Math.min(Number(baseToday.temp_min_c), liveTodaySnap.temp_min_c)
          : liveTodaySnap.temp_min_c;
      }
      if (liveTodaySnap.temp_max_c !== undefined) {
        baseToday.temp_max_c = baseToday.temp_max_c !== undefined
          ? Math.max(Number(baseToday.temp_max_c), liveTodaySnap.temp_max_c)
          : liveTodaySnap.temp_max_c;
      }
      if (liveTodaySnap.umidade_media_pct !== undefined) {
        baseToday.umidade_media_pct = liveTodaySnap.umidade_media_pct;
      }
      if (liveTodaySnap.pressao_min_hpa !== undefined) {
        baseToday.pressao_min_hpa = baseToday.pressao_min_hpa !== undefined
          ? Math.min(Number(baseToday.pressao_min_hpa), liveTodaySnap.pressao_min_hpa)
          : liveTodaySnap.pressao_min_hpa;
      }
      if (liveTodaySnap.pressao_max_hpa !== undefined) {
        baseToday.pressao_max_hpa = baseToday.pressao_max_hpa !== undefined
          ? Math.max(Number(baseToday.pressao_max_hpa), liveTodaySnap.pressao_max_hpa)
          : liveTodaySnap.pressao_max_hpa;
      }
      if (liveTodaySnap.vento_vel_media_kmh > 0) {
        baseToday.vento_vel_media_kmh = liveTodaySnap.vento_vel_media_kmh;
      }
      if (liveTodaySnap.vento_dir_predominante && (!baseToday.vento_dir_predominante || baseToday.vento_dir_predominante === '--')) {
        baseToday.vento_dir_predominante = liveTodaySnap.vento_dir_predominante;
      }
    }

    const liveRainSamples: number[] = [];
    let bestGustVal = Number(baseToday.vento_rajada_max_kmh ?? 0);
    let bestGustHr = baseToday.vento_rajada_max_horario || '--';
    let bestGustSt = baseToday.vento_rajada_max_estacao || 'Rede Municipal';
    let bestSustVal = Number(baseToday.vento_vel_max_kmh ?? 0);
    let bestSustHr = baseToday.vento_vel_max_horario || '--';
    let bestSustSt = baseToday.vento_vel_max_estacao || 'Rede Municipal';

    for (const st of acumulados?.estacoes ?? []) {
      if (!st || st.categoria === 'inea') continue;
      const key = normalizeHistStationKey(st.codigo);
      if (!key) continue;
      const prevSt = stTotals[key];
      const liveRain =
        st.online !== false && st.chuva_hoje !== undefined && st.chuva_hoje !== null && Number.isFinite(st.chuva_hoje)
          ? Number(st.chuva_hoje)
          : null;
      const liveGust =
        st.online !== false &&
        (st.rajada_max_hoje ?? st.rajada_atual) !== undefined &&
        (st.rajada_max_hoje ?? st.rajada_atual) !== null
          ? Number(st.rajada_max_hoje ?? st.rajada_atual)
          : null;
      const liveSust =
        st.online !== false &&
        (st.vento_max_hoje ?? st.vento_atual) !== undefined &&
        (st.vento_max_hoje ?? st.vento_atual) !== null
          ? Number(st.vento_max_hoje ?? st.vento_atual)
          : null;

      const mergedRain = Math.round(Math.max(Number(prevSt?.chuva_mm ?? 0), liveRain ?? 0) * 10) / 10;
      const mergedGust = Math.round(Math.max(Number(prevSt?.rajada_max_kmh ?? 0), liveGust ?? 0) * 10) / 10;
      const mergedSust = Math.round(Math.max(Number(prevSt?.vento_max_kmh ?? 0), liveSust ?? 0) * 10) / 10;

      if (prevSt || liveRain !== null || liveGust !== null || liveSust !== null) {
        stTotals[key] = {
          nome: prevSt?.nome || st.nome_curto || st.nome,
          chuva_mm: mergedRain,
          rajada_max_kmh: mergedGust,
          vento_max_kmh: mergedSust,
        };
      }

      if (liveRain !== null) {
        liveRainSamples.push(mergedRain);
      }
      if (liveGust !== null && (liveGust > bestGustVal || (liveGust === bestGustVal && st.hora_rajada_max_hoje))) {
        bestGustVal = Math.round(liveGust * 10) / 10;
        bestGustHr = st.hora_rajada_max_hoje || bestGustHr;
        bestGustSt = st.nome_curto || st.nome;
      }
      if (liveSust !== null && (liveSust > bestSustVal || (liveSust === bestSustVal && st.hora_vento_max_hoje))) {
        bestSustVal = Math.round(liveSust * 10) / 10;
        bestSustHr = st.hora_vento_max_hoje || bestSustHr;
        bestSustSt = st.nome_curto || st.nome;
      }
    }

    for (const wrSt of liveWindRose?.estacoes ?? []) {
      const key = normalizeHistStationKey(wrSt?.codigo);
      if (!key) continue;
      const prevSt = stTotals[key];
      const wrGust = Math.max(
        Number(wrSt.rajada_max_hoje_kmh ?? 0),
        Number(wrSt.periodos?.hoje?.rajada_max_kmh ?? 0)
      );
      const wrSust = Math.max(
        Number(wrSt.vento_max_hoje_kmh ?? 0),
        Number(wrSt.periodos?.hoje?.vel_max_kmh ?? 0)
      );
      const mergedGust = Math.round(Math.max(Number(prevSt?.rajada_max_kmh ?? 0), wrGust) * 10) / 10;
      const mergedSust = Math.round(Math.max(Number(prevSt?.vento_max_kmh ?? 0), wrSust) * 10) / 10;
      if (prevSt || wrGust > 0 || wrSust > 0) {
        stTotals[key] = {
          nome: prevSt?.nome || wrSt.nome || key,
          chuva_mm: Number(prevSt?.chuva_mm ?? 0),
          rajada_max_kmh: mergedGust,
          vento_max_kmh: mergedSust,
        };
      }
      if (wrGust > bestGustVal) {
        bestGustVal = Math.round(wrGust * 10) / 10;
        bestGustSt = wrSt.nome || prevSt?.nome || bestGustSt;
      }
      if (wrSust > bestSustVal) {
        bestSustVal = Math.round(wrSust * 10) / 10;
        bestSustSt = wrSt.nome || prevSt?.nome || bestSustSt;
      }
    }

    if (liveWindRose?.rede?.periodos?.hoje) {
      const redeHoje = liveWindRose.rede.periodos.hoje;
      if (redeHoje.rajada_max_kmh > bestGustVal) {
        bestGustVal = Math.round(redeHoje.rajada_max_kmh * 10) / 10;
      }
      if (redeHoje.vel_max_kmh > bestSustVal) {
        bestSustVal = Math.round(redeHoje.vel_max_kmh * 10) / 10;
      }
      if (redeHoje.vel_media_kmh > 0 && (!baseToday.vento_vel_media_kmh || baseToday.vento_vel_media_kmh <= 0)) {
        baseToday.vento_vel_media_kmh = redeHoje.vel_media_kmh;
      }
      if (redeHoje.dir_predominante && (!baseToday.vento_dir_predominante || baseToday.vento_dir_predominante === '--')) {
        baseToday.vento_dir_predominante = redeHoje.dir_predominante;
      }
    }

    const wrTodayRow = windRoseDailyByIso.get(todayIso);
    if (wrTodayRow) {
      if (Number(wrTodayRow.rajada_max_kmh ?? 0) > bestGustVal) {
        bestGustVal = Math.round(Number(wrTodayRow.rajada_max_kmh) * 10) / 10;
      }
      if (Number(wrTodayRow.vel_max_kmh ?? 0) > bestSustVal) {
        bestSustVal = Math.round(Number(wrTodayRow.vel_max_kmh) * 10) / 10;
      }
    }

    const stEntries = Object.values(stTotals);
    let topRainVal = Number(baseToday.chuva_maior_estacao_mm ?? 0);
    let topRainName = baseToday.chuva_maior_estacao_nome || 'Rede Municipal';
    for (const entry of stEntries) {
      if (entry.chuva_mm > topRainVal) {
        topRainVal = entry.chuva_mm;
        topRainName = entry.nome;
      }
    }

    const liveMean =
      liveRainSamples.length > 0
        ? Math.round((liveRainSamples.reduce((a, b) => a + b, 0) / liveRainSamples.length) * 10) / 10
        : 0;
    const histMean = Number(baseToday.chuva_total_media_mm ?? 0);
    const snapMean = liveTodaySnap ? liveTodaySnap.chuva_total_media_mm : 0;
    const allStVals = Object.values(stTotals).map((e) => Number(e.chuva_mm ?? 0));
    const mergedStMean =
      allStVals.length > 0
        ? Math.round((allStVals.reduce((a, b) => a + b, 0) / allStVals.length) * 10) / 10
        : 0;

    baseToday.estacoes_totais_dia = stTotals;
    baseToday.chuva_total_media_mm = Math.round(Math.max(histMean, liveMean, snapMean, mergedStMean) * 10) / 10;
    baseToday.chuva_maior_estacao_mm = Math.round(topRainVal * 10) / 10;
    baseToday.chuva_maior_estacao_nome = topRainName;
    baseToday.vento_rajada_max_kmh = Math.round(bestGustVal * 10) / 10;
    baseToday.vento_rajada_max_horario = bestGustHr;
    baseToday.vento_rajada_max_estacao = bestGustSt;
    baseToday.vento_vel_max_kmh = Math.round(bestSustVal * 10) / 10;
    baseToday.vento_vel_max_horario = bestSustHr;
    baseToday.vento_vel_max_estacao = bestSustSt;
    baseToday.is_live_today = true;
    baseToday.live_atualizacao = acumulados?.atualizacao;

    const liveRainCat =
      baseToday.chuva_maior_estacao_mm > 0.1 || baseToday.chuva_total_media_mm > 0.1
        ? `${classifyRainPlancon(Math.max(baseToday.chuva_total_media_mm, baseToday.chuva_maior_estacao_mm)).titulo}: média na rede de ${baseToday.chuva_total_media_mm.toFixed(1)} mm e maior acumulado de ${baseToday.chuva_maior_estacao_mm.toFixed(1)} mm (${baseToday.chuva_maior_estacao_nome})`
        : 'Sem registro de chuva até o momento';
    const liveWindDesc =
      baseToday.vento_rajada_max_kmh > 0 || baseToday.vento_vel_max_kmh > 0
        ? `vento predominante ${baseToday.vento_dir_predominante || '--'}, sustentado máx. ${baseToday.vento_vel_max_kmh.toFixed(1)} km/h e rajada máxima de ${baseToday.vento_rajada_max_kmh.toFixed(1)} km/h${
            baseToday.vento_rajada_max_horario && baseToday.vento_rajada_max_horario !== '--'
              ? ` às ${baseToday.vento_rajada_max_horario}`
              : ''
          } (${baseToday.vento_rajada_max_estacao})`
        : `vento predominante ${baseToday.vento_dir_predominante || '--'}`;
    const liveThermoDesc =
      baseToday.temp_min_c !== undefined && baseToday.temp_max_c !== undefined
        ? `; temperaturas entre ${Number(baseToday.temp_min_c).toFixed(1)}°C e ${Number(baseToday.temp_max_c).toFixed(1)}°C`
        : '';
    baseToday.caracteristicas_dia = `Resumo parcial ao vivo de hoje: ${liveRainCat}; ${liveWindDesc}${liveThermoDesc}.`;

    map.set(todayIso, baseToday);
  }

  return map;
}

function getRainCellTone(mm: number, isSelected: boolean): string {
  if (isSelected) {
    return 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244] shadow-sm';
  }
  if (mm >= 50) {
    return 'bg-rose-500/15 dark:bg-rose-500/20 border-rose-400/60 dark:border-rose-400/50 text-[#14213D] dark:text-white hover:border-[#FF8244]';
  }
  if (mm >= 15) {
    return 'bg-[#FF8244]/15 dark:bg-[#FF8244]/20 border-[#FF8244]/50 text-[#14213D] dark:text-white hover:border-[#FF8244]';
  }
  if (mm >= 1) {
    return 'bg-sky-500/10 dark:bg-sky-500/15 border-sky-400/40 dark:border-sky-400/35 text-[#14213D] dark:text-white hover:border-[#FF8244]';
  }
  if (mm >= 0.2) {
    return 'bg-slate-100 dark:bg-[#0B1324] border-slate-300 dark:border-[#233354] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244]';
  }
  return 'bg-[#F7F8FA] dark:bg-[#0B1324]/70 border-[#E5E5E5] dark:border-[#233354] text-slate-700 dark:text-[#E5E5E5]/85 hover:border-[#FF8244]';
}

function getRainBadgeTone(mm: number): string {
  if (mm >= 70) return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-400/40';
  if (mm >= 50) return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-400/40';
  if (mm >= 15) return 'bg-[#FF8244]/15 text-[#C2410C] dark:text-[#FF8244] border-[#FF8244]/40';
  if (mm >= 1) return 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-400/40';
  return 'bg-slate-200/70 dark:bg-[#1E2E52] text-slate-700 dark:text-[#E5E5E5]/80 border-slate-300 dark:border-[#2E426D]';
}

interface HistoricoCalendarSectionProps {
  historico: HistoricoEstacoesDataset | null;
  acumulados?: AcumuladosDataset | null;
  liveWindRose?: WindRoseDataset | null;
  selectedIso?: string | null;
  onSelectIso?: (iso: string) => void;
  darkTheme?: boolean;
  siteBase?: string;
  onRefreshLive?: () => void;
  isRefreshingLive?: boolean;
}

export const HistoricoCalendarSection: React.FC<HistoricoCalendarSectionProps> = ({
  historico,
  acumulados,
  liveWindRose,
  selectedIso: controlledIso,
  onSelectIso,
  darkTheme,
  siteBase = '.',
  onRefreshLive,
  isRefreshingLive = false,
}) => {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportTheme, setExportTheme] = useState<'auto' | 'dark' | 'light'>('auto');
  const [exportingFmt, setExportingFmt] = useState<CalendarExportFormat | null>(null);
  const [exportDone, setExportDone] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(ev.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [exportMenuOpen]);
  const [todayIso, setTodayIso] = useState<string>(() => getTodayBrtIso());
  const prevTodayIsoRef = useRef<string>(todayIso);

  useEffect(() => {
    const syncClock = () => {
      const next = getTodayBrtIso();
      setTodayIso((cur) => (cur !== next ? next : cur));
    };
    syncClock();
    const t = window.setInterval(syncClock, 30_000);
    return () => window.clearInterval(t);
  }, [acumulados?.atualizacao]);
  const dailyMap = useMemo(
    () => buildMergedDailyHistoryMap(historico, acumulados, liveWindRose, todayIso),
    [historico, acumulados, liveWindRose, todayIso]
  );

  const sortedDates = useMemo(() => Array.from(dailyMap.keys()).sort(), [dailyMap]);
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const iso of sortedDates) set.add(iso.slice(0, 7));
    return Array.from(set).sort();
  }, [sortedDates]);

  const latestIso = sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : todayIso;
  const [internalSelectedIso, setInternalSelectedIso] = useState<string>(latestIso);
  const activeSelectedIso =
    controlledIso && dailyMap.has(controlledIso)
      ? controlledIso
      : dailyMap.has(internalSelectedIso)
        ? internalSelectedIso
        : latestIso;

  const [viewMonthYm, setViewMonthYm] = useState<string>(activeSelectedIso.slice(0, 7));
  const [selectedStationId, setSelectedStationId] = useState<string>('all');
  const [showHourlyRows, setShowHourlyRows] = useState<boolean>(false);

  useEffect(() => {
    if (controlledIso && dailyMap.has(controlledIso)) {
      setInternalSelectedIso(controlledIso);
      setViewMonthYm(controlledIso.slice(0, 7));
    }
  }, [controlledIso, dailyMap]);

  useEffect(() => {
    const prevToday = prevTodayIsoRef.current;
    if (todayIso !== prevToday) {
      prevTodayIsoRef.current = todayIso;
      if (internalSelectedIso === prevToday) {
        setInternalSelectedIso(todayIso);
        setViewMonthYm(todayIso.slice(0, 7));
      }
    }
  }, [todayIso, internalSelectedIso]);

  useEffect(() => {
    if (availableMonths.length > 0 && !availableMonths.includes(viewMonthYm)) {
      setViewMonthYm(availableMonths[availableMonths.length - 1]);
    }
  }, [availableMonths, viewMonthYm]);

  const handlePickDay = (iso: string) => {
    if (!dailyMap.has(iso)) return;
    setInternalSelectedIso(iso);
    setViewMonthYm(iso.slice(0, 7));
    onSelectIso?.(iso);
  };

  const [viewYear, viewMonth] = useMemo(() => {
    const parts = viewMonthYm.split('-').map(Number);
    return [parts[0] || 2026, parts[1] || 11];
  }, [viewMonthYm]);

  const calendarCells = useMemo(() => buildCalendarMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const monthDays = useMemo(
    () => sortedDates.filter((iso) => iso.startsWith(viewMonthYm)).map((iso) => dailyMap.get(iso)!),
    [sortedDates, viewMonthYm, dailyMap]
  );

  const stationOptions = useMemo(() => {
    const countDays = new Map<string, { id: string; nome: string; days: number; tipo?: string }>();
    for (const meta of historico?.estacoes_monitoradas ?? []) {
      if (meta?.id) {
        countDays.set(meta.id, { id: meta.id, nome: meta.nome || meta.id, days: 0, tipo: meta.tipo });
      }
    }
    for (const row of dailyMap.values()) {
      for (const [code, st] of Object.entries(row.estacoes_totais_dia || {})) {
        const cur = countDays.get(code) || { id: code, nome: st?.nome || code, days: 0 };
        cur.days += 1;
        if (!cur.nome && st?.nome) cur.nome = st.nome;
        countDays.set(code, cur);
      }
    }
    const metaIds = new Set((historico?.estacoes_monitoradas ?? []).map((m) => m.id));
    return Array.from(countDays.values()).filter((s) => metaIds.has(s.id) || s.days >= 5);
  }, [historico, dailyMap]);

  const selectableStationIds = useMemo(
    () => new Set(stationOptions.map((s) => s.id)),
    [stationOptions]
  );

  const activeStation = useMemo(
    () => stationOptions.find((s) => s.id === selectedStationId) || null,
    [stationOptions, selectedStationId]
  );
  const activeStationId = activeStation ? activeStation.id : 'all';

  const monthTotalByStation = useMemo(() => {
    const totals = new Map<string, number>();
    const resumoMes = (historico?.resumo_mensal ?? []).find((m) => m.ano_mes === viewMonthYm);
    for (const st of stationOptions) {
      const liveSum = monthDays.reduce((acc, d) => acc + resolveDayMetricsForScope(d, st.id, st.nome).rainMm, 0);
      const resSum = Number(resumoMes?.estacoes_totais_mes?.[st.id] ?? 0);
      totals.set(st.id, Math.round(Math.max(liveSum, resSum) * 10) / 10);
    }
    return totals;
  }, [stationOptions, monthDays, historico, viewMonthYm]);

  const monthStats = useMemo(
    () => computeMonthStatsForScope(monthDays, historico, viewMonthYm, activeStationId, activeStation?.nome),
    [monthDays, historico, viewMonthYm, activeStationId, activeStation]
  );

  const selectedDay = dailyMap.get(activeSelectedIso) || null;
  const selectedMonthIdx = availableMonths.indexOf(viewMonthYm);
  const prevMonthYm = selectedMonthIdx > 0 ? availableMonths[selectedMonthIdx - 1] : null;
  const nextMonthYm =
    selectedMonthIdx >= 0 && selectedMonthIdx < availableMonths.length - 1
      ? availableMonths[selectedMonthIdx + 1]
      : null;

  const selectedStations = useMemo(() => {
    if (!selectedDay?.estacoes_totais_dia) return [];
    return Object.entries(selectedDay.estacoes_totais_dia)
      .map(([code, st]) => ({
        code,
        nome: st.nome || code,
        chuva_mm: Number(st.chuva_mm ?? 0),
        rajada_max_kmh: Number(st.rajada_max_kmh ?? 0),
        vento_max_kmh: Number(st.vento_max_kmh ?? 0),
      }))
      .sort((a, b) => b.chuva_mm - a.chuva_mm || b.rajada_max_kmh - a.rajada_max_kmh);
  }, [selectedDay]);

  const selectedDayHourly = useMemo(() => {
    const histList = (historico?.registros_horarios ?? []).filter((r) => r.data_iso === activeSelectedIso);
    const liveRows = getLiveCalendarHourlyRows(activeSelectedIso);
    if (liveRows.length === 0) return histList;
    const byHr = new Map<string, any>();
    for (const r of histList) {
      if (r?.horario) byHr.set(r.horario, r);
    }
    for (const lr of liveRows) {
      const existing = byHr.get(lr.horario);
      if (!existing) {
        byHr.set(lr.horario, lr);
        continue;
      }
      const mergedSt: Record<string, number> = { ...(existing.chuva_por_estacao || {}) };
      for (const [k, v] of Object.entries(lr.chuva_por_estacao || {})) {
        mergedSt[k] = Math.round(Math.max(Number(mergedSt[k] ?? 0), Number(v ?? 0)) * 100) / 100;
      }
      const activeVals = Object.values(mergedSt).map((n) => Number(n ?? 0));
      const meanHr =
        activeVals.length > 0
          ? Math.round((activeVals.reduce((a, b) => a + b, 0) / activeVals.length) * 100) / 100
          : lr.chuva_mm_hora;
      const useLiveMax = lr.chuva_max_estacao_mm >= Number(existing.chuva_max_estacao_mm ?? 0);
      byHr.set(lr.horario, {
        ...existing,
        chuva_por_estacao: mergedSt,
        chuva_mm_hora: Math.round(Math.max(Number(existing.chuva_mm_hora ?? 0), lr.chuva_mm_hora, meanHr) * 100) / 100,
        chuva_max_estacao_mm: Math.round(Math.max(Number(existing.chuva_max_estacao_mm ?? 0), lr.chuva_max_estacao_mm) * 100) / 100,
        chuva_max_estacao_nome: useLiveMax ? lr.chuva_max_estacao_nome : existing.chuva_max_estacao_nome,
        vento_velocidade_kmh: Math.max(Number(existing.vento_velocidade_kmh ?? 0), lr.vento_velocidade_kmh),
        vento_rajada_kmh: Math.max(Number(existing.vento_rajada_kmh ?? 0), lr.vento_rajada_kmh),
        temperatura_c: lr.temperatura_c ?? existing.temperatura_c,
        umidade_pct: lr.umidade_pct ?? existing.umidade_pct,
        pressao_hpa: lr.pressao_hpa ?? existing.pressao_hpa,
      });
    }
    return Array.from(byHr.values()).sort((a, b) => String(a.horario || '').localeCompare(String(b.horario || '')));
  }, [historico, acumulados, activeSelectedIso]);

  if (!selectedDay && sortedDates.length === 0) {
    return null;
  }

  const rainMean = Number(selectedDay?.chuva_total_media_mm ?? 0);
  const isSingleStation = activeStationId !== 'all';
  const dayScopeMetrics = resolveDayMetricsForScope(selectedDay, activeStationId, activeStation?.nome);
  const rainMaxSt = dayScopeMetrics.rainMm;
  const sustMaxDay = dayScopeMetrics.sustKmh;
  const gustMaxDay = dayScopeMetrics.gustKmh;
  const rainPlancon = classifyRainPlancon(rainMaxSt);
  const windPlancon = classifyWindPlancon(
    isSingleStation ? sustMaxDay : Math.max(Number(selectedDay?.vento_vel_media_kmh ?? 0), sustMaxDay),
    gustMaxDay
  );
  const maxStationRainInDay = Math.max(0.1, ...selectedStations.map((s) => s.chuva_mm));

  return (
    <section
      id="calendario-diario-chuva-vento"
      className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 sm:p-7 space-y-6"
    >
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#E5E5E5] dark:border-[#233354]">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[#FF8244] shrink-0">
            <Calendar className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
                Calendário Diário — Chuva, Vento &amp; Rajadas
              </h2>
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/75">
                {sortedDates.length} dias registrados
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Tempo Real{acumulados?.atualizacao ? ` · ${acumulados.atualizacao.slice(11, 19)}` : ''}
              </span>
              {onRefreshLive && (
                <button
                  type="button"
                  onClick={onRefreshLive}
                  disabled={isRefreshingLive}
                  className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#FF8244] transition cursor-pointer disabled:opacity-60"
                  title="Sincronizar agora estações ao vivo e calendário"
                >
                  {isRefreshingLive ? 'Sincronizando...' : 'Atualizar'}
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
              Alterne entre toda a rede ou uma estação individual para acompanhar dia a dia a chuva, o vento e as rajadas em cada bairro monitorado.
            </p>
          </div>
        </div>

        {/* Atalhos rápidos */}
        <div className="flex flex-wrap items-center gap-2">
          {dailyMap.has(todayIso) && (
            <button
              type="button"
              onClick={() => handlePickDay(todayIso)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                activeSelectedIso === todayIso
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244]'
                  : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
              }`}
            >
              Hoje ({formatDateBrFromIso(todayIso).slice(0, 5)})
            </button>
          )}
          {monthStats && monthStats.wettestMaxMm > 0 && (
            <button
              type="button"
              onClick={() => handlePickDay(monthStats.wettestDay.data_iso)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] transition cursor-pointer"
              title="Saltar para o dia com maior acumulado em estação do mês exibido"
            >
              + Chuvoso: {formatDateBrFromIso(monthStats.wettestDay.data_iso).slice(0, 5)} (
              {monthStats.wettestMaxMm.toFixed(1)} mm)
            </button>
          )}
          {monthStats && monthStats.windiestMaxKmh > 0 && (
            <button
              type="button"
              onClick={() => handlePickDay(monthStats.windiestDay.data_iso)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] transition cursor-pointer"
              title="Saltar para o dia com maior rajada no mês exibido"
            >
              Maior Rajada: {formatDateBrFromIso(monthStats.windiestDay.data_iso).slice(0, 5)} (
              {monthStats.windiestMaxKmh.toFixed(0)} km/h)
            </button>
          )}

          {/* Exportação Ultra-HD em PNG */}
          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                exportMenuOpen
                  ? 'bg-[#FF8244] text-[#000000] border-[#FF8244]'
                  : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
              }`}
              title="Gerar e baixar imagem PNG em resolução Ultra HD / 4K deste calendário"
            >
              <Camera className={`w-3.5 h-3.5 ${exportMenuOpen ? 'text-[#000000]' : 'text-[#FF8244]'}`} />
              <span>Salvar Imagem HD</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${exportMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {exportMenuOpen && (
              <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-30 w-[336px] max-w-[92vw] rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xl p-3 space-y-2.5">
                <div className="pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div className="text-xs font-bold text-[#14213D] dark:text-white">
                    Gerar Imagem do Calendário em Ultra HD
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                    PNG vetorial sem perda · Ultra HD até 5760 × 3240 px
                  </div>
                  <div className="text-[10px] font-mono text-[#FF8244] font-semibold mt-0.5 truncate">
                    Escopo: {activeStation ? shortenStationChipName(activeStation.nome, activeStation.id) : 'Toda a Rede Municipal'}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-slate-500 dark:text-[#E5E5E5]/70">Fundo da imagem:</span>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                    {(['auto', 'dark', 'light'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setExportTheme(t)}
                        className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                          exportTheme === t
                            ? 'bg-[#FF8244] text-[#000000]'
                            : 'text-slate-600 dark:text-[#E5E5E5]/75'
                        }`}
                      >
                        {t === 'auto' ? 'Site' : t === 'dark' ? 'Escuro' : 'Claro'}
                      </button>
                    ))}
                  </div>
                </div>

                {(() => {
                  const runCalendarExport = async (fmt: CalendarExportFormat) => {
                    setExportingFmt(fmt);
                    setExportDone(null);
                    try {
                      const docDark =
                        typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
                      const siteIsDark = darkTheme ?? docDark;
                      const useDark = exportTheme === 'auto' ? siteIsDark : exportTheme === 'dark';

                      await exportCalendarToHighResPng({
                        format: fmt,
                        darkTheme: useDark,
                        year: viewYear,
                        month1to12: viewMonth,
                        monthLabel: `${MONTHS_PT[viewMonth - 1]} ${viewYear}`,
                        cells: calendarCells,
                        dailyMap,
                        selectedDay,
                        selectedStationCode: isSingleStation ? activeStationId : undefined,
                        selectedStationLabel: isSingleStation ? activeStation?.nome || activeStationId : undefined,
                        selectedDayMetrics: {
                          rainMean,
                          rainMaxMm: rainMaxSt,
                          rainMaxStation: dayScopeMetrics.rainStation,
                          sustMaxKmh: sustMaxDay,
                          sustMaxStation: dayScopeMetrics.sustStation,
                          gustMaxKmh: gustMaxDay,
                          gustMaxStation: dayScopeMetrics.gustStation,
                        },
                        selectedStations,
                        monthStats: monthStats
                          ? {
                              rainyDays: monthStats.rainyDays,
                              totalDays: monthStats.totalDays,
                              monthMeanTotalMm: monthStats.monthMeanTotalMm,
                              monthMaxStationTotalMm: monthStats.monthMaxStationTotalMm,
                              monthMaxStationName: monthStats.monthMaxStationName,
                              wettestDayIso: monthStats.wettestDay.data_iso,
                              wettestMaxMm: monthStats.wettestMaxMm,
                              wettestStation: resolveDayMetricsForScope(
                                monthStats.wettestDay,
                                activeStationId,
                                activeStation?.nome
                              ).rainStation,
                              windiestDayIso: monthStats.windiestDay.data_iso,
                              windiestMaxKmh: monthStats.windiestMaxKmh,
                              windiestStation: resolveDayMetricsForScope(
                                monthStats.windiestDay,
                                activeStationId,
                                activeStation?.nome
                              ).gustStation,
                            }
                          : null,
                        todayIso,
                        resolveDayMetrics: (rec) => {
                          const m = resolveDayMetricsForScope(rec, activeStationId, activeStation?.nome);
                          return { rainMm: m.rainMm, gustKmh: m.gustKmh, hasData: m.hasData };
                        },
                        siteBase,
                      });

                      const msgMap: Record<CalendarExportFormat, string> = {
                        '4k': 'Painel 4K salvo em Ultra HD!',
                        story: 'Stories 9:16 salvo em Ultra HD!',
                        post: 'Post 4:5 salvo em 3240×4050!',
                        calendar_only: 'Calendário Mensal salvo em 3240×4050!',
                      };
                      setExportDone(msgMap[fmt]);
                      window.setTimeout(() => setExportDone(null), 3500);
                    } catch (err) {
                      console.error('Erro ao gerar imagem do calendário:', err);
                    } finally {
                      setExportingFmt(null);
                    }
                  };

                  const options: Array<{
                    fmt: CalendarExportFormat;
                    title: string;
                    loading: string;
                    sub: string;
                    icon: React.ReactNode;
                    badge?: string;
                  }> = [
                    {
                      fmt: '4k',
                      title: 'Painel Completo 4K (16:9)',
                      loading: 'Gerando Painel 4K...',
                      sub: 'Até 5760 × 3240 px · Painel 4K/Ultra HD Completo',
                      icon: <Monitor className="w-4 h-4 text-[#FF8244] shrink-0" />,
                      badge: 'MAX HD',
                    },
                    {
                      fmt: 'story',
                      title: 'Stories Instagram (9:16)',
                      loading: 'Gerando Stories...',
                      sub: 'Até 3240 × 5760 px · Ultra HD PNG',
                      icon: <Smartphone className="w-4 h-4 text-[#FF8244] shrink-0" />,
                    },
                    {
                      fmt: 'post',
                      title: 'Post Feed Instagram (4:5)',
                      loading: 'Gerando Post...',
                      sub: '3240 × 4050 px · Ultra HD PNG',
                      icon: <Square className="w-4 h-4 text-[#FF8244] shrink-0" />,
                    },
                    {
                      fmt: 'calendar_only',
                      title: 'Só Calendário Mensal (4:5)',
                      loading: 'Gerando Calendário...',
                      sub: '2160 × 2700 px · Grade Ampliada do Mês',
                      icon: <Calendar className="w-4 h-4 text-[#FF8244] shrink-0" />,
                    },
                  ];

                  return (
                    <div className="space-y-1.5 pt-0.5">
                      {options.map((opt) => (
                        <button
                          key={opt.fmt}
                          type="button"
                          disabled={exportingFmt !== null}
                          onClick={() => runCalendarExport(opt.fmt)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] hover:border-[#FF8244] text-left transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {opt.icon}
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#14213D] dark:text-white flex items-center gap-1.5">
                                <span className="truncate">{exportingFmt === opt.fmt ? opt.loading : opt.title}</span>
                                {opt.badge && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#FF8244] text-[#000000] text-[9px] font-mono font-extrabold shrink-0">
                                    {opt.badge}
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 truncate">
                                {opt.sub}
                              </div>
                            </div>
                          </div>
                          <Download className="w-4 h-4 text-[#FF8244] shrink-0" />
                        </button>
                      ))}
                      {exportDone && (
                        <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-600 dark:text-emerald-400 pt-1">
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span>{exportDone}</span>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Seletor de Estação do Calendário */}
      {stationOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pb-1">
          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 mr-1">
            <MapPin className="w-3.5 h-3.5 text-[#FF8244]" />
            Estação do calendário:
          </span>
          <button
            type="button"
            onClick={() => setSelectedStationId('all')}
            className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold border transition cursor-pointer ${
              !isSingleStation
                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244] shadow-2xs'
                : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
            }`}
          >
            Todas (Rede)
          </button>
          {stationOptions.map((st) => {
            const active = activeStationId === st.id;
            const stMonthMm = monthTotalByStation.get(st.id) ?? 0;
            const stHasMonthData = monthDays.some((d) => resolveDayMetricsForScope(d, st.id, st.nome).hasData);
            const shortLbl = shortenStationChipName(st.nome, st.id);
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setSelectedStationId(st.id)}
                title={
                  stHasMonthData
                    ? `${st.nome} (${st.id}) · Acumulado no mês: ${stMonthMm.toFixed(1)} mm`
                    : `${st.nome} (${st.id}) · Sem leituras registradas neste mês`
                }
                className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium border transition cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244] font-semibold shadow-2xs'
                    : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/85 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                }`}
              >
                <span>{shortLbl}</span>
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    active
                      ? 'opacity-90'
                      : stHasMonthData
                      ? 'text-[#FF8244] font-semibold'
                      : 'text-slate-400 dark:text-[#E5E5E5]/45'
                  }`}
                >
                  {stHasMonthData ? `${stMonthMm.toFixed(1)} mm` : 'Sem dados'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Layout Principal: Calendário à esquerda (5 cols) | Painel do Dia Selecionado à direita (7 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* CALENDÁRIO MENSAL */}
        <div className="xl:col-span-5 space-y-4">
          {/* Barra de Navegação Mensal */}
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
            <button
              type="button"
              disabled={!prevMonthYm}
              onClick={() => prevMonthYm && setViewMonthYm(prevMonthYm)}
              aria-label="Mês anterior"
              className={`p-1.5 rounded-lg border transition ${
                prevMonthYm
                  ? 'bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244] cursor-pointer'
                  : 'opacity-40 cursor-not-allowed border-transparent text-slate-400'
              }`}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="text-center">
              <div className="font-display text-sm sm:text-base font-semibold text-[#14213D] dark:text-white">
                {MONTHS_PT[viewMonth - 1]} {viewYear}
                {activeStation && (
                  <span className="ml-1.5 text-xs font-mono text-[#FF8244]">
                    · {shortenStationChipName(activeStation.nome, activeStation.id)}
                  </span>
                )}
              </div>
              {monthStats && (
                <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                  {monthStats.hasDataInMonth ? (
                    <>
                      Acumulado mês: <strong className="text-[#FF8244]">{monthStats.monthMaxStationTotalMm.toFixed(1)} mm</strong> · + chuvoso:{' '}
                      {formatDateBrFromIso(monthStats.wettestDay.data_iso).slice(0, 5)} ({monthStats.wettestMaxMm.toFixed(1)} mm) ·{' '}
                      {monthStats.rainyDays} de {monthStats.totalDays} dias com chuva
                    </>
                  ) : (
                    <span>Sem leituras registradas nesta estação durante este mês</span>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!nextMonthYm}
              onClick={() => nextMonthYm && setViewMonthYm(nextMonthYm)}
              aria-label="Próximo mês"
              className={`p-1.5 rounded-lg border transition ${
                nextMonthYm
                  ? 'bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244] cursor-pointer'
                  : 'opacity-40 cursor-not-allowed border-transparent text-slate-400'
              }`}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Seletor rápido de meses disponíveis */}
          {availableMonths.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {availableMonths.map((ym) => {
                const [y, m] = ym.split('-').map(Number);
                const active = ym === viewMonthYm;
                return (
                  <button
                    key={ym}
                    type="button"
                    onClick={() => {
                      setViewMonthYm(ym);
                      const firstDayInMonth = sortedDates.find((d) => d.startsWith(ym));
                      if (ym === todayIso.slice(0, 7) && dailyMap.has(todayIso)) {
                        handlePickDay(todayIso);
                      } else if (firstDayInMonth) {
                        handlePickDay(firstDayInMonth);
                      }
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono transition cursor-pointer border ${
                      active
                        ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244] font-semibold'
                        : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/75 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                    }`}
                  >
                    {MONTHS_SHORT_PT[(m || 1) - 1]}/{String(y).slice(2)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Cabeçalho Dias da Semana */}
          <div className="grid grid-cols-7 gap-1.5 text-center">
            {WEEKDAYS_PT.map((wd) => (
              <div
                key={wd}
                className="text-[10.5px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/60 py-1"
              >
                {wd}
              </div>
            ))}

            {calendarCells.map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} className="min-h-[56px] sm:min-h-[62px]" aria-hidden="true" />;
              }
              const entry = dailyMap.get(cell.dateIso);
              const isSelected = cell.dateIso === activeSelectedIso;
              const isToday = cell.dateIso === todayIso;
              if (!entry) {
                return (
                  <div
                    key={cell.dateIso}
                    className="min-h-[56px] sm:min-h-[62px] rounded-lg border border-dashed border-[#E5E5E5]/70 dark:border-[#233354]/60 p-1.5 flex flex-col justify-between opacity-40 select-none"
                  >
                    <span className="font-mono text-[11px] text-slate-400 text-left">{cell.dayNum}</span>
                    <span className="font-mono text-[9px] text-slate-400">--</span>
                  </div>
                );
              }

              const cellScope = resolveDayMetricsForScope(entry, activeStationId, activeStation?.nome);
              if (!cellScope.hasData) {
                return (
                  <button
                    key={cell.dateIso}
                    type="button"
                    onClick={() => handlePickDay(cell.dateIso)}
                    title={`${formatDateBrFromIso(cell.dateIso)} · Sem leitura registrada para ${activeStation?.nome || activeStationId}`}
                    className={`min-h-[56px] sm:min-h-[62px] rounded-lg border border-dashed p-1 sm:p-1.5 flex flex-col justify-between text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244]'
                        : 'border-[#E5E5E5]/70 dark:border-[#233354]/60 opacity-60 hover:opacity-100'
                    }`}
                  >
                    <span className="font-mono text-xs font-bold tabular-nums leading-none">{cell.dayNum}</span>
                    <span className="font-mono text-[9.5px] opacity-70">--</span>
                  </button>
                );
              }
              const mm = cellScope.rainMm;
              const raj = cellScope.gustKmh;
              const toneClass = getRainCellTone(mm, isSelected);

              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  onClick={() => handlePickDay(cell.dateIso)}
                  title={`${formatDateBrFromIso(cell.dateIso)} · ${isSingleStation ? cellScope.rainStation : `Maior chuva (${cellScope.rainStation})`}: ${mm.toFixed(1)} mm${raj > 0 ? ` · Rajada máx: ${raj.toFixed(1)} km/h` : ''}`}
                  aria-label={`${formatDateBrFromIso(cell.dateIso)}: ${cellScope.rainStation} ${mm.toFixed(1)} mm${raj > 0 ? `, rajada máxima ${raj.toFixed(0)} km/h` : ''}`}
                  aria-pressed={isSelected}
                  className={`min-h-[56px] sm:min-h-[62px] rounded-lg border p-1 sm:p-1.5 flex flex-col justify-between text-left transition cursor-pointer ${toneClass}`}
                >
                  <div className="w-full flex items-center justify-between gap-0.5">
                    <span className="font-mono text-xs font-bold tabular-nums leading-none">{cell.dayNum}</span>
                    {isToday && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isSelected ? 'bg-[#FF8244] dark:bg-[#0B1324]' : 'bg-emerald-500'
                        }`}
                        title="Hoje (atualizado ao vivo)"
                      />
                    )}
                  </div>

                  <div className="w-full space-y-0.5 overflow-hidden">
                    <div
                      className={`font-mono text-[9.5px] sm:text-[10px] font-semibold tabular-nums tracking-tighter leading-tight whitespace-nowrap ${
                        isSelected
                          ? 'text-white dark:text-[#0B1324]'
                          : mm >= 15
                            ? 'text-[#C2410C] dark:text-[#FF8244]'
                            : mm > 0
                              ? 'text-sky-700 dark:text-sky-300'
                              : 'text-slate-400 dark:text-[#E5E5E5]/50'
                      }`}
                    >
                      {mm >= 0.1 ? mm.toFixed(1) : '0'}
                      <span className="text-[7.5px] font-normal opacity-80 ml-0.5">mm</span>
                    </div>
                    {raj > 0 && (
                      <div
                        className={`font-mono text-[8.5px] sm:text-[9px] tabular-nums tracking-tighter leading-none whitespace-nowrap ${
                          isSelected
                            ? 'text-white/85 dark:text-[#0B1324]/80'
                            : raj >= 41
                              ? 'text-[#FF8244] font-semibold'
                              : 'text-slate-500 dark:text-[#E5E5E5]/60'
                        }`}
                      >
                        {Math.round(raj)}
                        <span className="text-[7px] font-normal opacity-80 ml-0.5">km/h</span>
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Legenda compacta */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]" />
              0 mm (seco)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-sky-500/20 border border-sky-400/50" />
              1–14,9 mm
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#FF8244]/25 border border-[#FF8244]/60" />
              15–49,9 mm
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-500/25 border border-rose-400/60" />
              ≥ 50 mm
            </span>
          </div>
        </div>

        {/* DETALHE COMPLETO DO DIA SELECIONADO */}
        {selectedDay && (
          <div className="xl:col-span-7 space-y-5 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 sm:p-6">
            {/* Cabeçalho do Dia */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
                    {formatWeekdayFullPt(selectedDay.data_iso)} — {selectedDay.data_br || formatDateBrFromIso(selectedDay.data_iso)}
                  </h3>
                  {selectedDay.is_live_today && (
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Ao vivo hoje
                    </span>
                  )}
                  {activeStation && (
                    <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono font-semibold px-2 py-0.5 rounded-full bg-[#FF8244]/15 text-[#C2410C] dark:text-[#FF8244] border border-[#FF8244]/40">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>{shortenStationChipName(activeStation.nome, activeStation.id)}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedStationId('all')}
                        className="underline hover:opacity-80 cursor-pointer ml-0.5"
                      >
                        Todas
                      </button>
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                  {selectedDay.horas_registradas ? `${selectedDay.horas_registradas}h monitoradas` : 'Monitoramento contínuo'}
                  {selectedDay.horas_com_chuva !== undefined ? ` · ${selectedDay.horas_com_chuva}h com chuva na rede` : ''}
                  {selectedDay.live_atualizacao ? ` · Sync ${selectedDay.live_atualizacao}` : ''}
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full border ${getRainBadgeTone(
                  rainMaxSt
                )}`}
              >
                <CloudRain className="w-3.5 h-3.5" />
                {(isSingleStation ? rainMaxSt <= 0.1 : rainMaxSt <= 0.1 && rainMean <= 0.1)
                  ? 'Sem chuva'
                  : rainPlancon.titulo}
              </span>
            </div>

            {/* 4 KPIs do Dia Selecionado */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* 1. Maior Registro no Dia / Acumulado na Estação */}
              <div className="p-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/65">
                  <MapPin className="w-3.5 h-3.5 text-[#FF8244]" />
                  <span>{isSingleStation ? 'Acumulado da Estação' : 'Maior Registro no Dia'}</span>
                </div>
                <div className="font-mono text-2xl font-bold text-[#FF8244] tabular-nums">
                  {dayScopeMetrics.hasData ? `${rainMaxSt.toFixed(1)} mm` : '--'}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 leading-snug" title={dayScopeMetrics.rainStation}>
                  {dayScopeMetrics.hasData
                    ? rainMaxSt > 0
                      ? dayScopeMetrics.rainStation
                      : isSingleStation
                        ? `Sem chuva em ${shortenStationChipName(dayScopeMetrics.rainStation, activeStationId)}`
                        : 'Sem registro de chuva na rede'
                    : 'Sem leitura para esta estação neste dia'}
                  {!isSingleStation && Number(selectedDay.chuva_pico_hora_mm ?? 0) > 0
                    ? ` · Pico ${Number(selectedDay.chuva_pico_hora_mm).toFixed(1)} mm às ${selectedDay.chuva_pico_horario || '--'}`
                    : ''}
                </div>
              </div>

              {/* 2. Média da Rede Municipal */}
              <div className="p-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/65">
                  <CloudRain className="w-3.5 h-3.5 text-[#FF8244]" />
                  <span>Média Municipal da Rede</span>
                </div>
                <div className="font-mono text-2xl font-bold text-[#14213D] dark:text-white tabular-nums">
                  {rainMean.toFixed(1)} mm
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
                  {selectedDay.horas_com_chuva !== undefined ? `${selectedDay.horas_com_chuva}h com registro na rede` : 'Média entre estações'}
                </div>
              </div>

              {/* 3. Maior Vento Sustentado */}
              <div className="p-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/65">
                  <Compass className="w-3.5 h-3.5 text-[#FF8244]" />
                  <span>{isSingleStation ? 'Vento Máx. (Estação)' : 'Vento Máximo (Sust.)'}</span>
                </div>
                <div className="font-mono text-2xl font-bold text-[#14213D] dark:text-white tabular-nums flex flex-wrap items-center gap-2">
                  <span>{sustMaxDay > 0 ? `${sustMaxDay.toFixed(1)} km/h` : '--'}</span>
                  {selectedDay.giro_quadrante_sul && (
                    <span className="text-[10px] font-sans font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-400/40">
                      Giro Quadrante Sul
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 tabular-nums leading-snug">
                  {dayScopeMetrics.sustStation && sustMaxDay > 0
                    ? `${dayScopeMetrics.sustStation}${
                        !isSingleStation && selectedDay.vento_vel_max_horario && selectedDay.vento_vel_max_horario !== '--'
                          ? ` às ${selectedDay.vento_vel_max_horario}`
                          : ''
                      } · `
                    : isSingleStation && activeStation?.tipo === 'pluviometrica'
                      ? 'Pluviômetro sem sensor eólico · '
                      : ''}
                  Predom.: {selectedDay.vento_dir_predominante || '--'} · Méd.:{' '}
                  {Number(selectedDay.vento_vel_media_kmh ?? 0).toFixed(1)} km/h
                </div>
              </div>

              {/* 4. Rajada Máxima */}
              <div className="p-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/65">
                  <Wind className="w-3.5 h-3.5 text-[#FF8244]" />
                  <span>{isSingleStation ? 'Rajada Máx. (Estação)' : 'Rajada Máxima do Dia'}</span>
                </div>
                <div className="font-mono text-2xl font-bold text-[#14213D] dark:text-white tabular-nums">
                  {gustMaxDay > 0 ? `${gustMaxDay.toFixed(1)} km/h` : '--'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                  {gustMaxDay > 0
                    ? `${dayScopeMetrics.gustStation}${
                        !isSingleStation && selectedDay.vento_rajada_max_horario ? ` às ${selectedDay.vento_rajada_max_horario}` : ''
                      } · ${windPlancon.gustTitulo} (${windPlancon.riscoLabel})`
                    : isSingleStation && activeStation?.tipo === 'pluviometrica'
                      ? 'Estação apenas pluviométrica (CEMADEN)'
                      : 'Sem rajada registrada'}
                </div>
              </div>
            </div>

            {/* Condições Complementares & Sinótica */}
            <div className="p-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[11px] text-slate-600 dark:text-[#E5E5E5]/80">
                {selectedDay.temp_min_c !== undefined && selectedDay.temp_max_c !== undefined && (
                  <span className="inline-flex items-center gap-1">
                    <Thermometer className="w-3.5 h-3.5 text-[#FF8244]" />
                    Temp.: {Number(selectedDay.temp_min_c).toFixed(1)}° – {Number(selectedDay.temp_max_c).toFixed(1)}°C
                  </span>
                )}
                {selectedDay.umidade_media_pct !== undefined && (
                  <span className="inline-flex items-center gap-1">
                    <Droplets className="w-3.5 h-3.5 text-[#FF8244]" />
                    Umid. méd.: {Math.round(Number(selectedDay.umidade_media_pct))}%
                  </span>
                )}
                {selectedDay.pressao_min_hpa !== undefined && selectedDay.pressao_max_hpa !== undefined && (
                  <span className="inline-flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5 text-[#FF8244]" />
                    Pressão: {Number(selectedDay.pressao_min_hpa).toFixed(1)}–{Number(selectedDay.pressao_max_hpa).toFixed(1)} hPa
                  </span>
                )}
              </div>

              {selectedDay.sistema_atuante_dia && (
                <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                  <span className="font-semibold text-[#14213D] dark:text-white">Sistema atuante: </span>
                  <span className="text-slate-700 dark:text-[#E5E5E5]/85">{selectedDay.sistema_atuante_dia}</span>
                </div>
              )}

              {selectedDay.caracteristicas_dia && (
                <p className="text-slate-600 dark:text-[#E5E5E5]/75 leading-relaxed">{selectedDay.caracteristicas_dia}</p>
              )}
            </div>

            {/* Chuva & Rajada por Estação naquele Dia */}
            {selectedStations.length > 0 && (
              <div className="p-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#14213D] dark:text-white">
                  <span>Acumulado, Vento &amp; Rajada Máxima por Estação ({selectedDay.data_br || formatDateBrFromIso(selectedDay.data_iso)})</span>
                  <span className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                    {selectedStations.length} estações · clique p/ filtrar calendário
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {selectedStations.map((st) => {
                    const pct = st.chuva_mm > 0 ? Math.max(4, Math.min(100, Math.round((st.chuva_mm / maxStationRainInDay) * 100))) : 0;
                    const canSelect = selectableStationIds.has(st.code);
                    const isActiveCard = activeStationId === st.code;
                    return (
                      <button
                        key={st.code}
                        type="button"
                        disabled={!canSelect}
                        onClick={() => canSelect && setSelectedStationId((prev) => (prev === st.code ? 'all' : st.code))}
                        className={`text-left p-2.5 rounded-lg border space-y-1.5 transition ${
                          isActiveCard
                            ? 'bg-[#FF8244]/10 dark:bg-[#FF8244]/15 border-[#FF8244] ring-1 ring-[#FF8244]/40 cursor-pointer'
                            : canSelect
                              ? 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] cursor-pointer'
                              : 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] cursor-default'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[#14213D] dark:text-white truncate flex items-center gap-1.5" title={st.nome}>
                            <span className="truncate">{st.nome}</span>
                            {isActiveCard && (
                              <span className="px-1.5 py-0.2 rounded bg-[#FF8244] text-[#000000] text-[9px] font-mono font-bold shrink-0">
                                NO CALENDÁRIO
                              </span>
                            )}
                          </span>
                          <span className="font-mono font-bold text-[#14213D] dark:text-[#FF8244] tabular-nums shrink-0">
                            {st.chuva_mm.toFixed(1)} mm
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-1.5 rounded-full bg-[#FF8244] transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 gap-1.5">
                          <span className="shrink-0">{st.code}</span>
                          <span
                            className="text-right truncate"
                            title={
                              st.rajada_max_kmh > 0 || st.vento_max_kmh > 0
                                ? `Vento máx: ${st.vento_max_kmh.toFixed(1)} km/h | Rajada máx: ${st.rajada_max_kmh.toFixed(1)} km/h`
                                : 'Pluviômetro'
                            }
                          >
                            {st.rajada_max_kmh > 0 || st.vento_max_kmh > 0
                              ? `${st.vento_max_kmh > 0 ? `Vento ${st.vento_max_kmh.toFixed(1)} · ` : ''}Raj. ${st.rajada_max_kmh.toFixed(1)} km/h`
                              : 'Pluviômetro'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Evolução Horária do Dia */}
            {selectedDayHourly.length > 0 && (
              <div className="rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowHourlyRows((v) => !v)}
                  className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-[#14213D] dark:text-white hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 transition cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5 text-[#FF8244]" />
                    <span>Evolução Hora a Hora do Dia ({selectedDayHourly.length} registros)</span>
                  </span>
                  {showHourlyRows ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {showHourlyRows && (
                  <div className="border-t border-[#E5E5E5] dark:border-[#233354] overflow-x-auto max-h-[340px]">
                    <table className="w-full min-w-[540px] text-left border-collapse text-[11px] font-mono">
                      <thead className="bg-[#F7F8FA] dark:bg-[#0B1324] sticky top-0 text-slate-500 dark:text-[#E5E5E5]/70">
                        <tr className="border-b border-[#E5E5E5] dark:border-[#233354]">
                          <th className="py-2 px-3">Hora</th>
                          <th className="py-2 px-2 text-right">Chuva Méd.</th>
                          <th className="py-2 px-2 text-right">
                            {isSingleStation
                              ? `Chuva (${shortenStationChipName(activeStation?.nome, activeStationId).split(' ')[0]})`
                              : 'Pico Est.'}
                          </th>
                          <th className="py-2 px-2 text-right">Vento / Dir</th>
                          <th className="py-2 px-2 text-right">Rajada</th>
                          <th className="py-2 px-3 text-right">Temp / Umid</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                        {selectedDayHourly.map((hr) => (
                          <tr key={hr.horario} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/50">
                            <td className="py-1.5 px-3 font-semibold text-[#14213D] dark:text-white">{hr.horario}</td>
                            <td className="py-1.5 px-2 text-right tabular-nums">
                              {Number(hr.chuva_mm_hora ?? 0).toFixed(1)} mm
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-[#FF8244]">
                              {isSingleStation
                                ? hr.chuva_por_estacao && hr.chuva_por_estacao[activeStationId] !== undefined
                                  ? `${Number(hr.chuva_por_estacao[activeStationId]).toFixed(1)} mm`
                                  : '--'
                                : `${Number(hr.chuva_max_estacao_mm ?? 0).toFixed(1)} mm`}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums">
                              {hr.vento_direcao_cardeal || '--'} {Number(hr.vento_velocidade_kmh ?? 0).toFixed(0)} km/h
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums font-semibold">
                              {Number(hr.vento_rajada_kmh ?? 0).toFixed(0)} km/h
                            </td>
                            <td className="py-1.5 px-3 text-right tabular-nums text-slate-500 dark:text-[#E5E5E5]/70">
                              {hr.temperatura_c != null ? `${Number(hr.temperatura_c).toFixed(1)}°` : '--'} ·{' '}
                              {hr.umidade_pct != null ? `${Math.round(Number(hr.umidade_pct))}%` : '--'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
