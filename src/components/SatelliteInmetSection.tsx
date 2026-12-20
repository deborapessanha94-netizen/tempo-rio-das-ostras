import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  CloudRain,
  Compass,
  Droplets,
  ExternalLink,
  Eye,
  EyeOff,
  Minus,
  Radio,
  ShieldCheck,
  Sparkles,
  ThermometerSnowflake,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type {
  DsatProdutoItem,
  DsatSateliteDataset,
  InmetSateliteDataset,
  InmetSateliteParametro,
} from '../services/siteData';

interface SatelliteInmetSectionProps {
  data: InmetSateliteDataset | null;
  dsat?: DsatSateliteDataset | null;
  nowClockMs?: number;
  compact?: boolean;
  onOpenFull?: () => void;
}

type BaseChannelKey = 'TN' | 'IV' | 'VP' | 'VA' | 'VI';
type ExclusiveDsatKey = 'TRUE_COLOR_IR' | 'RADAR_CAPPI' | 'GLM_RAIOS' | 'HIDROEST' | 'NEVOEIRO_RGB' | 'AIRMASS';
type AnySatKey = BaseChannelKey | ExclusiveDsatKey;

const BASE_ORDER: BaseChannelKey[] = ['TN', 'IV', 'VP', 'VA', 'VI'];
const EXCLUSIVE_ORDER: ExclusiveDsatKey[] = [
  'TRUE_COLOR_IR',
  'RADAR_CAPPI',
  'GLM_RAIOS',
  'HIDROEST',
  'NEVOEIRO_RGB',
  'AIRMASS',
];

const PARAM_SHORT_LABELS: Record<AnySatKey, string> = {
  TN: 'Topo Nuvens (T °C)',
  IV: 'Infravermelho',
  VP: 'Vapor Realçado',
  VA: "Vapor d'Água",
  VI: 'Visível',
  TRUE_COLOR_IR: 'True-Color + IR',
  RADAR_CAPPI: 'RADAR CAPPI 3km',
  GLM_RAIOS: 'Raios GLM',
  HIDROEST: 'Chuva Estimada (mm/h)',
  NEVOEIRO_RGB: 'Nevoeiro / Nuvens Baixas',
  AIRMASS: 'Massas de Ar',
};

const CLASSE_TOPO_LABEL: Record<string, string> = {
  topo_quente: 'Topo quente (nuvens baixas / superfície)',
  topo_morno: 'Topo morno (nuvens médias)',
  topo_frio: 'Topo frio (convecção moderada)',
  topo_muito_frio: 'Topo muito frio (convecção profunda)',
};

const UMIDADE_LABEL: Record<string, string> = {
  baixa: 'Baixa (ar mais seco)',
  moderada: 'Moderada',
  alta: 'Alta (banda úmida)',
  muito_alta: 'Muito alta (núcleos altos)',
};

function isBaseKey(k: AnySatKey): k is BaseChannelKey {
  return (BASE_ORDER as string[]).includes(k);
}

function computeLiveAgeMinutes(isoUtc?: string | null, fallback?: number | null, nowMs?: number): number | null {
  if (isoUtc) {
    const t = Date.parse(isoUtc);
    if (!Number.isNaN(t)) {
      const ref = nowMs && nowMs > 0 ? nowMs : Date.now();
      return Math.max(0, Math.round(((ref - t) / 60000) * 10) / 10);
    }
  }
  return typeof fallback === 'number' ? fallback : null;
}

