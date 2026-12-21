import React from 'react';
import {
  AlertTriangle,
  Building2,
  ExternalLink,
  HeartPulse,
  Info,
  ShieldCheck,
  ThermometerSun,
} from 'lucide-react';
import type { ClimaSaudeEhfDataset, ClimaSaudeEhfDia } from '../services/siteData';

interface LocalStationsSummary {
  dias_observados_base?: number | null;
  t30d_estacoes_media_c?: number | null;
  hoje?: {
    t3d_media_c?: number | null;
    tmax_3d_media_c?: number | null;
    ehi_sig?: number | null;
    ehi_accl?: number | null;
  } | null;
}

interface ClimaSaudeEhfSectionProps {
  data: ClimaSaudeEhfDataset | null;
  localStations?: LocalStationsSummary | null;
}

const EHF_STYLE: Record<
  string,
  { badge: string; border: string; dot: string; label: string }
> = {
  Normal: {
    badge: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35',
    border: 'border-[#E5E5E5] dark:border-[#233354]',
    dot: '#D6EDC4',
    label: 'Sem excesso',
  },
  Baixo: {
    badge: 'bg-amber-400/20 text-amber-900 dark:text-amber-200 border-amber-500/45',
    border: 'border-amber-400/60 dark:border-amber-500/40',
    dot: '#E7C84A',
    label: 'Baixo',
  },
  Leve: {
    badge: 'bg-amber-400/20 text-amber-900 dark:text-amber-200 border-amber-500/45',
    border: 'border-amber-400/60 dark:border-amber-500/40',
    dot: '#E7C84A',
    label: 'Leve',
  },
  Severo: {
    badge: 'bg-orange-500/20 text-orange-900 dark:text-orange-200 border-orange-500/50',
    border: 'border-orange-500/65 dark:border-orange-500/50',
    dot: '#F97316',
    label: 'Severo',
  },
  Extremo: {
    badge: 'bg-red-600/20 text-red-900 dark:text-red-200 border-red-600/55',
    border: 'border-red-600/70 dark:border-red-500/60',
    dot: '#C62828',
    label: 'Extremo',
  },
};

function fmtNum(v: number | null | undefined, dec = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return Number(v).toFixed(dec).replace('.', ',');
}

function getDayStyle(dia?: Partial<ClimaSaudeEhfDia> | null) {
  const key = dia?.severidade_codigo || 'Normal';
  return EHF_STYLE[key] || EHF_STYLE.Normal;
}

