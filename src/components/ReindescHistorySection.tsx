import React, { useMemo, useState } from 'react';
import {
  Archive,
  AlertCircle,
  Calendar,
  ExternalLink,
  Info,
  MapPin,
  Layers,
  Clock,
} from 'lucide-react';
import type { CemadenReindescDataset, ReindescRecord, ReindescStats } from '../services/siteData';

interface ReindescHistorySectionProps {
  data: CemadenReindescDataset | null;
  contextOnly?: boolean;
  currentHidroRisk?: string | null;
  currentGeoRisk?: string | null;
  onOpenFull?: () => void;
}

function formatBrDate(iso?: string | null): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function isHighRiskLevel(level?: string | null): boolean {
  const norm = (level || '').trim().toUpperCase();
  return norm.includes('ALTO');
}

function magnitudeBadgeClass(mag?: string | null): string {
  const m = (mag || '').toUpperCase();
  if (m === 'GP') {
    return 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800';
  }
  if (m === 'MP') {
    return 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800';
  }
  return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700';
}

function renderHumanDamagesLine(rec: ReindescRecord): string | null {
  const dh = rec.danos_humanos;
  if (!dh) return null;
  const items: string[] = [];
  if (dh.obitos != null) items.push(`Óbitos: ${dh.obitos}`);
  if (dh.feridos != null) items.push(`Feridos/enfermos: ${dh.feridos}`);
  if (dh.desabrigados != null) items.push(`Desabrigados: ${dh.desabrigados}`);
  if (dh.desalojados != null) items.push(`Desalojados: ${dh.desalojados}`);
  if (dh.desaparecidos != null) items.push(`Desaparecidos: ${dh.desaparecidos}`);
  if (dh.afetados != null) items.push(`Afetados: ${dh.afetados}`);
  return items.length > 0 ? items.join(' · ') : null;
}

