import type {
  AcumuladosDataset,
  EstacaoPluvio,
  HistoricoEstacoesDataset,
  RioJundiaData,
  StationDailyTempExtreme,
  StationTempCurvePoint,
  WindSampleRaw,
} from './siteData';
import { computeRothfuszHeatIndexC } from './heatIndex';

const KNOWN_WU_KEYS = [
  'ff90f212a6984a7390f212a698ea73cc',
  'e1f10a1e78da46f5b10a1e78da96f525',
];

let activeWuKeyIndex = 0;

interface StationSeedMeta {
  codigo: string;
  nome: string;
  nome_curto: string;
  bairro: string;
  rede: string;
  categoria: 'pws' | 'cemaden';
  url: string;
  url_portal?: string;
  lat?: number;
  lon?: number;
}

const PWS_CATALOG: StationSeedMeta[] = [
  {
    codigo: 'IRIODA17',
    nome: 'Praia da Tartaruga - IRIODA17',
    nome_curto: 'Praia da Tartaruga',
    bairro: 'Praia da Tartaruga',
    rede: 'PWS Weather Underground',
    categoria: 'pws',
    url: 'https://www.wunderground.com/dashboard/pws/IRIODA17',
    lat: -22.531291,
    lon: -41.957444,
  },
  {
    codigo: 'IRIODA16',
    nome: 'Cantagalo - IRIODA16',
    nome_curto: 'Cantagalo',
    bairro: 'Cantagalo',
    rede: 'PWS Weather Underground',
    categoria: 'pws',
    url: 'https://www.wunderground.com/dashboard/pws/IRIODA16',
    lat: -22.440357,
    lon: -41.953913,
  },
  {
    codigo: 'IRIODA15',
    nome: 'Rocha Leão / REBIO União (ICMBio) - IRIODA15',
    nome_curto: 'Rocha Leão / REBIO União',
    bairro: 'Rocha Leão / Reserva União',
    rede: 'PWS Weather Underground',
    categoria: 'pws',
    url: 'https://www.wunderground.com/dashboard/pws/IRIODA15',
    lat: -22.426845,
    lon: -42.020862,
  },
  {
    codigo: 'ICASIM5',
    nome: 'Barra de São João / Praiamar (Divisa) - ICASIM5',
    nome_curto: 'Barra de São João / Praiamar',
    bairro: 'Praiamar / Divisa Casimiro',
    rede: 'PWS Weather Underground',
    categoria: 'pws',
    url: 'https://www.wunderground.com/dashboard/pws/ICASIM5',
    lat: -22.573707,
    lon: -41.985545,
  },
  {
    codigo: 'IRIODA6',
    nome: 'Escola Jacinto (Costazul) - IRIODA6',
    nome_curto: 'Escola Jacinto (Costazul)',
    bairro: 'Costazul',
    rede: 'PWS Weather Underground',
    categoria: 'pws',
    url: 'https://www.wunderground.com/dashboard/pws/IRIODA6',
  },
  {
    codigo: 'IRIODA5',
    nome: 'Parque dos Pássaros (Jardim Mariléa) - IRIODA5',
    nome_curto: 'Parque dos Pássaros (Jd. Mariléa)',
    bairro: 'Jardim Mariléa',
    rede: 'PWS Weather Underground',
    categoria: 'pws',
    url: 'https://www.wunderground.com/dashboard/pws/IRIODA5',
  },
];

const EXCLUDED_STATION_CODES = new Set(['PCD 18788', 'PCD 18790']);

const CEMADEN_CATALOG: (StationSeedMeta & { cid: string })[] = [
  {
    cid: '18789',
    codigo: 'PCD 18789',
    nome: 'Palmital 03 (PCD 18789)',
    nome_curto: 'Palmital 03',
    bairro: 'Palmital / Casimiro-Ostras',
    rede: 'CEMADEN Nacional',
    categoria: 'cemaden',
    url: 'https://resources.cemaden.gov.br/graficos/interativo/grafico_CEMADEN.php?idpcd=18789&uf=RJ',
    url_portal: 'https://mapainterativo.cemaden.gov.br/',
  },
];

type FetchOutcome<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'empty' }
  | { kind: 'auth_error' }
  | { kind: 'error' };

async function fetchJsonSafeTimeout<T>(url: string, timeoutMs = 6500): Promise<FetchOutcome<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (res.status === 204) return { kind: 'empty' };
    if (res.status === 401 || res.status === 403) return { kind: 'auth_error' };
    if (!res.ok) return { kind: 'error' };
    const data = (await res.json()) as T;
    return { kind: 'ok', data };
  } catch {
    clearTimeout(timer);
    return { kind: 'error' };
  }
}

function getBrtParts(ms: number) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    const hourRaw = get('hour');
    const hour = hourRaw === '24' ? '00' : hourRaw;
    return {
      dateIso: `${get('year')}-${get('month')}-${get('day')}`,
      hhmm: `${hour}:${get('minute')}`,
      full: `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}:${get('second')}`,
    };
  } catch {
    const d = new Date(ms - 3 * 3600 * 1000);
    const iso = d.toISOString();
    return {
      dateIso: iso.slice(0, 10),
      hhmm: iso.slice(11, 16),
      full: `${iso.slice(0, 10)} ${iso.slice(11, 19)}`,
    };
  }
}

function parseBrtMs(str?: string | null): number {
  if (!str || typeof str !== 'string') return NaN;
  const s = str.trim();
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/);
  if (isoMatch) {
    return Date.parse(`${isoMatch[1]}T${isoMatch[2]}:${isoMatch[3] || '00'}-03:00`);
  }
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})[ ](\d{2}:\d{2})(?::(\d{2}))?/);
  if (brMatch) {
    return Date.parse(`${brMatch[3]}-${brMatch[2]}-${brMatch[1]}T${brMatch[4]}:${brMatch[5] || '00'}-03:00`);
  }
  return NaN;
}

function parseWuObsMs(obs: any): number {
  if (typeof obs?.epoch === 'number' && Number.isFinite(obs.epoch)) {
    return obs.epoch * 1000;
  }
  if (obs?.obsTimeUtc) {
    const utcMs = Date.parse(String(obs.obsTimeUtc));
    if (!Number.isNaN(utcMs)) return utcMs;
  }
  return parseBrtMs(obs?.obsTimeLocal);
}

function round1(val: unknown): number | null;
function round1(val: unknown, fallback: number): number;
function round1(val: unknown, fallback: number | null = null): number | null {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(n * 10) / 10;
}

function degToCardinalPt(deg: number | null): string | null {
  if (deg === null || !Number.isFinite(deg)) return null;
  const norm = ((deg % 360) + 360) % 360;
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'L', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  return dirs[Math.round(norm / 22.5) % 16];
}

export interface RainBucket {
  ms: number;
  val: number;
}

const stationRainBuckets: Record<string, RainBucket[]> = {};

export interface LiveHourStationRec {
  rain_mm: number;
  wind_avg: number;
  wind_high: number;
  gust_high: number;
  wind_dir: number | null;
  temp: number | null;
  temp_high: number | null;
  temp_low: number | null;
  humidity: number | null;
  pressure: number | null;
}

export interface LiveCalendarDayEntry {
  data_iso: string;
  estacoes_totais_dia: Record<string, {
    nome: string;
    chuva_mm: number;
    rajada_max_kmh: number;
    vento_max_kmh: number;
    ativa: boolean;
  }>;
  chuva_total_media_mm: number;
  chuva_maior_estacao_mm: number;
  chuva_maior_estacao_nome: string;
  chuva_pico_hora_mm: number;
  chuva_pico_horario: string;
  horas_registradas: number;
  horas_com_chuva: number;
  vento_vel_media_kmh: number;
  vento_vel_max_kmh: number;
  vento_vel_max_horario: string;
  vento_vel_max_estacao: string;
  vento_dir_predominante: string;
  vento_rajada_max_kmh: number;
  vento_rajada_max_horario: string;
  vento_rajada_max_estacao: string;
  temp_min_c?: number;
  temp_max_c?: number;
  umidade_media_pct?: number;
  pressao_min_hpa?: number;
  pressao_max_hpa?: number;
}

export interface LiveCalendarHourlyRow {
  data_iso: string;
  data_br: string;
  horario: string;
  chuva_mm_hora: number;
  chuva_max_estacao_mm: number;
  chuva_max_estacao_nome: string;
  chuva_por_estacao: Record<string, number>;
  vento_velocidade_kmh: number;
  vento_velocidade_media_kmh: number;
  vento_direcao_completa: string;
  vento_rajada_kmh: number;
  vento_estacao_nome: string;
  temperatura_c: number | null;
  umidade_pct: number | null;
  pressao_hpa: number | null;
}

const CALENDAR_STATION_META: Array<{ id: string; nome: string }> = [
  { id: 'IRIODA17', nome: 'Praia da Tartaruga' },
  { id: 'IRIODA6', nome: 'Costazul (Escola Jacinto)' },
  { id: 'IRIODA16', nome: 'Cantagalo' },
  { id: 'IRIODA15', nome: 'Rocha Leão / REBIO União' },
  { id: 'ICASIM5', nome: 'Praiamar / Divisa Sul' },
  { id: 'PCD18789', nome: 'Palmital (PCD 18789)' },
];

const CALENDAR_STATION_NAME_BY_ID: Record<string, string> = Object.fromEntries(
  CALENDAR_STATION_META.map((m) => [m.id, m.nome])
);

// Armazena em tempo real blocos horarios e maximos diarios por estacao (ultimos ~7 dias)
const liveCalendarStationHours: Record<string, Record<string, Record<string, LiveHourStationRec>>> = {};
const liveCalendarDayPeakRain: Record<string, Record<string, number>> = {};

function mergeLiveCalendarHour(
  dateIso: string,
  stKey: string,
  hh: string,
  rec: LiveHourStationRec,
  replaceRain = false
) {
  if (!dateIso || !stKey || !hh) return;
  const dayMap = (liveCalendarStationHours[dateIso] = liveCalendarStationHours[dateIso] || {});
  const stMap = (dayMap[stKey] = dayMap[stKey] || {});
  const cur = stMap[hh];
  if (!cur) {
    stMap[hh] = { ...rec };
    return;
  }
  const prevGust = cur.gust_high;
  stMap[hh] = {
    rain_mm: replaceRain ? rec.rain_mm : Math.round(Math.max(cur.rain_mm, rec.rain_mm) * 100) / 100,
    wind_avg: Math.round(Math.max(cur.wind_avg, rec.wind_avg) * 10) / 10,
    wind_high: Math.round(Math.max(cur.wind_high, rec.wind_high) * 10) / 10,
    gust_high: Math.round(Math.max(prevGust, rec.gust_high) * 10) / 10,
    wind_dir: rec.gust_high >= prevGust && rec.wind_dir !== null ? rec.wind_dir : cur.wind_dir ?? rec.wind_dir,
    temp: rec.temp ?? cur.temp,
    temp_high:
      cur.temp_high !== null && rec.temp_high !== null
        ? Math.max(cur.temp_high, rec.temp_high)
        : cur.temp_high ?? rec.temp_high,
    temp_low:
      cur.temp_low !== null && rec.temp_low !== null
        ? Math.min(cur.temp_low, rec.temp_low)
        : cur.temp_low ?? rec.temp_low,
    humidity: rec.humidity ?? cur.humidity,
    pressure: rec.pressure ?? cur.pressure,
  };
}

function recordLiveDayPeakRain(dateIso: string, stKey: string, cumMm: number) {
  if (!dateIso || !stKey || !Number.isFinite(cumMm) || cumMm < 0) return;
  const m = (liveCalendarDayPeakRain[dateIso] = liveCalendarDayPeakRain[dateIso] || {});
  m[stKey] = Math.max(m[stKey] ?? 0, Math.round(cumMm * 10) / 10);
}

export function getLiveCalendarHourlyRows(dateIso: string): LiveCalendarHourlyRow[] {
  const dayMap = liveCalendarStationHours[dateIso];
  if (!dayMap) return [];
  const hrSet = new Set<string>();
  for (const stMap of Object.values(dayMap)) {
    for (const hh of Object.keys(stMap)) hrSet.add(hh);
  }
  const hrs = Array.from(hrSet).sort();
  if (hrs.length === 0) return [];
  const dataBr = `${dateIso.slice(8, 10)}/${dateIso.slice(5, 7)}/${dateIso.slice(0, 4)}`;

  return hrs.map((hh) => {
    const chuvaPorEstacao: Record<string, number> = {};
    const activeRains: Array<{ id: string; nome: string; rain: number }> = [];
    const winds: Array<{ nome: string; windAvg: number; windHigh: number; gustHigh: number; dir: number | null }> = [];
    const temps: number[] = [];
    const hums: number[] = [];
    const presses: number[] = [];

    for (const meta of CALENDAR_STATION_META) {
      const rec = dayMap[meta.id]?.[hh];
      if (!rec) {
        chuvaPorEstacao[meta.id] = 0;
        continue;
      }
      const rVal = Math.round(Math.max(0, rec.rain_mm) * 100) / 100;
      chuvaPorEstacao[meta.id] = rVal;
      activeRains.push({ id: meta.id, nome: meta.nome, rain: rVal });
      if (meta.id !== 'PCD18789' && (rec.wind_high > 0 || rec.gust_high > 0 || rec.wind_avg > 0)) {
        winds.push({
          nome: meta.nome,
          windAvg: rec.wind_avg,
          windHigh: rec.wind_high,
          gustHigh: rec.gust_high,
          dir: rec.wind_dir,
        });
      }
      if (rec.temp !== null && Number.isFinite(rec.temp)) temps.push(rec.temp);
      if (rec.humidity !== null && Number.isFinite(rec.humidity)) hums.push(rec.humidity);
      if (rec.pressure !== null && Number.isFinite(rec.pressure)) presses.push(rec.pressure);
    }

    const rainMeanHr =
      activeRains.length > 0
        ? Math.round((activeRains.reduce((s, x) => s + x.rain, 0) / activeRains.length) * 100) / 100
        : 0;
    let rainMaxHr = 0;
    let rainMaxName = 'Sem chuva (0.0 mm)';
    for (const x of activeRains) {
      if (x.rain > rainMaxHr) {
        rainMaxHr = x.rain;
        rainMaxName = x.nome;
      }
    }

    let wVel = 0;
    let wAvg = 0;
    let gVel = 0;
    let wDeg: number | null = null;
    let wStName = 'Rede Municipal';
    if (winds.length > 0) {
      const bestG = winds.slice().sort((a, b) => b.gustHigh - a.gustHigh || b.windHigh - a.windHigh)[0];
      const bestW = winds.slice().sort((a, b) => b.windHigh - a.windHigh || b.gustHigh - a.gustHigh)[0];
      wVel = Math.round(bestW.windHigh * 10) / 10;
      wAvg = Math.round((winds.reduce((s, x) => s + x.windAvg, 0) / winds.length) * 10) / 10;
      gVel = Math.round(bestG.gustHigh * 10) / 10;
      wDeg = bestG.dir ?? winds.find((x) => x.dir !== null)?.dir ?? null;
      wStName = bestG.nome;
    }
    const card = degToCardinalPt(wDeg) || 'N/D';
    const dirFull = wDeg !== null ? `${card} (${Math.round(wDeg)}°)` : card;

    return {
      data_iso: dateIso,
      data_br: dataBr,
      horario: `${hh}:00`,
      chuva_mm_hora: rainMeanHr,
      chuva_max_estacao_mm: rainMaxHr,
      chuva_max_estacao_nome: rainMaxName,
      chuva_por_estacao: chuvaPorEstacao,
      vento_velocidade_kmh: wVel,
      vento_velocidade_media_kmh: wAvg,
      vento_direcao_completa: dirFull,
      vento_rajada_kmh: gVel,
      vento_estacao_nome: wStName,
      temperatura_c: temps.length > 0 ? Math.round((temps.reduce((a, b) => a + b, 0) / temps.length) * 10) / 10 : null,
      umidade_pct: hums.length > 0 ? Math.round(hums.reduce((a, b) => a + b, 0) / hums.length) : null,
      pressao_hpa: presses.length > 0 ? Math.round((presses.reduce((a, b) => a + b, 0) / presses.length) * 10) / 10 : null,
    };
  });
}

