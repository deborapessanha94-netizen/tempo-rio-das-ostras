/**
 * Camada de transparência por estação para Calor e Sensação Térmica.
 *
 * Discrimina explicitamente, estação por estação:
 * - Valor coletado pronto da plataforma da estação (Weather Underground: `feels_like_wu_*`)
 * - Índice de Calor calculado pelo site (fórmula NOAA/Rothfusz — sombra e vento fraco)
 * - Sensação Térmica calculada pelo site (Temperatura Aparente de Steadman — T, UR e vento)
 * - Diferença em °C entre o `feels like` da estação e o Índice de Calor calculado pelo site
 * - Situação no Controle de Qualidade (aprovada, atenção, suspeita, divergente ou offline)
 *
 * Regras rígidas:
 * - Se um campo faltar (ex.: `feels like` não coletado), exibe "sem dado" — NUNCA copia cálculo no lugar.
 * - Estação offline ou com leitura antiga (> 60 min) é identificada explicitamente, nunca como atual.
 * - Estação sinalizada continua visível com seus valores brutos, mas nunca comanda o pico oficial.
 */

import type { HeatIndicesDataset, HeatPeakTodaySummary, HeatStationReading } from './heatIndex.ts';
import { computeDataAgeMinutes, formatBrtDateTime, parseTimestampBrtOrUtcMs } from './timezoneUtils.ts';

export const HEAT_METHODOLOGY_SIMPLE_NOTE =
  'Como cada número é obtido: o sensor da estação mede temperatura do ar, umidade relativa e vento. ' +
  'A sensação da estação (feels like) vem pronta da plataforma dela (Weather Underground). ' +
  'O Índice de Calor (NOAA, para sombra e vento fraco) e a Sensação Térmica (Steadman, considerando o vento) ' +
  'são calculados pelo próprio site a partir dessas medições. Diferenças pequenas entre os métodos são normais. ' +
  'Quando uma estação mede temperatura muito acima das vizinhas ou fica desatualizada/offline, seus valores brutos ' +
  'continuam visíveis com aviso, mas ela não comanda o pico oficial da cidade.';

export const STATION_STALE_MINUTES_THRESHOLD = 60;

export type StationQcBadgeStatus = 'ok' | 'atencao' | 'suspeita' | 'divergente' | 'offline';

export interface HeatStationBreakdownRow {
  codigo: string;
  nome: string;
  horarioLeituraBrt: string;
  idadeMinutos: number | null;
  idadeLabel: string;
  isStale: boolean;
  isOffline: boolean;
  tempAtualC: number | null;
  urAtualPct: number | null;
  ventoAtualKmh: number | null;
  tempMaxHojeC: number | null;
  horaTempMaxBrt: string | null;
  tempMaxDisplay: string;
  feelsLikeWuMaxC: number | null;
  feelsLikeWuAtualC: number | null;
  feelsLikeWuDisplay: string;
  feelsLikeWuAtualDisplay: string | null;
  feelsLikeWuOrigem: string;
  icMaxHojeC: number | null;
  horaIcMaxBrt: string | null;
  icAtualC: number | null;
  icMaxDisplay: string;
  icAtualDisplay: string | null;
  icOrigem: string;
  steadmanAtualC: number | null;
  steadmanDisplay: string;
  steadmanOrigem: string;
  diffWuMinusIcC: number | null;
  diffDisplay: string;
  diffBasisLabel: string;
  qcStatus: StationQcBadgeStatus;
  qcStatusLabel: string;
  aprovada: boolean;
  comandaPicoOficial: boolean;
  qcMotivo: string;
  corFaixaHex: string;
}

export interface HeatStationBreakdownSummary {
  rows: HeatStationBreakdownRow[];
  officialPeak: HeatPeakTodaySummary | null;
  excludedHighestRaw: HeatPeakTodaySummary | null;
  approvedCount: number;
  flaggedCount: number;
  offlineCount: number;
  totalCount: number;
  updatedBrt: string;
  updatedAgeLabel: string;
}

function toFiniteOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

function fmtTempBr(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return 'sem dado';
  return `${v.toFixed(1).replace('.', ',')}°C`;
}

