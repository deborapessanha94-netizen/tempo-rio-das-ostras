import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  Clock,
  Columns2,
  Compass,
  ExternalLink,
  GitCompare,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import {
  SITE_BASE,
  type ChmCartaItem,
  type ChmCartasDataset,
  type ComparativoSinoticoInmetChm,
  type MarinhaAvisos,
} from '../services/siteData';

interface SynopticChartsComparisonProps {
  marinhaAvisos: MarinhaAvisos | null;
  chmCartas: ChmCartasDataset | null;
  nowClockMs?: number;
  compact?: boolean;
}

type ViewMode = 'lado_a_lado' | 'inmet' | 'chm';

function computeAgeHours(isoUtc?: string | null, fallback?: number | null, nowMs?: number): number | null {
  if (isoUtc) {
    const t = Date.parse(isoUtc);
    if (!Number.isNaN(t)) {
      const ref = nowMs && nowMs > 0 ? nowMs : Date.now();
      return Math.max(0, Math.round(((ref - t) / 3_600_000) * 10) / 10);
    }
  }
  return typeof fallback === 'number' ? fallback : null;
}

function formatAgeHours(ageH: number | null): string {
  if (ageH === null) return '--';
  if (ageH < 1) return `${Math.max(1, Math.round(ageH * 60))} min`;
  if (ageH < 48) return `${ageH.toFixed(1).replace('.', ',')} h`;
  const days = Math.floor(ageH / 24);
  const remH = Math.round(ageH % 24);
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

function formatBrtFromIso(isoUtc?: string | null): string {
  if (!isoUtc) return '--';
  const t = Date.parse(isoUtc);
  if (Number.isNaN(t)) return '--';
  try {
    return (
      new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(t)) + ' BRT'
    );
  } catch {
    return '--';
  }
}

const ROUTE_LABEL: Record<string, string> = {
  direto: 'Coleta direta',
  proxy: 'Via proxy',
  tarefa_local: 'Tarefa local Windows',
  cache: 'Cache preservado',
  nenhuma: 'Indisponível',
};