export function getLiveCalendarDailySnapshots(): Map<string, LiveCalendarDayEntry> {
  const out = new Map<string, LiveCalendarDayEntry>();
  const dateSet = new Set<string>([
    ...Object.keys(liveCalendarStationHours),
    ...Object.keys(liveCalendarDayPeakRain),
  ]);

  for (const dateIso of dateSet) {
    const dayHours = liveCalendarStationHours[dateIso] || {};
    const peaks = liveCalendarDayPeakRain[dateIso] || {};
    const hourlyRows = getLiveCalendarHourlyRows(dateIso);
    const estTotals: LiveCalendarDayEntry['estacoes_totais_dia'] = {};

    let bestRainMm = 0;
    let bestRainName = 'Rede Municipal';
    let bestWindKmh = 0;
    let bestWindHr = '--';
    let bestWindName = 'Rede Municipal';
    let bestGustKmh = 0;
    let bestGustHr = '--';
    let bestGustName = 'Rede Municipal';
    const windAvgs: number[] = [];
    const dirCounts = new Map<string, number>();
    const tempLows: number[] = [];
    const tempHighs: number[] = [];
    const humVals: number[] = [];
    const pressVals: number[] = [];

    for (const meta of CALENDAR_STATION_META) {
      const stHours = dayHours[meta.id] || {};
      const hrKeys = Object.keys(stHours);
      const peakRain = peaks[meta.id] ?? 0;
      if (hrKeys.length === 0 && peaks[meta.id] === undefined) continue;

      let rainSum = 0;
      let stMaxWind = 0;
      let stMaxGust = 0;
      for (const hh of hrKeys) {
        const r = stHours[hh];
        rainSum += Math.max(0, r.rain_mm);
        if (r.wind_high > stMaxWind) stMaxWind = r.wind_high;
        if (r.gust_high > stMaxGust) stMaxGust = r.gust_high;
        if (meta.id !== 'PCD18789') {
          if (r.wind_avg > 0) windAvgs.push(r.wind_avg);
          if (r.wind_dir !== null) {
            const c = degToCardinalPt(r.wind_dir);
            if (c) dirCounts.set(c, (dirCounts.get(c) ?? 0) + 1);
          }
          if (r.wind_high > bestWindKmh) {
            bestWindKmh = Math.round(r.wind_high * 10) / 10;
            bestWindHr = `${hh}:00`;
            bestWindName = meta.nome;
          }
          if (r.gust_high > bestGustKmh) {
            bestGustKmh = Math.round(r.gust_high * 10) / 10;
            bestGustHr = `${hh}:00`;
            bestGustName = meta.nome;
          }
        }
        const tHi = r.temp_high ?? r.temp;
        const tLo = r.temp_low ?? r.temp;
        if (tHi !== null && Number.isFinite(tHi)) tempHighs.push(tHi);
        if (tLo !== null && Number.isFinite(tLo)) tempLows.push(tLo);
        if (r.humidity !== null && Number.isFinite(r.humidity)) humVals.push(r.humidity);
        if (r.pressure !== null && Number.isFinite(r.pressure)) pressVals.push(r.pressure);
      }

      const stRain = Math.round(Math.max(rainSum, peakRain) * 10) / 10;
      estTotals[meta.id] = {
        nome: meta.nome,
        chuva_mm: stRain,
        rajada_max_kmh: Math.round(stMaxGust * 10) / 10,
        vento_max_kmh: Math.round(stMaxWind * 10) / 10,
        ativa: true,
      };
      if (stRain > bestRainMm) {
        bestRainMm = stRain;
        bestRainName = meta.nome;
      }
    }

    const activeStValues = Object.values(estTotals);
    if (activeStValues.length === 0) continue;

    const hrMeanSum = Math.round(hourlyRows.reduce((s, r) => s + r.chuva_mm_hora, 0) * 10) / 10;
    const stMean = Math.round((activeStValues.reduce((s, x) => s + x.chuva_mm, 0) / activeStValues.length) * 10) / 10;
    const meanMm = Math.round(Math.max(hrMeanSum, stMean) * 10) / 10;

    let picoHoraMm = 0;
    let picoHorario = '--';
    let horasComChuva = 0;
    for (const hr of hourlyRows) {
      if (hr.chuva_max_estacao_mm >= 0.1 || hr.chuva_mm_hora >= 0.1) horasComChuva++;
      if (hr.chuva_max_estacao_mm > picoHoraMm) {
        picoHoraMm = Math.round(hr.chuva_max_estacao_mm * 10) / 10;
        picoHorario = hr.horario;
      }
    }

    let domDir = 'NE';
    let domDirCnt = -1;
    for (const [d, cnt] of dirCounts.entries()) {
      if (cnt > domDirCnt) {
        domDirCnt = cnt;
        domDir = d;
      }
    }

    const hrTemps = hourlyRows.map((r) => r.temperatura_c).filter((v): v is number => v !== null && Number.isFinite(v));
    const hrHums = hourlyRows.map((r) => r.umidade_pct).filter((v): v is number => v !== null && Number.isFinite(v));
    const hrPresses = hourlyRows.map((r) => r.pressao_hpa).filter((v): v is number => v !== null && Number.isFinite(v));
    const hrWindMean =
      hourlyRows.length > 0
        ? Math.round((hourlyRows.reduce((a, r) => a + Number(r.vento_velocidade_kmh ?? 0), 0) / hourlyRows.length) * 10) / 10
        : windAvgs.length > 0
          ? Math.round((windAvgs.reduce((a, b) => a + b, 0) / windAvgs.length) * 10) / 10
          : 0;

    out.set(dateIso, {
      data_iso: dateIso,
      estacoes_totais_dia: estTotals,
      chuva_total_media_mm: meanMm,
      chuva_maior_estacao_mm: bestRainMm,
      chuva_maior_estacao_nome: bestRainName,
      chuva_pico_hora_mm: picoHoraMm,
      chuva_pico_horario: picoHorario,
      horas_registradas: hourlyRows.length,
      horas_com_chuva: horasComChuva,
      vento_vel_media_kmh: hrWindMean,
      vento_vel_max_kmh: bestWindKmh,
      vento_vel_max_horario: bestWindHr,
      vento_vel_max_estacao: bestWindName,
      vento_dir_predominante: domDir,
      vento_rajada_max_kmh: bestGustKmh,
      vento_rajada_max_horario: bestGustHr,
      vento_rajada_max_estacao: bestGustName,
      temp_min_c: hrTemps.length > 0 ? Math.round(Math.min(...hrTemps) * 10) / 10 : (tempLows.length > 0 ? Math.round(Math.min(...tempLows) * 10) / 10 : undefined),
      temp_max_c: hrTemps.length > 0 ? Math.round(Math.max(...hrTemps) * 10) / 10 : (tempHighs.length > 0 ? Math.round(Math.max(...tempHighs) * 10) / 10 : undefined),
      umidade_media_pct: hrHums.length > 0 ? Math.round(hrHums.reduce((a, b) => a + b, 0) / hrHums.length) : (humVals.length > 0 ? Math.round(humVals.reduce((a, b) => a + b, 0) / humVals.length) : undefined),
      pressao_min_hpa: hrPresses.length > 0 ? Math.round(Math.min(...hrPresses) * 10) / 10 : (pressVals.length > 0 ? Math.round(Math.min(...pressVals) * 10) / 10 : undefined),
      pressao_max_hpa: hrPresses.length > 0 ? Math.round(Math.max(...hrPresses) * 10) / 10 : (pressVals.length > 0 ? Math.round(Math.max(...pressVals) * 10) / 10 : undefined),
    });
  }
  return out;
}

export function hasStationRainBuckets(codigo?: string): boolean {
  if (codigo) return Array.isArray(stationRainBuckets[codigo]) && stationRainBuckets[codigo].length > 0;
  return Object.keys(stationRainBuckets).length > 0;
}

export function computeStationRainInRange(
  codigo: string,
  startMs: number,
  endMs: number,
  historico?: HistoricoEstacoesDataset | null
): number | null {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }

  const buckets = stationRainBuckets[codigo];
  const hasBuckets = Array.isArray(buckets) && buckets.length > 0;
  const minBucketMs = hasBuckets ? buckets[0].ms : Infinity;
  const histKey = codigo === 'PCD 18789' ? 'PCD18789' : codigo;
  const histRows = Array.isArray(historico?.registros_horarios) ? historico!.registros_horarios : [];

  let total = 0;
  let countPoints = 0;

  if (!hasBuckets || startMs < minBucketMs - 3600 * 1000) {
    const histUpperMs = hasBuckets ? Math.min(endMs, minBucketMs - 60 * 1000) : endMs;
    for (const row of histRows) {
      const hVal = row?.chuva_por_estacao?.[histKey];
      if (hVal === undefined || hVal === null) continue;
      const hm = String(row.horario || '').slice(0, 5);
      if (!row.data_iso || hm.length < 5) continue;
      const rowMs = Date.parse(`${row.data_iso}T${hm}:00-03:00`);
      if (!Number.isFinite(rowMs)) continue;
      if (rowMs > startMs && rowMs <= histUpperMs) {
        total += Math.max(0, Number(hVal) || 0);
        countPoints++;
      }
    }
  }

  if (hasBuckets) {
    for (const b of buckets) {
      if (b.ms > startMs && b.ms <= endMs) {
        total += Math.max(0, b.val || 0);
        countPoints++;
      }
    }
  }

  if (countPoints === 0) {
    const maxBucketMs = hasBuckets ? buckets[buckets.length - 1].ms : -Infinity;
    const coveredByLive = hasBuckets && endMs >= minBucketMs && startMs <= maxBucketMs;
    if (!coveredByLive) return null;
  }

  return Math.round(total * 10) / 10;
}

interface WuStationCache {
  baseBuckets?: RainBucket[];
  todayIso: string;
  fullFetchMs: number;
  hourlyFetchMs: number;
  histObs: any[];
  baseChuvaHoje: number;
  baseAcc: {
    h1: number;
    h4: number;
    h6: number;
    h12: number;
    h24: number;
    h36: number;
    h48: number;
    h96: number;
  };
  inicioChuvaHoje: string | null;
  ventoMaxHoje: number | null;
  horaVentoMaxHoje: string | null;
  rajadaMaxHoje: number | null;
  horaRajadaMaxHoje: string | null;
  ventoMax24h: number | null;
  rajadaMax24h: number | null;
  tempMaxHoje: number | null;
  horaTempMaxHoje: string | null;
  tempMinHoje: number | null;
  horaTempMinHoje: string | null;
  tempMediaHoje: number | null;
  sensacaoMaxHoje: number | null;
  horaSensacaoMaxHoje: string | null;
  sensacaoMinHoje: number | null;
  horaSensacaoMinHoje: string | null;
  tempMax24h: number | null;
  horaTempMax24h: string | null;
  tempMin24h: number | null;
  horaTempMin24h: string | null;
  sensacaoMax24h: number | null;
  horaSensacaoMax24h: string | null;
  sensacaoMin24h: number | null;
  horaSensacaoMin24h: string | null;
  tempCurvaHoje: StationTempCurvePoint[];
  tempUltimos7d: StationDailyTempExtreme[];
  icMaxHoje: number | null;
  horaIcMaxHoje: string | null;
  tempPicoIcHoje: number | null;
  urPicoIcHoje: number | null;
  last5mMs: number;
  wAvg5m: number;
  wHi5m: number;
  gHi5m: number;
  lastNonZeroWind: number;
  lastNonZeroGust: number;
  lastNonZeroMs: number;
  windTodaySamples: WindSampleRaw[];
}

function validTempC(val: unknown): number | null {
  const n = round1(val);
  if (n === null || n < 5.0 || n > 55.0) return null;
  return n;
}

function validSensC(val: unknown): number | null {
  const n = round1(val);
  if (n === null || n < 5.0 || n > 65.0) return null;
  return n;
}

function extractBucketSensHiLo(mr: any, tHi: number | null, tLo: number | null, urPair: number | null) {
  let sHi = validSensC(
    tHi !== null && tHi <= 15.0 && mr?.windchillHigh !== undefined && mr?.windchillHigh !== null
      ? mr.windchillHigh
      : mr?.heatindexHigh ?? mr?.heatindexAvg ?? mr?.heatIndex
  );
  if (sHi === null && tHi !== null) {
    sHi = validSensC(tHi >= 20.0 && urPair !== null ? computeRothfuszHeatIndexC(tHi, urPair) : tHi);
  }
  let sLo = validSensC(
    tLo !== null && tLo <= 15.0 && mr?.windchillLow !== undefined && mr?.windchillLow !== null
      ? mr.windchillLow
      : mr?.heatindexLow ?? mr?.heatindexAvg ?? mr?.heatIndex
  );
  if (sLo === null && tLo !== null) {
    sLo = validSensC(tLo >= 20.0 && urPair !== null ? computeRothfuszHeatIndexC(tLo, urPair) : tLo);
  }
  return { sHi, sLo };
}

