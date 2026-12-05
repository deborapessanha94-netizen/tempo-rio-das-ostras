import type {
  IneaCheiasStation,
  IneaMacaeOstrasDataset,
  RioJundiaData,
  TabuaMares,
} from './siteData';

export interface BasinThresholdRef {
  atencao: number;
  alerta: number;
  transborda: number;
}

/**
 * Cotas de referencia oficiais INEA (alertadecheias.inea.rj.gov.br/alertadecheias/*.html)
 * usadas como fallback caso um snapshot legado nao traga os limiares explicitos.
 */
export const OFFICIAL_INEA_THRESHOLDS: Record<string, BasinThresholdRef> = {
  jundia: { atencao: 1.99, alerta: 2.27, transborda: 2.84 },
  sao_pedro: { atencao: 1.69, alerta: 1.93, transborda: 2.41 },
  glicerio: { atencao: 3.43, alerta: 3.92, transborda: 4.90 },
  macae_de_cima: { atencao: 3.86, alerta: 4.42, transborda: 5.52 },
  lagoa_de_imboassica: { atencao: 1.12, alerta: 1.28, transborda: 1.60 },
  barra_do_sana: { atencao: 2.62, alerta: 2.99, transborda: 3.74 },
  sao_romao: { atencao: 2.04, alerta: 2.34, transborda: 2.92 },
  galdinopolis: { atencao: 1.90, alerta: 2.18, transborda: 2.72 },
  piller: { atencao: 2.03, alerta: 2.32, transborda: 2.90 },
  ponte_do_baiao: { atencao: 3.09, alerta: 3.54, transborda: 4.42 },
};

export interface BasinStationNormalized {
  key: string;
  nome: string;
  municipio: string;
  curso: string;
  codigo: string;
  nivelNum: number | null;
  cotaTxt: string;
  cota15mTxt: string | null;
  status: string;
  tendencia: string;
  leitura: string;
  leituraMs: number;
  atencaoNum: number | null;
  alertaNum: number | null;
  transbordoNum: number | null;
  atencaoTxt: string;
  alertaTxt: string;
  transbordoTxt: string;
  pctCalha: number | null;
  folgaTransbordoTxt: string | null;
  chuva24h: number | null;
  chuva96h: number | null;
  link: string;
}

export interface CotaToneStyle {
  label: string;
  badgeCls: string;
  valueCls: string;
  barCls: string;
  dotCls: string;
}

export interface CurrentTideEstimate {
  currentHeightM: number;
  phase: 'Enchente' | 'Vazante';
  nextEvent: {
    tipo: string;
    hora: string;
    altura: number;
  };
}

