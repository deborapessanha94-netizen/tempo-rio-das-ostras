import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Clock,
  Copy,
  Download,
  Image as ImageIcon,
  Maximize2,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { DailyImageCard, DailyImagesDataset, SITE_BASE } from '../services/siteData';

interface DailyImagesSectionProps {
  data: DailyImagesDataset | null;
  subSection: string;
  onSelectSub: (sub: string) => void;
  onSync?: () => void;
  syncing?: boolean;
}

function formatBytesMb(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'PNG 6K';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(2).replace('.', ',')} MB`;
}

function buildImageUrl(card: DailyImageCard, dataset: DailyImagesDataset | null): string {
  const base = (dataset?._assetBaseUrl || SITE_BASE).replace(/\/+$/, '');
  const rel = card.arquivo_rel.replace(/^\/+/, '');
  const ver = dataset?.atualizado_em_utc || dataset?.slot_key || '';
  return ver ? `${base}/${rel}?v=${encodeURIComponent(ver)}` : `${base}/${rel}`;
}

export const DailyImagesSection: React.FC<DailyImagesSectionProps> = ({
  data,
  subSection,
  onSelectSub,
  onSync,
  syncing = false,
}) => {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadedId, setDownloadedId] = useState<string | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [zoomCard, setZoomCard] = useState<DailyImageCard | null>(null);

  useEffect(() => {
    if (!zoomCard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomCard(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomCard]);

  const allCards = data?.cards || [];
  const diarioCards = allCards.filter((c) => c.categoria === 'diario');
  const alertCards = allCards.filter((c) => c.categoria === 'inmet' || c.categoria === 'marinha');

  const visibleCards =
    subSection === 'diario'
      ? diarioCards
      : subSection === 'alertas-img'
        ? alertCards
        : allCards;

  const handleDownloadLossless = async (card: DailyImageCard) => {
    const url = buildImageUrl(card, data);
    setDownloadingId(card.id);
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objUrl;
      link.download = card.download_filename || `${card.id}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      setDownloadedId(card.id);
      window.setTimeout(() => setDownloadedId((cur) => (cur === card.id ? null : cur)), 2500);
    } catch {
      const link = document.createElement('a');
      link.href = url;
      link.download = card.download_filename || `${card.id}.png`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadAll = async () => {
    for (const card of allCards) {
      await handleDownloadLossless(card);
    }
  };

  const handleShareCard = async (card: DailyImageCard) => {
    const url = buildImageUrl(card, data);
    setSharingId(card.id);
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      const blob = await resp.blob();
      const file = new File([blob], card.download_filename || `${card.id}.png`, { type: 'image/png' });
      const nav: any = window.navigator;
      if (nav?.canShare && nav.canShare({ files: [file] }) && nav.share) {
        await nav.share({
          files: [file],
          title: card.titulo,
          text: card.texto_resumo || `${card.titulo} — TEMPO em Rio das Ostras`,
        });
        return;
      }
      if (nav?.share) {
        await nav.share({
          title: card.titulo,
          text: card.texto_resumo || card.titulo,
          url: window.location.href,
        });
        return;
      }
      await handleDownloadLossless(card);
    } catch {
      // Usuário cancelou ou navegador bloqueou share; fallback discreto para download
    } finally {
      setSharingId(null);
    }
  };

  const handleCopyResumo = async (card: DailyImageCard) => {
    if (!card.texto_resumo) return;
    try {
      await navigator.clipboard.writeText(card.texto_resumo);
      setCopiedId(card.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === card.id ? null : cur)), 2000);
    } catch {}
  };

  const inmetCount = data?.status_fontes?.inmet_ativos ?? allCards.filter((c) => c.categoria === 'inmet').length;
  const marinhaCount =
    data?.status_fontes?.marinha_delta_ativos ?? allCards.filter((c) => c.categoria === 'marinha').length;

  return (
    <div className="space-y-6">
      {/* Cabeçalho Editorial da Aba Imagens Diárias */}
      <section className="rounded-2xl bg-gradient-to-br from-[#14213D] via-[#192B50] to-[#0F1B35] dark:from-[#162749] dark:via-[#12203E] dark:to-[#0A1326] border border-[#1E335E] dark:border-[#2A3E68] text-white p-5 sm:p-7 space-y-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FF8244]/20 text-[#FFBE99] border border-[#FF8244]/40 font-semibold">
                <Sparkles className="w-3 h-3 text-[#FF8244]" />
                {data?.turno_titulo || 'Atualização 06:00 & 18:00 BRT'}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-white/85 border border-white/15">
                {data?.formato_padrao || '3375 × 6000 px · PNG 6K sem perdas'}
              </span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Imagens Diárias Oficiais — {data?.dia_semana ? `${data.dia_semana} ${data.data_alvo_br}` : 'Rio das Ostras'}
            </h1>
            <p className="text-xs sm:text-sm text-white/75 max-w-3xl leading-relaxed">
              Cards prontos em resolução máxima <strong>6K (3375 × 6000 px, formato Stories/WhatsApp 9:16)</strong>, gerados automaticamente no padrão azul da previsão diária e no padrão branco oficial de alertas do <strong>INMET</strong> e da <strong>Marinha (Área Delta)</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSync && (
              <button
                type="button"
                onClick={onSync}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-white transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>Sincronizar</span>
              </button>
            )}
            {allCards.length > 1 && (
              <button
                type="button"
                onClick={handleDownloadAll}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#FF8244] hover:bg-[#ff722c] text-[#0B1324] transition cursor-pointer shadow-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar Todas ({allCards.length})</span>
              </button>
            )}
          </div>
        </div>

        {/* Grade de Agendamento 06h / 18h & Status das Fontes */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-white/12 text-xs">
          <div className="rounded-xl bg-white/6 border border-white/10 px-3.5 py-2.5 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-white/60">
              <Clock className="w-3.5 h-3.5 text-[#FF8244]" />
              <span>Última Geração 6K</span>
            </div>
            <div className="font-semibold text-white tabular-nums">
              {data?.atualizado_em_brt || 'Aguardando geração'}
            </div>
            {data?.boletim_emissao && (
              <div className="text-[11px] text-white/60">Boletim base: {data.boletim_emissao}</div>
            )}
          </div>

          <div className="rounded-xl bg-white/6 border border-white/10 px-3.5 py-2.5 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-white/60">
              <CalendarClock className="w-3.5 h-3.5 text-[#FF8244]" />
              <span>Rotina Automática (Brasília)</span>
            </div>
            <div className="font-semibold text-white">06:00 Manhã (Hoje) · 18:00 Noite (Amanhã)</div>
            <div className="text-[11px] text-white/60">
              Próx. atualização: {data?.proxima_atualizacao_label || '06:00 e 18:00 BRT'}
            </div>
          </div>

          <div className="rounded-xl bg-white/6 border border-white/10 px-3.5 py-2.5 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-white/60">
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF8244]" />
              <span>Cobertura desta Edição</span>
            </div>
            <div className="font-semibold text-white tabular-nums">
              {diarioCards.length} Previsão Diária · {inmetCount} INMET · {marinhaCount} Marinha
            </div>
            <div className="text-[11px] text-white/60">
              Cards de alerta são criados somente com aviso ativo
            </div>
          </div>
        </div>
      </section>

      {/* Filtros Rápidos + Painel de Imagens Prontas */}
      <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-5 sm:p-6 space-y-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
          <div className="flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-[#FF8244]" />
            <h2 className="font-display text-lg font-bold text-[#14213D] dark:text-white">
              Galeria Oficial de Cards ({visibleCards.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'pacote-atual', label: `Todas Prontas (${allCards.length})` },
              { id: 'diario', label: `Previsão Diária (${diarioCards.length})` },
              { id: 'alertas-img', label: `Alertas INMET & Marinha (${alertCards.length})` },
            ].map((tab) => {
              const active =
                tab.id === 'pacote-atual'
                  ? subSection === 'pacote-atual' || subSection === 'all'
                  : subSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectSub(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324]'
                      : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/75 border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {!data && (
          <div className="p-8 text-center rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-dashed border-[#E5E5E5] dark:border-[#233354] text-sm text-slate-500 dark:text-[#E5E5E5]/70">
            Carregando pacote diário de imagens 6K...
          </div>
        )}

        {data && visibleCards.length === 0 && (
          <div className="p-6 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#FF8244] shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm">
              <div className="font-semibold text-[#14213D] dark:text-white">
                {subSection === 'alertas-img'
                  ? 'Nenhum alerta oficial do INMET ou da Marinha (Área Delta) vigente nesta edição'
                  : 'Nenhuma imagem disponível nesta filtragem'}
              </div>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 leading-relaxed">
                Seguindo exatamente a regra da produção automática, os cards de <strong>Alerta - INMET</strong> e <strong>Alerta - MARINHA</strong> só são gerados quando existe aviso ativo para Rio das Ostras (`IBGE 3304524`) ou para a Área Delta.
              </p>
            </div>
          </div>
        )}

        {visibleCards.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {visibleCards.map((card) => {
              const imgUrl = buildImageUrl(card, data);
              const badgeTone =
                card.categoria === 'inmet'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                  : card.categoria === 'marinha'
                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                    : 'bg-[#14213D]/10 dark:bg-white/10 text-[#14213D] dark:text-white border-[#14213D]/20 dark:border-white/20';

              return (
                <article
                  key={card.id}
                  className="rounded-2xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] overflow-hidden flex flex-col justify-between"
                >
                  {/* Topo do Card */}
                  <div className="px-4 pt-4 pb-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className={`px-2.5 py-0.5 rounded-full font-semibold border ${badgeTone}`}>
                        {card.categoria === 'diario'
                          ? 'Previsão Diária · Azul 6K'
                          : card.categoria === 'inmet'
                            ? 'Alerta INMET · 6K'
                            : 'Alerta Marinha · 6K'}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/65 tabular-nums">
                        {card.largura}×{card.altura} · {formatBytesMb(card.tamanho_bytes)}
                      </span>
                    </div>

                    <h3 className="font-display text-base font-bold text-[#14213D] dark:text-white leading-snug">
                      {card.titulo}
                    </h3>
                    {card.subtitulo && (
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">{card.subtitulo}</p>
                    )}
                  </div>

                  {/* Preview 9:16 Fiel ao Template Original */}
                  <div className="px-4">
                    <button
                      type="button"
                      onClick={() => setZoomCard(card)}
                      className="group relative w-full rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#14213D] cursor-zoom-in block shadow-xs"
                      title="Clique para ampliar a imagem 6K em tela cheia"
                    >
                      <img
                        src={imgUrl}
                        alt={card.titulo}
                        className="w-full aspect-[9/16] object-cover transition-transform duration-300 group-hover:scale-[1.015]"
                        loading="lazy"
                      />
                      <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/65 text-white text-[11px] font-semibold backdrop-blur-xs opacity-85 group-hover:opacity-100 transition">
                        <Maximize2 className="w-3 h-3 text-[#FF8244]" />
                        Ampliar 6K
                      </span>
                    </button>
                  </div>

                  {/* Ações & Texto Base */}
                  <div className="p-4 space-y-3">
                    {card.texto_resumo && (
                      <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-3 space-y-2">
                        <p className="line-clamp-3 leading-relaxed">{card.texto_resumo}</p>
                        <button
                          type="button"
                          onClick={() => handleCopyResumo(card)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF8244] hover:underline cursor-pointer"
                        >
                          {copiedId === card.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              <span className="text-emerald-600 dark:text-emerald-400">Texto copiado!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copiar texto do card</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadLossless(card)}
                        disabled={downloadingId === card.id}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] hover:opacity-90 transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {downloadedId === card.id ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>PNG 6K Baixado!</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5" />
                            <span>{downloadingId === card.id ? 'Baixando 6K...' : 'Baixar PNG 6K'}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleShareCard(card)}
                        disabled={sharingId === card.id}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] transition cursor-pointer disabled:opacity-60"
                        title="Compartilhar imagem no WhatsApp ou Instagram"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[#FF8244]" />
                        <span>Enviar</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Rodapé informativo quando não houver alertas INMET/Marinha */}
        {data && (inmetCount === 0 || marinhaCount === 0) && visibleCards.length > 0 && (
          <div className="pt-3 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-[#E5E5E5]/70">
            {inmetCount === 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>
                  <strong>INMET:</strong> nenhum alerta vigente para Rio das Ostras nesta janela (card não emitido).
                </span>
              </span>
            )}
            {marinhaCount === 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>
                  <strong>Marinha (Área Delta):</strong> nenhum aviso de mau tempo ativo nesta janela (card não emitido).
                </span>
              </span>
            )}
          </div>
        )}
      </section>

      {/* Modal Fullscreen 6K */}
      {zoomCard && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-6"
          onClick={() => setZoomCard(null)}
        >
          <div
            className="w-full max-w-2xl flex items-center justify-between gap-3 text-white mb-3 px-1"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <div className="font-display font-bold text-sm sm:text-base truncate">{zoomCard.titulo}</div>
              <div className="text-[11px] font-mono text-white/70 truncate">
                {zoomCard.download_filename} · {zoomCard.largura}×{zoomCard.altura} px
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleDownloadLossless(zoomCard)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF8244] text-[#0B1324] text-xs font-bold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar 6K</span>
              </button>
              <button
                type="button"
                onClick={() => setZoomCard(null)}
                aria-label="Fechar ampliação"
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <img
            src={buildImageUrl(zoomCard, data)}
            alt={zoomCard.titulo}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] w-auto max-w-full rounded-xl shadow-2xl border border-white/15 object-contain"
          />
        </div>
      )}
    </div>
  );
};
