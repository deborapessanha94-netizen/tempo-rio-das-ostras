import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CloudRain,
  ExternalLink,
  Globe2,
  Info,
  Thermometer,
} from 'lucide-react';
import type { CptecMonitoramentoBrasilDataset } from '../services/siteData';

interface CptecMonitoramentoBrasilSectionProps {
  data: CptecMonitoramentoBrasilDataset | null;
}

function fmtNum(v: number | null | undefined, dec = 1, signed = false): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const num = Number(v);
  const sign = signed && num > 0 ? '+' : '';
  return `${sign}${num.toFixed(dec).replace('.', ',')}`;
}

function badgeToneForPrecip(pct: number | null | undefined): string {
  if (pct === null || pct === undefined) {
    return 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25';
  }
  if (pct >= 10) {
    return 'bg-teal-500/15 text-teal-800 dark:text-teal-300 border-teal-500/35';
  }
  if (pct <= -10) {
    return 'bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-500/35';
  }
  return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35';
}

function badgeToneForTemp(diff: number | null | undefined): string {
  if (diff === null || diff === undefined) {
    return 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25';
  }
  if (diff >= 0.5) {
    return 'bg-orange-500/15 text-orange-900 dark:text-orange-200 border-orange-500/35';
  }
  if (diff <= -0.5) {
    return 'bg-sky-500/15 text-sky-900 dark:text-sky-200 border-sky-500/35';
  }
  return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35';
}

const MAP_TAB_LABEL: Record<string, string> = {
  anom_precip_mes_atual: 'Anomalia Chuva (Mês)',
  anom_tmax_mes_atual: 'Anomalia Tmáx (Mês)',
  anom_tmin_mes_atual: 'Anomalia Tmín (Mês)',
  spi03_ultimo_mes: 'Seca SPI-03',
};