function buildTemp24hAnd7dFromHist(
  sortedHist: any[],
  todayIso: string,
  refMs: number,
  todayMax: number | null,
  horaTodayMax: string | null,
  todayMin: number | null,
  horaTodayMin: string | null,
  todaySensMax: number | null = null,
  horaTodaySensMax: string | null = null,
  todaySensMin: number | null = null,
  horaTodaySensMin: string | null = null
) {
  let tempMax24h: number | null = todayMax;
  let horaTempMax24h: string | null = horaTodayMax;
  let tempMin24h: number | null = todayMin;
  let horaTempMin24h: string | null = horaTodayMin;
  let sensacaoMax24h: number | null = todaySensMax;
  let horaSensacaoMax24h: string | null = horaTodaySensMax;
  let sensacaoMin24h: number | null = todaySensMin;
  let horaSensacaoMin24h: string | null = horaTodaySensMin;
  const byDay: Record<
    string,
    {
      max: number | null;
      hMax: string | null;
      min: number | null;
      hMin: string | null;
      sMax: number | null;
      hSMax: string | null;
      sMin: number | null;
      hSMin: string | null;
    }
  > = {};

  const cutoff24 = refMs - 24 * 3600 * 1000;
  for (const h of sortedHist) {
    const tStr = String(h?.obsTimeLocal || '');
    const tMs = parseWuObsMs(h);
    const hm = h?.metric || {};
    const tHi = validTempC(hm.tempHigh ?? hm.tempAvg ?? hm.temp);
    const tLo = validTempC(hm.tempLow ?? hm.tempAvg ?? hm.temp);
    const urRaw = h?.humidityAvg ?? h?.humidity;
    const urNum = urRaw !== undefined && urRaw !== null && Number.isFinite(Number(urRaw)) ? Math.round(Number(urRaw)) : null;
    const { sHi, sLo } = extractBucketSensHiLo(hm, tHi, tLo, urNum);

    if (tStr.length >= 16) {
      const dStr = tStr.slice(0, 10);
      const hhmm = tStr.slice(11, 16);
      const lbl24 = dStr === todayIso ? hhmm : `${dStr.slice(8, 10)}/${dStr.slice(5, 7)} ${hhmm}`;

      if (Number.isFinite(tMs) && tMs >= cutoff24) {
        if (tHi !== null && (tempMax24h === null || tHi > tempMax24h)) {
          tempMax24h = tHi;
          horaTempMax24h = lbl24;
        }
        if (tLo !== null && (tempMin24h === null || tLo < tempMin24h)) {
          tempMin24h = tLo;
          horaTempMin24h = lbl24;
        }
        if (sHi !== null && (sensacaoMax24h === null || sHi > sensacaoMax24h)) {
          sensacaoMax24h = sHi;
          horaSensacaoMax24h = lbl24;
        }
        if (sLo !== null && (sensacaoMin24h === null || sLo < sensacaoMin24h)) {
          sensacaoMin24h = sLo;
          horaSensacaoMin24h = lbl24;
        }
      }

      const rec = (byDay[dStr] = byDay[dStr] || {
        max: null,
        hMax: null,
        min: null,
        hMin: null,
        sMax: null,
        hSMax: null,
        sMin: null,
        hSMin: null,
      });
      if (tHi !== null && (rec.max === null || tHi > rec.max)) {
        rec.max = tHi;
        rec.hMax = hhmm;
      }
      if (tLo !== null && (rec.min === null || tLo < rec.min)) {
        rec.min = tLo;
        rec.hMin = hhmm;
      }
      if (sHi !== null && (rec.sMax === null || sHi > rec.sMax)) {
        rec.sMax = sHi;
        rec.hSMax = hhmm;
      }
      if (sLo !== null && (rec.sMin === null || sLo < rec.sMin)) {
        rec.sMin = sLo;
        rec.hSMin = hhmm;
      }
    }
  }

  if (todayMax !== null || todayMin !== null) {
    const recToday = (byDay[todayIso] = byDay[todayIso] || {
      max: null,
      hMax: null,
      min: null,
      hMin: null,
      sMax: null,
      hSMax: null,
      sMin: null,
      hSMin: null,
    });
    if (todayMax !== null) {
      recToday.max = todayMax;
      recToday.hMax = horaTodayMax || recToday.hMax || '--:--';
    }
    if (todayMin !== null) {
      recToday.min = todayMin;
      recToday.hMin = horaTodayMin || recToday.hMin || '--:--';
    }
    if (todaySensMax !== null) {
      recToday.sMax = todaySensMax;
      recToday.hSMax = horaTodaySensMax || recToday.hSMax || '--:--';
    }
    if (todaySensMin !== null) {
      recToday.sMin = todaySensMin;
      recToday.hSMin = horaTodaySensMin || recToday.hSMin || '--:--';
    }
  }

  const tempUltimos7d: StationDailyTempExtreme[] = Object.keys(byDay)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 7)
    .map((dIso) => {
      const r = byDay[dIso];
      if (r.max === null || r.min === null) return null;
      return {
        data_iso: dIso,
        data_br: `${dIso.slice(8, 10)}/${dIso.slice(5, 7)}`,
        temp_max: r.max,
        hora_max: r.hMax || '--:--',
        temp_min: r.min,
        hora_min: r.hMin || '--:--',
        sensacao_max: r.sMax,
        hora_sens_max: r.hSMax || '--:--',
        sensacao_min: r.sMin,
        hora_sens_min: r.hSMin || '--:--',
      };
    })
    .filter((x): x is StationDailyTempExtreme => x !== null);

  return {
    tempMax24h,
    horaTempMax24h,
    tempMin24h,
    horaTempMin24h,
    sensacaoMax24h,
    horaSensacaoMax24h,
    sensacaoMin24h,
    horaSensacaoMin24h,
    tempUltimos7d,
  };
}

const wuCache: Record<string, WuStationCache> = {};

const RAW_REPO_BASE = 'https://raw.githubusercontent.com/deborapessanha94-netizen/tempo-rio-das-ostras/main';
let jundiaCache: JundiaCacheEntry = { fetchedAtMs: 0, station: null };

function formatMsToBrClock(ms: number): string {
  const b = getBrtParts(ms);
  const [y, m, d] = b.dateIso.split('-');
  return `${d}/${m}/${y} ${b.hhmm}`;
}

function normalizeNivelMeters(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const cleaned = String(raw).replace(/m/gi, '').replace(',', '.').trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  const meters = num > 10 ? Math.round((num / 100) * 100) / 100 : Math.round(num * 100) / 100;
  return meters >= 0.05 && meters <= 6.5 ? meters : null;
}

function classifyJundiaStatus(nivelM: number, deltaM = 0) {
  const status_rio =
    nivelM >= 2.84 ? 'ALERTA MÁXIMO' : nivelM >= 2.27 ? 'ALERTA' : nivelM >= 1.99 ? 'ATENÇÃO' : 'VIGILÂNCIA';
  const alerta_maximo_pct = Math.min(100, Math.max(1, Math.round((nivelM / 2.84) * 100)));
  const tendencia_rio = deltaM >= 0.04 ? 'Elevação' : deltaM <= -0.04 ? 'Vazante' : 'Estável';
  return { status_rio, alerta_maximo_pct, tendencia_rio };
}

function resolve10dPointMs(pt: any, nowMs: number, isRawComBr = false): number {
  const dtStr = String(pt?.datetime_brt || '').trim();
  let ms = parseBrtMs(dtStr);
  const dataiStr = String(pt?.datai || '').trim();
  if ((isRawComBr || !Number.isFinite(ms)) && /^\d{12}$/.test(dataiStr)) {
    const isoDatai = `${dataiStr.slice(0, 4)}-${dataiStr.slice(4, 6)}-${dataiStr.slice(6, 8)}T${dataiStr.slice(8, 10)}:${dataiStr.slice(10, 12)}:00-03:00`;
    const dataiMs = Date.parse(isoDatai);
    // Corrige eventual bug de -3h somente quando vindo diretamente do espelho /stations/2241036/10d
    if (Number.isFinite(dataiMs) && dataiMs <= nowMs + 15 * 60 * 1000 && (!Number.isFinite(ms) || dataiMs - ms >= 2 * 3600 * 1000)) {
      ms = dataiMs;
    }
  }
  return ms;
}

async function fetchJundiaLiveSnapshot(
  baseRioJundia: RioJundiaData | undefined,
  options: { forceRefresh: boolean }
): Promise<RioJundiaData | null> {
  const nowMs = Date.now();
  if (!options.forceRefresh && jundiaCache.station && nowMs - jundiaCache.fetchedAtMs < 60_000) {
    return jundiaCache.station;
  }

  const ts = nowMs;
  const pickNewestJson = async <T,>(relPath: string, getMs: (d: T) => number): Promise<T | null> => {
    const [rawRes, localRes] = await Promise.all([
      fetchJsonSafeTimeout<T>(`${RAW_REPO_BASE}/${relPath}?t=${ts}`, 5500),
      fetchJsonSafeTimeout<T>(`./${relPath}?t=${ts}`, 4000),
    ]);
    if (rawRes.kind === 'ok' && localRes.kind === 'ok') {
      return getMs(rawRes.data) >= getMs(localRes.data) ? rawRes.data : localRes.data;
    }
    if (rawRes.kind === 'ok') return rawRes.data;
    if (localRes.kind === 'ok') return localRes.data;
    return null;
  };

  const get10dFreshMs = (d: { dados?: any[]; atualizado_em?: string } | null): number => {
    if (!d) return 0;
    const updMs = d.atualizado_em ? Date.parse(d.atualizado_em) : NaN;
    const arr = Array.isArray(d.dados) ? d.dados : [];
    const lastDt = arr.length > 0 ? parseBrtMs(arr[arr.length - 1]?.datetime_brt) : NaN;
    return Math.max(Number.isFinite(updMs) ? updMs : 0, Number.isFinite(lastDt) ? lastDt : 0);
  };

  const combr10dPromise = fetchJsonSafeTimeout<{ dados?: any[] }>(
    `https://alertadecheias.com.br/stations/2241036/10d?t=${ts}`,
    3200
  );
  const combrFullPromise = fetchJsonSafeTimeout<any>(
    `https://alertadecheias.com.br/stations/2241036/full?t=${ts}`,
    2800
  );

  const [accJson, cheiasJson, macaeJson, tenDJson, combr10dRes, combrFullRes] = await Promise.all([
    pickNewestJson<AcumuladosDataset>('data/acumulados_estacoes.json', (d) =>
      Math.max(parseBrtMs(d?.estacao_rio_jundia?.ultima_leitura) || 0, parseBrtMs(d?.atualizacao) || 0)
    ),
    pickNewestJson<any[]>('data/inea_cheias.json', (arr) => {
      const jr = Array.isArray(arr)
        ? arr.find((s) => s?.eh_rio_das_ostras || /jundi/i.test(String(s?.nome_estacao || s?.curso_dagua || '')))
        : null;
      return parseBrtMs(jr?.ultima_leitura) || 0;
    }),
    pickNewestJson<any>('data/inea_macae_ostras.json', (d) =>
      Math.max(
        parseBrtMs(d?.estacoes_rio_das_ostras?.[0]?.leitura) || 0,
        parseBrtMs(d?.atualizacao) || 0
      )
    ),
    pickNewestJson<{ dados?: any[]; tz?: string; fonte?: string; atualizado_em?: string }>(
      'data/inea_jundia_10d.json',
      get10dFreshMs
    ),
    combr10dPromise,
    combrFullPromise,
  ]);

  let histRecent = baseRioJundia?.historico_recente || accJson?.estacao_rio_jundia?.historico_recente || [];
  let hist10dCand: {
    ms: number;
    nivelM: number;
    deltaM: number;
    leitura: string;
    c1h?: number;
    c4h?: number;
    c24h?: number;
    c96h?: number;
    c30d?: number;
  } | null = null;

  const parse10dSeries = (dadosArr: any[] | undefined, isRawComBr: boolean) => {
    if (!Array.isArray(dadosArr) || dadosArr.length === 0) return [];
    return dadosArr
      .map((pt) => {
        const ms = resolve10dPointMs(pt, nowMs, isRawComBr);
        const nv = normalizeNivelMeters(pt?.nivel);
        if (!Number.isFinite(ms) || nv === null) return null;
        const b = getBrtParts(ms);
        return {
          ...pt,
          _ms: ms,
          datetime_brt: `${b.dateIso}T${b.hhmm}:00-03:00`,
          nivel: nv,
        };
      })
      .filter((x): x is any => x !== null)
      .sort((a, b) => a._ms - b._ms);
  };

  const repoHist = parse10dSeries(tenDJson?.dados, false);
  const liveCombrHist = combr10dRes.kind === 'ok' ? parse10dSeries(combr10dRes.data?.dados, true) : [];
  const repoLastMs = repoHist.length > 0 ? repoHist[repoHist.length - 1]._ms : 0;
  const combrLastMs = liveCombrHist.length > 0 ? liveCombrHist[liveCombrHist.length - 1]._ms : 0;
  const normalizedHist = combrLastMs > repoLastMs ? liveCombrHist : repoHist;

  if (normalizedHist.length > 0) {
    stationRainBuckets['INEA 2241036'] = normalizedHist.map((pt) => ({
      ms: pt._ms,
      val: Math.max(0, Number(pt.chuva_15min ?? pt.chuva ?? 0) || 0),
    }));
    histRecent = normalizedHist.slice(-960).map(({ _ms, ...rest }) => rest);
    const lastPt = normalizedHist[normalizedHist.length - 1];
    const prevPt = normalizedHist[Math.max(0, normalizedHist.length - 4)];
    hist10dCand = {
      ms: lastPt._ms,
      nivelM: lastPt.nivel,
      deltaM: lastPt.nivel - prevPt.nivel,
      leitura: formatMsToBrClock(lastPt._ms),
      c1h: round1(lastPt.chuva_1h) ?? undefined,
      c4h: round1(lastPt.chuva_4h) ?? undefined,
      c24h: round1(lastPt.chuva_24h) ?? undefined,
      c96h: round1(lastPt.chuva_96h) ?? undefined,
      c30d: round1(lastPt.chuva_30d) ?? undefined,
    };
  }

  if (combrFullRes.kind === 'ok' && combrFullRes.data?.NIVEL_UTIMO !== undefined) {
    const fd = combrFullRes.data;
    const nvFull = normalizeNivelMeters(fd.NIVEL_UTIMO);
    const nv45 = normalizeNivelMeters(fd.NIVEL_45) ?? nvFull;
    let msFull = parseBrtMs(String(fd.DATA || '').replace(/^(\d{2})-(\d{2})-(\d{4})/, '$1/$2/$3'));
    const delayMin = Number(fd.delay_min || 0);
    if (Number.isFinite(msFull) && delayMin >= 170 && msFull + 3 * 3600 * 1000 <= nowMs + 15 * 60 * 1000) {
      msFull += 3 * 3600 * 1000;
    }
    if (nvFull !== null && Number.isFinite(msFull) && (!hist10dCand || msFull > hist10dCand.ms)) {
      hist10dCand = {
        ms: msFull,
        nivelM: nvFull,
        deltaM: nv45 !== null ? nvFull - nv45 : 0,
        leitura: formatMsToBrClock(msFull),
        c1h: round1(fd.CHUVA_1H) ?? undefined,
        c4h: round1(fd.CHUVA_4H) ?? undefined,
        c24h: round1(fd.CHUVA_24H) ?? undefined,
        c96h: round1(fd.CHUVA_96H) ?? undefined,
        c30d: round1(fd.CHUVA_30D) ?? undefined,
      };
    }
  }

  interface Cand {
    ms: number;
    nivelM: number;
    deltaM: number;
    leitura: string;
    tendencia?: string;
    c1h?: number | null;
    c4h?: number | null;
    c24h?: number | null;
    c96h?: number | null;
    c30d?: number | null;
  }
  const cands: Cand[] = [];

  const pushRioObj = (obj: any) => {
    if (!obj) return;
    const ms = parseBrtMs(obj.ultima_leitura);
    const nv = normalizeNivelMeters(obj.nivel_rio);
    if (Number.isFinite(ms) && nv !== null) {
      cands.push({
        ms,
        nivelM: nv,
        deltaM: 0,
        leitura: obj.ultima_leitura,
        tendencia: obj.tendencia_rio,
        c1h: round1(obj.chuva_pluvio_1h ?? obj.chuva_1h),
        c4h: round1(obj.chuva_pluvio_4h ?? obj.chuva_4h),
        c24h: round1(obj.chuva_pluvio_24h ?? obj.chuva_24h),
        c96h: round1(obj.chuva_pluvio_96h ?? obj.chuva_96h),
        c30d: round1(obj.chuva_pluvio_30d),
      });
    }
  };
  pushRioObj(baseRioJundia);
  pushRioObj(accJson?.estacao_rio_jundia);

  if (Array.isArray(cheiasJson)) {
    const jr = cheiasJson.find(
      (s) => s?.eh_rio_das_ostras || /jundi/i.test(String(s?.nome_estacao || s?.curso_dagua || ''))
    );
    const ms = parseBrtMs(jr?.ultima_leitura);
    const nv = normalizeNivelMeters(jr?.nivel_rio);
    if (jr && Number.isFinite(ms) && nv !== null) {
      cands.push({
        ms,
        nivelM: nv,
        deltaM: 0,
        leitura: jr.ultima_leitura,
        tendencia: jr.tendencia,
        c1h: round1(jr.chuva_1h),
        c4h: round1(jr.chuva_4h),
        c24h: round1(jr.chuva_24h),
        c96h: round1(jr.chuva_96h),
        c30d: round1(jr.chuva_30d),
      });
    }
  }

  const moRow = macaeJson?.estacoes_rio_das_ostras?.[0];
  if (moRow) {
    const ms = parseBrtMs(moRow.leitura);
    const nv = normalizeNivelMeters(moRow.nivel_atual_m);
    if (Number.isFinite(ms) && nv !== null) {
      cands.push({
        ms,
        nivelM: nv,
        deltaM: 0,
        leitura: moRow.leitura,
        tendencia: moRow.tendencia,
        c24h: round1(moRow.chuva_24h_mm),
      });
    }
  }

  if (hist10dCand) {
    cands.push(hist10dCand);
  }

  if (cands.length === 0) return baseRioJundia || null;
  cands.sort((a, b) => b.ms - a.ms);
  const best = cands[0];
  const withRain = cands.find((c) => (c.c24h ?? 0) > 0) || best;
  const cls = classifyJundiaStatus(best.nivelM, best.deltaM);
  const tendenciaFinal = best.tendencia || cls.tendencia_rio;

  const jTodayIso = getBrtParts(nowMs).dateIso;
  const jTodayPts = normalizedHist.filter((pt) => getBrtParts(pt._ms).dateIso === jTodayIso);
  let jChuvaHoje = baseRioJundia?.chuva_hoje ?? accJson?.estacao_rio_jundia?.chuva_hoje ?? null;
  let jInicioHoje = baseRioJundia?.inicio_chuva_hoje ?? accJson?.estacao_rio_jundia?.inicio_chuva_hoje ?? null;
  if (jTodayPts.length > 0) {
    const sumToday = Math.round(
      jTodayPts.reduce((acc, p) => acc + Math.max(0, Number(p.chuva_15min ?? p.chuva ?? 0) || 0), 0) * 10
    ) / 10;
    const firstRain = jTodayPts.find((p) => Number(p.chuva_15min ?? p.chuva ?? 0) > 0);
    if (sumToday > (jChuvaHoje ?? 0) || jChuvaHoje === null) {
      jChuvaHoje = sumToday;
    }
    if (!jInicioHoje && firstRain) {
      jInicioHoje = getBrtParts(firstRain._ms).hhmm;
    }
  }

  const updated: RioJundiaData = {
    ...(baseRioJundia || accJson?.estacao_rio_jundia || ({} as RioJundiaData)),
    codigo: baseRioJundia?.codigo || accJson?.estacao_rio_jundia?.codigo || 'INEA 2241036',
    nome: baseRioJundia?.nome || accJson?.estacao_rio_jundia?.nome || 'INEA Rio Jundiá (Cantagalo / Rio das Ostras) - 2241036',
    nome_curto: baseRioJundia?.nome_curto || accJson?.estacao_rio_jundia?.nome_curto || 'Rio Jundiá (Cantagalo)',
    rede: 'INEA Alerta de Cheias',
    categoria: 'inea',
    url: 'https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html',
    url_portal: 'https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php',
    nivel_rio: `${best.nivelM.toFixed(2)} m`,
    cota_normal: baseRioJundia?.cota_normal || '1.50 m',
    cota_atencao: baseRioJundia?.cota_atencao || '1.99 m',
    cota_alerta: baseRioJundia?.cota_alerta || '2.27 m',
    cota_transbordo: baseRioJundia?.cota_transbordo || '2.84 m',
    alerta_maximo_pct: cls.alerta_maximo_pct,
    status_rio: cls.status_rio,
    tendencia_rio: tendenciaFinal,
    ultima_leitura: best.leitura,
    online: nowMs - best.ms <= 12 * 3600 * 1000,
    chuva_pluvio_1h: best.c1h ?? withRain.c1h ?? baseRioJundia?.chuva_pluvio_1h ?? 0,
    chuva_pluvio_4h: best.c4h ?? withRain.c4h ?? baseRioJundia?.chuva_pluvio_4h ?? 0,
    chuva_pluvio_24h: best.c24h ?? withRain.c24h ?? baseRioJundia?.chuva_pluvio_24h ?? 0,
    chuva_pluvio_96h: best.c96h ?? withRain.c96h ?? baseRioJundia?.chuva_pluvio_96h ?? 0,
    chuva_pluvio_30d: best.c30d ?? withRain.c30d ?? baseRioJundia?.chuva_pluvio_30d ?? 0,
    chuva_hoje: jChuvaHoje,
    inicio_chuva_hoje: jInicioHoje,
    historico_recente: histRecent,
  };

  jundiaCache = { fetchedAtMs: nowMs, station: updated };
  return updated;
}

