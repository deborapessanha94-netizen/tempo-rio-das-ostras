import React, { useMemo, useState } from 'react';
import {
  Wind,
  AlertTriangle,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Clock,
  MapPin,
  TrendingDown,
  TrendingUp,
  Minus,
  Flame,
  Droplets,
  ShieldCheck,
  Info,
} from 'lucide-react';
import type { IneaIqarDataset, InpeQueimadasDataset } from '../services/siteData';

interface IneaIqarSectionProps {
  iqar: IneaIqarDataset | null;
  inpeQueimadas?: InpeQueimadasDataset | null;
  windSpeedKmh?: number | null;
  windDirLabel?: string | null;
  windDirDeg?: number | null;
  humidityPct?: number | null;
  rainForecastMm?: number | null;
  nowMs?: number;
  defaultExpanded?: boolean;
}

function formatAgeLabel(medicaoUtc?: string | null, nowMs?: number): { label: string; hours: number | null } {
  if (!medicaoUtc) return { label: 'horário indisponível', hours: null };
  const ms = Date.parse(medicaoUtc);
  if (!Number.isFinite(ms)) return { label: 'horário indisponível', hours: null };
  const ref = nowMs || Date.now();
  const diffMin = Math.max(0, Math.round((ref - ms) / 60000));
  const hours = diffMin / 60;
  if (diffMin < 60) return { label: `há ${diffMin} min`, hours };
  if (hours < 24) return { label: `há ${Math.floor(hours)}h${String(diffMin % 60).padStart(2, '0')}m`, hours };
  const days = Math.floor(hours / 24);
  return { label: `há ${days} dia(s)`, hours };
}

function isSeaBreezeDir(dirLabel?: string | null, dirDeg?: number | null): boolean {
  if (typeof dirDeg === 'number' && Number.isFinite(dirDeg)) {
    // Em Rio das Ostras (costa voltada para E/SE/S), ventos de 45° (NE) a 205° (SSW) vêm do oceano
    return dirDeg >= 45 && dirDeg <= 205;
  }
  const s = (dirLabel || '').toUpperCase().trim();
  return ['NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S'].includes(s);
}

function badgeClassesForLevel(nivel?: string): string {
  switch (nivel) {
    case 'N1':
      return 'bg-emerald-600 text-white border-emerald-700';
    case 'N2':
      return 'bg-amber-300 text-slate-900 border-amber-400';
    case 'N3':
      return 'bg-orange-500 text-white border-orange-600';
    case 'N4':
      return 'bg-red-600 text-white border-red-700';
    case 'N5':
      return 'bg-fuchsia-900 text-white border-fuchsia-950';
    default:
      return 'bg-slate-500 text-white border-slate-600';
  }
}

