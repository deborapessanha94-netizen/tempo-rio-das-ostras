/**
 * Camada de Controle de Qualidade (QC) para Estações Meteorológicas — TEMPO em Rio das Ostras.
 *
 * Espelha exatamente os limiares e regras de `scripts/station_qc_service.py` para manter
 * paridade total entre o pipeline Python e o recálculo em tempo real (20s) no navegador.
 *
 * Princípios:
 * - Nunca apaga nem altera os dados brutos da estação; adiciona apenas diagnóstico auditável.
 * - Compara cada estação com vizinhas online comparáveis (litoral vs interior) e referência oficial.
 * - Estação suspeita/divergente/offline NÃO comanda pico municipal, nível COR nem imagem diária.
 */

import { parseTimestampBrtOrUtcMs, getBrtDateParts } from './timezoneUtils.ts';

export type StationQcStatus = 'ok' | 'atencao' | 'suspeita' | 'divergente' | 'offline';

export interface StationQcDiagnostic {
  codigo: string;
  nome: string;
  zona: string;
  status: StationQcStatus;
  status_label: string;
  aprovada: boolean;
  pode_comandar_pico: boolean;
  feels_like_wu_sinalizado: boolean;
  flags: string[];
  motivo: string;
  motivos: string[];
  temp_bruta_c: number | null;
  temp_max_bruta_c: number | null;
  ur_bruta_pct: number | null;
  ponto_orvalho_c: number | null;
  ponto_orvalho_diff_c: number | null;
  referencia_temp_c: number | null;
  diferenca_referencia_c: number | null;
  diferenca_atual_c: number | null;
  diferenca_tmax_c: number | null;
  horas_divergentes_dia: number;
  vizinhas_comparadas: number;
  referencia_externa_usada: string | null;
  horario_leitura_brt: string;
  horario_leitura_utc: string | null;
  idade_minutos: number | null;
  data_ref_brt: string;
}

export interface StationQcNetworkSummary {
  avaliado_em_utc: string;
  avaliado_em_brt: string;
  total_avaliadas: number;
  total_aprovadas: number;
  total_ok: number;
  total_sinalizadas: number;
  metodo_agregacao:
    | 'mediana_estacoes_aprovadas'
    | 'estacoes_com_atencao_ressalva'
    | 'limitado_sem_estacoes_aprovadas';
  estacoes_aprovadas: Array<{ codigo: string; nome: string; status: StationQcStatus }>;
  estacoes_sinalizadas: Array<{
    codigo: string;
    nome: string;
    status: StationQcStatus;
    status_label: string;
    motivo: string;
    diferenca_referencia_c: number | null;
    idade_minutos: number | null;
    horario_leitura_brt: string;
  }>;
  referencia_municipal_atual_c: number | null;
  referencia_municipal_tmax_c: number | null;
  referencia_fonte: string | null;
  limiares_resumo: {
    atencao_c: number;
    suspeita_c: number;
    divergente_c: number;
    idade_max_min: number;
    folga_interior_diurna_c: number;
    ponto_orvalho_diff_c: number;
  };
}

/**
 * Limiares explícitos e configuráveis (idênticos a scripts/station_qc_service.py).
 */
export const STATION_QC_THRESHOLDS = {
  max_reading_age_minutes: 90,
  max_future_skew_minutes: 15,
  temp_attention_diff_c: 2.5,
  temp_suspect_diff_c: 3.0,
  temp_divergent_diff_c: 5.0,
  persistent_hours_suspect: 2,
  persistent_hours_divergent: 3,
  persistent_divergent_diff_c: 3.5,
  persistent_strong_diff_c: 4.5,
  inland_daytime_allowance_c: 1.0,
  urban_coastal_allowance_c: 0.5,
  forecast_suspect_excess_c: 4.0,
  forecast_divergent_excess_c: 5.5,
  temp_jump_threshold_c: 4.0,
  neighbor_stable_max_c: 1.5,
  stuck_min_hours: 4,
  stuck_epsilon_c: 0.05,
  stuck_neighbor_min_range_c: 1.5,
  isolated_spike_diff_c: 2.5,
  rh_min_valid_pct: 10,
  rh_max_valid_pct: 100,
  dew_point_diff_suspect_c: 4.0,
  dew_point_physical_max_c: 30.5,
  temp_min_physical_c: 5.0,
  temp_max_physical_c: 46.0,
  min_independent_refs: 2,
} as const;

