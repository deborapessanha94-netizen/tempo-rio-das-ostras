import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Info, ShieldAlert, WifiOff } from 'lucide-react';
import type { HeatIndicesDataset } from '../services/heatIndex';
import {
  buildHeatStationBreakdownRows,
  HEAT_METHODOLOGY_SIMPLE_NOTE,
  type HeatStationBreakdownRow,
  type StationQcBadgeStatus,
} from '../services/heatStationTransparency';

interface HeatStationMethodBreakdownProps {
  heat: HeatIndicesDataset;
  nowMs?: number;
}

function qcBadgeClasses(status: StationQcBadgeStatus): string {
  switch (status) {
    case 'ok':
      return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
    case 'atencao':
      return 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
    case 'suspeita':
      return 'bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 border-orange-200 dark:border-orange-800';
    case 'divergente':
      return 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800';
    case 'offline':
      return 'bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700';
  }
}

function QcBadgeIcon({ status }: { status: StationQcBadgeStatus }) {
  const cls = 'w-3.5 h-3.5 shrink-0';
  switch (status) {
    case 'ok':
      return <CheckCircle2 className={cls} />;
    case 'offline':
      return <WifiOff className={cls} />;
    case 'divergente':
      return <ShieldAlert className={cls} />;
    default:
      return <AlertTriangle className={cls} />;
  }
}

function formatDiffTone(diff: number | null): string {
  if (diff === null) return 'text-slate-400 dark:text-slate-500';
  if (Math.abs(diff) <= 1.0) return 'text-emerald-700 dark:text-emerald-300';
  if (Math.abs(diff) <= 2.5) return 'text-amber-700 dark:text-amber-300';
  return 'text-orange-700 dark:text-orange-300';
}

