import type { AcumuladosDataset, BoletimMetadata, OpenMeteoData } from './siteData';
import {
  evaluateStationsQc,
  medianOf,
  type StationQcDiagnostic,
  type StationQcNetworkSummary,
} from './stationQcEngine.ts';
import { getBrtDateParts } from './timezoneUtils.ts';

export interface CorHeatLevelSpec {
  nivel: 'NC1' | 'NC2' | 'NC3' | 'NC4' | 'NC5';
  nome: string;
  cor_hex: string;
  criterio: string;
  acao: string;
}

export const COR_HEAT_LEVELS: Record<number, CorHeatLevelSpec> = {
  1: {
    nivel: 'NC1',
    nome: 'Calor 1 — Normalidade',
    cor_hex: '#10B981',
    criterio: 'Sem previsão ou registro de índices de calor altos (>= 36°C).',
    acao: 'Sem impactos na rotina da cidade.',
  },
  2: {
    nivel: 'NC2',
    nome: 'Calor 2 — Atenção Térmica',
    cor_hex: '#EAB308',
    criterio: 'Índices de calor altos (36°C a 40°C) por 1 ou 2 dias consecutivos.',
    acao: 'Coordenação e disseminação de informações sobre sintomas de exposição ao calor e hidratação; rotina sem alterações.',
  },
  3: {
    nivel: 'NC3',
    nome: 'Calor 3 — Persistência de Calor',
    cor_hex: '#F97316',
    criterio: 'Índices de calor altos (36°C a 40°C) com permanência ou aumento por ao menos 3 dias consecutivos.',
    acao: 'Reforço intensivo da comunicação preventiva e alerta da Saúde para grupos vulneráveis (idosos, crianças e trabalhadores externos).',
  },
  4: {
    nivel: 'NC4',
    nome: 'Calor 4 — Calor Muito Alto',
    cor_hex: '#EA580C',
    criterio: 'Índices de calor muito altos (40°C a 44°C) com permanência ou aumento por ao menos 3 dias consecutivos.',
    acao: 'Adaptação de rotinas expostas ao sol, indicação de pontos de resfriamento/climatização e sombreamento adequado.',
  },
  5: {
    nivel: 'NC5',
    nome: 'Calor 5 — Calor Extremo',
    cor_hex: '#DC2626',
    criterio: 'Índices de calor extremos (acima de 44°C) com permanência ou aumento por ao menos 3 dias consecutivos.',
    acao: 'Abertura de pontos de resfriamento, possível suspensão de atividades externas de risco/eventos e boletins meteorológicos de 6h em 6h.',
  },
};

export interface HeatIndexDayRow {
  data_iso: string;
  data_br: string;
  t_min_c: number;
  t_max_c: number;
  t_mean_c: number;
  ic_max_c: number | null;
  ic_min_c: number | null;
  hora_pico_ic: string;
  horas_ge_36: number;
  horas_ge_40: number;
  horas_ge_44: number;
  faixa_pico: string;
  faixa_pico_cor: string;
  cor_nivel_num: number;
  cor_nivel: string;
  cor_nome: string;
  cor_hex: string;
  dias_consecutivos_36: number;
  dias_consecutivos_40: number;
  dias_consecutivos_44: number;
  t3d_media_c?: number;
  tmax_3d_media_c?: number;
  ehi_sig?: number;
  ehi_accl?: number;
  ehf_local?: number;
  ehf_classificacao?: string;
  ses_rj_alerta?: string;
}

export const HEAT_INDEX_SHADE_NOTE =
  'O Índice de Calor NOAA/Rothfusz usa temperatura do ar e umidade relativa para condições à sombra e com vento fraco; sob sol direto, a sensação pode ser maior.';

export interface HeatStationReading {
  codigo: string;
  nome: string;
  online?: boolean;
  temp_c: number | null;
  ur_pct: number | null;
  vento_kmh?: number | null;
  sensacao_c?: number | null;
  sensacao_metodo?: string;
  feels_like_wu_c?: number | null;
  feels_like_wu_max_hoje?: number | null;
  feels_like_wu_fonte?: string | null;
  feels_like_wu_sinalizado?: boolean;
  ic_c: number | null;
  ic_metodo?: string;
  ic_max_hoje?: number | null;
  hora_ic_max_hoje?: string | null;
  temp_max_hoje?: number | null;
  hora_temp_max_hoje?: string | null;
  temp_pico_ic_hoje?: number | null;
  ur_pico_ic_hoje?: number | null;
  faixa_pico_hoje?: string;
  cor_pico_hoje?: string;
  faixa: string;
  cor_hex: string;
  ultima_leitura?: string;
  horario_leitura_brt?: string | null;
  horario_leitura_utc?: string | null;
  idade_minutos?: number | null;
  qc?: StationQcDiagnostic;
  aprovada_qc?: boolean;
  lat?: number | null;
  lon?: number | null;
}