export const IneaIqarSection: React.FC<IneaIqarSectionProps> = ({
  iqar,
  inpeQueimadas,
  windSpeedKmh,
  windDirLabel,
  windDirDeg,
  humidityPct,
  rainForecastMm,
  nowMs,
  defaultExpanded = false,
}) => {
  const principal = iqar?.estacao_principal ?? null;
  const ageInfo = useMemo(
    () => formatAgeLabel(principal?.medicao_utc, nowMs),
    [principal?.medicao_utc, nowMs]
  );

  const isStaleByClock = ageInfo.hours !== null && ageInfo.hours > 6;
  const isOffline = !iqar?.estacao_principal_online || principal?.status_estacao === 'fora_do_ar';
  const isOutdated = Boolean(iqar?.desatualizado || isOffline || isStaleByClock || iqar?.coleta_status?.atualizado_ok === false);
  const isDegraded = Boolean(principal && principal.iqar !== null && principal.iqar > 40);

  // Em classificação Boa e atualizada, mantém discreto (compacto) salvo se defaultExpanded ou degradado/desatualizado
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded || isDegraded || isOutdated);
  const [showScaleTable, setShowScaleTable] = useState<boolean>(false);

  // Cruzamento meteorológico e focos INPE (sem afirmar causa sem prova)
  const meteoCrossCheck = useMemo(() => {
    const seaWind = isSeaBreezeDir(windDirLabel, windDirDeg);
    const weakWind = typeof windSpeedKmh === 'number' && windSpeedKmh < 8;
    const dryAir = typeof humidityPct === 'number' && humidityPct <= 50;
    const hasRain = typeof rainForecastMm === 'number' && rainForecastMm >= 2;

    const focosRo = Number((inpeQueimadas as any)?.resumo?.focos_municipio_24h ?? (inpeQueimadas as any)?.focos_municipio_24h ?? 0);
    const focosEntorno = Number((inpeQueimadas as any)?.resumo?.focos_entorno_24h ?? (inpeQueimadas as any)?.focos_entorno_24h ?? 0);
    const totalFocos = Math.max(focosRo, 0) + Math.max(focosEntorno, 0);

    const factors: string[] = [];
    if (hasRain) {
      factors.push(`Chuva prevista (~${Number(rainForecastMm).toFixed(1)} mm) tende a lavar partículas e ajudar a manter o ar mais limpo.`);
    }
    if (seaWind && typeof windSpeedKmh === 'number' && windSpeedKmh >= 8) {
      factors.push(`Vento marítimo (${windDirLabel || 'litoral'}, ${windSpeedKmh.toFixed(0)} km/h) favorece a dispersão de poluentes na faixa costeira.`);
    } else if (weakWind && dryAir) {
      factors.push(`Ar mais seco (UR ${Math.round(humidityPct!)}%) com vento fraco (${windSpeedKmh!.toFixed(0)} km/h) tende a reduzir a dispersão e favorecer acúmulo local.`);
    } else if (dryAir) {
      factors.push(`Umidade mais baixa (${Math.round(humidityPct!)}%) pede atenção em dias de sol forte, quando o ozônio (O₃) tende a subir à tarde.`);
    } else if (weakWind) {
      factors.push(`Vento fraco (${windSpeedKmh!.toFixed(0)} km/h) diminui a renovação rápida do ar.`);
    } else {
      factors.push('Circulação atmosférica regular; chuva e vento do mar tendem a limpar o ar, enquanto tempo seco e parado tende a piorar o índice.');
    }

    let fireNote = 'Sem focos de queimadas ativos do INPE detectados nas últimas 24h no entorno imediato.';
    if (totalFocos > 0) {
      fireNote = !seaWind
        ? `O INPE detectou ${totalFocos} foco(s) de calor no entorno/município nas últimas 24h com vento continental/variável — há possibilidade de transporte eventual de fumaça, sem que isso confirme sozinho a causa do índice medido.`
        : `O INPE detectou ${totalFocos} foco(s) de calor no entorno nas últimas 24h, mas o vento do mar tende a afastar eventual fumaça da faixa costeira (fumaça é tratada apenas como possibilidade quando há foco e vento a favor).`;
    }

    return { factors, fireNote, totalFocos, seaWind };
  }, [inpeQueimadas, windSpeedKmh, windDirLabel, windDirDeg, humidityPct, rainForecastMm]);

  if (!iqar) return null;

  const vizinhasAtivas = (iqar.estacoes_vizinhas || []).filter((s) => s.papel === 'vizinha_conferencia');
  const vizinhasInativas = (iqar.estacoes_vizinhas || []).filter((s) => s.papel !== 'vizinha_conferencia');
  const validHistory = (principal?.historico_24h || []).filter((h) => h.iqar !== null);
  const maxHistIqar = Math.max(40, ...validHistory.map((h) => Number(h.iqar || 0)));

  const trend = principal?.tendencia_24h;
  const TrendIcon =
    trend?.direcao === 'melhora' ? TrendingDown : trend?.direcao === 'piora' ? TrendingUp : Minus;

  return (
    <section
      data-testid="inea-iqar-section"
      className={`rounded-xl border transition-colors p-4 sm:p-5 space-y-4 ${
        isDegraded
          ? 'bg-white dark:bg-[#14213D] border-amber-400 dark:border-amber-600/80 shadow-xs'
          : 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354]'
      }`}
    >
      {/* Cabeçalho principal */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase bg-sky-100/90 dark:bg-sky-950 text-sky-900 dark:text-sky-200 border border-sky-200 dark:border-sky-800">
              Camada de Saúde · Qualidade do Ar (INEA)
            </span>
            {principal && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border font-mono text-[11px] font-bold ${
                  isOffline
                    ? 'bg-slate-600 text-white border-slate-700'
                    : badgeClassesForLevel(principal.nivel)
                }`}
              >
                <Wind className="w-3 h-3 shrink-0" />
                {isOffline
                  ? `Fora do ar · Último IQAr ${principal.iqar ?? '--'} (${principal.classificacao})`
                  : `IQAr ${principal.iqar ?? '--'} · ${principal.classificacao} (${principal.nivel})`}
              </span>
            )}
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] font-semibold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700">
              <MapPin className="w-3 h-3 shrink-0 text-[#FF8244]" />
              {principal
                ? `Estação ${principal.nome} · ${principal.municipio} (${principal.distancia_rio_das_ostras_km.toFixed(1).replace('.', ',')} km)`
                : 'Referência regional (Macaé)'}
            </span>
            {isOutdated && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-amber-500/15 text-amber-900 dark:text-amber-300 border border-amber-500/40">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                {isOffline ? 'Estação fora do ar · Dado anterior' : 'Dado desatualizado'}
              </span>
            )}
          </div>

          <h3 className="font-display text-sm sm:text-base font-bold text-[#14213D] dark:text-white">
            Índice de Qualidade do Ar (IQAr) — Rede Oficial INEA (Referência Macaé)
          </h3>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-[#FF8244]" />
              Medição:{' '}
              <strong className="text-[#14213D] dark:text-white">
                {principal?.medicao_brt || 'Indisponível'}
              </strong>{' '}
              ({ageInfo.label})
            </span>
            {principal?.poluente_dominante && (
              <span>
                · Poluente dominante:{' '}
                <strong className="text-[#14213D] dark:text-white">
                  {principal.poluente_dominante} ({principal.poluente_dominante_periodo_media || '8h'})
                </strong>
              </span>
            )}
            {trend && trend.direcao !== 'indisponivel' && (
              <span className="inline-flex items-center gap-1">
                · <TrendIcon className="w-3 h-3 text-[#FF8244]" /> {trend.rotulo}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href={iqar.url_oficial}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors"
          >
            Portal SIGQAr (INEA) <ExternalLink className="w-3 h-3 text-[#FF8244]" />
          </a>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer"
          >
            <span>{expanded ? 'Recolher' : 'Detalhes, Poluentes & 24h'}</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Aviso explícito de representatividade (nunca apresenta Macaé como Rio das Ostras) */}
      <div className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2.5 flex items-start gap-2">
        <Info className="w-4 h-4 text-[#FF8244] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div>
            <strong className="text-[#14213D] dark:text-white">Orientação oficial do INEA ({principal?.classificacao || 'Indisponível'}):</strong>{' '}
            {principal?.orientacao_oficial || 'Aguardando leitura válida do sistema oficial do INEA.'}
          </div>
          {principal?.poluente_dominante && principal.poluente_dominante_explicacao && (
            <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
              <strong className="text-[#14213D] dark:text-white">
                Poluente dominante — {principal.poluente_dominante_nome || principal.poluente_dominante}:
              </strong>{' '}
              {principal.poluente_dominante_explicacao}
            </div>
          )}
          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
            {iqar.aviso_representatividade}
          </div>
        </div>
      </div>

      {/* Alerta explícito caso estação principal esteja fora do ar ou coleta tenha falhado */}
      {(isOffline || isOutdated) && (
        <div
          data-testid="inea-iqar-outdated-banner"
          className="text-xs text-amber-950 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/70 rounded-lg px-3 py-2.5 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong>Atenção à atualidade do dado:</strong>{' '}
            {iqar.aviso_estacao_principal ||
              iqar.coleta_status?.aviso ||
              `A última medição disponível da estação ${principal?.nome || ''} (${principal?.municipio || ''}) é de ${principal?.medicao_brt || 'horário indisponível'} (${ageInfo.label}) e não representa necessariamente o ar de agora.`}
          </div>
        </div>
      )}

      {/* Conteúdo detalhado */}
      {expanded && principal && (
        <div className="space-y-4 pt-1">
          {/* 1. Poluentes medidos na estação principal */}
          <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                Poluentes Medidos — {principal.nome} ({principal.municipio})
              </h4>
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                Escala oficial CONAMA nº 506/24 · {principal.medicao_brt} ({principal.medicao_utc?.slice(11, 16) || '--'} UTC)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(principal.poluentes || []).map((pol) => (
                <div
                  key={pol.codigo}
                  className={`p-3 rounded-lg border space-y-1 ${
                    pol.dominante
                      ? 'border-[#FF8244] bg-[#FF8244]/5 dark:bg-[#FF8244]/10'
                      : 'border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-xs font-bold text-[#14213D] dark:text-white">
                      {pol.nome}
                    </span>
                    {pol.dominante && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-[#FF8244] text-black">
                        Dominante
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 font-mono">
                    <span className="text-lg font-bold text-[#14213D] dark:text-white tabular-nums">
                      {pol.iqar_subindice !== null ? `IQAr ${pol.iqar_subindice}` : 'Sem dado'}
                    </span>
                    <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#E5E5E5]/80">
                      {pol.classificacao_subindice}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
                    {pol.concentracao_media_periodo !== null ? (
                      <>
                        Média {pol.periodo_media}:{' '}
                        <strong className="text-[#14213D] dark:text-white">
                          {pol.concentracao_media_periodo.toFixed(2).replace('.', ',')} {pol.unidade}
                        </strong>
                        {pol.concentracao_1h !== null && (
                          <span className="text-slate-500"> · 1h: {pol.concentracao_1h.toFixed(2).replace('.', ',')} {pol.unidade}</span>
                        )}
                      </>
                    ) : pol.concentracao_1h !== null ? (
                      <>
                        Leitura 1h:{' '}
                        <strong className="text-[#14213D] dark:text-white">
                          {pol.concentracao_1h.toFixed(2).replace('.', ',')} {pol.unidade}
                        </strong>{' '}
                        (ref. {pol.periodo_media})
                      </>
                    ) : (
                      <span>Sem leitura física recente · ref. {pol.periodo_media} ({pol.unidade})</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 2. Histórico real das últimas 24h (sem inventar série) */}
          {validHistory.length > 0 && (
            <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                  Histórico Horário Recente (Últimas {validHistory.length}h · {principal.nome})
                </h4>
                {trend && (
                  <span className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
                    {trend.rotulo}
                  </span>
                )}
              </div>
              <div className="flex items-end gap-1 h-20 pt-2">
                {validHistory.map((h) => {
                  const val = Number(h.iqar || 0);
                  const pct = Math.max(10, Math.min(100, Math.round((val / maxHistIqar) * 100)));
                  const barColor =
                    val <= 40 ? '#00a24d' : val <= 80 ? '#eab308' : val <= 120 ? '#f58220' : val <= 200 ? '#d71920' : '#8b005d';
                  return (
                    <div
                      key={h.medicao_utc}
                      title={`${h.medicao_brt}: IQAr ${val} (${h.poluente_dominante || '-'})`}
                      className="flex-1 flex flex-col items-center justify-end gap-0.5 h-full min-w-0"
                    >
                      <span className="text-[8.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 leading-none">
                        {val}
                      </span>
                      <div
                        className="w-full rounded-t"
                        style={{ height: `${pct}%`, backgroundColor: barColor, opacity: 0.88 }}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                <span>{validHistory[0]?.hora_brt} BRT</span>
                <span>{validHistory[Math.floor(validHistory.length / 2)]?.hora_brt} BRT</span>
                <span>{validHistory[validHistory.length - 1]?.hora_brt} BRT</span>
              </div>
            </div>
          )}

          {/* 3. Estações vizinhas em Macaé (conferência regional) */}
          <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                Estações Vizinhas de Conferência (Macaé · Rede Oficial INEA)
              </h4>
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                Distâncias medidas até o centro de Rio das Ostras
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {vizinhasAtivas.map((st) => {
                const mp10 = (st.poluentes || []).find((p) => p.codigo === 'MP10');
                return (
                  <div
                    key={st.station_id}
                    className="p-3 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display text-xs font-bold text-[#14213D] dark:text-white truncate">
                        {st.nome}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 dark:text-[#E5E5E5]/70 shrink-0">
                        {st.municipio} · {st.distancia_rio_das_ostras_km.toFixed(1).replace('.', ',')} km
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 font-mono">
                      <span className="text-sm font-bold text-[#14213D] dark:text-white">
                        {st.online ? `IQAr ${st.iqar} (${st.classificacao})` : 'Fora do ar'}
                      </span>
                      <span className="text-[10px] text-slate-600 dark:text-[#E5E5E5]/75">
                        {st.online && st.poluente_dominante ? `Dom.: ${st.poluente_dominante}` : 'Indisponível'}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                      Mede: {st.poluentes_medidos.join(', ')}
                      {mp10 && mp10.concentracao_media_periodo !== null && (
                        <> · MP₁₀ (24h): <strong>{mp10.concentracao_media_periodo.toFixed(1).replace('.', ',')} µg/m³</strong></>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {st.medicao_brt || 'Sem leitura recente'}
                    </div>
                  </div>
                );
              })}
            </div>
            {vizinhasInativas.length > 0 && (
              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 pt-1">
                Monitorada na divisa sul de Macaé:{' '}
                {vizinhasInativas.map((s) => `${s.nome} (${s.online ? `IQAr ${s.iqar}` : 'Indisponível / fora do ar no INEA'})`).join(' · ')}.
              </div>
            )}
          </div>

          {/* 4. Cruzamento com Tempo, Vento, Umidade, Chuva e Focos INPE */}
          <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-3.5 space-y-2">
            <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#14213D] dark:text-white flex items-center gap-1.5">
              <Droplets className="w-3.5 h-3.5 text-[#FF8244]" />
              Cruzamento com Tempo, Vento, Chuva e Queimadas (INPE)
            </h4>
            <ul className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 space-y-1 list-disc pl-4">
              {meteoCrossCheck.factors.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
              <li className="flex items-start gap-1.5 list-none -ml-4 pt-0.5">
                <Flame className="w-3.5 h-3.5 text-[#FF8244] shrink-0 mt-0.5" />
                <span>{meteoCrossCheck.fireNote}</span>
              </li>
            </ul>
          </div>

          {/* 5. Escala Oficial do INEA (CONAMA 506/24) */}
          <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-3.5 space-y-2">
            <button
              type="button"
              onClick={() => setShowScaleTable((v) => !v)}
              className="w-full flex items-center justify-between text-left cursor-pointer"
            >
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#14213D] dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#FF8244]" />
                Escala Oficial IQAr e Orientações de Saúde do INEA ({iqar.base_legal || 'CONAMA nº 506/2024'})
              </span>
              <span className="text-[11px] font-mono text-[#FF8244]">
                {showScaleTable ? 'Ocultar' : 'Ver 5 faixas'}
              </span>
            </button>
            {showScaleTable && (
              <div className="space-y-1.5 pt-2">
                {(iqar.escala_oficial || []).map((lvl) => (
                  <div
                    key={lvl.nivel}
                    className="p-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] flex flex-col sm:flex-row sm:items-start gap-2 text-xs"
                  >
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10.5px] font-bold shrink-0 self-start ${badgeClassesForLevel(lvl.nivel)}`}
                    >
                      {lvl.nivel} · {lvl.classificacao} ({lvl.iqar_min}–{lvl.iqar_max})
                    </span>
                    <span className="text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
                      {lvl.orientacao_oficial}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Rodapé de crédito e auditoria */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 pt-1 border-t border-[#E5E5E5] dark:border-[#233354]">
            <span>Fonte: {iqar.fonte} · {iqar.frequencia_fonte || 'Rede horária'}</span>
            <span>
              Coleta: {iqar.coletado_em_brt} ·{' '}
              {iqar.url_painel_vivo && (
                <a href={iqar.url_painel_vivo} target="_blank" rel="noreferrer" className="underline hover:text-[#FF8244]">
                  Painel AQMIS ao vivo
                </a>
              )}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
