import React, { useMemo, useState } from 'react';
import {
  Thermometer,
  ArrowUp,
  ArrowDown,
  Clock,
  ExternalLink,
  Activity,
  Calendar,
  Droplets,
  Flame,
  Snowflake,
  TrendingUp,
} from 'lucide-react';
import type { EstacaoPluvio, StationTempCurvePoint } from '../services/siteData';

interface StationsTemperatureSectionProps {
  estacoes: EstacaoPluvio[];
  activeSub: string;
  freshnessText?: string;
  isDark?: boolean;
}

type SortKey = 'default' | 'max_desc' | 'min_asc' | 'sens_max_desc' | 'atual_desc' | 'amp_desc';

function fmtTemp(val?: number | null): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return `${Number(val).toFixed(1).replace('.', ',')}°C`;
}

function fmtTime(raw?: string | null): string {
  if (!raw) return '--:--';
  const s = String(raw).trim();
  if (!s || s === '--') return '--:--';
  return s;
}

function fmtLastReadClock(raw?: string | null): string {
  if (!raw) return 'Sem leitura';
  const s = String(raw).trim();
  const mIso = s.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
  if (mIso) return `${mIso[3]}/${mIso[2]} às ${mIso[4]}`;
  const mBr = s.match(/(\d{2}\/\d{2})(?:\/\d{4})?\s+(\d{2}:\d{2})/);
  if (mBr) return `${mBr[1]} às ${mBr[2]}`;
  return s;
}

function StationTempSparkline({
  points,
  minVal,
  maxVal,
  isDark,
}: {
  points: StationTempCurvePoint[];
  minVal?: number | null;
  maxVal?: number | null;
  isDark?: boolean;
}) {
  if (!points || points.length < 2) return null;

  const w = 300;
  const h = 72;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 18;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const vals = points.map((p) => p.temp);
  const lo = Math.min(...vals, ...(minVal != null ? [minVal] : [])) - 0.6;
  const hi = Math.max(...vals, ...(maxVal != null ? [maxVal] : [])) + 0.6;
  const span = Math.max(1.5, hi - lo);

  const coords = points.map((p, idx) => {
    const x = padL + (idx / Math.max(1, points.length - 1)) * innerW;
    const y = padT + (1 - (p.temp - lo) / span) * innerH;
    return { x, y, ...p };
  });

  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 1; i < coords.length; i++) {
    if (coords[i].temp < coords[minIdx].temp) minIdx = i;
    if (coords[i].temp > coords[maxIdx].temp) maxIdx = i;
  }

  const gradId = `tempGrad-${points[0].hora}-${points.length}-${Math.round(lo * 10)}`;
  const axisColor = isDark ? 'rgba(229,229,229,0.5)' : '#64748b';
  const gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(20,33,61,0.07)';

  const firstLbl = coords[0].hora.slice(0, 5);
  const midLbl = coords[Math.floor(coords.length / 2)].hora.slice(0, 5);
  const lastLbl = coords[coords.length - 1].hora.slice(0, 5);

  return (
    <div className="pt-1">
      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 mb-1">
        <span>Curva horária de temperatura hoje</span>
        <span>{points.length}h registradas</span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[72px] overflow-visible" role="img" aria-label="Evolução da temperatura hoje">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FF8244" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        <line x1={padL} y1={padT + innerH} x2={w - padR} y2={padT + innerH} stroke={gridColor} strokeWidth="1" />
        <line x1={padL} y1={padT + innerH / 2} x2={w - padR} y2={padT + innerH / 2} stroke={gridColor} strokeDasharray="3 3" strokeWidth="1" />
        <path d={areaD} fill={`url(#${gradId})`} />
        <path d={lineD} fill="none" stroke="#FF8244" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

        {/* Ponto Mínimo */}
        <circle cx={coords[minIdx].x} cy={coords[minIdx].y} r="3.5" fill="#0284C7" stroke={isDark ? '#0B1324' : '#FFFFFF'} strokeWidth="1.5" />
        {/* Ponto Máximo */}
        <circle cx={coords[maxIdx].x} cy={coords[maxIdx].y} r="3.5" fill="#EA580C" stroke={isDark ? '#0B1324' : '#FFFFFF'} strokeWidth="1.5" />

        <text x={padL} y={h - 3} fontSize="9" fontFamily="monospace" fill={axisColor}>
          {firstLbl}
        </text>
        <text x={w / 2} y={h - 3} textAnchor="middle" fontSize="9" fontFamily="monospace" fill={axisColor}>
          {midLbl}
        </text>
        <text x={w - padR} y={h - 3} textAnchor="end" fontSize="9" fontFamily="monospace" fill={axisColor}>
          {lastLbl}
        </text>
      </svg>
    </div>
  );
}

