import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Globe2,
  Link2,
  Newspaper,
  Sparkles,
} from 'lucide-react';
import type { InmetNotaTecnicaItem, InmetNotasTecnicasDataset } from '../services/siteData';

interface NotasTecnicasInmetSectionProps {
  data: InmetNotasTecnicasDataset | null;
  onOpenImages?: () => void;
}

const RELEVANCIA_BADGE: Record<string, { label: string; cls: string }> = {
  rj_direto: {
    label: 'RJ / Região',
    cls: 'bg-[#FF8244]/15 text-[#C2410C] dark:text-[#FFB085] border-[#FF8244]/40',
  },
  sudeste: {
    label: 'Sudeste',
    cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
  },
  outra_regiao_ou_geral: {
    label: 'Outra região',
    cls: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
  },
};

const TIPO_EDITORIAL_BADGE: Record<string, { label: string; cls: string }> = {
  nota_tecnica: {
    label: 'Nota Técnica',
    cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/35',
  },
  informativo: {
    label: 'Informativo',
    cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
  },
};

function getEditorialBadge(item: InmetNotaTecnicaItem) {
  const key = item.tipo_editorial === 'informativo' ? 'informativo' : 'nota_tecnica';
  return TIPO_EDITORIAL_BADGE[key];
}

export const NotasTecnicasInmetSection: React.FC<NotasTecnicasInmetSectionProps> = ({
  data,
  onOpenImages,
}) => {
  const [showHistorico, setShowHistorico] = useState(false);
  const [filtroTipo, setFiltroTipo] = useState<'todos' | 'nota_tecnica' | 'informativo'>('todos');

  if (!data) return null;

  const dest = data.destaque_editorial_vigente || data.nota_destaque_vigente || null;
  const infoVigente =
    data.informativo_vigente && (!dest || data.informativo_vigente.id !== dest.id)
      ? data.informativo_vigente
      : null;
  const enos = data.painel_enos;
  const cruz = data.cruzamento_portal;
  const isStale = Boolean(
    data.desatualizado ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'partial_cache' ||
      data.status_coleta === 'error'
  );

  const historicoBase = (data.notas_recentes || []).filter((n) => !dest || n.id !== dest.id);
  const historicoFiltrado = historicoBase.filter((n) => {
    if (filtroTipo === 'todos') return true;
    const te = n.tipo_editorial === 'informativo' ? 'informativo' : 'nota_tecnica';
    return te === filtroTipo;
  });

  const destBadge = dest ? getEditorialBadge(dest) : null;
  const destIsInfo = dest?.tipo_editorial === 'informativo';
  const destLinks =
    dest?.links_oficiais && dest.links_oficiais.length > 0
      ? dest.links_oficiais
      : dest
        ? [
            {
              tipo_editorial: dest.tipo_editorial || 'nota_tecnica',
              tipo_editorial_label: dest.tipo_editorial_label || (destIsInfo ? 'Informativo' : 'Nota Técnica'),
              titulo: dest.titulo,
              url_pdf: dest.url_pdf,
              publicado_data_brt: dest.publicado_data_brt || '',
            },
          ]
        : [];

  return (
    <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-6 space-y-4">
      {/* Cabeçalho Editorial Unificado */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#FF8244]" />
            <h3 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
              Notas Técnicas &amp; Informativos — INMET (RJ &amp; Sudeste)
            </h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/70 mt-1">
            Análises técnicas dos meteorologistas e informativos semanais oficiais, filtrados por relevância para Rio das Ostras e deduplicados quando tratam do mesmo episódio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenImages && (
            <button
              onClick={onOpenImages}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] text-xs font-semibold cursor-pointer hover:opacity-90 transition-opacity"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ver Artes 6K</span>
            </button>
          )}
          <a
            href={data.portal_url || 'https://portal.inmet.gov.br/notasTecnicas'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-medium text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>Notas Técnicas</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <a
            href={data.portal_informativos_url || 'https://portal.inmet.gov.br/informativos'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-medium text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>Informativos</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Alerta se a coleta falhou ou ficou parcial */}
      {isStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs sm:text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
          <div>
            <span className="font-bold">Comunicados INMET não atualizados integralmente na última coleta: </span>
            exibindo o último registro válido obtido do INMET ({data.atualizado_em_brt || '--'}).
            {data.erro_coleta ? ` Motivo: ${data.erro_coleta}.` : ''}
          </div>
        </div>
      )}

      {/* Item editorial vigente mais relevante (Nota Técnica ou Informativo) */}
      {dest ? (
        <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FF8244]/15 text-[#C2410C] dark:text-[#FFB085] border border-[#FF8244]/40">
                {destIsInfo ? 'Informativo Vigente em Destaque' : 'Nota Vigente em Destaque'}
              </span>
              {destBadge && (
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${destBadge.cls}`}>
                  {destBadge.label}
                </span>
              )}
              {dest.deduplicacao?.ativo && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/35">
                  <Link2 className="w-3 h-3" />
                  <span>Nota + Informativo unificados</span>
                </span>
              )}
              {dest.relevancia_ro && RELEVANCIA_BADGE[dest.relevancia_ro] && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                    RELEVANCIA_BADGE[dest.relevancia_ro].cls
                  }`}
                >
                  {RELEVANCIA_BADGE[dest.relevancia_ro].label}
                </span>
              )}
              <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                {destIsInfo ? 'Publicado' : 'Publicada'} em {dest.publicado_em_brt || dest.publicado_data_brt}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {destLinks.map((lnk, idx) => (
                <a
                  key={`${lnk.url_pdf}-${idx}`}
                  href={lnk.url_pdf}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF8244] hover:underline"
                >
                  <span>
                    {destLinks.length > 1
                      ? `PDF ${lnk.tipo_editorial_label}`
                      : `Abrir PDF oficial (${dest.paginas || '?'} pág.)`}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              ))}
            </div>
          </div>

          <div>
            <h4 className="text-sm sm:text-base font-bold text-[#14213D] dark:text-white">{dest.titulo}</h4>
            <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/70 mt-0.5">
              Validade: <strong>{dest.validade_label}</strong>
              {dest.sistemas?.length ? ` · Sistemas: ${dest.sistemas.join(', ')}` : ''}
            </div>
          </div>

          <p className="text-xs sm:text-sm text-[#14213D] dark:text-[#E5E5E5]/90 leading-relaxed">
            {dest.resumo_regiao}
          </p>

          {cruz?.disponivel && cruz.texto && (
            <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
              <strong className="text-[#14213D] dark:text-white">Cruzamento com o portal (avisos, carta sinótica e previsão): </strong>
              {cruz.texto}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 pt-1">
            <span>Regiões citadas: {(dest.regioes_citadas || []).join(', ')}</span>
            <span>
              Crédito: INMET ({destIsInfo ? 'portal.inmet.gov.br/informativos' : 'portal.inmet.gov.br/notasTecnicas'})
            </span>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-600 dark:text-[#E5E5E5]/75">
          Nenhuma nota técnica ou informativo vigente com impacto específico para o Rio de Janeiro ou Sudeste no momento. Os comunicados encerrados permanecem disponíveis no histórico abaixo.
        </div>
      )}

      {/* Informativo Semanal vigente complementar (quando o destaque principal for uma Nota Técnica sazonal) */}
      {infoVigente && (
        <div className="p-3.5 sm:p-4 rounded-xl bg-emerald-50/60 dark:bg-[#0B1324] border border-emerald-200 dark:border-emerald-500/30 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Newspaper className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
                Informativo Vigente da Semana
              </span>
              {infoVigente.relevancia_ro && RELEVANCIA_BADGE[infoVigente.relevancia_ro] && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                    RELEVANCIA_BADGE[infoVigente.relevancia_ro].cls
                  }`}
                >
                  {RELEVANCIA_BADGE[infoVigente.relevancia_ro].label}
                </span>
              )}
              <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                {infoVigente.publicado_data_brt} · {infoVigente.validade_label}
              </span>
            </div>
            <a
              href={infoVigente.url_pdf}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
            >
              <span>PDF do Informativo</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
          <div className="text-xs font-bold text-[#14213D] dark:text-white">{infoVigente.titulo}</div>
          <p className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
            {infoVigente.resumo_regiao}
          </p>
        </div>
      )}

      {/* Faixa compacta de Tendência Climática ENOS (El Niño / La Niña) */}
      {enos?.disponivel && (
        <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-[#0B1324] border border-sky-200 dark:border-sky-500/30 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#14213D] dark:text-white">
              <Globe2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>
                Painel ENOS (El Niño / La Niña): <span className="text-[#C2410C] dark:text-[#FFB085]">{enos.fase}</span>
                {enos.anomalia_nino34 ? ` · Niño 3.4: ${enos.anomalia_nino34}` : ''}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              Nota de {enos.fonte_nota_data_curta || '--'}
            </span>
          </div>
          {enos.intensidade_tendencia && (
            <p className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
              {enos.intensidade_tendencia}.{' '}
              <span className="text-slate-500 dark:text-[#E5E5E5]/65">
                (Tendência climática sazonal, não previsão do dia.)
              </span>
            </p>
          )}
        </div>
      )}

      {/* Lista editorial recente unificada (Notas Técnicas + Informativos) */}
      {historicoBase.length > 0 && (
        <div className="pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              onClick={() => setShowHistorico((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#FF8244] cursor-pointer"
            >
              {showHistorico ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              <span>Histórico editorial recente — Notas &amp; Informativos ({historicoBase.length})</span>
            </button>

            {showHistorico && (
              <div className="flex items-center gap-1 text-[11px]">
                {(
                  [
                    ['todos', 'Todos'],
                    ['nota_tecnica', 'Notas Técnicas'],
                    ['informativo', 'Informativos'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setFiltroTipo(k)}
                    className={`px-2 py-0.5 rounded-full border cursor-pointer transition-colors ${
                      filtroTipo === k
                        ? 'bg-[#14213D] text-white dark:bg-[#FF8244] dark:text-[#000000] border-transparent font-semibold'
                        : 'border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/70 hover:border-[#FF8244]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>

          {showHistorico && (
            <div className="mt-2.5 divide-y divide-[#E5E5E5] dark:divide-[#233354] rounded-xl border border-[#E5E5E5] dark:border-[#233354] overflow-hidden">
              {historicoFiltrado.slice(0, 10).map((n) => {
                const rb = RELEVANCIA_BADGE[n.relevancia_ro || 'outra_regiao_ou_geral'] || RELEVANCIA_BADGE.outra_regiao_ou_geral;
                const tb = getEditorialBadge(n);
                const links = n.links_oficiais && n.links_oficiais.length > 0 ? n.links_oficiais : [{
                  tipo_editorial: n.tipo_editorial || 'nota_tecnica',
                  tipo_editorial_label: tb.label,
                  titulo: n.titulo,
                  url_pdf: n.url_pdf,
                  publicado_data_brt: n.publicado_data_brt || '',
                }];
                return (
                  <div
                    key={n.id}
                    className="p-3 bg-white dark:bg-[#0B1324] flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${tb.cls}`}>
                          {tb.label}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${rb.cls}`}>
                          {rb.label}
                        </span>
                        {n.deduplicacao?.ativo && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold border bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35">
                            2 fontes
                          </span>
                        )}
                        <span className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/60">
                          {n.publicado_data_brt}
                        </span>
                        {n.vigente ? (
                          <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold">(vigente)</span>
                        ) : (
                          <span className="text-[10px] font-mono text-slate-400">(encerrado/histórico)</span>
                        )}
                      </div>
                      <div className="font-semibold text-[#14213D] dark:text-white truncate">{n.titulo}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {links.map((lnk, idx) => (
                        <a
                          key={`${lnk.url_pdf}-${idx}`}
                          href={lnk.url_pdf}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF8244] hover:underline"
                        >
                          <span>{links.length > 1 ? lnk.tipo_editorial_label : 'PDF'}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
