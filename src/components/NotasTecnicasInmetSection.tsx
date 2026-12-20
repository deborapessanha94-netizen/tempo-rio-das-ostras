import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Globe2,
  Sparkles,
} from 'lucide-react';
import type { InmetNotasTecnicasDataset } from '../services/siteData';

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

export const NotasTecnicasInmetSection: React.FC<NotasTecnicasInmetSectionProps> = ({
  data,
  onOpenImages,
}) => {
  const [showHistorico, setShowHistorico] = useState(false);

  if (!data) return null;

  const dest = data.nota_destaque_vigente;
  const enos = data.painel_enos;
  const cruz = data.cruzamento_portal;
  const isStale = Boolean(
    data.desatualizado || data.status_coleta === 'degraded_cache' || data.status_coleta === 'error'
  );
  const historico = (data.notas_recentes || []).filter((n) => !dest || n.id !== dest.id);

  return (
    <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-6 space-y-4">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#FF8244]" />
            <h3 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
              Notas Técnicas Oficiais — INMET (RJ &amp; Sudeste)
            </h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/70 mt-1">
            Prognósticos sazonais, painel El Niño/La Niña e notas especiais filtradas por relevância para Rio das Ostras e Sudeste.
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
            <span>Portal INMET</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Alerta se a coleta falhou */}
      {isStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs sm:text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
          <div>
            <span className="font-bold">Notas técnicas não atualizadas na última coleta: </span>
            exibindo o último registro válido obtido do INMET ({data.atualizado_em_brt || '--'}).
            {data.erro_coleta ? ` Motivo: ${data.erro_coleta}.` : ''}
          </div>
        </div>
      )}

      {/* Nota técnica vigente mais relevante */}
      {dest ? (
        <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FF8244]/15 text-[#C2410C] dark:text-[#FFB085] border border-[#FF8244]/40">
                Nota Vigente em Destaque
              </span>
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
                Publicada em {dest.publicado_em_brt || dest.publicado_data_brt}
              </span>
            </div>
            <a
              href={dest.url_pdf}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF8244] hover:underline"
            >
              <span>Abrir PDF oficial ({dest.paginas || '?'} pág.)</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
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
            <span>Crédito: INMET / INPE (portal.inmet.gov.br/notasTecnicas)</span>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-600 dark:text-[#E5E5E5]/75">
          Nenhuma nota técnica vigente com impacto específico para o Rio de Janeiro ou Sudeste no momento. As notas encerradas permanecem disponíveis no histórico abaixo.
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

      {/* Histórico recente (notas encerradas ou de outras regiões) */}
      {historico.length > 0 && (
        <div className="pt-1">
          <button
            onClick={() => setShowHistorico((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#FF8244] cursor-pointer"
          >
            {showHistorico ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>Histórico recente de Notas Técnicas ({historico.length})</span>
          </button>

          {showHistorico && (
            <div className="mt-2.5 divide-y divide-[#E5E5E5] dark:divide-[#233354] rounded-xl border border-[#E5E5E5] dark:border-[#233354] overflow-hidden">
              {historico.slice(0, 8).map((n) => {
                const rb = RELEVANCIA_BADGE[n.relevancia_ro || 'outra_regiao_ou_geral'] || RELEVANCIA_BADGE.outra_regiao_ou_geral;
                return (
                  <div
                    key={n.id}
                    className="p-3 bg-white dark:bg-[#0B1324] flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${rb.cls}`}>
                          {rb.label}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/60">
                          {n.publicado_data_brt}
                        </span>
                        {!n.vigente && (
                          <span className="text-[10px] font-mono text-slate-400">(encerrada/histórico)</span>
                        )}
                      </div>
                      <div className="font-semibold text-[#14213D] dark:text-white truncate">{n.titulo}</div>
                    </div>
                    <a
                      href={n.url_pdf}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF8244] hover:underline shrink-0"
                    >
                      <span>PDF</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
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
