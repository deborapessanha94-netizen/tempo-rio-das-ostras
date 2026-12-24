import type {
  AcumuladosDataset,
  BoletimMetadata,
  BoletimTurnoRow,
  GlobalNwpDataset,
  InmetAviso,
} from './siteData';
import { distributeTenthsExact, SHIFT_HOURLY_WEIGHTS } from './forecastHarmonizer';
import { getBrtDateParts } from './timezoneUtils';

const SHIFTS = [
  { name: 'Madrugada', startH: 0, endH: 6 },
  { name: 'Manhã', startH: 6, endH: 12 },
  { name: 'Tarde', startH: 12, endH: 18 },
  { name: 'Noite', startH: 18, endH: 24 },
] as const;

export interface RainSourceDayBreakdown {
  inmet_cosmo_meteograma_mm?: number | null;
  inmet_cosmo_rodada?: string | null;
  inmet_vime_cosmo28_mm?: number | null;
  inmet_vime_cosmo28_1h_mm?: number | null;
  inmet_vime_cosmo28_faixa?: string | null;
  inmet_vime_cosmo7_mm?: number | null;
  inmet_vime_cosmo7_6h_mm?: number | null;
  inmet_vime_cosmo7_faixa?: string | null;
  inmet_vime_pwat_mm?: number | null;
  inmet_vime_pwat_faixa?: string | null;
  inmet_vime_cape_jkg?: number | null;
  inmet_vime_cape_faixa?: string | null;
  vime_dia?: Record<string, any> | null;
  cptec_chuva_intensa?: string | null;
  cptec_chuva_intensa_nivel?: number | null;
  cptec_tempo_severo?: string | null;
  cptec_tempo_severo_nivel?: number | null;
  cptec_prob_50mm_7d_pct?: number | null;
  cptec_tmax_ext_c?: number | null;
  cptec_tmin_ext_c?: number | null;
  cptec_ur_min_ext_pct?: number | null;
  cptec_wrf_mm?: number | null;
  cptec_multimodel_mm?: number | null;
  cptec_multimodel_prob_pct?: number | null;
  cptec_multimodel_horas?: number | null;
  cptec_municipal_mm?: number | null;
  cptec_municipal_prob_pct?: number | null;
  cptec_municipal_valido_hoje?: boolean | null;
  cptec_prob_p05_pct?: number | null;
  inmet_resumo?: string | null;
  inmet_aviso_id?: string | number | null;
  inmet_aviso_cor?: string | null;
  inmet_aviso_desc?: string | null;
  inea_faixa_municipio_mm?: string | null;
  inea_faixa_bacia_mm?: string | null;
  inea_referencia_mm?: number | null;
  inea_radartool_estagio?: string | null;
  ecmwf_ifs_mm?: number | null;
  ecmwf_ifs_prob_pct?: number | null;
  gfs_mm?: number | null;
  gfs_prob_pct?: number | null;
  icon_mm?: number | null;
  icon_prob_pct?: number | null;
  observado_hoje_media_mm?: number | null;
  observado_hoje_max_mm?: number | null;
  restante_previsto_hoje_mm?: number | null;
  restante_modelos_globais_mm?: number | null;
}

export interface ProbabilisticRainStats {
  p25_mm: number;
  p50_mm: number;
  p75_mm: number;
  p90_teto_mm: number;
  probabilidade_pct: number;
  qtd_fontes_numericas: number;
}

export interface LiveConsensusInputs {
  boletimMeta: (BoletimMetadata & Record<string, any>) | null;
  boletimOficial: BoletimTurnoRow[] | null;
  acumulados: AcumuladosDataset | null;
  inmetAvisosFile: InmetAviso[] | null;
  liveInmetForecast: Record<string, any> | null;
  liveInmetAvisosRaw: { hoje?: any[]; futuro?: any[] } | null;
  liveCptecHoje: Record<string, any> | null;
  liveCptecNext: Array<Record<string, any>> | null;
  liveGlobalNwp?: GlobalNwpDataset | null;
}

export interface LiveConsensusResult {
  boletimMeta: (BoletimMetadata & Record<string, any>) | null;
  boletimOficial: BoletimTurnoRow[] | null;
  inmetAvisos: InmetAviso[] | null;
}

