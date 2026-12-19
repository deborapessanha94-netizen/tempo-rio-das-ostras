import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  Compass,
  Droplets,
  ExternalLink,
  Eye,
  EyeOff,
  Radio,
  ThermometerSnowflake,
  TrendingDown,
  TrendingUp,
  Minus,
} from 'lucide-react';
import type { InmetSateliteDataset, InmetSateliteParametro } from '../services/siteData';

interface SatelliteInmetSectionProps {
  data: InmetSateliteDataset | null;
  nowClockMs?: number;
  compact?: boolean;
  onOpenFull?: () => void;
}

const PARAM_ORDER: Array<'TN' | 'IV' | 'VP' | 'VA' | 'VI'> = ['TN', 'IV', 'VP', 'VA', 'VI'];

const PARAM_SHORT_LABELS: Record<string, string> = {
  TN: 'Topo Nuvens (T °C)',
  IV: 'Infravermelho',
  VP: 'Vapor Realçado',
  VA: "Vapor d'Água",
  VI: 'Visível',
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
  nowClockMs,
  compact = false,
  onOpenFull,
}) => {
  const [selectedParam, setSelectedParam] = useState<'TN' | 'IV' | 'VP' | 'VA' | 'VI'>('TN');

  const availableKeys = useMemo(() => {
    if (!data?.parametros) return PARAM_ORDER;
    const keys = PARAM_ORDER.filter((k) => Boolean(data.parametros?.[k]));
    return keys.length > 0 ? keys : PARAM_ORDER;
  }, [data]);

  const activeKey = availableKeys.includes(selectedParam) ? selectedParam : availableKeys[0];
  const paramObj: InmetSateliteParametro | undefined = data?.parametros?.[activeKey];
  const tnObj = data?.parametros?.TN;
  const ivObj = data?.parametros?.IV;
  const resumo = data?.resumo_observacional;

  const liveAgeMin = computeLiveAgeMinutes(
    paramObj?.horario_utc || data?.horario_imagem_utc,
    paramObj?.idade_minutos ?? data?.idade_minutos ?? null,
    nowClockMs
  );
  const isStale = Boolean(
    data?.desatualizado ||
      data?.status_coleta === 'degraded_cache' ||
      data?.status_coleta === 'error' ||
      paramObj?.desatualizado ||
      (liveAgeMin !== null && liveAgeMin > 60)
  );

  const compStatus = isStale ? 'indisponivel_cache_antigo' : (resumo?.comparacao_modelos_1_3h || 'confirma');

  const compBadge = useMemo(() => {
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
        label: 'Imagem antiga (> 1h) — sem nowcast',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40',
      };
    }
    return {
      label: 'Confirma VIME / Boletim (1–3h)',
      cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
    };
  }, [compStatus]);

  if (!data) {
    return (
      <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-5">
        <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-[#E5E5E5]/70">
          <Radio className="w-4 h-4 text-[#FF8244] animate-pulse" />
          <span>Carregando imagens de satélite GOES-19 / INMET (Sudeste)...</span>
        </div>
      </section>
    );
  }

  // Modo compacto para o resumo na aba Tempo Agora
  if (compact) {
    return (
      <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#FF8244]" />
            <h3 className="text-sm font-bold text-[#14213D] dark:text-white">
              Satélite GOES-19 (Sudeste) — Apoio Observacional 1–3h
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
                Abrir 5 Canais
              </button>
            )}
          </div>
        </div>

        <p className="text-xs sm:text-sm text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
          {isStale
            ? resumo?.aviso_desatualizado ||
              `Imagem GOES-19 desatualizada há ${formatAgeText(liveAgeMin)} (> 1 hora) — não utilizada como observação imediata.`
            : resumo?.texto_resumo}
        </p>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
          <span>Imagem: {data.horario_imagem_brt || '--'}</span>
          <span>Idade: {formatAgeText(liveAgeMin)}</span>
          <span>Crédito: INMET / GOES-19 (Área SE)</span>
        </div>
      </section>
    );
  }

  const isVisibleNight =
    activeKey === 'VI' && paramObj?.roi_local?.disponivel_para_analise === false;

  const imgSrc = paramObj?.caminho_local
    ? `./${paramObj.caminho_local}?t=${encodeURIComponent(paramObj.horario_utc || data.atualizado_em_utc || '')}`
    : null;

  const tendDir = resumo?.tendencia_topos_60m || ivObj?.tendencia?.tendencia_topos || 'estavel';
  const tendLabel =
    tendDir === 'esfriando'
      ? 'Topos esfriando'
      : tendDir === 'aquecendo'
        ? 'Topos aquecendo'
        : 'Estável (60 min)';

  const quads = tnObj?.quadrantes_entorno;

  return (
    <section className="space-y-5">
      {/* Cabeçalho & Seleção de Parâmetro */}
      <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="w-5 h-5 text-[#FF8244]" />
              <h2 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
                Satélite GOES-19 — Região Sudeste (INMET)
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/70 mt-1">
              Monitoramento observacional a cada 10 minutos sobre Rio das Ostras, Baixadas Litorâneas e oceano adjacente, cruzado com VIME/COSMO para as próximas 1 a 3 horas.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${compBadge.cls}`}>
              {compBadge.label}
            </span>
            <a
              href={data.portal_url || 'https://satelite.inmet.gov.br/SE'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-medium text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
            >
              <span>Portal INMET</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Alerta explícito se imagem > 1h ou cache degradado */}
        {isStale && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-xs sm:text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Imagem desatualizada ({formatAgeText(liveAgeMin)}): </span>
              {resumo?.aviso_desatualizado ||
                'A última imagem recebida tem mais de 1 hora e é exibida apenas como referência histórica, sem uso como observação imediata.'}
            </div>
          </div>
        )}

        {/* Resumo Observacional Honesto */}
        <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider font-bold text-[#FF8244]">
              Resumo Observacional & Cruzamento 1–3h
            </span>
            <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              {paramObj?.horario_brt || data.horario_imagem_brt || '--'} · {paramObj?.horario_utc?.replace('T', ' ').replace('Z', ' UTC') || '--'} · Idade: {formatAgeText(liveAgeMin)}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#14213D] dark:text-[#E5E5E5] leading-relaxed">
            {isStale
              ? `Imagem de satélite com mais de 1 hora (${formatAgeText(liveAgeMin)}). Não está sendo tratada como observação atual para o nowcast de 1 a 3 horas.`
              : resumo?.texto_resumo || 'Resumo observacional indisponível.'}
          </p>
          {!isStale && resumo?.modelo_1_3h_referencia && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 pt-1 border-t border-[#E5E5E5]/70 dark:border-[#233354]/70 flex flex-wrap gap-x-4 gap-y-1">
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
              <span>Calibração TN: classes relativas da escala INMET (sem extrapolação de °C exato)</span>
            </div>
          )}
        </div>

        {/* KPIs Observacionais (Rio das Ostras & Entorno) */}
        {!isStale && (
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

        {/* Seletor dos 5 parâmetros oficiais GOES/SE */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {PARAM_ORDER.map((sig) => {
            const p = data.parametros?.[sig];
            const isSel = activeKey === sig;
            const nightOff = sig === 'VI' && p?.roi_local?.disponivel_para_analise === false;
            return (
              <button
                key={sig}
                onClick={() => setSelectedParam(sig)}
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

        {/* Aviso específico quando Visível está selecionado no período noturno */}
        {isVisibleNight && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-100 dark:bg-[#0B1324] border border-slate-300 dark:border-[#233354] text-xs text-slate-700 dark:text-[#E5E5E5]/85">
            <EyeOff className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
            <div>
              <span className="font-semibold">Canal Visível indisponível à noite: </span>
              {paramObj?.roi_local?.motivo_indisponivel ||
                'Sem iluminação solar (elevação solar baixa/noturna). A imagem escura não é interpretada como céu limpo; utilize Topo das Nuvens ou Infravermelho.'}
            </div>
          </div>
        )}

        {/* Imagem GOES-19 SE */}
        <div className="rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#0B1324]">
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={`${paramObj?.nome || activeKey} — GOES-19 INMET Área SE (${paramObj?.horario_brt || ''})`}
              className="w-full h-auto block"
              loading="lazy"
            />
          ) : (
            <div className="p-10 text-center text-xs text-slate-400">
              Imagem não disponível para o canal {activeKey}.
            </div>
          )}
          <div className="px-3.5 py-2.5 bg-white dark:bg-[#0B1324] border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-[#E5E5E5]/70">
            <span className="font-medium">
              {paramObj?.nome} · {paramObj?.banda} · Área SE (Sudeste)
            </span>
            <span className="font-mono">
              Crédito: {data.credito || 'INMET / GOES-19 (satelite.inmet.gov.br/SE)'}
            </span>
          </div>
        </div>

        {/* Quadrantes do entorno + transparência dos demais produtos INMET */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
          {quads && (
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase font-semibold text-slate-600 dark:text-[#E5E5E5]/75 mb-2">
                <Compass className="w-3.5 h-3.5 text-[#FF8244]" />
                <span>Topos Frios no Entorno de Rio das Ostras (Quadrantes)</span>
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
              Cobertura de Produtos no Portal INMET (Área SE)
            </div>
            <p>
              <strong>GOES (Área SE):</strong> coleta os 5 canais oficiais (<code className="font-mono">TN, IV, VP, VA, VI</code>) com histórico dos últimos 6 quadros (~60 min) para tendência.
            </p>
            <p>
              <strong>GOES + SIMSAT</strong> (apenas área <code className="font-mono">BR</code>, canal <code className="font-mono">CH</code>) e{' '}
              <strong>SATÉLITE + COSMO</strong> (apenas <code className="font-mono">AS</code>) não possuem recorte <code className="font-mono">SE</code> no INMET.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