function fmtSignedDiffBr(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return 'sem dado';
  const rounded = Math.round(v * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1).replace('.', ',')}°C`;
}

export function formatAgeMinutesPtBr(ageMin: number | null, isOffline = false): string {
  if (isOffline) {
    if (ageMin === null || !Number.isFinite(ageMin)) return 'Estação offline (sem leitura recente)';
    const mins = Math.max(0, Math.round(ageMin));
    if (mins < 60) return `Offline (última leitura há ${mins} min)`;
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `Offline (última leitura há ${hrs}h ${rem}min)` : `Offline (última leitura há ${hrs}h)`;
  }
  if (ageMin === null || !Number.isFinite(ageMin)) return 'Idade da leitura indisponível';
  const mins = Math.max(0, Math.round(ageMin));
  if (mins <= 1) return 'há menos de 1 min';
  if (mins < 60) return `há ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  const base = rem > 0 ? `há ${hrs}h ${rem}min` : `há ${hrs}h`;
  return mins > STATION_STALE_MINUTES_THRESHOLD ? `${base} (dado antigo)` : base;
}

function normalizeHhmmBrt(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || s === '--') return null;
  const m = s.match(/(\d{2}:\d{2})/);
  return m ? `${m[1]} BRT` : null;
}

function normalizeStatus(raw?: string | null, isOffline = false): StationQcBadgeStatus {
  if (isOffline) return 'offline';
  const s = String(raw || 'ok').toLowerCase();
  if (s === 'offline') return 'offline';
  if (s === 'divergente') return 'divergente';
  if (s === 'suspeita') return 'suspeita';
  if (s === 'atencao') return 'atencao';
  return 'ok';
}

function statusLabelOf(status: StationQcBadgeStatus): string {
  switch (status) {
    case 'ok':
      return 'Aprovada';
    case 'atencao':
      return 'Atenção';
    case 'suspeita':
      return 'Suspeita';
    case 'divergente':
      return 'Divergente';
    case 'offline':
      return 'Offline';
  }
}

function computeReadingAgeMinutes(st: HeatStationReading, nowMs: number): number | null {
  const tsRaw = st.horario_leitura_utc || st.ultima_leitura || st.qc?.horario_leitura_utc || null;
  if (tsRaw) {
    const computed = computeDataAgeMinutes(tsRaw, nowMs);
    if (computed !== null && Number.isFinite(computed)) {
      return Math.round(Math.max(0, computed) * 10) / 10;
    }
  }
  const fallback = st.idade_minutos ?? st.qc?.idade_minutos ?? null;
  return fallback !== null && Number.isFinite(Number(fallback)) ? Math.round(Math.max(0, Number(fallback)) * 10) / 10 : null;
}

function resolveHorarioBrt(st: HeatStationReading): string {
  if (st.horario_leitura_brt && st.horario_leitura_brt !== '--') return st.horario_leitura_brt;
  if (st.qc?.horario_leitura_brt && st.qc.horario_leitura_brt !== '--') return st.qc.horario_leitura_brt;
  if (st.ultima_leitura) {
    const ms = parseTimestampBrtOrUtcMs(st.ultima_leitura);
    if (ms > 0) return formatBrtDateTime(ms, true);
  }
  return 'sem dado';
}