export const STATION_ZONE_PROFILES: Record<string, { zona: string; allowance_day_c: number; rotulo: string }> = {
  IRIODA17: { zona: 'litoral', allowance_day_c: 0.0, rotulo: 'Litoral (Praia da Tartaruga)' },
  ICASIM5: { zona: 'litoral', allowance_day_c: 0.0, rotulo: 'Litoral (Praiamar / Barra de São João)' },
  IRIODA6: { zona: 'urbano_costeiro', allowance_day_c: 0.5, rotulo: 'Urbano costeiro (Costazul)' },
  IRIODA16: { zona: 'interior', allowance_day_c: 1.0, rotulo: 'Interior urbano (Cantagalo)' },
  IRIODA15: { zona: 'interior_rural', allowance_day_c: 1.0, rotulo: 'Interior rural (Rocha Leão)' },
  IRIODA5: { zona: 'urbano_costeiro', allowance_day_c: 0.5, rotulo: 'Urbano costeiro (Centro)' },
};

const QC_RANK: Record<StationQcStatus, number> = {
  ok: 0,
  atencao: 1,
  suspeita: 2,
  divergente: 3,
  offline: 4,
};

export const QC_STATUS_LABELS: Record<StationQcStatus, string> = {
  ok: 'Aprovada',
  atencao: 'Atenção',
  suspeita: 'Suspeita',
  divergente: 'Divergente',
  offline: 'Offline / Velha',
};

export function computeDewPointC(tempC?: number | null, rhPct?: number | null): number | null {
  if (tempC === null || tempC === undefined || rhPct === null || rhPct === undefined) return null;
  const tc = Number(tempC);
  const rh = Number(rhPct);
  if (!Number.isFinite(tc) || !Number.isFinite(rh) || rh <= 0 || rh > 100) return null;
  const a = 17.625;
  const b = 243.04;
  const gamma = Math.log(rh / 100) + (a * tc) / (b + tc);
  return Math.round(((b * gamma) / (a - gamma)) * 10) / 10;
}

export function medianOf(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function upgradeStatus(cur: StationQcStatus, cand: StationQcStatus): StationQcStatus {
  return QC_RANK[cand] > QC_RANK[cur] ? cand : cur;
}

function isDaytimeHour(hhmm?: string | null): boolean {
  if (!hhmm || hhmm.length < 2) return true;
  const hr = Number(hhmm.slice(0, 2));
  return Number.isFinite(hr) ? hr >= 9 && hr <= 17 : true;
}

function zoneAllowanceC(code: string, peerCodes: string[], daytime: boolean, diffC = 1.0): number {
  if (!daytime) return 0;
  const own = STATION_ZONE_PROFILES[code]?.allowance_day_c ?? 0;
  const peerAllows = peerCodes.map((c) => STATION_ZONE_PROFILES[c]?.allowance_day_c ?? 0);
  const peerMed = medianOf(peerAllows) ?? 0;
  if (diffC >= 0) {
    return Math.max(0, Math.min(STATION_QC_THRESHOLDS.inland_daytime_allowance_c, own - peerMed));
  }
  return Math.max(0, Math.min(STATION_QC_THRESHOLDS.inland_daytime_allowance_c, peerMed - own));
}

function extractHourlyMap(st: Record<string, any>): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  const arr = Array.isArray(st?.temp_curva_hoje) ? st.temp_curva_hoje : [];
  for (const pt of arr) {
    if (!pt || typeof pt !== 'object') continue;
    const hr = String(pt.hora || '').slice(0, 5);
    const tAvg = Number(pt.temp);
    if (!hr || !Number.isFinite(tAvg)) continue;
    const tHi = pt.temp_max !== null && pt.temp_max !== undefined && Number.isFinite(Number(pt.temp_max))
      ? Number(pt.temp_max)
      : tAvg;
    out[hr] = [tAvg, tHi];
  }
  return out;
}