export const CptecMonitoramentoBrasilSection: React.FC<CptecMonitoramentoBrasilSectionProps> = ({
  data,
}) => {
  const [selectedMapIdx, setSelectedMapIdx] = useState(0);

  if (!data) return null;

  const isStale = Boolean(
    data.desatualizado ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'stale_upstream' ||
      data.status_coleta === 'error'
  );

  const cur = data.mes_em_andamento;
  const fech = data.ultimo_mes_fechado;
  const cruz = data.cruzamento_inmet_notas;
  const mapas = cur?.mapas || [];
  const activeMap = mapas[selectedMapIdx] || mapas[0] || null;

  const pMerge = fech?.precipitacao_merge;
  const tMax = fech?.temperatura_maxima_samet;
  const tMin = fech?.temperatura_minima_samet;
  const climCur = cur?.climatologia_rio_das_ostras;
  const obsCur = cur?.acompanhamento_estacoes_locais;

  return (
    <section
      id="cptec-monitoramento-brasil"
      className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-4"
    >
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Globe2 className="w-5 h-5 text-[#FF8244] shrink-0" />
            <h2 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
              Monitoramento Climático — CPTEC/INPE (Anomalias &amp; Contexto do Mês)
            </h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/10 text-sky-800 dark:text-sky-200 border border-sky-500/30">
              <Calendar className="w-3 h-3" />
              <span>{fech?.periodo_label || cur?.ano_mes || '--'}</span>
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 mt-1">
            Camada climática complementar (MERGE &amp; SAMeT — anomalias em relação à normal histórica). Contexto de escala mensal/climática — não substitui a previsão do dia.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            Origem: {data.ultima_atualizacao_origem_brt || data.atualizado_em_brt || '--'}
            {data.idade_horas != null ? ` (${fmtNum(data.idade_horas, 1)} h)` : ''}
          </span>
          <a
            href={data.portal_url || 'https://clima.cptec.inpe.br/monitoramentobrasil/pt'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-semibold text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>Monitoramento CPTEC</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Aviso explícito caso a coleta falhe ou o dado fique velho */}
      {isStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/45 text-amber-900 dark:text-amber-200 text-xs sm:text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
          <div>
            <span className="font-bold">Monitoramento climático CPTEC/INPE não atualizado nesta sincronização: </span>
            mantendo o último registro válido ({cur?.periodo_label || fech?.periodo_label || '--'}, idade aproximada de {fmtNum(data.idade_horas, 1)} h).
            {data.erro_coleta ? ` Motivo: ${data.erro_coleta}.` : ''}
          </div>
        </div>
      )}

      {/* Bloco 1 — Anomalias numéricas oficiais do último mês fechado (Célula de Rio das Ostras) */}
      {fech && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-[#E5E5E5]/85">
              Último Mês Fechado — {fech.periodo_label} (Recorte: Célula de Grade de Rio das Ostras)
            </span>
            <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
              {fech.recorte_principal_label}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Precipitação MERGE */}
            {pMerge?.rio_das_ostras && (
              <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#14213D] dark:text-white">
                    <CloudRain className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    Chuva (MERGE)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${badgeToneForPrecip(
                      pMerge.rio_das_ostras.anomalia_pct
                    )}`}
                  >
                    {pMerge.rio_das_ostras.classificacao}
                  </span>
                </div>
                <div className="font-mono">
                  <div className="text-xl font-bold text-[#14213D] dark:text-white tabular-nums">
                    {fmtNum(pMerge.rio_das_ostras.anomalia_mm, 1, true)} mm{' '}
                    <span className="text-xs font-semibold text-slate-500 dark:text-[#E5E5E5]/70">
                      ({fmtNum(pMerge.rio_das_ostras.anomalia_pct, 1, true)}%)
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 mt-0.5">
                    Obs.: <strong>{fmtNum(pMerge.rio_das_ostras.observado_mm, 1)} mm</strong> · Normal ({pMerge.normal_climatologica?.split(' ')[0] || '1998–2024'}):{' '}
                    {fmtNum(pMerge.rio_das_ostras.normal_climatologica_mm, 1)} mm
                  </div>
                </div>
                <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354]">
                  Contexto regional — RJ: {fmtNum(pMerge.contexto_estado_rj?.anomalia_pct, 1, true)}% · Sudeste:{' '}
                  {fmtNum(pMerge.contexto_sudeste?.anomalia_pct, 1, true)}%
                </div>
              </div>
            )}

            {/* Temperatura Máxima SAMeT */}
            {tMax?.rio_das_ostras && (
              <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#14213D] dark:text-white">
                    <Thermometer className="w-4 h-4 text-[#FF8244]" />
                    Temp. Máxima (SAMeT)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${badgeToneForTemp(
                      tMax.rio_das_ostras.anomalia_c
                    )}`}
                  >
                    {tMax.rio_das_ostras.classificacao}
                  </span>
                </div>
                <div className="font-mono">
                  <div className="text-xl font-bold text-[#14213D] dark:text-white tabular-nums">
                    {fmtNum(tMax.rio_das_ostras.anomalia_c, 1, true)}°C
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 mt-0.5">
                    Obs.: <strong>{fmtNum(tMax.rio_das_ostras.observado_c, 1)}°C</strong> · Normal ({tMax.normal_climatologica?.split(' ')[0] || '2000–2023'}):{' '}
                    {fmtNum(tMax.rio_das_ostras.normal_climatologica_c, 1)}°C
                  </div>
                </div>
                <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354]">
                  Contexto regional — RJ: {fmtNum(tMax.contexto_estado_rj?.anomalia_c, 1, true)}°C · Sudeste:{' '}
                  {fmtNum(tMax.contexto_sudeste?.anomalia_c, 1, true)}°C
                </div>
              </div>
            )}

            {/* Temperatura Mínima SAMeT */}
            {tMin?.rio_das_ostras && (
              <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#14213D] dark:text-white">
                    <Thermometer className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    Temp. Mínima (SAMeT)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${badgeToneForTemp(
                      tMin.rio_das_ostras.anomalia_c
                    )}`}
                  >
                    {tMin.rio_das_ostras.classificacao}
                  </span>
                </div>
                <div className="font-mono">
                  <div className="text-xl font-bold text-[#14213D] dark:text-white tabular-nums">
                    {fmtNum(tMin.rio_das_ostras.anomalia_c, 1, true)}°C
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 mt-0.5">
                    Obs.: <strong>{fmtNum(tMin.rio_das_ostras.observado_c, 1)}°C</strong> · Normal ({tMin.normal_climatologica?.split(' ')[0] || '2000–2023'}):{' '}
                    {fmtNum(tMin.rio_das_ostras.normal_climatologica_c, 1)}°C
                  </div>
                </div>
                <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354]">
                  Contexto regional — RJ: {fmtNum(tMin.contexto_estado_rj?.anomalia_c, 1, true)}°C · Sudeste:{' '}
                  {fmtNum(tMin.contexto_sudeste?.anomalia_c, 1, true)}°C
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bloco 2 — Mês em andamento: Climatologia + Mapas oficiais CPTEC em abas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-6 space-y-3">
          {/* Acompanhamento parcial do mês */}
          {climCur && (
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2 text-xs">
              <div className="font-bold text-[#14213D] dark:text-white">
                Condição de {climCur.mes_label} em Rio das Ostras (mês em andamento)
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="p-2 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                  <span className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/65 block">
                    Normal CPTEC ({climCur.mes_label})
                  </span>
                  <strong className="text-[#14213D] dark:text-white">
                    {fmtNum(climCur.chuva_normal_mes_mm, 1)} mm
                  </strong>
                  <span className="block text-[10px] text-slate-500 dark:text-[#E5E5E5]/60">
                    Tmáx {fmtNum(climCur.tmax_normal_mes_c, 1)}° · Tmín {fmtNum(climCur.tmin_normal_mes_c, 1)}°C
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                  <span className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/65 block">
                    Estações locais ({obsCur?.dias_registrados ?? '--'}d do mês)
                  </span>
                  <strong className="text-[#14213D] dark:text-white">
                    {obsCur?.chuva_acumulada_media_mm != null
                      ? `${fmtNum(obsCur.chuva_acumulada_media_mm, 1)} mm`
                      : '—'}
                  </strong>
                  <span className="block text-[10px] text-slate-500 dark:text-[#E5E5E5]/60">
                    {obsCur?.pct_da_normal_mensal_cptec != null
                      ? `${fmtNum(obsCur.pct_da_normal_mensal_cptec, 0)}% da normal do mês`
                      : 'Acompanhamento em curso'}
                  </span>
                </div>
              </div>
              {cur?.nota_metodologica && (
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-[#E5E5E5]/75">
                  {cur.nota_metodologica}
                </p>
              )}
            </div>
          )}

          {/* Cruzamento com Notas Técnicas do INMET */}
          {cruz?.disponivel && (
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2 text-xs leading-relaxed text-slate-700 dark:text-[#E5E5E5]/85">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#14213D] dark:text-white">
                  <Info className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  Cruzamento CPTEC × Notas Técnicas do INMET
                </span>
                {cruz.nota_inmet_url && (
                  <a
                    href={cruz.nota_inmet_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF8244] hover:underline"
                  >
                    Nota INMET ({cruz.nota_inmet_data_brt})
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {cruz.texto && <p>{cruz.texto}</p>}

              {cruz.divergem && cruz.divergencia_explicacao && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/40 text-amber-950 dark:text-amber-200 text-[11.5px]">
                  <span className="font-bold">Diferença de recorte/período entre as fontes: </span>
                  {cruz.divergencia_explicacao}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Mapas oficiais CPTEC/INPE em abas */}
        {mapas.length > 0 && activeMap && (
          <div className="lg:col-span-6 p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {mapas.map((m, idx) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMapIdx(idx)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                    idx === selectedMapIdx
                      ? 'bg-[#14213D] text-white border-[#14213D] dark:bg-[#FF8244] dark:text-[#0B1324] dark:border-[#FF8244]'
                      : 'bg-white dark:bg-[#14213D] text-slate-700 dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                  }`}
                >
                  {MAP_TAB_LABEL[m.id] || m.variavel || m.id}
                </button>
              ))}
            </div>

            <div className="rounded-lg overflow-hidden bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
              <img
                src={`./${activeMap.caminho_local}?v=${encodeURIComponent(data.atualizado_em_utc || '1')}`}
                alt={activeMap.titulo || 'Mapa CPTEC/INPE'}
                loading="lazy"
                className="w-full h-auto max-h-[420px] object-contain mx-auto bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              <span>
                {activeMap.produto} · Normal: {activeMap.normal_climatologica || '--'} · Atualizado:{' '}
                {activeMap.atualizado_origem_brt || '--'}
              </span>
              {activeMap.url_origem && (
                <a
                  href={activeMap.url_origem}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#FF8244] hover:underline font-sans font-semibold"
                >
                  Abrir mapa original <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Rodapé de crédito */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
        <span>
          Fonte: CPTEC / INPE — Monitoramento Brasil (MERGE 0,1° &amp; SAMeT 0,05° · clima.cptec.inpe.br)
        </span>
        <span>Coleta: {data.atualizado_em_brt || '--'} ({data.rota_usada || 'direto'})</span>
      </div>
    </section>
  );
};
