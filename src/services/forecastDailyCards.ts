export type ForecastCardIconKind =
  | 'sun-storm'
  | 'sun-rain'
  | 'sun-drizzle'
  | 'partly-cloudy'
  | 'clear'
  | 'storm'
  | 'rain'
  | 'drizzle'
  | 'cloudy';

export interface DailyCardViewModel {
  idx: number;
  diaRaw: string;
  shortWeek: string;
  shortDate: string;
  isToday: boolean;
  isTomorrow: boolean;
  hasAlert: boolean;
  alertTitle: string | null;
  iconKind: ForecastCardIconKind;
  hasSun: boolean;
  rainMm: number | null;
  rainMmLabel: string;
  rainProb: number | null;
  gustLabel: string | null;
  waveLabel: string | null;
  tempMin: number | null;
  tempMax: number | null;
  barLeftPct: number;
  barWidthPct: number;
}

function parseNumberCommaOrDot(raw?: string | number | null): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw).replace(',', '.').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseDayTempRange(
  tempStr?: string | null,
  omMin?: number,
  omMax?: number
): { min: number | null; max: number | null } {
  if (tempStr) {
    const m = tempStr.match(/(-?\d+(?:[.,]\d+)?)\s*°?\s*a\s*(-?\d+(?:[.,]\d+)?)/i);
    if (m) {
      const a = parseNumberCommaOrDot(m[1]);
      const b = parseNumberCommaOrDot(m[2]);
      if (a !== null && b !== null) {
        return { min: Math.round(Math.min(a, b)), max: Math.round(Math.max(a, b)) };
      }
    }
  }
  const fMin = typeof omMin === 'number' && Number.isFinite(omMin) ? Math.round(omMin) : null;
  const fMax = typeof omMax === 'number' && Number.isFinite(omMax) ? Math.round(omMax) : null;
  return { min: fMin, max: fMax };
}

function parseCompactGust(ventoStr?: string | null, fallbackStr?: string | null): string | null {
  const src = `${ventoStr || ''} ${fallbackStr || ''}`;
  const m =
    src.match(/rajadas?\s*(?:de\s*)?(?:at[eé]\s*)?(\d+)\s*km\/h/i) ||
    src.match(/(\d+)\s*km\/h/i);
  return m ? `${m[1]} km/h` : null;
}

function parseCompactWave(marStr?: string | null): string | null {
  if (!marStr) return null;
  const m = marStr.match(/(\d+(?:[.,]\d+)?)\s*a\s*(\d+(?:[.,]\d+)?)\s*m/i);
  if (m) {
    const a = m[1].replace('.', ',');
    const b = m[2].replace('.', ',');
    return a === b ? `${a}m` : `${a}–${b}m`;
  }
  const mSingle = marStr.match(/(\d+(?:[.,]\d+)?)\s*m/i);
  return mSingle ? `${mSingle[1].replace('.', ',')}m` : null;
}

export interface TurnoForecastBrief {
  data_iso?: string;
  turno_label?: string;
  turno?: string;
  tempo_icone?: string;
  condicao_resumo?: string;
  tempo_desc?: string;
}

function detectDaytimeSunSignal(
  dItem: any,
  turnosDia: TurnoForecastBrief[],
  rainProb: number | null
): boolean {
  const dayTurnos = turnosDia.filter((t) => /manh|tarde/i.test(`${t.turno_label || ''} ${t.turno || ''}`));
  if (dayTurnos.some((t) => t.tempo_icone === 'sun' || t.tempo_icone === 'cloud-sun')) {
    return true;
  }

  const narrative = [
    dItem?.subtitulo,
    dItem?.pilares?.ceu?.val,
    Array.isArray(dItem?.informe_populacao) ? dItem.informe_populacao.slice(0, 2).join(' ') : '',
    dItem?.descricao,
    ...dayTurnos.map((t) => `${t.condicao_resumo || ''} ${t.tempo_desc || ''}`),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\bsem sol\b|encoberto o dia todo/.test(narrative)) return false;

  if (/\bsol\b|predom[íi]nio de sol|abertura|poucas nuvens|c[ée]u claro|parcialmente nublado|nebulosidade vari[aá]vel/.test(narrative)) {
    return true;
  }

  const hasPreFrontalSunHeat =
    /antes do aumento da nebulosidade|antes do aumento das nuvens|calor ao longo do dia.*a partir da tarde/.test(narrative);
  if (hasPreFrontalSunHeat && !dItem?.alerta_inmet_id && (rainProb === null || rainProb < 92)) {
    return true;
  }

  return false;
}

function classifyWeatherIconKind(
  dItem: any,
  rainMm: number | null,
  rainProb: number | null,
  turnosDia: TurnoForecastBrief[]
): { kind: ForecastCardIconKind; hasSun: boolean } {
  const headline = `${dItem?.intensidade_chuva || ''} ${dItem?.subtitulo || ''}`.toLowerCase();
  const hasSun = detectDaytimeSunSignal(dItem, turnosDia, rainProb);
  const hasStormText = /tempestade|trovoad|raios|granizo/.test(headline);

  if (hasStormText || Boolean(dItem?.alerta_inmet_id)) {
    return { kind: hasSun ? 'sun-storm' : 'storm', hasSun };
  }
  if (rainMm !== null && rainMm >= 3.0) {
    return { kind: hasSun ? 'sun-rain' : 'rain', hasSun };
  }
  if ((rainMm !== null && rainMm >= 0.3) || (rainProb !== null && rainProb >= 45)) {
    return { kind: hasSun ? 'sun-drizzle' : 'drizzle', hasSun };
  }
  if (/encoberto|nublado/.test(headline) && !hasSun) {
    return { kind: 'cloudy', hasSun: false };
  }
  if (hasSun && /nuvens|parcialmente/.test(headline)) {
    return { kind: 'partly-cloudy', hasSun: true };
  }
  return { kind: hasSun ? 'clear' : 'partly-cloudy', hasSun };
}

