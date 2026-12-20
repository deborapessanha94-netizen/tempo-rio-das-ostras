import React from 'react';
import {
  AlertTriangle,
  CloudRain,
  Compass,
  ExternalLink,
  Flame,
  Info,
  Wind,
} from 'lucide-react';
import type { InpeQueimadasDataset } from '../services/siteData';

interface QueimadasInpeSectionProps {
  data: InpeQueimadasDataset | null;
  nowClockMs?: number;
  compact?: boolean;
  onOpenFull?: () => void;
}

const FIRE_RISK_STYLE: Record<string, { badge: string; dot: string }> = {
  Mínimo: {
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
    dot: 'bg-emerald-500',
  },
  Baixo: {
    badge: 'bg-lime-500/15 text-lime-700 dark:text-lime-300 border-lime-500/35',
    dot: 'bg-lime-500',
  },
  Médio: {
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40',
    dot: 'bg-amber-500',
  },
  Alto: {
    badge: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/40',
    dot: 'bg-orange-500',
  },
  Crítico: {
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/45',
    dot: 'bg-rose-500',
  },
  Indisponível: {
    badge: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/35',
    dot: 'bg-slate-400',
  },
};

function computeAgeMinutes(isoUtc?: string | null, fallback?: number | null, nowMs?: number): number | null {
  if (isoUtc) {
    const t = Date.parse(isoUtc);
    if (!Number.isNaN(t)) {
      const ref = nowMs && nowMs > 0 ? nowMs : Date.now();
      return Math.max(0, Math.round(((ref - t) / 60000) * 10) / 10);
    }
  }
  return typeof fallback === 'number' ? fallback : null;
}

