import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Check,
  CloudRain,
  Download,
  Flame,
  Gauge,
  Droplets,
  Smartphone,
  Square,
  Thermometer,
  Wind,
} from 'lucide-react';
import type { HourlyPoint } from './HourlyChart';
import type { AcumuladosDataset, BoletimMetadata, HistoricoEstacoesDataset, OpenMeteoData } from '../services/siteData';
import type { HeatIndicesDataset } from '../services/heatIndex.ts';
import {
  buildForecastVsObservedSummary,
  type ComparisonStatus,
  type ComparisonVariableCard,
} from '../services/forecastVsObserved';
import {
  exportForecastVsObservedPng,
  renderForecastVsObservedPreviewUrl,
} from '../utils/exportForecastVsObservedInstagram';
import type { InstagramFormat } from '../utils/instagramCanvasShared';

interface ForecastVsObservedSectionProps {
  allHourlyPoints: HourlyPoint[];
  boletimMeta?: (BoletimMetadata & Record<string, any>) | null;
  acumulados?: AcumuladosDataset | null;
  historico?: HistoricoEstacoesDataset | null;
  liveHeat?: HeatIndicesDataset | null;
  openMeteo?: OpenMeteoData | null;
  isDark: boolean;
  siteBase?: string;
}

function statusPillClass(status: ComparisonStatus): string {
  switch (status) {
    case 'dentro':
      return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
    case 'acima':
      return 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800';
    case 'abaixo':
    case 'parcial':
      return 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800';
    default:
      return 'bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
}

function VariableIcon({ id }: { id: ComparisonVariableCard['id'] }) {
  const cls = 'w-4 h-4 shrink-0';
  switch (id) {
    case 'temp':
      return <Thermometer className={`${cls} text-[#FF8244]`} />;
    case 'rain':
      return <CloudRain className={`${cls} text-blue-500`} />;
    case 'wind':
      return <Wind className={`${cls} text-emerald-500`} />;
    case 'humidity':
      return <Droplets className={`${cls} text-cyan-500`} />;
    case 'heat_index':
      return <Flame className={`${cls} text-orange-600`} />;
    case 'pressure':
      return <Gauge className={`${cls} text-violet-500`} />;
  }
}

export const ForecastVsObservedSection: React.FC<ForecastVsObservedSectionProps> = ({
  allHourlyPoints,
  boletimMeta,
  acumulados,
  historico,
  liveHeat,
  openMeteo,
  isDark,
  siteBase = '.',
}) => {
  const [imgFormat, setImgFormat] = useState<InstagramFormat>('post');
  const [imgTheme, setImgTheme] = useState<'auto' | 'light' | 'dark'>('auto');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [downloadingFmt, setDownloadingFmt] = useState<InstagramFormat | null>(null);
  const [downloadDone, setDownloadDone] = useState<string | null>(null);

  const dataset = useMemo(
    () =>
      buildForecastVsObservedSummary({
        allHourlyPoints,
        boletimMeta,
        acumulados,
        historico,
        liveHeat,
        openMeteo,
      }),
    [allHourlyPoints, boletimMeta, acumulados, historico, liveHeat, openMeteo]
  );

  const effectiveDark = imgTheme === 'auto' ? isDark : imgTheme === 'dark';

  useEffect(() => {
    let cancelled = false;
    setRenderingPreview(true);
    renderForecastVsObservedPreviewUrl({
      dataset,
      format: imgFormat,
      darkTheme: effectiveDark,
      siteBase,
      previewScale: 0.55,
    })
      .then((url) => {
        if (!cancelled) setPreviewUrl(url);
      })
      .catch((err) => {
        console.error('Erro ao gerar prévia do comparativo Previsto x Realizado:', err);
      })
      .finally(() => {
        if (!cancelled) setRenderingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataset, imgFormat, effectiveDark, siteBase]);

  const handleDownload = async (fmt: InstagramFormat) => {
    setDownloadingFmt(fmt);
    setDownloadDone(null);
    try {
      await exportForecastVsObservedPng({
        dataset,
        format: fmt,
        darkTheme: effectiveDark,
        siteBase,
      });
      setDownloadDone(
        fmt === 'story' ? 'Imagem Stories 9:16 salva em Ultra HD!' : 'Imagem Post 4:5 salva em Ultra HD!'
      );
      window.setTimeout(() => setDownloadDone(null), 3500);
    } catch (err) {
      console.error('Erro ao baixar imagem Previsto x Realizado:', err);
    } finally {
      setDownloadingFmt(null);
    }
  };

  return (
    <div className="pt-6 border-t border-[#E5E5E5] dark:border-[#233354] space-y-5">
      {/* Cabeçalho + Controles da Imagem Comparativa */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
              Previsto × Realizado — Todas as Variáveis
            </h3>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[#FF8244]">
              {dataset.periodBadge}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
            Comparativo entre o que estava previsto (INMET/CPTEC/Open-Meteo) e o que realmente aconteceu nas estações aprovadas no controle de qualidade.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Formato */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[11px] font-mono">
            <button
              type="button"
              onClick={() => setImgFormat('post')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                imgFormat === 'post'
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]'
                  : 'text-slate-600 dark:text-[#E5E5E5]/75'
              }`}
            >
              <Square className="w-3 h-3" />
              Post 4:5
            </button>
            <button
              type="button"
              onClick={() => setImgFormat('story')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                imgFormat === 'story'
                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]'
                  : 'text-slate-600 dark:text-[#E5E5E5]/75'
              }`}
            >
              <Smartphone className="w-3 h-3" />
              Stories 9:16
            </button>
          </div>

          {/* Tema da imagem */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[11px] font-mono">
            {(
              [
                { id: 'auto', label: 'Site' },
                { id: 'light', label: 'Claro' },
                { id: 'dark', label: 'Escuro' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setImgTheme(opt.id)}
                className={`px-2 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                  imgTheme === opt.id
                    ? 'bg-[#FF8244] text-[#000000]'
                    : 'text-slate-600 dark:text-[#E5E5E5]/75'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Botão Baixar Ultra HD */}
          <button
            type="button"
            disabled={downloadingFmt !== null}
            onClick={() => handleDownload(imgFormat)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#FF8244] text-[#000000] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {downloadingFmt ? 'Gerando PNG...' : `Baixar ${imgFormat === 'story' ? 'Stories' : 'Post'} Ultra HD`}
            </span>
          </button>
        </div>
      </div>

      {downloadDone && (
        <div className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{downloadDone}</span>
        </div>
      )}

      {/* Cards Interativos das 6 Variáveis */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {dataset.variables.map((v) => (
          <div
            key={v.id}
            className="rounded-xl p-3.5 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5"
            style={{ borderLeftWidth: '4px', borderLeftColor: v.accentHex }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <VariableIcon id={v.id} />
                <span className="text-xs font-display font-bold text-[#14213D] dark:text-white truncate">
                  {v.label}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold border whitespace-nowrap ${statusPillClass(v.status)}`}
              >
                {v.statusLabel}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 font-mono">
              <div className="rounded-lg bg-white dark:bg-[#0D1526] border border-[#E5E5E5] dark:border-[#233354] px-2.5 py-1.5">
                <span className="text-[9.5px] uppercase text-slate-500 dark:text-[#E5E5E5]/60 block">Previsto</span>
                <strong className="text-xs sm:text-sm text-[#14213D] dark:text-white tabular-nums">
                  {v.forecastDisplay}
                </strong>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#0D1526] border border-[#FF8244]/50 px-2.5 py-1.5">
                <span className="text-[9.5px] uppercase text-[#FF8244] block">Realizado</span>
                <strong className="text-xs sm:text-sm text-[#14213D] dark:text-white tabular-nums">
                  {v.observedDisplay}
                </strong>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono">
              <span className="font-bold text-[#14213D] dark:text-white">Δ {v.deltaDisplay}</span>
              <span className="text-slate-500 dark:text-[#E5E5E5]/65 truncate" title={v.fullDayForecastNote || v.detailLine}>
                {v.fullDayForecastNote || v.detailLine}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Imagem Comparativa Gerada ao Vivo (Pronta para Baixar / Compartilhar) */}
      <div className="rounded-xl p-3.5 sm:p-4 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#FF8244]" />
            <span className="text-xs font-display font-bold text-[#14213D] dark:text-white">
              Imagem Comparativa ({imgFormat === 'story' ? 'Stories 9:16' : 'Post Feed 4:5'})
            </span>
          </div>
          <span className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            {dataset.approvedStationsCount}/{dataset.totalEvaluatedStations} estações aprovadas no QC
            {dataset.excludedStationNotes.length > 0 ? ` · Excluídas: ${dataset.excludedStationNotes.join(', ')}` : ''}
          </span>
        </div>

        <div className="flex justify-center">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={`Comparativo Previsto x Realizado — Rio das Ostras (${dataset.dateBr})`}
              className={`rounded-xl border border-[#E5E5E5] dark:border-[#233354] shadow-md object-contain bg-white dark:bg-[#05080F] ${
                imgFormat === 'story' ? 'max-h-[560px] w-auto' : 'max-h-[540px] w-auto'
              }`}
            />
          ) : (
            <div className="w-full h-64 rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#233354] flex items-center justify-center text-xs font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              {renderingPreview ? 'Renderizando imagem comparativa...' : 'Aguardando dados para gerar imagem.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
