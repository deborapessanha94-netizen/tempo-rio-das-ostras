/**
 * Motor oficial de avaliação do Balão/Faixa de Alerta da Página Inicial
 * — TEMPO em Rio das Ostras.
 *
 * TODOS os limiares estão concentrados em RISK_ALERT_THRESHOLDS com citação
 * explícita da fonte oficial correspondente:
 *  - PLANCON Rio das Ostras (Plano de Contingência Municipal — Chuvas Intensas / El Niño,
 *    Prefeitura de Rio das Ostras:
 *    https://www.riodasostras.rj.gov.br/wp-content/uploads/2026/10/plano-de-contingencia-para-enfrentamento-do-fenomeno-el-nino-1.pdf)
 *  - CEMADEN / CEMADEN-RJ (REDEC 1 — Baixadas Litorâneas)
 *  - INMET (Avisos Meteorológicos Oficiais com inclusão explícita de Rio das Ostras)
 *  - INEA Alerta de Cheias (Rio Jundiá — estação 2241036 & RadarTool quando válidos)
 *
 * Regras de integridade:
 *  1. Nunca anunciar "calamidade pública" automaticamente por acumulado de chuva;
 *     calamidade/emergência depende de decreto do poder público.
 *  2. Aviso estadual genérico sem Rio das Ostras (eh_direto_ostras !== true)
 *     NUNCA dispara o balão como alerta local.
 *  3. Dado velho/expirado NUNCA dispara o balão nem comanda o nível principal.
 *  4. Estação isoladamente divergente/suspeita no controle de qualidade NUNCA
 *     dispara o balão sozinha sem aviso explícito de divergência.
 *  5. Chuva prevista é sempre diferenciada de chuva observada (aviso preventivo).
 */

import type {
  AcumuladosDataset,
  BoletimMetadata,
  CemadenGeoRiskDataset,
  IneaRadarToolDataset,
  InmetAviso,
} from './siteData';

type StationLike = Record<string, any>;

export type RiskBannerLevel = 'amarelo' | 'laranja' | 'vermelho';

export type RiskConditionCategory =
  | 'vento'
  | 'chuva_observada'
  | 'chuva_prevista'
  | 'hidrologico'
  | 'geologico'
  | 'inmet';

export type RiskConditionKind = 'observado' | 'aviso_oficial' | 'previsao_preventiva';

export interface RiskConditionItem {
  id: string;
  category: RiskConditionCategory;
  kind: RiskConditionKind;
  level: RiskBannerLevel;
  severityRank: 1 | 2 | 3; // 1=amarelo, 2=laranja, 3=vermelho
  levelLabel: string; // Nível escrito por extenso (acessibilidade)
  title: string;
  detail: string;
  valueLabel: string;
  location: string;
  timestampBrt: string;
  timestampUtc?: string | null;
  ageMinutes?: number | null;
  source: string;
  referenceRule: string;
  areasCited?: string[];
  divergenceWarning?: string | null;
}

export interface StaleSourceNotice {
  source: string;
  lastTimestampBrt: string;
  ageLabel: string;
  reason: string;
}

export interface SafetyGuidanceBlock {
  category: 'vento' | 'chuva' | 'hidro_geo';
  title: string;
  text: string;
}

export interface RiskBannerEvaluation {
  active: boolean;
  level: RiskBannerLevel | null;
  levelLabel: string | null;
  conditions: RiskConditionItem[];
  staleSources: StaleSourceNotice[];
  guidance: SafetyGuidanceBlock[];
  dismissKey: string;
  evaluatedAtBrt: string;
  isSimulation?: boolean;
  simulationLabel?: string | null;
}

/**
 * CONFIGURAÇÃO ÚNICA DE LIMIARES OFICIAIS
 * Alterar somente aqui caso os documentos oficiais sejam atualizados.
 */
export const RISK_ALERT_THRESHOLDS = {
  /**
   * PLANCON Rio das Ostras — Chuva acumulada em 24h (Risco Hidrológico):
   * <= 30 mm Normalidade | 30–70 mm Observação | 70–100 mm Atenção |
   * 100–130 mm Alerta | > 130 mm Alerta Máximo.
   */
  rain24hHydroMm: {
    normalidadeMax: 30,
    observacaoMax: 70,
    atencaoMin: 70, // PLANCON: 70–100 mm/24h (Atenção) -> balão amarelo
    alertaMin: 100, // PLANCON: 100–130 mm/24h (Alerta) -> balão laranja
    alertaMaximoAbove: 130, // PLANCON: > 130 mm/24h (Alerta Máximo) -> balão vermelho
  },

  /**
   * PLANCON Rio das Ostras — Chuva acumulada em 24h (Risco Geológico):
   * <= 20 mm Normalidade | 20–70 mm Observação | 70–100 mm Atenção |
   * > 100 mm Alerta | > 120 mm Alerta Máximo.
   */
  rain24hGeoMm: {
    normalidadeMax: 20,
    observacaoMax: 70,
    atencaoMin: 70,
    alertaAbove: 100,
    alertaMaximoAbove: 120,
  },

  /**
   * PLANCON Rio das Ostras — Gatilhos operacionais de intensidade horária:
   * Até 40 mm/h (gatilho amarelo em conjunto com 30–70 mm/24h);
   * > 40 mm/h até 80 mm/h eleva para Laranja (Alerta);
   * > 80 mm/h eleva para Vermelho (Alerta Máximo).
   */
  rain1hMm: {
    elevaLaranjaAbove: 40, // PLANCON: acima de 40 mm/h -> Laranja (Alerta)
    alertaMaximoAbove: 80, // PLANCON: acima de 80 mm/h -> Vermelho (Alerta Máximo)
  },

  /**
   * PLANCON Rio das Ostras — Vendaval / Rajadas (adaptado de Beaufort):
   * <= 40 km/h Risco Baixo | 41–55 km/h Risco Moderado (Amarelo) |
   * 56–75 km/h Risco Alto (Laranja) | > 75 km/h Risco Muito Alto (Vermelho).
   */
  windGustKmh: {
    baixoMax: 40,
    moderadoMin: 41, // PLANCON: 41–55 km/h -> balão amarelo
    altoMin: 56, // PLANCON: 56–75 km/h -> balão laranja
    muitoAltoAbove: 75, // PLANCON: > 75 km/h -> balão vermelho
  },

  /**
   * INMET — Referência de rajadas em avisos de tempestade e severidades que disparam o balão:
   * Amarelo (Perigo Potencial): 40–60 km/h (não dispara sozinho salvo critério local);
   * Laranja (Perigo): 60–100 km/h -> dispara balão Laranja;
   * Vermelho (Grande Perigo): > 100 km/h -> dispara balão Vermelho.
   */
  inmetTriggerColors: ['laranja', 'vermelho'] as const,

  /**
   * CEMADEN / CEMADEN-RJ — Níveis de risco hidrológico e geológico para Rio das Ostras:
   * Baixo / Moderado -> monitoramento; Alto -> balão Laranja; Muito Alto -> balão Vermelho.
   */
  cemadenTriggerLevels: ['ALTO', 'MUITO ALTO'] as const,

  /**
   * INEA — Rio Jundiá (estação 2241036, Cantagalo / Rio das Ostras):
   * Atenção 1,99 m | Alerta 2,27 m (Laranja) | Transbordamento 2,84 m (Vermelho).
   */
  rioJundiaCotaM: {
    atencao: 1.99,
    alerta: 2.27,
    transbordo: 2.84,
  },

  /**
   * Validade máxima (em minutos) para considerar cada fonte atual.
   * Acima disso a fonte é classificada como desatualizada e NÃO dispara balão como atual.
   */
  maxAgeMinutes: {
    stationReading: 90, // Leituras PWS / PCD: até 1h30
    gustPeakToday: 180, // Pico de rajada hoje: até 3h para seguir visível como risco ativo
    rioJundia: 120, // Régua INEA: até 2h
    radarTool: 120, // RadarTool INEA: 2h (validade oficial do endpoint)
    cemadenBoletim: 24 * 60, // Boletim CEMADEN / CEMADEN-RJ: até 24h
    inmetAheadLeadMin: 180, // Aviso INMET já publicado e começando em até 3h
  },

  /**
   * Controle de qualidade cruzado (estação divergente/suspeita isolada):
   * Se >= 2 outras estações online na cidade têm leitura muito inferior,
   * a leitura isolada é marcada como divergente e não comanda o balão sozinha.
   */
  stationQc: {
    minPeerStations: 2,
    windPeerMaxCalmKmh: 16,
    windIsolationRatio: 3.0,
    rain24hPeerMaxLowMm: 10,
    rain1hPeerMaxLowMm: 5,
  },
} as const;