export const StationsTemperatureSection: React.FC<StationsTemperatureSectionProps> = ({
  estacoes,
  activeSub,
  freshnessText,
  isDark = false,
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('max_desc');
  const [selected7dStation, setSelected7dStation] = useState<string>('ALL');

  const showSub = (id: string) => activeSub === 'all' || activeSub === id;

  // Apenas estações meteorológicas com sensor térmico (rede PWS)
  const thermalStations = useMemo(() => {
    const pws = (estacoes || []).filter((st) => st.categoria === 'pws');
    return pws.map((st) => {
      const tMax = st.temp_max_hoje != null && Number.isFinite(Number(st.temp_max_hoje)) ? Number(st.temp_max_hoje) : null;
      const tMin = st.temp_min_hoje != null && Number.isFinite(Number(st.temp_min_hoje)) ? Number(st.temp_min_hoje) : null;
      const tNow = st.temp_atual != null && Number.isFinite(Number(st.temp_atual)) ? Number(st.temp_atual) : null;
      const sMax =
        st.sensacao_max_hoje != null && Number.isFinite(Number(st.sensacao_max_hoje))
          ? Number(st.sensacao_max_hoje)
          : st.ic_max_hoje != null && Number.isFinite(Number(st.ic_max_hoje))
            ? Number(st.ic_max_hoje)
            : null;
      const sMaxHora = st.sensacao_max_hoje != null ? st.hora_sensacao_max_hoje : st.hora_ic_max_hoje;
      const sMin =
        st.sensacao_min_hoje != null && Number.isFinite(Number(st.sensacao_min_hoje))
          ? Number(st.sensacao_min_hoje)
          : null;
      const sMinHora = st.hora_sensacao_min_hoje;
      const amplitude = tMax !== null && tMin !== null ? Math.round((tMax - tMin) * 10) / 10 : null;
      return {
        ...st,
        _tMax: tMax,
        _tMin: tMin,
        _tNow: tNow,
        _sMax: sMax,
        _sMaxHora: sMaxHora,
        _sMin: sMin,
        _sMinHora: sMinHora,
        _amp: amplitude,
      };
    });
  }, [estacoes]);

  const sortedStations = useMemo(() => {
    const arr = [...thermalStations];
    const numDesc = (a: number | null, b: number | null) => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return b - a;
    };
    const numAsc = (a: number | null, b: number | null) => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return a - b;
    };

    arr.sort((a, b) => {
      const aHas = a._tMax !== null || a._tMin !== null || a._tNow !== null ? 1 : 0;
      const bHas = b._tMax !== null || b._tMin !== null || b._tNow !== null ? 1 : 0;
      if (aHas !== bHas) return bHas - aHas;

      if (sortKey === 'max_desc') return numDesc(a._tMax, b._tMax) || numDesc(a._tNow, b._tNow);
      if (sortKey === 'min_asc') return numAsc(a._tMin, b._tMin) || numAsc(a._tNow, b._tNow);
      if (sortKey === 'sens_max_desc') return numDesc(a._sMax, b._sMax) || numDesc(a._tMax, b._tMax);
      if (sortKey === 'atual_desc') return numDesc(a._tNow, b._tNow) || numDesc(a._tMax, b._tMax);
      if (sortKey === 'amp_desc') return numDesc(a._amp, b._amp) || numDesc(a._tMax, b._tMax);
      return Number(Boolean(b.online)) - Number(Boolean(a.online));
    });
    return arr;
  }, [thermalStations, sortKey]);

  // KPIs consolidados da rede hoje (Temperatura + Sensação)
  const networkSummary = useMemo(() => {
    let highest: { val: number; hora: string; estacao: string; codigo: string; bairro: string } | null = null;
    let lowest: { val: number; hora: string; estacao: string; codigo: string; bairro: string } | null = null;
    let highestSens: { val: number; hora: string; estacao: string; codigo: string; bairro: string } | null = null;
    let lowestSens: { val: number; hora: string; estacao: string; codigo: string; bairro: string } | null = null;
    let biggestAmp: { val: number; estacao: string; min: number; max: number } | null = null;
    const nowVals: number[] = [];
    let onlineCount = 0;

    for (const st of thermalStations) {
      const label = st.nome_curto || st.nome;
      const bairro = st.bairro || '';
      if (st.online && st._tNow !== null) {
        onlineCount++;
        nowVals.push(st._tNow);
      }
      if (st._tMax !== null && (highest === null || st._tMax > highest.val)) {
        highest = {
          val: st._tMax,
          hora: fmtTime(st.hora_temp_max_hoje),
          estacao: label,
          codigo: st.codigo,
          bairro,
        };
      }
      if (st._tMin !== null && (lowest === null || st._tMin < lowest.val)) {
        lowest = {
          val: st._tMin,
          hora: fmtTime(st.hora_temp_min_hoje),
          estacao: label,
          codigo: st.codigo,
          bairro,
        };
      }
      if (st._sMax !== null && (highestSens === null || st._sMax > highestSens.val)) {
        highestSens = {
          val: st._sMax,
          hora: fmtTime(st._sMaxHora),
          estacao: label,
          codigo: st.codigo,
          bairro,
        };
      }
      if (st._sMin !== null && (lowestSens === null || st._sMin < lowestSens.val)) {
        lowestSens = {
          val: st._sMin,
          hora: fmtTime(st._sMinHora),
          estacao: label,
          codigo: st.codigo,
          bairro,
        };
      }
      if (st._amp !== null && st._tMin !== null && st._tMax !== null && (biggestAmp === null || st._amp > biggestAmp.val)) {
        biggestAmp = { val: st._amp, estacao: label, min: st._tMin, max: st._tMax };
      }
    }

    const avgNow =
      nowVals.length > 0 ? Math.round((nowVals.reduce((s, v) => s + v, 0) / nowVals.length) * 10) / 10 : null;
    const networkSpan =
      highest && lowest ? Math.round((highest.val - lowest.val) * 10) / 10 : null;

    return {
      highest,
      lowest,
      highestSens,
      lowestSens,
      biggestAmp,
      avgNow,
      networkSpan,
      onlineCount,
      totalThermal: thermalStations.length,
    };
  }, [thermalStations]);

  // Histórico dos últimos 7 dias consolidado por estação ou filtrado
  const sevenDayRows = useMemo(() => {
    const list: Array<{
      data_iso: string;
      data_br: string;
      codigo: string;
      estacao: string;
      temp_min: number;
      hora_min: string;
      temp_max: number;
      hora_max: string;
      sens_min: number | null;
      hora_sens_min: string;
      sens_max: number | null;
      hora_sens_max: string;
      amplitude: number;
    }> = [];

    for (const st of thermalStations) {
      if (selected7dStation !== 'ALL' && st.codigo !== selected7dStation) continue;
      const days = Array.isArray(st.temp_ultimos_7d) ? st.temp_ultimos_7d : [];
      for (const d of days) {
        if (d.temp_max == null || d.temp_min == null) continue;
        list.push({
          data_iso: d.data_iso,
          data_br: d.data_br || `${d.data_iso.slice(8, 10)}/${d.data_iso.slice(5, 7)}`,
          codigo: st.codigo,
          estacao: st.nome_curto || st.nome,
          temp_min: Number(d.temp_min),
          hora_min: fmtTime(d.hora_min),
          temp_max: Number(d.temp_max),
          hora_max: fmtTime(d.hora_max),
          sens_min: d.sensacao_min != null ? Number(d.sensacao_min) : null,
          hora_sens_min: fmtTime(d.hora_sens_min),
          sens_max: d.sensacao_max != null ? Number(d.sensacao_max) : null,
          hora_sens_max: fmtTime(d.hora_sens_max),
          amplitude: Math.round((Number(d.temp_max) - Number(d.temp_min)) * 10) / 10,
        });
      }
    }

    list.sort((a, b) => b.data_iso.localeCompare(a.data_iso) || b.temp_max - a.temp_max);
    return list;
  }, [thermalStations, selected7dStation]);

  return (
    <div className="min-w-0 space-y-6">
      {/* Cabeçalho & Extremos da Rede Hoje */}
      <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
              <Thermometer className="w-6 h-6 text-[#FF8244] shrink-0" />
              Temperaturas &amp; Sensação por Estação — Maiores, Menores &amp; Horários
            </h1>
            <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
              Extremos de temperatura e sensação térmica registrados hoje (00:00 até agora), últimas 24h e histórico de 7 dias em Rio das Ostras ·{' '}
              {freshnessText || 'Atualização contínua em tempo real'}
            </p>
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[#14213D] dark:text-white font-semibold">
              {networkSummary.onlineCount}/{networkSummary.totalThermal} estações térmicas online
            </span>
          </div>
        </div>

        {/* 6 KPIs de Destaque Hoje (Temperatura + Sensação + Amplitude + Média) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {/* Maior Temperatura Hoje */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-[#FFF4ED] to-white dark:from-[#2B1712] dark:to-[#0B1324] border border-[#FDBA74]/70 dark:border-[#FF8244]/40 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wide text-[#C2410C] dark:text-[#FFA06B] font-semibold">
              <span className="inline-flex items-center gap-1">
                <ArrowUp className="w-3.5 h-3.5" /> Maior Temp. Hoje
              </span>
              {networkSummary.highest && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FF8244]/15 text-[#9A3412] dark:text-[#FFAD85] text-[10px]">
                  <Clock className="w-3 h-3" /> {networkSummary.highest.hora}
                </span>
              )}
            </div>
            <div className="font-display text-3xl font-bold text-[#C2410C] dark:text-[#FF8244] tabular-nums">
              {fmtTemp(networkSummary.highest?.val)}
            </div>
            <div className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 font-medium truncate" title={networkSummary.highest?.estacao}>
              {networkSummary.highest ? `${networkSummary.highest.estacao} (${networkSummary.highest.codigo})` : 'Aguardando leitura'}
            </div>
          </div>

          {/* Menor Temperatura Hoje */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-[#F0F9FF] to-white dark:from-[#0C223B] dark:to-[#0B1324] border border-[#7DD3FC]/70 dark:border-[#38BDF8]/35 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wide text-[#0369A1] dark:text-[#38BDF8] font-semibold">
              <span className="inline-flex items-center gap-1">
                <ArrowDown className="w-3.5 h-3.5" /> Menor Temp. Hoje
              </span>
              {networkSummary.lowest && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 text-[#0369A1] dark:text-[#7DD3FC] text-[10px]">
                  <Clock className="w-3 h-3" /> {networkSummary.lowest.hora}
                </span>
              )}
            </div>
            <div className="font-display text-3xl font-bold text-[#0369A1] dark:text-[#38BDF8] tabular-nums">
              {fmtTemp(networkSummary.lowest?.val)}
            </div>
            <div className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 font-medium truncate" title={networkSummary.lowest?.estacao}>
              {networkSummary.lowest ? `${networkSummary.lowest.estacao} (${networkSummary.lowest.codigo})` : 'Aguardando leitura'}
            </div>
          </div>

          {/* Maior Sensação Hoje */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-[#FEF2F2] to-white dark:from-[#2F1115] dark:to-[#0B1324] border border-[#FCA5A5]/80 dark:border-red-500/40 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wide text-[#B91C1C] dark:text-[#FCA5A5] font-semibold">
              <span className="inline-flex items-center gap-1">
                <Flame className="w-3.5 h-3.5" /> Maior Sensação Hoje
              </span>
              {networkSummary.highestSens && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 text-[#991B1B] dark:text-[#FCA5A5] text-[10px]">
                  <Clock className="w-3 h-3" /> {networkSummary.highestSens.hora}
                </span>
              )}
            </div>
            <div className="font-display text-3xl font-bold text-[#B91C1C] dark:text-[#F87171] tabular-nums">
              {fmtTemp(networkSummary.highestSens?.val)}
            </div>
            <div className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 font-medium truncate" title={networkSummary.highestSens?.estacao}>
              {networkSummary.highestSens ? `${networkSummary.highestSens.estacao} (${networkSummary.highestSens.codigo})` : 'Aguardando leitura'}
            </div>
          </div>

          {/* Menor Sensação Hoje */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-[#ECFEFF] to-white dark:from-[#0C2630] dark:to-[#0B1324] border border-[#67E8F9]/75 dark:border-cyan-500/35 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wide text-[#0E7490] dark:text-[#67E8F9] font-semibold">
              <span className="inline-flex items-center gap-1">
                <Snowflake className="w-3.5 h-3.5" /> Menor Sensação Hoje
              </span>
              {networkSummary.lowestSens && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 text-[#0E7490] dark:text-[#67E8F9] text-[10px]">
                  <Clock className="w-3 h-3" /> {networkSummary.lowestSens.hora}
                </span>
              )}
            </div>
            <div className="font-display text-3xl font-bold text-[#0E7490] dark:text-[#22D3EE] tabular-nums">
              {fmtTemp(networkSummary.lowestSens?.val)}
            </div>
            <div className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 font-medium truncate" title={networkSummary.lowestSens?.estacao}>
              {networkSummary.lowestSens ? `${networkSummary.lowestSens.estacao} (${networkSummary.lowestSens.codigo})` : 'Aguardando leitura'}
            </div>
          </div>

          {/* Amplitude Térmica Hoje */}
          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wide text-slate-600 dark:text-[#E5E5E5]/70 font-semibold">
              <span className="inline-flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5 text-[#FF8244]" /> Amplitude na Rede
              </span>
            </div>
            <div className="font-display text-3xl font-bold text-[#14213D] dark:text-white tabular-nums">
              {networkSummary.networkSpan !== null ? `${networkSummary.networkSpan.toFixed(1).replace('.', ',')}°C` : '—'}
            </div>
            <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/70 truncate">
              {networkSummary.biggestAmp
                ? `Maior variação: ${networkSummary.biggestAmp.estacao} (${networkSummary.biggestAmp.val.toFixed(1).replace('.', ',')}°C)`
                : 'Diferença entre máx. e mín. hoje'}
            </div>
          </div>

          {/* Média Atual Agora */}
          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wide text-slate-600 dark:text-[#E5E5E5]/70 font-semibold">
              <span className="inline-flex items-center gap-1">
                <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> Média Atual Agora
              </span>
            </div>
            <div className="font-display text-3xl font-bold text-[#14213D] dark:text-white tabular-nums">
              {fmtTemp(networkSummary.avgNow)}
            </div>
            <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/70">
              Média instantânea entre estações ativas
            </div>
          </div>
        </div>
      </section>

      {/* SEÇÃO 1: Cards individuais por estação */}
      {showSub('hoje') && (
        <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                <Thermometer className="w-5 h-5 text-[#FF8244]" />
                Extremos de Hoje por Estação (Temperatura &amp; Sensação)
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                Horários em tempo real no fuso de Brasília (BRT), extraídos dos pacotes de 5 minutos e leituras instantâneas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <span className="text-slate-500 dark:text-[#E5E5E5]/60 mr-1">Ordenar:</span>
              {(
                [
                  ['max_desc', 'Maior Máxima'],
                  ['sens_max_desc', 'Maior Sensação'],
                  ['min_asc', 'Menor Mínima'],
                  ['atual_desc', 'Mais Quente Agora'],
                  ['amp_desc', 'Maior Amplitude'],
                ] as Array<[SortKey, string]>
              ).map(([key, lbl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSortKey(key)}
                  className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                    sortKey === key
                      ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                      : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {sortedStations.map((st) => {
              const isNetworkMax = networkSummary.highest?.codigo === st.codigo && st._tMax !== null;
              const isNetworkMin = networkSummary.lowest?.codigo === st.codigo && st._tMin !== null;
              const isNetworkSensMax = networkSummary.highestSens?.codigo === st.codigo && st._sMax !== null;

              let markerPct: number | null = null;
              if (st._tNow !== null && st._tMin !== null && st._tMax !== null) {
                const diff = st._tMax - st._tMin;
                markerPct = diff > 0.05 ? Math.max(0, Math.min(100, ((st._tNow - st._tMin) / diff) * 100)) : 50;
              }

              return (
                <div
                  key={st.codigo}
                  className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between gap-3.5"
                >
                  {/* Cabeçalho da Estação */}
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-display text-[15px] font-bold text-[#14213D] dark:text-white leading-snug truncate" title={st.nome}>
                          {st.nome_curto || st.nome}
                        </h3>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="font-semibold text-[#14213D]/80 dark:text-[#E5E5E5]/85">{st.codigo}</span>
                          {st.bairro && <span>· {st.bairro}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold border ${
                            st.online
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                              : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${st.online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                          {st.online ? 'Online' : 'Offline'}
                        </span>
                        {st.url && (
                          <a
                            href={st.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir estação no Weather Underground"
                            className="p-1 rounded-md text-slate-400 hover:text-[#FF8244] transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Badges de Recorde na Rede Hoje */}
                    {(isNetworkMax || isNetworkMin || isNetworkSensMax) && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {isNetworkMax && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#FF8244]/15 text-[#C2410C] dark:text-[#FFAD85] border border-[#FF8244]/40">
                            <ArrowUp className="w-3 h-3" /> Maior máxima hoje
                          </span>
                        )}
                        {isNetworkSensMax && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-red-500/15 text-[#B91C1C] dark:text-[#FCA5A5] border border-red-500/35">
                            <Flame className="w-3 h-3" /> Maior sensação hoje
                          </span>
                        )}
                        {isNetworkMin && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-sky-500/15 text-[#0369A1] dark:text-[#7DD3FC] border border-sky-500/35">
                            <Snowflake className="w-3 h-3" /> Menor mínima hoje
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Temperatura Atual + Sensação + Umidade */}
                  <div className="px-3 py-2.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/60">
                        Temperatura Agora
                      </div>
                      <div className="font-display text-2xl font-bold text-[#14213D] dark:text-white tabular-nums leading-tight">
                        {st.online ? (st._tNow !== null ? fmtTemp(st._tNow) : 'Sem sensor') : 'Offline'}
                      </div>
                    </div>
                    <div className="text-right text-[11px] font-mono space-y-0.5">
                      {st.online && st.sensacao_atual != null && (
                        <div className="text-[#C2410C] dark:text-[#FFA06B] font-semibold">
                          Sensação: {fmtTemp(st.sensacao_atual)}
                        </div>
                      )}
                      {st.online && st.umidade_atual != null && (
                        <div className="text-slate-600 dark:text-[#E5E5E5]/75 inline-flex items-center justify-end gap-1">
                          <Droplets className="w-3 h-3 text-sky-500" /> UR {Math.round(Number(st.umidade_atual))}%
                        </div>
                      )}
                      <div className="text-[10px] text-slate-400 dark:text-[#E5E5E5]/55">
                        {fmtLastReadClock(st.ultima_leitura)}
                      </div>
                    </div>
                  </div>

                  {/* Blocos Lado a Lado: MENOR TEMP. HOJE e MAIOR TEMP. HOJE */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-lg bg-sky-50/90 dark:bg-[#0D2137] border border-sky-200/80 dark:border-sky-500/30 space-y-1">
                      <div className="text-[10px] font-mono uppercase font-bold text-[#0369A1] dark:text-[#7DD3FC] flex items-center gap-1">
                        <ArrowDown className="w-3 h-3" /> Menor Temp.
                      </div>
                      <div className="font-display text-xl font-bold text-[#0369A1] dark:text-[#38BDF8] tabular-nums leading-none">
                        {fmtTemp(st._tMin)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80 flex items-center gap-1 pt-0.5">
                        <Clock className="w-3 h-3 text-sky-600 dark:text-sky-400 shrink-0" />
                        <span>{st._tMin !== null ? `às ${fmtTime(st.hora_temp_min_hoje)}` : 'Sem registro'}</span>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-orange-50/90 dark:bg-[#2A1812] border border-orange-200/80 dark:border-[#FF8244]/35 space-y-1">
                      <div className="text-[10px] font-mono uppercase font-bold text-[#C2410C] dark:text-[#FFAD85] flex items-center gap-1">
                        <ArrowUp className="w-3 h-3" /> Maior Temp.
                      </div>
                      <div className="font-display text-xl font-bold text-[#C2410C] dark:text-[#FF8244] tabular-nums leading-none">
                        {fmtTemp(st._tMax)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80 flex items-center gap-1 pt-0.5">
                        <Clock className="w-3 h-3 text-[#EA580C] dark:text-[#FF8244] shrink-0" />
                        <span>{st._tMax !== null ? `às ${fmtTime(st.hora_temp_max_hoje)}` : 'Sem registro'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Blocos Lado a Lado: MENOR SENSAÇÃO HOJE e MAIOR SENSAÇÃO HOJE */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-lg bg-cyan-50/85 dark:bg-[#0B242D] border border-cyan-200/80 dark:border-cyan-500/30 space-y-1">
                      <div className="text-[10px] font-mono uppercase font-bold text-[#0E7490] dark:text-[#67E8F9] flex items-center gap-1">
                        <Snowflake className="w-3 h-3" /> Menor Sensação
                      </div>
                      <div className="font-display text-xl font-bold text-[#0E7490] dark:text-[#22D3EE] tabular-nums leading-none">
                        {fmtTemp(st._sMin)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80 flex items-center gap-1 pt-0.5">
                        <Clock className="w-3 h-3 text-cyan-600 dark:text-cyan-400 shrink-0" />
                        <span>{st._sMin !== null ? `às ${fmtTime(st._sMinHora)}` : 'Sem registro'}</span>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-red-50/85 dark:bg-[#2D1215] border border-red-200/80 dark:border-red-500/35 space-y-1">
                      <div className="text-[10px] font-mono uppercase font-bold text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-1">
                        <Flame className="w-3 h-3" /> Maior Sensação
                      </div>
                      <div className="font-display text-xl font-bold text-[#B91C1C] dark:text-[#F87171] tabular-nums leading-none">
                        {fmtTemp(st._sMax)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80 flex items-center gap-1 pt-0.5">
                        <Clock className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />
                        <span>{st._sMax !== null ? `às ${fmtTime(st._sMaxHora)}` : 'Sem registro'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Barra de Amplitude + Média */}
                  <div className="space-y-1.5">
                    {st._tMin !== null && st._tMax !== null && (
                      <div className="relative h-2 rounded-full bg-gradient-to-r from-[#0284C7] via-[#F59E0B] to-[#EA580C] overflow-visible">
                        {markerPct !== null && (
                          <span
                            style={{ left: `${markerPct}%` }}
                            title={`Atual: ${fmtTemp(st._tNow)}`}
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white dark:bg-[#14213D] border-2 border-[#14213D] dark:border-white shadow-sm"
                          />
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/70">
                      <span>
                        Amplitude:{' '}
                        <strong className="text-[#14213D] dark:text-white">
                          {st._amp !== null ? `${st._amp.toFixed(1).replace('.', ',')}°C` : '—'}
                        </strong>
                      </span>
                      <span>
                        Média hoje:{' '}
                        <strong className="text-[#14213D] dark:text-white">{fmtTemp(st.temp_media_hoje)}</strong>
                      </span>
                    </div>
                  </div>

                  {/* Extremos 24h (Temp e Sensação) */}
                  {(st.temp_min_24h != null || st.temp_max_24h != null || st.sensacao_max_24h != null) && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-[#14213D]/80 border border-[#E5E5E5] dark:border-[#233354] text-[10.5px] font-mono text-slate-600 dark:text-[#E5E5E5]/75 space-y-1">
                      {(st.temp_min_24h != null || st.temp_max_24h != null) && (
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold text-[#14213D] dark:text-white">Temp. 24h:</span>
                          <span>
                            Mín <strong className="text-[#0369A1] dark:text-[#38BDF8]">{fmtTemp(st.temp_min_24h)}</strong>
                            {st.hora_temp_min_24h ? ` (${st.hora_temp_min_24h})` : ''} · Máx{' '}
                            <strong className="text-[#C2410C] dark:text-[#FF8244]">{fmtTemp(st.temp_max_24h)}</strong>
                            {st.hora_temp_max_24h ? ` (${st.hora_temp_max_24h})` : ''}
                          </span>
                        </div>
                      )}
                      {(st.sensacao_min_24h != null || st.sensacao_max_24h != null) && (
                        <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5 border-t border-[#E5E5E5]/70 dark:border-[#233354]">
                          <span className="font-semibold text-[#14213D] dark:text-white">Sens. 24h:</span>
                          <span>
                            Mín <strong className="text-[#0E7490] dark:text-[#22D3EE]">{fmtTemp(st.sensacao_min_24h)}</strong>
                            {st.hora_sensacao_min_24h ? ` (${st.hora_sensacao_min_24h})` : ''} · Máx{' '}
                            <strong className="text-[#B91C1C] dark:text-[#F87171]">{fmtTemp(st.sensacao_max_24h)}</strong>
                            {st.hora_sensacao_max_24h ? ` (${st.hora_sensacao_max_24h})` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Curva horária de hoje */}
                  {Array.isArray(st.temp_curva_hoje) && st.temp_curva_hoje.length >= 2 && (
                    <StationTempSparkline
                      points={st.temp_curva_hoje}
                      minVal={st._tMin}
                      maxVal={st._tMax}
                      isDark={isDark}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/60 pt-1">
            Nota: as estações exclusivamente pluviométrica (<strong>Palmital · PCD 18789 CEMADEN</strong>) e fluviométrica (<strong>Rio Jundiá · INEA 2241036</strong>) não possuem termômetro instalado; os dados acima contemplam todas as 6 estações meteorológicas completas da rede municipal/entorno.
          </p>
        </section>
      )}

      {/* SEÇÃO 2: Tabela Comparativa */}
      {showSub('comparativo') && (
        <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#FF8244]" />
              Tabela Comparativa — Temperatura &amp; Sensação Térmica
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
              Comparação direta das temperaturas e sensações térmicas atuais, mínimas e máximas de hoje (com horário exato) em cada estação.
            </p>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] font-mono text-[10.5px] uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
                  <th className="py-2.5 px-3">Estação</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Agora (Sens.)</th>
                  <th className="py-2.5 px-3 text-right">Menor Temp.</th>
                  <th className="py-2.5 px-3 text-right">Maior Temp.</th>
                  <th className="py-2.5 px-3 text-right">Menor Sensação</th>
                  <th className="py-2.5 px-3 text-right">Maior Sensação</th>
                  <th className="py-2.5 px-3 text-right">Amplitude</th>
                  <th className="py-2.5 px-3 text-right">Média</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                {sortedStations.map((st) => (
                  <tr
                    key={st.codigo}
                    className="hover:bg-[#F7F8FA]/80 dark:hover:bg-[#0B1324]/60 transition-colors"
                  >
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-[#14213D] dark:text-white">{st.nome_curto || st.nome}</div>
                      <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                        {st.codigo} {st.bairro ? `· ${st.bairro}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold ${
                          st.online
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${st.online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                        {st.online ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-bold text-[#14213D] dark:text-white">{st.online ? fmtTemp(st._tNow) : '—'}</span>
                      {st.online && st.sensacao_atual != null && (
                        <span className="block text-[10px] text-[#C2410C] dark:text-[#FFA06B]">
                          Sens. {fmtTemp(st.sensacao_atual)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-bold text-[#0369A1] dark:text-[#38BDF8]">{fmtTemp(st._tMin)}</span>
                      {st._tMin !== null && (
                        <span className="block text-[10px] text-slate-500 dark:text-[#E5E5E5]/65">
                          às {fmtTime(st.hora_temp_min_hoje)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-bold text-[#C2410C] dark:text-[#FF8244]">{fmtTemp(st._tMax)}</span>
                      {st._tMax !== null && (
                        <span className="block text-[10px] text-slate-500 dark:text-[#E5E5E5]/65">
                          às {fmtTime(st.hora_temp_max_hoje)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-bold text-[#0E7490] dark:text-[#22D3EE]">{fmtTemp(st._sMin)}</span>
                      {st._sMin !== null && (
                        <span className="block text-[10px] text-slate-500 dark:text-[#E5E5E5]/65">
                          às {fmtTime(st._sMinHora)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-bold text-[#B91C1C] dark:text-[#F87171]">{fmtTemp(st._sMax)}</span>
                      {st._sMax !== null && (
                        <span className="block text-[10px] text-slate-500 dark:text-[#E5E5E5]/65">
                          às {fmtTime(st._sMaxHora)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#14213D] dark:text-white tabular-nums whitespace-nowrap">
                      {st._amp !== null ? `${st._amp.toFixed(1).replace('.', ',')}°C` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-[#E5E5E5]/85 tabular-nums whitespace-nowrap">
                      {fmtTemp(st.temp_media_hoje)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SEÇÃO 3: Últimos 7 Dias por Estação */}
      {showSub('historico-7d') && (
        <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                <Calendar className="w-5 h-5 text-[#FF8244]" />
                Histórico de 7 Dias — Temperatura &amp; Sensação por Estação
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                Registros diários com horário de ocorrência das mínimas e máximas de temperatura e sensação térmica em cada estação.
              </p>
            </div>
          </div>

          {/* Filtro por estação */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <button
              type="button"
              onClick={() => setSelected7dStation('ALL')}
              className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                selected7dStation === 'ALL'
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                  : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
              }`}
            >
              Todas as Estações
            </button>
            {thermalStations.map((st) => (
              <button
                key={st.codigo}
                type="button"
                onClick={() => setSelected7dStation(st.codigo)}
                className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                  selected7dStation === st.codigo
                    ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                    : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                }`}
              >
                {st.nome_curto || st.codigo}
              </button>
            ))}
          </div>

          {sevenDayRows.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] font-mono text-[10.5px] uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
                    <th className="py-2.5 px-3">Data</th>
                    <th className="py-2.5 px-3">Estação</th>
                    <th className="py-2.5 px-3 text-right">Menor Temp.</th>
                    <th className="py-2.5 px-3 text-right">Maior Temp.</th>
                    <th className="py-2.5 px-3 text-right">Menor Sensação</th>
                    <th className="py-2.5 px-3 text-right">Maior Sensação</th>
                    <th className="py-2.5 px-3 text-right">Amplitude</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                  {sevenDayRows.map((row) => (
                    <tr
                      key={`${row.data_iso}-${row.codigo}`}
                      className="hover:bg-[#F7F8FA]/80 dark:hover:bg-[#0B1324]/60 transition-colors"
                    >
                      <td className="py-2 px-3 font-mono font-semibold text-[#14213D] dark:text-white whitespace-nowrap">
                        {row.data_br}
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-medium text-[#14213D] dark:text-white">{row.estacao}</span>{' '}
                        <span className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">({row.codigo})</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="font-bold text-[#0369A1] dark:text-[#38BDF8]">{fmtTemp(row.temp_min)}</span>
                        <span className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65 ml-1.5">({row.hora_min})</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="font-bold text-[#C2410C] dark:text-[#FF8244]">{fmtTemp(row.temp_max)}</span>
                        <span className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65 ml-1.5">({row.hora_max})</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="font-bold text-[#0E7490] dark:text-[#22D3EE]">{fmtTemp(row.sens_min)}</span>
                        {row.sens_min !== null && (
                          <span className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65 ml-1.5">({row.hora_sens_min})</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="font-bold text-[#B91C1C] dark:text-[#F87171]">{fmtTemp(row.sens_max)}</span>
                        {row.sens_max !== null && (
                          <span className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65 ml-1.5">({row.hora_sens_max})</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-[#14213D] dark:text-white tabular-nums whitespace-nowrap">
                        {row.amplitude.toFixed(1).replace('.', ',')}°C
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-6 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-center text-xs text-slate-500 dark:text-[#E5E5E5]/70">
              Sem registros térmicos nos últimos 7 dias para o filtro selecionado.
            </div>
          )}
        </section>
      )}
    </div>
  );
};