export interface EvaluateStationsQcInput {
  stations: Array<Record<string, any>>;
  nowMs?: number;
  refTempNowC?: number | null;
  refTmaxTodayC?: number | null;
  refRhNowPct?: number | null;
  refSourceLabel?: string;
}

export function evaluateStationsQc(input: EvaluateStationsQcInput): {
  byCode: Record<string, StationQcDiagnostic>;
  summary: StationQcNetworkSummary;
} {
  const cfg = STATION_QC_THRESHOLDS;
  const nowMs = input.nowMs ?? Date.now();
  const nowBrt = getBrtDateParts(nowMs);
  const nowUtcIso = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const refSourceLabel = input.refSourceLabel || 'Previsão oficial / Open-Meteo';

  interface PreEntry {
    st: Record<string, any>;
    code: string;
    nome: string;
    tsMs: number;
    ageMin: number | null;
    tc: number | null;
    rh: number | null;
    td: number | null;
    tmax: number | null;
    hourly: Record<string, [number, number]>;
    isFreshOnline: boolean;
    zone: string;
  }

  const pre: Record<string, PreEntry> = {};
  for (const st of input.stations || []) {
    const code = String(st?.codigo || st?.nome || '').trim();
    if (!code) continue;
    const rawTs = st?.ultima_leitura;
    const tsMs =
      typeof rawTs === 'string' && !/offline|sem dados/i.test(rawTs)
        ? parseTimestampBrtOrUtcMs(rawTs)
        : 0;
    const ageMin = tsMs > 0 ? Math.round(((nowMs - tsMs) / 60_000) * 10) / 10 : null;
    const tc =
      st?.temp_atual !== null && st?.temp_atual !== undefined && Number.isFinite(Number(st.temp_atual))
        ? Number(st.temp_atual)
        : null;
    const rh =
      st?.umidade_atual !== null && st?.umidade_atual !== undefined && Number.isFinite(Number(st.umidade_atual))
        ? Number(st.umidade_atual)
        : null;
    const tmax =
      st?.temp_max_hoje !== null && st?.temp_max_hoje !== undefined && Number.isFinite(Number(st.temp_max_hoje))
        ? Number(st.temp_max_hoje)
        : null;
    const td = computeDewPointC(tc, rh);
    const hourly = extractHourlyMap(st);
    const isFreshOnline =
      st?.online !== false &&
      tc !== null &&
      (ageMin === null || (ageMin >= -cfg.max_future_skew_minutes && ageMin <= cfg.max_reading_age_minutes));

    pre[code] = {
      st,
      code,
      nome: String(st?.nome_curto || st?.nome || code),
      tsMs,
      ageMin,
      tc,
      rh,
      td,
      tmax,
      hourly,
      isFreshOnline,
      zone: STATION_ZONE_PROFILES[code]?.zona || 'urbano_costeiro',
    };
  }

  const byCode: Record<string, StationQcDiagnostic> = {};
  const allEntries = Object.values(pre);

  // Pré-triagem robusta (Passo 1) para impedir que 1 estação fortemente anômala contamine as vizinhas saudáveis
  const prelimOutlierCodes = new Set<string>();
  const freshEntries = allEntries.filter((p) => p.isFreshOnline);
  if (freshEntries.length >= 2) {
    const allTcs = freshEntries.map((p) => p.tc).filter((v): v is number => v !== null);
    if (input.refTempNowC != null && Number.isFinite(Number(input.refTempNowC))) allTcs.push(Number(input.refTempNowC));
    const netMedNow = medianOf(allTcs);

    const allTmaxs = freshEntries.map((p) => p.tmax).filter((v): v is number => v !== null);
    if (input.refTmaxTodayC != null && Number.isFinite(Number(input.refTmaxTodayC))) allTmaxs.push(Number(input.refTmaxTodayC));
    const netMedTmax = medianOf(allTmaxs);

    for (const pItem of freshEntries) {
      const isNowOut =
        netMedNow !== null && pItem.tc !== null && Math.abs(pItem.tc - netMedNow) >= cfg.temp_suspect_diff_c + 0.8;
      const isTmaxOut =
        netMedTmax !== null &&
        pItem.tmax !== null &&
        Math.abs(pItem.tmax - netMedTmax) >= cfg.temp_suspect_diff_c + 0.8 &&
        (input.refTmaxTodayC == null || Math.abs(pItem.tmax - Number(input.refTmaxTodayC)) >= cfg.forecast_suspect_excess_c);
      if (isNowOut || isTmaxOut) prelimOutlierCodes.add(pItem.code);
    }
  }

  for (const info of allEntries) {
    const { st, code, tsMs, ageMin, tc, rh, td, tmax, hourly } = info;
    let status: StationQcStatus = 'ok';
    const flags: string[] = [];
    const motivos: string[] = [];

    if (st?.online === false || tc === null) {
      status = upgradeStatus(status, 'offline');
      flags.push('offline_ou_sem_temperatura');
      motivos.push('Estação offline ou sem leitura válida de temperatura.');
    } else if (ageMin !== null && ageMin > cfg.max_reading_age_minutes) {
      status = upgradeStatus(status, 'offline');
      flags.push('leitura_velha');
      motivos.push(`Leitura antiga (${Math.round(ageMin)} min; limite ${cfg.max_reading_age_minutes} min).`);
    } else if (ageMin !== null && ageMin < -cfg.max_future_skew_minutes) {
      status = upgradeStatus(status, 'suspeita');
      flags.push('relogio_inconsistente');
      motivos.push(`Horário da estação ${Math.round(Math.abs(ageMin))} min à frente do relógio oficial.`);
    }

    if (tc !== null && (tc < cfg.temp_min_physical_c || tc > cfg.temp_max_physical_c)) {
      status = upgradeStatus(status, 'divergente');
      flags.push('temperatura_fora_faixa_fisica');
      motivos.push(`Temperatura fora da faixa física plausível (${tc.toFixed(1)}°C).`);
    }
    if (rh !== null && (rh < cfg.rh_min_valid_pct || rh > cfg.rh_max_valid_pct)) {
      status = upgradeStatus(status, 'suspeita');
      flags.push('umidade_fora_faixa');
      motivos.push(`Umidade relativa fora da faixa plausível (${Math.round(rh)}%).`);
    }
    if (td !== null && td > cfg.dew_point_physical_max_c) {
      status = upgradeStatus(status, 'divergente');
      flags.push('ponto_orvalho_fisicamente_improvavel');
      motivos.push(
        `Combinação T/UR fisicamente improvável (ponto de orvalho estimado ${td.toFixed(1)}°C > ${cfg.dew_point_physical_max_c.toFixed(1)}°C).`
      );
    }

    const allPeers = allEntries.filter((p) => p.code !== code && p.isFreshOnline);
    const cleanPeers = allPeers.filter((p) => !prelimOutlierCodes.has(p.code));
    const peers = cleanPeers.length ? cleanPeers : allPeers;
    const peerCodes = peers.map((p) => p.code);

    const refValsNow: number[] = peers.map((p) => p.tc!).filter((v) => Number.isFinite(v));
    if (input.refTempNowC !== null && input.refTempNowC !== undefined && Number.isFinite(Number(input.refTempNowC))) {
      refValsNow.push(Number(input.refTempNowC));
    }
    const refMedNowRaw = medianOf(refValsNow);
    const refMedNow = refMedNowRaw !== null ? Math.round(refMedNowRaw * 10) / 10 : null;
    const diffNowC = tc !== null && refMedNow !== null ? Math.round((tc - refMedNow) * 10) / 10 : null;

    const tsBrtParts = tsMs > 0 ? getBrtDateParts(tsMs) : nowBrt;
    const allowNow = zoneAllowanceC(code, peerCodes, isDaytimeHour(tsBrtParts.hhmm), diffNowC ?? 0);

    if (tc !== null && status !== 'offline') {
      if (refValsNow.length >= cfg.min_independent_refs && diffNowC !== null) {
        const effDiffNow = Math.max(0, Math.abs(diffNowC) - allowNow);
        if (effDiffNow >= cfg.temp_divergent_diff_c || Math.abs(diffNowC) >= cfg.temp_divergent_diff_c + allowNow) {
          status = upgradeStatus(status, 'divergente');
          flags.push('divergencia_temp_atual_forte');
          motivos.push(
            `Temperatura atual (${tc.toFixed(1)}°C) ${diffNowC >= 0 ? '+' : ''}${diffNowC.toFixed(1)}°C frente à referência comparável (${refMedNow!.toFixed(1)}°C).`
          );
        } else if (effDiffNow >= cfg.temp_suspect_diff_c) {
          status = upgradeStatus(status, 'suspeita');
          flags.push('divergencia_temp_atual');
          motivos.push(
            `Temperatura atual (${tc.toFixed(1)}°C) ${diffNowC >= 0 ? '+' : ''}${diffNowC.toFixed(1)}°C frente à referência comparável (${refMedNow!.toFixed(1)}°C).`
          );
        } else if (effDiffNow >= cfg.temp_attention_diff_c) {
          status = upgradeStatus(status, 'atencao');
          flags.push('atencao_temp_atual');
          motivos.push(
            `Temperatura atual (${tc.toFixed(1)}°C) ${diffNowC >= 0 ? '+' : ''}${diffNowC.toFixed(1)}°C frente à referência (${refMedNow!.toFixed(1)}°C).`
          );
        }
      } else if (refValsNow.length === 0) {
        status = upgradeStatus(status, 'atencao');
        flags.push('sem_referencia_cruzada');
        motivos.push('Sem outras estações online ou referência oficial para validação cruzada.');
      }
    }

    // Ponto de orvalho vs vizinhas
    const peerTds = peers.map((p) => p.td).filter((v): v is number => v !== null);
    if (input.refTempNowC != null && input.refRhNowPct != null) {
      const refTd = computeDewPointC(input.refTempNowC, input.refRhNowPct);
      if (refTd !== null) peerTds.push(refTd);
    }
    let tdDiffC: number | null = null;
    if (td !== null && peerTds.length >= cfg.min_independent_refs) {
      const medTd = Math.round((medianOf(peerTds) ?? td) * 10) / 10;
      tdDiffC = Math.round((td - medTd) * 10) / 10;
      if (Math.abs(tdDiffC) >= cfg.dew_point_diff_suspect_c) {
        status = upgradeStatus(status, 'suspeita');
        flags.push('ponto_orvalho_divergente');
        motivos.push(
          `Ponto de orvalho estimado (${td.toFixed(1)}°C) diverge ${tdDiffC >= 0 ? '+' : ''}${tdDiffC.toFixed(1)}°C das vizinhas (${medTd.toFixed(1)}°C).`
        );
      }
    }

    // Curva horária persistente
    let persistentSuspect = 0;
    let persistentDiv = 0;
    let persistentStrong = 0;
    let maxHourlyDiffC: number | null = null;
    let maxHourlyDiffHr: string | null = null;
    const hrsSorted = Object.keys(hourly).sort();
    const peerHourlyRaw = allEntries.filter((p) => p.code !== code && Object.keys(p.hourly).length > 0);
    const peerHourlyClean = peerHourlyRaw.filter((p) => !prelimOutlierCodes.has(p.code));
    const peerHourlyAll = peerHourlyClean.length ? peerHourlyClean : peerHourlyRaw;

    if (hrsSorted.length > 0 && status !== 'offline') {
      for (const hr of hrsSorted) {
        const [tAvg] = hourly[hr];
        const pMatching = peerHourlyAll.filter((p) => hr in p.hourly);
        if (!pMatching.length) continue;
        const pMed = medianOf(pMatching.map((p) => p.hourly[hr][0]))!;
        const dHr = Math.round((tAvg - pMed) * 100) / 100;
        const allowHr = zoneAllowanceC(
          code,
          pMatching.map((p) => p.code),
          isDaytimeHour(hr),
          dHr
        );
        const effHr = Math.max(0, Math.abs(dHr) - allowHr);
        if (maxHourlyDiffC === null || Math.abs(dHr) > Math.abs(maxHourlyDiffC)) {
          maxHourlyDiffC = Math.round(dHr * 10) / 10;
          maxHourlyDiffHr = hr;
        }
        if (effHr >= cfg.temp_suspect_diff_c) persistentSuspect++;
        if (effHr >= cfg.persistent_divergent_diff_c) persistentDiv++;
        if (effHr >= cfg.persistent_strong_diff_c) persistentStrong++;
      }

      const hasMultiRefDay =
        peerHourlyAll.length >= 2 ||
        (peerHourlyAll.length >= 1 && input.refTmaxTodayC !== null && input.refTmaxTodayC !== undefined);
      if (hasMultiRefDay) {
        if (
          persistentDiv >= cfg.persistent_hours_divergent ||
          persistentStrong >= 2 ||
          (maxHourlyDiffC !== null && Math.abs(maxHourlyDiffC) >= cfg.temp_divergent_diff_c)
        ) {
          status = upgradeStatus(status, 'divergente');
          flags.push('divergencia_persistente_horaria');
          motivos.push(
            `Divergência persistente ao longo do dia: ${persistentSuspect}h acima da faixa comparável (pico de ${maxHourlyDiffC! >= 0 ? '+' : ''}${maxHourlyDiffC!.toFixed(1)}°C às ${maxHourlyDiffHr} frente às vizinhas).`
          );
        } else if (persistentSuspect >= cfg.persistent_hours_suspect) {
          status = upgradeStatus(status, 'suspeita');
          flags.push('divergencia_persistente_moderada');
          motivos.push(
            `Aquecimento persistente em ${persistentSuspect}h do dia (até ${maxHourlyDiffC! >= 0 ? '+' : ''}${maxHourlyDiffC!.toFixed(1)}°C às ${maxHourlyDiffHr} frente às vizinhas).`
          );
        }
      }
    }

    // Máxima do dia vs vizinhas + previsão oficial
    const tmaxRefs: number[] = peers.map((p) => p.tmax).filter((v): v is number => v !== null);
    if (input.refTmaxTodayC !== null && input.refTmaxTodayC !== undefined && Number.isFinite(Number(input.refTmaxTodayC))) {
      tmaxRefs.push(Number(input.refTmaxTodayC));
    }
    const tmaxRefMedRaw = medianOf(tmaxRefs);
    const tmaxRefMed = tmaxRefMedRaw !== null ? Math.round(tmaxRefMedRaw * 10) / 10 : null;
    const diffTmaxC = tmax !== null && tmaxRefMed !== null ? Math.round((tmax - tmaxRefMed) * 10) / 10 : null;
    if (tmax !== null && tmaxRefs.length >= cfg.min_independent_refs && diffTmaxC !== null && status !== 'offline') {
      const allowDay = zoneAllowanceC(code, peerCodes, true, diffTmaxC);
      const effTmax = Math.max(0, Math.abs(diffTmaxC) - allowDay);
      if (effTmax >= cfg.temp_divergent_diff_c) {
        status = upgradeStatus(status, 'divergente');
        if (!flags.includes('divergencia_persistente_horaria')) {
          flags.push('divergencia_tmax_hoje_forte');
          motivos.push(
            `Máxima do dia (${tmax.toFixed(1)}°C) ${diffTmaxC >= 0 ? '+' : ''}${diffTmaxC.toFixed(1)}°C acima da referência municipal/vizinhas (${tmaxRefMed!.toFixed(1)}°C).`
          );
        }
      } else if (
        effTmax >= cfg.temp_suspect_diff_c &&
        (input.refTmaxTodayC == null || tmax - Number(input.refTmaxTodayC) >= cfg.forecast_suspect_excess_c)
      ) {
        status = upgradeStatus(status, 'suspeita');
        if (!flags.includes('divergencia_persistente_horaria') && !flags.includes('divergencia_persistente_moderada')) {
          flags.push('divergencia_tmax_hoje');
          motivos.push(
            `Máxima do dia (${tmax.toFixed(1)}°C) ${diffTmaxC >= 0 ? '+' : ''}${diffTmaxC.toFixed(1)}°C acima das estações comparáveis (${tmaxRefMed!.toFixed(1)}°C).`
          );
        }
      }
    }

    // Salto brusco incompatível com vizinhas
    if (hrsSorted.length >= 2 && status !== 'offline') {
      for (let i = 1; i < hrsSorted.length; i++) {
        const hPrev = hrsSorted[i - 1];
        const hCur = hrsSorted[i];
        const dtSelf = hourly[hCur][0] - hourly[hPrev][0];
        if (Math.abs(dtSelf) >= cfg.temp_jump_threshold_c) {
          const pDeltas = peerHourlyAll
            .filter((p) => hPrev in p.hourly && hCur in p.hourly)
            .map((p) => Math.abs(p.hourly[hCur][0] - p.hourly[hPrev][0]));
          if (pDeltas.length && Math.max(...pDeltas) <= cfg.neighbor_stable_max_c) {
            status = upgradeStatus(status, 'suspeita');
            flags.push('salto_brusco_incompativel');
            motivos.push(
              `Salto brusco de ${dtSelf >= 0 ? '+' : ''}${dtSelf.toFixed(1)}°C entre ${hPrev} e ${hCur}, incompatível com as vizinhas.`
            );
            break;
          }
        }
      }
    }

    // Valor travado
    if (hrsSorted.length >= cfg.stuck_min_hours && status !== 'offline') {
      let runLen = 1;
      let maxRun = 1;
      let curWin = [hrsSorted[0]];
      let bestWin = [hrsSorted[0]];
      for (let i = 1; i < hrsSorted.length; i++) {
        if (Math.abs(hourly[hrsSorted[i]][0] - hourly[hrsSorted[i - 1]][0]) <= cfg.stuck_epsilon_c) {
          runLen++;
          curWin.push(hrsSorted[i]);
          if (runLen > maxRun) {
            maxRun = runLen;
            bestWin = [...curWin];
          }
        } else {
          runLen = 1;
          curWin = [hrsSorted[i]];
        }
      }
      if (maxRun >= cfg.stuck_min_hours) {
        const peerRanges: number[] = [];
        for (const p of peerHourlyAll) {
          const vals = bestWin.filter((h) => h in p.hourly).map((h) => p.hourly[h][0]);
          if (vals.length >= 3) peerRanges.push(Math.max(...vals) - Math.min(...vals));
        }
        if (peerRanges.length && Math.max(...peerRanges) >= cfg.stuck_neighbor_min_range_c) {
          status = upgradeStatus(status, 'suspeita');
          flags.push('valor_travado');
          motivos.push(
            `Temperatura travada por ${maxRun}h seguidas (${bestWin[0]}–${bestWin[bestWin.length - 1]}), enquanto vizinhas variaram ${Math.max(...peerRanges).toFixed(1)}°C.`
          );
        }
      }
    }

    // Pico isolado sem sustentação
    if (status !== 'offline' && tmax !== null && hrsSorted.length > 0) {
      const maxSustained = Math.max(...hrsSorted.map((h) => hourly[h][0]));
      if (tmax - maxSustained >= cfg.isolated_spike_diff_c) {
        status = upgradeStatus(status, 'suspeita');
        flags.push('pico_isolado_sem_sustentacao');
        motivos.push(
          `Pico instantâneo de ${tmax.toFixed(1)}°C (+${(tmax - maxSustained).toFixed(1)}°C acima da maior média horária sustentada de ${maxSustained.toFixed(1)}°C).`
        );
      }
    }

    const aprovada = status === 'ok' || status === 'atencao';
    const podeComandarPico = status === 'ok';

    let refDiffPrincipal = diffNowC;
    let refTempPrincipal = refMedNow;
    if (maxHourlyDiffC !== null && (refDiffPrincipal === null || Math.abs(maxHourlyDiffC) > Math.abs(refDiffPrincipal))) {
      refDiffPrincipal = maxHourlyDiffC;
    }
    if (diffTmaxC !== null && (refDiffPrincipal === null || Math.abs(diffTmaxC) > Math.abs(refDiffPrincipal))) {
      refDiffPrincipal = diffTmaxC;
      refTempPrincipal = tmaxRefMed;
    }

    byCode[code] = {
      codigo: code,
      nome: info.nome,
      zona: info.zone,
      status,
      status_label: QC_STATUS_LABELS[status],
      aprovada,
      pode_comandar_pico: podeComandarPico,
      feels_like_wu_sinalizado: !aprovada,
      flags,
      motivo: motivos[0] || 'Leitura coerente com estações vizinhas e referência municipal.',
      motivos,
      temp_bruta_c: tc !== null ? Math.round(tc * 10) / 10 : null,
      temp_max_bruta_c: tmax !== null ? Math.round(tmax * 10) / 10 : null,
      ur_bruta_pct: rh !== null ? Math.round(rh) : null,
      ponto_orvalho_c: td,
      ponto_orvalho_diff_c: tdDiffC,
      referencia_temp_c: refTempPrincipal,
      diferenca_referencia_c: refDiffPrincipal,
      diferenca_atual_c: diffNowC,
      diferenca_tmax_c: diffTmaxC,
      horas_divergentes_dia: persistentSuspect,
      vizinhas_comparadas: peers.length,
      referencia_externa_usada:
        input.refTempNowC != null || input.refTmaxTodayC != null ? refSourceLabel : null,
      horario_leitura_brt:
        tsMs > 0 ? `${tsBrtParts.brShort} ${tsBrtParts.hhmm} BRT` : String(st?.ultima_leitura || '--'),
      horario_leitura_utc: tsMs > 0 ? new Date(tsMs).toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
      idade_minutos: ageMin,
      data_ref_brt: nowBrt.dateIso,
    };
  }

  const allDiag = Object.values(byCode);
  const aprovadasOk = allDiag.filter((v) => v.status === 'ok');
  const aprovadasAll = allDiag.filter((v) => v.aprovada);
  const sinalizadas = allDiag.filter((v) => !v.aprovada);

  const metodoAgreg: StationQcNetworkSummary['metodo_agregacao'] = aprovadasOk.length
    ? 'mediana_estacoes_aprovadas'
    : aprovadasAll.length
      ? 'estacoes_com_atencao_ressalva'
      : 'limitado_sem_estacoes_aprovadas';

  const summary: StationQcNetworkSummary = {
    avaliado_em_utc: nowUtcIso,
    avaliado_em_brt: `${nowBrt.brShort} ${nowBrt.hhmm} BRT`,
    total_avaliadas: allDiag.length,
    total_aprovadas: aprovadasOk.length ? aprovadasOk.length : aprovadasAll.length,
    total_ok: aprovadasOk.length,
    total_sinalizadas: sinalizadas.length,
    metodo_agregacao: metodoAgreg,
    estacoes_aprovadas: (aprovadasOk.length ? aprovadasOk : aprovadasAll).map((v) => ({
      codigo: v.codigo,
      nome: v.nome,
      status: v.status,
    })),
    estacoes_sinalizadas: sinalizadas.map((v) => ({
      codigo: v.codigo,
      nome: v.nome,
      status: v.status,
      status_label: v.status_label,
      motivo: v.motivo,
      diferenca_referencia_c: v.diferenca_referencia_c,
      idade_minutos: v.idade_minutos,
      horario_leitura_brt: v.horario_leitura_brt,
    })),
    referencia_municipal_atual_c: input.refTempNowC ?? null,
    referencia_municipal_tmax_c: input.refTmaxTodayC ?? null,
    referencia_fonte: input.refTempNowC != null || input.refTmaxTodayC != null ? refSourceLabel : null,
    limiares_resumo: {
      atencao_c: cfg.temp_attention_diff_c,
      suspeita_c: cfg.temp_suspect_diff_c,
      divergente_c: cfg.temp_divergent_diff_c,
      idade_max_min: cfg.max_reading_age_minutes,
      folga_interior_diurna_c: cfg.inland_daytime_allowance_c,
      ponto_orvalho_diff_c: cfg.dew_point_diff_suspect_c,
    },
  };

  return { byCode, summary };
}