function formatIsoToBr(isoStr?: string | null): string {
  if (!isoStr || isoStr.length < 10) return '';
  const [dPart, tPart] = isoStr.replace('T', ' ').split(' ');
  const parts = dPart.split('-');
  if (parts.length !== 3) return isoStr;
  const hhmm = tPart ? tPart.slice(0, 5) : '';
  return hhmm ? `${parts[2]}/${parts[1]}/${parts[0]} às ${hhmm}` : `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function classifyInmetLevel(desc?: string | null): number {
  if (!desc) return 0;
  const dl = desc.toLowerCase();
  if (dl.includes('trovoad') || dl.includes('tempestade') || dl.includes('chuva forte')) return 3;
  if (dl.includes('pancada')) return 2;
  if (dl.includes('chuva') || dl.includes('chuvisco') || dl.includes('garoa')) {
    return dl.includes('isolada') || dl.includes('possibilidade') ? 1 : 2;
  }
  return 0;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export interface PlanconRainClassification {
  titulo: string;
  curto: string;
  nivel: string;
  tone: 'normal' | 'observacao' | 'atencao' | 'alerta' | 'maximo';
  regra: string;
}

/**
 * Classifica o volume diário (mm/24h) integrando os níveis operacionais do PLANCON
 * de Rio das Ostras (Tabelas 8 e 9, págs. 22–23; PLANCON El Niño Tabelas 4 e 5, págs. 32–38):
 * - Até 20 mm (Geo) / 30 mm (Hidro): Nível I • Normalidade (< 0,2 sem chuva · 0,2–1 muito fraca · 1–10 fraca · 10–15 fraca a moderada · 15–20 moderada)
 * - 20 a < 70 mm (Geo 20–70 / Hidro 30–70): Nível II • Observação (20–50 moderada · 50–70 moderada a forte)
 * - 70 a < 100 mm: Nível III • Atenção (Chuva significativa / intensa -> Chuva forte)
 * - 100 a 130 mm: Nível IV • Alerta (Chuva muito forte)
 * - > 130 mm: Nível V • Alerta Máximo (Chuva muito forte / extrema)
 */
export function classifyRainPlancon(chuvaMm: number): PlanconRainClassification {
  const mm = Number.isFinite(chuvaMm) ? Math.max(0, chuvaMm) : 0;
  if (mm > 130) {
    return {
      titulo: 'Chuva muito forte',
      curto: 'Extrema',
      nivel: 'Nível V — Alerta Máximo',
      tone: 'maximo',
      regra: '> 130 mm/24h (PLANCON)',
    };
  }
  if (mm >= 100) {
    return {
      titulo: 'Chuva muito forte',
      curto: 'Muito Forte',
      nivel: 'Nível IV — Alerta',
      tone: 'alerta',
      regra: '100 a 130 mm/24h (PLANCON)',
    };
  }
  if (mm >= 70) {
    return {
      titulo: 'Chuva forte',
      curto: 'Forte',
      nivel: 'Nível III — Atenção',
      tone: 'atencao',
      regra: '70 a 100 mm/24h (PLANCON)',
    };
  }
  if (mm >= 50) {
    return {
      titulo: 'Chuva moderada a forte',
      curto: 'Moderada a Forte',
      nivel: 'Nível II — Observação',
      tone: 'observacao',
      regra: '50 a < 70 mm/24h (PLANCON Hidro/Geo)',
    };
  }
  if (mm >= 20) {
    return {
      titulo: 'Chuva moderada',
      curto: 'Moderada',
      nivel: 'Nível II — Observação',
      tone: 'observacao',
      regra: mm >= 30 ? '30 a 70 mm/24h (PLANCON Hidro/Geo)' : '20 a 30 mm/24h (PLANCON Geo)',
    };
  }
  if (mm >= 15) {
    return {
      titulo: 'Chuva moderada',
      curto: 'Moderada',
      nivel: 'Nível I — Normalidade',
      tone: 'normal',
      regra: '15 a < 20 mm/24h (limítrofe ao Nível II PLANCON Geo)',
    };
  }
  if (mm >= 10) {
    return {
      titulo: 'Chuva fraca a moderada',
      curto: 'Fraca a Moderada',
      nivel: 'Nível I — Normalidade',
      tone: 'normal',
      regra: '10 a < 15 mm/24h (PLANCON Normalidade)',
    };
  }
  if (mm >= 1.0) {
    return {
      titulo: 'Chuva fraca',
      curto: 'Fraca',
      nivel: 'Nível I — Normalidade',
      tone: 'normal',
      regra: '1 a < 10 mm/24h (PLANCON Normalidade)',
    };
  }
  if (mm >= 0.2) {
    return {
      titulo: 'Chuva muito fraca',
      curto: 'Muito Fraca',
      nivel: 'Nível I — Normalidade',
      tone: 'normal',
      regra: 'Até 20/30 mm/24h (PLANCON)',
    };
  }
  return {
    titulo: 'Sem chuva significativa',
    curto: 'Seco',
    nivel: 'Nível I — Normalidade',
    tone: 'normal',
    regra: 'Até 20/30 mm/24h (PLANCON)',
  };
}

export interface PlanconWindClassification {
  windTitulo: string;
  gustTitulo: string;
  riscoLabel: string;
  beaufort: string;
  tone: 'baixo' | 'moderado' | 'alto' | 'muito_alto';
}

/**
 * Classifica vento sustentado e rajadas (km/h) pelos limiares oficiais do PLANCON
 * Tabela 7 — Limiares de Risco para Vendaval (adaptado da Escala de Beaufort, págs. 43–53):
 * - Até 40 km/h (Beaufort 0–5): Risco Baixo / Nível Verde
 * - 41 a 55 km/h (Beaufort 6–7): Risco Moderado / Nível Amarelo (ventos moderados a fortes)
 * - 56 a 75 km/h (Beaufort 7–8): Risco Alto / Nível Vermelho (ventos muito fortes a tempestuosos)
 * - > 75 km/h (Beaufort >= 9): Risco Muito Alto / Nível Roxo (ventos tempestuosos a destrutivos / vendaval)
 */
export function classifyWindPlancon(windKmh?: number | null, gustKmh?: number | null): PlanconWindClassification {
  const v = Number.isFinite(windKmh as number) ? Math.max(0, Number(windKmh)) : 0;
  const g = Number.isFinite(gustKmh as number) ? Math.max(v, Number(gustKmh)) : v;

  let windTitulo = 'Fraco';
  if (v > 75) windTitulo = 'Vendaval / Tempestuoso';
  else if (v >= 56) windTitulo = 'Muito Forte';
  else if (v >= 41) windTitulo = 'Moderado a Forte';
  else if (v >= 29) windTitulo = 'Moderado';
  else if (v >= 20) windTitulo = 'Fraco a Moderado';
  else if (v >= 6) windTitulo = 'Fraco';
  else windTitulo = 'Calmo a Fraco';

  let gustTitulo = 'Fracas';
  if (g > 75) gustTitulo = 'Tempestuosas (Vendaval)';
  else if (g >= 56) gustTitulo = 'Muito fortes';
  else if (g >= 41) gustTitulo = 'Moderadas a fortes';
  else if (g >= 29) gustTitulo = 'Moderadas';
  else if (g >= 20) gustTitulo = 'Fracas a moderadas';

  if (g > 75) {
    return { windTitulo, gustTitulo, riscoLabel: 'Risco Muito Alto (PLANCON)', beaufort: 'Beaufort ≥ 9', tone: 'muito_alto' };
  }
  if (g >= 56) {
    return { windTitulo, gustTitulo, riscoLabel: 'Risco Alto (PLANCON)', beaufort: 'Beaufort 7–8', tone: 'alto' };
  }
  if (g >= 41) {
    return { windTitulo, gustTitulo, riscoLabel: 'Risco Moderado (PLANCON)', beaufort: 'Beaufort 6–7', tone: 'moderado' };
  }
  return { windTitulo, gustTitulo, riscoLabel: 'Risco Baixo (PLANCON)', beaufort: 'Beaufort 0–5', tone: 'baixo' };
}

export function isRainOrStormAlert(
  alert?: { descricao?: string | null; tipo?: string | null; riscos?: string[] | string | null } | null
): boolean {
  if (!alert || typeof alert !== 'object') return false;
  const desc = String(alert.descricao || alert.tipo || '').trim().toLowerCase();
  const riscosTxt = (Array.isArray(alert.riscos) ? alert.riscos.join(' ') : String(alert.riscos || '')).toLowerCase();
  if (/(chuva|tempestad|acumulado|granizo|alagament|enxurrad|tormenta)/i.test(desc)) return true;
  if (/(onda de calor|calor|baixa umidade|umidade|decl[íi]nio|geada|friagem|frio|ressaca|vendaval|vento costeiro)/i.test(desc)) {
    return false;
  }
  return /(mm\/h|mm\/dia|chuva|tempestad|granizo|alagament)/i.test(riscosTxt);
}

export function classifyRainIntensityLabel(
  chuvaMm: number,
  hasAlert?: boolean,
  alertColor?: string | null,
  alertDesc?: string | null,
  hasThunder?: boolean,
  p90Mm?: number | null
): string {
  const mm = Number.isFinite(chuvaMm) ? Math.max(0, chuvaMm) : 0;
  const isRainAlert = Boolean(hasAlert && (!alertDesc || isRainOrStormAlert({ descricao: alertDesc })));
  if (mm >= 70 || !isRainAlert) {
    const p90 = p90Mm !== null && p90Mm !== undefined && Number.isFinite(Number(p90Mm)) ? Number(p90Mm) : 0;
    if (mm < 70) {
      if (mm >= 35 && (hasThunder || p90 >= 70)) return 'Chuva moderada a forte';
      if (mm >= 10 && mm < 15 && (hasThunder || p90 >= 30)) return 'Chuva moderada';
      if (mm >= 6 && mm < 10 && (hasThunder || p90 >= 25)) return 'Chuva fraca a moderada';
    }
    return classifyRainPlancon(mm).titulo;
  }
  const corL = String(alertColor || 'Amarelo').toLowerCase();
  const descL = String(alertDesc || '').toLowerCase();
  const isTemp = descL.includes('tempestad');
  if (corL.includes('vermelho')) {
    return isTemp ? 'Tempestade Severa (Alerta)' : 'Chuvas Intensas / Extrema';
  }
  if (corL.includes('laranja')) {
    return isTemp ? 'Tempestade / Chuva Forte' : 'Chuvas Intensas / Forte';
  }
  return isTemp ? 'Tempestade / Pancadas' : 'Chuvas Intensas / Pancadas';
}

function weightedQuantiles(samples: Array<[number, number]>): {
  p25: number;
  p50: number;
  p75: number;
  p90: number;
} {
  const valid = samples
    .filter(([v, w]) => Number.isFinite(v) && Number.isFinite(w) && w > 0)
    .map(([v, w]) => [Math.max(0, v), w] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  if (valid.length === 0) return { p25: 0, p50: 0, p75: 0, p90: 0 };
  if (valid.length === 1) {
    const v = valid[0][0];
    return { p25: v, p50: v, p75: v, p90: v };
  }

  const totalW = valid.reduce((acc, [, w]) => acc + w, 0);
  const qAt = (q: number) => {
    const target = q * totalW;
    let cum = 0;
    for (const [val, w] of valid) {
      cum += w;
      if (cum >= target) return val;
    }
    return valid[valid.length - 1][0];
  };

  return {
    p25: qAt(0.25),
    p50: qAt(0.5),
    p75: qAt(0.75),
    p90: qAt(0.9),
  };
}

export function normalizeLiveInmetAlerts(raw: { hoje?: any[]; futuro?: any[] } | null): InmetAviso[] | null {
  if (!raw || (!Array.isArray(raw.hoje) && !Array.isArray(raw.futuro))) return null;
  const seen = new Set<string>();
  const list: InmetAviso[] = [];
  for (const cat of ['hoje', 'futuro'] as const) {
    for (const a of raw[cat] || []) {
      const aid = String(a?.id ?? '');
      if (!aid || seen.has(aid)) continue;
      const estados = String(a?.estados || '');
      const geocodes = String(a?.geocodes || '');
      const municipios = String(a?.municipios || '');
      const ehDireto = geocodes.includes('3304524') || municipios.includes('Rio das Ostras');
      const ehRj = estados.includes('Rio de Janeiro') || estados.includes('RJ');
      if (!ehDireto && !ehRj) continue;
      seen.add(aid);

      const sev = String(a?.severidade || 'Perigo Potencial');
      let corNome = 'Amarelo';
      let corHex = '#EAB308';
      if (sev.toLowerCase().includes('grande perigo')) {
        corNome = 'Vermelho';
        corHex = '#DC2626';
      } else if (sev.toLowerCase().includes('perigo') && !sev.toLowerCase().includes('potencial')) {
        corNome = 'Laranja';
        corHex = '#EA580C';
      }
      const rawDIni = String(a?.data_inicio || '').split('T')[0];
      const rawHIni = String(a?.hora_inicio || '00:00').trim();
      const rawDFim = String(a?.data_fim || '').split('T')[0];
      const rawHFim = String(a?.hora_fim || '23:59').trim();
      const ini = String(a?.inicio || (rawDIni ? `${rawDIni} ${rawHIni}` : ''));
      const fim = String(a?.fim || (rawDFim ? `${rawDFim} ${rawHFim}` : ''));
      const descTxt = String(a?.descricao || 'Alerta Meteorológico');
      const avisoItem: InmetAviso & Record<string, any> = {
        id: aid,
        tipo: descTxt,
        descricao: descTxt,
        severidade: sev,
        cor_nome: corNome,
        cor_badge: `Alerta ${corNome} • ${sev}`,
        cor_hex: corHex,
        eh_direto_ostras: ehDireto,
        inicio: ini,
        fim,
        data_inicio: a?.data_inicio || ini,
        hora_inicio: a?.hora_inicio || rawHIni,
        data_fim: a?.data_fim || fim,
        hora_fim: a?.hora_fim || rawHFim,
        inicio_formatado: formatIsoToBr(ini),
        fim_formatado: formatIsoToBr(fim),
        riscos: Array.isArray(a?.riscos) ? a.riscos : [],
        instrucoes: Array.isArray(a?.instrucoes) ? a.instrucoes : [],
        estados,
        municipios,
      };
      list.push(avisoItem);
    }
  }
  const dedupMap = new Map<string, InmetAviso & Record<string, any>>();
  for (const item of list as Array<InmetAviso & Record<string, any>>) {
    const dFim = String(item.fim || item.data_fim || '').split('T')[0].split(' ')[0].trim();
    const dKey = [
      item.eh_direto_ostras ? '1' : '0',
      String(item.descricao || '').trim().toLowerCase(),
      String(item.severidade || '').trim().toLowerCase(),
      dFim,
    ].join('|');
    const prev = dedupMap.get(dKey);
    if (!prev || (Number(item.id) || 0) > (Number(prev.id) || 0)) {
      dedupMap.set(dKey, item);
    }
  }
  const deduped = Array.from(dedupMap.values());
  const rankColor = (c?: string) => (c === 'Vermelho' ? 0 : c === 'Laranja' ? 1 : 2);
  deduped.sort((a: any, b: any) => {
    if (Boolean(a.eh_direto_ostras) !== Boolean(b.eh_direto_ostras)) {
      return a.eh_direto_ostras ? -1 : 1;
    }
    if (rankColor(a.cor_nome) !== rankColor(b.cor_nome)) {
      return rankColor(a.cor_nome) - rankColor(b.cor_nome);
    }
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
  return deduped;
}

function extractAlertMaxRain(alert: any): { taxaMin: number; taxaMax: number; diaMax: number } {
  const txt = Array.isArray(alert?.riscos) ? alert.riscos.join(' ') : String(alert?.riscos || '');
  const mH = txt.match(/(\d+)\s*(?:e|a|-)\s*(\d+)\s*mm\/h/i);
  const mDia = txt.match(/(?:at[eé]|entre)?\s*(\d+)\s*(?:e|a|-)?\s*(\d+)?\s*mm\/dia/i);
  const taxaMin = mH ? parseInt(mH[1], 10) : 20;
  const taxaMax = mH ? parseInt(mH[2], 10) : 30;
  const diaMax = mDia ? parseInt(mDia[2] || mDia[1], 10) : 50;
  return { taxaMin, taxaMax, diaMax };
}

function computeObservedHoje(acumulados: AcumuladosDataset | null): { mediaMm: number; maxMm: number; ativas: number } {
  const list = acumulados?.estacoes || [];
  const candidates: Array<{ isLocalRo: boolean; val: number }> = [];
  for (const st of list) {
    if (st.categoria === 'inea') continue;
    const ultima = String(st.ultima_leitura || '').toLowerCase();
    if (ultima.includes('offline') || ultima.includes('sem dados')) continue;
    if (typeof st.chuva_hoje === 'number' && Number.isFinite(st.chuva_hoje) && st.chuva_hoje >= 0 && st.chuva_hoje <= 300) {
      const code = String(st.codigo || '').toUpperCase();
      const isLocalRo = code.startsWith('IRIODA') || code.startsWith('PCD ');
      candidates.push({ isLocalRo, val: st.chuva_hoje });
    }
  }
  if (candidates.length === 0) return { mediaMm: 0, maxMm: 0, ativas: 0 };
  const localRo = candidates.filter((c) => c.isLocalRo);
  const pool = localRo.length >= 2 ? localRo : candidates;
  const wetCnt = pool.filter((c) => c.val >= 1.5).length;
  const nonStuck = wetCnt >= 3 ? pool.filter((c) => c.val > 0) : pool;
  const vals = (nonStuck.length > 0 ? nonStuck : pool).map((c) => c.val);
  const sum = vals.reduce((acc, v) => acc + v, 0);
  return {
    mediaMm: round1(sum / vals.length),
    maxMm: round1(Math.max(...vals)),
    ativas: vals.length,
  };
}

function getBrtNowClock(): { dateIso: string; hour: number; minute: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    const hr = Number(get('hour')) % 24;
    return {
      dateIso: `${get('year')}-${get('month')}-${get('day')}`,
      hour: Number.isFinite(hr) ? hr : 0,
      minute: Number(get('minute')) || 0,
    };
  } catch {
    const d = new Date(Date.now() - 3 * 3600_000);
    return {
      dateIso: d.toISOString().slice(0, 10),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
    };
  }
}

export function isIneaBoletimFreshForDate(
  ineaMeta: Record<string, any> | undefined | null,
  targetDateBr: string
): boolean {
  if (!ineaMeta || ineaMeta.boletim_desatualizado) return false;
  const pubStr = String(ineaMeta.publicado_em || '');
  const m = pubStr.match(/(\d{2})\/(\d{2})\/(20\d{2})/);
  const mTgt = String(targetDateBr || '').match(/(\d{2})\/(\d{2})\/(20\d{2})/);
  if (!m || !mTgt) return true;
  const pubMs = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  const tgtMs = Date.UTC(Number(mTgt[3]), Number(mTgt[2]) - 1, Number(mTgt[1]));
  return (tgtMs - pubMs) / 86_400_000 < 2;
}

function isoToBr(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function reconcileLiveRainConsensus(inputs: LiveConsensusInputs): LiveConsensusResult {
  const liveAlerts = normalizeLiveInmetAlerts(inputs.liveInmetAvisosRaw);
  const mergedAlerts = liveAlerts !== null ? liveAlerts : inputs.inmetAvisosFile;

  const meta = inputs.boletimMeta ? structuredClone(inputs.boletimMeta) : null;
  const oficial = inputs.boletimOficial ? inputs.boletimOficial.map((r) => ({ ...r })) : null;
  if (!meta) {
    return { boletimMeta: meta, boletimOficial: oficial, inmetAvisos: mergedAlerts };
  }

  const multi = meta.analise_precipitacao_multifonte;
  const previstoPorDia: any[] = Array.isArray(multi?.previsto_por_dia) ? multi.previsto_por_dia : [];

  const liveGlobalDaily = inputs.liveGlobalNwp?.daily;
  const liveGlobalHourly = inputs.liveGlobalNwp?.hourly;
  const hasLiveEcmwf = Boolean(liveGlobalDaily?.precipitation_sum_ecmwf_ifs?.some((v) => v !== null && v !== undefined));
  const hasLiveGfs = Boolean(liveGlobalDaily?.precipitation_sum_gfs_seamless?.some((v) => v !== null && v !== undefined));
  const hasLiveIcon = Boolean(liveGlobalDaily?.precipitation_sum_icon_global?.some((v) => v !== null && v !== undefined));

  const fontesRespondedoras: string[] = [];
  if (
    previstoPorDia.some((p) => p?.fontes?.inmet_cosmo_meteograma_mm !== null && p?.fontes?.inmet_cosmo_meteograma_mm !== undefined) ||
    Object.keys(multi?.inmet_cosmo_meteograma_info?.daily_mm || {}).length > 0
  ) {
    fontesRespondedoras.push('INMET COSMO 7km');
  }
  if (
    meta.vime_inmet?.disponivel ||
    multi?.vime_inmet?.disponivel ||
    previstoPorDia.some((p) => p?.fontes?.inmet_vime_cosmo28_mm !== undefined || p?.fontes?.inmet_vime_cosmo7_mm !== undefined)
  ) {
    fontesRespondedoras.push('INMET VIME 2.8km/7km');
  }
  if (inputs.liveInmetForecast && Object.keys(inputs.liveInmetForecast).length > 0) {
    fontesRespondedoras.push('INMET Previsão (Ao Vivo)');
  }
  if (liveAlerts !== null) fontesRespondedoras.push('INMET Avisos (Ao Vivo)');
  if (
    previstoPorDia.some((p) => p?.fontes?.cptec_wrf_mm !== null && p?.fontes?.cptec_wrf_mm !== undefined) ||
    Object.keys(multi?.cptec_wrf_prob_info?.wrf_daily_mm || {}).length > 0
  ) {
    fontesRespondedoras.push('CPTEC WRF / Prob.');
  }
  if (previstoPorDia.some((p) => Number(p?.fontes?.cptec_multimodel_horas ?? 0) >= 12)) {
    fontesRespondedoras.push('CPTEC Multimodel');
  }
  if (inputs.liveCptecHoje) fontesRespondedoras.push('CPTEC Municipal (Ao Vivo)');
  if (inputs.liveCptecNext && inputs.liveCptecNext.length > 0) fontesRespondedoras.push('CPTEC 6 Dias (Ao Vivo)');
  if (meta.inea_boletim_hidrometeorologico?.previsao_rh8?.hoje?.extraido_pdf) {
    fontesRespondedoras.push('INEA RH-VIII (PDF)');
  }
  const rtObj = meta.inea_radartool || multi?.inea_radartool;
  if (rtObj?.disponivel && !rtObj?.desatualizado) {
    fontesRespondedoras.push('INEA RadarTool');
  }
  if (hasLiveEcmwf || previstoPorDia.some((p) => p?.fontes?.ecmwf_ifs_mm !== null && p?.fontes?.ecmwf_ifs_mm !== undefined)) {
    fontesRespondedoras.push('ECMWF IFS 9km');
  }
  if (hasLiveGfs || previstoPorDia.some((p) => p?.fontes?.gfs_mm !== null && p?.fontes?.gfs_mm !== undefined)) {
    fontesRespondedoras.push('NOAA GFS');
  }
  if (hasLiveIcon || previstoPorDia.some((p) => p?.fontes?.icon_mm !== null && p?.fontes?.icon_mm !== undefined)) {
    fontesRespondedoras.push('DWD ICON 13km');
  }
  if (inputs.acumulados?.estacoes?.length) fontesRespondedoras.push('CEMADEN/INEA/PWS');

  if (previstoPorDia.length === 0) {
    if (multi) {
      multi.fontes_ao_vivo_status = {
        atualizado_em_brt: new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          hour: '2-digit',
          minute: '2-digit',
          day: '2-digit',
          month: '2-digit',
        }).format(new Date()),
        recalculado_ao_vivo: false,
        fontes_respondedoras: fontesRespondedoras,
        alteracoes_detectadas: [],
      };
    }
    return { boletimMeta: meta, boletimOficial: oficial, inmetAvisos: mergedAlerts };
  }

  // Indexa série horária ao vivo de ECMWF / GFS / ICON por dia-hora e horas individuais
  const globalHourlyShiftMap: Record<string, Record<string, number>> = {};
  const globalHourlyByDateHour: Record<string, Record<number, { ecmwf: number | null; gfs: number | null; icon: number | null }>> = {};
  if (liveGlobalHourly?.time?.length) {
    for (let i = 0; i < liveGlobalHourly.time.length; i++) {
      const t = liveGlobalHourly.time[i];
      if (!t || !t.includes('T')) continue;
      const [dIso, hPart] = t.split('T');
      const h = parseInt(hPart.slice(0, 2), 10);
      const shift = SHIFTS.find((s) => h >= s.startH && h < s.endH)?.name || 'Madrugada';
      const eRaw = liveGlobalHourly.precipitation_ecmwf_ifs?.[i];
      const gRaw = liveGlobalHourly.precipitation_gfs_seamless?.[i];
      const icRaw = liveGlobalHourly.precipitation_icon_global?.[i];
      const eVal = Number(eRaw ?? 0);
      const gVal = Number(gRaw ?? 0);
      const icVal = Number(icRaw ?? 0);
      const blend = (eVal * 0.22 + gVal * 0.12 + icVal * 0.14) / 0.48;
      globalHourlyShiftMap[dIso] ??= { Madrugada: 0, Manhã: 0, Tarde: 0, Noite: 0 };
      globalHourlyShiftMap[dIso][shift] += blend;
      globalHourlyByDateHour[dIso] ??= {};
      globalHourlyByDateHour[dIso][h] = {
        ecmwf: eRaw !== null && eRaw !== undefined && Number.isFinite(Number(eRaw)) ? Number(eRaw) : null,
        gfs: gRaw !== null && gRaw !== undefined && Number.isFinite(Number(gRaw)) ? Number(gRaw) : null,
        icon: icRaw !== null && icRaw !== undefined && Number.isFinite(Number(icRaw)) ? Number(icRaw) : null,
      };
    }
  }
  const brtClockNow = getBrtNowClock();
  const hourlyModelosHoje = (multi as any)?.hourly_modelos_hoje || null;

  const perfilHoraOficial: Record<string, number> = multi?.perfil_horario_oficial_chuva || {};
  const obsHoje = computeObservedHoje(inputs.acumulados);
  const ineaRh8 = meta.inea_boletim_hidrometeorologico?.previsao_rh8;
  const alteracoes: string[] = [];

  for (let dIdx = 0; dIdx < previstoPorDia.length; dIdx++) {
    const prevDia = previstoPorDia[dIdx];
    const dateIso: string = prevDia.data_iso;
    const dateBr: string = prevDia.data_br || isoToBr(dateIso);
    const prevFontes: RainSourceDayBreakdown = { ...(prevDia.fontes || {}) };

    // 1. Fontes numéricas brasileiras persistidas do backend
    const cosmoMm =
      prevFontes.inmet_cosmo_meteograma_mm !== undefined && prevFontes.inmet_cosmo_meteograma_mm !== null
        ? Number(prevFontes.inmet_cosmo_meteograma_mm)
        : null;
    const vime28Mm =
      prevFontes.inmet_vime_cosmo28_mm !== undefined && prevFontes.inmet_vime_cosmo28_mm !== null
        ? Number(prevFontes.inmet_vime_cosmo28_mm)
        : null;
    const vime7Mm =
      prevFontes.inmet_vime_cosmo7_mm !== undefined && prevFontes.inmet_vime_cosmo7_mm !== null
        ? Number(prevFontes.inmet_vime_cosmo7_mm)
        : null;
    const wrfMm =
      prevFontes.cptec_wrf_mm !== undefined && prevFontes.cptec_wrf_mm !== null
        ? Number(prevFontes.cptec_wrf_mm)
        : null;
    const mmSum =
      prevFontes.cptec_multimodel_mm !== undefined && prevFontes.cptec_multimodel_mm !== null
        ? Number(prevFontes.cptec_multimodel_mm)
        : null;
    const mmHours = Number(prevFontes.cptec_multimodel_horas ?? 0);
    const hasMmDay = mmSum !== null && mmHours >= 12;
    const p05Pct =
      prevFontes.cptec_prob_p05_pct !== undefined && prevFontes.cptec_prob_p05_pct !== null
        ? Number(prevFontes.cptec_prob_p05_pct)
        : null;
    const vimeDia: Record<string, any> | null =
      meta.vime_inmet?.daily_vime_vars?.[dateIso] ?? prevFontes.vime_dia ?? null;
    const pwatVal =
      vimeDia?.pwat_max_mm !== undefined && vimeDia?.pwat_max_mm !== null
        ? Number(vimeDia.pwat_max_mm)
        : prevFontes.inmet_vime_pwat_mm !== undefined && prevFontes.inmet_vime_pwat_mm !== null
          ? Number(prevFontes.inmet_vime_pwat_mm)
          : null;
    const capeVal =
      vimeDia?.cape_max_jkg !== undefined && vimeDia?.cape_max_jkg !== null
        ? Number(vimeDia.cape_max_jkg)
        : prevFontes.inmet_vime_cape_jkg !== undefined && prevFontes.inmet_vime_cape_jkg !== null
          ? Number(prevFontes.inmet_vime_cape_jkg)
          : null;
    const vimeShowalter =
      vimeDia?.showalter_min !== undefined && vimeDia?.showalter_min !== null ? Number(vimeDia.showalter_min) : null;
    const vimeOmega =
      vimeDia?.omega850_min_pas !== undefined && vimeDia?.omega850_min_pas !== null ? Number(vimeDia.omega850_min_pas) : null;

    // 2. Modelos Globais (base Windy): ECMWF IFS 9km, NOAA GFS, DWD ICON 13km (ao vivo se disponível, senão backend)
    const gIdx = liveGlobalDaily?.time?.indexOf(dateIso) ?? -1;
    const readG = (arr?: Array<number | null>, fallback?: number | null): number | null => {
      if (gIdx >= 0 && arr && arr[gIdx] !== null && arr[gIdx] !== undefined && Number.isFinite(Number(arr[gIdx]))) {
        return Number(arr[gIdx]);
      }
      return fallback !== undefined && fallback !== null ? Number(fallback) : null;
    };
    const ecmwfMm = readG(liveGlobalDaily?.precipitation_sum_ecmwf_ifs, prevFontes.ecmwf_ifs_mm);
    const ecmwfProb = readG(liveGlobalDaily?.precipitation_probability_max_ecmwf_ifs, prevFontes.ecmwf_ifs_prob_pct);
    const gfsMm = readG(liveGlobalDaily?.precipitation_sum_gfs_seamless, prevFontes.gfs_mm);
    const gfsProb = readG(liveGlobalDaily?.precipitation_probability_max_gfs_seamless, prevFontes.gfs_prob_pct);
    const iconMm = readG(liveGlobalDaily?.precipitation_sum_icon_global, prevFontes.icon_mm);
    const iconProb = readG(liveGlobalDaily?.precipitation_probability_max_icon_global, prevFontes.icon_prob_pct);

    // 3. CPTEC Municipal & 6 Dias ao vivo
    let cptecProb: number | null = prevFontes.cptec_municipal_prob_pct ?? null;
    let cptecMunMm: number | null = prevFontes.cptec_municipal_mm ?? null;
    let cptecValidoHoje = Boolean(prevFontes.cptec_municipal_valido_hoje);
    if (dIdx === 0 && inputs.liveCptecHoje) {
      const horaAtual = String(inputs.liveCptecHoje.hora_atual || '');
      let horaAtualBrtIso = horaAtual.slice(0, 10);
      if (horaAtual.length >= 13 && horaAtual.includes('T')) {
        const parsedMs = Date.parse(horaAtual);
        if (Number.isFinite(parsedMs)) {
          horaAtualBrtIso = getBrtDateParts(parsedMs).dateIso;
        }
      }
      if (horaAtualBrtIso === dateIso) {
        cptecValidoHoje = true;
        const pLive = Number(inputs.liveCptecHoje.probabilidade_chuva);
        const mLive = Number(inputs.liveCptecHoje.precipitacao_acumulada);
        if (Number.isFinite(pLive)) cptecProb = pLive;
        if (Number.isFinite(mLive)) cptecMunMm = mLive;
      } else {
        cptecValidoHoje = false;
      }
    } else if (dIdx > 0 && inputs.liveCptecNext?.length) {
      const dayNum = dateIso.slice(8, 10);
      const item = inputs.liveCptecNext.find((it) => String(it?.data_atual || '').padStart(2, '0') === dayNum);
      if (item && item.probabilidade_chuva !== undefined && item.probabilidade_chuva !== null) {
        const pLive = Number(item.probabilidade_chuva);
        cptecProb = Number.isFinite(pLive) ? pLive : null;
      } else {
        cptecProb = null;
      }
    }

    // 4. INMET Previsão (ao vivo se disponível, senão snapshot)
    const liveInmetDia = inputs.liveInmetForecast?.[dateBr];
    const inmetTurnDescs: Record<string, string> = {};
    const inmetTurnLevels: Record<string, number> = {};
    let inmetResumoStr: string | null = prevFontes.inmet_resumo ?? null;

    if (liveInmetDia && typeof liveInmetDia === 'object') {
      const hasTurns = 'manha' in liveInmetDia || 'tarde' in liveInmetDia || 'noite' in liveInmetDia;
      if (hasTurns) {
        const mapT: Record<string, any> = {
          Madrugada: liveInmetDia.manha,
          Manhã: liveInmetDia.manha,
          Tarde: liveInmetDia.tarde,
          Noite: liveInmetDia.noite,
        };
        const descs: string[] = [];
        for (const s of SHIFTS) {
          const r = String(mapT[s.name]?.resumo || '').trim();
          inmetTurnDescs[s.name] = r;
          inmetTurnLevels[s.name] = classifyInmetLevel(r);
          if (r && !descs.includes(r)) descs.push(r);
        }
        inmetResumoStr = descs.join(' / ') || inmetResumoStr;
      } else if (liveInmetDia.resumo) {
        const r = String(liveInmetDia.resumo).trim();
        const lvl = classifyInmetLevel(r);
        for (const s of SHIFTS) {
          inmetTurnDescs[s.name] = r;
          inmetTurnLevels[s.name] = s.name === 'Tarde' || s.name === 'Noite' || lvl <= 1 ? lvl : Math.max(1, lvl - 1);
        }
        inmetResumoStr = r;
      }
    } else if (inmetResumoStr) {
      const lvl = classifyInmetLevel(inmetResumoStr);
      for (const s of SHIFTS) {
        inmetTurnDescs[s.name] = inmetResumoStr;
        inmetTurnLevels[s.name] = s.name === 'Tarde' || s.name === 'Noite' || lvl <= 1 ? lvl : Math.max(1, lvl - 1);
      }
    }
    const inmetDayLevel = Math.max(0, ...Object.values(inmetTurnLevels));

    // 5. Alertas INMET diretos (ao vivo) — separa avisos de chuva/tempestade de avisos não-pluviométricos (ex.: Onda de Calor)
    const dayAlerts = (mergedAlerts || []).filter((a: any) => {
      if (!a?.eh_direto_ostras) return false;
      const ini = String(a.inicio || '').slice(0, 10);
      const fim = String(a.fim || '').slice(0, 10);
      if (ini && fim) return ini <= dateIso && dateIso <= fim;
      return ini === dateIso;
    });
    const dayRainAlerts = dayAlerts.filter((a: any) => isRainOrStormAlert(a));

    // 6. INEA Boletim RH-VIII (extração real do PDF, descartando boletim de dias anteriores)
    const ineaFresh = isIneaBoletimFreshForDate(meta.inea_boletim_hidrometeorologico, dateBr);
    const ineaPrev = !ineaFresh
      ? null
      : ineaRh8?.hoje?.extraido_pdf && ineaRh8.hoje.data === dateBr
        ? ineaRh8.hoje
        : ineaRh8?.amanha?.extraido_pdf && ineaRh8.amanha.data === dateBr
          ? ineaRh8.amanha
          : null;

    // 7. Amostragem Ponderada Probabilística (Fontes BR + ECMWF/GFS/ICON, pesos idênticos ao Python)
    const samples: Array<[number, number]> = [];
    const highIndependentCount = [wrfMm, mmSum, ecmwfMm, gfsMm, iconMm].filter((v) => v !== null && v >= 10).length;
    const cosmoDryOutlier = dIdx >= 2 && highIndependentCount >= 2;
    if (cosmoMm !== null) samples.push([cosmoMm, cosmoDryOutlier && cosmoMm <= 1.5 ? 0.06 : 0.25]);
    if (vime28Mm !== null) samples.push([vime28Mm, 0.22]);
    if (vime7Mm !== null) samples.push([vime7Mm, cosmoDryOutlier && vime7Mm <= 4.0 ? 0.07 : 0.14]);
    if (wrfMm !== null) samples.push([wrfMm, 0.19]);
    if (hasMmDay && mmSum !== null) samples.push([mmSum, 0.2]);
    if (dIdx === 0 && cptecValidoHoje && cptecMunMm !== null && cptecMunMm > 0) {
      samples.push([cptecMunMm, 0.12]);
    }

    let ineaTargetMm: number | null = prevFontes.inea_referencia_mm ?? null;
    let ineaW = 0.0;
    if (ineaPrev && ineaPrev.chuva_min_mm !== null && ineaPrev.chuva_max_mm !== null) {
      const bmin = Number(ineaPrev.chuva_min_mm);
      const bmax = Number(ineaPrev.chuva_max_mm);
      const baciaMax = ineaPrev.chuva_bacia_max_mm !== undefined ? Number(ineaPrev.chuva_bacia_max_mm) : bmax;
      if (bmin === 0 && bmax <= 1.0 && baciaMax >= 10.0) {
        ineaTargetMm = 0.8;
        ineaW = 0.22;
      } else if (bmax <= 10.0) {
        ineaTargetMm = bmin + 0.25 * (bmax - bmin);
        ineaW = 0.18;
      } else {
        ineaTargetMm = bmin + 0.35 * (bmax - bmin);
        ineaW = 0.3;
      }
      samples.push([ineaTargetMm, ineaW]);
    } else if (ineaFresh && ineaTargetMm !== null) {
      samples.push([ineaTargetMm, 0.18]);
    }

    if (ecmwfMm !== null) samples.push([ecmwfMm, 0.18]);
    if (gfsMm !== null) samples.push([gfsMm, 0.12]);
    if (iconMm !== null) samples.push([iconMm, 0.14]);

    if (samples.length === 0) {
      const fallbackBase = Number(prevDia.chuva_media_modelos_mm ?? 0);
      samples.push([fallbackBase, 1.0]);
    }

    const totalW = samples.reduce((acc, [, w]) => acc + w, 0) || 1;
    const esperancaModelos = samples.reduce((acc, [v, w]) => acc + v * w, 0) / totalW;
    const qRaw = weightedQuantiles(samples);

    let p25 = qRaw.p25;
    let p50 = esperancaModelos;
    let p75 = qRaw.p75;
    let p90 = Math.max(qRaw.p90, p75);

    if (ineaPrev && ineaPrev.chuva_min_mm !== null && Number(ineaPrev.chuva_min_mm) >= 10) {
      p50 = Math.max(p50, 0.65 * Number(ineaPrev.chuva_min_mm));
    }

    if (inmetDayLevel >= 3) p50 = Math.max(p50, 2.2);
    else if (inmetDayLevel === 2) p50 = Math.max(p50, 1.5);
    else if (inmetDayLevel === 1) p50 = Math.max(p50, 0.6);

    const ineaCondLow = String(ineaPrev?.condicao || '').toLowerCase();
    if ((ineaPrev?.tem_raios_icone || ineaCondLow.includes('raios')) && p50 < 1.8) {
      p50 = Math.max(p50, 1.8);
    }

    for (const [val] of samples) {
      p90 = Math.max(p90, val);
    }
    if (hasIneaTenMmCeiling(ineaPrev)) {
      p90 = Math.max(p90, Number(ineaPrev.chuva_max_mm));
    }

    let alertP75Floor = 0;
    if (dayRainAlerts.length > 0) {
      const sev = String((dayRainAlerts[0] as any).cor_nome || 'Amarelo');
      const strongConv =
        (pwatVal !== null && pwatVal >= 55 && capeVal !== null && capeVal >= 1500) ||
        samples.some(([v]) => v >= 8.0);
      let floor = 5.0;
      if (sev === 'Vermelho') {
        floor = 30.0;
        alertP75Floor = 60.0;
      } else if (sev === 'Laranja') {
        floor = 18.0;
        alertP75Floor = 45.0;
      } else {
        floor = strongConv ? 10.0 : 5.0;
        alertP75Floor = strongConv ? 25.0 : 15.0;
      }
      p50 = Math.max(p50, floor);
      p75 = Math.max(p75, p50, alertP75Floor);
      const alertLimits = extractAlertMaxRain(dayRainAlerts[0]);
      p90 = Math.max(p90, alertLimits.diaMax);
    }

    let restantePrevistoHoje: number | null = null;
    let remConsensus = 0;
    if (dIdx === 0) {
      const curH = brtClockNow.dateIso === dateIso ? brtClockNow.hour : 0;
      const fracCurH = brtClockNow.dateIso === dateIso ? Math.max(0, (60 - brtClockNow.minute) / 60) : 1;

      const sumRemMap = (srcMap?: Record<string, number> | null, isFullIsoKey = false): number | null => {
        if (!srcMap) return null;
        let s = 0;
        let found = false;
        for (let h = curH; h < 24; h++) {
          const hh = String(h).padStart(2, '0');
          const raw = isFullIsoKey
            ? (srcMap[`${dateIso}T${hh}:00`] ?? srcMap[`${dateIso}T${hh}`])
            : srcMap[hh];
          if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) {
            found = true;
            s += Number(raw) * (h === curH ? fracCurH : 1);
          }
        }
        return found ? Math.max(0, round1(s)) : null;
      };

      const gHourMap = globalHourlyByDateHour[dateIso];
      const sumRemGlobal = (key: 'ecmwf' | 'gfs' | 'icon'): number | null => {
        if (!gHourMap) return null;
        let s = 0;
        let found = false;
        for (let h = curH; h < 24; h++) {
          const slot = gHourMap[h]?.[key];
          if (slot !== undefined && slot !== null && Number.isFinite(slot)) {
            found = true;
            s += slot * (h === curH ? fracCurH : 1);
          }
        }
        return found ? Math.max(0, round1(s)) : null;
      };

      const v7Turns = (meta.vime_inmet as any)?.turn_cosmo7_prec_mm?.[dateIso] || null;
      let remV7: number | null = null;
      if (v7Turns && typeof v7Turns === 'object') {
        let s7 = 0;
        let has7 = false;
        const turnSpec: Array<[string, number, number]> = [
          ['madrugada', 0, 6],
          ['manha', 6, 12],
          ['tarde', 12, 18],
          ['noite', 18, 24],
        ];
        for (const [tn, hs, he] of turnSpec) {
          if (tn in v7Turns) {
            has7 = true;
            const tv = Number(v7Turns[tn] ?? 0);
            if (curH <= hs) s7 += tv;
            else if (curH < he) {
              const remH = Math.max(0, he - curH - (1 - fracCurH));
              s7 += tv * (remH / 6);
            }
          }
        }
        if (has7) remV7 = Math.max(0, round1(s7));
      }

      const remSamples: Array<[number, number]> = [];
      const sameTodayHourly = hourlyModelosHoje && hourlyModelosHoje.data_iso === dateIso;
      if (sameTodayHourly) {
        const rc = sumRemMap(hourlyModelosHoje.inmet_cosmo, false);
        if (rc !== null) remSamples.push([rc, 0.25]);
        const rw = sumRemMap(hourlyModelosHoje.cptec_wrf, false);
        if (rw !== null) remSamples.push([rw, 0.2]);
        const rmm = sumRemMap(hourlyModelosHoje.cptec_multimodel, false);
        if (rmm !== null && hasMmDay) remSamples.push([rmm, 0.21]);
      }
      const rv28 = sumRemMap(meta.vime_inmet?.hourly_cosmo28_mm, true);
      if (rv28 !== null) remSamples.push([rv28, 0.22]);
      if (remV7 !== null) remSamples.push([remV7, 0.14]);
      const re = sumRemGlobal('ecmwf');
      if (re !== null) remSamples.push([re, 0.18]);
      const rg = sumRemGlobal('gfs');
      if (rg !== null) remSamples.push([rg, 0.12]);
      const ri = sumRemGlobal('icon');
      if (ri !== null) remSamples.push([ri, 0.14]);

      let remConsensus = 0;
      let remQ75 = 0;
      if (remSamples.length > 0) {
        const rw = remSamples.reduce((acc, [, w]) => acc + w, 0) || 1;
        remConsensus = round1(remSamples.reduce((acc, [v, w]) => acc + v * w, 0) / rw);
        remQ75 = round1(weightedQuantiles(remSamples).p75);
      } else {
        const fracRemDay = brtClockNow.dateIso === dateIso ? Math.max(0, (24 - (curH + brtClockNow.minute / 60)) / 24) : 1;
        remConsensus = round1(esperancaModelos * fracRemDay);
        remQ75 = remConsensus;
      }

      if (obsHoje.mediaMm > 0) {
        p50 = Math.max(p50, obsHoje.mediaMm + remConsensus);
        p25 = Math.max(p25, obsHoje.mediaMm + 0.35 * remConsensus);
        p75 = Math.max(p75, p50, obsHoje.mediaMm + Math.max(remConsensus, remQ75));
        p90 = Math.max(p90, p75, obsHoje.maxMm + Math.max(remConsensus, remQ75));
      }
    }

    p25 = round1(Math.min(p25, p50));
    p50 = round1(Math.max(0, p50));
    if (dIdx === 0) {
      restantePrevistoHoje = round1(Math.max(0, p50 - obsHoje.mediaMm));
    }
    p75 = round1(Math.max(p50, alertP75Floor, p75));
    p90 = round1(Math.max(p75, p90));

    // Probabilidade condicional combinada (mesmos pesos do backend rain_consensus.py)
    const mmProbPct =
      prevFontes.cptec_multimodel_prob_pct !== undefined && prevFontes.cptec_multimodel_prob_pct !== null
        ? Number(prevFontes.cptec_multimodel_prob_pct)
        : null;
    const probSignals: Array<[number, number]> = [];
    if (mmProbPct !== null && Number.isFinite(mmProbPct)) probSignals.push([mmProbPct, 0.26]);
    if (cptecProb !== null) probSignals.push([cptecProb, 0.2]);
    if (p05Pct !== null) probSignals.push([p05Pct, 0.2]);
    if (ecmwfProb !== null) probSignals.push([ecmwfProb, 0.14]);
    if (gfsProb !== null) probSignals.push([gfsProb, 0.12]);
    if (iconProb !== null) probSignals.push([iconProb, 0.1]);
    if (inmetResumoStr) {
      const inmetProbMap: Record<number, number> = { 0: 10, 1: 40, 2: 58, 3: 75 };
      probSignals.push([inmetProbMap[inmetDayLevel] ?? 20, 0.24]);
    }
    if (ineaPrev) {
      const ineaP = ineaPrev.tem_raios_icone || Number(ineaPrev.chuva_min_mm ?? 0) >= 10 ? 70 : Number(ineaPrev.chuva_max_mm ?? 0) >= 10 ? 48 : 25;
      probSignals.push([ineaP, 0.18]);
    }

    let probPct =
      probSignals.length > 0
        ? probSignals.reduce((acc, [v, w]) => acc + v * w, 0) / probSignals.reduce((acc, [, w]) => acc + w, 0)
        : Math.round(100 * (samples.filter(([v]) => v >= 0.3).reduce((acc, [, w]) => acc + w, 0) / totalW));

    if (pwatVal !== null && capeVal !== null) {
      if ((capeVal >= 1500 || (capeVal >= 750 && vimeShowalter !== null && vimeShowalter <= -2.5)) && pwatVal >= 45) {
        probPct += esperancaModelos >= 0.4 || (vimeOmega !== null && vimeOmega <= -0.5) ? 14 : 8;
      } else if (capeVal >= 500 && pwatVal >= 45) {
        probPct += 10;
      } else if (capeVal < 250 && pwatVal < 35 && (vimeShowalter === null || vimeShowalter >= 0) && inmetDayLevel <= 1) {
        probPct -= 5;
      }
    }
    if (vimeOmega !== null && vimeOmega <= -0.6 && (pwatVal ?? 0) >= 45) {
      probPct += 5;
    }
    if (inmetDayLevel >= 3) probPct = Math.max(probPct, 65);
    else if (inmetDayLevel === 2) probPct = Math.max(probPct, 50);
    if (dayRainAlerts.length > 0) probPct = Math.max(probPct, 80);
    const vimeK = vimeDia?.k_index_max !== undefined && vimeDia?.k_index_max !== null ? Number(vimeDia.k_index_max) : null;
    const vimeVort500 = vimeDia?.vort500_min !== undefined && vimeDia?.vort500_min !== null ? Number(vimeDia.vort500_min) : null;
    const cptecIntNivel = prevFontes.cptec_chuva_intensa_nivel !== undefined && prevFontes.cptec_chuva_intensa_nivel !== null ? Number(prevFontes.cptec_chuva_intensa_nivel) : 0;
    const cptecSevNivel = prevFontes.cptec_tempo_severo_nivel !== undefined && prevFontes.cptec_tempo_severo_nivel !== null ? Number(prevFontes.cptec_tempo_severo_nivel) : 0;
    const mcWrap: any = (meta as any).cartas_sinoticas_marinha || (multi as any)?.cartas_sinoticas_marinha || {};
    const mcResumo: any = mcWrap.resumo || mcWrap || {};
    const mcEmitIso: string = String(mcResumo.carta_atual_emitida_utc || mcWrap.cartas?.[0]?.emitida_em_utc || '');
    const mcEmitMs: number = mcEmitIso ? Date.parse(mcEmitIso) : NaN;
    const mcRecent: boolean = Number.isFinite(mcEmitMs) ? ((Date.now() - mcEmitMs) <= 30 * 3600_000) : !mcResumo.desatualizada_24h;
    const marinhaFrenteRj = Boolean(mcRecent && (mcResumo.frente_fria_recente_rj_delta ?? mcResumo.frente_fria_ativa_rj_delta));
    if (vimeK !== null && vimeK >= 35) probPct += 6;
    else if (vimeK !== null && vimeK >= 30) probPct += 3;
    if (vimeVort500 !== null && vimeVort500 <= -1.5) probPct += 4;
    if (cptecIntNivel >= 2) probPct = Math.max(probPct, 80);
    else if (cptecIntNivel >= 1) probPct += 5;
    if (cptecSevNivel >= 1) probPct += 4;
    if (dIdx === 0 && marinhaFrenteRj) probPct = Math.max(probPct, 65);
    if (dIdx === 0 && obsHoje.mediaMm > 0) probPct = Math.max(probPct, 85);
    probPct = Math.max(5, Math.min(100, Math.round(probPct)));

    const oldDayMm = round1(Number(prevDia.chuva_media_modelos_mm ?? 0));
    if (Math.abs(p50 - oldDayMm) >= 0.2) {
      alteracoes.push(`${dateBr.slice(0, 5)}: ${oldDayMm.toFixed(1)} → ${p50.toFixed(1)} mm`);
    }
    const oldAlertId = prevDia.alerta_inmet_id ?? null;
    const newAlertId = dayAlerts[0]?.id ?? null;
    if (String(newAlertId || '') !== String(oldAlertId || '') && newAlertId) {
      alteracoes.push(`Novo Aviso INMET nº ${newAlertId} (${dateBr.slice(0, 5)})`);
    }

    const activeAlert = dayAlerts[0] as any;
    const activeRainAlert = dayRainAlerts[0] as any;
    const alertLimits = activeRainAlert ? extractAlertMaxRain(activeRainAlert) : null;
    const newPicoMax = alertLimits ? Math.max(alertLimits.diaMax, p90) : p90;
    const newFaixaOficial = activeRainAlert
      ? `${p50.toFixed(1)} mm (P50) • Faixa ${p25.toFixed(1)}–${p90.toFixed(1)} mm • Até ${newPicoMax.toFixed(0)} mm (Alerta INMET)`
      : `${p50.toFixed(1)} mm (P50) • P25–P90: ${p25.toFixed(1)}–${p90.toFixed(1)} mm (${probPct}%)`;

    const probStats: ProbabilisticRainStats = {
      p25_mm: p25,
      p50_mm: p50,
      p75_mm: p75,
      p90_teto_mm: p90,
      probabilidade_pct: probPct,
      qtd_fontes_numericas: samples.length,
    };

    const cardPre = meta.dias_resumo?.[dIdx];
    const hasThunderDay = /trovoad|tempestad/i.test(
      `${inmetResumoStr || ''} ${cardPre?.subtitulo || ''} ${cardPre?.pilares?.ceu?.val || ''}`
    );
    const alertDescStr = activeAlert?.descricao || prevDia.alerta_inmet_desc || prevFontes.inmet_aviso_desc || null;
    const rainAlertDescStr = activeRainAlert?.descricao || null;
    const rainIntensityLabel = classifyRainIntensityLabel(
      p50,
      Boolean(activeRainAlert),
      activeRainAlert?.cor_nome,
      rainAlertDescStr,
      hasThunderDay,
      p90
    );
    prevDia.intensidade_chuva = rainIntensityLabel;
    prevDia.chuva_media_modelos_mm = p50;
    prevDia.chuva_p25_mm = p25;
    prevDia.chuva_p50_mm = p50;
    prevDia.chuva_p75_mm = p75;
    prevDia.chuva_p90_teto_mm = p90;
    prevDia.probabilistico = probStats;
    prevDia.chuva_pico_convectivo_mm = newPicoMax;
    prevDia.faixa_oficial = newFaixaOficial;
    prevDia.chuva_prob_pct = probPct;
    prevDia.tem_alerta_inmet = Boolean(activeAlert);
    (prevDia as any).tem_alerta_chuva_inmet = Boolean(activeRainAlert);
    prevDia.alerta_inmet_id = activeAlert ? activeAlert.id : null;
    prevDia.alerta_inmet_desc = alertDescStr;
    prevDia.alerta_inmet_cor = activeAlert ? activeAlert.cor_nome : null;
    prevDia.taxa_horaria_pico = alertLimits ? `${alertLimits.taxaMin} a ${alertLimits.taxaMax} mm/h` : p50 > 0 ? '< 5 mm/h' : '0 mm/h';
    prevDia.fontes = {
      ...prevFontes,
      vime_dia: vimeDia,
      inmet_vime_pwat_mm: pwatVal,
      inmet_vime_pwat_faixa: vimeDia?.pwat_faixa ?? prevFontes.inmet_vime_pwat_faixa ?? null,
      inmet_vime_cape_jkg: capeVal,
      inmet_vime_cape_faixa: vimeDia?.cape_faixa ?? prevFontes.inmet_vime_cape_faixa ?? null,
      ecmwf_ifs_mm: ecmwfMm !== null ? round1(ecmwfMm) : null,
      ecmwf_ifs_prob_pct: ecmwfProb !== null ? Math.round(ecmwfProb) : null,
      gfs_mm: gfsMm !== null ? round1(gfsMm) : null,
      gfs_prob_pct: gfsProb !== null ? Math.round(gfsProb) : null,
      icon_mm: iconMm !== null ? round1(iconMm) : null,
      icon_prob_pct: iconProb !== null ? Math.round(iconProb) : null,
      cptec_municipal_mm: cptecValidoHoje ? cptecMunMm : null,
      cptec_municipal_prob_pct: cptecProb !== null ? Math.round(cptecProb) : null,
      cptec_municipal_valido_hoje: dIdx === 0 ? cptecValidoHoje : null,
      inmet_resumo: inmetResumoStr,
      inmet_aviso_id: activeAlert ? activeAlert.id : null,
      inmet_aviso_cor: activeAlert ? activeAlert.cor_nome : null,
      inmet_aviso_desc: alertDescStr,
      inea_faixa_municipio_mm: ineaFresh ? prevFontes.inea_faixa_municipio_mm ?? null : null,
      inea_faixa_bacia_mm: ineaFresh ? prevFontes.inea_faixa_bacia_mm ?? null : null,
      inea_referencia_mm: ineaFresh ? (ineaTargetMm !== null ? round1(ineaTargetMm) : prevFontes.inea_referencia_mm ?? null) : null,
      observado_hoje_media_mm: dIdx === 0 ? obsHoje.mediaMm : null,
      observado_hoje_max_mm: dIdx === 0 ? obsHoje.maxMm : null,
      restante_previsto_hoje_mm: dIdx === 0 ? restantePrevistoHoje : null,
      restante_modelos_globais_mm: dIdx === 0 ? round1(remConsensus) : null,
    };

    const card = meta.dias_resumo?.[dIdx];
    const rainPlancon = classifyRainPlancon(p50);
    if (card) {
      card.intensidade_chuva = rainIntensityLabel;
      card.alerta_inmet_id = activeAlert ? activeAlert.id : null;
      card.alerta_inmet_desc = alertDescStr;
      card.alerta_inmet_cor = activeAlert ? activeAlert.cor_nome : null;
      const rajTxt = String(card.pilares?.vento?.val || '');
      const rajM = rajTxt.match(/Rajadas\s+(\d+)/i);
      const dayGust = rajM ? Number(rajM[1]) : 0;
      const hadRioAlert = String(card.badge || '').toUpperCase().includes('CHEIAS');
      if (p50 > 130 || dayGust > 75 || (dIdx === 0 && hadRioAlert)) {
        card.badge = 'ALERTA MÁXIMO / CHEIAS';
        card.badge_tipo = 'danger';
      } else if (p50 >= 100) {
        card.badge = 'ALERTA / CHUVAS INTENSAS';
        card.badge_tipo = 'danger';
      } else if (dayGust >= 56) {
        card.badge = 'ALERTA / VENTO ALTO';
        card.badge_tipo = 'danger';
      } else if (activeAlert && !activeRainAlert) {
        const nrDesc = String(activeAlert.descricao || 'INMET').toUpperCase();
        const nrCor = String(activeAlert.cor_nome || 'Amarelo');
        card.badge = nrCor === 'Vermelho' || nrCor === 'Laranja' ? `ALERTA • ${nrDesc}` : `AVISO • ${nrDesc}`;
        card.badge_tipo = nrCor === 'Vermelho' || nrCor === 'Laranja' ? 'danger' : 'warning';
      } else if (p50 >= 70 || Boolean(activeRainAlert)) {
        card.badge = 'AVISO / ATENÇÃO';
        card.badge_tipo = 'warning';
      } else if (dayGust >= 41) {
        card.badge = 'ATENÇÃO / RAJADAS';
        card.badge_tipo = 'warning';
      } else if (p50 >= 20) {
        card.badge = 'OBSERVAÇÃO';
        card.badge_tipo = 'info';
      } else {
        card.badge = 'NORMALIDADE';
        card.badge_tipo = 'info';
      }
    }
    if (card?.pilares?.chuva) {
      card.pilares.chuva.val = activeRainAlert
        ? `${p50.toFixed(1)} mm (${probPct}% • P25–P90: ${p25.toFixed(1)}–${p90.toFixed(1)} mm • Teto ${newPicoMax.toFixed(0)} mm)`
        : `${p50.toFixed(1)} mm (${probPct}% • P25–P90: ${p25.toFixed(1)}–${p90.toFixed(1)} mm)`;
    }
    if (card && Array.isArray(card.informe_populacao) && card.informe_populacao.length >= 2) {
      let updatedP2 = String(card.informe_populacao[1] || '');
      if (Math.abs(p50 - oldDayMm) >= 0.05) {
        updatedP2 = updatedP2.replace(
          /\((?:consenso(?: P50)? de|m[eé]dia de|acumulado (?:estimado|previsto) de)\s+\d+(?:[.,]\d+)?\s*mm(?:[^)]*)\)/i,
          `(consenso de ${p50.toFixed(1)} mm no dia; probabilidade de ${probPct}%)`
        );
      }
      if (p50 >= 0.2) {
        const adjShort = rainIntensityLabel.replace(/^Chuva\s+/i, '').toLowerCase();
        const phraseLabel = activeRainAlert
          ? (String(rainAlertDescStr || '').toLowerCase().includes('tempestad')
              ? 'pancadas de chuva com risco de tempestade e trovoadas'
              : 'chuvas intensas em forma de pancadas')
          : `${rainIntensityLabel.toLowerCase()}${hasThunderDay ? ' (com possibilidade de pancadas pontuais e trovoadas)' : ''}`;

        if (/(chuva\s+p[oó]s-frontal\s+)(?:extrema\s*\/\s*muito\s+forte|muito\s+forte|significativa\s+a\s+forte|moderada\s+a\s+forte|fraca\s+a\s+moderada|muito\s+fraca|forte|moderada|fraca)/i.test(updatedP2) && !activeRainAlert) {
          updatedP2 = updatedP2.replace(
            /(chuva\s+p[oó]s-frontal\s+)(?:extrema\s*\/\s*muito\s+forte|muito\s+forte|significativa\s+a\s+forte|moderada\s+a\s+forte|fraca\s+a\s+moderada|muito\s+fraca|forte|moderada|fraca)/i,
            `$1${adjShort}`
          );
        } else if (/sem\s+chuva\s+significativa|tempo\s+seco/i.test(updatedP2) && p50 >= 1.0) {
          updatedP2 = `Previsão de ${phraseLabel} ao longo do dia (consenso de ${p50.toFixed(1)} mm no dia; probabilidade de ${probPct}%).`;
        } else {
          updatedP2 = updatedP2.replace(
            /chuva\s+(?:extrema\s*\/\s*muito\s+forte|muito\s+forte|significativa\s+a\s+forte|moderada\s+a\s+forte|fraca\s+a\s+moderada|muito\s+fraca\s+ou\s+chuvisco|muito\s+fraca|forte|moderada|fraca)(?:\s+e\s+(?:muito\s+isolada|isolada|passageira))?(?:\s*\(com possibilidade[^)]*\))?/i,
            phraseLabel
          );
        }
        if (typeof card.descricao === 'string' && card.descricao) {
          card.descricao = String(card.descricao).replace(
            /Previsão de\s+(?:chuva\s+(?:extrema\s*\/\s*muito\s+forte|muito\s+forte|significativa\s+a\s+forte|moderada\s+a\s+forte|fraca\s+a\s+moderada|muito\s+fraca\s+ou\s+chuvisco|muito\s+fraca|forte|moderada|fraca)|sem\s+chuva\s+significativa)(?:\s*\(com possibilidade[^)]*\))?/i,
            `Previsão de ${phraseLabel}`
          );
        }
      }
      card.informe_populacao[1] = updatedP2;
    }
    const sinEv = meta.sinopse_estruturada?.evolucao_3_dias?.[dIdx];
    if (sinEv && card) {
      sinEv.badge = card.badge;
      sinEv.badge_tipo = card.badge_tipo;
      sinEv.informe_populacao = Array.isArray(card.informe_populacao) ? [...card.informe_populacao] : sinEv.informe_populacao;
      if (sinEv.pilares?.chuva && card.pilares?.chuva) {
        sinEv.pilares.chuva.val = card.pilares.chuva.val;
      }
    }
    const inspDia = meta.inspecao_minuciosa_tempo_severo?.dias_inspecionados?.[dIdx];
    if (inspDia?.chuva) {
      inspDia.chuva.media_continua_modelos_mm = p50;
      inspDia.chuva.teto_tempestade_alerta_mm = newPicoMax;
      inspDia.chuva.faixa_completa_txt = activeRainAlert
        ? `${p50.toFixed(1)} mm (Média) • Até ${newPicoMax.toFixed(0)} mm (Teto Alerta)`
        : `${p50.toFixed(1)} mm`;
    }

    // Rebalanceia os 4 turnos em boletimOficial combinando perfil oficial + globais ao vivo
    if (oficial) {
      const dayTurnRows = oficial.filter((r) => r.data_iso === dateIso);
      if (dayTurnRows.length > 0) {
        const shiftHourSum: Record<string, number> = {};
        for (const s of SHIFTS) {
          let hSum = 0;
          for (let h = s.startH; h < s.endH; h++) {
            const key = `${dateIso}T${String(h).padStart(2, '0')}`;
            hSum += Number(perfilHoraOficial[key] ?? 0);
          }
          const gShiftVal = Number(globalHourlyShiftMap[dateIso]?.[s.name] ?? 0);
          shiftHourSum[s.name] = gShiftVal > 0 ? hSum * 0.65 + gShiftVal * 0.35 : hSum;
        }

        const weights: Record<string, number> = {};
        for (const r of dayTurnRows) {
          const tName = r.turno || r.turno_label || '';
          const oldVal = Number(r.chuva_media ?? 0);
          const offHVal = Number(shiftHourSum[tName] ?? 0);
          const inmLvl = inmetTurnLevels[tName] ?? 0;
          const convBoost = inmLvl >= 3 ? (tName === 'Tarde' || tName === 'Noite' ? 0.5 : 0.2) : inmLvl === 2 ? 0.25 : 0.05;
          const alertBoost = activeRainAlert && tName === 'Tarde' ? 0.8 : activeRainAlert && tName === 'Noite' ? 0.5 : 0;
          weights[tName] = Math.max(0.01, oldVal * 0.5 + offHVal * 0.5 + convBoost + alertBoost);
        }
        const wSum = Object.values(weights).reduce((a, b) => a + b, 0);
        if (p50 <= 0) {
          for (const r of dayTurnRows) {
            r.chuva_media = 0.0;
            r.chuva_faixa_turno = '0.0 mm';
          }
        } else {
          const useObsTurnSplit =
            dIdx === 0 &&
            obsHoje.mediaMm > 0 &&
            brtClockNow.dateIso === dateIso &&
            brtClockNow.hour >= 3 &&
            restantePrevistoHoje !== null &&
            obsHoje.mediaMm + restantePrevistoHoje >= p50 - 0.15;

          if (useObsTurnSplit) {
            const curH = brtClockNow.hour;
            const fracCur = Math.max(0, (60 - brtClockNow.minute) / 60);
            const elapsedTarget = obsHoje.mediaMm;
            const remTarget = Math.max(0, round1(p50 - elapsedTarget));
            const elW: Record<string, number> = {};
            const rmW: Record<string, number> = {};
            for (const s of SHIFTS) {
              let elHrs = 0;
              let rmHrs = 0;
              for (let hh = s.startH; hh < s.endH; hh++) {
                if (hh < curH) elHrs += 1;
                else if (hh === curH) {
                  elHrs += 1 - fracCur;
                  rmHrs += fracCur;
                } else rmHrs += 1;
              }
              const bw = Math.max(0.05, Number(weights[s.name] ?? 0.25));
              elW[s.name] = elHrs > 0 ? bw * (elHrs / 6) : 0;
              rmW[s.name] = rmHrs > 0 ? bw * (rmHrs / 6) : 0;
            }
            const elSum = Object.values(elW).reduce((a, b) => a + b, 0) || 1;
            const rmSum = Object.values(rmW).reduce((a, b) => a + b, 0) || 1;
            let running = 0;
            let heaviestRow = dayTurnRows[0];
            let maxV = -1;
            for (const r of dayTurnRows) {
              const tName = r.turno || r.turno_label || '';
              const ePart = elW[tName] > 0 ? elapsedTarget * (elW[tName] / elSum) : 0;
              const rPart = rmW[tName] > 0 ? remTarget * (rmW[tName] / rmSum) : 0;
              const alloc = round1(ePart + rPart);
              r.chuva_media = alloc;
              running += alloc;
              if (alloc > maxV) {
                maxV = alloc;
                heaviestRow = r;
              }
            }
            const residual = round1(p50 - running);
            if (Math.abs(residual) > 0 && heaviestRow) {
              heaviestRow.chuva_media = round1(Math.max(0, Number(heaviestRow.chuva_media ?? 0) + residual));
            }
          } else {
            let running = 0;
            let heaviestRow = dayTurnRows[0];
            let maxW = -1;
            for (const r of dayTurnRows) {
              const tName = r.turno || r.turno_label || '';
              const w = weights[tName] ?? 0.25;
              if (w > maxW) {
                maxW = w;
                heaviestRow = r;
              }
              const alloc = round1(p50 * (w / wSum));
              r.chuva_media = alloc;
              running += alloc;
            }
            const residual = round1(p50 - running);
            if (Math.abs(residual) > 0) {
              heaviestRow.chuva_media = round1(Math.max(0, Number(heaviestRow.chuva_media ?? 0) + residual));
            }
          }
          for (const r of dayTurnRows) {
            if (activeRainAlert && (r.turno === 'Tarde' || r.turno === 'Noite')) {
              r.chuva_faixa_turno = `${Number(r.chuva_media ?? 0).toFixed(1)} mm (pico até ${alertLimits?.taxaMax ?? 30} mm/h)`;
              r.chuva_prob = Math.max(Number(r.chuva_prob ?? 0), r.turno === 'Tarde' ? 80 : 70);
            } else {
              r.chuva_faixa_turno = `${Number(r.chuva_media ?? 0).toFixed(1)} mm`;
            }
          }

        }

        // Garante coerência bidirecional entre a probabilidade máxima dos turnos e probPct consensual do card diário
        const maxTurnProb = Math.max(...dayTurnRows.map((r) => Number(r.chuva_prob ?? 0)));
        const peakProbOrWeightRow = dayTurnRows.reduce((best, r) => {
          const dMedia = Number(r.chuva_media ?? 0) - Number(best.chuva_media ?? 0);
          if (Math.abs(dMedia) > 0.01) return dMedia > 0 ? r : best;
          return Number(r.chuva_prob ?? 0) > Number(best.chuva_prob ?? 0) ? r : best;
        }, dayTurnRows[0]);
        if (probPct > maxTurnProb && peakProbOrWeightRow) {
          if (maxTurnProb > 0) {
            const probScale = probPct / maxTurnProb;
            for (const r of dayTurnRows) {
              if (Number(r.chuva_media ?? 0) > 0 || r === peakProbOrWeightRow) {
                r.chuva_prob = Math.min(probPct, Math.round(Number(r.chuva_prob ?? 0) * probScale));
              }
            }
          }
          peakProbOrWeightRow.chuva_prob = Math.max(Number(peakProbOrWeightRow.chuva_prob ?? 0), probPct);
        } else if (maxTurnProb > probPct) {
          const probScale = maxTurnProb > 0 ? probPct / maxTurnProb : 0;
          for (const r of dayTurnRows) {
            const prevProb = Number(r.chuva_prob ?? 0);
            if (probPct <= 0) {
              r.chuva_prob = 0;
            } else if (prevProb > 0) {
              const scaled = Math.min(probPct, Math.round(prevProb * probScale));
              r.chuva_prob = Math.max(Math.min(5, probPct), scaled);
            }
          }
          if (probPct > 0) {
            const peakProbRow = dayTurnRows.reduce(
              (best, r) => (Number(r.chuva_prob ?? 0) > Number(best.chuva_prob ?? 0) ? r : best),
              dayTurnRows[0],
            );
            if (peakProbRow && Number(peakProbRow.chuva_prob ?? 0) !== probPct) {
              peakProbRow.chuva_prob = probPct;
            }
          }
        }
      }
    }

    // Sincroniza perfil_horario_oficial_chuva para que gráficos (inclusive dias 4..7) sigam exatamente p50
    if (multi && typeof perfilHoraOficial === 'object') {
      const dayTurnRowsNow = oficial ? oficial.filter((r) => r.data_iso === dateIso) : [];
      if (dayTurnRowsNow.length > 0) {
        for (const s of SHIFTS) {
          const tRow = dayTurnRowsNow.find((r) => (r.turno || r.turno_label) === s.name);
          const targetTurnMm = Math.max(0, Number(tRow?.chuva_media ?? 0));
          const keys = Array.from({ length: 6 }, (_, k) => `${dateIso}T${String(s.startH + k).padStart(2, '0')}`);
          const rawW = keys.map((ky, idxInS) => {
            const existing = Number(perfilHoraOficial[ky] ?? 0);
            return existing > 0 ? existing : (SHIFT_HOURLY_WEIGHTS[s.name]?.[idxInS] ?? 1 / 6);
          });
          const dist = distributeTenthsExact(targetTurnMm, rawW);
          keys.forEach((ky, k) => {
            perfilHoraOficial[ky] = dist[k];
          });
        }
      } else {
        const keys24 = Array.from({ length: 24 }, (_, hr) => `${dateIso}T${String(hr).padStart(2, '0')}`);
        const rawW24 = keys24.map((ky, hr) => {
          const existing = Number(perfilHoraOficial[ky] ?? 0);
          if (existing > 0) return existing;
          const s = SHIFTS.find((sh) => hr >= sh.startH && hr < sh.endH) || SHIFTS[0];
          const wFallback = SHIFT_HOURLY_WEIGHTS[s.name]?.[hr - s.startH] ?? 1 / 6;
          return wFallback;
        });
        const dist24 = distributeTenthsExact(p50, rawW24);
        keys24.forEach((ky, hr) => {
          perfilHoraOficial[ky] = dist24[hr];
        });
      }
      multi.perfil_horario_oficial_chuva = perfilHoraOficial;
    }
  }

  const vals = previstoPorDia.map((d) => Number(d.chuva_media_modelos_mm ?? 0));
  const sum3d = round1(vals.slice(0, 3).reduce((a, b) => a + b, 0));
  const sum4d = round1(vals.slice(0, 4).reduce((a, b) => a + b, 0));
  const sum8d = round1(vals.reduce((a, b) => a + b, 0));

  multi.acumulado_3dias_media = sum3d;
  multi.acumulado_4dias_media = sum4d;
  multi.acumulado_semana_media = sum8d;
  multi.acumulado_8dias_media = sum8d;
  multi.dias_somados = vals;
  const formulaStr =
    previstoPorDia
      .map((d) => `${Number(d.chuva_media_modelos_mm ?? 0).toFixed(1)} mm (${String(d.dia_semana || '').slice(0, 3)})`)
      .join(' + ') + ` = ${sum8d.toFixed(1)} mm`;
  multi.acumulado_semana_formula = formulaStr;
  multi.acumulado_8dias_formula = formulaStr;
  multi.observado_hoje_estacoes = {
    media_mm: obsHoje.mediaMm,
    max_mm: obsHoje.maxMm,
    estacoes_ativas: obsHoje.ativas,
  };
  multi.fontes_ao_vivo_status = {
    atualizado_em_brt: new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    }).format(new Date()),
    recalculado_ao_vivo: alteracoes.length > 0,
    fontes_respondedoras: fontesRespondedoras,
    alteracoes_detectadas: alteracoes,
  };

  if (meta.kpis) {
    meta.kpis.chuva_3d = `${sum3d.toFixed(1)} mm`;
    meta.kpis.chuva_4d = `${sum4d.toFixed(1)} mm`;
    meta.kpis.chuva_8d = `${sum8d.toFixed(1)} mm`;
  }

  return {
    boletimMeta: meta,
    boletimOficial: oficial,
    inmetAvisos: mergedAlerts,
  };
}

function hasIneaTenMmCeiling(ineaPrev: any): boolean {
  return Boolean(ineaPrev && ineaPrev.chuva_max_mm !== undefined && ineaPrev.chuva_max_mm !== null && Number(ineaPrev.chuva_max_mm) >= 10);
}
