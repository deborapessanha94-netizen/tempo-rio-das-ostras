import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Anchor,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Eye,
  Info,
  ShieldAlert,
  Waves,
  Wind,
} from 'lucide-react';
import type {
  ChmMeteoceanDataset,
  ChmMeteoromarinhaDataset,
  ChmMeteoromarinhaAreaStruct,
} from '../services/siteData';

interface ChmMarineForecastSectionProps {
  meteoromarinha: ChmMeteoromarinhaDataset | null;
  meteocean: ChmMeteoceanDataset | null;
  nowClockMs?: number;
}

function isIsoExpired(isoUtc?: string | null, nowMs?: number): boolean {
  if (!isoUtc) return false;
  const t = Date.parse(isoUtc);
  if (Number.isNaN(t)) return false;
  const ref = nowMs && nowMs > 0 ? nowMs : Date.now();
  return ref > t;
}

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

function formatAgeH(h: number | null): string {
  if (h === null) return '--';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  return `${h.toFixed(1).replace('.', ',')} h`;
}

const ROUTE_LABEL: Record<string, string> = {
  direto: 'Coleta direta',
  proxy: 'Via proxy',
  tarefa_local: 'Tarefa local Windows',
  cache: 'Cache preservado',
  nenhuma: 'Indisponível',
};