export const LEVEL_METADATA: Record<
  RiskBannerLevel,
  { rank: 1 | 2 | 3; label: string; shortLabel: string }
> = {
  amarelo: {
    rank: 1,
    label: 'NÍVEL AMARELO — ATENÇÃO / RISCO MODERADO',
    shortLabel: 'Atenção (Moderado)',
  },
  laranja: {
    rank: 2,
    label: 'NÍVEL LARANJA — ALERTA / RISCO ALTO',
    shortLabel: 'Alerta (Alto)',
  },
  vermelho: {
    rank: 3,
    label: 'NÍVEL VERMELHO — ALERTA MÁXIMO / RISCO MUITO ALTO',
    shortLabel: 'Alerta Máximo (Muito Alto)',
  },
};

const SAFETY_GUIDANCE_LIBRARY: Record<'vento' | 'chuva' | 'hidro_geo', SafetyGuidanceBlock> = {
  vento: {
    category: 'vento',
    title: 'Rajadas / Vento forte',
    text: 'Não se abrigue debaixo de árvores, evite estacionar próximo a torres, postes e placas de propaganda, e recolha objetos soltos em varandas ou quintais.',
  },
  chuva: {
    category: 'chuva',
    title: 'Chuva intensa / Alagamentos',
    text: 'Não atravesse vias alagadas a pé ou de carro, evite pontilhões e redobre a atenção próximo a rios, canais e áreas baixas.',
  },
  hidro_geo: {
    category: 'hidro_geo',
    title: 'Risco Hidrológico / Geológico',
    text: 'Acompanhe as orientações da Defesa Civil. Em áreas de encosta ou talude, observe sinais como trincas, estalos ou água barrenta e busque local seguro.',
  },
};

export interface RiskBannerInputs {
  acumulados?: AcumuladosDataset | null;
  inmetAvisos?: InmetAviso[] | null;
  boletimMeta?: (BoletimMetadata & Record<string, any>) | null;
  cemadenGeoRisk?: CemadenGeoRiskDataset | null;
  ineaRadarTool?: IneaRadarToolDataset | null;
  nowMs?: number;
}

/** Formata um timestamp (ms) em BRT (America/Sao_Paulo). */
export function formatBrtDateTime(ms: number, withDate = true): string {
  const dt = new Date(ms);
  const opts: Intl.DateTimeFormatOptions = withDate
    ? {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }
    : {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
      };
  return `${new Intl.DateTimeFormat('pt-BR', opts).format(dt).replace(',', '')} BRT`;
}

/** Formata um timestamp (ms) em UTC compacto (ex.: 21/12/2026 15:00 UTC). */
export function formatUtcDateTime(ms: number): string {
  const dt = new Date(ms);
  const s = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(dt)
    .replace(',', '');
  return `${s} UTC`;
}

/** Interpreta datas nos formatos usados pelos JSONs do portal (assumindo BRT -03:00 quando sem fuso). */
export function parsePortalTimestampMs(raw?: string | null): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || /offline|sem dados/i.test(s)) return null;

  // ISO com timezone explícito (Z ou +/-HH:MM)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(s)) {
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }

  // YYYY-MM-DD HH:MM(:SS) — convenção BRT (-03:00) no portal
  const mIso = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (mIso) {
    const iso = `${mIso[1]}-${mIso[2]}-${mIso[3]}T${mIso[4]}:${mIso[5]}:${mIso[6] || '00'}-03:00`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  }

  // DD/MM/YYYY HH:MM(:SS) ou DD/MM/YYYY às HH:MM — BRT (-03:00)
  const mBr = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(?:às\s+)?(\d{2}):(\d{2})(?::(\d{2}))?)?/i);
  if (mBr) {
    const hh = mBr[4] || '12';
    const mm = mBr[5] || '00';
    const ss = mBr[6] || '00';
    const iso = `${mBr[3]}-${mBr[2]}-${mBr[1]}T${hh}:${mm}:${ss}-03:00`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  }

  const fallback = Date.parse(s);
  return Number.isFinite(fallback) ? fallback : null;
}

/** Combina o dia BRT de referência com um horário "HH:MM" da estação. */
function parseSameDayBrtClockMs(hhmm: string | null | undefined, refMs: number): number | null {
  if (!hhmm) return null;
  const m = String(hhmm).trim().match(/^(\d{2}):(\d{2})/);
  if (!m) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(refMs)); // YYYY-MM-DD
  const ms = Date.parse(`${parts}T${m[1]}:${m[2]}:00-03:00`);
  return Number.isFinite(ms) ? ms : null;
}

