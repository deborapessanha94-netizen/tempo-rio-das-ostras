/**
 * Utilitários padronizados de fuso horário para o frontend do TEMPO em Rio das Ostras.
 *
 * Regras:
 * - Todos os horários locais são exibidos em America/Sao_Paulo (BRT, UTC-3),
 *   independentemente do fuso configurado no navegador/dispositivo do visitante.
 * - Carimbos ISO com offset explícito ('Z', '+00:00', '-03:00') são respeitados exatamente.
 * - Carimbos legados sem offset ('YYYY-MM-DD HH:MM:SS' ou 'DD/MM/YYYY HH:MM') são
 *   interpretados explicitamente como BRT (-03:00), nunca como UTC ou hora local do browser.
 */

export const BRT_TIMEZONE = 'America/Sao_Paulo';
export const BRT_OFFSET = '-03:00';

export interface BrtDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateIso: string; // YYYY-MM-DD
  brShort: string; // DD/MM/YYYY
  hhmm: string; // HH:MM
  brtStr: string; // DD/MM/YYYY HH:MM:SS
}

/**
 * Converte timestamp ISO (com ou sem offset), formato brasileiro (DD/MM/YYYY HH:MM[:SS])
 * ou data isolada (YYYY-MM-DD) para epoch UTC em milissegundos. Retorna 0 se inválido.
 */
export function parseTimestampBrtOrUtcMs(val?: string | number | null): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  const raw = String(val).trim();
  if (!raw) return 0;

  let explicitOffset: string | null = null;
  let s = raw.replace(/\s+às\s+/i, ' ');
  if (/\bUTC\s*$/i.test(s)) {
    explicitOffset = 'Z';
    s = s.replace(/\s*\bUTC\s*$/i, '').trim();
  } else if (/\bBRT\s*$/i.test(s)) {
    explicitOffset = BRT_OFFSET;
    s = s.replace(/\s*\bBRT\s*$/i, '').trim();
  }

  // Formato brasileiro: DD/MM/YYYY [HH:MM[:SS]]
  const mBr = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (mBr) {
    const [, dd, mm, yyyy, hh = '00', mi = '00', ss = '00'] = mBr;
    const off = explicitOffset || BRT_OFFSET;
    const ms = Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}${off}`);
    return Number.isNaN(ms) ? 0 : ms;
  }

  // Data isolada: YYYY-MM-DD -> meia-noite BRT (ou UTC se marcado explicitamente)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const off = explicitOffset || BRT_OFFSET;
    const ms = Date.parse(`${s}T00:00:00${off}`);
    return Number.isNaN(ms) ? 0 : ms;
  }

  // ISO com offset explícito (Z, +HH:MM, -HH:MM, +HHMM, -HHMM)
  const hasOffset = /(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(s);
  if (hasOffset) {
    const normalized = s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s;
    const ms = Date.parse(normalized);
    return Number.isNaN(ms) ? 0 : ms;
  }

  // ISO sem offset: YYYY-MM-DD[T ]HH:MM[:SS[.fff]] -> assume BRT (-03:00)
  const mIsoNaive = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}(?:\.\d+)?))?$/);
  if (mIsoNaive) {
    const [, datePart, hmPart, secPart = '00'] = mIsoNaive;
    const off = explicitOffset || BRT_OFFSET;
    const ms = Date.parse(`${datePart}T${hmPart}:${secPart}${off}`);
    return Number.isNaN(ms) ? 0 : ms;
  }

  // Fallback para RFC-2822 ou formatos nativos reconhecidos pelo Date.parse
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Extrai componentes de data e hora em America/Sao_Paulo (BRT) a partir de epoch ms.
 */
export function getBrtDateParts(nowMs: number = Date.now()): BrtDateParts {
  const dt = new Date(nowMs);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: BRT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    const yyyy = get('year');
    const mm = get('month');
    const dd = get('day');
    const hrNum = Number(get('hour')) % 24;
    const hh = String(Number.isFinite(hrNum) ? hrNum : 0).padStart(2, '0');
    const mi = get('minute');
    const ss = get('second');
    return {
      year: Number(yyyy),
      month: Number(mm),
      day: Number(dd),
      hour: Number(hh),
      minute: Number(mi),
      second: Number(ss),
      dateIso: `${yyyy}-${mm}-${dd}`,
      brShort: `${dd}/${mm}/${yyyy}`,
      hhmm: `${hh}:${mi}`,
      brtStr: `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`,
    };
  } catch {
    const d = new Date(nowMs - 3 * 3600_000);
    const yyyy = String(d.getUTCFullYear());
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return {
      year: Number(yyyy),
      month: Number(mm),
      day: Number(dd),
      hour: Number(hh),
      minute: Number(mi),
      second: Number(ss),
      dateIso: `${yyyy}-${mm}-${dd}`,
      brShort: `${dd}/${mm}/${yyyy}`,
      hhmm: `${hh}:${mi}`,
      brtStr: `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`,
    };
  }
}

/**
 * Formata um carimbo em horário local BRT (ex.: "21/12/2026 16:30 BRT").
 */
export function formatBrtDateTime(
  ts?: string | number | null,
  includeSeconds = false
): string {
  const ms = parseTimestampBrtOrUtcMs(ts);
  if (!ms) return '--';
  const p = getBrtDateParts(ms);
  return includeSeconds
    ? `${p.brShort} ${p.hhmm}:${String(p.second).padStart(2, '0')} BRT`
    : `${p.brShort} ${p.hhmm} BRT`;
}

/**
 * Formata horário de carta sinótica / rodada numérica exibindo UTC e equivalente exato em BRT.
 */
export function formatUtcAndBrtRound(ts?: string | number | null): string {
  const ms = parseTimestampBrtOrUtcMs(ts);
  if (!ms) return '--';
  const u = new Date(ms);
  const uDd = String(u.getUTCDate()).padStart(2, '0');
  const uMm = String(u.getUTCMonth() + 1).padStart(2, '0');
  const uHh = String(u.getUTCHours()).padStart(2, '0');
  const uMi = String(u.getUTCMinutes()).padStart(2, '0');
  const uDateIso = `${u.getUTCFullYear()}-${uMm}-${uDd}`;

  const b = getBrtDateParts(ms);
  const bDd = String(b.day).padStart(2, '0');
  const bMm = String(b.month).padStart(2, '0');

  if (b.dateIso === uDateIso) {
    return `${uDd}/${uMm} ${uHh}:${uMi} UTC (${b.hhmm} BRT)`;
  }
  return `${uDd}/${uMm} ${uHh}:${uMi} UTC (${bDd}/${bMm} ${b.hhmm} BRT)`;
}

/**
 * Calcula a idade de um carimbo em minutos (>= 0) em relação a nowMs.
 */
export function computeDataAgeMinutes(
  ts?: string | number | null,
  nowMs: number = Date.now()
): number | null {
  const ms = parseTimestampBrtOrUtcMs(ts);
  if (!ms) return null;
  return Math.max(0, Math.round(((nowMs - ms) / 60_000) * 10) / 10);
}