export interface HeatPeakTodaySummary {
  ic_max_c: number;
  hora: string;
  horario_brt?: string | null;
  horario_utc?: string | null;
  codigo: string;
  nome: string;
  temp_c: number | null;
  ur_pct: number | null;
  vento_kmh?: number | null;
  temp_max_c: number | null;
  feels_like_wu_max_hoje?: number | null;
  metodo?: string;
  fonte?: string;
  qc_status?: string;
  qc_motivo?: string | null;
  aprovado_qc?: boolean;
  faixa: string;
  cor_hex: string;
}

const KNOWN_HEAT_STATION_COORDS: Record<string, { lat: number; lon: number }> = {
  IRIODA17: { lat: -22.531291, lon: -41.957444 },
  IRIODA16: { lat: -22.440357, lon: -41.953913 },
  IRIODA15: { lat: -22.426845, lon: -42.020862 },
  ICASIM5: { lat: -22.573707, lon: -41.985545 },
};

export interface ClimaSaudeRjMunicipio {
  cd_mun: string;
  nome: string;
  classification: string;
  ehf: number;
  tmax?: number | null;
  tmax_pico_p75?: number | null;
  url?: string;
}

export interface HeatIndicesDataset {
  atualizacao_brt: string;
  atualizacao_iso: string;
  atualizacao_utc?: string;
  nota_metodologia_sombra?: string;
  fontes_oficiais: {
    cor_rio: string;
    noaa_wpc_heat_index?: string;
    clima_saude_ms: string;
    clima_saude_rj_ehf?: string;
    ses_rj_excesso_calor: string;
  };
  agora: {
    ic_rede_c: number | null;
    temp_rede_c?: number | null;
    ur_rede_pct?: number | null;
    sensacao_rede_c?: number | null;
    ic_metodo?: string;
    sensacao_metodo?: string;
    limitacao_qc?: string | null;
    ic_openmeteo_c?: number | null;
    faixa_instantanea: { faixa: string; cor: string };
    cor_nivel: string;
    cor_nivel_num: number;
    cor_nome: string;
    cor_hex: string;
    cor_criterio: string;
    cor_acao: string;
    ic_pico_hoje_c: number | null;
    hora_pico_hoje: string;
    maior_pico_hoje?: HeatPeakTodaySummary | null;
    pico_sinalizado_excluido?: HeatPeakTodaySummary | null;
    controle_qualidade?: StationQcNetworkSummary | null;
    horas_ge_36_hoje: number;
    dias_consecutivos_36: number;
    estacoes_tempo_real: HeatStationReading[];
  };
  ses_rj_ehf_local: {
    t_p95_climatologico: number;
    ehf99_referencia: number;
    tmax_p75_referencia: number;
    t30d_estacoes_media_c: number | null;
    dias_observados_base: number;
    hoje: Partial<HeatIndexDayRow>;
  };
  clima_saude_ms: {
    disponivel: boolean;
    data_ref?: string;
    url_ehf?: string;
    url_rj_ehf?: string;
    url_risco?: string;
    cd_mun?: string;
    municipio?: string;
    captura_brt?: string;
    profile?: Record<string, any>;
    hoje_obs?: {
      date?: string;
      ehf?: number;
      classification?: string;
      tmax?: number | null;
      tmean?: number | null;
      tmin?: number | null;
      tmax_pico_p75?: number | null;
    };
    risco?: Record<string, any>;
    weekly?: Array<Record<string, any>>;
    series_30d?: Array<Record<string, any>>;
    panorama_rj?: {
      data_ref?: string;
      total_municipios?: number;
      qtd_alerta_ou_onda?: number;
      contagem_classes?: Record<string, number>;
      ehf_max_rj?: {
        cd_mun?: string;
        ehf?: number;
        tmax?: number | null;
        classification?: string;
      };
      municipios_regiao?: ClimaSaudeRjMunicipio[];
    };
  };
  previsao_8dias_calor: HeatIndexDayRow[];
  cor_niveis_referencia: CorHeatLevelSpec[];
}

export const ROTHFUSZ_COEFFICIENTS = [
  { id: 'c₁', val: -42.379, display: '-42,379' },
  { id: 'c₂', val: 2.04901523, display: '2,04901523' },
  { id: 'c₃', val: 10.14333127, display: '10,14333127' },
  { id: 'c₄', val: -0.22475541, display: '-0,22475541' },
  { id: 'c₅', val: -0.00683783, display: '-6,83783 × 10⁻³' },
  { id: 'c₆', val: -0.05481717, display: '-5,481717 × 10⁻²' },
  { id: 'c₇', val: 0.00122874, display: '1,22874 × 10⁻³' },
  { id: 'c₈', val: 0.00085282, display: '8,5282 × 10⁻⁴' },
  { id: 'c₉', val: -0.00000199, display: '-1,99 × 10⁻⁶' },
] as const;