function formatAgeLabel(ageMinutes: number): string {
  if (ageMinutes < 60) return `${Math.round(ageMinutes)} min`;
  const h = ageMinutes / 60;
  if (h < 48) return `${h.toFixed(1).replace('.', ',')} h`;
  return `${(h / 24).toFixed(1).replace('.', ',')} dias`;
}

function fmtNum(v: number, dec = 1): string {
  return Number(v).toFixed(dec).replace('.', ',');
}

function normalizeText(s?: string | null): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function classifyGustLevel(gustKmh: number): RiskBannerLevel | null {
  const t = RISK_ALERT_THRESHOLDS.windGustKmh;
  if (gustKmh > t.muitoAltoAbove) return 'vermelho';
  if (gustKmh >= t.altoMin) return 'laranja';
  if (gustKmh >= t.moderadoMin) return 'amarelo';
  return null;
}

function classifyRainLevel(rain24hMm: number, rain1hMm: number): {
  level: RiskBannerLevel | null;
  rule: string;
  hydroLabel: string;
  geoAlertMax: boolean;
} {
  const h = RISK_ALERT_THRESHOLDS.rain24hHydroMm;
  const g = RISK_ALERT_THRESHOLDS.rain24hGeoMm;
  const i = RISK_ALERT_THRESHOLDS.rain1hMm;

  let level: RiskBannerLevel | null = null;
  let rule = '';
  let hydroLabel = 'Normalidade';
  const geoAlertMax = rain24hMm > g.alertaMaximoAbove;

  if (rain1hMm > i.alertaMaximoAbove || rain24hMm > h.alertaMaximoAbove) {
    level = 'vermelho';
    hydroLabel = 'Alerta Máximo';
    rule =
      rain1hMm > i.alertaMaximoAbove
        ? 'PLANCON (> 80 mm/h — Alerta Máximo)'
        : 'PLANCON (> 130 mm/24h — Alerta Máximo)';
  } else if (rain1hMm > i.elevaLaranjaAbove || rain24hMm >= h.alertaMin) {
    level = 'laranja';
    hydroLabel = 'Alerta';
    rule =
      rain1hMm > i.elevaLaranjaAbove
        ? 'PLANCON (> 40 mm/h — gatilho Laranja)'
        : 'PLANCON (100–130 mm/24h — Alerta)';
  } else if (rain24hMm >= h.atencaoMin) {
    level = 'amarelo';
    hydroLabel = 'Atenção';
    rule = 'PLANCON (70–100 mm/24h — Atenção)';
  }

  return { level, rule, hydroLabel, geoAlertMax };
}

function isStationFlaggedSuspect(st: StationLike): boolean {
  return Boolean(
    st.qc_suspeita ||
      st.suspeita ||
      st.divergente ||
      st.outlier ||
      st.qc_status === 'suspeita' ||
      st.qc_status === 'divergente'
  );
}

/**
 * Avalia todas as fontes oficiais e sensores do portal e produz o estado do
 * Balão de Alerta da Página Inicial.
 */