export function basinStationKey(name?: string | null): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function parseNumericMeters(val?: string | number | null): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(',', '.').replace(/[^0-9.\-]/g, '').trim();
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseBrDateTimeMs(str?: string | null): number {
  const s = String(str || '').trim();
  if (!s) return 0;
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (m) {
    const ms = Date.parse(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00-03:00`);
    return Number.isFinite(ms) ? ms : 0;
  }
  const msIso = Date.parse(s);
  return Number.isFinite(msIso) ? msIso : 0;
}

function formatCursoLabel(raw?: string | null): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'Rio da Bacia RH-VIII';
  if (/^lagoa\s+imboassica$/i.test(clean)) return 'Lagoa de Imboassica';
  return clean.replace(/^rio\s+/i, 'Rio ');
}

function normalizeStatusLabel(rawStatus?: string | null, hasValue?: boolean): string {
  if (!hasValue) return 'OFFLINE';
  const up = String(rawStatus || '').toUpperCase();
  if (up.includes('TRANSBORD') || up.includes('ALERTA M')) return 'ALERTA MÁXIMO';
  if (up.includes('ALERTA')) return 'ALERTA';
  if (up.includes('ATEN')) return 'ATENÇÃO';
  if (up.includes('VIGIL')) return 'VIGILÂNCIA';
  if (up.includes('NORMAL')) return 'NORMAL';
  return up || 'VIGILÂNCIA';
}

function normalizeTrendLabel(rawTrend?: string | null): string {
  const low = String(rawTrend || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (low.includes('subind')) return 'Subindo';
  if (low.includes('descend')) return 'Descendo';
  return 'Estável';
}

function buildNormalizedEntry(params: {
  key: string;
  nome: string;
  municipio: string;
  cursoRaw: string;
  codigo?: string;
  nivelRaw?: string | number | null;
  nivel15Raw?: string | number | null;
  statusRaw?: string | null;
  tendenciaRaw?: string | null;
  leitura?: string | null;
  atencaoRaw?: string | null;
  alertaRaw?: string | null;
  transbordoRaw?: string | null;
  pctRaw?: number | null;
  chuva24Raw?: string | number | null;
  chuva96Raw?: string | number | null;
  link?: string | null;
}): BasinStationNormalized {
  const ref = OFFICIAL_INEA_THRESHOLDS[params.key];
  const nivelNum = parseNumericMeters(params.nivelRaw);
  const nivel15Num = parseNumericMeters(params.nivel15Raw);
  const hasValue = nivelNum !== null;

  const atencaoNum = ref?.atencao ?? parseNumericMeters(params.atencaoRaw);
  const alertaNum = ref?.alerta ?? parseNumericMeters(params.alertaRaw);
  const transbordoNum = ref?.transborda ?? parseNumericMeters(params.transbordoRaw);

  const pctCalha =
    hasValue && transbordoNum && transbordoNum > 0
      ? Math.max(0, Math.round((nivelNum / transbordoNum) * 100))
      : hasValue && typeof params.pctRaw === 'number' && Number.isFinite(params.pctRaw)
        ? params.pctRaw
        : null;

  const folgaNum = hasValue && transbordoNum !== null ? transbordoNum - nivelNum : null;
  const folgaTransbordoTxt =
    folgaNum === null
      ? null
      : folgaNum >= 0
        ? `Folga +${folgaNum.toFixed(2)} m`
        : `Acima +${Math.abs(folgaNum).toFixed(2)} m`;

  const rawLink = String(params.link || '').trim();
  const cleanLink = rawLink.includes('../alertadecheias/')
    ? `https://alertadecheias.inea.rj.gov.br/alertadecheias/${rawLink.split('../alertadecheias/')[1]}`
    : rawLink || 'https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php';

  return {
    key: params.key,
    nome: params.nome,
    municipio: params.municipio,
    curso: formatCursoLabel(params.cursoRaw),
    codigo: String(params.codigo || '').trim(),
    nivelNum,
    cotaTxt: hasValue ? `${nivelNum.toFixed(2)} m` : 'Sem leitura',
    cota15mTxt: nivel15Num !== null ? `${nivel15Num.toFixed(2)} m` : null,
    status: normalizeStatusLabel(params.statusRaw, hasValue),
    tendencia: normalizeTrendLabel(params.tendenciaRaw),
    leitura: String(params.leitura || '--').trim(),
    leituraMs: parseBrDateTimeMs(params.leitura),
    atencaoNum,
    alertaNum,
    transbordoNum,
    atencaoTxt: atencaoNum !== null ? `${atencaoNum.toFixed(2)} m` : '--',
    alertaTxt: alertaNum !== null ? `${alertaNum.toFixed(2)} m` : '--',
    transbordoTxt: transbordoNum !== null ? `${transbordoNum.toFixed(2)} m` : '--',
    pctCalha,
    folgaTransbordoTxt,
    chuva24h: parseNumericMeters(params.chuva24Raw),
    chuva96h: parseNumericMeters(params.chuva96Raw),
    link: cleanLink,
  };
}

/**
 * Unifica estacoes oficiais INEA da bacia RH-VIII a partir de inea_cheias.json,
 * inea_macae_ostras.json e telemetria em tempo real do Rio Jundia, mantendo a leitura mais nova.
 */
export function normalizeBasinStations(
  ineaCheias?: IneaCheiasStation[] | null,
  ineaMacaeOstras?: IneaMacaeOstrasDataset | null,
  rj?: RioJundiaData | null
): BasinStationNormalized[] {
  const byKey = new Map<string, BasinStationNormalized>();

  const upsert = (entry: BasinStationNormalized) => {
    const prev = byKey.get(entry.key);
    if (!prev) {
      byKey.set(entry.key, entry);
      return;
    }
    const prevHas = prev.nivelNum !== null;
    const nextHas = entry.nivelNum !== null;
    if (nextHas && !prevHas) {
      byKey.set(entry.key, entry);
      return;
    }
    if (!nextHas && prevHas) return;
    if (entry.leituraMs > prev.leituraMs) {
      byKey.set(entry.key, {
        ...prev,
        ...entry,
        codigo: entry.codigo || prev.codigo,
        chuva96h: entry.chuva96h ?? prev.chuva96h,
        link: entry.link || prev.link,
      });
    } else if (entry.leituraMs === prev.leituraMs) {
      byKey.set(entry.key, {
        ...entry,
        ...prev,
        codigo: prev.codigo || entry.codigo,
        chuva96h: prev.chuva96h ?? entry.chuva96h,
        cota15mTxt: prev.cota15mTxt || entry.cota15mTxt,
      });
    }
  };

  if (Array.isArray(ineaMacaeOstras?.todas_estacoes)) {
    for (const s of ineaMacaeOstras.todas_estacoes) {
      const key = basinStationKey(s.estacao);
      if (!key) continue;
      upsert(
        buildNormalizedEntry({
          key,
          nome: s.estacao,
          municipio: s.municipio,
          cursoRaw: s.curso_agua,
          codigo: s.codigo,
          nivelRaw: s.nivel_atual_m,
          nivel15Raw: s.nivel_15min_m,
          statusRaw: s.status || s.status_bruto,
          tendenciaRaw: s.tendencia,
          leitura: s.leitura,
          atencaoRaw: s.cota_atencao,
          alertaRaw: s.cota_alerta,
          transbordoRaw: s.cota_transborda,
          pctRaw: s.porcentagem_calha,
          chuva24Raw: s.chuva_24h_mm,
          chuva96Raw: s.chuva_96h_mm,
          link: s.link,
        })
      );
    }
  }

  if (Array.isArray(ineaCheias)) {
    for (const s of ineaCheias) {
      const key = basinStationKey(s.nome_estacao);
      if (!key) continue;
      upsert(
        buildNormalizedEntry({
          key,
          nome: s.nome_estacao,
          municipio: s.municipio,
          cursoRaw: s.curso_dagua,
          codigo: s.codigo,
          nivelRaw: s.nivel_rio,
          nivel15Raw: s.nivel_15min,
          statusRaw: s.status,
          tendenciaRaw: s.tendencia,
          leitura: s.ultima_leitura,
          atencaoRaw: s.cota_atencao,
          alertaRaw: s.cota_alerta,
          transbordoRaw: s.cota_transborda,
          pctRaw: s.porcentagem_calha,
          chuva24Raw: s.chuva_24h,
          chuva96Raw: s.chuva_96h,
          link: s.link,
        })
      );
    }
  }

  if (rj && rj.nivel_rio) {
    upsert(
      buildNormalizedEntry({
        key: 'jundia',
        nome: 'Jundiá',
        municipio: 'Rio das Ostras',
        cursoRaw: 'rio Jundiá',
        codigo: '2241036',
        nivelRaw: rj.nivel_rio,
        statusRaw: rj.status_rio,
        tendenciaRaw: rj.tendencia_rio,
        leitura: rj.ultima_leitura,
        atencaoRaw: rj.cota_atencao,
        alertaRaw: rj.cota_alerta,
        transbordoRaw: rj.cota_transbordo,
        pctRaw: rj.alerta_maximo_pct,
        chuva24Raw: rj.chuva_pluvio_24h,
        chuva96Raw: rj.chuva_pluvio_96h,
        link: rj.url || 'https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html',
      })
    );
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const aHas = a.nivelNum !== null ? 1 : 0;
    const bHas = b.nivelNum !== null ? 1 : 0;
    if (bHas !== aHas) return bHas - aHas;
    const pctDiff = (b.pctCalha ?? -1) - (a.pctCalha ?? -1);
    if (pctDiff !== 0) return pctDiff;
    return (b.nivelNum ?? -1) - (a.nivelNum ?? -1);
  });
}

const COTA_TONE_TABLE: Record<string, CotaToneStyle> = {
  'ALERTA MÁXIMO': {
    label: 'ALERTA MÁXIMO',
    badgeCls: 'bg-rose-500/15 text-rose-700 border-rose-500/35 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/40',
    valueCls: 'text-rose-700 dark:text-rose-400',
    barCls: 'bg-rose-500',
    dotCls: 'bg-rose-500',
  },
  ALERTA: {
    label: 'ALERTA',
    badgeCls: 'bg-orange-500/15 text-orange-800 border-orange-500/35 dark:bg-orange-500/20 dark:text-orange-300 dark:border-orange-500/40',
    valueCls: 'text-orange-700 dark:text-orange-400',
    barCls: 'bg-orange-500',
    dotCls: 'bg-orange-500',
  },
  ATENÇÃO: {
    label: 'ATENÇÃO',
    badgeCls: 'bg-[#FF8244]/15 text-[#9A3412] border-[#FF8244]/40 dark:bg-[#FF8244]/20 dark:text-[#FFAD85] dark:border-[#FF8244]/40',
    valueCls: 'text-[#B45309] dark:text-[#FF9E6D]',
    barCls: 'bg-[#FF8244]',
    dotCls: 'bg-[#FF8244]',
  },
  VIGILÂNCIA: {
    label: 'VIGILÂNCIA',
    badgeCls: 'bg-[#3A73BA]/12 text-[#1E40AF] border-[#3A73BA]/30 dark:bg-[#3A73BA]/25 dark:text-sky-300 dark:border-[#3A73BA]/45',
    valueCls: 'text-[#14213D] dark:text-white',
    barCls: 'bg-[#3A73BA]',
    dotCls: 'bg-[#3A73BA]',
  },
  NORMAL: {
    label: 'NORMAL',
    badgeCls: 'bg-emerald-500/12 text-emerald-800 border-emerald-500/30 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40',
    valueCls: 'text-[#14213D] dark:text-white',
    barCls: 'bg-emerald-500',
    dotCls: 'bg-emerald-500',
  },
  OFFLINE: {
    label: 'SEM LEITURA',
    badgeCls: 'bg-slate-200/70 text-slate-600 border-slate-300 dark:bg-slate-700/50 dark:text-slate-300 dark:border-slate-600',
    valueCls: 'text-slate-500 dark:text-[#E5E5E5]/60',
    barCls: 'bg-slate-400',
    dotCls: 'bg-slate-400',
  },
};

export function getCotaToneClasses(status: string, hasValue: boolean): CotaToneStyle {
  if (!hasValue) return COTA_TONE_TABLE.OFFLINE;
  return COTA_TONE_TABLE[status] || COTA_TONE_TABLE.VIGILÂNCIA;
}

/**
 * Estima a altura astronomica atual da mare por interpolacao harmonica cosseno
 * entre os dois extremos consecutivos da Tabua de Mares CHM (Terminal Imbetiba).
 */
export function computeCurrentTideEstimate(tabuaMares?: TabuaMares | null): CurrentTideEstimate | null {
  const dias = tabuaMares?.dias;
  if (!Array.isArray(dias) || dias.length === 0) return null;

  const events: Array<{ ms: number; tipo: string; hora: string; altura: number }> = [];
  for (const d of dias) {
    if (!d?.data_iso || !Array.isArray(d.eventos)) continue;
    for (const ev of d.eventos) {
      if (!ev?.hora || typeof ev.altura !== 'number') continue;
      const ms = Date.parse(`${d.data_iso}T${ev.hora}:00-03:00`);
      if (Number.isFinite(ms)) {
        events.push({ ms, tipo: String(ev.tipo || ''), hora: ev.hora, altura: ev.altura });
      }
    }
  }
  if (events.length < 2) return null;
  events.sort((a, b) => a.ms - b.ms);

  const nowMs = Date.now();
  let prev = events[0];
  let next = events[events.length - 1];

  for (let i = 0; i < events.length - 1; i++) {
    if (events[i].ms <= nowMs && nowMs <= events[i + 1].ms) {
      prev = events[i];
      next = events[i + 1];
      break;
    }
  }
  if (nowMs < events[0].ms || nowMs > events[events.length - 1].ms) return null;

  const span = Math.max(1, next.ms - prev.ms);
  const frac = Math.min(1, Math.max(0, (nowMs - prev.ms) / span));
  const currentHeightM =
    (prev.altura + next.altura) / 2 - ((next.altura - prev.altura) / 2) * Math.cos(Math.PI * frac);

  return {
    currentHeightM: Number(currentHeightM.toFixed(2)),
    phase: next.altura >= prev.altura ? 'Enchente' : 'Vazante',
    nextEvent: {
      tipo: next.tipo,
      hora: next.hora,
      altura: next.altura,
    },
  };
}