export const ReindescHistorySection: React.FC<ReindescHistorySectionProps> = ({
  data,
  contextOnly = false,
  currentHidroRisk,
  currentGeoRisk,
  onOpenFull,
}) => {
  const roTotal = data?.rio_das_ostras?.estatisticas?.total_registros ?? 0;
  const [scope, setScope] = useState<'ro' | 'redec1'>(roTotal > 0 ? 'ro' : 'redec1');

  const effectiveScope: 'ro' | 'redec1' = roTotal > 0 ? scope : scope;

  const activeStats: ReindescStats | null = useMemo(() => {
    if (!data) return null;
    return effectiveScope === 'ro'
      ? data.rio_das_ostras?.estatisticas || null
      : data.redec1_regional?.estatisticas || null;
  }, [data, effectiveScope]);

  const activeRecords: ReindescRecord[] = useMemo(() => {
    if (!data) return [];
    return effectiveScope === 'ro'
      ? data.rio_das_ostras?.registros || []
      : data.redec1_regional?.registros || [];
  }, [data, effectiveScope]);

  // Modo de contexto discreto exibido dentro de Risco Atual APENAS quando o risco atual for ALTO / MUITO ALTO
  if (contextOnly) {
    const highHidro = isHighRiskLevel(currentHidroRisk);
    const highGeo = isHighRiskLevel(currentGeoRisk);
    if (!data || (!highHidro && !highGeo)) return null;

    const r1Stats = data.redec1_regional?.estatisticas;
    const r1Total = r1Stats?.total_registros ?? 0;
    const r1Hidro = r1Stats?.por_tipologia?.Hidro ?? 0;
    const r1Geo = r1Stats?.por_tipologia?.Geo ?? 0;
    const roHidro = data.rio_das_ostras?.estatisticas?.por_tipologia?.Hidro ?? 0;
    const roGeo = data.rio_das_ostras?.estatisticas?.por_tipologia?.Geo ?? 0;

    return (
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1324] border border-slate-200 dark:border-[#233354] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 text-xs text-slate-600 dark:text-[#E5E5E5]/85">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
              <Archive className="w-3 h-3" /> Contexto histórico · REINDESC/CEMADEN (não é previsão)
            </span>
          </div>
          <p className="leading-relaxed">
            {roTotal > 0 ? (
              <>
                No histórico público do REINDESC ({formatBrDate(data.periodo_coberto?.data_inicio)} a{' '}
                {formatBrDate(data.periodo_coberto?.data_corte_efetiva)}), Rio das Ostras soma{' '}
                <strong className="text-[#14213D] dark:text-white">{roTotal} ocorrência(s)</strong> registrada(s) (
                {roHidro} hidrológica(s) e {roGeo} geológica(s)); na REDEC 1 - Baixadas Litorâneas são{' '}
                <strong className="text-[#14213D] dark:text-white">{r1Total}</strong> ({r1Hidro} hidro e {r1Geo} geo).
              </>
            ) : (
              <>
                No banco histórico REINDESC ({formatBrDate(data.periodo_coberto?.data_inicio)} a{' '}
                {formatBrDate(data.periodo_coberto?.data_corte_efetiva)}), Rio das Ostras consta com{' '}
                <strong className="text-[#14213D] dark:text-white">0 registros homologados</strong> (ausência de
                registro não exclui eventos passados), enquanto os vizinhos da REDEC 1 - Baixadas Litorâneas somam{' '}
                <strong className="text-[#14213D] dark:text-white">{r1Total} ocorrências</strong> ({r1Hidro}{' '}
                hidrológicas e {r1Geo} geológicas).
              </>
            )}
          </p>
        </div>
        {onOpenFull && (
          <button
            type="button"
            onClick={onOpenFull}
            className="shrink-0 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] bg-white dark:bg-[#0D172B] cursor-pointer transition-colors"
          >
            Ver Histórico REINDESC
          </button>
        )}
      </div>
    );
  }

  if (!data) {
    return (
      <section className="p-6 rounded-xl bg-white dark:bg-[#0D172B] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-600 dark:text-[#E5E5E5]/80">
        Carregando base histórica do REINDESC/CEMADEN...
      </section>
    );
  }

  const periodo = data.periodo_coberto;
  const r1 = data.redec1_regional;
  const ro = data.rio_das_ostras;
  const isDegraded = data.status_coleta !== 'ok' || Boolean(data.desatualizado);

  const maxYearVal = Math.max(1, ...((activeStats?.por_ano || []).map((y) => y.total)));
  const maxMonthVal = Math.max(1, ...((activeStats?.por_mes || []).map((m) => m.total)));
  const maxTypeVal = Math.max(1, ...((activeStats?.por_tipo || []).map((t) => t.total)));

  return (
    <section
      aria-label="Histórico de Ocorrências CEMADEN REINDESC"
      className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#0D172B] border-2 border-slate-200 dark:border-[#233354] space-y-6"
    >
      {/* Cabeçalho claramente separado de previsão e risco atual */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-mono font-semibold uppercase tracking-wider bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700">
              <Archive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300" />
              Arquivo Histórico · Ocorrências Passadas
            </span>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800">
              Não é previsão · Não indica risco atual
            </span>
          </div>
          <h2 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
            Histórico de Ocorrências Geo-Hidrológicas — REINDESC / CEMADEN
          </h2>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed max-w-3xl">
            Registros históricos de inundações, enxurradas, alagamentos e movimentos de massa publicados pelo{' '}
            <strong className="text-[#14213D] dark:text-white">CEMADEN/MCTI</strong>. Para acompanhar o risco de hoje,
            consulte a seção <em>Riscos Geo-Hidrológicos (CEMADEN)</em>.
          </p>
        </div>

        <div className="flex flex-col sm:items-end gap-2 shrink-0 text-[11px] text-slate-500 dark:text-[#E5E5E5]/75">
          <a
            href={data.portal_url || 'https://reindesc.cemaden.gov.br/'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors w-fit"
          >
            Portal REINDESC/CEMADEN <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
          </a>
          <div className="font-mono flex flex-wrap sm:justify-end gap-x-3 gap-y-0.5">
            <span>
              Período: {formatBrDate(periodo?.data_inicio)} a {formatBrDate(periodo?.data_corte_efetiva)}
            </span>
            <span>Coleta: {data.coletado_em_brt || '—'}</span>
          </div>
        </div>
      </div>

      {/* Aviso se a última sincronização falhou e manteve histórico em cache */}
      {isDegraded && (
        <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold">
              Histórico mantido em cache (última atualização bem-sucedida: {data.coletado_em_brt || 'indisponível'})
            </div>
            <p className="text-[11px] opacity-90">
              A última tentativa de consulta ao REINDESC falhou ({data.erro_coleta || 'erro de rede'}). Os dados
              históricos anteriores permanecem disponíveis sem impacto na previsão ou nos alertas vigentes.
            </p>
          </div>
        </div>
      )}

      {/* Faixa explícita sobre Rio das Ostras */}
      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#FF8244]" />
            <span className="font-display text-sm font-semibold text-[#14213D] dark:text-white">
              Rio das Ostras (IBGE 3304524) no REINDESC
            </span>
          </div>
          <span className="font-mono text-xs font-semibold px-2.5 py-0.5 rounded-md bg-white dark:bg-[#0D172B] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white">
            {roTotal} {roTotal === 1 ? 'registro publicado' : 'registros publicados'}
          </span>
        </div>
        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
          {ro?.observacao_local ||
            'Rio das Ostras não possui ocorrências registradas no banco público REINDESC até a data de corte atual.'}
        </p>
        {periodo && (
          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 flex flex-wrap gap-x-4 gap-y-1 pt-1">
            <span>
              Base RJ: {periodo.municipios_rj_na_base ?? '—'} de {periodo.total_municipios_rj ?? 92} municípios com
              registros
            </span>
            <span>
              REDEC 1: {r1?.municipios_com_registros ?? 0} de {r1?.total_municipios_analisados ?? 10} municípios com
              registros ({r1?.estatisticas?.total_registros ?? 0} no total)
            </span>
            <span>Corte dinâmico: {formatBrDate(periodo.data_corte_efetiva)} (90 dias antes da data atual)</span>
          </div>
        )}
      </div>

      {/* Seletor de recorte geográfico (Rio das Ostras vs. REDEC 1 Regional) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setScope('ro')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              effectiveScope === 'ro'
                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
            }`}
          >
            Rio das Ostras ({roTotal})
          </button>
          <button
            type="button"
            onClick={() => setScope('redec1')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              effectiveScope === 'redec1'
                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
            }`}
          >
            REDEC 1 — Baixadas Litorâneas ({r1?.estatisticas?.total_registros ?? 0})
          </button>
        </div>
        <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
          {effectiveScope === 'ro'
            ? 'Exibindo estatísticas exclusivas de Rio das Ostras'
            : 'Contexto regional: 10 municípios da REDEC 1 - Baixadas Litorâneas'}
        </div>
      </div>

      {/* KPIs principais do recorte selecionado */}
      {activeStats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">Total registrado</div>
            <div className="font-mono text-2xl font-bold text-[#14213D] dark:text-white mt-0.5">
              {activeStats.total_registros}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
              {effectiveScope === 'ro' ? 'Rio das Ostras' : '10 municípios REDEC 1'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">Processos Hidrológicos</div>
            <div className="font-mono text-2xl font-bold text-sky-700 dark:text-sky-300 mt-0.5">
              {activeStats.por_tipologia?.Hidro ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
              Inundação, enxurrada, alagamento
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">Processos Geológicos</div>
            <div className="font-mono text-2xl font-bold text-amber-700 dark:text-amber-300 mt-0.5">
              {activeStats.por_tipologia?.Geo ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
              Deslizamentos / mov. de massa
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">Por magnitude (CEMADEN)</div>
            <div className="font-mono text-sm font-semibold text-[#14213D] dark:text-white mt-1.5 space-x-2">
              <span>GP: {activeStats.por_magnitude?.GP ?? 0}</span>
              <span>·</span>
              <span>MP: {activeStats.por_magnitude?.MP ?? 0}</span>
              <span>·</span>
              <span>PP: {activeStats.por_magnitude?.PP ?? 0}</span>
            </div>
            <div className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/65 mt-1">
              Grande / Médio / Pequeno porte
            </div>
          </div>
        </div>
      )}

      {/* Conteúdo detalhado: se 0 registros no recorte, explica com clareza; senão exibe gráficos e eventos */}
      {activeStats && activeStats.total_registros === 0 ? (
        <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-dashed border-slate-300 dark:border-[#233354] text-xs text-slate-600 dark:text-[#E5E5E5]/85 space-y-2">
          <p className="font-semibold text-[#14213D] dark:text-white">
            Nenhum evento registrado para Rio das Ostras no REINDESC ({formatBrDate(periodo?.data_inicio)} a{' '}
            {formatBrDate(periodo?.data_corte_efetiva)}).
          </p>
          <p className="leading-relaxed">
            Como o banco registra apenas ocorrências homologadas de municípios monitorados que constam na base
            federal do CEMADEN, a ausência de registros não significa que não tenham ocorrido alagamentos ou
            deslizamentos em Rio das Ostras. Selecione{' '}
            <button
              type="button"
              onClick={() => setScope('redec1')}
              className="underline font-semibold text-[#14213D] dark:text-[#FF8244] cursor-pointer"
            >
              REDEC 1 — Baixadas Litorâneas ({r1?.estatisticas?.total_registros ?? 0} registros)
            </button>{' '}
            para consultar a série histórica dos municípios vizinhos (Macaé, Saquarema e Araruama).
          </p>
        </div>
      ) : (
        activeStats && (
          <div className="space-y-6">
            {/* Total por Tipo + Distribuição Anual e Mensal */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Por Tipo */}
              <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14213D] dark:text-white">
                  <Layers className="w-3.5 h-3.5 text-[#FF8244]" /> Total por tipo de ocorrência
                </div>
                <div className="space-y-2.5">
                  {activeStats.por_tipo.map((item) => {
                    const pct = Math.round((item.total / maxTypeVal) * 100);
                    return (
                      <div key={item.tipo} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-700 dark:text-[#E5E5E5]/90">{item.tipo}</span>
                          <span className="font-mono font-semibold text-[#14213D] dark:text-white">{item.total}</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#14213D] dark:bg-[#FF8244]"
                            style={{ width: `${Math.max(8, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Por Ano */}
              <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14213D] dark:text-white">
                    <Calendar className="w-3.5 h-3.5 text-[#FF8244]" /> Ocorrências por ano
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-slate-500 dark:text-[#E5E5E5]/70">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-sky-600 dark:bg-sky-400" /> Hidro
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-amber-600 dark:bg-amber-400" /> Geo
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-11 gap-1 items-end h-28 pt-2">
                  {activeStats.por_ano.map((y) => {
                    const hPct = y.total > 0 ? Math.max(12, Math.round((y.total / maxYearVal) * 100)) : 0;
                    const hidroPct = y.total > 0 ? Math.round((y.hidro / y.total) * 100) : 0;
                    return (
                      <div key={y.ano} className="flex flex-col items-center justify-end h-full gap-1">
                        <span className="font-mono text-[10px] text-slate-600 dark:text-[#E5E5E5]/80">
                          {y.total > 0 ? y.total : ''}
                        </span>
                        <div className="w-full max-w-[18px] h-16 flex flex-col justify-end rounded-t bg-slate-200/70 dark:bg-slate-800/70 overflow-hidden">
                          {y.total > 0 && (
                            <div className="w-full flex flex-col justify-end" style={{ height: `${hPct}%` }}>
                              {y.geo > 0 && (
                                <div
                                  className="w-full bg-amber-600 dark:bg-amber-400"
                                  style={{ height: `${100 - hidroPct}%` }}
                                  title={`${y.ano}: ${y.geo} geológica(s)`}
                                />
                              )}
                              {y.hidro > 0 && (
                                <div
                                  className="w-full bg-sky-600 dark:bg-sky-400"
                                  style={{ height: `${hidroPct}%` }}
                                  title={`${y.ano}: ${y.hidro} hidrológica(s)`}
                                />
                              )}
                            </div>
                          )}
                        </div>
                        <span className="font-mono text-[9px] text-slate-500 dark:text-[#E5E5E5]/70">
                          {String(y.ano).slice(2)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Por Mês */}
              <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14213D] dark:text-white">
                  <Clock className="w-3.5 h-3.5 text-[#FF8244]" /> Sazonalidade por mês
                </div>
                <div className="grid grid-cols-12 gap-1 items-end h-28 pt-2">
                  {activeStats.por_mes.map((m) => {
                    const hPct = m.total > 0 ? Math.max(12, Math.round((m.total / maxMonthVal) * 100)) : 0;
                    const hidroPct = m.total > 0 ? Math.round((m.hidro / m.total) * 100) : 0;
                    return (
                      <div key={m.mes} className="flex flex-col items-center justify-end h-full gap-1">
                        <span className="font-mono text-[10px] text-slate-600 dark:text-[#E5E5E5]/80">
                          {m.total > 0 ? m.total : ''}
                        </span>
                        <div className="w-full max-w-[16px] h-16 flex flex-col justify-end rounded-t bg-slate-200/70 dark:bg-slate-800/70 overflow-hidden">
                          {m.total > 0 && (
                            <div className="w-full flex flex-col justify-end" style={{ height: `${hPct}%` }}>
                              {m.geo > 0 && (
                                <div
                                  className="w-full bg-amber-600 dark:bg-amber-400"
                                  style={{ height: `${100 - hidroPct}%` }}
                                  title={`${m.rotulo}: ${m.geo} geológica(s)`}
                                />
                              )}
                              {m.hidro > 0 && (
                                <div
                                  className="w-full bg-sky-600 dark:bg-sky-400"
                                  style={{ height: `${hidroPct}%` }}
                                  title={`${m.rotulo}: ${m.hidro} hidrológica(s)`}
                                />
                              )}
                            </div>
                          )}
                        </div>
                        <span className="font-mono text-[9px] text-slate-500 dark:text-[#E5E5E5]/70">
                          {m.rotulo.slice(0, 1)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/70">
                  J F M A M J J A S O N D — concentração histórica no período úmido (nov–abr).
                </div>
              </div>
            </div>

            {/* Evento mais recente e Eventos mais graves registrados */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {activeStats.evento_mais_recente && (
                <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                  <div className="text-xs font-semibold text-[#14213D] dark:text-white">
                    Ocorrência mais recente registrada ({effectiveScope === 'ro' ? 'Rio das Ostras' : 'REDEC 1'})
                  </div>
                  {(() => {
                    const ev = activeStats.evento_mais_recente!;
                    const danos = renderHumanDamagesLine(ev);
                    return (
                      <div className="space-y-1.5 text-xs text-slate-600 dark:text-[#E5E5E5]/85">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[#14213D] dark:text-white">
                            {formatBrDate(ev.data_ocorrencia)}
                          </span>
                          <span className="font-semibold text-[#14213D] dark:text-white">{ev.municipio}</span>
                          <span className={`px-2 py-0.5 text-[10px] font-mono rounded border ${magnitudeBadgeClass(ev.magnitude)}`}>
                            {ev.magnitude} · {ev.magnitude_rotulo}
                          </span>
                        </div>
                        <div>
                          <strong>Processo:</strong> {ev.tipo_evento_registrado} ({ev.tipologia})
                          {ev.localizacao ? ` · Local: ${ev.localizacao}` : ''}
                        </div>
                        {ev.horario_ocorrencia && (
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
                            Horário/período: {ev.horario_ocorrencia} ({ev.precisao_horario || 'precisão não informada'})
                          </div>
                        )}
                        {danos && (
                          <div className="text-[11px] font-medium text-slate-700 dark:text-slate-200 pt-1">
                            Danos humanos registrados na fonte: {danos}
                          </div>
                        )}
                        {ev.observacoes && (
                          <div className="text-[11px] italic text-slate-500 dark:text-[#E5E5E5]/75">
                            Obs. da fonte: {ev.observacoes}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                <div className="text-xs font-semibold text-[#14213D] dark:text-white">
                  Eventos de maior magnitude registrados ({effectiveScope === 'ro' ? 'Rio das Ostras' : 'REDEC 1'})
                </div>
                <div className="space-y-2">
                  {activeStats.eventos_mais_graves.slice(0, 4).map((ev) => {
                    const danos = renderHumanDamagesLine(ev);
                    return (
                      <div
                        key={ev.row_id || `${ev.data_ocorrencia}-${ev.id_ocorrencia}`}
                        className="p-2.5 rounded-lg bg-white dark:bg-[#0D172B] border border-[#E5E5E5] dark:border-[#233354] text-xs space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-[#14213D] dark:text-white">
                              {formatBrDate(ev.data_ocorrencia)}
                            </span>
                            <span className="font-medium text-[#14213D] dark:text-white">{ev.municipio}</span>
                            <span className="text-slate-600 dark:text-[#E5E5E5]/80">· {ev.tipo_evento_registrado}</span>
                          </div>
                          <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${magnitudeBadgeClass(ev.magnitude)}`}>
                            {ev.magnitude} ({ev.magnitude_rotulo})
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/75">
                          {ev.localizacao || 'Localidade não especificada na fonte'}
                          {ev.declarou_emergencia === 'S' ? ' · Município declarou emergência' : ''}
                          {danos ? ` · ${danos}` : ''}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {!data.danos_humanos_disponiveis && (
                  <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-relaxed pt-1">
                    {data.nota_danos_humanos}
                  </p>
                )}
              </div>
            </div>

            {/* Lista cronológica completa (compacta) */}
            {activeRecords.length > 0 && (
              <details className="rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] p-4">
                <summary className="text-xs font-semibold text-[#14213D] dark:text-white cursor-pointer select-none">
                  Ver lista completa dos {activeRecords.length} registros históricos coletados (
                  {effectiveScope === 'ro' ? 'Rio das Ostras' : 'REDEC 1'})
                </summary>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
                        <th className="py-2 pr-3 font-medium">Data</th>
                        <th className="py-2 pr-3 font-medium">Município</th>
                        <th className="py-2 pr-3 font-medium">Tipologia / Processo</th>
                        <th className="py-2 pr-3 font-medium">Magnitude</th>
                        <th className="py-2 pr-3 font-medium">Localização na fonte</th>
                        <th className="py-2 font-medium">Emergência</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E5]/70 dark:divide-[#233354]/70">
                      {activeRecords.map((rec) => (
                        <tr key={rec.row_id || `${rec.data_ocorrencia}-${rec.id_ocorrencia}`}>
                          <td className="py-2 pr-3 font-mono whitespace-nowrap text-[#14213D] dark:text-white">
                            {formatBrDate(rec.data_ocorrencia)}
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap text-slate-700 dark:text-[#E5E5E5]/90">
                            {rec.municipio}
                          </td>
                          <td className="py-2 pr-3 text-slate-700 dark:text-[#E5E5E5]/90">
                            {rec.tipo_evento_registrado}{' '}
                            <span className="text-[10px] font-mono text-slate-500">({rec.tipologia})</span>
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${magnitudeBadgeClass(rec.magnitude)}`}>
                              {rec.magnitude}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-slate-600 dark:text-[#E5E5E5]/80">
                            {rec.localizacao || '—'}
                          </td>
                          <td className="py-2 text-slate-600 dark:text-[#E5E5E5]/80 whitespace-nowrap">
                            {rec.declarou_emergencia_rotulo || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </div>
        )
      )}

      {/* Tabela resumo dos 10 municípios da REDEC 1 */}
      {r1?.resumo_por_municipio && r1.resumo_por_municipio.length > 0 && (
        <div className="space-y-2.5 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-xs font-semibold text-[#14213D] dark:text-white">
            Contexto Regional — REDEC 1 (Baixadas Litorâneas, 10 municípios)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
                  <th className="py-2 pr-3 font-medium">Município</th>
                  <th className="py-2 pr-3 font-medium text-right">Total</th>
                  <th className="py-2 pr-3 font-medium text-right">Hidro</th>
                  <th className="py-2 pr-3 font-medium text-right">Geo</th>
                  <th className="py-2 pr-3 font-medium text-right">GP / MP / PP</th>
                  <th className="py-2 font-medium text-right">Último registro</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E5]/60 dark:divide-[#233354]/60">
                {r1.resumo_por_municipio.map((m) => (
                  <tr
                    key={m.codibge}
                    className={
                      m.destaque
                        ? 'bg-orange-50/60 dark:bg-[#FF8244]/10 font-semibold text-[#14213D] dark:text-white'
                        : 'text-slate-600 dark:text-[#E5E5E5]/85'
                    }
                  >
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {m.nome}
                      {m.destaque && (
                        <span className="ml-1.5 text-[10px] font-mono text-[#FF8244] font-semibold">
                          (Município foco)
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 font-mono text-right">{m.total_registros}</td>
                    <td className="py-2 pr-3 font-mono text-right">{m.hidro}</td>
                    <td className="py-2 pr-3 font-mono text-right">{m.geo}</td>
                    <td className="py-2 pr-3 font-mono text-right text-[11px]">
                      {m.por_magnitude?.GP ?? 0} / {m.por_magnitude?.MP ?? 0} / {m.por_magnitude?.PP ?? 0}
                    </td>
                    <td className="py-2 font-mono text-right whitespace-nowrap">
                      {formatBrDate(m.ultimo_registro_data)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Ressalva metodológica e crédito oficial */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1324] border border-slate-200 dark:border-[#233354] flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
        <Info className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold text-[#14213D] dark:text-white">
            Ressalva metodológica e completude · Crédito: {data.credito || 'CEMADEN / MCTI — REINDESC'}
          </div>
          <p>{data.ressalva_completude}</p>
        </div>
      </div>
    </section>
  );
};