export const ChmMarineForecastSection: React.FC<ChmMarineForecastSectionProps> = ({
  meteoromarinha,
  meteocean,
  nowClockMs,
}) => {
  const [mmHorizon, setMmHorizon] = useState<'24h' | '48h'>('24h');
  const [activePanel, setActivePanel] = useState<'ambos' | 'meteoromarinha' | 'meteocean'>('ambos');

  const mmLiveExpired = isIsoExpired(meteoromarinha?.validade_24h_fim_utc, nowClockMs);
  const mmAgeH = computeAgeHours(meteoromarinha?.emissao_utc, meteoromarinha?.idade_horas ?? null, nowClockMs);
  const mmStale = Boolean(
    !meteoromarinha?.boletim_atual ||
      meteoromarinha?.desatualizado ||
      meteoromarinha?.vencido ||
      meteoromarinha?.status_coleta === 'degraded_cache' ||
      meteoromarinha?.status_coleta === 'error' ||
      mmLiveExpired
  );

  const ocLiveExpired = isIsoExpired(meteocean?.horizonte?.fim_utc, nowClockMs);
  const ocAgeH = computeAgeHours(meteocean?.emissao_utc, meteocean?.idade_horas ?? null, nowClockMs);
  const ocStale = Boolean(
    !meteocean?.passos_6h?.length ||
      meteocean?.desatualizada ||
      meteocean?.vencida ||
      meteocean?.status_coleta === 'degraded_cache' ||
      meteocean?.status_coleta === 'error' ||
      ocLiveExpired ||
      (ocAgeH !== null && ocAgeH > 26)
  );

  const deltaStruct: ChmMeteoromarinhaAreaStruct | null | undefined =
    mmHorizon === '48h' && meteoromarinha?.boletim_atual?.area_delta?.previsao_48h
      ? meteoromarinha.boletim_atual.area_delta.previsao_48h
      : meteoromarinha?.boletim_atual?.area_delta?.previsao_24h;

  const valActive =
    mmHorizon === '48h' && meteoromarinha?.boletim_atual?.validade_48h
      ? meteoromarinha.boletim_atual.validade_48h
      : meteoromarinha?.boletim_atual?.validade_24h;

  const upcomingSteps72h = useMemo(() => {
    const steps = meteocean?.passos_6h || [];
    if (!steps.length) return [];
    const ref = nowClockMs && nowClockMs > 0 ? nowClockMs : Date.now();
    const lim = ref + 72 * 3_600_000;
    const filtered = steps.filter((s) => {
      const endMs = s.fim_utc ? Date.parse(s.fim_utc) : NaN;
      const iniMs = s.inicio_utc ? Date.parse(s.inicio_utc) : NaN;
      if (Number.isNaN(endMs) || Number.isNaN(iniMs)) return true;
      return endMs >= ref - 3_600_000 && iniMs <= lim;
    });
    return (filtered.length > 0 ? filtered : steps).slice(0, 12);
  }, [meteocean, nowClockMs]);

  const unavailableVars = useMemo(() => {
    const vd = meteocean?.variaveis_disponibilidade || {};
    return Object.entries(vd)
      .filter(([, v]) => v && v.disponivel === false)
      .map(([k, v]) => ({ key: k, motivo: v.motivo || 'Não fornecido pela fonte.' }));
  }, [meteocean]);

  if (!meteoromarinha && !meteocean) {
    return null;
  }

  return (
    <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 sm:p-7 space-y-6">
      {/* Cabeçalho Unificado Marinha / CHM */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
        <div>
          <div className="flex items-center gap-2">
            <Anchor className="w-5 h-5 text-[#FF8244]" />
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#14213D] dark:text-white">
              Previsão Marítima Oficial — Marinha do Brasil (CHM / Área Delta)
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 mt-1">
            Boletim oficial Meteoromarinha 24h/48h (Área Delta) e saída numérica costeira WW3 + ICON-LAM (Macaé/RJ · 12 MN), cruzados com Open-Meteo Marine e CPTEC.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg self-start">
          {(
            [
              { id: 'ambos', label: 'Tudo (24h + 72h)' },
              { id: 'meteoromarinha', label: 'Meteoromarinha 24h' },
              { id: 'meteocean', label: 'WW3/ICON 24–72h' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setActivePanel(t.id)}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                activePanel === t.id
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]'
                  : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ================= BLOCO 1: METEOROMARINHA 24H / 48H ================= */}
      {meteoromarinha && (activePanel === 'ambos' || activePanel === 'meteoromarinha') && (
        <div className="rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-sky-700 dark:bg-sky-500 text-white dark:text-[#0B1324]">
                  CHM · Meteoromarinha · Área Delta
                </span>
                {mmStale ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                    <AlertTriangle className="w-3 h-3" />
                    {mmLiveExpired || meteoromarinha.vencido ? 'Boletim vencido' : 'Cache desatualizado'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
                    <CheckCircle2 className="w-3 h-3" /> Vigente · Idade {formatAgeH(mmAgeH)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/70">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[#FF8244]" />
                  Emissão: <strong>{meteoromarinha.emissao_brt || '--'}</strong> ({meteoromarinha.emissao_utc?.replace('T', ' ').replace('Z', ' UTC') || '--'})
                </span>
                <span>
                  Validade ({mmHorizon}): <strong>{valActive?.inicio_brt || '--'}</strong> até <strong>{valActive?.fim_brt || '--'}</strong>
                </span>
                {meteoromarinha.rota_usada && (
                  <span>Rota: {ROUTE_LABEL[meteoromarinha.rota_usada] || meteoromarinha.rota_usada}</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {meteoromarinha.boletim_atual?.area_delta?.previsao_48h && (
                <div className="flex items-center gap-1 p-0.5 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-md">
                  {(['24h', '48h'] as const).map((hz) => (
                    <button
                      key={hz}
                      onClick={() => setMmHorizon(hz)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded cursor-pointer ${
                        mmHorizon === hz
                          ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]'
                          : 'text-slate-600 dark:text-[#E5E5E5]/75'
                      }`}
                    >
                      {hz}
                    </button>
                  ))}
                </div>
              )}
              <a
                href={meteoromarinha.portal_url || 'https://www.marinha.mil.br/chm/dados-do-smm-meteoromarinha/previsao-24-horas'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244]"
              >
                Portal CHM <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {mmStale && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Boletim Meteoromarinha fora de validade / em cache: </span>
                {meteoromarinha.erro_coleta
                  ? `falha na última coleta (${meteoromarinha.erro_coleta}). `
                  : 'o período de validade deste boletim já se encerrou. '}
                O texto abaixo é mantido apenas como referência histórica até o próximo boletim oficial do CHM.
              </div>
            </div>
          )}

          {/* KPIs Estruturados da Área Delta */}
          {deltaStruct && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Vento */}
              <div className="p-3.5 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                  <Wind className="w-3.5 h-3.5 text-[#FF8244]" />
                  <span>Vento (Beaufort)</span>
                </div>
                <div className="text-sm font-bold text-[#14213D] dark:text-white">
                  {deltaStruct.vento?.direcao || '--'} · {deltaStruct.vento?.forca_beaufort_texto || '--'}
                </div>
                {deltaStruct.vento?.conversao_explicita && (
                  <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
                    ≈ {deltaStruct.vento.conversao_explicita.nos_texto} ({deltaStruct.vento.conversao_explicita.kmh_texto})
                  </div>
                )}
                <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
                  {deltaStruct.vento?.rajadas_beaufort_texto
                    ? `${deltaStruct.vento.rajadas_beaufort_texto} (${deltaStruct.vento.rajadas_conversao_explicita?.kmh_texto || ''})`
                    : 'Rajadas: não mencionadas no boletim'}
                </div>
              </div>

              {/* Mar & Ondas */}
              <div className="p-3.5 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                  <Waves className="w-3.5 h-3.5 text-sky-500" />
                  <span>Mar & Ondas</span>
                </div>
                <div className="text-sm font-bold text-[#14213D] dark:text-white">
                  {deltaStruct.mar_ondas?.direcao || '--'} · {deltaStruct.mar_ondas?.altura_texto || '--'}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
                  {deltaStruct.mar_ondas?.estado_mar_estimado_douglas || 'Estado do mar não especificado'}
                </div>
              </div>

              {/* Visibilidade */}
              <div className="p-3.5 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                  <Eye className="w-3.5 h-3.5 text-[#FF8244]" />
                  <span>Visibilidade</span>
                </div>
                <div className="text-sm font-bold text-[#14213D] dark:text-white">
                  {deltaStruct.visibilidade?.escrita_no_texto_boletim ||
                    (deltaStruct.visibilidade?.campo_oficial_mapa_chm
                      ? `${deltaStruct.visibilidade.campo_oficial_mapa_chm} (sem restrição)`
                      : 'Não especificada no texto')}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
                  {deltaStruct.visibilidade?.escrita_no_texto_boletim
                    ? 'Informada no texto oficial da Área Delta'
                    : 'Sem restrição destacada no texto oficial'}
                </div>
              </div>

              {/* Tempo & Tendência */}
              <div className="p-3.5 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                  <Compass className="w-3.5 h-3.5 text-sky-500" />
                  <span>Tempo & Tendência</span>
                </div>
                <div className="text-sm font-bold text-[#14213D] dark:text-white leading-snug">
                  {deltaStruct.tempo_previsto?.escrito_no_texto_boletim || 'Sem chuva/fenômeno adverso destacado'}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
                  {deltaStruct.tendencia ? `Tendência: ${deltaStruct.tendencia}` : 'Sem tendência de giro indicada'}
                </div>
              </div>
            </div>
          )}

          {/* Texto integral oficial + Cruzamento */}
          {deltaStruct?.texto_integral && (
            <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-xs space-y-1">
              <div className="text-[10.5px] font-mono uppercase font-bold text-slate-500 dark:text-[#E5E5E5]/65">
                Texto integral oficial — ÁREA DELTA ({mmHorizon})
              </div>
              <p className="font-mono text-[#14213D] dark:text-[#E5E5E5]">{deltaStruct.texto_integral}</p>
            </div>
          )}

          {meteoromarinha.cruzamento_area_delta && !mmStale && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                meteoromarinha.cruzamento_area_delta.status === 'diverge'
                  ? 'bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-200'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
              }`}
            >
              {meteoromarinha.cruzamento_area_delta.status === 'diverge' ? (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-bold">{meteoromarinha.cruzamento_area_delta.rotulo}</div>
                <p className="mt-0.5 leading-relaxed">{meteoromarinha.cruzamento_area_delta.resumo}</p>
              </div>
            </div>
          )}

          {/* Expansíveis: PARTE DOIS + Demais Áreas da METAREA V */}
          <div className="flex flex-wrap gap-3 text-xs">
            {meteoromarinha.boletim_atual?.parte_dois_sinotica?.texto && (
              <details className="w-full rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] p-3">
                <summary className="cursor-pointer font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                  Ver PARTE DOIS — Análise Sinótica do CHM ({meteoromarinha.boletim_atual.parte_dois_sinotica.referencia_brt || meteoromarinha.boletim_atual.parte_dois_sinotica.codigo_utc})
                </summary>
                <p className="mt-2 text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                  {meteoromarinha.boletim_atual.parte_dois_sinotica.texto}
                </p>
              </details>
            )}
            {meteoromarinha.boletim_atual?.outras_areas_24h &&
              Object.keys(meteoromarinha.boletim_atual.outras_areas_24h).length > 0 && (
                <details className="w-full rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] p-3">
                  <summary className="cursor-pointer font-mono text-[11px] font-semibold text-slate-600 dark:text-[#E5E5E5]/80">
                    Ver contexto das demais áreas da METAREA V (Alfa, Bravo, Charlie, Echo, Sul/Norte Oceânica...)
                  </summary>
                  <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                    {Object.entries(meteoromarinha.boletim_atual.outras_areas_24h).map(([area, texto]) => (
                      <div key={area} className="p-2 rounded bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                        <div className="font-mono font-bold text-[#14213D] dark:text-white">ÁREA {area.replace('_', ' ')}</div>
                        <div className="text-slate-600 dark:text-[#E5E5E5]/80 mt-0.5">{texto}</div>
                      </div>
                    ))}
                  </div>
                </details>
              )}
          </div>

          <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
            Crédito: {meteoromarinha.credito || 'Marinha do Brasil / CHM'} · Escala original do vento: Beaufort (conversões OMM informadas explicitamente).
          </div>
        </div>
      )}

      {/* ================= BLOCO 2: PREVISÃO METEOCEANOGRAFICA / COSTEIRA CHM (WW3 + ICON-LAM) ================= */}
      {meteocean && (activePanel === 'ambos' || activePanel === 'meteocean') && (
        <div className="rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]">
                  CHM · Modelagem Meteoceanográfica (WW3 + ICON-LAM)
                </span>
                {ocStale ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                    <AlertTriangle className="w-3 h-3" />
                    {ocLiveExpired || meteocean.vencida ? 'Previsão vencida' : 'Cache desatualizado'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
                    <CheckCircle2 className="w-3 h-3" /> Atualizada · {formatAgeH(ocAgeH)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/70">
                <span>Emissão: <strong>{meteocean.emissao_brt || '--'}</strong></span>
                <span>Ponto oficial: <strong>{meteocean.ponto_referencia?.id || 'MACAÉ/RJ'}</strong> (nó offshore 12 MN · Área Delta)</span>
                {meteocean.horizonte?.total_horas && <span>Horizonte: {Math.round(meteocean.horizonte.total_horas)}h</span>}
              </div>
              {meteocean.rodada_modelos && (
                <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                  Rodada: {meteocean.rodada_modelos}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <a
                href={meteocean.fonte_coleta_url || 'https://www.marinha.mil.br/chm/dados-do-smm-previsao-local/previsao-local'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244]"
              >
                Previsão Local CHM <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {ocStale && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Previsão meteoceanográfica CHM desatualizada/vencida: </span>
                {meteocean.erro_coleta
                  ? `falha na coleta recente (${meteocean.erro_coleta}). `
                  : `emissão de ${meteocean.emissao_brt || '--'} (${formatAgeH(ocAgeH)}). `}
                Exibida apenas como referência histórica.
              </div>
            </div>
          )}

          {/* Resumo 24h / 48h / 72h */}
          {!ocStale && meteocean.janelas_horizonte && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(['24h', '48h', '72h'] as const).map((hz) => {
                const j = meteocean.janelas_horizonte?.[hz];
                if (!j) return null;
                return (
                  <div key={hz} className="p-3.5 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono uppercase">
                      <span className="font-bold text-[#FF8244]">Próximas {hz}</span>
                      <span className="text-slate-500 dark:text-[#E5E5E5]/60">WW3 + ICON</span>
                    </div>
                    <div className="text-sm font-bold text-[#14213D] dark:text-white">
                      Ondas: {j.onda_min_m?.toFixed(1)}–{j.onda_max_m?.toFixed(1)} m ({j.onda_direcao_predominante || '--'})
                    </div>
                    <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 font-mono">
                      Vento máx: {j.vento_max_nos} nós ({j.vento_max_kmh} km/h · F{j.vento_beaufort_max}) · {j.vento_direcao_predominante || '--'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65 font-mono">
                      Rajadas: {j.rajada_max_nos} nós ({j.rajada_max_kmh} km/h) · Visib. mín: {j.visibilidade_min_km ?? '--'} km
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Cruzamento Marítimo */}
          {meteocean.cruzamento_fontes_mar && !ocStale && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                meteocean.cruzamento_fontes_mar.status === 'diverge'
                  ? 'bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-200'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
              }`}
            >
              {meteocean.cruzamento_fontes_mar.status === 'diverge' ? (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-bold">{meteocean.cruzamento_fontes_mar.rotulo}</div>
                <p className="mt-0.5 leading-relaxed">{meteocean.cruzamento_fontes_mar.resumo}</p>
              </div>
            </div>
          )}

          {/* Tabela 6h (próximas 72h) */}
          {!ocStale && upcomingSteps72h.length > 0 && (
            <details className="rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] p-3">
              <summary className="cursor-pointer font-mono text-xs font-semibold text-[#14213D] dark:text-white">
                Ver passos de 6 horas do CHM WW3/ICON-LAM — próximas 72h ({upcomingSteps72h.length} intervalos)
              </summary>
              <div className="overflow-x-auto mt-3">
                <table className="w-full text-left border-collapse text-[11px] font-mono">
                  <thead>
                    <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-slate-500 dark:text-[#E5E5E5]/65">
                      <th className="py-1.5 pr-3">Data / Faixa BRT</th>
                      <th className="py-1.5 pr-3">Ondas (m / dir)</th>
                      <th className="py-1.5 pr-3">Vento (nós / km/h)</th>
                      <th className="py-1.5 pr-3">Rajada (nós / km/h)</th>
                      <th className="py-1.5 pr-3">Visib.</th>
                      <th className="py-1.5">Tempo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E5]/60 dark:divide-[#233354]/60 text-[#14213D] dark:text-[#E5E5E5]">
                    {upcomingSteps72h.map((st, idx) => (
                      <tr key={`${st.inicio_utc || idx}`}>
                        <td className="py-1.5 pr-3 whitespace-nowrap">{st.data_br} {st.faixa_brt}</td>
                        <td className="py-1.5 pr-3 whitespace-nowrap font-semibold">
                          {st.onda_altura_sig_m !== null && st.onda_altura_sig_m !== undefined ? `${st.onda_altura_sig_m.toFixed(1)} m` : '--'} {st.onda_direcao || ''}
                        </td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">
                          {st.vento_direcao || ''} {st.vento_max_nos ?? '--'} kt ({st.vento_max_kmh ?? '--'} km/h)
                        </td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">
                          {st.rajada_nos ?? '--'} kt ({st.rajada_kmh ?? '--'} km/h)
                        </td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">{st.visibilidade_km ?? '--'} km</td>
                        <td className="py-1.5">{st.condicao || '--'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}

          {/* Transparência de variáveis ausentes (nunca inventadas) */}
          {unavailableVars.length > 0 && (
            <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 space-y-1">
              <div className="flex items-center gap-1.5 font-mono font-semibold text-[#14213D] dark:text-white">
                <Info className="w-3.5 h-3.5 text-sky-500" />
                <span>Variáveis não disponibilizadas nesta saída pública do CHM (não estimadas)</span>
              </div>
              <p className="leading-relaxed">
                <strong>Ausentes no portal público CHM para a Área Delta:</strong> período de onda, separação marulho/mar de vento, correntes marinhas, temperatura da superfície do mar (TSM) e pressão horária por ponto (a página de boletim PDF{' '}
                <code className="font-mono">previsao-meteoceanografica</code> responde HTTP 403 / Cloudflare challenge). O período de onda é complementado pelo Open-Meteo Marine e CPTEC WW3, e a pressão de superfície pelas Cartas Sinóticas CHM.
              </p>
            </div>
          )}

          <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
            Crédito: {meteocean.credito || 'Marinha do Brasil / CHM (WW3 + ICON-LAM)'} · Conversão explícita: 1 nó = 1,852 km/h.
          </div>
        </div>
      )}
    </section>
  );
};