interface JundiaCacheEntry {
  fetchedAtMs: number;
  station: RioJundiaData | null;
}

interface CemadenCacheEntry {
  fetchedAtMs: number;
  patch: Partial<EstacaoPluvio>;
}

const cemadenCache: Record<string, CemadenCacheEntry> = {};

async function fetchWuEndpointWithKeyFallback<T>(buildUrl: (key: string) => string, timeoutMs: number): Promise<FetchOutcome<T>> {
  const firstKey = KNOWN_WU_KEYS[activeWuKeyIndex];
  const res = await fetchJsonSafeTimeout<T>(buildUrl(firstKey), timeoutMs);
  if (res.kind === 'auth_error' && KNOWN_WU_KEYS.length > 1) {
    const nextIdx = (activeWuKeyIndex + 1) % KNOWN_WU_KEYS.length;
    activeWuKeyIndex = nextIdx;
    return fetchJsonSafeTimeout<T>(buildUrl(KNOWN_WU_KEYS[nextIdx]), timeoutMs);
  }
  return res;
}

async function fetchWuStationLive(
  pid: string,
  options: { quickOnly: boolean; forceFullHistory: boolean }
): Promise<Partial<EstacaoPluvio> | null> {
  const nowMs = Date.now();
  const todayIso = getBrtParts(nowMs).dateIso;
  const prev = wuCache[pid];

  const canUseQuickWindow = Boolean(
    options.quickOnly &&
      !options.forceFullHistory &&
      prev &&
      prev.todayIso === todayIso &&
      prev.fullFetchMs > 0 &&
      nowMs - prev.fullFetchMs < 115_000
  );

  const canReuseHourly = Boolean(
    !options.forceFullHistory &&
      prev &&
      prev.todayIso === todayIso &&
      prev.hourlyFetchMs > 0 &&
      nowMs - prev.hourlyFetchMs < 10 * 60 * 1000
  );

  const base = 'https://api.weather.com/v2/pws/observations';
  const makeUrl = (path: string) => (key: string) =>
    `${base}/${path}?stationId=${pid}&format=json&units=m&numericPrecision=decimal&apiKey=${key}`;

  let currRes: FetchOutcome<{ observations?: any[] }>;
  let dayRes: FetchOutcome<{ observations?: any[] }> = { kind: 'error' };
  let histRes: FetchOutcome<{ observations?: any[] }> = { kind: 'error' };

  if (canUseQuickWindow) {
    currRes = await fetchWuEndpointWithKeyFallback(makeUrl('current'), 5500);
  } else if (canReuseHourly) {
    [currRes, dayRes] = await Promise.all([
      fetchWuEndpointWithKeyFallback(makeUrl('current'), 6500),
      fetchWuEndpointWithKeyFallback(makeUrl('all/1day'), 8500),
    ]);
    histRes = { kind: 'ok', data: { observations: prev.histObs } };
  } else {
    [currRes, dayRes, histRes] = await Promise.all([
      fetchWuEndpointWithKeyFallback(makeUrl('current'), 6500),
      fetchWuEndpointWithKeyFallback(makeUrl('all/1day'), 8500),
      fetchWuEndpointWithKeyFallback(makeUrl('hourly/7day'), 8500),
    ]);
  }

  // If every single network call failed (e.g. client offline/timeout), do not overwrite base snapshot
  if (
    currRes.kind === 'error' &&
    (canUseQuickWindow || (dayRes.kind === 'error' && histRes.kind === 'error'))
  ) {
    return null;
  }

  const dayObs: any[] = dayRes.kind === 'ok' && Array.isArray(dayRes.data?.observations) ? dayRes.data.observations : [];
  const histObs: any[] =
    histRes.kind === 'ok' && Array.isArray(histRes.data?.observations)
      ? histRes.data.observations
      : canReuseHourly && prev
        ? prev.histObs
        : [];

  const currObs = currRes.kind === 'ok' ? currRes.data?.observations?.[0] ?? null : null;
  let obs = currObs;

  if (!obs && dayObs.length > 0) {
    const todayDayRecs = dayObs
      .filter((o) => String(o?.obsTimeLocal || '').startsWith(todayIso))
      .sort((a, b) => String(a?.obsTimeLocal || '').localeCompare(String(b?.obsTimeLocal || '')));
    if (todayDayRecs.length > 0) {
      obs = todayDayRecs[todayDayRecs.length - 1];
    }
  }

  const obsMs = obs ? parseWuObsMs(obs) : NaN;
  const obsLocal: string = obs?.obsTimeLocal || (Number.isFinite(obsMs) ? getBrtParts(obsMs).full : '');
  const isRecent = obs ? (Number.isFinite(obsMs) ? nowMs - obsMs <= 6 * 3600 * 1000 : true) : false;

  // Offline / stale > 6h: clear instant sensors, still compute multi-day history if available
  if (!obs || !isRecent) {
    let c1 = 0;
    let c4 = 0;
    let c6 = 0;
    let c12 = 0;
    let c24 = 0;
    let c36 = 0;
    let c48 = 0;
    let c96 = 0;
    let ventoMax24h: number | null = null;
    let rajadaMax24h: number | null = null;
    let offTempMaxHoje: number | null = null;
    let offHoraTempMaxHoje: string | null = null;
    let offTempMinHoje: number | null = null;
    let offHoraTempMinHoje: string | null = null;
    let offSensMaxHoje: number | null = null;
    let offHoraSensMaxHoje: string | null = null;
    let offSensMinHoje: number | null = null;
    let offHoraSensMinHoje: string | null = null;
    let offTempMediaHoje: number | null = null;
    let offTempCurvaHoje: StationTempCurvePoint[] = [];

    if (dayObs.length > 0) {
      const todayRecsOff = dayObs
        .filter((o) => String(o?.obsTimeLocal || '').startsWith(todayIso))
        .sort((a, b) => String(a?.obsTimeLocal || '').localeCompare(String(b?.obsTimeLocal || '')));
      let sumOff = 0;
      let cntOff = 0;
      const hrMapOff: Record<string, { vals: number[]; hi: number | null; lo: number | null }> = {};
      for (const rec of todayRecsOff) {
        const tStr = String(rec?.obsTimeLocal || '');
        const mr = rec?.metric || {};
        const tHi = validTempC(mr.tempHigh ?? mr.tempAvg ?? mr.temp);
        const tLo = validTempC(mr.tempLow ?? mr.tempAvg ?? mr.temp);
        const tAvg = validTempC(mr.tempAvg ?? mr.temp ?? tHi);
        if (tHi !== null && (offTempMaxHoje === null || tHi > offTempMaxHoje)) {
          offTempMaxHoje = tHi;
          offHoraTempMaxHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
        if (tLo !== null && (offTempMinHoje === null || tLo < offTempMinHoje)) {
          offTempMinHoje = tLo;
          offHoraTempMinHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
        const urOffRaw = rec?.humidityAvg ?? rec?.humidity;
        const urOff = urOffRaw !== undefined && urOffRaw !== null && Number.isFinite(Number(urOffRaw)) ? Math.round(Number(urOffRaw)) : null;
        const { sHi: sHiOff, sLo: sLoOff } = extractBucketSensHiLo(mr, tHi, tLo, urOff);
        if (sHiOff !== null && (offSensMaxHoje === null || sHiOff > offSensMaxHoje)) {
          offSensMaxHoje = sHiOff;
          offHoraSensMaxHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
        if (sLoOff !== null && (offSensMinHoje === null || sLoOff < offSensMinHoje)) {
          offSensMinHoje = sLoOff;
          offHoraSensMinHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
        if (tAvg !== null) {
          sumOff += tAvg;
          cntOff++;
          if (tStr.length >= 13) {
            const hh = tStr.slice(11, 13);
            const hb = (hrMapOff[hh] = hrMapOff[hh] || { vals: [], hi: null, lo: null });
            hb.vals.push(tAvg);
            if (tHi !== null) hb.hi = hb.hi === null ? tHi : Math.max(hb.hi, tHi);
            if (tLo !== null) hb.lo = hb.lo === null ? tLo : Math.min(hb.lo, tLo);
          }
        }
      }
      if (cntOff > 0) offTempMediaHoje = round1(sumOff / cntOff);
      offTempCurvaHoje = Object.keys(hrMapOff)
        .sort()
        .map((hh) => {
          const b = hrMapOff[hh];
          const avgH = round1(b.vals.reduce((a, v) => a + v, 0) / b.vals.length, 0);
          return { hora: `${hh}:00`, temp: avgH, temp_max: b.hi ?? avgH, temp_min: b.lo ?? avgH };
        });
    }

    let sortedHistOff: any[] = [];
    if (histObs.length > 0) {
      const sortedHist = histObs
        .slice()
        .sort((a, b) => String(a?.obsTimeLocal || '').localeCompare(String(b?.obsTimeLocal || '')));
      sortedHistOff = sortedHist;
      const buckets: { ms: number; val: number }[] = [];
      let prevDay: string | null = null;
      let prevVal = 0;
      for (const h of sortedHist) {
        const tMs = parseWuObsMs(h);
        if (!Number.isFinite(tMs)) continue;
        const dayStr = String(h?.obsTimeLocal || '').slice(0, 10) || getBrtParts(tMs).dateIso;
        const tot = Math.max(0, Number(h?.metric?.precipTotal || 0));
        let inc = 0;
        if (prevDay !== dayStr) {
          inc = tot;
          prevVal = tot;
          prevDay = dayStr;
        } else {
          inc = Math.max(0, tot - prevVal);
          prevVal = Math.max(prevVal, tot);
        }
        buckets.push({ ms: tMs, val: inc });
        if (tMs >= nowMs - 24 * 3600 * 1000) {
          const wHi = round1(h?.metric?.windspeedHigh);
          const gHi = round1(h?.metric?.windgustHigh);
          if (wHi !== null && (ventoMax24h === null || wHi > ventoMax24h)) ventoMax24h = wHi;
          if (gHi !== null && (rajadaMax24h === null || gHi > rajadaMax24h)) rajadaMax24h = gHi;
        }
      }
      buckets.sort((a, b) => a.ms - b.ms);
      stationRainBuckets[pid] = buckets;
      const sumHrs = (hrs: number) => {
        const cutoff = nowMs - hrs * 3600 * 1000;
        return round1(buckets.reduce((s, b) => (b.ms > cutoff ? s + b.val : s), 0), 0);
      };
      c1 = sumHrs(1);
      c4 = Math.max(sumHrs(4), c1);
      c6 = Math.max(sumHrs(6), c4);
      c12 = Math.max(sumHrs(12), c6);
      c24 = Math.max(sumHrs(24), c12);
      c36 = Math.max(sumHrs(36), c24);
      c48 = Math.max(sumHrs(48), c36);
      c96 = Math.max(sumHrs(96), c48);
    }

    const offHistTemp = buildTemp24hAnd7dFromHist(
      sortedHistOff,
      todayIso,
      nowMs,
      offTempMaxHoje,
      offHoraTempMaxHoje,
      offTempMinHoje,
      offHoraTempMinHoje,
      offSensMaxHoje,
      offHoraSensMaxHoje,
      offSensMinHoje,
      offHoraSensMinHoje
    );

    return {
      online: false,
      ultima_leitura: obsLocal || 'Offline / Sem dados recentes',
      temp_atual: null,
      sensacao_atual: null,
      vento_atual: null,
      rajada_atual: null,
      vento_dir_graus: null,
      vento_dir_cardinal: null,
      umidade_atual: null,
      pressao_atual: null,
      uv_atual: null,
      radiacao_solar: null,
      temp_max_hoje: offTempMaxHoje,
      hora_temp_max_hoje: offHoraTempMaxHoje,
      temp_min_hoje: offTempMinHoje,
      hora_temp_min_hoje: offHoraTempMinHoje,
      temp_media_hoje: offTempMediaHoje,
      sensacao_max_hoje: offSensMaxHoje,
      hora_sensacao_max_hoje: offHoraSensMaxHoje,
      sensacao_min_hoje: offSensMinHoje,
      hora_sensacao_min_hoje: offHoraSensMinHoje,
      temp_max_24h: offHistTemp.tempMax24h,
      hora_temp_max_24h: offHistTemp.horaTempMax24h,
      temp_min_24h: offHistTemp.tempMin24h,
      hora_temp_min_24h: offHistTemp.horaTempMin24h,
      sensacao_max_24h: offHistTemp.sensacaoMax24h,
      hora_sensacao_max_24h: offHistTemp.horaSensacaoMax24h,
      sensacao_min_24h: offHistTemp.sensacaoMin24h,
      hora_sensacao_min_24h: offHistTemp.horaSensacaoMin24h,
      temp_curva_hoje: offTempCurvaHoje,
      temp_ultimos_7d: offHistTemp.tempUltimos7d,
      ic_max_hoje: null,
      hora_ic_max_hoje: null,
      temp_pico_ic_hoje: null,
      ur_pico_ic_hoje: null,
      vento_max_hoje: null,
      hora_vento_max_hoje: null,
      rajada_max_hoje: null,
      hora_rajada_max_hoje: null,
      vento_max_24h: ventoMax24h,
      rajada_max_24h: rajadaMax24h,
      chuva_hoje: 0,
      chuva_taxa_atual: 0,
      inicio_chuva_hoje: null,
      chuva_1h: c1,
      chuva_4h: c4,
      chuva_6h: c6,
      chuva_12h: c12,
      chuva_24h: c24,
      chuva_36h: c36,
      chuva_48h: c48,
      chuva_96h: c96,
    };
  }

  // Online reading
  const m = obs.metric || {};
  const tFallbackAvg = currObs ? m.temp : m.tempAvg ?? m.temp;
  const tempAtual = round1(tFallbackAvg);
  const heatRaw = currObs ? m.heatIndex : m.heatindexAvg ?? m.heatIndex;
  const chillRaw = currObs ? m.windChill : m.windchillAvg ?? m.windChill;
  const heatIdx = round1(heatRaw);
  const windChill = round1(chillRaw);

  let sensacaoAtual: number | null = null;
  if (heatIdx !== null && (tempAtual === null || tempAtual >= 20.0)) {
    sensacaoAtual = heatIdx;
  } else if (windChill !== null && (tempAtual === null || tempAtual <= 15.0)) {
    sensacaoAtual = windChill;
  } else if (heatIdx !== null) {
    sensacaoAtual = heatIdx;
  } else if (tempAtual !== null) {
    const humFb = obs.humidity ?? obs.humidityAvg;
    sensacaoAtual =
      tempAtual >= 20.0 && humFb !== undefined && humFb !== null && Number.isFinite(Number(humFb))
        ? computeRothfuszHeatIndexC(tempAtual, Number(humFb))
        : tempAtual;
  }

  const rawWind = round1(currObs ? m.windSpeed : m.windspeedAvg ?? m.windSpeed, 0);
  const rawGust = round1(
    currObs ? m.windGust ?? m.windSpeed : m.windgustHigh ?? m.windGust ?? m.windSpeed,
    rawWind
  );
  const dirRaw = obs.winddir ?? obs.winddirAvg;
  const ventoDirGraus = dirRaw !== undefined && dirRaw !== null && Number.isFinite(Number(dirRaw))
    ? Math.round(Number(dirRaw))
    : null;
  const ventoDirCardinal = degToCardinalPt(ventoDirGraus);

  let chuvaHoje = obsLocal.startsWith(todayIso) ? round1(m.precipTotal, 0) : 0;
  const chuvaTaxaAtual = round1(m.precipRate, 0);

  let lastNonZeroWind = prev?.lastNonZeroWind ?? 0;
  let lastNonZeroGust = prev?.lastNonZeroGust ?? 0;
  let lastNonZeroMs = prev?.lastNonZeroMs ?? 0;
  let windTodaySamples: WindSampleRaw[] = canUseQuickWindow && Array.isArray(prev?.windTodaySamples)
    ? [...prev!.windTodaySamples]
    : [];
  if (rawWind > 0) {
    lastNonZeroWind = rawWind;
    lastNonZeroGust = Math.max(rawGust, rawWind);
    lastNonZeroMs = nowMs;
  } else if (rawGust > 0) {
    lastNonZeroGust = rawGust;
    lastNonZeroMs = nowMs;
  }

  let inicioChuvaHoje: string | null = canUseQuickWindow ? prev.inicioChuvaHoje : null;
  let tempMaxHoje: number | null = canUseQuickWindow ? prev.tempMaxHoje : null;
  let horaTempMaxHoje: string | null = canUseQuickWindow ? prev.horaTempMaxHoje : null;
  let tempMinHoje: number | null = canUseQuickWindow ? prev.tempMinHoje : null;
  let horaTempMinHoje: string | null = canUseQuickWindow ? prev.horaTempMinHoje : null;
  let tempMediaHoje: number | null = canUseQuickWindow ? prev.tempMediaHoje : null;
  let sensacaoMaxHoje: number | null = canUseQuickWindow ? prev.sensacaoMaxHoje : null;
  let horaSensacaoMaxHoje: string | null = canUseQuickWindow ? prev.horaSensacaoMaxHoje : null;
  let sensacaoMinHoje: number | null = canUseQuickWindow ? prev.sensacaoMinHoje : null;
  let horaSensacaoMinHoje: string | null = canUseQuickWindow ? prev.horaSensacaoMinHoje : null;
  let tempMax24h: number | null = canUseQuickWindow ? prev.tempMax24h : null;
  let horaTempMax24h: string | null = canUseQuickWindow ? prev.horaTempMax24h : null;
  let tempMin24h: number | null = canUseQuickWindow ? prev.tempMin24h : null;
  let horaTempMin24h: string | null = canUseQuickWindow ? prev.horaTempMin24h : null;
  let sensacaoMax24h: number | null = canUseQuickWindow ? prev.sensacaoMax24h : null;
  let horaSensacaoMax24h: string | null = canUseQuickWindow ? prev.horaSensacaoMax24h : null;
  let sensacaoMin24h: number | null = canUseQuickWindow ? prev.sensacaoMin24h : null;
  let horaSensacaoMin24h: string | null = canUseQuickWindow ? prev.horaSensacaoMin24h : null;
  let tempCurvaHoje: StationTempCurvePoint[] = canUseQuickWindow && Array.isArray(prev?.tempCurvaHoje) ? [...prev.tempCurvaHoje] : [];
  let tempUltimos7d: StationDailyTempExtreme[] = canUseQuickWindow && Array.isArray(prev?.tempUltimos7d) ? [...prev.tempUltimos7d] : [];
  let icMaxHoje: number | null = canUseQuickWindow ? prev.icMaxHoje : null;
  let horaIcMaxHoje: string | null = canUseQuickWindow ? prev.horaIcMaxHoje : null;
  let tempPicoIcHoje: number | null = canUseQuickWindow ? prev.tempPicoIcHoje : null;
  let urPicoIcHoje: number | null = canUseQuickWindow ? prev.urPicoIcHoje : null;
  let ventoMaxHoje: number | null = canUseQuickWindow ? prev.ventoMaxHoje : null;
  let horaVentoMaxHoje: string | null = canUseQuickWindow ? prev.horaVentoMaxHoje : null;
  let rajadaMaxHoje: number | null = canUseQuickWindow ? prev.rajadaMaxHoje : null;
  let horaRajadaMaxHoje: string | null = canUseQuickWindow ? prev.horaRajadaMaxHoje : null;
  let last5mMs: number = canUseQuickWindow ? prev.last5mMs : NaN;
  let wAvg5m = canUseQuickWindow ? prev.wAvg5m : 0;
  let wHi5m = canUseQuickWindow ? prev.wHi5m : 0;
  let gHi5m = canUseQuickWindow ? prev.gHi5m : 0;
  let ventoMax24h: number | null = ventoMaxHoje;
  let rajadaMax24h: number | null = rajadaMaxHoje;

  let baseAcc = {
    h1: chuvaTaxaAtual,
    h4: chuvaHoje,
    h6: chuvaHoje,
    h12: chuvaHoje,
    h24: chuvaHoje,
    h36: chuvaHoje,
    h48: chuvaHoje,
    h96: chuvaHoje,
  };
  let baseChuvaHoje = chuvaHoje;

  let chuva1h = baseAcc.h1;
  let chuva4h = baseAcc.h4;
  let chuva6h = baseAcc.h6;
  let chuva12h = baseAcc.h12;
  let chuva24h = baseAcc.h24;
  let chuva36h = baseAcc.h36;
  let chuva48h = baseAcc.h48;
  let chuva96h = baseAcc.h96;

  if (canUseQuickWindow && prev) {
    // Delta uses immutable baseChuvaHoje and baseAcc recorded on the last full sync (zero double-counting)
    const deltaRain = Math.max(0, chuvaHoje - prev.baseChuvaHoje);
    baseChuvaHoje = prev.baseChuvaHoje;
    baseAcc = prev.baseAcc;

    if (!inicioChuvaHoje && chuvaHoje > 0 && obsLocal.length >= 16) {
      inicioChuvaHoje = obsLocal.slice(11, 16);
    }

    if (Array.isArray(prev.baseBuckets) && prev.baseBuckets.length > 0) {
      const tailMs = Number.isFinite(obsMs) ? obsMs : nowMs;
      const mergedBuckets = deltaRain > 0 ? [...prev.baseBuckets, { ms: tailMs, val: deltaRain }] : prev.baseBuckets;
      stationRainBuckets[pid] = mergedBuckets;
      const refNowMs = Math.max(tailMs, nowMs);
      const sumWin = (hrs: number) => {
        const cutoff = refNowMs - hrs * 3600 * 1000;
        return round1(mergedBuckets.reduce((acc, b) => (b.ms > cutoff ? acc + b.val : acc), 0), 0);
      };
      chuva1h = sumWin(1);
      chuva4h = Math.max(sumWin(4), chuva1h);
      chuva6h = Math.max(sumWin(6), chuva4h);
      chuva12h = Math.max(sumWin(12), chuva6h);
      chuva24h = Math.max(sumWin(24), chuvaHoje);
      chuva36h = Math.max(sumWin(36), chuva24h);
      chuva48h = Math.max(sumWin(48), chuva36h);
      chuva96h = Math.max(sumWin(96), chuva48h);
    } else {
      chuva1h = round1(prev.baseAcc.h1 + deltaRain, 0);
      chuva4h = Math.max(round1(prev.baseAcc.h4 + deltaRain, 0), chuva1h);
      chuva6h = Math.max(round1(prev.baseAcc.h6 + deltaRain, 0), chuva4h);
      chuva12h = Math.max(round1(prev.baseAcc.h12 + deltaRain, 0), chuva6h);
      chuva24h = Math.max(round1(prev.baseAcc.h24 + deltaRain, 0), chuvaHoje);
      chuva36h = Math.max(round1(prev.baseAcc.h36 + deltaRain, 0), chuva24h);
      chuva48h = Math.max(round1(prev.baseAcc.h48 + deltaRain, 0), chuva36h);
      chuva96h = Math.max(round1(prev.baseAcc.h96 + deltaRain, 0), chuva48h);
    }
    ventoMax24h = prev.ventoMax24h ?? ventoMaxHoje;
    rajadaMax24h = prev.rajadaMax24h ?? rajadaMaxHoje;
  } else {
    const today5mBuckets: { ms: number; val: number }[] = [];

    if (dayObs.length > 0) {
      const sortedDay = dayObs
        .slice()
        .sort((a, b) => String(a?.obsTimeLocal || '').localeCompare(String(b?.obsTimeLocal || '')));
      const todayRecs = sortedDay.filter((o) => String(o?.obsTimeLocal || '').startsWith(todayIso));
      let prevTot5m = 0;
      let sumTHoje = 0;
      let cntTHoje = 0;
      const todayTempHrMap: Record<string, { vals: number[]; hi: number | null; lo: number | null }> = {};

      for (const rec of todayRecs) {
        const tStr = String(rec?.obsTimeLocal || '');
        const mr = rec?.metric || {};
        const tot = Math.max(0, Number(mr.precipTotal || 0));
        const rate = Math.max(0, Number(mr.precipRate || 0));

        if (!inicioChuvaHoje && (tot > 0 || rate > 0) && tStr.length >= 16) {
          inicioChuvaHoje = tStr.slice(11, 16);
        }

        const tMs = parseWuObsMs(rec);
        if (Number.isFinite(tMs)) {
          const inc = Math.max(0, tot - prevTot5m);
          today5mBuckets.push({ ms: tMs, val: inc });
          prevTot5m = Math.max(prevTot5m, tot);
        }

        const wHi = round1(mr.windspeedHigh);
        if (wHi !== null && (ventoMaxHoje === null || wHi > ventoMaxHoje)) {
          ventoMaxHoje = wHi;
          horaVentoMaxHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }

        const gHi = round1(mr.windgustHigh);
        if (gHi !== null && (rajadaMaxHoje === null || gHi > rajadaMaxHoje)) {
          rajadaMaxHoje = gHi;
          horaRajadaMaxHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }

        const dir5Raw = rec?.winddirAvg ?? rec?.winddir;
        if (dir5Raw !== undefined && dir5Raw !== null && Number.isFinite(Number(dir5Raw)) && tStr.length >= 16) {
          const v5 = round1(mr.windspeedAvg ?? mr.windSpeed, 0);
          const g5 = round1(mr.windgustHigh ?? mr.windGust, v5);
          windTodaySamples.push({
            dt_iso: todayIso,
            hora_min: tStr.slice(11, 16),
            dir_graus: ((Math.round(Number(dir5Raw)) % 360) + 360) % 360,
            vel_kmh: v5,
            rajada_kmh: Math.max(v5, g5),
          });
        }

        const t5Hi = validTempC(mr.tempHigh ?? mr.tempAvg ?? mr.temp);
        if (t5Hi !== null && (tempMaxHoje === null || t5Hi > tempMaxHoje)) {
          tempMaxHoje = t5Hi;
          horaTempMaxHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
        const t5Lo = validTempC(mr.tempLow ?? mr.tempAvg ?? mr.temp);
        if (t5Lo !== null && (tempMinHoje === null || t5Lo < tempMinHoje)) {
          tempMinHoje = t5Lo;
          horaTempMinHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
        const t5Avg = validTempC(mr.tempAvg ?? mr.temp ?? t5Hi);
        if (t5Avg !== null) {
          sumTHoje += t5Avg;
          cntTHoje++;
          if (tStr.length >= 13) {
            const hhKey = tStr.slice(11, 13);
            const hbT = (todayTempHrMap[hhKey] = todayTempHrMap[hhKey] || { vals: [], hi: null, lo: null });
            hbT.vals.push(t5Avg);
            if (t5Hi !== null) hbT.hi = hbT.hi === null ? t5Hi : Math.max(hbT.hi, t5Hi);
            if (t5Lo !== null) hbT.lo = hbT.lo === null ? t5Lo : Math.min(hbT.lo, t5Lo);
          }
        }

        const t5Pair = round1(mr.tempAvg ?? mr.temp ?? mr.tempHigh);
        const ur5PairRaw = rec?.humidityAvg ?? rec?.humidity ?? rec?.humidityHigh;
        const ur5Pair = ur5PairRaw !== undefined && ur5PairRaw !== null && Number.isFinite(Number(ur5PairRaw))
          ? Math.round(Number(ur5PairRaw))
          : null;
        if (t5Pair !== null && ur5Pair !== null) {
          const ic5 = computeRothfuszHeatIndexC(t5Pair, ur5Pair);
          if (ic5 !== null && (icMaxHoje === null || ic5 > icMaxHoje)) {
            icMaxHoje = ic5;
            horaIcMaxHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
            tempPicoIcHoje = t5Pair;
            urPicoIcHoje = ur5Pair;
          }
        }
        const { sHi: s5Hi, sLo: s5Lo } = extractBucketSensHiLo(mr, t5Hi, t5Lo, ur5Pair);
        if (s5Hi !== null && (sensacaoMaxHoje === null || s5Hi > sensacaoMaxHoje)) {
          sensacaoMaxHoje = s5Hi;
          horaSensacaoMaxHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
        if (s5Lo !== null && (sensacaoMinHoje === null || s5Lo < sensacaoMinHoje)) {
          sensacaoMinHoje = s5Lo;
          horaSensacaoMinHoje = tStr.length >= 16 ? tStr.slice(11, 16) : null;
        }
      }

      if (cntTHoje > 0) tempMediaHoje = round1(sumTHoje / cntTHoje);
      tempCurvaHoje = Object.keys(todayTempHrMap)
        .sort()
        .map((hh) => {
          const b = todayTempHrMap[hh];
          const avgH = round1(b.vals.reduce((a, v) => a + v, 0) / b.vals.length, 0);
          return { hora: `${hh}:00`, temp: avgH, temp_max: b.hi ?? avgH, temp_min: b.lo ?? avgH };
        });

      if (todayRecs.length > 0) {
        const lastRec = todayRecs[todayRecs.length - 1];
        last5mMs = parseWuObsMs(lastRec);
        wAvg5m = round1(lastRec?.metric?.windspeedAvg, 0);
        wHi5m = round1(lastRec?.metric?.windspeedHigh, 0);
        gHi5m = round1(lastRec?.metric?.windgustHigh, 0);
      }

      if (Number.isFinite(obsMs) && chuvaHoje > prevTot5m) {
        today5mBuckets.push({ ms: obsMs, val: chuvaHoje - prevTot5m });
        if (!inicioChuvaHoje && chuvaHoje > 0 && obsLocal.length >= 16) {
          inicioChuvaHoje = obsLocal.slice(11, 16);
        }
      }
      if (prevTot5m > chuvaHoje) {
        chuvaHoje = round1(prevTot5m, chuvaHoje);
      }
    } else if (chuvaHoje > 0 && obsLocal.length >= 16) {
      inicioChuvaHoje = obsLocal.slice(11, 16);
    }

    ventoMax24h = ventoMaxHoje;
    rajadaMax24h = rajadaMaxHoje;

    const priorBuckets: { ms: number; val: number }[] = [];
    const todayHourlyBuckets: { ms: number; val: number }[] = [];
    const refMs = Number.isFinite(obsMs) ? obsMs : nowMs;

    if (histObs.length > 0) {
      const sortedHist = histObs
        .slice()
        .sort((a, b) => String(a?.obsTimeLocal || '').localeCompare(String(b?.obsTimeLocal || '')));
      let prevDay: string | null = null;
      let prevVal = 0;

      for (const h of sortedHist) {
        const tMs = parseWuObsMs(h);
        if (!Number.isFinite(tMs)) continue;
        const dayStr = String(h?.obsTimeLocal || '').slice(0, 10) || getBrtParts(tMs).dateIso;
        const tot = Math.max(0, Number(h?.metric?.precipTotal || 0));
        let inc = 0;
        if (prevDay !== dayStr) {
          inc = tot;
          prevVal = tot;
          prevDay = dayStr;
        } else {
          inc = Math.max(0, tot - prevVal);
          prevVal = Math.max(prevVal, tot);
        }
        if (dayStr < todayIso) {
          priorBuckets.push({ ms: tMs, val: inc });
        } else if (dayStr === todayIso) {
          todayHourlyBuckets.push({ ms: tMs, val: inc });
        }
      }

      const cutoff24 = refMs - 24 * 3600 * 1000;
      for (const h of sortedHist) {
        const tMs = parseWuObsMs(h);
        if (Number.isFinite(tMs) && tMs >= cutoff24) {
          const wHi = round1(h?.metric?.windspeedHigh);
          const gHi = round1(h?.metric?.windgustHigh);
          if (wHi !== null && (ventoMax24h === null || wHi > ventoMax24h)) ventoMax24h = wHi;
          if (gHi !== null && (rajadaMax24h === null || gHi > rajadaMax24h)) rajadaMax24h = gHi;
        }
      }

      const histTemp = buildTemp24hAnd7dFromHist(
        sortedHist,
        todayIso,
        refMs,
        tempMaxHoje,
        horaTempMaxHoje,
        tempMinHoje,
        horaTempMinHoje,
        sensacaoMaxHoje,
        horaSensacaoMaxHoje,
        sensacaoMinHoje,
        horaSensacaoMinHoje
      );
      tempMax24h = histTemp.tempMax24h;
      horaTempMax24h = histTemp.horaTempMax24h;
      tempMin24h = histTemp.tempMin24h;
      horaTempMin24h = histTemp.horaTempMin24h;
      sensacaoMax24h = histTemp.sensacaoMax24h;
      horaSensacaoMax24h = histTemp.horaSensacaoMax24h;
      sensacaoMin24h = histTemp.sensacaoMin24h;
      horaSensacaoMin24h = histTemp.horaSensacaoMin24h;
      tempUltimos7d = histTemp.tempUltimos7d;
    } else {
      tempMax24h = tempMaxHoje;
      horaTempMax24h = horaTempMaxHoje;
      tempMin24h = tempMinHoje;
      horaTempMin24h = horaTempMinHoje;
      sensacaoMax24h = sensacaoMaxHoje;
      horaSensacaoMax24h = horaSensacaoMaxHoje;
      sensacaoMin24h = sensacaoMinHoje;
      horaSensacaoMin24h = horaSensacaoMinHoje;
      if (tempMaxHoje !== null && tempMinHoje !== null) {
        tempUltimos7d = [{
          data_iso: todayIso,
          data_br: `${todayIso.slice(8, 10)}/${todayIso.slice(5, 7)}`,
          temp_max: tempMaxHoje,
          hora_max: horaTempMaxHoje || '--:--',
          temp_min: tempMinHoje,
          hora_min: horaTempMinHoje || '--:--',
          sensacao_max: sensacaoMaxHoje,
          hora_sens_max: horaSensacaoMaxHoje || '--:--',
          sensacao_min: sensacaoMinHoje,
          hora_sens_min: horaSensacaoMinHoje || '--:--',
        }];
      }
    }

    // Atualiza grade horaria e diaria multi-dias do calendario em tempo real (ultimos 7d + 5m de hoje)
    if (histObs.length > 0) {
      const sortedHistCal = histObs
        .slice()
        .sort((a, b) => String(a?.obsTimeLocal || '').localeCompare(String(b?.obsTimeLocal || '')));
      const byDayHr: Record<string, Record<string, {
        rain: number; cumRain: number; wAvgs: number[]; wHi: number; gHi: number; wDir: number | null;
        temps: number[]; tHis: number[]; tLos: number[]; hums: number[]; presses: number[];
      }>> = {};
      let cDay: string | null = null;
      let cPrevVal = 0;
      for (const h of sortedHistCal) {
        const tLocal = String(h?.obsTimeLocal || '');
        const tMs = parseWuObsMs(h);
        if (!Number.isFinite(tMs) && tLocal.length < 13) continue;
        const dStr = tLocal.length >= 10 ? tLocal.slice(0, 10) : getBrtParts(tMs).dateIso;
        const hhStr = tLocal.length >= 13 ? tLocal.slice(11, 13) : getBrtParts(tMs).hhmm.slice(0, 2);
        const hm = h?.metric || {};
        const tot = Math.max(0, Number(hm.precipTotal || 0));
        let inc = 0;
        if (cDay !== dStr) {
          inc = tot;
          cPrevVal = tot;
          cDay = dStr;
        } else {
          inc = Math.max(0, tot - cPrevVal);
          cPrevVal = Math.max(cPrevVal, tot);
        }
        const dayObj = (byDayHr[dStr] = byDayHr[dStr] || {});
        const hb = (dayObj[hhStr] = dayObj[hhStr] || {
          rain: 0, cumRain: 0, wAvgs: [], wHi: 0, gHi: 0, wDir: null,
          temps: [], tHis: [], tLos: [], hums: [], presses: [],
        });
        hb.rain += inc;
        hb.cumRain = Math.max(hb.cumRain, tot);
        const wA = Number(hm.windspeedAvg ?? hm.windSpeed ?? 0) || 0;
        const wH = Number(hm.windspeedHigh ?? wA) || wA;
        const gH = Number(hm.windgustHigh ?? wH) || wH;
        hb.wAvgs.push(wA);
        hb.wHi = Math.max(hb.wHi, wH);
        if (gH >= hb.gHi) {
          hb.gHi = gH;
          if (h?.winddirAvg !== undefined && h?.winddirAvg !== null) hb.wDir = Math.round(Number(h.winddirAvg));
        }
        const tA = round1(hm.tempAvg ?? hm.temp);
        const tH = round1(hm.tempHigh ?? tA);
        const tL = round1(hm.tempLow ?? tA);
        if (tA !== null) hb.temps.push(tA);
        if (tH !== null) hb.tHis.push(tH);
        if (tL !== null) hb.tLos.push(tL);
        const hu = round1(h?.humidityAvg ?? h?.humidity);
        if (hu !== null) hb.hums.push(hu);
        const pMax = round1(hm.pressureMax);
        const pMin = round1(hm.pressureMin ?? pMax);
        const pAvg = pMax !== null && pMin !== null ? round1((pMax + pMin) / 2)! : pMax;
        if (pAvg !== null) hb.presses.push(pAvg);
      }
      for (const [dStr, hrsMap] of Object.entries(byDayHr)) {
        let dayPeak = 0;
        for (const [hhStr, hb] of Object.entries(hrsMap)) {
          dayPeak = Math.max(dayPeak, hb.cumRain);
          mergeLiveCalendarHour(dStr, pid, hhStr, {
            rain_mm: Math.round(hb.rain * 100) / 100,
            wind_avg: hb.wAvgs.length > 0 ? Math.round((hb.wAvgs.reduce((a, b) => a + b, 0) / hb.wAvgs.length) * 10) / 10 : 0,
            wind_high: Math.round(hb.wHi * 10) / 10,
            gust_high: Math.round(Math.max(hb.gHi, hb.wHi) * 10) / 10,
            wind_dir: hb.wDir,
            temp: hb.temps.length > 0 ? round1(hb.temps.reduce((a, b) => a + b, 0) / hb.temps.length) : null,
            temp_high: hb.tHis.length > 0 ? Math.max(...hb.tHis) : null,
            temp_low: hb.tLos.length > 0 ? Math.min(...hb.tLos) : null,
            humidity: hb.hums.length > 0 ? Math.round(hb.hums.reduce((a, b) => a + b, 0) / hb.hums.length) : null,
            pressure: hb.presses.length > 0 ? round1(hb.presses.reduce((a, b) => a + b, 0) / hb.presses.length) : null,
          });
        }
        recordLiveDayPeakRain(dStr, pid, dayPeak);
      }
    }

    if (dayObs.length > 0) {
      const sortedDay5m = dayObs
        .slice()
        .filter((o) => String(o?.obsTimeLocal || '').startsWith(todayIso))
        .sort((a, b) => String(a?.obsTimeLocal || '').localeCompare(String(b?.obsTimeLocal || '')));
      const todayHrMap: Record<string, {
        rain: number; cumRain: number; wAvgs: number[]; wHi: number; gHi: number; wDir: number | null;
        temps: number[]; tHis: number[]; tLos: number[]; hums: number[]; presses: number[];
      }> = {};
      let prev5mCum = 0;
      for (const rec of sortedDay5m) {
        const tStr = String(rec?.obsTimeLocal || '');
        if (tStr.length < 13) continue;
        const hhStr = tStr.slice(11, 13);
        const mr = rec?.metric || {};
        const tot = Math.max(0, Number(mr.precipTotal || 0));
        const inc = tot < prev5mCum && tot > 0 ? tot : Math.max(0, tot - prev5mCum);
        prev5mCum = Math.max(prev5mCum, tot);
        const hb = (todayHrMap[hhStr] = todayHrMap[hhStr] || {
          rain: 0, cumRain: 0, wAvgs: [], wHi: 0, gHi: 0, wDir: null,
          temps: [], tHis: [], tLos: [], hums: [], presses: [],
        });
        hb.rain += inc;
        hb.cumRain = Math.max(hb.cumRain, tot);
        const wA = Number(mr.windspeedAvg ?? mr.windSpeed ?? 0) || 0;
        const wH = Number(mr.windspeedHigh ?? wA) || wA;
        const gH = Number(mr.windgustHigh ?? wH) || wH;
        hb.wAvgs.push(wA);
        hb.wHi = Math.max(hb.wHi, wH);
        if (gH >= hb.gHi) {
          hb.gHi = gH;
          if (rec?.winddirAvg !== undefined && rec?.winddirAvg !== null) hb.wDir = Math.round(Number(rec.winddirAvg));
        }
        const tA = round1(mr.tempAvg ?? mr.temp);
        const tH = round1(mr.tempHigh ?? tA);
        const tL = round1(mr.tempLow ?? tA);
        if (tA !== null) hb.temps.push(tA);
        if (tH !== null) hb.tHis.push(tH);
        if (tL !== null) hb.tLos.push(tL);
        const hu = round1(rec?.humidityAvg ?? rec?.humidity);
        if (hu !== null) hb.hums.push(hu);
        const pMax = round1(mr.pressureMax);
        const pMin = round1(mr.pressureMin ?? pMax);
        const pAvg = pMax !== null && pMin !== null ? round1((pMax + pMin) / 2)! : pMax;
        if (pAvg !== null) hb.presses.push(pAvg);
      }
      for (const [hhStr, hb] of Object.entries(todayHrMap)) {
        mergeLiveCalendarHour(todayIso, pid, hhStr, {
          rain_mm: Math.round(hb.rain * 100) / 100,
          wind_avg: hb.wAvgs.length > 0 ? Math.round((hb.wAvgs.reduce((a, b) => a + b, 0) / hb.wAvgs.length) * 10) / 10 : 0,
          wind_high: Math.round(hb.wHi * 10) / 10,
          gust_high: Math.round(Math.max(hb.gHi, hb.wHi) * 10) / 10,
          wind_dir: hb.wDir,
          temp: hb.temps.length > 0 ? round1(hb.temps.reduce((a, b) => a + b, 0) / hb.temps.length) : null,
          temp_high: hb.tHis.length > 0 ? Math.max(...hb.tHis) : null,
          temp_low: hb.tLos.length > 0 ? Math.min(...hb.tLos) : null,
          humidity: hb.hums.length > 0 ? Math.round(hb.hums.reduce((a, b) => a + b, 0) / hb.hums.length) : null,
          pressure: hb.presses.length > 0 ? round1(hb.presses.reduce((a, b) => a + b, 0) / hb.presses.length) : null,
        });
      }
      recordLiveDayPeakRain(todayIso, pid, prev5mCum);
    }

    const combined = priorBuckets.concat(today5mBuckets.length > 0 ? today5mBuckets : todayHourlyBuckets).sort((a, b) => a.ms - b.ms);
    stationRainBuckets[pid] = combined;
    if (combined.length > 0) {
      const sumHours = (hrs: number) => {
        const cutoff = refMs - hrs * 3600 * 1000;
        return round1(
          combined.reduce((acc, b) => (b.ms > cutoff ? acc + b.val : acc), 0),
          0
        );
      };
      chuva1h = sumHours(1);
      chuva4h = Math.max(sumHours(4), chuva1h);
      chuva6h = Math.max(sumHours(6), chuva4h);
      chuva12h = Math.max(sumHours(12), chuva6h);
      chuva24h = Math.max(sumHours(24), chuvaHoje);
      chuva36h = Math.max(sumHours(36), chuva24h);
      chuva48h = Math.max(sumHours(48), chuva36h);
      chuva96h = Math.max(sumHours(96), chuva48h);
    }

    baseChuvaHoje = chuvaHoje;
    baseAcc = {
      h1: chuva1h,
      h4: chuva4h,
      h6: chuva6h,
      h12: chuva12h,
      h24: chuva24h,
      h36: chuva36h,
      h48: chuva48h,
      h96: chuva96h,
    };
  }

  // Reconciliação anti-lacuna 16s Ecowitt / EasyWeatherPro sem travar rajadas ao vivo quando o anemômetro já enviou nova leitura
  const isFresh5m =
    Number.isFinite(last5mMs) && Number.isFinite(obsMs)
      ? Math.abs(obsMs - last5mMs) <= 6 * 60 * 1000
      : Number.isFinite(last5mMs) && nowMs - last5mMs <= 8 * 60 * 1000;
  const hasRecent90s = lastNonZeroMs > 0 && nowMs - lastNonZeroMs <= 90 * 1000;

  let ventoAtual = rawWind;
  if (ventoAtual <= 0) {
    if (hasRecent90s && lastNonZeroWind > 0) ventoAtual = lastNonZeroWind;
    else if (isFresh5m && wAvg5m > 0) ventoAtual = wAvg5m;
    else if (isFresh5m && wHi5m > 0) ventoAtual = wHi5m;
  }

  const active5mGust = isFresh5m ? gHi5m : 0;
  const recent90sGust = hasRecent90s ? lastNonZeroGust : 0;
  const rajadaAtual = round1(
    currObs && rawGust > 0
      ? Math.max(rawGust, ventoAtual)
      : Math.max(rawGust, active5mGust, recent90sGust, ventoAtual),
    ventoAtual
  );

  const currHhmm = obsLocal.length >= 16 ? obsLocal.slice(11, 16) : null;
  const currHumNum = obs.humidity !== undefined && obs.humidity !== null && Number.isFinite(Number(obs.humidity))
    ? Math.round(Number(obs.humidity))
    : null;
  if (obsLocal.startsWith(todayIso) && obsLocal.length >= 13) {
    const currHhKey = obsLocal.slice(11, 13);
    recordLiveDayPeakRain(todayIso, pid, chuvaHoje);
    const existingDayMap = liveCalendarStationHours[todayIso]?.[pid] || {};
    const curHrSumAll = Object.values(existingDayMap).reduce((s, r) => s + Math.max(0, r.rain_mm), 0);
    const missingRainNow = Math.max(0, Math.round((chuvaHoje - curHrSumAll) * 100) / 100);
    const prevHrRain = existingDayMap[currHhKey]?.rain_mm ?? 0;
    const pressCur = m.pressure !== undefined && m.pressure !== null && Number.isFinite(Number(m.pressure)) ? round1(Number(m.pressure)) : null;
    mergeLiveCalendarHour(todayIso, pid, currHhKey, {
      rain_mm: Math.round((prevHrRain + missingRainNow) * 100) / 100,
      wind_avg: ventoAtual,
      wind_high: ventoAtual,
      gust_high: rajadaAtual,
      wind_dir: ventoDirGraus,
      temp: tempAtual,
      temp_high: tempAtual,
      temp_low: tempAtual,
      humidity: currHumNum,
      pressure: pressCur,
    });
  }
  const validCurrTemp = validTempC(tempAtual);
  if (validCurrTemp !== null && (tempMaxHoje === null || validCurrTemp > tempMaxHoje)) {
    tempMaxHoje = validCurrTemp;
    horaTempMaxHoje = currHhmm;
  }
  if (validCurrTemp !== null && (tempMinHoje === null || validCurrTemp < tempMinHoje)) {
    tempMinHoje = validCurrTemp;
    horaTempMinHoje = currHhmm;
  }
  if (tempMaxHoje !== null && (tempMax24h === null || tempMaxHoje >= tempMax24h)) {
    tempMax24h = tempMaxHoje;
    horaTempMax24h = horaTempMaxHoje;
  }
  if (tempMinHoje !== null && (tempMin24h === null || tempMinHoje <= tempMin24h)) {
    tempMin24h = tempMinHoje;
    horaTempMin24h = horaTempMinHoje;
  }
  const validCurrSens = validSensC(sensacaoAtual);
  if (validCurrSens !== null && (sensacaoMaxHoje === null || validCurrSens > sensacaoMaxHoje)) {
    sensacaoMaxHoje = validCurrSens;
    horaSensacaoMaxHoje = currHhmm;
  }
  if (validCurrSens !== null && (sensacaoMinHoje === null || validCurrSens < sensacaoMinHoje)) {
    sensacaoMinHoje = validCurrSens;
    horaSensacaoMinHoje = currHhmm;
  }
  if (sensacaoMaxHoje !== null && (sensacaoMax24h === null || sensacaoMaxHoje >= sensacaoMax24h)) {
    sensacaoMax24h = sensacaoMaxHoje;
    horaSensacaoMax24h = horaSensacaoMaxHoje;
  }
  if (sensacaoMinHoje !== null && (sensacaoMin24h === null || sensacaoMinHoje <= sensacaoMin24h)) {
    sensacaoMin24h = sensacaoMinHoje;
    horaSensacaoMin24h = horaSensacaoMinHoje;
  }
  if (tempMaxHoje !== null && tempMinHoje !== null) {
    const idxTd = tempUltimos7d.findIndex((d) => d.data_iso === todayIso);
    const tdObj: StationDailyTempExtreme = {
      data_iso: todayIso,
      data_br: `${todayIso.slice(8, 10)}/${todayIso.slice(5, 7)}`,
      temp_max: tempMaxHoje,
      hora_max: horaTempMaxHoje || '--:--',
      temp_min: tempMinHoje,
      hora_min: horaTempMinHoje || '--:--',
      sensacao_max: sensacaoMaxHoje,
      hora_sens_max: horaSensacaoMaxHoje || '--:--',
      sensacao_min: sensacaoMinHoje,
      hora_sens_min: horaSensacaoMinHoje || '--:--',
    };
    if (idxTd >= 0) tempUltimos7d[idxTd] = tdObj;
    else tempUltimos7d = [tdObj, ...tempUltimos7d].slice(0, 7);
  }
  if (tempAtual !== null && currHumNum !== null) {
    const icNow = computeRothfuszHeatIndexC(tempAtual, currHumNum);
    if (icNow !== null && (icMaxHoje === null || icNow > icMaxHoje)) {
      icMaxHoje = icNow;
      horaIcMaxHoje = currHhmm;
      tempPicoIcHoje = tempAtual;
      urPicoIcHoje = currHumNum;
    }
  }
  if (ventoAtual !== null && (ventoMaxHoje === null || ventoAtual > ventoMaxHoje)) {
    ventoMaxHoje = ventoAtual;
    horaVentoMaxHoje = currHhmm;
  }
  if (rajadaAtual !== null && (rajadaMaxHoje === null || rajadaAtual > rajadaMaxHoje)) {
    rajadaMaxHoje = rajadaAtual;
    horaRajadaMaxHoje = currHhmm;
  }
  if (ventoMaxHoje !== null && (ventoMax24h === null || ventoMaxHoje > ventoMax24h)) ventoMax24h = ventoMaxHoje;
  if (rajadaMaxHoje !== null && (rajadaMax24h === null || rajadaMaxHoje > rajadaMax24h)) rajadaMax24h = rajadaMaxHoje;

  if (obsLocal.startsWith(todayIso) && ventoDirGraus !== null && currHhmm) {
    const curPt: WindSampleRaw = {
      dt_iso: todayIso,
      hora_min: currHhmm,
      dir_graus: ((ventoDirGraus % 360) + 360) % 360,
      vel_kmh: ventoAtual,
      rajada_kmh: rajadaAtual,
    };
    const lastIdx = windTodaySamples.length - 1;
    if (lastIdx >= 0 && windTodaySamples[lastIdx].hora_min === currHhmm) {
      windTodaySamples[lastIdx] = curPt;
    } else {
      windTodaySamples.push(curPt);
    }
  }

  const fullSucceeded = !canUseQuickWindow && (dayRes.kind === 'ok' || dayRes.kind === 'empty');
  const hourlySucceeded = !canUseQuickWindow && !canReuseHourly && (histRes.kind === 'ok' || histRes.kind === 'empty');

  wuCache[pid] = {
    todayIso,
    fullFetchMs: canUseQuickWindow ? prev!.fullFetchMs : fullSucceeded ? nowMs : prev?.fullFetchMs ?? 0,
    hourlyFetchMs: canReuseHourly ? prev!.hourlyFetchMs : hourlySucceeded ? nowMs : prev?.hourlyFetchMs ?? 0,
    histObs,
    baseChuvaHoje,
    baseAcc,
    baseBuckets: stationRainBuckets[pid] ? [...stationRainBuckets[pid]] : prev?.baseBuckets,
    inicioChuvaHoje,
    ventoMaxHoje,
    horaVentoMaxHoje,
    rajadaMaxHoje,
    horaRajadaMaxHoje,
    ventoMax24h,
    rajadaMax24h,
    tempMaxHoje,
    horaTempMaxHoje,
    tempMinHoje,
    horaTempMinHoje,
    tempMediaHoje,
    sensacaoMaxHoje,
    horaSensacaoMaxHoje,
    sensacaoMinHoje,
    horaSensacaoMinHoje,
    tempMax24h,
    horaTempMax24h,
    tempMin24h,
    horaTempMin24h,
    sensacaoMax24h,
    horaSensacaoMax24h,
    sensacaoMin24h,
    horaSensacaoMin24h,
    tempCurvaHoje,
    tempUltimos7d,
    icMaxHoje,
    horaIcMaxHoje,
    tempPicoIcHoje,
    urPicoIcHoje,
    last5mMs,
    wAvg5m,
    wHi5m,
    gHi5m,
    lastNonZeroWind,
    lastNonZeroGust,
    lastNonZeroMs,
    windTodaySamples,
  };

  const obsLat = Number(obs?.lat);
  const obsLon = Number(obs?.lon);
  return {
    online: true,
    ultima_leitura: obsLocal,
    ...(Number.isFinite(obsLat) && Number.isFinite(obsLon) ? { lat: obsLat, lon: obsLon } : {}),
    temp_atual: tempAtual,
    sensacao_atual: sensacaoAtual,
    vento_atual: ventoAtual,
    rajada_atual: rajadaAtual,
    vento_dir_graus: ventoDirGraus,
    vento_dir_cardinal: ventoDirCardinal,
    umidade_atual: obs.humidity !== undefined && obs.humidity !== null ? Number(obs.humidity) : null,
    pressao_atual: m.pressure !== undefined && m.pressure !== null ? Number(m.pressure) : null,
    uv_atual: obs.uv !== undefined && obs.uv !== null
      ? round1(obs.uv, 0)
      : obs.uvHigh !== undefined && obs.uvHigh !== null
        ? round1(obs.uvHigh, 0)
        : null,
    radiacao_solar: obs.solarRadiation !== undefined && obs.solarRadiation !== null
      ? round1(obs.solarRadiation, 0)
      : obs.solarRadiationHigh !== undefined && obs.solarRadiationHigh !== null
        ? round1(obs.solarRadiationHigh, 0)
        : null,
    temp_max_hoje: tempMaxHoje,
    hora_temp_max_hoje: horaTempMaxHoje,
    temp_min_hoje: tempMinHoje,
    hora_temp_min_hoje: horaTempMinHoje,
    temp_media_hoje: tempMediaHoje,
    sensacao_max_hoje: sensacaoMaxHoje,
    hora_sensacao_max_hoje: horaSensacaoMaxHoje,
    sensacao_min_hoje: sensacaoMinHoje,
    hora_sensacao_min_hoje: horaSensacaoMinHoje,
    temp_max_24h: tempMax24h,
    hora_temp_max_24h: horaTempMax24h,
    temp_min_24h: tempMin24h,
    hora_temp_min_24h: horaTempMin24h,
    sensacao_max_24h: sensacaoMax24h,
    hora_sensacao_max_24h: horaSensacaoMax24h,
    sensacao_min_24h: sensacaoMin24h,
    hora_sensacao_min_24h: horaSensacaoMin24h,
    temp_curva_hoje: tempCurvaHoje,
    temp_ultimos_7d: tempUltimos7d,
    ic_max_hoje: icMaxHoje,
    hora_ic_max_hoje: horaIcMaxHoje,
    temp_pico_ic_hoje: tempPicoIcHoje,
    ur_pico_ic_hoje: urPicoIcHoje,
    chuva_hoje: round1(chuvaHoje, 0),
    chuva_taxa_atual: chuvaTaxaAtual,
    inicio_chuva_hoje: inicioChuvaHoje,
    vento_max_hoje: ventoMaxHoje,
    hora_vento_max_hoje: horaVentoMaxHoje,
    rajada_max_hoje: rajadaMaxHoje,
    hora_rajada_max_hoje: horaRajadaMaxHoje,
    vento_max_24h: ventoMax24h,
    rajada_max_24h: rajadaMax24h,
    vento_hoje_amostras: windTodaySamples,
    chuva_1h: round1(chuva1h, 0),
    chuva_4h: round1(chuva4h, 0),
    chuva_6h: round1(chuva6h, 0),
    chuva_12h: round1(chuva12h, 0),
    chuva_24h: round1(chuva24h, 0),
    chuva_36h: round1(chuva36h, 0),
    chuva_48h: round1(chuva48h, 0),
    chuva_96h: round1(chuva96h, 0),
  };
}

interface CemadenWsResponse {
  datas?: string[];
  horarios?: string[];
  acumulados?: (number | null)[][];
}

async function fetchCemadenStationLive(
  cid: string,
  baseStation: EstacaoPluvio | undefined,
  options: { forceRefresh: boolean }
): Promise<Partial<EstacaoPluvio> | null> {
  const nowMs = Date.now();
  const cached = cemadenCache[cid];
  if (!options.forceRefresh && cached && nowMs - cached.fetchedAtMs < 45_000) {
    return cached.patch;
  }

  const url = `https://mapservices.cemaden.gov.br/MapaInterativoWS/resources/horario/${cid}/96?t=${nowMs}`;
  const res = await fetchJsonSafeTimeout<CemadenWsResponse>(url, 7000);
  if (res.kind !== 'ok' || !Array.isArray(res.data?.datas) || !Array.isArray(res.data?.horarios) || !Array.isArray(res.data?.acumulados)) {
    return cached?.patch ?? null;
  }

  const pts: { utcMs: number; brtIsoDate: string; brtHhmm: string; brtFull: string; val: number }[] = [];
  const { datas, horarios, acumulados } = res.data;

  datas.forEach((dStr, dIdx) => {
    const row = acumulados[dIdx];
    if (!Array.isArray(row)) return;
    const mDate = String(dStr || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!mDate) return;
    const dd = Number(mDate[1]);
    const mm = Number(mDate[2]);
    const yyyy = Number(mDate[3]);

    horarios.forEach((hStr, hIdx) => {
      const rawVal = row[hIdx];
      if (rawVal === null || rawVal === undefined) return;
      const numVal = Number(rawVal);
      if (!Number.isFinite(numVal)) return;
      const hrUtc = parseInt(String(hStr).replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(hrUtc)) return;
      const utcMs = Date.UTC(yyyy, mm - 1, dd, hrUtc, 0, 0);
      const brt = getBrtParts(utcMs);
      pts.push({
        utcMs,
        brtIsoDate: brt.dateIso,
        brtHhmm: brt.hhmm,
        brtFull: brt.full,
        val: Math.max(0, numVal),
      });
    });
  });

  if (pts.length === 0) return cached?.patch ?? null;
  pts.sort((a, b) => a.utcMs - b.utcMs);
  stationRainBuckets[`PCD ${cid}`] = pts.map((p) => ({ ms: p.utcMs, val: p.val }));
  const cemStKey = `PCD${cid}`;
  const cemSumByDay: Record<string, number> = {};
  for (const p of pts) {
    const hhKey = p.brtHhmm.slice(0, 2);
    mergeLiveCalendarHour(
      p.brtIsoDate,
      cemStKey,
      hhKey,
      {
        rain_mm: Math.round(p.val * 100) / 100,
        wind_avg: 0,
        wind_high: 0,
        gust_high: 0,
        wind_dir: null,
        temp: null,
        temp_high: null,
        temp_low: null,
        humidity: null,
        pressure: null,
      },
      true
    );
    cemSumByDay[p.brtIsoDate] = Math.round(((cemSumByDay[p.brtIsoDate] ?? 0) + p.val) * 10) / 10;
  }
  for (const [dIso, totVal] of Object.entries(cemSumByDay)) {
    recordLiveDayPeakRain(dIso, cemStKey, totVal);
  }

  const todayIso = getBrtParts(nowMs).dateIso;
  const lastPt = pts[pts.length - 1];
  const refMs = nowMs - lastPt.utcMs <= 2 * 3600 * 1000 ? lastPt.utcMs : nowMs;

  const sumHrs = (hrs: number) => {
    const cutoff = refMs - hrs * 3600 * 1000;
    return round1(
      pts.reduce((acc, p) => (p.utcMs > cutoff ? acc + p.val : acc), 0),
      0
    );
  };

  const todayPts = pts.filter((p) => p.brtIsoDate === todayIso);
  const chuvaHoje = round1(
    todayPts.reduce((acc, p) => acc + p.val, 0),
    0
  );
  const firstPos = todayPts.find((p) => p.val > 0);

  const c1 = sumHrs(1);
  const c4 = Math.max(sumHrs(4), c1);
  const c6 = Math.max(sumHrs(6), c4);
  const c12 = Math.max(sumHrs(12), c6);
  const c24 = Math.max(sumHrs(24), chuvaHoje);
  const c36 = Math.max(sumHrs(36), c24);
  const c48 = Math.max(sumHrs(48), c36);
  const c96 = Math.max(sumHrs(96), c48);

  const baseReadingMs = parseBrtMs(baseStation?.ultima_leitura);
  const keepBaseReading =
    Number.isFinite(baseReadingMs) &&
    baseReadingMs > lastPt.utcMs &&
    nowMs - baseReadingMs <= 30 * 60 * 1000;
  const latestActivityMs = keepBaseReading ? baseReadingMs : lastPt.utcMs;

  const patch: Partial<EstacaoPluvio> = {
    online: nowMs - latestActivityMs <= 12 * 3600 * 1000,
    ultima_leitura: keepBaseReading ? baseStation!.ultima_leitura : lastPt.brtFull,
    chuva_hoje: chuvaHoje,
    inicio_chuva_hoje: firstPos ? firstPos.brtHhmm : null,
    chuva_1h: c1,
    chuva_4h: c4,
    chuva_6h: c6,
    chuva_12h: c12,
    chuva_24h: c24,
    chuva_36h: c36,
    chuva_48h: c48,
    chuva_96h: c96,
  };

  cemadenCache[cid] = { fetchedAtMs: nowMs, patch };
  return patch;
}

function buildStationSkeleton(meta: StationSeedMeta): EstacaoPluvio {
  return {
    codigo: meta.codigo,
    nome: meta.nome,
    nome_curto: meta.nome_curto,
    bairro: meta.bairro,
    rede: meta.rede,
    categoria: meta.categoria,
    url: meta.url,
    url_portal: meta.url_portal,
    lat: meta.lat ?? null,
    lon: meta.lon ?? null,
    temp_atual: null,
    sensacao_atual: null,
    umidade_atual: null,
    temp_max_hoje: null,
    hora_temp_max_hoje: null,
    temp_min_hoje: null,
    hora_temp_min_hoje: null,
    temp_media_hoje: null,
    sensacao_max_hoje: null,
    hora_sensacao_max_hoje: null,
    sensacao_min_hoje: null,
    hora_sensacao_min_hoje: null,
    temp_max_24h: null,
    hora_temp_max_24h: null,
    temp_min_24h: null,
    hora_temp_min_24h: null,
    sensacao_max_24h: null,
    hora_sensacao_max_24h: null,
    sensacao_min_24h: null,
    hora_sensacao_min_24h: null,
    temp_curva_hoje: [],
    temp_ultimos_7d: [],
    ic_max_hoje: null,
    hora_ic_max_hoje: null,
    temp_pico_ic_hoje: null,
    ur_pico_ic_hoje: null,
    pressao_atual: null,
    uv_atual: null,
    radiacao_solar: null,
    vento_atual: null,
    rajada_atual: null,
    vento_dir_graus: null,
    vento_dir_cardinal: null,
    vento_max_hoje: null,
    hora_vento_max_hoje: null,
    rajada_max_hoje: null,
    hora_rajada_max_hoje: null,
    vento_max_24h: null,
    rajada_max_24h: null,
    chuva_hoje: 0,
    chuva_taxa_atual: 0,
    inicio_chuva_hoje: null,
    chuva_1h: 0,
    chuva_4h: 0,
    chuva_6h: 0,
    chuva_12h: 0,
    chuva_24h: 0,
    chuva_36h: 0,
    chuva_48h: 0,
    chuva_96h: 0,
    ultima_leitura: 'Carregando...',
    online: false,
  };
}

/**
 * Seleciona a estação anemométrica online mais representativa da cidade em tempo real
 * (priorizando IRIODA17 na orla da Praia da Tartaruga e, na falta desta, a estação online de maior exposição).
 */
export function selectLiveWindStation(
  estacoes?: EstacaoPluvio[] | null
): EstacaoPluvio | undefined {
  if (!Array.isArray(estacoes) || estacoes.length === 0) return undefined;
  const onlineWithWind = estacoes.filter(
    (s) =>
      s &&
      s.online !== false &&
      ((s.rajada_atual !== undefined && s.rajada_atual !== null) ||
        (s.vento_atual !== undefined && s.vento_atual !== null))
  );
  if (onlineWithWind.length === 0) return undefined;
  const coastalRef = onlineWithWind.find((s) => s.codigo === 'IRIODA17');
  if (coastalRef) return coastalRef;
  return onlineWithWind
    .slice()
    .sort(
      (a, b) =>
        Number(b.rajada_atual ?? b.vento_atual ?? 0) -
        Number(a.rajada_atual ?? a.vento_atual ?? 0)
    )[0];
}

let inFlightLiveSync: Promise<AcumuladosDataset | null> | null = null;

export async function enrichAcumuladosWithLiveTelemetry(
  base: AcumuladosDataset | null,
  options: { quickOnly?: boolean; forceFullHistory?: boolean } = {}
): Promise<AcumuladosDataset | null> {
  if (!base && PWS_CATALOG.length === 0) return null;

  // Deduplicate concurrent calls cleanly
  if (inFlightLiveSync) {
    return inFlightLiveSync;
  }

  const run = async (): Promise<AcumuladosDataset | null> => {
    const quickOnly = Boolean(options.quickOnly);
    const forceFullHistory = Boolean(options.forceFullHistory);
    const existingList = Array.isArray(base?.estacoes) ? base!.estacoes : [];
    const byCode = new Map<string, EstacaoPluvio>();
    existingList.forEach((st) => {
      if (st?.codigo && !EXCLUDED_STATION_CODES.has(st.codigo)) {
        byCode.set(st.codigo, st);
      }
    });

    const pwsPromises = PWS_CATALOG.map(async (meta) => ({
      meta,
      patch: await fetchWuStationLive(meta.codigo, { quickOnly, forceFullHistory }),
    }));

    // On quick 20s pulse, reuse CEMADEN cache (no extra network hit) unless expired or missing
    const cemadenPromises = CEMADEN_CATALOG.map(async (meta) => ({
      meta,
      patch: await fetchCemadenStationLive(meta.cid, byCode.get(meta.codigo), {
        forceRefresh: !quickOnly || forceFullHistory,
      }),
    }));

    const [pwsResults, cemResults, liveRioJundia] = await Promise.all([
      Promise.all(pwsPromises),
      Promise.all(cemadenPromises),
      fetchJundiaLiveSnapshot(base?.estacao_rio_jundia, {
        forceRefresh: !quickOnly || forceFullHistory,
      }),
    ]);

    let updatedCount = 0;

    for (const { meta, patch } of pwsResults) {
      const seed = byCode.get(meta.codigo) || buildStationSkeleton(meta);
      if (patch) {
        updatedCount++;
        byCode.set(meta.codigo, {
          ...seed,
          lat: seed.lat ?? meta.lat ?? null,
          lon: seed.lon ?? meta.lon ?? null,
          ...patch,
        });
      } else if (!byCode.has(meta.codigo)) {
        byCode.set(meta.codigo, seed);
      }
    }

    for (const { meta, patch } of cemResults) {
      const seed = byCode.get(meta.codigo) || buildStationSkeleton(meta);
      if (patch) {
        updatedCount++;
        byCode.set(meta.codigo, { ...seed, ...patch });
      } else if (!byCode.has(meta.codigo)) {
        byCode.set(meta.codigo, seed);
      }
    }

    if (updatedCount === 0 && !liveRioJundia) {
      return base;
    }

    const mergedAll = Array.from(byCode.values());
    const finalRioJundia = liveRioJundia || base?.estacao_rio_jundia;
    const ineaStation =
      (finalRioJundia
        ? ({
            ...finalRioJundia,
            categoria: 'inea',
            tipo: 'hidrologica',
            tipo_label: 'Nível do Rio',
          } as unknown as EstacaoPluvio)
        : null) ||
      mergedAll.find((s) => s.categoria === 'inea') ||
      (base?.estacao_rio_jundia ? ({ ...base.estacao_rio_jundia, categoria: 'inea' } as unknown as EstacaoPluvio) : null);

    const pluviometricas = mergedAll
      .filter((s) => s.categoria !== 'inea')
      .sort((a, b) => {
        const a24 = Number(a.chuva_24h ?? 0);
        const b24 = Number(b.chuva_24h ?? 0);
        if (b24 !== a24) return b24 - a24;
        const aOn = a.online ? 1 : 0;
        const bOn = b.online ? 1 : 0;
        if (bOn !== aOn) return bOn - aOn;
        const a96 = Number(a.chuva_96h ?? 0);
        const b96 = Number(b.chuva_96h ?? 0);
        if (b96 !== a96) return b96 - a96;
        const a1 = Number(a.chuva_1h ?? 0);
        const b1 = Number(b.chuva_1h ?? 0);
        if (b1 !== a1) return b1 - a1;
        return (a.nome_curto || a.nome).localeCompare(b.nome_curto || b.nome);
      })
      .map((s, idx) => ({
        ...s,
        ranking: idx + 1,
        tipo: s.tipo || 'pluviometrica',
        tipo_label: s.tipo_label || 'Acumulado de Chuva',
      }));

    const finalStations: EstacaoPluvio[] = ineaStation
      ? [...pluviometricas, { ...ineaStation, ranking: null }]
      : pluviometricas;

    const vals24 = pluviometricas
      .map((s) => s.chuva_24h)
      .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
    const media24 = vals24.length > 0 ? round1(vals24.reduce((a, b) => a + b, 0) / vals24.length, 0) : 0;
    const maxVal = vals24.length > 0 ? Math.max(...vals24) : 0;
    const topSt = maxVal > 0 ? pluviometricas.find((s) => (s.chuva_24h ?? 0) === maxVal) : null;

    const irioda17 = byCode.get('IRIODA17');
    const nowBrtFull = getBrtParts(Date.now()).full;
    const uvLive = irioda17?.online && irioda17.uv_atual !== null && irioda17.uv_atual !== undefined
      ? irioda17.uv_atual
      : base?.uv_tempo_real?.uv ?? 0;
    const solarLive = irioda17?.online && irioda17.radiacao_solar !== null && irioda17.radiacao_solar !== undefined
      ? irioda17.radiacao_solar
      : base?.uv_tempo_real?.radiacao_solar ?? 0;

    return {
      ...(base || ({} as AcumuladosDataset)),
      atualizacao: nowBrtFull,
      total_estacoes: finalStations.length,
      total_pluviometricas: pluviometricas.length,
      total_hidrologicas: ineaStation ? 1 : 0,
      estacao_rio_jundia: finalRioJundia as AcumuladosDataset['estacao_rio_jundia'],
      estacoes_pluviometricas: pluviometricas,
      uv_tempo_real: {
        estacao_referencia: 'IRIODA17',
        nome_estacao: 'Praia da Tartaruga (Weather Underground)',
        url_estacao: 'https://www.wunderground.com/dashboard/pws/IRIODA17',
        uv: uvLive,
        radiacao_solar: solarLive,
        hora_leitura: irioda17?.online && irioda17.ultima_leitura ? irioda17.ultima_leitura : nowBrtFull,
      },
      resumo: {
        ...(base?.resumo || ({} as AcumuladosDataset['resumo'])),
        total_estacoes: finalStations.length,
        estacoes_online: finalStations.filter((s) => s.online).length,
        media_chuva_24h: media24,
        rio_jundia_cota: finalRioJundia?.nivel_rio ?? base?.resumo?.rio_jundia_cota,
        rio_jundia_status: finalRioJundia?.status_rio ?? base?.resumo?.rio_jundia_status,
        rio_jundia_pct: finalRioJundia?.alerta_maximo_pct ?? base?.resumo?.rio_jundia_pct,
        rio_jundia_tendencia: finalRioJundia?.tendencia_rio ?? base?.resumo?.rio_jundia_tendencia,
        maior_acumulado_24h: maxVal,
        maior_estacao_nome: topSt ? topSt.nome_curto || topSt.nome : 'Sem registro de chuva',
        uv_atual: uvLive,
      },
      estacoes: finalStations,
    };
  };

  inFlightLiveSync = run().finally(() => {
    inFlightLiveSync = null;
  });
  return inFlightLiveSync;
}