export function buildHeatStationBreakdownRows(
  heat: HeatIndicesDataset | null | undefined,
  nowMs?: number
): HeatStationBreakdownSummary {
  const refNowMs = nowMs ?? Date.now();
  const estList = heat?.agora?.estacoes_tempo_real || [];
  const officialPeakRaw = heat?.agora?.maior_pico_hoje || null;
  const officialPeak = officialPeakRaw && officialPeakRaw.aprovado_qc !== false ? officialPeakRaw : null;
  const excludedHighestRaw = heat?.agora?.pico_sinalizado_excluido || null;

  const seenCodes = new Set<string>();
  const rows: HeatStationBreakdownRow[] = [];

  for (const st of estList) {
    seenCodes.add(st.codigo);
    const isOfflineFlag = st.online === false || st.qc?.status === 'offline';
    const ageMin = computeReadingAgeMinutes(st, refNowMs);
    const isStale = isOfflineFlag || (ageMin !== null && ageMin > STATION_STALE_MINUTES_THRESHOLD);
    const qcStatus = normalizeStatus(st.qc?.status, isOfflineFlag);
    const aprovada = !isOfflineFlag && !isStale && (st.qc ? st.qc.aprovada : st.aprovada_qc !== false);

    const tempAtualC = isOfflineFlag ? null : toFiniteOrNull(st.temp_c);
    const urAtualPct = isOfflineFlag ? null : toFiniteOrNull(st.ur_pct);
    const ventoAtualKmh = isOfflineFlag ? null : toFiniteOrNull(st.vento_kmh);
    const tempMaxHojeC = toFiniteOrNull(st.temp_max_hoje ?? (isOfflineFlag ? null : st.temp_c));
    const horaTempMaxBrt = normalizeHhmmBrt(st.hora_temp_max_hoje || (isOfflineFlag ? null : st.ultima_leitura));

    // Coletado pronto da estação (Weather Underground) — NUNCA copia cálculo no lugar
    const feelsWuMaxC = toFiniteOrNull(st.feels_like_wu_max_hoje);
    const feelsWuAtualC = isOfflineFlag ? null : toFiniteOrNull(st.feels_like_wu_c);
    const feelsWuMainC = feelsWuMaxC ?? feelsWuAtualC;

    // Calculado pelo site — Índice de Calor NOAA/Rothfusz (sombra e vento fraco)
    const icMaxHojeC = toFiniteOrNull(st.ic_max_hoje ?? (isOfflineFlag ? null : st.ic_c));
    const icAtualC = isOfflineFlag ? null : toFiniteOrNull(st.ic_c);
    const horaIcMaxBrt = normalizeHhmmBrt(st.hora_ic_max_hoje || (isOfflineFlag ? null : st.ultima_leitura));

    // Calculado pelo site — Sensação Térmica / Temperatura Aparente de Steadman (T, UR e vento)
    const steadmanAtualC = isOfflineFlag ? null : toFiniteOrNull(st.sensacao_c);

    // Diferença explícita: Feels Like da estação (WU) − Índice de Calor calculado pelo site (NOAA)
    let diffWuMinusIcC: number | null = null;
    let diffBasisLabel = 'sem base comparável';
    if (feelsWuMaxC !== null && icMaxHojeC !== null) {
      diffWuMinusIcC = Math.round((feelsWuMaxC - icMaxHojeC) * 10) / 10;
      diffBasisLabel = 'pico: estação (WU) − site (NOAA)';
    } else if (feelsWuAtualC !== null && icAtualC !== null) {
      diffWuMinusIcC = Math.round((feelsWuAtualC - icAtualC) * 10) / 10;
      diffBasisLabel = 'atual: estação (WU) − site (NOAA)';
    }

    const comandaPicoOficial = Boolean(
      aprovada && officialPeak && officialPeak.codigo === st.codigo && officialPeak.aprovado_qc !== false
    );

    const qcMotivo =
      st.qc?.motivo ||
      (isOfflineFlag
        ? 'Estação sem comunicação recente (offline); excluída da mediana e do pico oficial.'
        : isStale
          ? `Leitura antiga (${formatAgeMinutesPtBr(ageMin, false)}); não considerada como condição atual.`
          : 'Leitura coerente com estações vizinhas e referência municipal.');

    rows.push({
      codigo: st.codigo,
      nome: st.nome,
      horarioLeituraBrt: resolveHorarioBrt(st),
      idadeMinutos: ageMin,
      idadeLabel: formatAgeMinutesPtBr(ageMin, isOfflineFlag),
      isStale,
      isOffline: isOfflineFlag,
      tempAtualC,
      urAtualPct,
      ventoAtualKmh,
      tempMaxHojeC,
      horaTempMaxBrt,
      tempMaxDisplay: fmtTempBr(tempMaxHojeC),
      feelsLikeWuMaxC: feelsWuMaxC,
      feelsLikeWuAtualC: feelsWuAtualC,
      feelsLikeWuDisplay: fmtTempBr(feelsWuMainC),
      feelsLikeWuAtualDisplay:
        feelsWuMaxC !== null && feelsWuAtualC !== null ? fmtTempBr(feelsWuAtualC) : null,
      feelsLikeWuOrigem: 'coletado da estação (Weather Underground)',
      icMaxHojeC,
      horaIcMaxBrt,
      icAtualC,
      icMaxDisplay: fmtTempBr(icMaxHojeC),
      icAtualDisplay: icMaxHojeC !== null && icAtualC !== null ? fmtTempBr(icAtualC) : null,
      icOrigem: 'calculado pelo site (NOAA · sombra e vento fraco)',
      steadmanAtualC,
      steadmanDisplay: fmtTempBr(steadmanAtualC),
      steadmanOrigem: 'calculado pelo site (Steadman · T, UR e vento)',
      diffWuMinusIcC,
      diffDisplay: fmtSignedDiffBr(diffWuMinusIcC),
      diffBasisLabel,
      qcStatus: isStale && qcStatus === 'ok' ? 'offline' : qcStatus,
      qcStatusLabel: statusLabelOf(isStale && qcStatus === 'ok' ? 'offline' : qcStatus),
      aprovada,
      comandaPicoOficial,
      qcMotivo,
      corFaixaHex: isOfflineFlag ? '#64748B' : st.cor_pico_hoje || st.cor_hex || '#64748B',
    });
  }

  // Inclui estações offline presentes no resumo do QC mesmo que ausentes em estacoes_tempo_real
  const flaggedFromSummary = heat?.agora?.controle_qualidade?.estacoes_sinalizadas || [];
  for (const fl of flaggedFromSummary) {
    if (seenCodes.has(fl.codigo)) continue;
    seenCodes.add(fl.codigo);
    const isOff = fl.status === 'offline';
    const ageMin = fl.idade_minutos ?? null;
    rows.push({
      codigo: fl.codigo,
      nome: fl.nome,
      horarioLeituraBrt: 'sem dado',
      idadeMinutos: ageMin,
      idadeLabel: formatAgeMinutesPtBr(ageMin, isOff),
      isStale: true,
      isOffline: isOff,
      tempAtualC: null,
      urAtualPct: null,
      ventoAtualKmh: null,
      tempMaxHojeC: null,
      horaTempMaxBrt: null,
      tempMaxDisplay: 'sem dado',
      feelsLikeWuMaxC: null,
      feelsLikeWuAtualC: null,
      feelsLikeWuDisplay: 'sem dado',
      feelsLikeWuAtualDisplay: null,
      feelsLikeWuOrigem: 'coletado da estação (Weather Underground)',
      icMaxHojeC: null,
      horaIcMaxBrt: null,
      icAtualC: null,
      icMaxDisplay: 'sem dado',
      icAtualDisplay: null,
      icOrigem: 'calculado pelo site (NOAA · sombra e vento fraco)',
      steadmanAtualC: null,
      steadmanDisplay: 'sem dado',
      steadmanOrigem: 'calculado pelo site (Steadman · T, UR e vento)',
      diffWuMinusIcC: null,
      diffDisplay: 'sem dado',
      diffBasisLabel: 'sem base comparável',
      qcStatus: normalizeStatus(fl.status, isOff),
      qcStatusLabel: statusLabelOf(normalizeStatus(fl.status, isOff)),
      aprovada: false,
      comandaPicoOficial: false,
      qcMotivo: fl.motivo || 'Estação sem comunicação recente (offline).',
      corFaixaHex: '#64748B',
    });
  }

  // Ordenação: 1) Estação que comanda o pico oficial; 2) Demais aprovadas por maior IC; 3) Sinalizadas; 4) Offline
  const rankStatus = (r: HeatStationBreakdownRow): number => {
    if (r.comandaPicoOficial) return 0;
    if (r.aprovada) return 1;
    if (r.qcStatus === 'atencao') return 2;
    if (r.qcStatus === 'suspeita') return 3;
    if (r.qcStatus === 'divergente') return 4;
    return 5;
  };
  rows.sort((a, b) => {
    const ra = rankStatus(a);
    const rb = rankStatus(b);
    if (ra !== rb) return ra - rb;
    return (b.icMaxHojeC ?? -999) - (a.icMaxHojeC ?? -999);
  });

  const approvedCount = rows.filter((r) => r.aprovada).length;
  const offlineCount = rows.filter((r) => r.isOffline).length;
  const flaggedCount = rows.filter((r) => !r.aprovada && !r.isOffline).length;

  // Usa o carimbo mais recente entre o JSON de calor e as leituras ao vivo das estações online
  let bestTsMs = 0;
  let bestBrtLabel = heat?.atualizacao_brt
    ? heat.atualizacao_brt.includes('BRT')
      ? heat.atualizacao_brt
      : `${heat.atualizacao_brt} BRT`
    : 'sem dado';

  const baseTsRaw = heat?.atualizacao_utc || heat?.atualizacao_iso || heat?.atualizacao_brt || null;
  if (baseTsRaw) {
    const ms = parseTimestampBrtOrUtcMs(baseTsRaw);
    if (ms > 0) bestTsMs = ms;
  }
  for (const st of estList) {
    if (st.online === false || st.qc?.status === 'offline') continue;
    const rawTs = st.horario_leitura_utc || st.ultima_leitura || st.qc?.horario_leitura_utc || null;
    if (!rawTs) continue;
    const ms = parseTimestampBrtOrUtcMs(rawTs);
    if (ms > bestTsMs) {
      bestTsMs = ms;
      bestBrtLabel = resolveHorarioBrt(st);
    }
  }
  const updAge = bestTsMs > 0 ? Math.max(0, (refNowMs - bestTsMs) / 60000) : null;
  const updatedBrt = bestBrtLabel;

  return {
    rows,
    officialPeak,
    excludedHighestRaw,
    approvedCount,
    flaggedCount,
    offlineCount,
    totalCount: rows.length,
    updatedBrt,
    updatedAgeLabel: formatAgeMinutesPtBr(updAge, false),
  };
}