function formatAge(mins: number | null): string {
  if (mins === null) return '--';
  if (mins < 60) return `${Math.round(mins)} min`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

export const QueimadasInpeSection: React.FC<QueimadasInpeSectionProps> = ({
  data,
  nowClockMs,
  compact = false,
  onOpenFull,
}) => {
  if (!data) return null;

  const f24 = data.focos?.ultimas_24h;
  const f48 = data.focos?.ultimas_48h;
  const lista48 = data.focos?.lista_recentes_48h || [];
  const rfHoje = data.risco_fogo?.hoje;
  const rfNivel = rfHoje?.nivel || 'Indisponível';
  const rfStyle = FIRE_RISK_STYLE[rfNivel] || FIRE_RISK_STYLE.Indisponível;
  const cruz = data.cruzamento_meteorologico;
  const meteo = cruz?.meteorologia_referencia;
  const aod = data.fumaca_aerossois;
  const destaque = cruz?.destaque_ui || 'discreto';

  const liveAgeMin = computeAgeMinutes(
    data.ultima_atualizacao_fonte_utc || data.atualizado_em_utc,
    data.idade_minutos ?? null,
    nowClockMs
  );
  const isStale = Boolean(
    data.desatualizado ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'error' ||
      (liveAgeMin !== null && liveAgeMin > 12 * 60)
  );

  // Modo compacto: discreto em período chuvoso/sem focos; destacado em dia seco/quente/com vento ou focos ativos
  if (compact) {
    const isQuiet = destaque === 'discreto' && !isStale;
    return (
      <section
        className={`rounded-2xl border transition-colors ${
          isQuiet
            ? 'bg-[#F7F8FA] dark:bg-[#0B1324]/70 border-[#E5E5E5] dark:border-[#233354] px-4 py-3'
            : 'bg-white dark:bg-[#14213D] border-amber-500/40 dark:border-amber-400/40 p-4 sm:p-5 space-y-2.5'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Flame className={`w-4 h-4 shrink-0 ${isQuiet ? 'text-slate-400' : 'text-[#FF8244]'}`} />
            <span className="text-xs sm:text-sm font-bold text-[#14213D] dark:text-white truncate">
              Queimadas &amp; Risco de Fogo (INPE)
            </span>
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${rfStyle.badge}`}>
              Risco {rfNivel}
            </span>
            {isStale && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                Desatualizado
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
            <span>
              24h: <strong>{f24?.rio_das_ostras_eventos_unicos ?? 0}</strong> RO ·{' '}
              <strong>{f24?.raio_50km_eventos_unicos ?? 0}</strong> ({Math.round(data.raio_entorno_km || 50)} km)
            </span>
            <span className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">
              48h: <strong>{f48?.raio_50km_eventos_unicos ?? 0}</strong> região
            </span>
            {onOpenFull && (
              <button
                onClick={onOpenFull}
                className="px-2.5 py-1 rounded-lg bg-[#14213D] dark:bg-[#233354] text-white text-[11px] font-semibold cursor-pointer hover:opacity-90"
              >
                Detalhes
              </button>
            )}
          </div>
        </div>

        {!isQuiet && (
          <>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
              {cruz?.resumo_integrado}
            </p>
            {cruz?.possibilidade_fumaca_vento && cruz.aviso_fumaca && (
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-900 dark:text-amber-200">
                <Wind className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{cruz.aviso_fumaca}</span>
              </div>
            )}
          </>
        )}
      </section>
    );
  }

  const horizons = [
    { label: 'Hoje (T0)', obj: data.risco_fogo?.hoje },
    { label: 'Amanhã (T1)', obj: data.risco_fogo?.amanha },
    { label: '+2 dias (T2)', obj: data.risco_fogo?.dia2 },
    { label: '+3 dias (T3)', obj: data.risco_fogo?.dia3 },
  ];

  return (
    <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-6 space-y-4">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Flame className="w-5 h-5 text-[#FF8244]" />
            <h3 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
              Focos de Calor &amp; Risco de Fogo — Programa Queimadas (INPE)
            </h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/70 mt-1">
            Monitoramento orbital para Rio das Ostras e entorno de {Math.round(data.raio_entorno_km || 50)} km, cruzado com umidade, vento e chuva recente/prevista.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${rfStyle.badge}`}>
            <span className={`w-2 h-2 rounded-full ${rfStyle.dot}`} />
            <span>Risco de Fogo: {rfNivel}</span>
          </span>
          <a
            href={data.portal_url || 'https://data.inpe.br/queimadas/situacao_atual/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-medium text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>INPE Queimadas</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Alerta explícito de cache desatualizado */}
      {isStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-xs sm:text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Dados do INPE Queimadas desatualizados ({formatAge(liveAgeMin)}): </span>
            {data.erro_coleta
              ? `Última coleta falhou (${data.erro_coleta}). Exibindo o último registro válido apenas como referência histórica.`
              : 'Os arquivos públicos do INPE estão com atraso superior ao limite operacional.'}
          </div>
        </div>
      )}

      {/* Destaque de condição seca/quente/vento ou possível transporte de fumaça */}
      {cruz?.tempo_seco_quente_vento && !isStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs sm:text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
          <div>
            <span className="font-bold">Condição meteorológica favorável à propagação de fogo: </span>
            Ar mais seco ({meteo?.umidade_atual_pct ?? '--'}% UR), temperatura elevada ({meteo?.temp_atual_c ?? '--'} °C) e vento ({meteo?.vento_atual_kmh ?? '--'} km/h). Evite qualquer uso de fogo em vegetação ou lixo.
          </div>
        </div>
      )}

      {cruz?.possibilidade_fumaca_vento && cruz.aviso_fumaca && !isStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/35 text-sky-900 dark:text-sky-200 text-xs sm:text-sm">
          <Wind className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-300" />
          <div>
            <span className="font-bold">Possibilidade de fumaça transportada pelo vento: </span>
            {cruz.aviso_fumaca}
          </div>
        </div>
      )}

      {/* Resumo integrado com a meteorologia */}
      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
          <span className="uppercase font-bold text-[#FF8244]">Leitura Integrada (Fogo × Tempo)</span>
          <span>
            Fonte INPE: {data.ultima_atualizacao_fonte_brt || '--'} · Idade: {formatAge(liveAgeMin)}
          </span>
        </div>
        <p className="text-xs sm:text-sm text-[#14213D] dark:text-[#E5E5E5] leading-relaxed">
          {cruz?.resumo_integrado || 'Resumo indisponível.'}
        </p>
        {meteo && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5 border-t border-[#E5E5E5]/70 dark:border-[#233354]/70 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            <span>UR atual: {meteo.umidade_atual_pct !== null && meteo.umidade_atual_pct !== undefined ? `${Math.round(meteo.umidade_atual_pct)}%` : '--'}</span>
            <span>Temp: {meteo.temp_atual_c !== null && meteo.temp_atual_c !== undefined ? `${meteo.temp_atual_c.toFixed(1)} °C` : '--'}</span>
            <span>
              Vento: {meteo.vento_atual_kmh !== null && meteo.vento_atual_kmh !== undefined ? `${meteo.vento_atual_kmh.toFixed(1)} km/h` : '--'}
              {meteo.vento_direcao_cardinal ? ` (${meteo.vento_direcao_cardinal})` : ''}
            </span>
            <span>Chuva 24h: {meteo.chuva_medida_24h_max_mm !== null && meteo.chuva_medida_24h_max_mm !== undefined ? `${meteo.chuva_medida_24h_max_mm.toFixed(1)} mm` : '--'}</span>
            {meteo.chuva_prevista_hoje_mm !== null && meteo.chuva_prevista_hoje_mm !== undefined && (
              <span>Prev. hoje: {meteo.chuva_prevista_hoje_mm.toFixed(1)} mm</span>
            )}
          </div>
        )}
      </div>

      {/* 4 KPIs principais */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">Focos 24h (Únicos)</div>
          <div className="text-xl font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
            {f24?.rio_das_ostras_eventos_unicos ?? 0}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-[#E5E5E5]/65">cidade</span>
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
            Raio {Math.round(data.raio_entorno_km || 50)} km: {f24?.raio_50km_eventos_unicos ?? 0} · Ref ({data.metodo_contagem?.satelite_referencia_oficial || 'AQUA_M-T'}): {f24?.raio_50km_satelite_referencia ?? 0}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">Focos 48h (Únicos)</div>
          <div className="text-xl font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
            {f48?.rio_das_ostras_eventos_unicos ?? 0}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-[#E5E5E5]/65">cidade</span>
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
            Raio {Math.round(data.raio_entorno_km || 50)} km: {f48?.raio_50km_eventos_unicos ?? 0} · Estado RJ (ref): {f48?.estado_rj_satelite_referencia ?? 0}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">Risco de Fogo (Hoje)</div>
          <div className="text-lg font-bold text-[#14213D] dark:text-white mt-1">
            {rfNivel}{' '}
            <span className="text-xs font-mono font-normal text-slate-500 dark:text-[#E5E5E5]/65">
              ({rfHoje?.valor_mediano !== undefined ? rfHoje.valor_mediano.toFixed(2) : '--'})
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
            Máx. local: {rfHoje?.valor_maximo !== undefined ? rfHoje.valor_maximo.toFixed(2) : '--'} ({rfHoje?.nivel_maximo || '--'})
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
          <div className="flex items-center gap-1 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
            <CloudRain className="w-3.5 h-3.5 text-sky-500" />
            <span>Aerossóis (AOD 469)</span>
          </div>
          <div className="text-lg font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
            {aod?.disponivel && aod.aod469_escalonado_0_1 !== undefined
              ? aod.aod469_escalonado_0_1.toFixed(2)
              : '--'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65 leading-snug mt-0.5">
            {aod?.disponivel ? aod.leitura_qualitativa : 'Indisponível'}
          </div>
        </div>
      </div>

      {/* Previsão oficial de Risco de Fogo (T0 a T3) */}
      {data.risco_fogo?.disponivel && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {horizons.map(({ label, obj }) => {
            const niv = obj?.nivel || 'Indisponível';
            const st = FIRE_RISK_STYLE[niv] || FIRE_RISK_STYLE.Indisponível;
            return (
              <div
                key={label}
                className="p-2.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-center justify-between gap-2"
              >
                <div>
                  <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">{label}</div>
                  <div className="text-xs font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                    med {obj?.valor_mediano !== undefined ? obj.valor_mediano.toFixed(2) : '--'} · máx {obj?.valor_maximo !== undefined ? obj.valor_maximo.toFixed(2) : '--'}
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${st.badge}`}>
                  {niv}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Lista de focos recentes (48h) — ou indicação clara de zero focos */}
      {lista48.length > 0 ? (
        <div className="rounded-xl border border-[#E5E5E5] dark:border-[#233354] overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F7F8FA] dark:bg-[#0B1324] text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65 border-b border-[#E5E5E5] dark:border-[#233354]">
              <tr>
                <th className="px-3 py-2">Horário (BRT)</th>
                <th className="px-3 py-2">Município</th>
                <th className="px-3 py-2">Distância</th>
                <th className="px-3 py-2">Satélite(s)</th>
                <th className="px-3 py-2">FRP (MW)</th>
                <th className="px-3 py-2">Coordenadas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
              {lista48.slice(0, 15).map((ev) => (
                <tr key={ev.id} className="hover:bg-[#F7F8FA]/60 dark:hover:bg-[#0B1324]/40">
                  <td className="px-3 py-2 font-mono whitespace-nowrap text-[#14213D] dark:text-[#E5E5E5]">
                    {ev.horario_brt}
                  </td>
                  <td className="px-3 py-2 font-medium text-[#14213D] dark:text-white">
                    {ev.municipio}
                    {ev.em_rio_das_ostras && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] bg-[#FF8244]/20 text-[#FF8244] font-semibold">
                        RO
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                    <span className="inline-flex items-center gap-1">
                      <Compass className="w-3 h-3 text-[#FF8244]" />
                      {ev.distancia_ro_km.toFixed(1)} km ({ev.direcao_desde_ro})
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-600 dark:text-[#E5E5E5]/75">
                    {ev.satelites_detectores.join(', ')}
                    {ev.deteccoes_agrupadas > 1 && (
                      <span className="ml-1 text-[10px] opacity-75">({ev.deteccoes_agrupadas} det.)</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                    {ev.frp_mw !== null && ev.frp_mw !== undefined ? ev.frp_mw.toFixed(1) : '--'}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                    {ev.lat.toFixed(3)}, {ev.lon.toFixed(3)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-3.5 rounded-xl bg-emerald-500/8 border border-emerald-500/25 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0" />
          <span>
            <strong>0 focos de calor</strong> detectados por satélite em Rio das Ostras e no raio de{' '}
            {Math.round(data.raio_entorno_km || 50)} km nas últimas 48 horas (registro normal de monitoramento; ausência de foco também pode ocorrer sob cobertura espessa de nuvens).
          </span>
        </div>
      )}

      {/* Transparência metodológica (sem alarmismo, sem atribuir culpa) */}
      <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 space-y-1.5">
        <p>
          <strong>O que é foco de calor:</strong> detecção térmica feita por satélite, não confirmação automática de incêndio florestal — pode indicar queimada controlada, fogo em pasto ou outra fonte intensa de calor, e nuvens podem encobrir focos.
        </p>
        <p>
          <strong>Sem contagem dupla:</strong> exibimos a contagem de <em>eventos únicos</em> (deduplicados em raio &le; 3 km e janela &le; 60 min entre múltiplos satélites) ao lado da contagem pelo satélite de referência oficial do INPE (<code className="font-mono">{data.metodo_contagem?.satelite_referencia_oficial || 'AQUA_M-T'}</code>). Escala oficial de Risco de Fogo INPE (0 a 1): Mínimo (&lt;0,15), Baixo (0,15–0,40), Médio (0,40–0,70), Alto (0,70–0,95) e Crítico (&gt;0,95).
        </p>
        <p className="font-mono text-[10px] text-slate-500 dark:text-[#E5E5E5]/60">
          Crédito: Programa Queimadas / INPE (data.inpe.br/queimadas/situacao_atual e dataserver-coids.inpe.br) · Atualização do risco: {rfHoje?.ultima_atualizacao_brt || '--'}
        </p>
      </div>
    </section>
  );
};