export const ClimaSaudeEhfSection: React.FC<ClimaSaudeEhfSectionProps> = ({
  data,
  localStations,
}) => {
  if (!data) return null;

  const hoje = data.hoje;
  const proximos = data.proximos_dias || [];
  const lim = data.limiares_municipio;
  const cruz = data.cruzamento_portal;
  const ses = data.ses_rj;
  const comp = data.comparativo_fontes;

  const isNationalStale = Boolean(
    data.desatualizado ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'stale_upstream' ||
      data.status_coleta === 'error'
  );
  const sesHasData = Boolean(ses?.disponivel && ses?.hoje);
  const sesIsStale = Boolean(
    ses &&
      (ses.desatualizado ||
        ses.status_coleta === 'degraded_cache' ||
        ses.status_coleta === 'upstream_unavailable' ||
        ses.status_coleta === 'error')
  );

  const sesMaxOrd = Math.max(
    0,
    Number(ses?.hoje?.severidade_ordem || 0),
    ...(ses?.proximos_dias || []).map((d) => Number(d.severidade_ordem || 0))
  );
  const isHigh = Boolean(data.nivel_alto_ativo || (sesHasData && !sesIsStale && sesMaxOrd >= 2));
  const isElevated = Boolean(
    data.nivel_elevado_ativo || (sesHasData && !sesIsStale && sesMaxOrd >= 1)
  );

  const primaryBadgeDay = sesHasData && !sesIsStale ? ses?.hoje : hoje;
  const primaryStyle = getDayStyle(primaryBadgeDay);
  const primarySourceTag =
    sesHasData && !sesIsStale ? 'SES-RJ' : 'EHF/MS';

  const localSupport = cruz?.estacoes_locais_apoio || (localStations
    ? {
        dias_observados_base: localStations.dias_observados_base,
        t30d_estacoes_media_c: localStations.t30d_estacoes_media_c,
        t3d_media_c: localStations.hoje?.t3d_media_c,
        tmax_3d_media_c: localStations.hoje?.tmax_3d_media_c,
      }
    : null);

  return (
    <section
      id="clima-saude-ehf"
      className={`min-w-0 bg-white dark:bg-[#14213D] border rounded-xl p-4 sm:p-6 space-y-4 ${
        isHigh
          ? 'border-orange-500/70 dark:border-orange-500/60 ring-1 ring-orange-500/20'
          : isElevated
            ? 'border-amber-400/60 dark:border-amber-500/40'
            : 'border-[#E5E5E5] dark:border-[#233354]'
      }`}
    >
      {/* Cabeçalho unificado — bloco único de calor/saúde (SES-RJ + Clima e Saúde/MS) */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <HeartPulse className="w-5 h-5 text-[#FF8244] shrink-0" />
            <h2 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
              Saúde Pública — Excesso de Calor (SES-RJ &amp; Clima e Saúde/MS)
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${primaryStyle.badge}`}
            >
              <span
                className="w-2 h-2 rounded-full border border-black/15"
                style={{ backgroundColor: primaryStyle.dot }}
              />
              <span>
                Hoje ({primarySourceTag}): {primaryBadgeDay?.severidade_label || primaryStyle.label}
              </span>
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 mt-1">
            Camada oficial de saúde para Rio das Ostras (IBGE 3304524): painel estadual da SES-RJ como referência principal e EHF nacional do Ministério da Saúde (SVSA/CNIE) como conferência — complementar à sensação térmica e ao protocolo COR-Rio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            Ref. MS: {data.data_referencia_br || '--'} · Coleta: {data.atualizado_em_brt || '--'}
          </span>
          <a
            href={ses?.portal_url || 'https://cisshiny.saude.rj.gov.br/excesso_calor/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-semibold text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>Painel SES-RJ</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <a
            href={data.portal_url || 'https://clima.saude.gov.br/rj/rio-das-ostras?modo=ehf'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-semibold text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>Painel MS (EHF)</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Bloco da Referência Estadual SES-RJ (ativo quando disponível; status transparente quando indisponível na origem) */}
      {ses && (
        <div
          className={`p-3.5 rounded-xl border space-y-2.5 ${
            sesHasData && !sesIsStale
              ? 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354]'
              : 'bg-slate-50/90 dark:bg-[#0B1324]/80 border-slate-300/80 dark:border-[#2A3B60]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="w-4 h-4 text-[#14213D] dark:text-sky-300 shrink-0" />
              <span className="text-xs font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                Referência Estadual — SES-RJ (CIS / MonitoraRJ)
              </span>
              {sesHasData && !sesIsStale ? (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${getDayStyle(ses.hoje).badge}`}
                >
                  <span
                    className="w-2 h-2 rounded-full border border-black/15"
                    style={{ backgroundColor: getDayStyle(ses.hoje).dot }}
                  />
                  {ses.hoje?.severidade_label}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/40">
                  {ses.status_coleta === 'online_pending_parser'
                    ? 'Online (aguardando validação de extração)'
                    : 'Indisponível na origem'}
                </span>
              )}
            </div>
            <span className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
              Verificado em: {ses.ultima_verificacao_brt || data.atualizado_em_brt || '--'}
            </span>
          </div>

          {sesHasData && !sesIsStale && (ses.proximos_dias || []).length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {(ses.proximos_dias || []).map((d) => {
                const st = getDayStyle(d);
                return (
                  <div
                    key={`ses-${d.data_iso}`}
                    className={`p-2.5 rounded-lg bg-white dark:bg-[#14213D] border ${st.border} space-y-1`}
                  >
                    <div className="text-xs font-mono font-bold text-[#14213D] dark:text-white">
                      {d.data_br}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${st.badge}`}
                    >
                      <span
                        className="w-2 h-2 rounded-full border border-black/15"
                        style={{ backgroundColor: st.dot }}
                      />
                      {d.severidade_label}
                    </span>
                    {d.ehf !== null && d.ehf !== undefined && (
                      <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                        EHF: <strong>{fmtNum(d.ehf, 2)}</strong>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex items-start gap-2 text-xs leading-relaxed text-slate-700 dark:text-[#E5E5E5]/80">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
              <div className="space-y-1">
                <p>
                  {ses.nota_status ||
                    'O aplicativo oficial de Excesso de Calor da SES-RJ está temporariamente indisponível na origem. Enquanto não é restabelecido, exibimos abaixo o EHF nacional do Ministério da Saúde como conferência ativa — sem inventar nível estadual.'}
                </p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                  {ses.erro_coleta && <span>Retorno do servidor: {ses.erro_coleta}</span>}
                  {ses.monitora_rj_url && (
                    <a
                      href={ses.monitora_rj_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#FF8244] hover:underline font-sans font-semibold"
                    >
                      MonitoraRJ <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Aviso explícito de divergência quando ambas as fontes estiverem ativas e discordarem */}
      {comp?.ambas_disponiveis && comp?.divergem && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-orange-500/10 border border-orange-500/45 text-orange-950 dark:text-orange-200 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-orange-600 dark:text-orange-300" />
          <div>
            <span className="font-bold">Divergência entre painel estadual e nacional: </span>
            {comp.resumo}
          </div>
        </div>
      )}

      {/* Aviso explícito caso o EHF nacional esteja desatualizado ou a coleta tenha falhado */}
      {isNationalStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/45 text-amber-900 dark:text-amber-200 text-xs sm:text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
          <div>
            <span className="font-bold">Dado do Painel Nacional Clima e Saúde (EHF/MS) desatualizado: </span>
            exibindo o último registro válido obtido em {data.atualizado_em_brt || '--'} (referência {data.data_referencia_br || '--'}, idade aproximada de {fmtNum(data.idade_horas, 1)} h). Não trate este registro como risco confirmado de hoje.
            {data.erro_coleta ? ` Motivo: ${data.erro_coleta}.` : ''}
          </div>
        </div>
      )}

      {/* Linha de Conferência Nacional — EHF Ministério da Saúde (hoje + próximos dias ECMWF) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-[#E5E5E5]/80">
            {sesHasData && !sesIsStale
              ? 'Conferência Nacional — Clima e Saúde / Ministério da Saúde (EHF)'
              : 'Referência Oficial Ativa — Clima e Saúde / Ministério da Saúde (EHF)'}
          </span>
          <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
            Previsão operacional ECMWF · Hoje + até 4 dias
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {proximos.map((d) => {
            const st = getDayStyle(d);
            const isRefDay = d.data_iso === data.data_referencia_iso;
            return (
              <div
                key={d.data_iso}
                className={`p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border ${st.border} space-y-1.5`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-[#14213D] dark:text-white font-mono">
                    {d.data_br}
                  </span>
                  {isRefDay && (
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#FF8244]">
                      Atual
                    </span>
                  )}
                </div>

                <div>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${st.badge}`}
                  >
                    <span
                      className="w-2 h-2 rounded-full border border-black/15"
                      style={{ backgroundColor: st.dot }}
                    />
                    {d.severidade_label}
                  </span>
                </div>

                <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80 space-y-0.5 pt-0.5">
                  <div>
                    EHF: <strong className="text-[#14213D] dark:text-white">{fmtNum(d.ehf, 2)}</strong>
                    {d.ratio_ehf99 != null && (
                      <span className="text-slate-500 dark:text-[#E5E5E5]/60">
                        {' '}
                        ({fmtNum(d.ratio_ehf99, 2)}×)
                      </span>
                    )}
                  </div>
                  <div>
                    ECMWF: {fmtNum(d.tmin_c, 1)}° a {fmtNum(d.tmax_c, 1)}°C
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/60">
                    Média: {fmtNum(d.tmean_c, 1)}°C
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Cruzamento com o site + Explicação simples do EHF */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {cruz?.disponivel && cruz.texto && (
          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-[#E5E5E5]/85">
            <div className="flex items-center gap-1.5 font-bold text-[#14213D] dark:text-white">
              <ThermometerSun className="w-4 h-4 text-[#FF8244]" />
              <span>Leitura integrada (Saúde × Sensação Térmica &amp; Avisos)</span>
            </div>
            <p>{cruz.texto}</p>
            {localSupport && (localSupport.t30d_estacoes_media_c != null || localSupport.t3d_media_c != null) && (
              <p className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 pt-1 border-t border-[#E5E5E5] dark:border-[#233354]">
                Apoio das estações locais ({localSupport.dias_observados_base ?? 30}d): média 30d = {fmtNum(localSupport.t30d_estacoes_media_c, 1)}°C · média 3d = {fmtNum(localSupport.t3d_media_c, 1)}°C (Tmáx 3d {fmtNum(localSupport.tmax_3d_media_c, 1)}°C).
              </p>
            )}
          </div>
        )}

        <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-[#E5E5E5]/85">
          <div className="flex items-center gap-1.5 font-bold text-[#14213D] dark:text-white">
            <Info className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>O que o EHF mede em Rio das Ostras</span>
          </div>
          <p>
            {cruz?.explicacao_ehf_vs_sensacao ||
              'O Fator de Excesso de Calor (EHF) avalia o calor acumulado em 3 dias seguidos (incluindo noites quentes) em comparação ao histórico de Rio das Ostras e aos últimos 30 dias.'}
          </p>
          {lim && (
            <p className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              Limiares oficiais: T média p95 = {fmtNum(lim.tmean_p95_c, 1)}°C · EHF99 = {fmtNum(lim.ehf99, 2)} · GeoSES = {fmtNum(lim.geoses, 3)}.
            </p>
          )}
        </div>
      </div>

      {/* Escala oficial + Créditos */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-600 dark:text-[#E5E5E5]/75">Escala oficial EHF99:</span>
          {(data.escala_oficial_ehf || []).map((esc) => (
            <span
              key={esc.codigo}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-700 dark:text-[#E5E5E5]/85 font-mono"
            >
              <span
                className="w-2.5 h-2.5 rounded-full border border-black/15"
                style={{ backgroundColor: esc.cor_hex }}
              />
              <span>{esc.rotulo}</span>
            </span>
          ))}
        </div>
        <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/60">
          Fontes: SES-RJ (CIS · cisshiny.saude.rj.gov.br) &amp; Ministério da Saúde (clima.saude.gov.br)
        </span>
      </div>

      {/* Orientações oficiais (sempre visíveis em nível elevado/alto; discretas em nível normal) */}
      {isElevated && ((ses?.orientacoes_oficiais?.length ? ses.orientacoes_oficiais : data.orientacoes_saude) || []).length > 0 && (
        <div className="p-3.5 rounded-xl bg-orange-50/70 dark:bg-[#0B1324] border border-orange-300 dark:border-orange-500/40 space-y-1.5 text-xs text-slate-800 dark:text-[#E5E5E5]/90">
          <div className="flex items-center gap-1.5 font-bold text-[#9A3412] dark:text-[#FFB085]">
            <ShieldCheck className="w-4 h-4" />
            <span>Orientações oficiais de proteção à saúde no calor</span>
          </div>
          <ul className="list-disc pl-5 space-y-1">
            {(ses?.orientacoes_oficiais?.length ? ses.orientacoes_oficiais : data.orientacoes_saude || []).map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