/**
 * Constroi os modelos de resumo para os cards horizontais da Previsao Diaria (7/8 dias),
 * garantindo alinhamento exato de temperaturas, chuva, rajadas, ondas, sol e alertas com o detalhamento abaixo.
 */
export function buildDailyForecastCardModels(
  diasResumo: any[],
  previstoPorDia: any[] | undefined,
  dailyOmMin: number[] | undefined,
  dailyOmMax: number[] | undefined,
  getDayMeta: (diaStr: string) => {
    shortWeek: string;
    shortDate: string;
    isToday: boolean;
    isTomorrow: boolean;
  },
  boletimTurnos?: TurnoForecastBrief[]
): DailyCardViewModel[] {
  if (!Array.isArray(diasResumo) || diasResumo.length === 0) return [];

  const turnosByDate = new Map<string, TurnoForecastBrief[]>();
  if (Array.isArray(boletimTurnos)) {
    for (const row of boletimTurnos) {
      const k = row?.data_iso;
      if (!k) continue;
      const arr = turnosByDate.get(k) || [];
      arr.push(row);
      turnosByDate.set(k, arr);
    }
  }

  const rawList = diasResumo.map((d, idx) => {
    const meta = getDayMeta(d.dia);
    const prevObj = Array.isArray(previstoPorDia) ? previstoPorDia[idx] : undefined;
    const chuvaPilarVal: string = d?.pilares?.chuva?.val || '';

    let rainMm = parseNumberCommaOrDot(prevObj?.chuva_media_modelos_mm);
    if (rainMm === null) {
      const mMm = chuvaPilarVal.match(/(\d+(?:[.,]\d+)?)\s*mm/i);
      if (mMm) rainMm = parseNumberCommaOrDot(mMm[1]);
    }

    let rainProb = parseNumberCommaOrDot(
      prevObj?.probabilistico?.probabilidade_pct ?? prevObj?.chuva_prob_pct
    );
    if (rainProb === null) {
      const mProb = chuvaPilarVal.match(/(\d+)\s*%/);
      if (mProb) rainProb = parseNumberCommaOrDot(mProb[1]);
    }

    const temps = parseDayTempRange(
      d?.pilares?.temp?.val,
      dailyOmMin?.[idx],
      dailyOmMax?.[idx]
    );

    const badgeUp = String(d?.badge || '').toUpperCase();
    const hasAlert =
      badgeUp.includes('AVISO') ||
      badgeUp.includes('ATENÇÃO') ||
      badgeUp.includes('ALERTA') ||
      badgeUp.includes('MÁXIMO') ||
      d?.badge_tipo === 'warning' ||
      d?.badge_tipo === 'danger' ||
      Boolean(d?.alerta_inmet_id);

    const alertTitle = d?.alerta_inmet_id
      ? `${d?.alerta_inmet_desc || 'Alerta INMET'} nº ${d.alerta_inmet_id}`
      : hasAlert
        ? d?.badge || 'Atenção meteorológica / marítima'
        : null;

    return {
      idx,
      diaRaw: String(d?.dia || ''),
      shortWeek: meta.isToday ? 'Hoje' : meta.shortWeek,
      shortDate: meta.shortDate || '--/--',
      isToday: meta.isToday,
      isTomorrow: meta.isTomorrow,
      hasAlert,
      alertTitle,
      ...(() => {
        const ic = classifyWeatherIconKind(d, rainMm, rainProb, turnosByDate.get(d?.data_iso) || []);
        return { iconKind: ic.kind, hasSun: ic.hasSun };
      })(),
      rainMm,
      rainMmLabel: rainMm !== null ? `${rainMm.toFixed(1).replace('.', ',')} mm` : '--',
      rainProb: rainProb !== null ? Math.round(rainProb) : null,
      gustLabel: parseCompactGust(
        d?.pilares?.vento?.val,
        d?.inspecao_tempo_severo?.vento?.rajada_faixa
      ),
      waveLabel: parseCompactWave(d?.pilares?.mar?.val),
      tempMin: temps.min,
      tempMax: temps.max,
    };
  });

  const validMins = rawList.map((r) => r.tempMin).filter((n): n is number => n !== null);
  const validMaxs = rawList.map((r) => r.tempMax).filter((n): n is number => n !== null);
  const globalMin = validMins.length > 0 ? Math.min(...validMins) : 18;
  const globalMax = validMaxs.length > 0 ? Math.max(...validMaxs) : 32;
  const span = Math.max(1, globalMax - globalMin);

  return rawList.map((item) => {
    const tMin = item.tempMin ?? globalMin;
    const tMax = item.tempMax ?? tMin;
    const leftPct = Math.max(0, Math.min(86, ((tMin - globalMin) / span) * 100));
    const widthPct = Math.max(14, Math.min(100 - leftPct, ((tMax - tMin) / span) * 100));
    return {
      ...item,
      barLeftPct: Number(leftPct.toFixed(1)),
      barWidthPct: Number(widthPct.toFixed(1)),
    };
  });
}
export function splitPillarParenDetail(raw?: string | null): {
  headline: string;
  detail: string | null;
} {
  const s = String(raw || '').trim();
  if (!s) return { headline: '--', detail: null };
  const m = s.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (m && m[1].trim()) {
    return {
      headline: m[1].replace(/\s*•\s*/g, ' · ').trim(),
      detail: m[2].trim(),
    };
  }
  return { headline: s.replace(/\s*•\s*/g, ' · '), detail: null };
}