export interface HeatIndexBreakdown {
  tempC: number;
  tempF: number;
  rhPct: number;
  hiSimpleF: number;
  pureRothfuszF: number;
  pureRothfuszC: number;
  adjustmentF: number;
  officialWpcF: number;
  officialWpcC: number;
  methodUsed: 'temp_abaixo_20' | 'steadman_simples' | 'rothfusz_direto' | 'rothfusz_ajustado';
  adjustmentNote: string;
}

/** Calcula o passo a passo completo do Índice de Calor: equação de Rothfusz (c₁..c₉) + critérios NOAA WPC. */
export function computeHeatIndexBreakdown(tempC?: number | null, rhPct?: number | null): HeatIndexBreakdown | null {
  if (tempC === null || tempC === undefined || rhPct === null || rhPct === undefined) return null;
  const tc = Number(tempC);
  const rh = Math.max(0, Math.min(100, Number(rhPct)));
  if (!Number.isFinite(tc) || !Number.isFinite(rh)) return null;

  const tf = tc * 1.8 + 32;
  const hiSimpleF = 0.5 * (tf + 61 + (tf - 68) * 1.2 + rh * 0.094);
  const [c1, c2, c3, c4, c5, c6, c7, c8, c9] = ROTHFUSZ_COEFFICIENTS.map((c) => c.val);

  const pureRothfuszF =
    c1 +
    c2 * tf +
    c3 * rh +
    c4 * tf * rh +
    c5 * tf * tf +
    c6 * rh * rh +
    c7 * tf * tf * rh +
    c8 * tf * rh * rh +
    c9 * tf * tf * rh * rh;
  const pureRothfuszC = Math.round(((pureRothfuszF - 32) / 1.8) * 10) / 10;

  let adjustmentF = 0;
  let officialWpcF = pureRothfuszF;
  let methodUsed: HeatIndexBreakdown['methodUsed'] = 'rothfusz_direto';
  let adjustmentNote = 'Regressão completa de Rothfusz (c₁..c₉) aplicada diretamente.';

  if (tc < 20) {
    officialWpcF = tf;
    methodUsed = 'temp_abaixo_20';
    adjustmentNote = 'Temperatura < 20°C: índice acompanha a temperatura do ar.';
  } else if (hiSimpleF < 80) {
    officialWpcF = hiSimpleF;
    methodUsed = 'steadman_simples';
    adjustmentNote = 'IC preliminar (Steadman simples) < 80°F (~26,7°C): especificação oficial NOAA/NWS utiliza equação linear simples.';
  } else if (rh <= 13 && tf >= 80 && tf <= 112) {
    adjustmentF = -((13 - rh) / 4) * Math.sqrt(Math.max(0, (17 - Math.abs(tf - 95)) / 17));
    officialWpcF = pureRothfuszF + adjustmentF;
    methodUsed = 'rothfusz_ajustado';
    adjustmentNote = 'Equação de Rothfusz (c₁..c₉) com subtração oficial NOAA para baixa umidade (UR ≤ 13% e 80–112°F).';
  } else if (rh > 85 && tf >= 80 && tf <= 87) {
    adjustmentF = ((rh - 85) / 10) * ((87 - tf) / 5);
    officialWpcF = pureRothfuszF + adjustmentF;
    methodUsed = 'rothfusz_ajustado';
    adjustmentNote = 'Equação de Rothfusz (c₁..c₉) com acréscimo oficial NOAA para alta umidade (UR > 85% e 80–87°F).';
  }

  const officialWpcC = tc < 20 ? Math.round(tc * 10) / 10 : Math.round(((officialWpcF - 32) / 1.8) * 10) / 10;
  return {
    tempC: Math.round(tc * 10) / 10,
    tempF: Math.round(tf * 10) / 10,
    rhPct: Math.round(rh),
    hiSimpleF: Math.round(hiSimpleF * 10) / 10,
    pureRothfuszF: Math.round(pureRothfuszF * 10) / 10,
    pureRothfuszC,
    adjustmentF: Math.round(adjustmentF * 100) / 100,
    officialWpcF: Math.round(officialWpcF * 10) / 10,
    officialWpcC,
    methodUsed,
    adjustmentNote,
  };
}

export function computeRothfuszHeatIndexC(tempC?: number | null, rhPct?: number | null): number | null {
  const b = computeHeatIndexBreakdown(tempC, rhPct);
  return b ? b.officialWpcC : null;
}

/** Sensação Térmica (Temperatura Aparente de Steadman / OMM com temperatura, umidade e vento). */
export function computeSteadmanSensacaoC(
  tempC?: number | null,
  rhPct?: number | null,
  windKmh?: number | null
): number | null {
  if (tempC === null || tempC === undefined || rhPct === null || rhPct === undefined) return null;
  const tc = Number(tempC);
  const rh = Math.max(0, Math.min(100, Number(rhPct)));
  const windMs = windKmh !== null && windKmh !== undefined && Number.isFinite(Number(windKmh))
    ? Math.max(0, Number(windKmh)) / 3.6
    : 0;
  if (!Number.isFinite(tc) || !Number.isFinite(rh)) return null;
  const e = (rh / 100) * 6.105 * Math.exp((17.27 * tc) / (237.7 + tc));
  const at = tc + 0.33 * e - 0.70 * windMs - 4.0;
  return Math.round(at * 10) / 10;
}