export function evaluateRiskAlertBanner(inputs: RiskBannerInputs): RiskBannerEvaluation {
  const nowMs = inputs.nowMs ?? Date.now();
  const conditions: RiskConditionItem[] = [];
  const staleSources: StaleSourceNotice[] = [];

  const stationsRaw: StationLike[] = [
    ...((inputs.acumulados?.estacoes_pluviometricas as any[]) ||
      (inputs.acumulados?.estacoes as any[]) ||
      []),
  ].filter((s) => s && s.categoria !== 'inea');

  // Inclui o pluviômetro acoplado ao Rio Jundiá se tiver leitura de chuva
  const jundia = inputs.acumulados?.estacao_rio_jundia as StationLike | undefined;

  // Filtrar estações frescas e online
  const freshStations: Array<{
    st: StationLike;
    tsMs: number;
    ageMin: number;
  }> = [];

  for (const st of stationsRaw) {
    const tsMs = parsePortalTimestampMs(st.ultima_leitura);
    if (!st.online || tsMs === null) continue;
    const ageMin = (nowMs - tsMs) / 60_000;
    if (ageMin > RISK_ALERT_THRESHOLDS.maxAgeMinutes.stationReading) {
      staleSources.push({
        source: `Estação ${st.nome_curto || st.codigo}`,
        lastTimestampBrt: formatBrtDateTime(tsMs),
        ageLabel: formatAgeLabel(ageMin),
        reason: 'Leitura da estação acima do limite de 90 min (não comanda o balão).',
      });
      continue;
    }
    freshStations.push({ st, tsMs, ageMin: Math.max(0, ageMin) });
  }

  // =========================================================================
  // 1. VENTOS / RAJADAS FORTES OBSERVADOS NAS ESTAÇÕES (PLANCON / Beaufort)
  // =========================================================================
  const windCandidates: Array<{
    st: StationLike;
    gustKmh: number;
    peakMs: number;
    ageMin: number;
    suspectFlag: boolean;
    sourceKind: 'atual' | 'pico_recente';
  }> = [];

  for (const { st, tsMs, ageMin } of freshStations) {
    const curGust =
      st.rajada_atual !== null && st.rajada_atual !== undefined ? Number(st.rajada_atual) : null;
    const curWind =
      st.vento_atual !== null && st.vento_atual !== undefined ? Number(st.vento_atual) : null;
    const effNow = Math.max(curGust ?? 0, curWind ?? 0);

    let bestGust = effNow;
    let peakMs = tsMs;
    let sourceKind: 'atual' | 'pico_recente' = 'atual';

    // Considera rajada_max_hoje apenas se o horário do pico for recente (<= 3h)
    const maxHoje =
      st.rajada_max_hoje !== null && st.rajada_max_hoje !== undefined
        ? Number(st.rajada_max_hoje)
        : null;
    if (maxHoje !== null && maxHoje > bestGust) {
      const peakTodayMs = parseSameDayBrtClockMs(st.hora_rajada_max_hoje, nowMs);
      if (peakTodayMs !== null) {
        const peakAgeMin = (nowMs - peakTodayMs) / 60_000;
        if (peakAgeMin >= -10 && peakAgeMin <= RISK_ALERT_THRESHOLDS.maxAgeMinutes.gustPeakToday) {
          bestGust = maxHoje;
          peakMs = peakTodayMs;
          sourceKind = 'pico_recente';
        }
      }
    }

    if (bestGust > 0) {
      windCandidates.push({
        st,
        gustKmh: bestGust,
        peakMs,
        ageMin: Math.max(0, (nowMs - peakMs) / 60_000),
        suspectFlag: isStationFlaggedSuspect(st),
        sourceKind,
      });
    }
  }

  // Avalia a maior rajada válida aplicando controle de qualidade cruzado
  const triggeredWind = windCandidates
    .filter((c) => classifyGustLevel(c.gustKmh) !== null)
    .sort((a, b) => b.gustKmh - a.gustKmh);

  if (triggeredWind.length > 0) {
    const top = triggeredWind[0];
    const peers = windCandidates.filter((c) => c.st.codigo !== top.st.codigo && !c.suspectFlag);
    const allPeersCalm =
      peers.length >= RISK_ALERT_THRESHOLDS.stationQc.minPeerStations &&
      peers.every(
        (p) =>
          p.gustKmh <= RISK_ALERT_THRESHOLDS.stationQc.windPeerMaxCalmKmh &&
          top.gustKmh / Math.max(1, p.gustKmh) >= RISK_ALERT_THRESHOLDS.stationQc.windIsolationRatio
      );

    const isIsolatedSuspect = top.suspectFlag || allPeersCalm;
    const lvl = classifyGustLevel(top.gustKmh)!;
    const meta = LEVEL_METADATA[lvl];

    if (isIsolatedSuspect) {
      // Estação divergente/suspeita NÃO dispara o balão sozinha como alerta confirmado
      staleSources.push({
        source: `Estação ${top.st.nome_curto || top.st.codigo} (rajada ${fmtNum(top.gustKmh, 0)} km/h)`,
        lastTimestampBrt: formatBrtDateTime(top.peakMs),
        ageLabel: formatAgeLabel(top.ageMin),
        reason:
          'Leitura isolada divergente no controle de qualidade em relação às demais estações da cidade — não dispara alerta sozinha.',
      });
    } else {
      const riscoTxt =
        lvl === 'vermelho'
          ? 'risco muito alto de vendaval'
          : lvl === 'laranja'
            ? 'risco alto de rajadas fortes'
            : 'risco moderado de vento forte';
      const extraStations = triggeredWind
        .slice(1)
        .filter((x) => !x.suspectFlag)
        .map((x) => `${x.st.nome_curto || x.st.codigo} (${fmtNum(x.gustKmh, 0)} km/h)`);

      conditions.push({
        id: `vento_${lvl}_${top.st.codigo}`,
        category: 'vento',
        kind: 'observado',
        level: lvl,
        severityRank: meta.rank,
        levelLabel: meta.shortLabel,
        title: `Rajada forte observada: ${fmtNum(top.gustKmh, 0)} km/h (${riscoTxt})`,
        detail:
          (top.sourceKind === 'pico_recente'
            ? `Pico recente registrado na estação ${top.st.nome_curto || top.st.codigo}.`
            : `Rajada medida agora na estação ${top.st.nome_curto || top.st.codigo}.`) +
          (extraStations.length ? ` Também acima do limiar: ${extraStations.join(', ')}.` : ''),
        valueLabel: `${fmtNum(top.gustKmh, 0)} km/h`,
        location:
          top.st.bairro && top.st.bairro !== (top.st.nome_curto || top.st.codigo)
            ? `${top.st.nome_curto || top.st.codigo} (${top.st.bairro})`
            : `${top.st.nome_curto || top.st.codigo}`,
        timestampBrt: formatBrtDateTime(top.peakMs),
        ageMinutes: Math.round(top.ageMin),
        source: `Estação ${top.st.nome_curto || top.st.codigo} (${top.st.rede || 'Rede Local'})`,
        referenceRule:
          lvl === 'vermelho'
            ? 'PLANCON (> 75 km/h — Risco Muito Alto)'
            : lvl === 'laranja'
              ? 'PLANCON (56–75 km/h — Risco Alto)'
              : 'PLANCON (41–55 km/h — Risco Moderado)',
      });
    }
  }

  // =========================================================================
  // 2. CHUVA OBSERVADA EM NÍVEL ALTO (PLANCON 24h & INTENSIDADE HORÁRIA 1h)
  // =========================================================================
  const rainStations: Array<{
    codigo: string;
    nome: string;
    bairro: string;
    rede: string;
    rain24h: number;
    rain1h: number;
    tsMs: number;
    ageMin: number;
    suspectFlag: boolean;
  }> = freshStations.map(({ st, tsMs, ageMin }) => ({
    codigo: String(st.codigo || st.nome_curto || 'EST'),
    nome: String(st.nome_curto || st.nome || st.codigo),
    bairro: String(st.bairro || ''),
    rede: String(st.rede || 'Rede Local'),
    rain24h: Number(st.chuva_24h ?? 0) || 0,
    rain1h: Math.max(Number(st.chuva_1h ?? 0) || 0, Number(st.chuva_taxa_atual ?? 0) || 0),
    tsMs,
    ageMin,
    suspectFlag: isStationFlaggedSuspect(st),
  }));

  if (jundia && jundia.online) {
    const jTs = parsePortalTimestampMs(jundia.ultima_leitura);
    if (jTs !== null) {
      const jAge = (nowMs - jTs) / 60_000;
      if (jAge <= RISK_ALERT_THRESHOLDS.maxAgeMinutes.rioJundia) {
        rainStations.push({
          codigo: String(jundia.codigo || 'INEA-2241036'),
          nome: String(jundia.nome_curto || 'Rio Jundiá (Cantagalo)'),
          bairro: String(jundia.bairro || 'Cantagalo'),
          rede: 'INEA Alerta de Cheias',
          rain24h: Number(jundia.chuva_pluvio_24h ?? 0) || 0,
          rain1h: Number(jundia.chuva_pluvio_1h ?? 0) || 0,
          tsMs: jTs,
          ageMin: Math.max(0, jAge),
          suspectFlag: isStationFlaggedSuspect(jundia),
        });
      }
    }
  }

  const triggeredRain = rainStations
    .map((s) => ({ s, cls: classifyRainLevel(s.rain24h, s.rain1h) }))
    .filter((x) => x.cls.level !== null)
    .sort((a, b) => {
      const ra = LEVEL_METADATA[a.cls.level!].rank;
      const rb = LEVEL_METADATA[b.cls.level!].rank;
      if (rb !== ra) return rb - ra;
      return Math.max(b.s.rain24h, b.s.rain1h * 2) - Math.max(a.s.rain24h, a.s.rain1h * 2);
    });

  if (triggeredRain.length > 0) {
    const top = triggeredRain[0];
    const peers = rainStations.filter((p) => p.codigo !== top.s.codigo && !p.suspectFlag);
    const isolatedRainSuspect =
      top.s.suspectFlag ||
      (peers.length >= RISK_ALERT_THRESHOLDS.stationQc.minPeerStations &&
        peers.every(
          (p) =>
            p.rain24h < RISK_ALERT_THRESHOLDS.stationQc.rain24hPeerMaxLowMm &&
            p.rain1h < RISK_ALERT_THRESHOLDS.stationQc.rain1hPeerMaxLowMm
        ));

    if (isolatedRainSuspect) {
      staleSources.push({
        source: `Pluviômetro ${top.s.nome} (${fmtNum(top.s.rain24h, 1)} mm/24h · ${fmtNum(top.s.rain1h, 1)} mm/h)`,
        lastTimestampBrt: formatBrtDateTime(top.s.tsMs),
        ageLabel: formatAgeLabel(top.s.ageMin),
        reason:
          'Acumulado isolado divergente em relação aos demais pluviômetros da cidade — não dispara alerta sozinho.',
      });
    } else {
      const lvl = top.cls.level!;
      const meta = LEVEL_METADATA[lvl];
      const byRate = top.s.rain1h > RISK_ALERT_THRESHOLDS.rain1hMm.elevaLaranjaAbove;
      const valueLabel = byRate
        ? `${fmtNum(top.s.rain1h, 1)} mm/h (${fmtNum(top.s.rain24h, 1)} mm/24h)`
        : `${fmtNum(top.s.rain24h, 1)} mm em 24h`;

      const planconNote =
        lvl === 'vermelho'
          ? ' O PLANCON municipal prevê ações emergenciais neste patamar e possível avaliação de decreto pelo poder público (calamidade/emergência depende de decreto oficial).'
          : top.cls.geoAlertMax
            ? ' Acima de 120 mm/24h também atinge o patamar de Alerta Máximo para risco geológico no PLANCON.'
            : '';

      const extraPluvs = triggeredRain
        .slice(1)
        .filter((x) => !x.s.suspectFlag)
        .map((x) => `${x.s.nome} (${fmtNum(x.s.rain24h, 1)} mm/24h)`);

      conditions.push({
        id: `chuva_obs_${lvl}_${top.s.codigo}`,
        category: 'chuva_observada',
        kind: 'observado',
        level: lvl,
        severityRank: meta.rank,
        levelLabel: `${top.cls.hydroLabel} (PLANCON)`,
        title: byRate
          ? `Chuva muito intensa observada: ${fmtNum(top.s.rain1h, 1)} mm em 1h`
          : `Acumulado elevado de chuva observada: ${fmtNum(top.s.rain24h, 1)} mm em 24h`,
        detail:
          `Medido em ${top.s.nome} (${fmtNum(top.s.rain24h, 1)} mm/24h · ${fmtNum(top.s.rain1h, 1)} mm/1h).` +
          (extraPluvs.length ? ` Outros pluviômetros elevados: ${extraPluvs.join(', ')}.` : '') +
          planconNote,
        valueLabel,
        location: top.s.bairro && top.s.bairro !== top.s.nome ? `${top.s.nome} (${top.s.bairro})` : top.s.nome,
        timestampBrt: formatBrtDateTime(top.s.tsMs),
        ageMinutes: Math.round(top.s.ageMin),
        source: `${top.s.rede} · ${top.s.nome}`,
        referenceRule: top.cls.rule,
      });
    }
  }

  // =========================================================================
  // 3. CEMADEN / CEMADEN-RJ — RISCO HIDROLÓGICO E GEOLÓGICO (SEPARADOS)
  // =========================================================================
  const cemaden = inputs.boletimMeta?.cemaden_riscos;
  if (cemaden) {
    const cemTs = parsePortalTimestampMs(cemaden.atualizacao || cemaden.data_boletim);
    const cemAgeMin = cemTs !== null ? (nowMs - cemTs) / 60_000 : null;
    const cemIsStale =
      cemTs === null || cemAgeMin === null || cemAgeMin > RISK_ALERT_THRESHOLDS.maxAgeMinutes.cemadenBoletim;

    const rjHidro = cemaden.cemaden_rj_tempo_real?.risco_hidrologico;
    const alHidro = cemaden.alerta_rj_hidrologico;
    const hidroNivelNorm = normalizeText(rjHidro?.nivel || alHidro?.nivel);

    const rjGeo = cemaden.cemaden_rj_tempo_real?.risco_geologico;
    const alGeo = cemaden.alerta_rj_geologico;
    const geoNivelNorm = normalizeText(rjGeo?.nivel || alGeo?.nivel);

    if (cemIsStale) {
      if (hidroNivelNorm === 'ALTO' || hidroNivelNorm === 'MUITO ALTO' || geoNivelNorm === 'ALTO' || geoNivelNorm === 'MUITO ALTO') {
        staleSources.push({
          source: 'CEMADEN / CEMADEN-RJ',
          lastTimestampBrt: cemTs ? formatBrtDateTime(cemTs) : String(cemaden.atualizacao || '--'),
          ageLabel: cemAgeMin !== null ? formatAgeLabel(cemAgeMin) : 'desconhecida',
          reason: 'Boletim CEMADEN com mais de 24h (não dispara balão como risco atual).',
        });
      }
    } else {
      const pushCemaden = (
        type: 'hidrologico' | 'geologico',
        nivelNorm: string,
        diag: string | undefined,
        foco: string | undefined,
        setores: string[] | undefined
      ) => {
        if (nivelNorm !== 'ALTO' && nivelNorm !== 'MUITO ALTO') return;
        const lvl: RiskBannerLevel = nivelNorm === 'MUITO ALTO' ? 'vermelho' : 'laranja';
        const meta = LEVEL_METADATA[lvl];
        const tipoNome = type === 'hidrologico' ? 'Risco Hidrológico' : 'Risco Geológico';
        const nivelPretty = nivelNorm === 'MUITO ALTO' ? 'Muito Alto' : 'Alto';
        const areas = [
          ...(foco ? [foco] : []),
          ...((setores || []).filter((s) => s && s !== foco)),
        ].slice(0, 3);

        conditions.push({
          id: `cemaden_${type}_${lvl}`,
          category: type,
          kind: 'aviso_oficial',
          level: lvl,
          severityRank: meta.rank,
          levelLabel: `${tipoNome} ${nivelPretty}`,
          title: `${tipoNome} ${nivelPretty} para Rio das Ostras (CEMADEN-RJ)`,
          detail:
            diag ||
            `${tipoNome} classificado como ${nivelPretty} para Rio das Ostras (REDEC 1 — Baixadas Litorâneas).`,
          valueLabel: nivelPretty,
          location: 'Rio das Ostras · REDEC 1 (Baixadas Litorâneas)',
          timestampBrt: formatBrtDateTime(cemTs!),
          ageMinutes: Math.round(Math.max(0, cemAgeMin!)),
          source: 'CEMADEN / CEMADEN-RJ',
          referenceRule: `CEMADEN-RJ (${tipoNome} ${nivelPretty})`,
          areasCited: areas,
        });
      };

      pushCemaden(
        'hidrologico',
        hidroNivelNorm,
        rjHidro?.diagnostico || alHidro?.descricao_oficial,
        rjHidro?.foco_municipal,
        alHidro?.setores_rio_das_ostras
      );
      pushCemaden(
        'geologico',
        geoNivelNorm,
        rjGeo?.diagnostico || alGeo?.descricao_oficial,
        rjGeo?.foco_municipal,
        alGeo?.setores_rio_das_ostras
      );
    }
  }

  // =========================================================================
  // 4. INMET — AVISOS VIGENTES LARANJA / VERMELHO INCLUINDO RIO DAS OSTRAS
  //    (Aviso estadual genérico sem eh_direto_ostras === true NUNCA dispara!)
  // =========================================================================
  const seenInmetKey = new Set<string>();
  for (const av of inputs.inmetAvisos || []) {
    if (!av || av.eh_direto_ostras !== true) continue; // Regra estrita: apenas com o município incluído!

    const corNorm = normalizeText(av.cor_nome || av.cor_badge || av.severidade);
    let lvl: RiskBannerLevel | null = null;
    if (corNorm.includes('VERMELH') || corNorm.includes('GRANDE PERIGO')) {
      lvl = 'vermelho';
    } else if (corNorm.includes('LARANJ') || (corNorm.includes('PERIGO') && !corNorm.includes('POTENCIAL'))) {
      lvl = 'laranja';
    }
    if (!lvl) continue;

    const iniMs = parsePortalTimestampMs(av.inicio);
    const fimMs = parsePortalTimestampMs(av.fim);

    // Expirado -> dado velho, nunca dispara!
    if (fimMs !== null && nowMs > fimMs) continue;
    // Ainda longe de entrar em vigor (> 3h antes do início) -> não é alerta vigente agora
    if (iniMs !== null && nowMs < iniMs - RISK_ALERT_THRESHOLDS.maxAgeMinutes.inmetAheadLeadMin * 60_000) {
      continue;
    }

    const dedupKey = `${lvl}_${normalizeText(av.descricao)}_${av.fim || ''}`;
    if (seenInmetKey.has(dedupKey)) continue;
    seenInmetKey.add(dedupKey);

    const meta = LEVEL_METADATA[lvl];
    const corLabel = lvl === 'vermelho' ? 'Vermelho (Grande Perigo)' : 'Laranja (Perigo)';
    const validadeBrt =
      av.inicio_formatado && av.fim_formatado
        ? `${av.inicio_formatado} até ${av.fim_formatado} BRT`
        : fimMs
          ? `Válido até ${formatBrtDateTime(fimMs)}`
          : 'Vigente';
    const validadeUtc = fimMs ? `Fim oficial: ${formatUtcDateTime(fimMs)}` : null;
    const riscoResumo = Array.isArray(av.riscos) && av.riscos.length > 0 ? av.riscos[0] : '';

    conditions.push({
      id: `inmet_${av.id || dedupKey}`,
      category: 'inmet',
      kind: 'aviso_oficial',
      level: lvl,
      severityRank: meta.rank,
      levelLabel: `Aviso INMET ${corLabel}`,
      title: `Aviso oficial INMET ${lvl === 'vermelho' ? 'Vermelho' : 'Laranja'}: ${av.descricao || 'Tempo Severo'}`,
      detail:
        riscoResumo ||
        `Aviso oficial vigente do INMET incluindo Rio das Ostras e Baixadas Litorâneas (${corLabel}).`,
      valueLabel: corLabel,
      location: 'Rio das Ostras / Baixadas Litorâneas',
      timestampBrt: validadeBrt,
      timestampUtc: validadeUtc,
      source: 'INMET — Avisos Meteorológicos Oficiais',
      referenceRule:
        lvl === 'vermelho'
          ? 'INMET Vermelho — Grande Perigo (inclui Rio das Ostras)'
          : 'INMET Laranja — Perigo (rajadas ref. 60–100 km/h · inclui Rio das Ostras)',
    });
  }

  // =========================================================================
  // 5. INEA — RIO JUNDIÁ & RADARTOOL (SOMENTE SE VÁLIDOS E ATUALIZADOS)
  // =========================================================================
  if (jundia && jundia.online) {
    const jTs = parsePortalTimestampMs(jundia.ultima_leitura);
    const jAge = jTs !== null ? (nowMs - jTs) / 60_000 : null;
    const cotaNum = parseFloat(String(jundia.nivel_rio || '').replace(',', '.'));
    const statusNorm = normalizeText(jundia.status_rio);

    if (jTs !== null && jAge !== null && jAge <= RISK_ALERT_THRESHOLDS.maxAgeMinutes.rioJundia && Number.isFinite(cotaNum)) {
      let jLvl: RiskBannerLevel | null = null;
      if (cotaNum >= RISK_ALERT_THRESHOLDS.rioJundiaCotaM.transbordo || statusNorm.includes('TRANSBORD')) {
        jLvl = 'vermelho';
      } else if (cotaNum >= RISK_ALERT_THRESHOLDS.rioJundiaCotaM.alerta || statusNorm === 'ALERTA' || statusNorm.includes('ALERTA MAX')) {
        jLvl = 'laranja';
      }
      if (jLvl) {
        const meta = LEVEL_METADATA[jLvl];
        conditions.push({
          id: `inea_jundia_${jLvl}`,
          category: 'hidrologico',
          kind: 'observado',
          level: jLvl,
          severityRank: meta.rank,
          levelLabel: `Rio Jundiá em ${jundia.status_rio || meta.shortLabel}`,
          title: `Nível elevado no Rio Jundiá: ${fmtNum(cotaNum, 2)} m (${jundia.status_rio || 'Alerta'})`,
          detail: `Régua INEA 2241036 em ${fmtNum(cotaNum, 2)} m (cota de alerta ${fmtNum(RISK_ALERT_THRESHOLDS.rioJundiaCotaM.alerta, 2)} m · transbordo ${fmtNum(RISK_ALERT_THRESHOLDS.rioJundiaCotaM.transbordo, 2)} m). Tendência: ${jundia.tendencia_rio || 'em monitoramento'}.`,
          valueLabel: `${fmtNum(cotaNum, 2)} m`,
          location: 'Bacia do Rio Jundiá (Cantagalo / Rio das Ostras)',
          timestampBrt: formatBrtDateTime(jTs),
          ageMinutes: Math.round(Math.max(0, jAge)),
          source: 'INEA — Alerta de Cheias (Estação 2241036)',
          referenceRule: 'INEA Alerta de Cheias — Cotas Rio Jundiá',
        });
      }
    }
  }

  const rt = inputs.ineaRadarTool;
  if (rt) {
    const rtIdx = Number(rt.estagio_indice ?? 0);
    const rtStale = Boolean(
      rt.desatualizado ||
        !rt.disponivel ||
        (rt.idade_minutos != null && rt.idade_minutos > (rt.validade_minutos || RISK_ALERT_THRESHOLDS.maxAgeMinutes.radarTool))
    );
    if (rtStale && rtIdx >= 2) {
      staleSources.push({
        source: `INEA RadarTool (último estágio: ${rt.estagio || '--'})`,
        lastTimestampBrt: rt.horario_dado_brt || '--',
        ageLabel: rt.idade_minutos != null ? formatAgeLabel(rt.idade_minutos) : 'desatualizado',
        reason: 'RadarTool fora da validade oficial (2h) — não dispara o balão como estágio atual.',
      });
    } else if (!rtStale && rtIdx >= 2) {
      const rtLvl: RiskBannerLevel = rtIdx >= 3 ? 'vermelho' : 'laranja';
      const meta = LEVEL_METADATA[rtLvl];
      conditions.push({
        id: `inea_radartool_${rtLvl}`,
        category: 'hidrologico',
        kind: 'aviso_oficial',
        level: rtLvl,
        severityRank: meta.rank,
        levelLabel: `INEA RadarTool — ${rt.estagio || meta.shortLabel}`,
        title: `Estágio operacional INEA RadarTool: ${rt.estagio || 'Alerta'}`,
        detail: `Município de Rio das Ostras classificado em estágio '${rt.estagio}' no monitoramento hidrológico estadual do INEA.`,
        valueLabel: rt.estagio || 'Alerta',
        location: 'Rio das Ostras (INEA RadarTool)',
        timestampBrt: rt.horario_dado_brt || '--',
        timestampUtc: rt.horario_dado_utc ? `${rt.horario_dado_utc}` : null,
        ageMinutes: rt.idade_minutos != null ? Math.round(rt.idade_minutos) : null,
        source: 'INEA — RadarTool / Alerta de Cheias RJ',
        referenceRule: 'INEA RadarTool (estágio Alerta / Alerta Máximo)',
      });
    }
  }

  // =========================================================================
  // 6. CHUVA PREVISTA ELEVADA HOJE (AVISO PREVENTIVO — NUNCA FATO OCORRIDO)
  // =========================================================================
  const prevDias = (inputs.boletimMeta as any)?.analise_precipitacao_multifonte?.previsto_por_dia;
  if (Array.isArray(prevDias) && prevDias.length > 0) {
    const todayIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(nowMs));
    const prevHoje = prevDias.find((d: any) => d?.data_iso === todayIso);
    const metaTs = parsePortalTimestampMs(inputs.boletimMeta?.atualizacao_utc || inputs.boletimMeta?.atualizacao);
    const metaFresh = metaTs !== null && (nowMs - metaTs) / 60_000 <= 12 * 60;
    const prevMm = Number(prevHoje?.chuva_media_modelos_mm ?? 0);
    const hasObservedRainAlready = conditions.some((c) => c.category === 'chuva_observada');

    if (metaFresh && !hasObservedRainAlready && prevMm >= RISK_ALERT_THRESHOLDS.rain24hHydroMm.atencaoMin) {
      const clsPrev = classifyRainLevel(prevMm, 0);
      if (clsPrev.level) {
        const meta = LEVEL_METADATA[clsPrev.level];
        conditions.push({
          id: `chuva_prev_${clsPrev.level}_${todayIso}`,
          category: 'chuva_prevista',
          kind: 'previsao_preventiva',
          level: clsPrev.level,
          severityRank: meta.rank,
          levelLabel: `Previsão Preventiva — ${clsPrev.hydroLabel}`,
          title: `Previsão de chuva volumosa hoje: cerca de ${fmtNum(prevMm, 0)} mm em 24h`,
          detail:
            'Volume estimado pelos modelos meteorológicos (previsão preventiva — ainda não ocorreu como acumulado medido). Acompanhe os pluviômetros em tempo real.',
          valueLabel: `~${fmtNum(prevMm, 0)} mm (previsto)`,
          location: 'Rio das Ostras (previsão municipal)',
          timestampBrt: metaTs ? `Rodada: ${formatBrtDateTime(metaTs)}` : 'Previsão de hoje',
          timestampUtc: metaTs ? formatUtcDateTime(metaTs) : null,
          source: 'Consenso Meteorológico (INMET / CPTEC / Modelos)',
          referenceRule: `Previsão preventiva · ref. ${clsPrev.rule}`,
        });
      }
    }
  }

  // =========================================================================
  // ORDENAÇÃO: mais grave -> menos grave; observado -> aviso oficial -> previsão
  // =========================================================================
  const kindOrder: Record<RiskConditionKind, number> = {
    observado: 0,
    aviso_oficial: 1,
    previsao_preventiva: 2,
  };

  conditions.sort((a, b) => {
    if (b.severityRank !== a.severityRank) return b.severityRank - a.severityRank;
    return kindOrder[a.kind] - kindOrder[b.kind];
  });

  if (conditions.length === 0) {
    return {
      active: false,
      level: null,
      levelLabel: null,
      conditions: [],
      staleSources,
      guidance: [],
      dismissKey: 'none',
      evaluatedAtBrt: formatBrtDateTime(nowMs),
    };
  }

  const maxLevel = conditions[0].level;

  // Monta orientações de segurança oficiais apenas para os tipos presentes
  const guidance: SafetyGuidanceBlock[] = [];
  const hasWind = conditions.some(
    (c) => c.category === 'vento' || (c.category === 'inmet' && /tempestade|vendaval|vento/i.test(c.title + c.detail))
  );
  const hasRain = conditions.some(
    (c) =>
      c.category === 'chuva_observada' ||
      c.category === 'chuva_prevista' ||
      (c.category === 'inmet' && /chuva|tempestade|alagamento/i.test(c.title + c.detail))
  );
  const hasHidroGeo = conditions.some((c) => c.category === 'hidrologico' || c.category === 'geologico');

  if (hasWind) guidance.push(SAFETY_GUIDANCE_LIBRARY.vento);
  if (hasRain) guidance.push(SAFETY_GUIDANCE_LIBRARY.chuva);
  if (hasHidroGeo) guidance.push(SAFETY_GUIDANCE_LIBRARY.hidro_geo);
  if (guidance.length === 0) guidance.push(SAFETY_GUIDANCE_LIBRARY.hidro_geo);

  // Dismiss key muda se nível subir OU se surgir condição nova (fazendo o balão reaparecer)
  const dismissKey = `${maxLevel}|${conditions.map((c) => c.id).sort().join(',')}`;

  return {
    active: true,
    level: maxLevel,
    levelLabel: LEVEL_METADATA[maxLevel].label,
    conditions,
    staleSources,
    guidance,
    dismissKey,
    evaluatedAtBrt: formatBrtDateTime(nowMs),
  };
}