export const SynopticChartsComparison: React.FC<SynopticChartsComparisonProps> = ({
  marinhaAvisos,
  chmCartas,
  nowClockMs,
  compact = false,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('lado_a_lado');
  const [showInmetPrev, setShowInmetPrev] = useState(false);
  const [showChmPrev, setShowChmPrev] = useState(false);

  const chmData: ChmCartasDataset | null = chmCartas || marinhaAvisos?.cartas_sinoticas_chm || null;
  const comparativo: ComparativoSinoticoInmetChm | null =
    chmData?.comparativo_inmet_chm || marinhaAvisos?.comparativo_sinotico_inmet_chm || null;

  const inmetList = marinhaAvisos?.cartas_sinoticas || [];
  const inmet0 = inmetList[0];
  const inmet1 = inmetList[1];
  const inmetResumo = marinhaAvisos?.cartas_sinoticas_resumo;

  const chm0: ChmCartaItem | null | undefined = chmData?.carta_atual;
  const chm1: ChmCartaItem | null | undefined = chmData?.carta_anterior;

  const inmetAgeH = computeAgeHours(
    inmetResumo?.carta_atual_emitida_utc || inmet0?.emitida_em_utc,
    inmetResumo?.idade_horas ?? null,
    nowClockMs
  );
  const chmAgeH = computeAgeHours(
    chm0?.horario_utc || chmData?.horario_carta_atual_utc,
    chm0?.idade_horas ?? chmData?.idade_horas ?? null,
    nowClockMs
  );

  const inmetStale = Boolean(
    inmetResumo?.desatualizada ||
      inmetResumo?.portal_status === 'degraded_cache' ||
      (inmetAgeH !== null && inmetAgeH > 20)
  );
  const chmStale = Boolean(
    !chm0 ||
      chmData?.desatualizada ||
      chmData?.status_coleta === 'degraded_cache' ||
      chmData?.status_coleta === 'error' ||
      (chmAgeH !== null && chmAgeH > 20)
  );

  const compBadge = useMemo(() => {
    const lvl = comparativo?.nivel_concordancia || 'comparacao_indisponivel';
    if (lvl === 'concordam') {
      return {
        label: comparativo?.rotulo_concordancia || 'Concordância INMET × CHM',
        cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
        Icon: CheckCircle2,
      };
    }
    if (lvl === 'divergem') {
      return {
        label: comparativo?.rotulo_concordancia || 'Divergência relevante',
        cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40',
        Icon: ShieldAlert,
      };
    }
    if (lvl === 'parcial_defasagem_horario' || lvl === 'parcial_posicionamento') {
      return {
        label: comparativo?.rotulo_concordancia || 'Concordância parcial',
        cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40',
        Icon: GitCompare,
      };
    }
    return {
      label: comparativo?.rotulo_concordancia || 'Comparação indisponível',
      cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40',
      Icon: AlertTriangle,
    };
  }, [comparativo]);

  const inmetImg0 = inmet0?.imagem_local
    ? `${SITE_BASE}/${inmet0.imagem_local}?t=${encodeURIComponent(inmet0.emitida_em_utc || '')}`
    : `${SITE_BASE}/img/marinha/carta_sinotica_1.png`;
  const inmetImg1 = inmet1?.imagem_local
    ? `${SITE_BASE}/${inmet1.imagem_local}?t=${encodeURIComponent(inmet1.emitida_em_utc || '')}`
    : null;

  const chmImg0 = chm0?.caminho_local
    ? `${SITE_BASE}/${chm0.caminho_local}?t=${encodeURIComponent(chm0.horario_utc || chmData?.atualizado_em_utc || '')}`
    : null;
  const chmImg1 = chm1?.caminho_local
    ? `${SITE_BASE}/${chm1.caminho_local}?t=${encodeURIComponent(chm1.horario_utc || '')}`
    : null;

  const showInmetCol = viewMode === 'lado_a_lado' || viewMode === 'inmet';
  const showChmCol = viewMode === 'lado_a_lado' || viewMode === 'chm';

  return (
    <div className="space-y-4">
      {/* Cabeçalho & Seletor de Exibição (Lado a Lado / INMET / CHM) */}
      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold px-2.5 py-0.5 rounded bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]">
                <GitCompare className="w-3.5 h-3.5" />
                Comparativo Sinótico · INMET × Marinha (CHM)
              </span>
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${compBadge.cls}`}>
                <compBadge.Icon className="w-3.5 h-3.5" />
                {compBadge.label}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-[#FF8244]" />
                INMET: <strong className="text-[#14213D] dark:text-white">{inmet0?.horario || '--'}</strong> ({formatAgeHours(inmetAgeH)})
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-sky-500" />
                CHM: <strong className="text-[#14213D] dark:text-white">{chm0?.horario_rotulo || '--'}</strong> ({formatAgeHours(chmAgeH)})
              </span>
              {comparativo?.defasagem_ciclos_horas !== null &&
                comparativo?.defasagem_ciclos_horas !== undefined &&
                Math.abs(comparativo.defasagem_ciclos_horas) >= 6 && (
                  <span className="text-amber-700 dark:text-amber-300">
                    Defasagem: {Math.abs(comparativo.defasagem_ciclos_horas)}h ({comparativo.defasagem_ciclos_horas > 0 ? 'CHM à frente' : 'INMET à frente'})
                  </span>
                )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-lg self-start lg:self-auto">
            {(
              [
                { id: 'lado_a_lado', label: 'Lado a Lado', Icon: Columns2 },
                { id: 'inmet', label: 'INMET', Icon: Layers },
                { id: 'chm', label: 'Marinha (CHM)', Icon: Compass },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => setViewMode(opt.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                  viewMode === opt.id
                    ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]'
                    : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                }`}
              >
                <opt.Icon className="w-3.5 h-3.5" />
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Avisos explícitos se uma das duas cartas estiver velha/em cache degradado */}
        {(inmetStale || chmStale) && (
          <div className="flex flex-col gap-1.5">
            {chmStale && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-800 dark:text-amber-200 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Carta CHM (Marinha) desatualizada: </span>
                  {chmData?.status_coleta === 'degraded_cache'
                    ? `exibindo último cache válido (${chm0?.horario_rotulo || '--'} · idade ${formatAgeHours(chmAgeH)}). Motivo: ${chmData.erro_coleta || 'falha na coleta recente'}. A carta do INMET segue preservada normalmente.`
                    : !chm0
                      ? `coleta temporariamente indisponível (${chmData?.erro_coleta || 'sem imagem em cache'}).`
                      : `carta com ${formatAgeHours(chmAgeH)} (> 20h) — exibida apenas como referência até a publicação do próximo ciclo 00/12 UTC.`}
                </div>
              </div>
            )}
            {inmetStale && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-800 dark:text-amber-200 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Carta INMET desatualizada: </span>
                  exibindo último ciclo em cache ({inmet0?.horario || '--'} · idade {formatAgeHours(inmetAgeH)}).
                </div>
              </div>
            )}
          </div>
        )}

        {/* Resumo Comparativo & Impacto 12–24h */}
        {comparativo && (
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
            <p className="text-xs sm:text-sm text-[#14213D] dark:text-[#E5E5E5] leading-relaxed">
              {comparativo.texto_comparativo}
            </p>
            {!compact && comparativo.detalhes_sistemas && comparativo.detalhes_sistemas.length > 0 && (
              <ul className="space-y-1 pt-2 border-t border-[#E5E5E5]/70 dark:border-[#233354]/70 text-xs text-slate-600 dark:text-[#E5E5E5]/80">
                {comparativo.detalhes_sistemas.map((d, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="text-[#FF8244] font-bold">•</span>
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Grid das Cartas (Lado a Lado ou Individual) */}
      <div className={`grid grid-cols-1 ${viewMode === 'lado_a_lado' ? 'xl:grid-cols-2' : ''} gap-4`}>
        {/* COLUNA 1: CARTA SINÓTICA INMET */}
        {showInmetCol && (
          <div className="rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] overflow-hidden flex flex-col">
            <div className="p-4 bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]">
                    INMET · Análise Sinótica
                  </span>
                  <span className="font-mono text-xs font-bold text-[#14213D] dark:text-white">
                    {inmet0?.horario || '00/12 UTC'}
                  </span>
                  {inmetStale ? (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                      ⚠ Cache ({formatAgeHours(inmetAgeH)})
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
                      Idade: {formatAgeHours(inmetAgeH)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <a
                    href={inmetImg0}
                    download={inmet0?.arquivo || 'carta_sinotica_inmet.png'}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244]"
                  >
                    <ArrowDownToLine className="w-3 h-3" /> PNG
                  </a>
                  <a
                    href="https://tempo.inmet.gov.br/AnaliseSituacaoAtual"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90"
                  >
                    INMET <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                <span>Ref. BRT: {formatBrtFromIso(inmet0?.emitida_em_utc)}</span>
                {inmet0?.analise?.responsavel && <span>Meteorologista: {inmet0.analise.responsavel}</span>}
              </div>
            </div>

            <div className="p-3 bg-white flex flex-col items-center justify-center">
              <a
                href={showInmetPrev && inmetImg1 ? inmetImg1 : inmetImg0}
                target="_blank"
                rel="noreferrer"
                title="Clique para abrir em resolução cheia"
                className="block w-full text-center group cursor-zoom-in"
              >
                <img
                  src={showInmetPrev && inmetImg1 ? inmetImg1 : inmetImg0}
                  alt={`Carta Sinótica Oficial INMET ${showInmetPrev && inmet1 ? inmet1.horario : inmet0?.horario || ''}`}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className={`w-full ${compact ? 'max-h-[460px]' : 'max-h-[760px]'} object-contain mx-auto rounded transition-transform group-hover:scale-[1.01]`}
                />
              </a>
              {inmetImg1 && (
                <div className="w-full pt-2 mt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-slate-500">
                    Exibindo: <strong>{showInmetPrev ? `Ciclo Anterior (${inmet1?.horario})` : `Mais Recente (${inmet0?.horario})`}</strong>
                  </span>
                  <button
                    onClick={() => setShowInmetPrev((v) => !v)}
                    className="px-2.5 py-1 rounded-md font-semibold bg-slate-100 hover:bg-slate-200 text-[#14213D] cursor-pointer"
                  >
                    {showInmetPrev ? `Ver Atual (${inmet0?.horario})` : `Ver Anterior (${inmet1?.horario})`}
                  </button>
                </div>
              )}
            </div>

            <div className="p-3.5 border-t border-[#E5E5E5] dark:border-[#233354] space-y-2 text-xs flex-1">
              {inmet0?.analise?.resumo_tecnico && (
                <p className="text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
                  {inmet0.analise.resumo_tecnico}
                </p>
              )}
              {inmet0?.analise?.descricao_oficial && (
                <details className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
                  <summary className="cursor-pointer font-mono font-semibold text-[#FF8244] hover:underline">
                    Ler análise oficial completa do INMET ({inmet0.analise.responsavel || 'INMET'})
                  </summary>
                  <p className="mt-1.5 leading-relaxed text-justify">
                    {inmet0.analise.descricao_oficial}
                  </p>
                </details>
              )}
              <div className="pt-2 border-t border-[#E5E5E5]/60 dark:border-[#233354]/60 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                Crédito: Instituto Nacional de Meteorologia (INMET · AnaliseSituacaoAtual)
              </div>
            </div>
          </div>
        )}

        {/* COLUNA 2: CARTA SINÓTICA CHM (MARINHA DO BRASIL) */}
        {showChmCol && (
          <div className="rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] overflow-hidden flex flex-col">
            <div className="p-4 bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-sky-700 dark:bg-sky-500 text-white dark:text-[#0B1324]">
                    Marinha (CHM) · Pressão NM
                  </span>
                  <span className="font-mono text-xs font-bold text-[#14213D] dark:text-white">
                    {chm0?.horario_rotulo || '00/12 UTC'}
                  </span>
                  {chmStale ? (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                      ⚠ {chmData?.status_coleta === 'degraded_cache' ? 'Cache' : 'Desatualizada'} ({formatAgeHours(chmAgeH)})
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
                      Idade: {formatAgeHours(chmAgeH)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {chmImg0 && (
                    <a
                      href={chmImg0}
                      download={chm0?.arquivo || 'carta_sinotica_chm.png'}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244]"
                    >
                      <ArrowDownToLine className="w-3 h-3" /> PNG
                    </a>
                  )}
                  <a
                    href={chmData?.portal_url || 'https://www.marinha.mil.br/chm/cartassinoticas'}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-sky-700 dark:bg-sky-500 text-white dark:text-[#0B1324] hover:opacity-90"
                  >
                    CHM <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                <span>Ref. BRT: {chm0?.horario_brt || formatBrtFromIso(chm0?.horario_utc)}</span>
                {chmData?.rota_usada && <span>Rota: {ROUTE_LABEL[chmData.rota_usada] || chmData.rota_usada}</span>}
              </div>
            </div>

            <div className="p-3 bg-white flex flex-col items-center justify-center">
              {chmImg0 ? (
                <a
                  href={showChmPrev && chmImg1 ? chmImg1 : chmImg0}
                  target="_blank"
                  rel="noreferrer"
                  title="Clique para abrir em resolução cheia"
                  className="block w-full text-center group cursor-zoom-in"
                >
                  <img
                    src={showChmPrev && chmImg1 ? chmImg1 : chmImg0}
                    alt={`Carta Sinótica Oficial CHM Marinha ${showChmPrev && chm1 ? chm1.horario_rotulo : chm0?.horario_rotulo || ''}`}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    className={`w-full ${compact ? 'max-h-[460px]' : 'max-h-[760px]'} object-contain mx-auto rounded transition-transform group-hover:scale-[1.01]`}
                  />
                </a>
              ) : (
                <div className="py-12 px-4 text-center text-xs text-slate-500">
                  Imagem da carta sinótica do CHM indisponível no momento.
                </div>
              )}
              {chmImg1 && (
                <div className="w-full pt-2 mt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-slate-500">
                    Exibindo: <strong>{showChmPrev ? `Ciclo Anterior (${chm1?.horario_rotulo})` : `Mais Recente (${chm0?.horario_rotulo})`}</strong>
                  </span>
                  <button
                    onClick={() => setShowChmPrev((v) => !v)}
                    className="px-2.5 py-1 rounded-md font-semibold bg-slate-100 hover:bg-slate-200 text-[#14213D] cursor-pointer"
                  >
                    {showChmPrev ? `Ver Atual (${chm0?.horario_rotulo})` : `Ver Anterior (${chm1?.horario_rotulo})`}
                  </button>
                </div>
              )}
            </div>

            <div className="p-3.5 border-t border-[#E5E5E5] dark:border-[#233354] space-y-2 text-xs flex-1">
              {chm0?.analise?.resumo_tecnico && (
                <p className="text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
                  {chm0.analise.resumo_tecnico}
                </p>
              )}
              {chm0?.analise?.previsao_area_delta_24h && (
                <div className="p-2.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[11px]">
                  <div className="font-mono font-bold text-sky-700 dark:text-sky-400 uppercase mb-0.5">
                    Meteoromarinha CHM · Área Delta ({chm0.analise.previsao_validade_utc || '24h'})
                  </div>
                  <p className="text-slate-700 dark:text-[#E5E5E5]/85 leading-snug">
                    {chm0.analise.previsao_area_delta_24h}
                  </p>
                </div>
              )}
              {chm0?.analise?.descricao_oficial && (
                <details className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
                  <summary className="cursor-pointer font-mono font-semibold text-sky-700 dark:text-sky-400 hover:underline">
                    Ler análise oficial CHM (PARTE DOIS — Meteoromarinha)
                  </summary>
                  <p className="mt-1.5 leading-relaxed text-justify">
                    {chm0.analise.descricao_oficial}
                  </p>
                </details>
              )}
              {chm0?.analise?.cavados_nota && (
                <p className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60 italic">
                  {chm0.analise.cavados_nota}
                </p>
              )}
              <div className="pt-2 border-t border-[#E5E5E5]/60 dark:border-[#233354]/60 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                Crédito: {chmData?.credito || 'Marinha do Brasil / CHM (marinha.mil.br/chm/cartassinoticas)'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