const StationMobileCard: React.FC<{ row: HeatStationBreakdownRow }> = ({ row }) => {
  return (
    <div
      className={`rounded-xl p-3.5 border space-y-3 ${
        row.comandaPicoOficial
          ? 'bg-white dark:bg-[#0D1526] border-emerald-300 dark:border-emerald-700/80 ring-1 ring-emerald-200/70 dark:ring-emerald-900/50'
          : !row.aprovada
            ? 'bg-amber-50/35 dark:bg-[#0B1324] border-amber-300/80 dark:border-amber-800/60'
            : 'bg-white dark:bg-[#0D1526] border-[#E5E5E5] dark:border-[#233354]'
      }`}
    >
      {/* Topo do card: Estação + Selo QC */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-display text-sm font-bold text-[#14213D] dark:text-white leading-tight">
            {row.nome}{' '}
            <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-[#E5E5E5]/65">
              ({row.codigo})
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            <Clock className="w-3 h-3 shrink-0" />
            <span>{row.horarioLeituraBrt}</span>
            <span>·</span>
            <span className={row.isStale || row.isOffline ? 'text-amber-700 dark:text-amber-300 font-semibold' : ''}>
              {row.idadeLabel}
            </span>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-mono font-bold shrink-0 ${qcBadgeClasses(row.qcStatus)}`}
        >
          <QcBadgeIcon status={row.qcStatus} />
          {row.qcStatusLabel}
        </span>
      </div>

      {/* Faixa de status no pico oficial */}
      {row.comandaPicoOficial && (
        <div className="rounded-lg px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-medium text-emerald-800 dark:text-emerald-200">
          ● Estação aprovada que comanda o pico oficial de hoje da cidade.
        </div>
      )}
      {!row.aprovada && (
        <div className="rounded-lg px-2.5 py-1.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 leading-snug">
          <strong>Fora do pico oficial da cidade:</strong> valores brutos mantidos para transparência. {row.qcMotivo}
        </div>
      )}

      {/* Grade 2x2 de métricas com origem explícita */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg p-2.5 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-[10px] font-mono font-bold uppercase text-slate-500 dark:text-[#E5E5E5]/65">
            Temp. Máx. Hoje
          </div>
          <div className="mt-0.5 text-base font-mono font-extrabold text-[#14213D] dark:text-white tabular-nums">
            {row.tempMaxDisplay}
          </div>
          <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            {row.horaTempMaxBrt ? `às ${row.horaTempMaxBrt}` : 'horário sem dado'}
          </div>
          <div className="text-[9.5px] text-slate-400 dark:text-[#E5E5E5]/55 mt-0.5">
            medida pelo sensor
          </div>
        </div>

        <div className="rounded-lg p-2.5 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-[10px] font-mono font-bold uppercase text-slate-500 dark:text-[#E5E5E5]/65">
            Sensação da Estação
          </div>
          <div
            className={`mt-0.5 text-base font-mono font-extrabold tabular-nums ${
              row.feelsLikeWuDisplay === 'sem dado'
                ? 'text-slate-400 dark:text-slate-500 italic text-sm'
                : 'text-[#14213D] dark:text-white'
            }`}
          >
            {row.feelsLikeWuDisplay}
          </div>
          {row.feelsLikeWuAtualDisplay && (
            <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              agora: {row.feelsLikeWuAtualDisplay}
            </div>
          )}
          <div className="text-[9.5px] font-medium text-blue-700 dark:text-blue-300 mt-0.5 leading-tight">
            {row.feelsLikeWuOrigem}
          </div>
        </div>

        <div className="rounded-lg p-2.5 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-[10px] font-mono font-bold uppercase text-slate-500 dark:text-[#E5E5E5]/65">
            Índice de Calor (NOAA)
          </div>
          <div
            className={`mt-0.5 text-base font-mono font-extrabold tabular-nums ${
              row.icMaxDisplay === 'sem dado' ? 'text-slate-400 dark:text-slate-500 italic text-sm' : ''
            }`}
            style={row.icMaxDisplay !== 'sem dado' ? { color: row.corFaixaHex } : undefined}
          >
            {row.icMaxDisplay}
          </div>
          <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            {row.horaIcMaxBrt ? `pico às ${row.horaIcMaxBrt}` : 'horário sem dado'}
          </div>
          <div className="text-[9.5px] font-medium text-[#C2410C] dark:text-[#FFA06B] mt-0.5 leading-tight">
            {row.icOrigem}
          </div>
        </div>

        <div className="rounded-lg p-2.5 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-[10px] font-mono font-bold uppercase text-slate-500 dark:text-[#E5E5E5]/65">
            Sensação (Steadman)
          </div>
          <div
            className={`mt-0.5 text-base font-mono font-extrabold tabular-nums ${
              row.steadmanDisplay === 'sem dado'
                ? 'text-slate-400 dark:text-slate-500 italic text-sm'
                : 'text-[#FF8244]'
            }`}
          >
            {row.steadmanDisplay}
          </div>
          <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            {row.ventoAtualKmh !== null ? `vento ${row.ventoAtualKmh.toFixed(1).replace('.', ',')} km/h` : 'leitura atual'}
          </div>
          <div className="text-[9.5px] font-medium text-[#C2410C] dark:text-[#FFA06B] mt-0.5 leading-tight">
            {row.steadmanOrigem}
          </div>
        </div>
      </div>

      {/* Diferença entre método da estação e cálculo do site */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354] text-[11px]">
        <div>
          <span className="font-semibold text-slate-600 dark:text-[#E5E5E5]/80">Diferença (estação − site):</span>{' '}
          <span className={`font-mono font-bold tabular-nums ${formatDiffTone(row.diffWuMinusIcC)}`}>
            {row.diffDisplay}
          </span>
        </div>
        <span className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 text-right">
          {row.diffBasisLabel}
        </span>
      </div>
    </div>
  );
};

export const HeatStationMethodBreakdown: React.FC<HeatStationMethodBreakdownProps> = ({ heat, nowMs }) => {
  const summary = useMemo(() => buildHeatStationBreakdownRows(heat, nowMs), [heat, nowMs]);

  if (summary.rows.length === 0) {
    return null;
  }

  return (
    <div
      className="rounded-2xl bg-white dark:bg-[#0D1526] border border-[#E5E5E5] dark:border-[#233354] p-4 sm:p-5 space-y-4 shadow-sm"
      data-testid="heat-station-method-breakdown"
    >
      {/* Cabeçalho da seção */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
        <div>
          <h3 className="font-display text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
            Origem dos Valores por Estação — Coletado da Estação × Calculado pelo Site
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
            Comparação transparente entre o <strong>feels like</strong> pronto do Weather Underground e os cálculos feitos pelo portal (NOAA e Steadman).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono shrink-0">
          <span className="px-2 py-1 rounded-md bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/80">
            Atualizado: <strong className="text-[#14213D] dark:text-white">{summary.updatedBrt}</strong> ({summary.updatedAgeLabel})
          </span>
          <span className="px-2 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold">
            {summary.approvedCount}/{summary.totalCount} aprovadas
          </span>
        </div>
      </div>

      {/* Nota curta de metodologia em linguagem simples */}
      <div className="rounded-xl px-3.5 py-2.5 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-2.5 text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
        <Info className="w-4 h-4 text-[#FF8244] shrink-0 mt-0.5" />
        <p>{HEAT_METHODOLOGY_SIMPLE_NOTE}</p>
      </div>

      {/* Tabela completa no computador (lg+) */}
      <div className="hidden lg:block overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] text-[10.5px] font-mono uppercase tracking-wide text-slate-600 dark:text-[#E5E5E5]/75">
              <th className="py-2.5 px-3 font-bold">Estação &amp; Leitura (BRT)</th>
              <th className="py-2.5 px-3 font-bold">
                Temp. Máx. Hoje
                <span className="block text-[9.5px] font-normal normal-case text-slate-400">medida pelo sensor</span>
              </th>
              <th className="py-2.5 px-3 font-bold">
                Sensação da Estação
                <span className="block text-[9.5px] font-normal normal-case text-blue-700 dark:text-blue-300">
                  coletado da estação (WU)
                </span>
              </th>
              <th className="py-2.5 px-3 font-bold">
                Índice de Calor (NOAA)
                <span className="block text-[9.5px] font-normal normal-case text-[#C2410C] dark:text-[#FFA06B]">
                  calculado pelo site (NOAA)
                </span>
              </th>
              <th className="py-2.5 px-3 font-bold">
                Sensação (Steadman)
                <span className="block text-[9.5px] font-normal normal-case text-[#C2410C] dark:text-[#FFA06B]">
                  calculado pelo site (Steadman)
                </span>
              </th>
              <th className="py-2.5 px-3 font-bold">
                Diferença
                <span className="block text-[9.5px] font-normal normal-case text-slate-400">WU estação − NOAA site</span>
              </th>
              <th className="py-2.5 px-3 font-bold">Controle de Qualidade (QC)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
            {summary.rows.map((row) => (
              <tr
                key={row.codigo}
                className={
                  row.comandaPicoOficial
                    ? 'bg-emerald-50/35 dark:bg-emerald-950/15'
                    : !row.aprovada
                      ? 'bg-amber-50/30 dark:bg-amber-950/10'
                      : 'bg-white dark:bg-[#0D1526]'
                }
              >
                {/* Estação */}
                <td className="py-3 px-3 align-top">
                  <div className="font-display font-bold text-[#14213D] dark:text-white leading-snug">
                    {row.nome}
                  </div>
                  <div className="font-mono text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65">
                    {row.codigo}
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-slate-500 dark:text-[#E5E5E5]/60">
                    {row.horarioLeituraBrt}
                  </div>
                  <div
                    className={`font-mono text-[10px] ${
                      row.isStale || row.isOffline
                        ? 'text-amber-700 dark:text-amber-300 font-semibold'
                        : 'text-slate-400 dark:text-[#E5E5E5]/55'
                    }`}
                  >
                    {row.idadeLabel}
                  </div>
                </td>

                {/* Temp. Máx. Hoje */}
                <td className="py-3 px-3 align-top font-mono">
                  <div className="text-sm font-bold text-[#14213D] dark:text-white tabular-nums">
                    {row.tempMaxDisplay}
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65">
                    {row.horaTempMaxBrt ? `às ${row.horaTempMaxBrt}` : 'horário sem dado'}
                  </div>
                  {row.tempAtualC !== null && (
                    <div className="mt-1 text-[10px] text-slate-400 dark:text-[#E5E5E5]/55">
                      agora: {row.tempAtualC.toFixed(1).replace('.', ',')}°C
                      {row.urAtualPct !== null ? ` · ${Math.round(row.urAtualPct)}% UR` : ''}
                    </div>
                  )}
                </td>

                {/* Feels Like coletado da estação (WU) */}
                <td className="py-3 px-3 align-top font-mono">
                  <div
                    className={`text-sm font-bold tabular-nums ${
                      row.feelsLikeWuDisplay === 'sem dado'
                        ? 'text-slate-400 dark:text-slate-500 italic font-normal'
                        : 'text-[#14213D] dark:text-white'
                    }`}
                  >
                    {row.feelsLikeWuDisplay}
                  </div>
                  {row.feelsLikeWuAtualDisplay && (
                    <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65">
                      agora: {row.feelsLikeWuAtualDisplay}
                    </div>
                  )}
                  <div className="mt-1 font-sans text-[10px] text-blue-700 dark:text-blue-300">
                    coletado da estação (Weather Underground)
                  </div>
                </td>

                {/* Índice de Calor calculado pelo site (NOAA) */}
                <td className="py-3 px-3 align-top font-mono">
                  <div
                    className={`text-sm font-extrabold tabular-nums ${
                      row.icMaxDisplay === 'sem dado' ? 'text-slate-400 dark:text-slate-500 italic font-normal' : ''
                    }`}
                    style={row.icMaxDisplay !== 'sem dado' ? { color: row.corFaixaHex } : undefined}
                  >
                    {row.icMaxDisplay}
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65">
                    {row.horaIcMaxBrt ? `pico às ${row.horaIcMaxBrt}` : 'horário sem dado'}
                  </div>
                  {row.icAtualDisplay && (
                    <div className="text-[10px] text-slate-400 dark:text-[#E5E5E5]/55">
                      agora: {row.icAtualDisplay}
                    </div>
                  )}
                  <div className="mt-1 font-sans text-[10px] text-[#C2410C] dark:text-[#FFA06B]">
                    calculado pelo site (NOAA · sombra)
                  </div>
                </td>

                {/* Sensação Térmica calculada pelo site (Steadman) */}
                <td className="py-3 px-3 align-top font-mono">
                  <div
                    className={`text-sm font-bold tabular-nums ${
                      row.steadmanDisplay === 'sem dado'
                        ? 'text-slate-400 dark:text-slate-500 italic font-normal'
                        : 'text-[#FF8244]'
                    }`}
                  >
                    {row.steadmanDisplay}
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65">
                    {row.ventoAtualKmh !== null
                      ? `vento ${row.ventoAtualKmh.toFixed(1).replace('.', ',')} km/h`
                      : 'sem leitura de vento'}
                  </div>
                  <div className="mt-1 font-sans text-[10px] text-[#C2410C] dark:text-[#FFA06B]">
                    calculado pelo site (Steadman)
                  </div>
                </td>

                {/* Diferença WU - NOAA */}
                <td className="py-3 px-3 align-top font-mono">
                  <div className={`text-sm font-bold tabular-nums ${formatDiffTone(row.diffWuMinusIcC)}`}>
                    {row.diffDisplay}
                  </div>
                  <div className="mt-1 font-sans text-[10px] text-slate-500 dark:text-[#E5E5E5]/65 leading-snug">
                    {row.diffBasisLabel}
                  </div>
                </td>

                {/* Situação no QC */}
                <td className="py-3 px-3 align-top max-w-[270px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-mono font-bold ${qcBadgeClasses(row.qcStatus)}`}
                    >
                      <QcBadgeIcon status={row.qcStatus} />
                      {row.qcStatusLabel}
                    </span>
                    {row.comandaPicoOficial && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9.5px] font-mono font-bold">
                        Pico oficial
                      </span>
                    )}
                    {!row.aprovada && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-[9.5px] font-mono font-semibold">
                        Fora do pico oficial
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 leading-snug">
                    {row.qcMotivo}
                  </p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Cards otimizados para celular / tablet (< lg) */}
      <div className="lg:hidden space-y-3">
        {summary.rows.map((row) => (
          <StationMobileCard key={row.codigo} row={row} />
        ))}
      </div>
    </div>
  );
};
