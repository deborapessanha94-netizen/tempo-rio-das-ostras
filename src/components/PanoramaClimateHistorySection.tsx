import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Droplets, Gauge, Thermometer, Wind } from 'lucide-react';
import type { PanoramaClimateData, PanoramaSeriesPoint } from '../services/panoramaClimateMetrics';
import { classifyWindPlancon } from '../services/liveRainConsensus';

type ClimateChartTab = 'temp' | 'wind' | 'humidity' | 'pressure';

interface Props {
  data: PanoramaClimateData;
}

function fmtNum(v: number | null | undefined, dec = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  return v.toFixed(dec).replace('.', ',');
}

function formatMetaStamp(
  meta: { dateLabel: string; timeLabel?: string | null } | null,
  isHourly: boolean
): string {
  if (!meta) return '';
  if (isHourly && meta.timeLabel) return `às ${meta.timeLabel}`;
  return meta.timeLabel ? `${meta.dateLabel} · ${meta.timeLabel}` : meta.dateLabel;
}

export const PanoramaClimateHistorySection: React.FC<Props> = ({ data }) => {
  const [metric, setMetric] = useState<ClimateChartTab>('temp');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showTable, setShowTable] = useState<boolean>(false);

  const isHourly = data.granularity === 'hourly';
  const windClass = classifyWindPlancon(data.maxWind > 0 ? data.maxWind : null, data.maxGust > 0 ? data.maxGust : null);

  const chartModel = useMemo(() => {
    const pts = data.series || [];
    if (pts.length === 0) return null;

    const W = 820;
    const H = 240;
    const padL = 54;
    const padR = 20;
    const padT = 18;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const vals: number[] = [];
    for (const p of pts) {
      if (metric === 'temp') {
        if (p.tempMin !== null) vals.push(p.tempMin);
        if (p.tempAvg !== null) vals.push(p.tempAvg);
        if (p.tempMax !== null) vals.push(p.tempMax);
      } else if (metric === 'wind') {
        if (p.windAvg !== null) vals.push(p.windAvg);
        if (p.windMax !== null) vals.push(p.windMax);
        if (p.gustMax !== null) vals.push(p.gustMax);
      } else if (metric === 'humidity') {
        if (p.humidityMin !== null) vals.push(p.humidityMin);
        if (p.humidityAvg !== null) vals.push(p.humidityAvg);
        if (p.humidityMax !== null) vals.push(p.humidityMax);
      } else {
        if (p.pressureMin !== null) vals.push(p.pressureMin);
        if (p.pressureAvg !== null) vals.push(p.pressureAvg);
        if (p.pressureMax !== null) vals.push(p.pressureMax);
      }
    }
    if (vals.length === 0) return null;

    let minY = Math.min(...vals);
    let maxY = Math.max(...vals);
    if (metric === 'wind') {
      minY = 0;
      maxY = Math.max(20, Math.ceil((maxY * 1.12) / 5) * 5);
    } else if (metric === 'humidity') {
      minY = Math.max(0, Math.floor((minY - 5) / 5) * 5);
      maxY = Math.min(100, Math.ceil((maxY + 5) / 5) * 5);
      if (maxY - minY < 15) {
        minY = Math.max(0, minY - 10);
        maxY = Math.min(100, maxY + 10);
      }
    } else if (metric === 'pressure') {
      minY = Math.floor(minY - 1.5);
      maxY = Math.ceil(maxY + 1.5);
      if (maxY - minY < 6) {
        minY -= 2;
        maxY += 2;
      }
    } else {
      minY = Math.floor(minY - 1.5);
      maxY = Math.ceil(maxY + 1.5);
      if (maxY - minY < 6) {
        minY -= 2;
        maxY += 2;
      }
    }

    const xAt = (i: number) =>
      pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW;
    const yAt = (v: number) => padT + plotH - ((v - minY) / Math.max(0.1, maxY - minY)) * plotH;

    const buildLine = (getter: (p: PanoramaSeriesPoint) => number | null): string => {
      const segs: string[] = [];
      pts.forEach((p, i) => {
        const v = getter(p);
        if (v === null) return;
        segs.push(`${segs.length === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`);
      });
      return segs.join(' ');
    };

    const buildBand = (
      lowGetter: (p: PanoramaSeriesPoint) => number | null,
      highGetter: (p: PanoramaSeriesPoint) => number | null
    ): string => {
      const topPts: string[] = [];
      const botPts: string[] = [];
      pts.forEach((p, i) => {
        const lo = lowGetter(p);
        const hi = highGetter(p);
        if (lo === null || hi === null) return;
        const x = xAt(i).toFixed(1);
        topPts.push(`${x},${yAt(hi).toFixed(1)}`);
        botPts.unshift(`${x},${yAt(lo).toFixed(1)}`);
      });
      if (topPts.length < 2) return '';
      return `M${topPts.join(' L')} L${botPts.join(' L')} Z`;
    };

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const val = minY + (maxY - minY) * f;
      return { val, y: yAt(val) };
    });

    const xLabelStep = pts.length <= 12 ? 1 : pts.length <= 24 ? 2 : Math.ceil(pts.length / 10);

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      minY,
      maxY,
      pts,
      xAt,
      yAt,
      yTicks,
      xLabelStep,
      buildLine,
      buildBand,
    };
  }, [data.series, metric]);

  const activePoint =
    hoverIdx !== null && chartModel && chartModel.pts[hoverIdx]
      ? chartModel.pts[hoverIdx]
      : null;

  const tabs: Array<{ id: ClimateChartTab; label: string; icon: React.ReactNode }> = [
    { id: 'temp', label: 'Temperatura (°C)', icon: <Thermometer className="w-3.5 h-3.5" /> },
    { id: 'wind', label: 'Vento + Rajadas', icon: <Wind className="w-3.5 h-3.5" /> },
    { id: 'humidity', label: 'Umidade (%)', icon: <Droplets className="w-3.5 h-3.5" /> },
    { id: 'pressure', label: 'Pressão (hPa)', icon: <Gauge className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      {/* 4 CARDS ATMOSFÉRICOS DO PERÍODO: TEMPERATURA, UMIDADE, PRESSÃO E VENTO + RAJADAS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Temperatura */}
        <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 flex items-center gap-1.5">
              <Thermometer className="w-3.5 h-3.5 text-[#FF8244]" />
              <span>Temperatura (Mín · Máx)</span>
            </div>
            <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#14213D] dark:text-white mt-2 tabular-nums">
              {data.minTemp !== null && data.maxTemp !== null
                ? `${fmtNum(data.minTemp)}° a ${fmtNum(data.maxTemp)}°C`
                : '--'}
            </div>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-0.5">
            <div>
              Média do período:{' '}
              <span className="font-mono font-semibold text-[#14213D] dark:text-white">
                {data.avgTemp !== null ? `${fmtNum(data.avgTemp)}°C` : '--'}
              </span>
            </div>
            {data.minTempMeta && data.maxTempMeta && (
              <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
                Mín {formatMetaStamp(data.minTempMeta, isHourly)} · Máx {formatMetaStamp(data.maxTempMeta, isHourly)}
              </div>
            )}
          </div>
        </div>

        {/* Card 2: Umidade Relativa */}
        <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 flex items-center gap-1.5">
              <Droplets className="w-3.5 h-3.5 text-sky-500" />
              <span>Umidade Relativa (Mín · Máx)</span>
            </div>
            <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#14213D] dark:text-white mt-2 tabular-nums">
              {data.minHumidity !== null && data.maxHumidity !== null
                ? `${Math.round(data.minHumidity)}% a ${Math.round(data.maxHumidity)}%`
                : '--'}
            </div>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-0.5">
            <div>
              Média do período:{' '}
              <span className="font-mono font-semibold text-[#14213D] dark:text-white">
                {data.avgHumidity !== null ? `${Math.round(data.avgHumidity)}%` : '--'}
              </span>
            </div>
            {data.minHumidityMeta && (
              <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
                Mais seco: {Math.round(data.minHumidityMeta.value)}% ({formatMetaStamp(data.minHumidityMeta, isHourly)})
              </div>
            )}
          </div>
        </div>

        {/* Card 3: Pressão Atmosférica */}
        <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
              <span>Pressão Atmosférica</span>
            </div>
            <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#14213D] dark:text-white mt-2 tabular-nums">
              {data.avgPressure !== null ? `${fmtNum(data.avgPressure)} hPa` : '--'}
            </div>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-0.5">
            <div>
              Faixa:{' '}
              <span className="font-mono font-semibold text-[#14213D] dark:text-white">
                {data.minPressure !== null && data.maxPressure !== null
                  ? `${fmtNum(data.minPressure)}–${fmtNum(data.maxPressure)} hPa`
                  : '--'}
              </span>
            </div>
            {data.pressureDelta !== null && (
              <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
                Variação no período: Δ {fmtNum(data.pressureDelta)} hPa
              </div>
            )}
          </div>
        </div>

        {/* Card 4: Vento Sustentado + Rajadas */}
        <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 flex items-center gap-1.5">
              <Wind className="w-3.5 h-3.5 text-[#FF8244]" />
              <span>Vento Sustentado + Rajadas</span>
            </div>
            <div className="mt-2 space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">Sustentado máx:</span>
                <span className="font-mono text-lg font-bold text-[#14213D] dark:text-white tabular-nums">
                  {data.maxWind > 0 ? `${fmtNum(data.maxWind)} km/h` : '--'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">Rajada máx:</span>
                <span className="font-mono text-lg font-bold text-[#FF8244] tabular-nums">
                  {data.maxGust > 0 ? `${fmtNum(data.maxGust)} km/h` : '--'}
                </span>
              </div>
            </div>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-0.5">
            <div>
              Média sustentada:{' '}
              <span className="font-mono font-semibold text-[#14213D] dark:text-white">
                {data.avgWind !== null ? `${fmtNum(data.avgWind)} km/h` : '--'}
              </span>
              {data.predominantWindDir ? ` · Dir. ${data.predominantWindDir}` : ''}
            </div>
            <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
              {windClass.gustTitulo} ({windClass.riscoLabel})
            </div>
          </div>
        </div>
      </div>

      {/* PAINEL INTERATIVO DE HISTÓRICO (GRÁFICO + TABELA) */}
      <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[#14213D] dark:text-white">
              Histórico Atmosférico — {data.labelPeriodo}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
              {isHourly
                ? `Evolução horária observada na rede (${data.series.length} horas em BRT)`
                : `Evolução diária consolidada na rede (${data.series.length} dias em BRT)`}{' '}
              · Passe o mouse ou toque em um ponto para ler os valores exatos.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map((t) => {
              const active = metric === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setMetric(t.id);
                    setHoverIdx(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                    active
                      ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244]'
                      : 'bg-white dark:bg-[#14213D] text-slate-700 dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* LEGENDA + LEITURA DO PONTO SELECIONADO */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-[#E5E5E5]/80">
            {metric === 'wind' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[#FF8244] inline-block" />
                  Rajada máx (km/h)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-sky-500 inline-block" />
                  Vento sustentado máx (km/h)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 border-t border-dashed border-slate-400 inline-block" />
                  Vento médio (km/h)
                </span>
              </>
            ) : metric === 'temp' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-[#FF8244] inline-block" />
                  {isHourly ? 'Temperatura horária (°C)' : 'Temperatura média (°C)'}
                </span>
                {!isHourly && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 rounded-xs bg-[#FF8244]/20 border border-[#FF8244]/40 inline-block" />
                    Faixa Mín–Máx diária
                  </span>
                )}
              </>
            ) : metric === 'humidity' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-sky-500 inline-block" />
                  {isHourly ? 'Umidade horária (%)' : 'Umidade média (%)'}
                </span>
                {!isHourly && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 rounded-xs bg-sky-500/20 border border-sky-500/40 inline-block" />
                    Faixa Mín–Máx diária
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-indigo-500 inline-block" />
                  {isHourly ? 'Pressão horária (hPa)' : 'Pressão média (hPa)'}
                </span>
                {!isHourly && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 rounded-xs bg-indigo-500/20 border border-indigo-500/40 inline-block" />
                    Faixa Mín–Máx diária
                  </span>
                )}
              </>
            )}
          </div>

          <div className="font-mono text-[#14213D] dark:text-white font-semibold">
            {activePoint ? (
              metric === 'wind' ? (
                <span>
                  {activePoint.fullLabel}: Vento {fmtNum(activePoint.windMax)} km/h (méd {fmtNum(activePoint.windAvg)}) · Rajada{' '}
                  <span className="text-[#FF8244]">{fmtNum(activePoint.gustMax)} km/h</span>
                  {activePoint.windDir ? ` · ${activePoint.windDir}` : ''}
                </span>
              ) : metric === 'temp' ? (
                <span>
                  {activePoint.fullLabel}:{' '}
                  {isHourly
                    ? `${fmtNum(activePoint.tempAvg)}°C`
                    : `${fmtNum(activePoint.tempMin)}° a ${fmtNum(activePoint.tempMax)}°C (méd ${fmtNum(activePoint.tempAvg)}°C)`}
                </span>
              ) : metric === 'humidity' ? (
                <span>
                  {activePoint.fullLabel}:{' '}
                  {isHourly
                    ? `${fmtNum(activePoint.humidityAvg, 0)}%`
                    : `${fmtNum(activePoint.humidityMin, 0)}% a ${fmtNum(activePoint.humidityMax, 0)}% (méd ${fmtNum(activePoint.humidityAvg, 0)}%)`}
                </span>
              ) : (
                <span>
                  {activePoint.fullLabel}:{' '}
                  {isHourly
                    ? `${fmtNum(activePoint.pressureAvg)} hPa`
                    : `${fmtNum(activePoint.pressureMin)}–${fmtNum(activePoint.pressureMax)} hPa (méd ${fmtNum(activePoint.pressureAvg)} hPa)`}
                </span>
              )
            ) : (
              <span className="text-slate-400 font-normal">Selecione um ponto no gráfico</span>
            )}
          </div>
        </div>

        {/* GRÁFICO SVG RESPONSIVO */}
        {chartModel ? (
          <div className="w-full overflow-x-auto bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-2 sm:p-3">
            <svg
              viewBox={`0 0 ${chartModel.W} ${chartModel.H}`}
              className="w-full min-w-[540px] h-[220px] sm:h-[240px] select-none"
              role="img"
              aria-label={`Gráfico histórico de ${metric} em ${data.labelPeriodo}`}
            >
              {/* Linhas de grade Y */}
              {chartModel.yTicks.map((tk, i) => (
                <g key={i}>
                  <line
                    x1={chartModel.padL}
                    x2={chartModel.W - chartModel.padR}
                    y1={tk.y}
                    y2={tk.y}
                    stroke="currentColor"
                    strokeOpacity={0.1}
                    strokeDasharray="3 3"
                  />
                  <text
                    x={chartModel.padL - 8}
                    y={tk.y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    className="fill-slate-500 dark:fill-slate-400 font-mono"
                  >
                    {metric === 'pressure' ? tk.val.toFixed(0) : tk.val.toFixed(0)}
                  </text>
                </g>
              ))}

              {/* Linha de referência barométrica 1013.2 hPa */}
              {metric === 'pressure' && 1013.2 >= chartModel.minY && 1013.2 <= chartModel.maxY && (
                <g>
                  <line
                    x1={chartModel.padL}
                    x2={chartModel.W - chartModel.padR}
                    y1={chartModel.yAt(1013.2)}
                    y2={chartModel.yAt(1013.2)}
                    stroke="#FF8244"
                    strokeOpacity={0.45}
                    strokeDasharray="5 4"
                    strokeWidth={1.2}
                  />
                  <text
                    x={chartModel.W - chartModel.padR - 4}
                    y={chartModel.yAt(1013.2) - 4}
                    textAnchor="end"
                    fontSize="9.5"
                    fill="#FF8244"
                    className="font-mono"
                  >
                    1013 hPa (ref.)
                  </text>
                </g>
              )}

              {/* Séries conforme métrica selecionada */}
              {metric === 'temp' && (
                <>
                  {!isHourly && (
                    <path
                      d={chartModel.buildBand((p) => p.tempMin, (p) => p.tempMax)}
                      fill="#FF8244"
                      fillOpacity={0.18}
                    />
                  )}
                  {!isHourly && (
                    <path
                      d={chartModel.buildLine((p) => p.tempMax)}
                      fill="none"
                      stroke="#EA580C"
                      strokeWidth={1.6}
                      strokeOpacity={0.75}
                    />
                  )}
                  {!isHourly && (
                    <path
                      d={chartModel.buildLine((p) => p.tempMin)}
                      fill="none"
                      stroke="#0EA5E9"
                      strokeWidth={1.6}
                      strokeOpacity={0.75}
                    />
                  )}
                  <path
                    d={chartModel.buildLine((p) => p.tempAvg)}
                    fill="none"
                    stroke="#FF8244"
                    strokeWidth={2.6}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </>
              )}

              {metric === 'wind' && (
                <>
                  <path
                    d={chartModel.buildBand((p) => p.windMax, (p) => p.gustMax)}
                    fill="#FF8244"
                    fillOpacity={0.12}
                  />
                  <path
                    d={chartModel.buildLine((p) => p.windAvg)}
                    fill="none"
                    stroke="#94A3B8"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                  <path
                    d={chartModel.buildLine((p) => p.windMax)}
                    fill="none"
                    stroke="#0EA5E9"
                    strokeWidth={2.4}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <path
                    d={chartModel.buildLine((p) => p.gustMax)}
                    fill="none"
                    stroke="#FF8244"
                    strokeWidth={2.6}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </>
              )}

              {metric === 'humidity' && (
                <>
                  {!isHourly && (
                    <path
                      d={chartModel.buildBand((p) => p.humidityMin, (p) => p.humidityMax)}
                      fill="#0EA5E9"
                      fillOpacity={0.16}
                    />
                  )}
                  <path
                    d={chartModel.buildLine((p) => p.humidityAvg)}
                    fill="none"
                    stroke="#0EA5E9"
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </>
              )}

              {metric === 'pressure' && (
                <>
                  {!isHourly && (
                    <path
                      d={chartModel.buildBand((p) => p.pressureMin, (p) => p.pressureMax)}
                      fill="#6366F1"
                      fillOpacity={0.16}
                    />
                  )}
                  <path
                    d={chartModel.buildLine((p) => p.pressureAvg)}
                    fill="none"
                    stroke="#6366F1"
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </>
              )}

              {/* Linha vertical de foco + pontos interativos */}
              {hoverIdx !== null && chartModel.pts[hoverIdx] && (
                <line
                  x1={chartModel.xAt(hoverIdx)}
                  x2={chartModel.xAt(hoverIdx)}
                  y1={chartModel.padT}
                  y2={chartModel.H - chartModel.padB}
                  stroke="#FF8244"
                  strokeOpacity={0.5}
                  strokeWidth={1.2}
                />
              )}

              {chartModel.pts.map((p, i) => {
                const x = chartModel.xAt(i);
                const mainVal =
                  metric === 'temp'
                    ? p.tempAvg
                    : metric === 'wind'
                      ? p.gustMax
                      : metric === 'humidity'
                        ? p.humidityAvg
                        : p.pressureAvg;
                const secondaryVal = metric === 'wind' ? p.windMax : null;
                const isHovered = hoverIdx === i;
                const showLabel = i % chartModel.xLabelStep === 0 || i === chartModel.pts.length - 1;
                const colW =
                  chartModel.pts.length > 1
                    ? chartModel.plotW / (chartModel.pts.length - 1)
                    : chartModel.plotW;

                return (
                  <g key={p.key}>
                    {showLabel && (
                      <text
                        x={x}
                        y={chartModel.H - 10}
                        textAnchor="middle"
                        fontSize="10"
                        className="fill-slate-500 dark:fill-slate-400 font-mono"
                      >
                        {p.label}
                      </text>
                    )}
                    {secondaryVal !== null && (
                      <circle
                        cx={x}
                        cy={chartModel.yAt(secondaryVal)}
                        r={isHovered ? 4.5 : 2.6}
                        fill="#0EA5E9"
                      />
                    )}
                    {mainVal !== null && (
                      <circle
                        cx={x}
                        cy={chartModel.yAt(mainVal)}
                        r={isHovered ? 5 : 3}
                        fill={
                          metric === 'humidity'
                            ? '#0EA5E9'
                            : metric === 'pressure'
                              ? '#6366F1'
                              : '#FF8244'
                        }
                      />
                    )}
                    <rect
                      x={x - colW / 2}
                      y={chartModel.padT}
                      width={Math.max(12, colW)}
                      height={chartModel.plotH}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoverIdx(i)}
                      onClick={() => setHoverIdx(i)}
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        ) : (
          <div className="p-4 text-xs text-slate-500 dark:text-[#E5E5E5]/70 bg-white dark:bg-[#14213D] rounded-lg border border-[#E5E5E5] dark:border-[#233354]">
            Sem leituras atmosféricas suficientes para o período selecionado.
          </div>
        )}

        {/* TABELA HISTÓRICA COMPLETA (EXPANSÍVEL) */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowTable((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14213D] dark:text-[#FF8244] hover:underline cursor-pointer"
          >
            {showTable ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>
              {showTable
                ? `Ocultar tabela ${isHourly ? 'horária' : 'diária'} completa`
                : `Ver tabela ${isHourly ? 'horária' : 'diária'} completa (${data.series.length} ${isHourly ? 'horas' : 'dias'})`}
            </span>
          </button>

          {showTable && (
            <div className="mt-3 overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/70 border-b border-[#E5E5E5] dark:border-[#233354]">
                    <th className="py-2.5 px-3">{isHourly ? 'Hora (BRT)' : 'Data'}</th>
                    <th className="py-2.5 px-3">{isHourly ? 'Temp. (°C)' : 'Temp. Mín / Máx'}</th>
                    <th className="py-2.5 px-3">{isHourly ? 'Umidade' : 'Umidade (Mín–Máx)'}</th>
                    <th className="py-2.5 px-3">{isHourly ? 'Pressão (hPa)' : 'Pressão (Mín–Máx)'}</th>
                    <th className="py-2.5 px-3">Vento Sustentado (Méd / Máx)</th>
                    <th className="py-2.5 px-3">Rajada Máx</th>
                    <th className="py-2.5 px-3">Dir.</th>
                    <th className="py-2.5 px-3 text-right">Chuva</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] font-mono tabular-nums">
                  {data.series.map((p) => (
                    <tr
                      key={p.key}
                      className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 text-[#14213D] dark:text-[#E5E5E5]"
                    >
                      <td className="py-2 px-3 font-semibold whitespace-nowrap">{isHourly ? p.horario || p.label : p.fullLabel}</td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {isHourly
                          ? `${fmtNum(p.tempAvg)}°C`
                          : `${fmtNum(p.tempMin)}° / ${fmtNum(p.tempMax)}°C`}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {isHourly
                          ? `${fmtNum(p.humidityAvg, 0)}%`
                          : `${fmtNum(p.humidityAvg, 0)}% (${fmtNum(p.humidityMin, 0)}–${fmtNum(p.humidityMax, 0)}%)`}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {isHourly
                          ? `${fmtNum(p.pressureAvg)} hPa`
                          : `${fmtNum(p.pressureAvg)} (${fmtNum(p.pressureMin)}–${fmtNum(p.pressureMax)})`}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap text-sky-700 dark:text-sky-300">
                        {fmtNum(p.windAvg)} / <strong>{fmtNum(p.windMax)} km/h</strong>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap font-semibold text-[#FF8244]">
                        {fmtNum(p.gustMax)} km/h
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">{p.windDir || '--'}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">{fmtNum(p.rainMm)} mm</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
