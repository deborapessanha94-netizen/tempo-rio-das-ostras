import React, { useEffect, useMemo, useState } from 'react';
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
  ExternalLink,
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

function buildThumbUrl(card: DailyImageCard, dataset: DailyImagesDataset | null): string {
  if (!card.thumb_rel) return buildImageUrl(card, dataset);
  const base = (dataset?._assetBaseUrl || SITE_BASE).replace(/\/+$/, '');
  const rel = card.thumb_rel.replace(/^\/+/, '');
  const ver = dataset?.atualizado_em_utc || dataset?.slot_key || '';
  return ver ? `${base}/${rel}?v=${encodeURIComponent(ver)}` : `${base}/${rel}`;
}

function getCardBadge(card: DailyImageCard): { label: string; cls: string } {
  const fmtSuffix =
    card.formato === 'post' ? 'Feed 4:5' : card.formato === 'cartao' ? 'Cartão Horizontal' : 'Story 9:16 · 6K';

  switch (card.categoria) {
    case 'diario':
      return {
        label: `Previsão Diária · ${fmtSuffix}`,
        cls: 'bg-[#14213D]/10 dark:bg-white/10 text-[#14213D] dark:text-white border-[#14213D]/20 dark:border-white/20',
      };
    case 'inmet':
      return {
        label: `Alerta INMET · ${fmtSuffix}`,
        cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
      };
    case 'marinha':
      return {
        label: `Alerta Marinha · ${fmtSuffix}`,
        cls: 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30',
      };
    case 'calor':
      return {
        label: `Sensação Térmica · ${fmtSuffix}`,
        cls: 'bg-[#FF8244]/20 text-[#9A3412] dark:text-[#FFBE99] border-[#FF8244]/40',
      };
    case 'vento':
      return {
        label: `${card.titulo.includes('Fortes') ? 'Ventos Fortes' : 'Registro de Ventos'} · ${fmtSuffix}`,
        cls: 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-500/30',
      };
    case 'acumulados':
      return {
        label: `Acumulados 24h · ${fmtSuffix}`,
        cls: 'bg-blue-500/15 text-blue-800 dark:text-blue-300 border-blue-500/30',
      };
    case 'carta_sinotica': {
      const csLbl =
        card.id === 'carta_sinotica_chm_01'
          ? 'Carta Sinótica Marinha (CHM)'
          : card.id === 'carta_sinotica_detalhamento'
            ? 'Detalhamento Sinótico (INMET + CHM)'
            : 'Carta Sinótica INMET';
      return {
        label: `${csLbl} · ${fmtSuffix}`,
        cls: 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-500/30',
      };
    }
    case 'semanal':
      return {
        label: `Panorama Semanal · ${fmtSuffix}`,
        cls: 'bg-blue-600/15 text-blue-800 dark:text-blue-300 border-blue-500/30',
      };
    case 'tecnico_semanal':
      return {
        label: `Carrossel Técnico · ${fmtSuffix}`,
        cls: 'bg-violet-500/15 text-violet-800 dark:text-violet-300 border-violet-500/30',
      };
    case 'balneabilidade':
      return {
        label: `Balneabilidade INEA · ${fmtSuffix}`,
        cls: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'estacao':
      return {
        label: `Mudança de Estação · ${fmtSuffix}`,
        cls: 'bg-amber-500/20 text-amber-900 dark:text-amber-200 border-amber-500/40',
      };
    case 'nota_tecnica':
      return {
        label: `Nota Técnica INMET · ${fmtSuffix}`,
        cls: 'bg-[#FF8244]/20 text-[#9A3412] dark:text-[#FFBE99] border-[#FF8244]/40',
      };
    case 'destaques_mes':
      return {
        label: `Destaques do Mês · ${fmtSuffix}`,
        cls: 'bg-teal-500/15 text-teal-800 dark:text-teal-300 border-teal-500/35',
      };
    case 'mensal':
      return {
        label: `Painel ENOS / Mensal · ${fmtSuffix}`,
        cls: 'bg-purple-500/15 text-purple-800 dark:text-purple-300 border-purple-500/30',
      };
    default:
      return {
        label: `Institucional · ${fmtSuffix}`,
        cls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      };
  }
}

function getPreviewAspectClass(card: DailyImageCard): string {
  if (card.formato === 'cartao' || card.largura > card.altura) {
    return 'aspect-[7/4] object-contain bg-[#283964]';
  }
  if (card.formato === 'post' || Math.abs(card.largura / Math.max(1, card.altura) - 0.8) < 0.08) {
    return 'aspect-[4/5] object-cover';
  }
  return 'aspect-[9/16] object-cover';
}

function resolveCardGroup(card: DailyImageCard): string {
  if (card.grupo) return card.grupo;
  if (['semanal', 'tecnico_semanal'].includes(card.categoria)) return 'semanal_domingo';
  if (card.categoria === 'balneabilidade') return 'balneabilidade';
  if (card.categoria === 'estacao') return 'mudanca_estacao';
  if (card.categoria === 'nota_tecnica') return 'notas_tecnicas_inmet';
  if (card.categoria === 'destaques_mes') return 'destaques_mensais';
  if (card.categoria === 'mensal') return 'mensal_elnino';
  if (card.categoria === 'institucional') return 'institucionais';
  return 'diario_06_18';
}

interface ImageLinkHotspot {
  url: string;
  label: string;
  topPct: number;
  heightPct: number;
  leftPct: number;
  widthPct: number;
}

function getCardInteractiveLink(card: DailyImageCard): ImageLinkHotspot | null {
  const urlMatch = (card.texto_resumo || '').match(/https?:\/\/[^\s]+/);
  if (card.id === 'canal_whatsapp_story') {
    return {
      url: urlMatch ? urlMatch[0] : 'https://whatsapp.com/channel/0029VbEgoPeIt5rwfpbUYI1I',
      label: 'Abrir Canal Oficial no WhatsApp',
      topPct: 85.0,
      heightPct: 3.8,
      leftPct: 15.6,
      widthPct: 68.8,
    };
  }
  if (card.id === 'canal_whatsapp_post') {
    return {
      url: urlMatch ? urlMatch[0] : 'https://whatsapp.com/channel/0029VbEgoPeIt5rwfpbUYI1I',
      label: 'Abrir Canal Oficial no WhatsApp',
      topPct: 85.8,
      heightPct: 4.5,
      leftPct: 20.5,
      widthPct: 59.0,
    };
  }
  return null;
}

function renderResumoWithLinks(text: string): React.ReactNode {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, idx) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={idx}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[#FF8244] font-semibold underline hover:opacity-80 break-all"
      >
        {part}
      </a>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export const DailyImagesSection: React.FC<DailyImagesSectionProps> = ({
  data,
  subSection,
  onSelectSub,
  onSync,
  syncing = false,
}) => {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadingBatch, setDownloadingBatch] = useState<string | null>(null);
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

  const grouped = useMemo(() => {
    const diario = allCards.filter((c) => resolveCardGroup(c) === 'diario_06_18');
    const semanal = allCards.filter((c) => resolveCardGroup(c) === 'semanal_domingo');
    const balneabilidade = allCards.filter((c) => resolveCardGroup(c) === 'balneabilidade');
    const mensalInst = allCards.filter((c) => {
      const g = resolveCardGroup(c);
      return (
        g === 'mudanca_estacao' ||
        g === 'notas_tecnicas_inmet' ||
        g === 'mensal_elnino' ||
        g === 'destaques_mensais' ||
        g === 'institucionais'
      );
    });
    const alertas = allCards.filter((c) => ['inmet', 'marinha', 'vento', 'calor'].includes(c.categoria));
    return { diario, semanal, balneabilidade, mensalInst, alertas };
  }, [allCards]);

  const visibleCards = useMemo(() => {
    if (subSection === 'diario') return grouped.diario;
    if (subSection === 'semanal') return grouped.semanal;
    if (subSection === 'balneabilidade') return grouped.balneabilidade;
    if (subSection === 'mensal-inst') return grouped.mensalInst;
    if (subSection === 'alertas-img') return grouped.alertas;
    return allCards;
  }, [allCards, grouped, subSection]);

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

  const handleDownloadBatch = async (cards: DailyImageCard[], batchId: string) => {
    if (!cards.length) return;
    setDownloadingBatch(batchId);
    try {
      for (const card of cards) {
        await handleDownloadLossless(card);
        await new Promise((r) => window.setTimeout(r, 180));
      }
    } finally {
      setDownloadingBatch(null);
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
      // Usuário cancelou ou navegador bloqueou share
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

  const sf = data?.status_fontes;
  const inmetCount = sf?.inmet_ativos ?? allCards.filter((c) => c.categoria === 'inmet').length;
  const marinhaCount = sf?.marinha_delta_ativos ?? allCards.filter((c) => c.categoria === 'marinha').length;
  const ventoAtivo = sf?.vento_forte_ativo ?? allCards.some((c) => c.categoria === 'vento');
  const calorAtivo = sf?.sensacao_termica_alerta ?? allCards.some((c) => c.categoria === 'calor');

  return (
    <div className="space-y-6">
      {/* Cabeçalho Editorial da Aba Imagens Oficiais */}
      <section className="rounded-2xl bg-gradient-to-br from-[#14213D] via-[#192B50] to-[#0F1B35] dark:from-[#162749] dark:via-[#12203E] dark:to-[#0A1326] border border-[#1E335E] dark:border-[#2A3E68] text-white p-5 sm:p-7 space-y-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FF8244]/20 text-[#FFBE99] border border-[#FF8244]/40 font-semibold">
                <Sparkles className="w-3 h-3 text-[#FF8244]" />
                {data?.turno_titulo || 'Atualização 06:00 & 18:00 BRT'}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-white/85 border border-white/15">
                {data?.formato_padrao || 'Stories 6K (9:16) · Feed 4:5 · Cartão Horizontal'}
              </span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Artes Oficiais do Portal — {data?.dia_semana ? `${data.dia_semana} ${data.data_alvo_br}` : 'Rio das Ostras'}
            </h1>
            <p className="text-xs sm:text-sm text-white/75 max-w-3xl leading-relaxed">
              Central completa em resolução <strong>PNG 6K sem perdas</strong> organizada nos modelos oficiais da página: <strong>Stories 9:16 (3375×6000)</strong>, <strong>Posts Feed 4:5 (3375×4219)</strong> e <strong>Cartão Horizontal</strong>, alimentados automaticamente pelos dados ao vivo do site.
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
            {visibleCards.length > 1 && (
              <button
                type="button"
                onClick={() => handleDownloadBatch(visibleCards, 'visible')}
                disabled={downloadingBatch !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#FF8244] hover:bg-[#ff722c] text-[#0B1324] transition cursor-pointer shadow-xs disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {downloadingBatch === 'visible'
                    ? 'Baixando...'
                    : subSection === 'pacote-atual' || subSection === 'all'
                      ? `Baixar Todas (${visibleCards.length})`
                      : `Baixar Selecionadas (${visibleCards.length})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Grade de Agendamento & Cobertura */}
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
              <span>Frequências Automáticas (BRT)</span>
            </div>
            <div className="font-semibold text-white">Diárias 06h/18h · Semanais Dom · Mensal 1x</div>
            <div className="text-[11px] text-white/60">
              Próx. janela diária: {data?.proxima_atualizacao_label || '06:00 e 18:00 BRT'}
            </div>
          </div>

          <div className="rounded-xl bg-white/6 border border-white/10 px-3.5 py-2.5 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-white/60">
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF8244]" />
              <span>Cobertura Disponível Agora</span>
            </div>
            <div className="font-semibold text-white tabular-nums">
              {grouped.diario.length} Diárias · {grouped.semanal.length} Domingo · {grouped.balneabilidade.length} Baln. · {grouped.mensalInst.length} Mensal/Inst.
            </div>
            <div className="text-[11px] text-white/60">
              Alertas (INMET, Marinha, Calor ≥32°C) são condicionais
            </div>
          </div>
        </div>
      </section>

      {/* Filtros Rápidos + Galeria */}
      <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-5 sm:p-6 space-y-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
          <div className="flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-[#FF8244]" />
            <h2 className="font-display text-lg font-bold text-[#14213D] dark:text-white">
              Galeria Oficial 6K ({visibleCards.length})
            </h2>
          </div>

          <div className="w-full rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] px-3.5 py-2.5 text-xs text-slate-700 dark:text-[#E5E5E5]/90 leading-relaxed mb-1">
            <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
            aqui estão os cartões oficiais prontos para compartilhar no WhatsApp/Instagram. A prévia carrega leve (~200 KB) e o download mantém o PNG 6K original em máxima definição.
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'pacote-atual', label: `Todas (${allCards.length})` },
              { id: 'diario', label: `Diárias 06h/18h (${grouped.diario.length})` },
              { id: 'semanal', label: `Domingo (${grouped.semanal.length})` },
              { id: 'balneabilidade', label: `Balneabilidade (${grouped.balneabilidade.length})` },
              { id: 'mensal-inst', label: `Mensal & Inst. (${grouped.mensalInst.length})` },
            ].map((tab) => {
              const active =
                tab.id === 'pacote-atual'
                  ? subSection === 'pacote-atual' || subSection === 'all' || !subSection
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
            Carregando acervo oficial de imagens 6K...
          </div>
        )}

        {data && visibleCards.length === 0 && (
          <div className="p-6 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#FF8244] shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm">
              <div className="font-semibold text-[#14213D] dark:text-white">
                Nenhuma arte nesta filtragem no momento
              </div>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 leading-relaxed">
                Cards condicionais (Alertas INMET, Marinha e Sensação Térmica ≥ 32°C) só aparecem quando o critério meteorológico está ativo para Rio das Ostras.
              </p>
            </div>
          </div>
        )}

        {visibleCards.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 items-start">
            {visibleCards.map((card, cardIdx) => {
              const thumbUrl = buildThumbUrl(card, data);
              const badge = getCardBadge(card);
              const aspectCls = getPreviewAspectClass(card);

              return (
                <article
                  key={card.id}
                  className="rounded-2xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] overflow-hidden flex flex-col justify-between"
                >
                  {/* Topo do Card */}
                  <div className="px-4 pt-4 pb-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className={`px-2.5 py-0.5 rounded-full font-semibold border ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/65 tabular-nums">
                        {card.largura}×{card.altura} · {formatBytesMb(card.tamanho_bytes)}
                      </span>
                    </div>

                    <h3 className="font-display text-base font-bold text-[#14213D] dark:text-white leading-snug">
                      {card.titulo}
                    </h3>
                    {card.subtitulo && (
                      <p
                        className={`text-xs ${
                          card.categoria === 'carta_sinotica' && (sf?.carta_sinotica_desatualizada || card.subtitulo.startsWith('⚠'))
                            ? 'text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5 font-medium'
                            : 'text-slate-500 dark:text-[#E5E5E5]/70'
                        }`}
                      >
                        {card.subtitulo}
                      </p>
                    )}
                  </div>

                  {/* Preview Fiel ao Formato Nativo (9:16 Story, 4:5 Post ou Horizontal Cartão) */}
                  {(() => {
                    const hotspot = getCardInteractiveLink(card);
                    return (
                      <div className="px-4">
                        <div className="group relative w-full rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#283964] shadow-xs">
                          <button
                            type="button"
                            onClick={() => setZoomCard(card)}
                            className="w-full cursor-zoom-in block"
                            title="Clique para ampliar em tela cheia (6K)"
                          >
                            <img
                              src={thumbUrl}
                              alt={card.titulo}
                              className={`w-full ${aspectCls} transition-transform duration-300 group-hover:scale-[1.01]`}
                              loading={cardIdx < 3 ? 'eager' : 'lazy'}
                              decoding="async"
                            />
                            <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/65 text-white text-[11px] font-semibold backdrop-blur-xs opacity-85 group-hover:opacity-100 transition">
                              <Maximize2 className="w-3 h-3 text-[#FF8244]" />
                              Ampliar 6K
                            </span>
                          </button>

                          {hotspot && (
                            <a
                              href={hotspot.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title={hotspot.label}
                              aria-label={hotspot.label}
                              style={{
                                top: `${hotspot.topPct}%`,
                                height: `${hotspot.heightPct}%`,
                                left: `${hotspot.leftPct}%`,
                                width: `${hotspot.widthPct}%`,
                              }}
                              className="absolute z-10 rounded-lg cursor-pointer ring-1 ring-transparent hover:ring-[#25D366] hover:bg-[#25D366]/15 transition-all"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Ações & Texto Base */}
                  <div className="p-4 space-y-3">
                    {card.texto_resumo && (
                      <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-3 space-y-2">
                        <p className="line-clamp-3 leading-relaxed">{renderResumoWithLinks(card.texto_resumo)}</p>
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

                      {(() => {
                        const hotspot = getCardInteractiveLink(card);
                        if (!hotspot) return null;
                        return (
                          <a
                            href={hotspot.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white border border-[#25D366]/60 hover:border-[#25D366] hover:text-[#15803D] dark:hover:text-[#4ADE80] transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5 text-[#25D366]" />
                            <span>Abrir Canal Oficial no WhatsApp</span>
                          </a>
                        );
                      })()}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Rodapé de Monitoramento das Regras Condicionais */}
        {data && (
          <div className="pt-3 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-[#E5E5E5]/70">
            <span className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${inmetCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
              <span>
                <strong>INMET:</strong>{' '}
                {inmetCount > 0 ? `${inmetCount} alerta(s) ativo(s)` : 'nenhum alerta vigente (não emitido)'}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${marinhaCount > 0 ? 'bg-sky-500' : 'bg-emerald-500'}`} />
              <span>
                <strong>Marinha (Área Delta):</strong>{' '}
                {marinhaCount > 0 ? `${marinhaCount} aviso(s) ativo(s)` : 'nenhum aviso vigente (não emitido)'}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${ventoAtivo ? 'bg-cyan-500' : 'bg-slate-400'}`} />
              <span>
                <strong>Registro de Ventos:</strong>{' '}
                {ventoAtivo ? 'maior pico diário emitido' : 'aguardando leitura da rede'}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${calorAtivo ? 'bg-[#FF8244]' : 'bg-emerald-500'}`} />
              <span>
                <strong>Sensação Térmica:</strong>{' '}
                {calorAtivo ? 'alerta de calor (IC ≥ 32°C) ativo' : 'conforto térmico (não emitido)'}
              </span>
            </span>

            {sf?.carta_sinotica_gerada && (
              <span className="inline-flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${sf.carta_sinotica_desatualizada || sf.carta_sinotica_bloqueada_cf ? 'bg-amber-500' : 'bg-indigo-500'}`} />
                <span>
                  <strong>Carta Sinótica {sf.carta_sinotica_fonte || 'INMET'} (00HMG/12HMG):</strong>{' '}
                  {sf.carta_sinotica_desatualizada || sf.carta_sinotica_bloqueada_cf
                    ? `${(sf.carta_sinotica_ref || 'cache').replace('Carta Sinótica CHM - ', '')} (bloqueio Cloudflare CHM p/ coleta automática)`
                    : (sf.carta_sinotica_ref || 'atualizada').replace('Carta Sinótica CHM - ', '')}
                </span>
              </span>
            )}

            {sf?.balneabilidade_boletim && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>
                  <strong>INEA Balneabilidade:</strong> {sf.balneabilidade_boletim}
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

          {(() => {
            const hotspot = getCardInteractiveLink(zoomCard);
            return (
              <div
                className="relative inline-block max-h-[85vh] max-w-full"
                onClick={(e) => e.stopPropagation()}
              >
                <img
                  src={buildImageUrl(zoomCard, data)}
                  alt={zoomCard.titulo}
                  className="max-h-[85vh] w-auto max-w-full rounded-xl shadow-2xl border border-white/15 object-contain block"
                />
                {hotspot && (
                  <a
                    href={hotspot.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={hotspot.label}
                    aria-label={hotspot.label}
                    style={{
                      top: `${hotspot.topPct}%`,
                      height: `${hotspot.heightPct}%`,
                      left: `${hotspot.leftPct}%`,
                      width: `${hotspot.widthPct}%`,
                    }}
                    className="absolute z-10 rounded-xl cursor-pointer ring-2 ring-transparent hover:ring-[#25D366] hover:bg-[#25D366]/15 transition-all"
                  />
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