function formatAgeText(mins: number | null): string {
  if (mins === null) return '--';
  if (mins < 60) return `${Math.round(mins)} min`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

export const SatelliteInmetSection: React.FC<SatelliteInmetSectionProps> = ({
  data,
  dsat = null,
  nowClockMs,
  compact = false,
  onOpenFull,
}) => {
  const [selectedKey, setSelectedKey] = useState<AnySatKey>('TN');

  // Avalia frescor global do INMET (fonte principal dos 5 canais base)
  const inmetGlobalAgeMin = computeLiveAgeMinutes(
    data?.horario_imagem_utc,
    data?.idade_minutos ?? null,
    nowClockMs
  );
  const inmetGlobalStale = Boolean(
    !data ||
      data.desatualizado ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'error' ||
      (inmetGlobalAgeMin !== null && inmetGlobalAgeMin > 60)
  );

  // Avalia frescor global do DSAT / CPTEC-INPE (complementos exclusivos + reserva automática)
  const dsatGlobalAgeMin = computeLiveAgeMinutes(
    dsat?.horario_imagem_utc,
    dsat?.idade_minutos ?? null,
    nowClockMs
  );
  const dsatGlobalStale = Boolean(
    !dsat ||
      dsat.desatualizado ||
      dsat.status_coleta === 'degraded_cache' ||
      dsat.status_coleta === 'error' ||
      (dsatGlobalAgeMin !== null && dsatGlobalAgeMin > 60)
  );

  const bothStale = inmetGlobalStale && dsatGlobalStale;
  const fallbackActiveGlobal = inmetGlobalStale && !dsatGlobalStale;

  // Resolve o item exibido para o canal/produto selecionado (REGRA ANTI-DUPLICAÇÃO: 1 imagem por variável!)
  const resolved = useMemo(() => {
    if (isBaseKey(selectedKey)) {
      const inmetParam: InmetSateliteParametro | undefined = data?.parametros?.[selectedKey];
      const dsatBackup: DsatProdutoItem | undefined = dsat?.produtos_reserva?.[selectedKey];

      const inmetAge = computeLiveAgeMinutes(
        inmetParam?.horario_utc || data?.horario_imagem_utc,
        inmetParam?.idade_minutos ?? data?.idade_minutos ?? null,
        nowClockMs
      );
      const inmetItemStale = Boolean(
        !inmetParam ||
          inmetGlobalStale ||
          inmetParam.desatualizado ||
          (inmetAge !== null && inmetAge > 60)
      );

      const dsatAge = computeLiveAgeMinutes(
        dsatBackup?.horario_utc || dsat?.horario_imagem_utc,
        dsatBackup?.idade_minutos ?? dsat?.idade_minutos ?? null,
        nowClockMs
      );
      const dsatItemOk = Boolean(
        dsatBackup &&
          !dsatGlobalStale &&
          !dsatBackup.desatualizado &&
          (dsatBackup.status_coleta === 'ok' || dsatBackup.status_coleta === 'noite_indisponivel') &&
          (dsatAge === null || dsatAge <= 60)
      );

      // Troca automática para reserva DSAT SOMENTE quando o INMET falha ou está > 60 min
      if (inmetItemStale && dsatItemOk && dsatBackup) {
        return {
          mode: 'dsat_reserva' as const,
          sourceLabel: 'DSAT / CPTEC-INPE (Reserva Automática)',
          nome: dsatBackup.nome || PARAM_SHORT_LABELS[selectedKey],
          banda: dsatBackup.banda || 'GOES-19',
          horarioBrt: dsatBackup.horario_brt || dsat?.horario_imagem_brt || '--',
          horarioUtc: dsatBackup.horario_utc || dsat?.horario_imagem_utc || '--',
          ageMin: dsatAge,
          isStale: false,
          isNightOff: selectedKey === 'VI' && dsatBackup.disponivel_para_analise === false,
          nightReason: dsatBackup.motivo_indisponibilidade,
          caminhoLocal: dsatBackup.caminho_local,
          credito: 'DSAT / CPTEC-INPE — GOES-19 (reserva automática por indisponibilidade/atraso do INMET)',
          portalUrl: dsat?.portal_url || 'https://www.cptec.inpe.br/dsat/',
          dsatItem: dsatBackup,
          inmetItem: inmetParam,
        };
      }

      // Caso contrário, INMET é a fonte principal (ou ambas estão em cache degradado -> mostra aviso explícito)
      return {
        mode: 'inmet' as const,
        sourceLabel: 'INMET / GOES-19 (Principal)',
        nome: inmetParam?.nome || PARAM_SHORT_LABELS[selectedKey],
        banda: inmetParam?.banda || 'GOES-19',
        horarioBrt: inmetParam?.horario_brt || data?.horario_imagem_brt || '--',
        horarioUtc: inmetParam?.horario_utc || data?.horario_imagem_utc || '--',
        ageMin: inmetAge,
        isStale: inmetItemStale,
        isNightOff: selectedKey === 'VI' && inmetParam?.roi_local?.disponivel_para_analise === false,
        nightReason: inmetParam?.roi_local?.motivo_indisponivel,
        caminhoLocal: inmetParam?.caminho_local || null,
        credito: data?.credito || 'INMET / GOES-19 (satelite.inmet.gov.br/SE)',
        portalUrl: data?.portal_url || 'https://satelite.inmet.gov.br/SE',
        dsatItem: undefined,
        inmetItem: inmetParam,
      };
    }

    // Produto exclusivo DSAT / CPTEC-INPE
    const excItem: DsatProdutoItem | undefined = dsat?.produtos_exclusivos?.[selectedKey];
    const excAge = computeLiveAgeMinutes(
      excItem?.horario_utc || dsat?.horario_imagem_utc,
      excItem?.idade_minutos ?? dsat?.idade_minutos ?? null,
      nowClockMs
    );
    const excStale = Boolean(
      !excItem ||
        dsatGlobalStale ||
        excItem.desatualizado ||
        excItem.status_coleta !== 'ok' ||
        (excAge !== null && excAge > 60)
    );

    return {
      mode: 'dsat_exclusivo' as const,
      sourceLabel: excItem?.fonte || 'DSAT / CPTEC-INPE (Exclusivo)',
      nome: excItem?.nome || PARAM_SHORT_LABELS[selectedKey],
      banda: excItem?.banda || 'GOES-19',
      horarioBrt: excItem?.horario_brt || dsat?.horario_imagem_brt || '--',
      horarioUtc: excItem?.horario_utc || dsat?.horario_imagem_utc || '--',
      ageMin: excAge,
      isStale: excStale,
      isNightOff: false,
      nightReason: undefined,
      caminhoLocal: excItem?.caminho_local || null,
      credito: `${excItem?.fonte || 'DSAT / CPTEC-INPE'} · ${excItem?.satelite || 'GOES-19'} (cptec.inpe.br/dsat)`,
      portalUrl: dsat?.portal_url || 'https://www.cptec.inpe.br/dsat/',
      dsatItem: excItem,
      inmetItem: undefined,
    };
  }, [selectedKey, data, dsat, nowClockMs, inmetGlobalStale, dsatGlobalStale]);

  const tnObj = data?.parametros?.TN;
  const ivObj = data?.parametros?.IV;
  const resumo = data?.resumo_observacional;
  const dsatResumo = dsat?.resumo_observacional_dsat;
  const hidroQuant = dsat?.produtos_exclusivos?.HIDROEST?.quantitativo;
  const radarStats = dsat?.produtos_exclusivos?.RADAR_CAPPI?.estatisticas;
  const glmStats = dsat?.produtos_exclusivos?.GLM_RAIOS?.estatisticas;
  const tathuProx = dsat?.tathu_sistemas_convectivos?.sistema_mais_proximo;

  const compStatus = bothStale
    ? 'indisponivel_cache_antigo'
    : fallbackActiveGlobal
      ? 'reserva_dsat_ativa'
      : resumo?.comparacao_modelos_1_3h || 'confirma';

  const compBadge = useMemo(() => {
    if (compStatus === 'reserva_dsat_ativa') {
      return {
        label: 'Reserva DSAT/INPE ativa ao vivo',
        cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40',
      };
    }
    if (compStatus === 'diverge') {
      return {
        label: 'Diverge do modelo (1–3h)',
        cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40',
      };
    }
    if (compStatus === 'enfraquece') {
      return {
        label: 'Enfraquece chuva imediata (1–3h)',
        cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40',
      };
    }
    if (compStatus === 'indisponivel_cache_antigo') {
      return {
        label: 'Satélite antigo (> 1h) — sem nowcast',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40',
      };
    }
    return {
      label: 'Confirma VIME / Boletim (1–3h)',
      cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
    };
  }, [compStatus]);

  if (!data && !dsat) {
    return (
      <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-5">
        <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-[#E5E5E5]/70">
          <Radio className="w-4 h-4 text-[#FF8244] animate-pulse" />
          <span>Carregando imagens de satélite GOES-19 (INMET + DSAT/CPTEC-INPE)...</span>
        </div>
      </section>
    );
  }

  // Modo compacto para o resumo na aba Tempo Agora
  if (compact) {
    const compactText = bothStale
      ? `Fontes de satélite (INMET e DSAT/CPTEC-INPE) desatualizadas há mais de 1 hora — imagens não utilizadas como observação imediata.`
      : fallbackActiveGlobal
        ? `Fonte principal INMET indisponível/antiga (${formatAgeText(inmetGlobalAgeMin)}); reserva DSAT/CPTEC-INPE ativa ao vivo (${formatAgeText(dsatGlobalAgeMin)}). ${dsatResumo?.texto_resumo || ''}`
        : `${resumo?.texto_resumo || ''}${!dsatGlobalStale && dsatResumo?.texto_resumo ? ` · Complemento DSAT/INPE: ${dsatResumo.texto_resumo}` : ''}`;

    const activeStampBrt = fallbackActiveGlobal
      ? dsat?.horario_imagem_brt || '--'
      : data?.horario_imagem_brt || dsat?.horario_imagem_brt || '--';
    const activeAge = fallbackActiveGlobal ? dsatGlobalAgeMin : inmetGlobalAgeMin;

    return (
      <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#FF8244]" />
            <h3 className="text-sm font-bold text-[#14213D] dark:text-white">
              Satélite GOES-19 (INMET + DSAT/INPE) — Apoio Observacional 1–3h
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${compBadge.cls}`}>
              {compBadge.label}
            </span>
            {onOpenFull && (
              <button
                onClick={onOpenFull}
                className="px-2.5 py-1 rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] text-xs font-semibold cursor-pointer hover:opacity-90 transition-opacity"
              >
                Abrir Satélite & Radar
              </button>
            )}
          </div>
        </div>

        <p className="text-xs sm:text-sm text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">{compactText}</p>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
          <span>Imagem: {activeStampBrt}</span>
          <span>Idade: {formatAgeText(activeAge)}</span>
          <span>
            Fonte ativa: {fallbackActiveGlobal ? 'DSAT / CPTEC-INPE (Reserva Automática)' : 'INMET + Complementos DSAT/INPE'}
          </span>
        </div>
      </section>
    );
  }

  const imgSrc = resolved.caminhoLocal
    ? `./${resolved.caminhoLocal}?t=${encodeURIComponent(resolved.horarioUtc || data?.atualizado_em_utc || dsat?.atualizado_em_utc || '')}`
    : null;

  const tendDir = resumo?.tendencia_topos_60m || ivObj?.tendencia?.tendencia_topos || 'estavel';
  const tendLabel =
    tendDir === 'esfriando'
      ? 'Topos esfriando'
      : tendDir === 'aquecendo'
        ? 'Topos aquecendo'
        : 'Estável (60 min)';

  const quads = tnObj?.quadrantes_entorno;
  const availableExclusives = EXCLUSIVE_ORDER.filter((k) => Boolean(dsat?.produtos_exclusivos?.[k]));

  return (
    <section className="space-y-5">
      <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-6 space-y-4">
        {/* Cabeçalho unificado */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="w-5 h-5 text-[#FF8244]" />
              <h2 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
                Satélite GOES-19 — INMET (Principal) & DSAT / CPTEC-INPE
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/70 mt-1">
              Os 5 canais base (Área SE) priorizam o <strong>INMET</strong> e acionam automaticamente a reserva do <strong>DSAT/CPTEC-INPE</strong> se o INMET falhar ou passar de 1 hora — sempre 1 imagem por variável, sem duplicação. Produtos exclusivos do DSAT (RADAR CAPPI 3km, Raios GLM, Hidroestimador, Nevoeiro RGB e Massas de Ar) complementam o nowcast de 1 a 3 horas.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${compBadge.cls}`}>
              {compBadge.label}
            </span>
            <a
              href={data?.portal_url || 'https://satelite.inmet.gov.br/SE'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-medium text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
            >
              <span>INMET</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={dsat?.portal_url || 'https://www.cptec.inpe.br/dsat/'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-medium text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
            >
              <span>DSAT / INPE</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {/* Alerta explícito quando AMBAS as fontes estão velhas (> 1h) ou falharam */}
        {bothStale && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-xs sm:text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Satélite desatualizado nas duas fontes (&gt; 1 hora): </span>
              INMET ({formatAgeText(inmetGlobalAgeMin)}) e DSAT/CPTEC-INPE ({formatAgeText(dsatGlobalAgeMin)}) estão sem imagem dentro da validade de 60 minutos. As imagens em cache são mantidas apenas como referência histórica, sem uso como observação imediata.
            </div>
          </div>
        )}

        {/* Aviso transparente quando a reserva do DSAT assumiu o lugar do INMET */}
        {fallbackActiveGlobal && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/35 text-sky-900 dark:text-sky-200 text-xs sm:text-sm">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-300" />
            <div>
              <span className="font-bold">Reserva DSAT / CPTEC-INPE ativada automaticamente: </span>
              A fonte principal INMET está indisponível ou desatualizada ({formatAgeText(inmetGlobalAgeMin)}). Os 5 canais base estão sendo exibidos diretamente pela reserva ao vivo do <strong>DSAT / CPTEC-INPE (GOES-19)</strong> ({dsat?.horario_imagem_brt || '--'}, idade {formatAgeText(dsatGlobalAgeMin)}), sem duplicar imagens.
            </div>
          </div>
        )}

        {/* Resumo Observacional Integrado (INMET + DSAT) */}
        <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider font-bold text-[#FF8244]">
              Resumo Observacional Integrado (1–3h)
            </span>
            <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              INMET: {data?.horario_imagem_brt || '--'} ({formatAgeText(inmetGlobalAgeMin)}) · DSAT/INPE: {dsat?.horario_imagem_brt || '--'} ({formatAgeText(dsatGlobalAgeMin)})
            </span>
          </div>

          {!inmetGlobalStale && resumo?.texto_resumo && (
            <p className="text-xs sm:text-sm text-[#14213D] dark:text-[#E5E5E5] leading-relaxed">
              <strong className="text-[#14213D] dark:text-white">INMET (GOES-19 SE): </strong>
              {resumo.texto_resumo}
            </p>
          )}

          {!dsatGlobalStale && dsatResumo?.texto_resumo && (
            <p className="text-xs sm:text-sm text-[#14213D] dark:text-[#E5E5E5] leading-relaxed">
              <strong className="text-sky-700 dark:text-sky-300">DSAT / CPTEC-INPE (Radar · GLM · Hidroestimador · TATHU): </strong>
              {dsatResumo.texto_resumo}
            </p>
          )}

          {bothStale && (
            <p className="text-xs sm:text-sm text-rose-700 dark:text-rose-300 leading-relaxed">
              Sem imagem de satélite válida na última hora (INMET e DSAT/CPTEC-INPE). O resumo observacional imediato (1–3h) foi suspenso até a normalização de pelo menos uma das fontes.
            </p>
          )}

          {!inmetGlobalStale && resumo?.modelo_1_3h_referencia && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 pt-1.5 border-t border-[#E5E5E5]/70 dark:border-[#233354]/70 flex flex-wrap gap-x-4 gap-y-1">
              <span>
                Referência modelo (1–3h):{' '}
                {resumo.modelo_1_3h_referencia.vime_chuva_1_3h_mm !== null &&
                resumo.modelo_1_3h_referencia.vime_chuva_1_3h_mm !== undefined
                  ? `${resumo.modelo_1_3h_referencia.vime_chuva_1_3h_mm} mm (${resumo.modelo_1_3h_referencia.vime_fonte || 'VIME'})`
                  : 'VIME N/D'}
              </span>
              {resumo.modelo_1_3h_referencia.boletim_turno_atual && (
                <span>
                  Turno {resumo.modelo_1_3h_referencia.boletim_turno_atual}:{' '}
                  {resumo.modelo_1_3h_referencia.boletim_turno_chuva_mm ?? 0} mm
                </span>
              )}
              <span>Hidroestimador = estimativa por satélite (não medição de pluviômetro)</span>
            </div>
          )}
        </div>

        {/* KPIs Observacionais INMET (quando INMET está fresco) */}
        {!inmetGlobalStale && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                <Cloud className="w-3.5 h-3.5 text-[#FF8244]" />
                <span>Cobertura Local</span>
              </div>
              <div className="text-lg font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
                {resumo?.cobertura_nuvens_local_pct !== undefined && resumo?.cobertura_nuvens_local_pct !== null
                  ? `${Math.round(resumo.cobertura_nuvens_local_pct)}%`
                  : '--'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65 capitalize">
                {resumo?.nebulosidade_local || '--'}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                <ThermometerSnowflake className="w-3.5 h-3.5 text-[#FF8244]" />
                <span>Topos (Relativo)</span>
              </div>
              <div className="text-sm font-bold text-[#14213D] dark:text-white mt-1 leading-snug">
                {CLASSE_TOPO_LABEL[resumo?.classe_topo_predominante || 'topo_quente'] || 'Topo quente'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                Topos frios: {tnObj?.roi_local?.fracao_topos_frios_pct ?? 0}% local · {tnObj?.roi_entorno?.fracao_topos_frios_pct ?? 0}% entorno
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                {tendDir === 'esfriando' ? (
                  <TrendingUp className="w-3.5 h-3.5 text-[#FF8244]" />
                ) : tendDir === 'aquecendo' ? (
                  <TrendingDown className="w-3.5 h-3.5 text-sky-500" />
                ) : (
                  <Minus className="w-3.5 h-3.5 text-slate-400" />
                )}
                <span>Tendência ({ivObj?.tendencia?.janela_minutos ?? 60} min)</span>
              </div>
              <div className="text-sm font-bold text-[#14213D] dark:text-white mt-1">{tendLabel}</div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                Δ brilho IV: {ivObj?.tendencia?.variacao_brilho_local !== undefined ? `${ivObj.tendencia.variacao_brilho_local >= 0 ? '+' : ''}${ivObj.tendencia.variacao_brilho_local}` : '--'} ({ivObj?.tendencia?.quadros_analisados ?? 0} quadros)
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                <Droplets className="w-3.5 h-3.5 text-sky-500" />
                <span>Média Troposfera</span>
              </div>
              <div className="text-sm font-bold text-[#14213D] dark:text-white mt-1">
                {UMIDADE_LABEL[resumo?.umidade_media_troposfera || 'moderada'] || 'Moderada'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                Apoio qualitativo (Banda 08 Vapor)
              </div>
            </div>
          </div>
        )}

        {/* KPIs Exclusivos DSAT / CPTEC-INPE (RADAR, GLM, Hidroestimador, TATHU — quando DSAT está fresco) */}
        {!dsatGlobalStale && dsat && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                <Radio className="w-3.5 h-3.5 text-emerald-500" />
                <span>RADAR CAPPI 3km</span>
              </div>
              <div className="text-sm font-bold text-[#14213D] dark:text-white mt-1 leading-snug">
                {radarStats?.roi_local_35km?.dbz_faixa_max || 'Sem eco'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                Eco local (~35 km): {radarStats?.roi_local_35km?.cobertura_eco_pct ?? 0}% · Entorno: {radarStats?.roi_entorno_130km?.classe_max || '--'}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                <Zap className="w-3.5 h-3.5 text-amber-500" />
                <span>Raios GLM (5 min)</span>
              </div>
              <div className="text-sm font-bold text-[#14213D] dark:text-white mt-1 capitalize">
                {(glmStats?.roi_local_35km?.atividade || 'sem_descargas').replace('_', ' ')}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                RO (~35 km): {glmStats?.roi_local_35km?.pixels_ativos ?? 0} px · Entorno: {(glmStats?.roi_entorno_150km?.atividade || 'sem').replace('_', ' ')}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                <CloudRain className="w-3.5 h-3.5 text-sky-500" />
                <span>Hidroestimador (Est.)</span>
              </div>
              <div className="text-sm font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
                {hidroQuant ? `${hidroQuant.rio_das_ostras_ponto_mm_h.toFixed(1)} mm/h` : '--'}
                {hidroQuant && (
                  <span className="text-xs font-normal text-slate-500 dark:text-[#E5E5E5]/70">
                    {' '}(25km: {hidroQuant.raio_25km_max_mm_h.toFixed(1)})
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                Estimativa instantânea · Medido 1h: {dsatResumo?.cruzamento_estacoes?.chuva_medida_1h_max_mm ?? '--'} mm
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                <Sparkles className="w-3.5 h-3.5 text-[#FF8244]" />
                <span>TATHU (Sist. Convectivo)</span>
              </div>
              <div className="text-sm font-bold text-[#14213D] dark:text-white mt-1 leading-snug">
                {tathuProx ? `${Math.round(tathuProx.distancia_km)} km (${tathuProx.direcao})` : 'Nenhum até 300 km'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                {tathuProx ? `${tathuProx.fase} · Tmin ${tathuProx.tmin_c ?? '--'} °C` : 'Monitoramento GOES-19 (10 min)'}
              </div>
            </div>
          </div>
        )}

        {/* Seletores Unificados (SEM DUPLICAÇÃO: 5 canais base + 6 complementos exclusivos DSAT) */}
        <div className="space-y-2.5 pt-1">
          <div className="space-y-1.5">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
              Canais Base GOES-19 (Área SE) · Fonte ativa:{' '}
              <strong className="text-[#14213D] dark:text-white">
                {fallbackActiveGlobal ? 'DSAT / CPTEC-INPE (Reserva Automática)' : 'INMET (Principal)'}
              </strong>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {BASE_ORDER.map((sig) => {
                const isSel = selectedKey === sig;
                const nightOff =
                  sig === 'VI' &&
                  (fallbackActiveGlobal
                    ? dsat?.produtos_reserva?.VI?.disponivel_para_analise === false
                    : data?.parametros?.VI?.roi_local?.disponivel_para_analise === false);
                return (
                  <button
                    key={sig}
                    onClick={() => setSelectedKey(sig)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      isSel
                        ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] shadow-xs'
                        : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/80 border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]/70'
                    }`}
                  >
                    {sig === 'VI' ? (
                      nightOff ? <EyeOff className="w-3.5 h-3.5 opacity-75" /> : <Eye className="w-3.5 h-3.5" />
                    ) : null}
                    <span>{PARAM_SHORT_LABELS[sig]}</span>
                    {nightOff && <span className="text-[10px] opacity-75">(Noite)</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {availableExclusives.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-sky-700 dark:text-sky-300">
                Complementos Exclusivos · DSAT / CPTEC-INPE (não oferecidos pelo INMET Área SE)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {availableExclusives.map((sig) => {
                  const isSel = selectedKey === sig;
                  return (
                    <button
                      key={sig}
                      onClick={() => setSelectedKey(sig)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        isSel
                          ? 'bg-sky-700 dark:bg-sky-400 text-white dark:text-[#000000] shadow-xs'
                          : 'bg-sky-50/70 dark:bg-[#0B1324] text-sky-900 dark:text-sky-200 border border-sky-200 dark:border-sky-500/35 hover:border-sky-500'
                      }`}
                    >
                      <span>{PARAM_SHORT_LABELS[sig]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Aviso específico quando Visível está selecionado à noite */}
        {resolved.isNightOff && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-100 dark:bg-[#0B1324] border border-slate-300 dark:border-[#233354] text-xs text-slate-700 dark:text-[#E5E5E5]/85">
            <EyeOff className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
            <div>
              <span className="font-semibold">Canal Visível indisponível à noite: </span>
              {resolved.nightReason ||
                'Sem iluminação solar (elevação solar noturna). A imagem escura não é interpretada como céu limpo; utilize Topo das Nuvens, Infravermelho ou Nevoeiro/Microfísica Noturna.'}
            </div>
          </div>
        )}

        {/* Aviso metodológico quando Hidroestimador está selecionado */}
        {selectedKey === 'HIDROEST' && hidroQuant && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-900 dark:text-amber-200">
            <CloudRain className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
            <div>
              <span className="font-semibold">Estimativa por satélite (não medição): </span>
              Taxa instantânea do Hidroestimador GOES-19 = <strong>{hidroQuant.rio_das_ostras_ponto_mm_h.toFixed(1)} mm/h</strong> em Rio das Ostras (pico de <strong>{hidroQuant.raio_25km_max_mm_h.toFixed(1)} mm/h</strong> em 25 km e <strong>{hidroQuant.entorno_120km_max_mm_h.toFixed(1)} mm/h</strong> no entorno de 120 km). Pluviômetros locais mediram até <strong>{dsatResumo?.cruzamento_estacoes?.chuva_medida_1h_max_mm ?? '--'} mm/1h</strong> ({dsatResumo?.cruzamento_estacoes?.chuva_medida_24h_max_mm ?? '--'} mm/24h) e o Rio Jundiá marca <strong>{dsatResumo?.cruzamento_estacoes?.rio_jundia_nivel_m ?? '--'} m</strong>.
            </div>
          </div>
        )}

        {/* Imagem única da variável selecionada (com fonte, produto e horário explícitos) */}
        <div className="rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#0B1324]">
          <div className="px-3.5 py-2 bg-[#0F1B33] border-b border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                  resolved.mode === 'inmet'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : resolved.mode === 'dsat_reserva'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                      : 'bg-[#FF8244]/20 text-[#FFB085] border border-[#FF8244]/40'
                }`}
              >
                {resolved.sourceLabel}
              </span>
              <span className="font-semibold text-white">{resolved.nome}</span>
            </div>
            <span className={resolved.isStale ? 'text-rose-300 font-bold' : 'text-slate-300'}>
              {resolved.horarioBrt} · {resolved.horarioUtc.replace('T', ' ').replace('Z', ' UTC')} · Idade: {formatAgeText(resolved.ageMin)}
            </span>
          </div>

          {imgSrc ? (
            <img
              src={imgSrc}
              alt={`${resolved.nome} — ${resolved.sourceLabel} (${resolved.horarioBrt})`}
              className="w-full h-auto block"
              loading="lazy"
            />
          ) : (
            <div className="p-10 text-center text-xs text-slate-400">
              {resolved.isNightOff
                ? 'Canal Visível suspenso durante a noite em Rio das Ostras. Selecione Topo das Nuvens, Infravermelho, True-Color+IR ou Nevoeiro (Microfísica Noturna).'
                : `Imagem não disponível para ${resolved.nome}.`}
            </div>
          )}

          <div className="px-3.5 py-2.5 bg-white dark:bg-[#0B1324] border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-[#E5E5E5]/70">
            <span className="font-medium">
              {resolved.nome} · {resolved.banda} · Área SE (Sudeste / Rio das Ostras)
            </span>
            <span className="font-mono">Crédito: {resolved.credito}</span>
          </div>
        </div>

        {/* Quadrantes INMET + Transparência de cobertura INMET × DSAT */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
          {quads && (
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase font-semibold text-slate-600 dark:text-[#E5E5E5]/75 mb-2">
                <Compass className="w-3.5 h-3.5 text-[#FF8244]" />
                <span>Topos Frios no Entorno de Rio das Ostras (Quadrantes INMET)</span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-center">
                {(['NO', 'NE', 'SO', 'SE'] as const).map((q) => (
                  <div
                    key={q}
                    className="p-2 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]"
                  >
                    <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">{q}</div>
                    <div className="text-sm font-bold text-[#14213D] dark:text-white tabular-nums">
                      {quads[q]?.fracao_topos_frios_pct ?? 0}%
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 space-y-1">
            <div className="font-mono uppercase font-semibold text-[#14213D] dark:text-white">
              Coordenação INMET (Principal) + DSAT / CPTEC-INPE (Complemento & Reserva)
            </div>
            <p>
              <strong>Sem duplicação:</strong> os 5 canais base (<code className="font-mono">TN, IV, VP, VA, VI</code>) exibem o INMET quando está em dia (&le; 60 min) e acionam a reserva do DSAT/CPTEC-INPE somente em falha ou atraso.
            </p>
            <p>
              <strong>Exclusivos DSAT/INPE:</strong> True-Color + IR (DSA), Mosaico RADAR CAPPI 3km (dBZ), Raios GLM (5 min), Hidroestimador GOES-19 (estimativa mm/h), Nevoeiro/Nuvens Baixas RGB (dia/noite), Massas de Ar RGB e sistemas convectivos TATHU.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