/**
 * Cenários de simulação visual acessíveis via ?simular_alerta=amarelo|laranja|vermelho|nenhum
 * para verificação em produção sem alterar nenhum JSON real do site.
 */
export function evaluateSimulatedAlertScenario(
  scenarioRaw: string | null | undefined,
  nowMs = Date.now()
): RiskBannerEvaluation | null {
  const sc = String(scenarioRaw || '').trim().toLowerCase();
  if (!sc) return null;

  const isoNowBrt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(nowMs)); // YYYY-MM-DD HH:MM:SS

  const endBrt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(nowMs + 4 * 3600_000));

  const baseStations = (gustA: number, gustB: number, rain24A: number, rain24B: number, rain1hA = 0): AcumuladosDataset =>
    ({
      atualizacao: isoNowBrt,
      estacoes_pluviometricas: [
        {
          codigo: 'IRIODA17',
          nome: 'Praia da Tartaruga - IRIODA17',
          nome_curto: 'Praia da Tartaruga',
          bairro: 'Praia da Tartaruga',
          rede: 'PWS Weather Underground',
          categoria: 'pws',
          online: true,
          ultima_leitura: isoNowBrt,
          vento_atual: Math.round(gustA * 0.7),
          rajada_atual: gustA,
          rajada_max_hoje: gustA,
          chuva_1h: rain1hA,
          chuva_24h: rain24A,
        },
        {
          codigo: 'IRIODA6',
          nome: 'Escola Jacinto (Costazul) - IRIODA6',
          nome_curto: 'Escola Jacinto (Costazul)',
          bairro: 'Costazul',
          rede: 'PWS Weather Underground',
          categoria: 'pws',
          online: true,
          ultima_leitura: isoNowBrt,
          vento_atual: Math.round(gustB * 0.7),
          rajada_atual: gustB,
          rajada_max_hoje: gustB,
          chuva_1h: Math.round(rain1hA * 0.7),
          chuva_24h: rain24B,
        },
      ],
    } as any);

  if (sc === 'nenhum' || sc === 'normal' || sc === 'none') {
    const res = evaluateRiskAlertBanner({
      acumulados: baseStations(18, 15, 4.2, 3.8, 0),
      inmetAvisos: [],
      boletimMeta: null,
      nowMs,
    });
    return { ...res, isSimulation: true, simulationLabel: 'Cenário simulado: Sem condições ativas' };
  }

  if (sc === 'amarelo') {
    const res = evaluateRiskAlertBanner({
      acumulados: baseStations(46, 38, 75.4, 62.0, 18.2),
      inmetAvisos: [],
      boletimMeta: null,
      nowMs,
    });
    return { ...res, isSimulation: true, simulationLabel: 'Simulação Nível Amarelo (46 km/h + 75,4 mm/24h)' };
  }

  if (sc === 'laranja') {
    const res = evaluateRiskAlertBanner({
      acumulados: baseStations(60, 48, 110.5, 92.0, 32.0),
      inmetAvisos: [
        {
          id: 99001,
          descricao: 'Tempestade',
          severidade: 'Perigo',
          cor_nome: 'Laranja',
          cor_badge: 'Alerta Laranja • Perigo',
          eh_direto_ostras: true,
          inicio: isoNowBrt.slice(0, 16),
          fim: endBrt,
          inicio_formatado: formatBrtDateTime(nowMs).replace(' BRT', ''),
          fim_formatado: formatBrtDateTime(nowMs + 4 * 3600_000).replace(' BRT', ''),
          riscos: ['Chuva entre 30 e 60 mm/h ou 50 e 100 mm/dia, ventos intensos (60-100 km/h).'],
        } as any,
      ],
      boletimMeta: {
        cemaden_riscos: {
          atualizacao: isoNowBrt,
          cemaden_rj_tempo_real: {
            risco_hidrologico: {
              nivel: 'ALTO',
              diagnostico: 'Risco Hidrológico Alto para Rio das Ostras devido ao acumulado elevado e solo saturado.',
              foco_municipal: 'Bacia do Rio Jundiá, Cidade Beira-Mar, Âncora, Recanto e Periperi.',
            },
            risco_geologico: { nivel: 'MODERADO' },
          },
        },
      } as any,
      nowMs,
    });
    return { ...res, isSimulation: true, simulationLabel: 'Simulação Nível Laranja (60 km/h + 110,5 mm/24h + CEMADEN Alto + INMET Laranja)' };
  }

  if (sc === 'vermelho') {
    const res = evaluateRiskAlertBanner({
      acumulados: baseStations(79, 64, 140.2, 118.0, 84.5),
      inmetAvisos: [
        {
          id: 99002,
          descricao: 'Chuvas Intensas',
          severidade: 'Grande Perigo',
          cor_nome: 'Vermelho',
          cor_badge: 'Alerta Vermelho • Grande Perigo',
          eh_direto_ostras: true,
          inicio: isoNowBrt.slice(0, 16),
          fim: endBrt,
          inicio_formatado: formatBrtDateTime(nowMs).replace(' BRT', ''),
          fim_formatado: formatBrtDateTime(nowMs + 4 * 3600_000).replace(' BRT', ''),
          riscos: ['Chuva superior a 60 mm/h ou acima de 100 mm/dia, com grande risco de alagamentos e deslizamentos.'],
        } as any,
      ],
      boletimMeta: {
        cemaden_riscos: {
          atualizacao: isoNowBrt,
          cemaden_rj_tempo_real: {
            risco_hidrologico: {
              nivel: 'MUITO ALTO',
              diagnostico: 'Risco Hidrológico Muito Alto para Rio das Ostras com possibilidade de enxurradas e transbordamento.',
              foco_municipal: 'Bacia do Rio Jundiá, Cidade Beira-Mar, Âncora, Recanto e Nova Aliança.',
            },
            risco_geologico: {
              nivel: 'ALTO',
              diagnostico: 'Risco Geológico Alto em encostas e taludes de Rio das Ostras devido à saturação do solo.',
              foco_municipal: 'Costões (Praia da Joana, Costazul), taludes na RJ-106, Mar do Norte e Cantagalo.',
            },
          },
        },
      } as any,
      nowMs,
    });
    return { ...res, isSimulation: true, simulationLabel: 'Simulação Nível Vermelho (140,2 mm/24h · 84,5 mm/h · 79 km/h · CEMADEN Muito Alto)' };
  }

  return null;
}
