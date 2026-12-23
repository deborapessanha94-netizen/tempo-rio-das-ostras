import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  CloudRain,
  ExternalLink,
  History,
  Info,
  MapPin,
  TrendingDown,
  TrendingUp,
  Waves,
} from 'lucide-react';
import type {
  AcumuladosDataset,
  BalneabilidadeDataset,
  BalneabilidadeHistoricoDataset,
  BoletimMetadata,
  IneaCheiasStation,
} from '../services/siteData';

interface BalneabilidadeHistoricoSectionProps {
  balneabilidade: BalneabilidadeDataset | null;
  historico: BalneabilidadeHistoricoDataset | null;
  acumulados: AcumuladosDataset | null;
  boletimMeta: (BoletimMetadata & Record<string, any>) | null;
  ineaCheias: IneaCheiasStation[];
  siteBase?: string;
}

function qualificacaoBadgeClass(cat?: string | null): string {
  const s = String(cat || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (s.includes('otima') || s.includes('excelente')) {
    return 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800';
  }
  if (s.includes('boa')) {
    return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
  }
  if (s.includes('regular')) {
    return 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
  }
  if (s === 'ma') {
    return 'bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 border-orange-200 dark:border-orange-800';
  }
  if (s.includes('pessima')) {
    return 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800';
  }
  return 'bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
}

function trendBadgeClass(code?: string | null): string {
  switch (code) {
    case 'estavel_propria':
    case 'melhora':
      return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
    case 'piora':
    case 'estavel_impropria':
      return 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800';
    case 'oscilante':
      return 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
    default:
      return 'bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
}

export const BalneabilidadeHistoricoSection: React.FC<BalneabilidadeHistoricoSectionProps> = ({
  balneabilidade,
  historico,
  acumulados,
  boletimMeta,
  ineaCheias,
  siteBase = '.',
}) => {
  const [histView, setHistView] = useState<'corrente' | 'anual' | 'multianual'>('corrente');
  const [showAllYearsLinks, setShowAllYearsLinks] = useState(false);

  const pontos = balneabilidade?.pontos ?? [];
  const anoCorrente = historico?.ano_corrente?.ano || pontos[0]?.ano_corrente || '2026';
  const qualAnoRef =
    historico?.qualificacao_anual?.ano_referencia ||
    balneabilidade?.qualificacao_anual_resumo?.ano_referencia ||
    pontos.find((p) => p.ano_qualificacao)?.ano_qualificacao ||
    '2025';
  const pbpAnoRef =
    historico?.pbp?.ano_referencia ||
    balneabilidade?.pbp_resumo?.ano_referencia ||
    pontos.find((p) => p.ano_pbp)?.ano_pbp ||
    '2025';
  const dataBoletimCurta =
    balneabilidade?.data_amostragem || balneabilidade?.data_coleta_br || balneabilidade?.data_boletim_curta || '--';

  // Contexto ambiental: chuva recente (24h), chuva prevista hoje e Rio Jundiá (SOMENTE CONTEXTO)
  const envContext = useMemo(() => {
    const sts = (acumulados?.estacoes ?? []).filter(
      (s) => s.online !== false && s.chuva_24h !== null && s.chuva_24h !== undefined && Number.isFinite(Number(s.chuva_24h))
    );
    const rain24Vals = sts.map((s) => Math.max(0, Number(s.chuva_24h || 0)));
    const rain24Avg = rain24Vals.length
      ? Math.round((rain24Vals.reduce((a, b) => a + b, 0) / rain24Vals.length) * 10) / 10
      : null;
    const rain24Max = rain24Vals.length ? Math.round(Math.max(...rain24Vals) * 10) / 10 : null;

    const todayDia = boletimMeta?.dias_resumo?.[0];
    const rainForecastVal = todayDia?.pilares?.chuva?.val || null;

    const jundia =
      (ineaCheias || []).find((r) => /jundi[aá]|rio das ostras/i.test(`${r.curso_dagua} ${r.nome_estacao} ${r.municipio}`)) ||
      null;
    const jundiaFallback = acumulados?.rio_jundia || null;
    const riverLevel = jundia?.nivel_rio || jundiaFallback?.nivel_atual || null;
    const riverStatus = jundia?.status || jundiaFallback?.status_rio || null;

    const hasHeavyRecentRain = (rain24Max ?? 0) >= 20 || (rain24Avg ?? 0) >= 15;
    const hasModerateRecentRain = !hasHeavyRecentRain && ((rain24Max ?? 0) >= 5 || (rain24Avg ?? 0) >= 5);

    return {
      rain24Avg,
      rain24Max,
      stationsCount: sts.length,
      rainForecastVal,
      riverLevel,
      riverStatus,
      hasHeavyRecentRain,
      hasModerateRecentRain,
    };
  }, [acumulados, boletimMeta, ineaCheias]);

  const seriesAnoCorrente = historico?.ano_corrente?.series_por_ponto || {};
  const totalCampanhasAno = historico?.ano_corrente?.total_campanhas || 0;
  const anosResumoKeys = useMemo(() => {
    const keys = Object.keys(historico?.anos_resumo || {}).filter((k) => /^\d{4}$/.test(k));
    return keys.sort((a, b) => Number(b) - Number(a));
  }, [historico]);

  const allHistLinks = useMemo(() => {
    const map = historico?.links_historicos_disponiveis || balneabilidade?.historico_links_por_ano || {};
    return Object.entries(map).sort((a, b) => Number(b[0]) - Number(a[0]));
  }, [historico, balneabilidade]);

  const mapaPontosSrc = balneabilidade?.mapa_pontos_local
    ? `${siteBase}/${balneabilidade.mapa_pontos_local}`
    : historico?.mapa_pontos?.local
      ? `${siteBase}/${historico.mapa_pontos.local}`
      : null;

  return (
    <div className="space-y-6" data-testid="balneabilidade-historico-section">
      {/* 1. CONTEXTO COMPLEMENTAR: CHUVA RECENTE/PREVISTA & RIO JUNDIÁ */}
      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CloudRain className="w-4 h-4 text-[#FF8244] shrink-0" />
            <h3 className="font-display text-sm font-bold text-[#14213D] dark:text-white">
              Contexto Ambiental — Chuva Recente, Previsão e Rio Jundiá
            </h3>
          </div>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/75">
            Somente contexto · Não altera o boletim oficial ({dataBoletimCurta})
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
            <div className="text-[10.5px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
              Chuva Observada (24h)
            </div>
            <div className="mt-1 font-mono font-bold text-sm text-[#14213D] dark:text-white">
              {envContext.rain24Avg !== null
                ? `Média ${envContext.rain24Avg.toFixed(1).replace('.', ',')} mm`
                : 'Sem leitura 24h'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
              {envContext.rain24Max !== null
                ? `Maior ponto: ${envContext.rain24Max.toFixed(1).replace('.', ',')} mm (${envContext.stationsCount} est.)`
                : 'Rede pluviométrica local'}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
            <div className="text-[10.5px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
              Chuva Prevista Hoje
            </div>
            <div className="mt-1 font-mono font-bold text-sm text-[#14213D] dark:text-white">
              {envContext.rainForecastVal || 'Consulte a aba Previsão'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
              Boletim meteorológico diário de Rio das Ostras
            </div>
          </div>

          <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
            <div className="text-[10.5px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65 flex items-center gap-1">
              <Waves className="w-3 h-3 text-[#FF8244]" /> Rio Jundiá / Drenagem
            </div>
            <div className="mt-1 font-mono font-bold text-sm text-[#14213D] dark:text-white">
              {envContext.riverLevel ? `${envContext.riverLevel}` : 'Monitoramento INEA'}
              {envContext.riverStatus ? ` · ${envContext.riverStatus}` : ''}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
              Atenção extra na Boca da Barra e galerias após chuva
            </div>
          </div>
        </div>

        <p className="text-[11.5px] text-slate-600 dark:text-[#E5E5E5]/80 flex items-start gap-2 leading-relaxed">
          <AlertTriangle className="w-3.5 h-3.5 text-[#FF8244] shrink-0 mt-0.5" />
          <span>
            <strong>Orientação geral de prudência (INEA):</strong>{' '}
            {envContext.hasHeavyRecentRain
              ? 'houve chuva significativa nas últimas 24h na cidade — evite banho de mar nas primeiras horas após a chuva e próximo a galerias pluviais e à foz do rio.'
              : envContext.hasModerateRecentRain
                ? 'houve registro recente de chuva — mantenha cautela próximo a galerias pluviais e canais de drenagem.'
                : 'evite o banho de mar nas primeiras horas após chuvas fortes e próximo à saída de galerias pluviais ou canais de drenagem.'}{' '}
            A classificação oficial vigente segue sendo a do <strong>Boletim do INEA de {dataBoletimCurta}</strong>.
          </span>
        </p>
      </div>

      {/* 2. HISTÓRICO DOS BOLETINS + QUALIFICAÇÃO ANUAL + PBP */}
      <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <History className="w-4 h-4 text-[#FF8244]" />
              <h3 className="font-display text-base font-bold text-[#14213D] dark:text-white">
                Histórico de Boletins ({anoCorrente}) &amp; Qualificação Anual Oficial ({qualAnoRef})
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
              Série por ponto de amostragem extraída dos documentos oficiais da página do INEA para Rio das Ostras.
            </p>
          </div>

          {/* Seletor de visualização */}
          <div className="inline-flex rounded-lg p-1 bg-[#F7F8FA] dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-xs font-medium self-start">
            <button
              type="button"
              onClick={() => setHistView('corrente')}
              className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                histView === 'corrente'
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#14213D] font-semibold'
                  : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
              }`}
            >
              Série {anoCorrente} ({totalCampanhasAno || 24} coletas)
            </button>
            <button
              type="button"
              onClick={() => setHistView('anual')}
              className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                histView === 'anual'
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#14213D] font-semibold'
                  : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
              }`}
            >
              Qualificação &amp; PBP ({qualAnoRef})
            </button>
            <button
              type="button"
              onClick={() => setHistView('multianual')}
              className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                histView === 'multianual'
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#14213D] font-semibold'
                  : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
              }`}
            >
              Anos Anteriores (2022–{anoCorrente})
            </button>
          </div>
        </div>

        {/* ABA A: SÉRIE DO ANO CORRENTE (2026) POR PONTO */}
        {histView === 'corrente' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
              <span>
                Cada bloco representa uma campanha oficial em <strong>{anoCorrente}</strong> (da esquerda para a direita, até{' '}
                <strong>{dataBoletimCurta}</strong>). Passe o mouse ou toque para ver a data.
              </span>
              <div className="flex items-center gap-3 font-mono text-[10.5px]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" /> Própria
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-rose-500 inline-block" /> Imprópria
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              {pontos.map((pt) => {
                const code = pt.codigo || '';
                const series = seriesAnoCorrente[code] || pt.ultimas_5_coletas || [];
                const pctCur = pt.pct_proprios_ano_corrente;
                return (
                  <div
                    key={code || pt.praia}
                    className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D]/60 border border-[#E5E5E5] dark:border-[#233354] space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-semibold text-xs sm:text-sm text-[#14213D] dark:text-white">
                          {pt.praia}
                        </span>{' '}
                        <span className="font-mono text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
                          ({code})
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {pctCur !== null && pctCur !== undefined && (
                          <span className="px-2 py-0.5 rounded font-mono text-[10.5px] font-bold bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white">
                            {anoCorrente}: {pt.ano_corrente_proprios}/{pt.ano_corrente_total_boletins} próprias ({pctCur.toFixed(0)}%)
                          </span>
                        )}
                        {pt.tendencia_label && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-medium ${trendBadgeClass(pt.tendencia_recente)}`}
                          >
                            {pt.tendencia_recente === 'piora' ? (
                              <TrendingDown className="w-3 h-3 shrink-0" />
                            ) : pt.tendencia_recente === 'melhora' ? (
                              <TrendingUp className="w-3 h-3 shrink-0" />
                            ) : null}
                            {pt.tendencia_label}
                          </span>
                        )}
                      </div>
                    </div>

                    {series.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap" aria-label={`Série ${anoCorrente} de ${pt.praia}`}>
                        {series.map((ev) => {
                          const ok = ev.status === 'PRÓPRIA';
                          return (
                            <span
                              key={`${code}-${ev.data_iso}`}
                              title={`${ev.data_br}: ${ev.status}`}
                              className={`h-3.5 w-3.5 sm:w-4 rounded-[3px] inline-block transition-transform hover:scale-125 ${
                                ok ? 'bg-emerald-500/85' : 'bg-rose-500/85'
                              }`}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ABA B: QUALIFICAÇÃO ANUAL OFICIAL (2025) & PBP OFICIAL (2025) */}
        {histView === 'anual' && (
          <div className="space-y-4">
            <div className="rounded-lg px-3.5 py-2.5 bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2">
              <Info className="w-4 h-4 text-[#FF8244] shrink-0 mt-0.5" />
              <span>
                <strong>Atenção ao ano de referência ({qualAnoRef}):</strong> a Qualificação Anual e o Percentual de Boletins Próprios (PBP) abaixo são o <strong>consolidado oficial do INEA referente ao ano de {qualAnoRef}</strong> — servem como retrato histórico da qualidade anual de cada praia e <strong>não substituem a condição atual do boletim de {dataBoletimCurta}</strong>.
              </span>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[#E5E5E5] dark:border-[#233354]">
              <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F7F8FA] dark:bg-[#14213D] border-b border-[#E5E5E5] dark:border-[#233354] text-[10.5px] font-mono uppercase text-slate-600 dark:text-[#E5E5E5]/75">
                    <th className="py-2.5 px-3">Praia / Ponto</th>
                    <th className="py-2.5 px-3">Qualificação Anual ({qualAnoRef})</th>
                    <th className="py-2.5 px-3">PBP Oficial ({pbpAnoRef})</th>
                    <th className="py-2.5 px-3">Parcial {anoCorrente}</th>
                    <th className="py-2.5 px-3">Boletim Vigente ({dataBoletimCurta})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                  {pontos.map((pt) => {
                    const isProp = pt.status === 'PRÓPRIA';
                    return (
                      <tr key={pt.codigo || pt.praia} className="hover:bg-[#F7F8FA]/70 dark:hover:bg-[#14213D]/40">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#14213D] dark:text-white">{pt.praia}</div>
                          <div className="font-mono text-[10px] text-slate-500 dark:text-[#E5E5E5]/60">{pt.codigo}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full border font-mono text-[10.5px] font-bold ${qualificacaoBadgeClass(pt.categoria_anual)}`}
                          >
                            {pt.categoria_anual || 'Sem qualificação'} ({pt.ano_qualificacao || qualAnoRef})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-[#14213D] dark:text-white">
                          {pt.pbp_anual_pct !== null && pt.pbp_anual_pct !== undefined
                            ? `${Number(pt.pbp_anual_pct).toFixed(0)}% (${pt.ano_pbp || pbpAnoRef})`
                            : 'sem dado'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                          {pt.pct_proprios_ano_corrente !== null && pt.pct_proprios_ano_corrente !== undefined
                            ? `${pt.pct_proprios_ano_corrente.toFixed(0)}% (${pt.ano_corrente_proprios}/${pt.ano_corrente_total_boletins})`
                            : 'sem dado'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${
                              isProp
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20'
                            }`}
                          >
                            {pt.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Legenda oficial INEA de Qualificação Anual + Nota COVID PBP */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] text-slate-600 dark:text-[#E5E5E5]/80">
              <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D]/60 border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="font-semibold text-[#14213D] dark:text-white flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 text-[#FF8244]" /> Escala Oficial de Qualificação Anual (INEA)
                </div>
                <p><strong>Ótima:</strong> ≤ 250 coliformes ou ≤ 25 enterococos em ≥ 80% do tempo.</p>
                <p><strong>Boa:</strong> ≤ 1.000 coliformes ou ≤ 100 enterococos em ≥ 80% do tempo (exceto ótimas).</p>
                <p><strong>Regular:</strong> entre 70% e 80% do tempo dentro do limite · <strong>Má:</strong> entre 50% e 70% · <strong>Péssima:</strong> abaixo de 50%.</p>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D]/60 border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="font-semibold text-[#14213D] dark:text-white flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#FF8244]" /> Nota Oficial do INEA sobre o PBP
                </div>
                <p>
                  {historico?.pbp?.observacao_oficial ||
                    balneabilidade?.pbp_resumo?.observacao_oficial ||
                    'Monitoramento paralisado entre 2020 e 2022 devido à COVID-19 (sem cálculo de PBP nesses anos); Lagoa de Iriri retomada em 2024.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ABA C: COMPARATIVO MULTIANUAL (2022–2026) */}
        {histView === 'multianual' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/75">
              Percentual de boletins classificados como <strong>Próprios</strong> por ponto de amostragem nos anos recentes extraídos diretamente dos PDFs históricos do INEA (2022 teve apenas 4 campanhas no retorno pós-COVID).
            </p>

            {anosResumoKeys.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-[#E5E5E5] dark:border-[#233354]">
                <table className="w-full min-w-[560px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F7F8FA] dark:bg-[#14213D] border-b border-[#E5E5E5] dark:border-[#233354] text-[10.5px] font-mono uppercase text-slate-600 dark:text-[#E5E5E5]/75">
                      <th className="py-2.5 px-3">Ponto / Praia</th>
                      {anosResumoKeys.map((yr) => (
                        <th key={yr} className="py-2.5 px-3 text-center">
                          {yr}
                          <span className="block text-[9.5px] font-normal normal-case text-slate-400">
                            {historico?.anos_resumo?.[yr]?.total_campanhas || 0} bol.
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                    {pontos.map((pt) => {
                      const code = pt.codigo || '';
                      return (
                        <tr key={code || pt.praia} className="hover:bg-[#F7F8FA]/70 dark:hover:bg-[#14213D]/40">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-[#14213D] dark:text-white">{pt.praia}</div>
                            <div className="font-mono text-[10px] text-slate-500">{code}</div>
                          </td>
                          {anosResumoKeys.map((yr) => {
                            const stat = historico?.anos_resumo?.[yr]?.resumo_por_ponto?.[code];
                            const pct = stat?.percentual_proprios;
                            return (
                              <td key={yr} className="py-2.5 px-3 text-center font-mono">
                                {pct !== null && pct !== undefined ? (
                                  <div>
                                    <span
                                      className={`font-bold ${
                                        pct >= 80
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : pct >= 50
                                            ? 'text-amber-700 dark:text-amber-300'
                                            : 'text-rose-700 dark:text-rose-400'
                                      }`}
                                    >
                                      {pct.toFixed(0)}%
                                    </span>
                                    <span className="block text-[9.5px] text-slate-400">
                                      {stat.proprias}/{stat.total_boletins}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">--</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Carregando comparativo histórico anual do INEA...</p>
            )}
          </div>
        )}

        {/* Links oficiais diretos dos documentos do INEA na página do município */}
        <div className="pt-3 border-t border-[#E5E5E5] dark:border-[#233354] space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <a
              href={balneabilidade?.url_pagina_municipio || 'https://www.inea.rj.gov.br/rio-das-ostras/'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] font-medium"
            >
              Página Oficial Rio das Ostras (INEA) <ExternalLink className="w-3 h-3 text-[#FF8244]" />
            </a>
            {balneabilidade?.url_qualificacao_anual_pdf && (
              <a
                href={balneabilidade.url_qualificacao_anual_pdf}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5]"
              >
                Qualificação Anual PDF ({qualAnoRef}) <ExternalLink className="w-3 h-3 text-[#FF8244]" />
              </a>
            )}
            {balneabilidade?.url_pbp_pdf && (
              <a
                href={balneabilidade.url_pbp_pdf}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5]"
              >
                PBP PDF ({pbpAnoRef}) <ExternalLink className="w-3 h-3 text-[#FF8244]" />
              </a>
            )}
            {allHistLinks.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAllYearsLinks((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-slate-600 dark:text-[#E5E5E5]/80 cursor-pointer"
              >
                {showAllYearsLinks ? 'Ocultar PDFs 2012–2026' : `Ver todos os PDFs históricos (${allHistLinks.length} anos)`}
              </button>
            )}
          </div>

          {showAllYearsLinks && allHistLinks.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {allHistLinks.map(([yr, href]) => (
                <a
                  key={yr}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2 py-0.5 rounded bg-[#F7F8FA] dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] font-mono text-[10.5px] text-[#14213D] dark:text-[#E5E5E5]"
                >
                  {yr} ↗
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. MAPA OFICIAL DE LOCALIZAÇÃO DOS PONTOS DE AMOSTRAGEM (INEA) */}
      {mapaPontosSrc && (
        <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E5E5E5] dark:border-[#233354]">
            <div>
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#FF8244]" />
                <h3 className="font-display text-sm sm:text-base font-bold text-[#14213D] dark:text-white">
                  Localização Oficial dos 12 Pontos de Amostragem — INEA
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                Mapa de referência publicado na página municipal do INEA mostrando onde cada coleta é realizada em Rio das Ostras.
              </p>
            </div>
            <a
              href={balneabilidade?.url_mapa_pontos_inea || mapaPontosSrc}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5]"
            >
              Abrir Mapa Original <ExternalLink className="w-3 h-3 text-[#FF8244]" />
            </a>
          </div>

          <div className="flex justify-center bg-slate-50 dark:bg-black/25 rounded-lg p-2 sm:p-3 border border-[#E5E5E5] dark:border-[#233354]">
            <img
              src={mapaPontosSrc}
              alt="Mapa oficial do INEA com a localização dos 12 pontos de amostragem de balneabilidade em Rio das Ostras"
              className="max-h-[520px] w-auto max-w-full object-contain rounded-md"
              loading="lazy"
            />
          </div>

          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65 flex flex-wrap items-center justify-between gap-2">
            <span>
              Crédito oficial: {balneabilidade?.mapa_pontos_credito || 'INEA — Coordenadas Geográficas: SIRGAS 2000 · Fonte da Imagem: Google Earth'}
            </span>
            <span>Fonte: inea.rj.gov.br/rio-das-ostras/</span>
          </div>
        </div>
      )}
    </div>
  );
};