export function classifyInstantHeatBand(icC?: number | null): { faixa: string; cor: string } {
  if (icC === null || icC === undefined || !Number.isFinite(icC)) {
    return { faixa: 'Indisponível', cor: '#64748B' };
  }
  if (icC > 44) return { faixa: 'Extremo · COR (> 44°C)', cor: '#991B1B' };
  if (icC >= 40) return { faixa: 'Muito Alto · COR (40–44°C)', cor: '#DC2626' };
  if (icC >= 36) return { faixa: 'Alto · COR (36–40°C)', cor: '#EA580C' };
  if (icC >= 32) return { faixa: 'Cuidado Extremo (32–36°C)', cor: '#F97316' };
  if (icC >= 27) return { faixa: 'Cuidado (27–32°C)', cor: '#CA8A04' };
  return { faixa: 'Conforto Térmico (< 27°C)', cor: '#10B981' };
}

function runLengths(flags: boolean[]): number[] {
  const n = flags.length;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (!flags[i]) continue;
    let l = i;
    while (l > 0 && flags[l - 1]) l--;
    let r = i;
    while (r + 1 < n && flags[r + 1]) r++;
    out[i] = r - l + 1;
  }
  return out;
}

export function recomputeLiveHeatIndices(params: {
  baseHeat?: HeatIndicesDataset | null;
  acumulados?: AcumuladosDataset | null;
  openMeteo?: OpenMeteoData | null;
  boletimMeta?: (BoletimMetadata & Record<string, any>) | null;
  nowMs?: number;
}): HeatIndicesDataset | null {
  const base: HeatIndicesDataset | null =
    params.baseHeat || (params.boletimMeta?.indices_calor as HeatIndicesDataset | undefined) || null;

  // Data corrente BRT para garantir que o pico diário reinicie todo dia às 00:00 BRT
  const nowMs = params.nowMs ?? Date.now();
  const nowBrtParts = getBrtDateParts(nowMs);
  const todayBrtIso = nowBrtParts.dateIso;

  // Referência municipal para o controle de qualidade das estações
  const refTempNow =
    params.openMeteo?.current?.temperature_2m != null && Number.isFinite(Number(params.openMeteo.current.temperature_2m))
      ? Number(params.openMeteo.current.temperature_2m)
      : null;
  const refRhNow =
    params.openMeteo?.current?.relative_humidity_2m != null && Number.isFinite(Number(params.openMeteo.current.relative_humidity_2m))
      ? Number(params.openMeteo.current.relative_humidity_2m)
      : null;
  const refTmaxToday =
    base?.previsao_8dias_calor?.[0]?.t_max_c != null && Number.isFinite(Number(base.previsao_8dias_calor[0].t_max_c))
      ? Number(base.previsao_8dias_calor[0].t_max_c)
      : null;

  const rawStations = params.acumulados?.estacoes || [];
  const pwsCandidates = rawStations.filter((st) => st.temp_atual != null || st.categoria === 'pws');
  const qcResult = evaluateStationsQc({
    stations: pwsCandidates,
    nowMs,
    refTempNowC: refTempNow,
    refTmaxTodayC: refTmaxToday,
    refRhNowPct: refRhNow,
    refSourceLabel: 'Previsão municipal / Open-Meteo',
  });

  // 1. Estações em tempo real (Weather Underground / CEMADEN 20s) — dados brutos preservados + camada QC
  const estRows: HeatStationReading[] = [];
  for (const st of rawStations) {
    const qcInfo = qcResult.byCode[st.codigo];
    const isOfflineStation = st.online === false || qcInfo?.status === 'offline';
    const hasLiveTempUr =
      st.temp_atual != null &&
      st.umidade_atual != null &&
      Number.isFinite(Number(st.temp_atual)) &&
      Number.isFinite(Number(st.umidade_atual));
    if (!hasLiveTempUr) {
      if (st.categoria === 'pws' || qcInfo?.status === 'offline') {
        const coords = KNOWN_HEAT_STATION_COORDS[st.codigo];
        const latNum = st.lat !== null && st.lat !== undefined && Number.isFinite(Number(st.lat)) ? Number(st.lat) : coords?.lat ?? null;
        const lonNum = st.lon !== null && st.lon !== undefined && Number.isFinite(Number(st.lon)) ? Number(st.lon) : coords?.lon ?? null;
        estRows.push({
          codigo: st.codigo,
          nome: st.nome_curto || st.nome,
          online: false,
          temp_c: null,
          ur_pct: null,
          vento_kmh: null,
          sensacao_c: null,
          sensacao_metodo: 'Temperatura Aparente de Steadman (T, UR e vento)',
          feels_like_wu_c: null,
          feels_like_wu_max_hoje: null,
          feels_like_wu_fonte: null,
          feels_like_wu_sinalizado: true,
          ic_c: null,
          ic_metodo: 'Índice de Calor NOAA/Rothfusz (sombra e vento fraco)',
          ic_max_hoje: null,
          hora_ic_max_hoje: null,
          temp_max_hoje: null,
          hora_temp_max_hoje: null,
          temp_pico_ic_hoje: null,
          ur_pico_ic_hoje: null,
          faixa_pico_hoje: 'Estação offline',
          cor_pico_hoje: '#64748B',
          faixa: 'Estação offline',
          cor_hex: '#64748B',
          ultima_leitura: st.ultima_leitura,
          horario_leitura_brt: qcInfo?.horario_leitura_brt ?? null,
          horario_leitura_utc: qcInfo?.horario_leitura_utc ?? null,
          idade_minutos: qcInfo?.idade_minutos ?? null,
          qc: qcInfo,
          aprovada_qc: false,
          lat: latNum,
          lon: lonNum,
        });
      }
      continue;
    }
    const tc = Number(st.temp_atual);
    const ur = Math.round(Number(st.umidade_atual));
    const windVal = st.vento_atual !== null && st.vento_atual !== undefined && Number.isFinite(Number(st.vento_atual))
      ? Number(st.vento_atual)
      : 0;
    const sensacao = computeSteadmanSensacaoC(tc, ur, windVal);
    const ic = computeRothfuszHeatIndexC(tc, ur);
    const band = classifyInstantHeatBand(ic);
    const coords = KNOWN_HEAT_STATION_COORDS[st.codigo];
    const latNum = st.lat !== null && st.lat !== undefined && Number.isFinite(Number(st.lat)) ? Number(st.lat) : coords?.lat ?? null;
    const lonNum = st.lon !== null && st.lon !== undefined && Number.isFinite(Number(st.lon)) ? Number(st.lon) : coords?.lon ?? null;

    const obsDateIso = typeof st.ultima_leitura === 'string' && /^\d{4}-\d{2}-\d{2}/.test(st.ultima_leitura)
      ? st.ultima_leitura.slice(0, 10)
      : null;
    const isSameDay = !obsDateIso || obsDateIso === todayBrtIso;
    const currHhmm = typeof st.ultima_leitura === 'string' && st.ultima_leitura.length >= 16
      ? st.ultima_leitura.slice(11, 16)
      : '--';

    const storedIcMax = isSameDay && st.ic_max_hoje != null && Number.isFinite(Number(st.ic_max_hoje))
      ? Number(st.ic_max_hoje)
      : null;
    const useStoredIcPeak = storedIcMax !== null && (ic === null || storedIcMax > ic);
    const icMaxHoje = useStoredIcPeak ? Math.round(storedIcMax * 10) / 10 : ic;
    const horaIcMaxHoje = useStoredIcPeak ? (st.hora_ic_max_hoje || currHhmm) : currHhmm;
    const tempPicoIcHoje = useStoredIcPeak ? (st.temp_pico_ic_hoje ?? Math.round(tc * 10) / 10) : Math.round(tc * 10) / 10;
    const urPicoIcHoje = useStoredIcPeak ? (st.ur_pico_ic_hoje ?? ur) : ur;

    const storedTempMax = isSameDay && st.temp_max_hoje != null && Number.isFinite(Number(st.temp_max_hoje))
      ? Number(st.temp_max_hoje)
      : null;
    const useStoredTempMax = storedTempMax !== null && storedTempMax > tc;
    const tempMaxHoje = useStoredTempMax ? Math.round(storedTempMax * 10) / 10 : Math.round(tc * 10) / 10;
    const horaTempMaxHoje = useStoredTempMax ? (st.hora_temp_max_hoje || currHhmm) : currHhmm;
    const peakBand = classifyInstantHeatBand(icMaxHoje);

    const feelsWuNow =
      st.sensacao_atual !== null && st.sensacao_atual !== undefined && Number.isFinite(Number(st.sensacao_atual))
        ? Math.round(Number(st.sensacao_atual) * 10) / 10
        : null;
    const feelsWuMax =
      isSameDay && st.sensacao_max_hoje !== null && st.sensacao_max_hoje !== undefined && Number.isFinite(Number(st.sensacao_max_hoje))
        ? Math.round(Number(st.sensacao_max_hoje) * 10) / 10
        : null;

    estRows.push({
      codigo: st.codigo,
      nome: st.nome_curto || st.nome,
      online: !isOfflineStation,
      temp_c: Math.round(tc * 10) / 10,
      ur_pct: ur,
      vento_kmh: Math.round(windVal * 10) / 10,
      sensacao_c: sensacao,
      sensacao_metodo: 'Temperatura Aparente de Steadman (T, UR e vento)',
      feels_like_wu_c: feelsWuNow,
      feels_like_wu_max_hoje: feelsWuMax,
      feels_like_wu_fonte: feelsWuNow !== null || feelsWuMax !== null ? 'Weather Underground (PWS)' : null,
      feels_like_wu_sinalizado: qcInfo ? qcInfo.feels_like_wu_sinalizado : false,
      ic_c: ic,
      ic_metodo: 'Índice de Calor NOAA/Rothfusz (sombra e vento fraco)',
      ic_max_hoje: icMaxHoje,
      hora_ic_max_hoje: horaIcMaxHoje,
      temp_max_hoje: tempMaxHoje,
      hora_temp_max_hoje: horaTempMaxHoje,
      temp_pico_ic_hoje: tempPicoIcHoje,
      ur_pico_ic_hoje: urPicoIcHoje,
      faixa_pico_hoje: peakBand.faixa,
      cor_pico_hoje: peakBand.cor,
      faixa: band.faixa,
      cor_hex: band.cor,
      ultima_leitura: st.ultima_leitura,
      horario_leitura_brt: qcInfo?.horario_leitura_brt ?? null,
      horario_leitura_utc: qcInfo?.horario_leitura_utc ?? null,
      idade_minutos: qcInfo?.idade_minutos ?? null,
      qc: qcInfo,
      aprovada_qc: qcInfo ? qcInfo.aprovada : true,
      lat: latNum,
      lon: lonNum,
    });
  }

  const omIcNow =
    params.openMeteo?.current?.temperature_2m != null && params.openMeteo?.current?.relative_humidity_2m != null
      ? computeRothfuszHeatIndexC(
          params.openMeteo.current.temperature_2m,
          params.openMeteo.current.relative_humidity_2m
        )
      : null;

  // 2. Série horária ao vivo (Open-Meteo) para recalcular o pico/horas >= 36°C dos 8 dias
  const omByDay = new Map<string, Array<{ hora: string; tc: number; rh: number; ic: number }>>();
  const hTimes = params.openMeteo?.hourly?.time || [];
  const hTemps = params.openMeteo?.hourly?.temperature_2m || [];
  const hRhs = params.openMeteo?.hourly?.relative_humidity_2m || [];
  for (let i = 0; i < hTimes.length; i++) {
    const tStr = hTimes[i];
    const tc = hTemps[i];
    const rh = hRhs[i];
    if (!tStr || tc == null || rh == null) continue;
    const dIso = tStr.slice(0, 10);
    const ic = computeRothfuszHeatIndexC(tc, rh);
    if (ic === null) continue;
    if (!omByDay.has(dIso)) omByDay.set(dIso, []);
    omByDay.get(dIso)!.push({ hora: tStr.slice(11, 16), tc: Number(tc), rh: Math.round(Number(rh)), ic });
  }

  const baseDays: HeatIndexDayRow[] = base?.previsao_8dias_calor?.length
    ? base.previsao_8dias_calor.map((d) => ({ ...d }))
    : Array.from(omByDay.keys())
        .slice(0, 8)
        .map((dIso) => ({
          data_iso: dIso,
          data_br: `${dIso.slice(8, 10)}/${dIso.slice(5, 7)}/${dIso.slice(0, 4)}`,
          t_min_c: 21,
          t_max_c: 29,
          t_mean_c: 25,
          ic_max_c: null,
          ic_min_c: null,
          hora_pico_ic: '14:00',
          horas_ge_36: 0,
          horas_ge_40: 0,
          horas_ge_44: 0,
          faixa_pico: 'Conforto Térmico (< 27°C)',
          faixa_pico_cor: '#10B981',
          cor_nivel_num: 1,
          cor_nivel: 'NC1',
          cor_nome: COR_HEAT_LEVELS[1].nome,
          cor_hex: COR_HEAT_LEVELS[1].cor_hex,
          dias_consecutivos_36: 0,
          dias_consecutivos_40: 0,
          dias_consecutivos_44: 0,
        }));

  // Atualiza métricas horárias se Open-Meteo ao vivo estiver mais completo
  for (const row of baseDays) {
    const hrs = omByDay.get(row.data_iso);
    if (hrs && hrs.length >= 12) {
      let best = hrs[0];
      let minIc = hrs[0].ic;
      let h36 = 0;
      let h40 = 0;
      let h44 = 0;
      for (const h of hrs) {
        if (h.ic > best.ic) best = h;
        if (h.ic < minIc) minIc = h.ic;
        if (h.ic >= 36) h36++;
        if (h.ic >= 40) h40++;
        if (h.ic > 44) h44++;
      }
      row.ic_max_c = best.ic;
      row.ic_min_c = minIc;
      row.hora_pico_ic = best.hora;
      row.horas_ge_36 = h36;
      row.horas_ge_40 = h40;
      row.horas_ge_44 = h44;
      const bPico = classifyInstantHeatBand(best.ic);
      row.faixa_pico = bPico.faixa;
      row.faixa_pico_cor = bPico.cor;
    }
  }

  const buildPeakRec = (s: HeatStationReading): HeatPeakTodaySummary | null => {
    const pkVal = s.ic_max_hoje ?? s.ic_c;
    const tPk = s.temp_pico_ic_hoje ?? s.temp_c;
    const uPk = s.ur_pico_ic_hoje ?? s.ur_pct;
    const hora =
      s.hora_ic_max_hoje || (s.ultima_leitura && s.ultima_leitura.length >= 16 ? s.ultima_leitura.slice(11, 16) : '--');
    if (pkVal === null || pkVal === undefined || !Number.isFinite(pkVal) || tPk == null || uPk == null || hora === '--') {
      return null;
    }
    const pkBand = classifyInstantHeatBand(pkVal);
    const pkIsoBrt = `${todayBrtIso}T${hora}:00-03:00`;
    const pkMs = Date.parse(pkIsoBrt);
    return {
      ic_max_c: Math.round(pkVal * 10) / 10,
      hora,
      horario_brt: `${todayBrtIso.slice(8, 10)}/${todayBrtIso.slice(5, 7)}/${todayBrtIso.slice(0, 4)} ${hora} BRT`,
      horario_utc: !Number.isNaN(pkMs) ? new Date(pkMs).toISOString().replace(/\.\d{3}Z$/, 'Z') : s.horario_leitura_utc ?? null,
      codigo: s.codigo,
      nome: s.nome,
      temp_c: Math.round(Number(tPk) * 10) / 10,
      ur_pct: Math.round(Number(uPk)),
      vento_kmh: s.vento_kmh ?? null,
      temp_max_c: s.temp_max_hoje ?? s.temp_c,
      feels_like_wu_max_hoje: s.feels_like_wu_max_hoje ?? null,
      metodo: 'Índice de Calor NOAA/Rothfusz (sombra e vento fraco)',
      fonte: 'Estação local (PWS) + cálculo NOAA/NWS',
      qc_status: s.qc?.status || 'ok',
      qc_motivo: s.qc?.motivo ?? null,
      aprovado_qc: s.qc ? s.qc.pode_comandar_pico : true,
      faixa: pkBand.faixa,
      cor_hex: pkBand.cor,
    };
  };

  const approvedOkStations = estRows.filter((s) => s.ic_c !== null && (s.qc ? s.qc.pode_comandar_pico : true));
  const approvedAnyStations = estRows.filter((s) => s.ic_c !== null && (s.qc ? s.qc.aprovada : true));
  const flaggedStations = estRows.filter((s) => s.qc && !s.qc.aprovada);

  let maiorPicoHoje: HeatPeakTodaySummary | null = null;
  for (const s of approvedOkStations) {
    const rec = buildPeakRec(s);
    if (rec && (!maiorPicoHoje || rec.ic_max_c > maiorPicoHoje.ic_max_c)) {
      maiorPicoHoje = rec;
    }
  }

  let picoSinalizadoExcluido: HeatPeakTodaySummary | null = null;
  for (const s of flaggedStations) {
    const rec = buildPeakRec(s);
    if (rec && (!picoSinalizadoExcluido || rec.ic_max_c > picoSinalizadoExcluido.ic_max_c)) {
      picoSinalizadoExcluido = rec;
    }
  }
  if (picoSinalizadoExcluido && maiorPicoHoje && picoSinalizadoExcluido.ic_max_c <= maiorPicoHoje.ic_max_c) {
    picoSinalizadoExcluido = null;
  }

  // Reaplica classificação oficial do COR (NC1..NC5) considerando SOMENTE pico aprovado no controle de qualidade
  if (baseDays.length > 0 && maiorPicoHoje) {
    const prevTodayIc = baseDays[0].ic_max_c;
    if (prevTodayIc === null || maiorPicoHoje.ic_max_c > prevTodayIc) {
      baseDays[0].ic_max_c = maiorPicoHoje.ic_max_c;
      baseDays[0].hora_pico_ic = maiorPicoHoje.hora;
      baseDays[0].faixa_pico = maiorPicoHoje.faixa;
      baseDays[0].faixa_pico_cor = maiorPicoHoje.cor_hex;
    }
  }

  const r36 = runLengths(baseDays.map((d) => (d.ic_max_c ?? 0) >= 36));
  const r40 = runLengths(baseDays.map((d) => (d.ic_max_c ?? 0) >= 40));
  const r44 = runLengths(baseDays.map((d) => (d.ic_max_c ?? 0) > 44));
  for (let i = 0; i < baseDays.length; i++) {
    const lvl = r44[i] >= 3 ? 5 : r40[i] >= 3 ? 4 : r36[i] >= 3 ? 3 : r36[i] >= 1 ? 2 : 1;
    const spec = COR_HEAT_LEVELS[lvl];
    baseDays[i].cor_nivel_num = lvl;
    baseDays[i].cor_nivel = spec.nivel;
    baseDays[i].cor_nome = spec.nome;
    baseDays[i].cor_hex = spec.cor_hex;
    baseDays[i].dias_consecutivos_36 = r36[i];
    baseDays[i].dias_consecutivos_40 = r40[i];
    baseDays[i].dias_consecutivos_44 = r44[i];
  }

  // Mediana das estações aprovadas no QC (evita distorção por sensor divergente)
  const summaryPool = approvedOkStations.length ? approvedOkStations : approvedAnyStations;
  const hasAnyStations = estRows.length > 0;
  const limitacaoQc =
    hasAnyStations && summaryPool.length === 0
      ? 'Nenhuma estação local aprovada no controle de qualidade neste momento (estações sinalizadas como suspeitas/divergentes ou offline). Usando referência oficial.'
      : null;

  const medIc = medianOf(summaryPool.map((s) => s.ic_c).filter((v): v is number => v !== null && Number.isFinite(v)));
  const medTemp = medianOf(summaryPool.map((s) => s.temp_c).filter((v): v is number => v !== null && Number.isFinite(v)));
  const medUr = medianOf(summaryPool.map((s) => s.ur_pct).filter((v): v is number => v !== null && Number.isFinite(v)));
  const medSens = medianOf(
    summaryPool.map((s) => s.sensacao_c).filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
  );

  const icRede = medIc !== null ? Math.round(medIc * 10) / 10 : omIcNow ?? base?.agora?.ic_rede_c ?? null;
  const tempRede = medTemp !== null ? Math.round(medTemp * 10) / 10 : params.openMeteo?.current?.temperature_2m ?? null;
  const urRede = medUr !== null ? Math.round(medUr) : params.openMeteo?.current?.relative_humidity_2m ?? null;
  const sensacaoRede =
    medSens !== null ? Math.round(medSens * 10) / 10 : params.openMeteo?.current?.apparent_temperature ?? null;

  const hojeRow = baseDays[0];
  const lvlHoje = hojeRow?.cor_nivel_num || 1;
  const specHoje = COR_HEAT_LEVELS[lvlHoje] || COR_HEAT_LEVELS[1];

  return {
    atualizacao_brt: base?.atualizacao_brt || `${nowBrtParts.brShort} ${nowBrtParts.hhmm}`,
    atualizacao_iso: base?.atualizacao_iso || new Date(nowMs).toISOString(),
    atualizacao_utc: base?.atualizacao_utc || new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    nota_metodologia_sombra: HEAT_INDEX_SHADE_NOTE,
    fontes_oficiais: base?.fontes_oficiais || {
      cor_rio: 'https://cor.rio/niveis-de-calor/',
      noaa_wpc_heat_index: 'https://www.wpc.ncep.noaa.gov/html/heatindex.shtml',
      clima_saude_ms: 'https://clima.saude.gov.br/RJ/rio-das-ostras?modo=ehf',
      ses_rj_excesso_calor: 'https://cisshiny.saude.rj.gov.br/excesso_calor/',
    },
    agora: {
      ic_rede_c: icRede,
      temp_rede_c: tempRede,
      ur_rede_pct: urRede,
      sensacao_rede_c: sensacaoRede,
      ic_metodo: 'Índice de Calor NOAA/Rothfusz (mediana das estações aprovadas · sombra e vento fraco)',
      sensacao_metodo: 'Temperatura Aparente de Steadman (mediana das estações aprovadas · T, UR e vento)',
      limitacao_qc: limitacaoQc,
      ic_openmeteo_c: omIcNow,
      faixa_instantanea: classifyInstantHeatBand(icRede),
      cor_nivel: specHoje.nivel,
      cor_nivel_num: lvlHoje,
      cor_nome: specHoje.nome,
      cor_hex: specHoje.cor_hex,
      cor_criterio: specHoje.criterio,
      cor_acao: specHoje.acao,
      ic_pico_hoje_c: hojeRow?.ic_max_c ?? base?.agora?.ic_pico_hoje_c ?? null,
      hora_pico_hoje: hojeRow?.hora_pico_ic ?? base?.agora?.hora_pico_hoje ?? '--',
      maior_pico_hoje: hasAnyStations ? maiorPicoHoje : base?.agora?.maior_pico_hoje ?? null,
      pico_sinalizado_excluido: hasAnyStations ? picoSinalizadoExcluido : base?.agora?.pico_sinalizado_excluido ?? null,
      controle_qualidade: hasAnyStations ? qcResult.summary : base?.agora?.controle_qualidade ?? null,
      horas_ge_36_hoje: hojeRow?.horas_ge_36 ?? 0,
      dias_consecutivos_36: hojeRow?.dias_consecutivos_36 ?? 0,
      estacoes_tempo_real: estRows.length ? estRows : base?.agora?.estacoes_tempo_real || [],
    },
    ses_rj_ehf_local: base?.ses_rj_ehf_local || {
      t_p95_climatologico: 28.79,
      ehf99_referencia: 9.34,
      tmax_p75_referencia: 31.05,
      t30d_estacoes_media_c: null,
      dias_observados_base: 0,
      hoje: hojeRow || {},
    },
    clima_saude_ms: base?.clima_saude_ms || { disponivel: false },
    previsao_8dias_calor: baseDays,
    cor_niveis_referencia: base?.cor_niveis_referencia || [1, 2, 3, 4, 5].map((k) => COR_HEAT_LEVELS[k]),
  };
}
