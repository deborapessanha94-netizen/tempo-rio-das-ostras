import React from 'react';
import {
  AlertTriangle,
  ExternalLink,
  HeartPulse,
  Info,
  ShieldCheck,
  ThermometerSun,
} from 'lucide-react';
import type { ClimaSaudeEhfDataset, ClimaSaudeEhfDia } from '../services/siteData';

interface ClimaSaudeEhfSectionProps {
  data: ClimaSaudeEhfDataset | null;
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

function getDayStyle(dia?: ClimaSaudeEhfDia | null) {
  const key = dia?.severidade_codigo || 'Normal';
  return EHF_STYLE[key] || EHF_STYLE.Normal;
}

export const ClimaSaudeEhfSection: React.FC<ClimaSaudeEhfSectionProps> = ({ data }) => {
  if (!data) return null;

  const hoje = data.hoje;
  const proximos = data.proximos_dias || [];
  const lim = data.limiares_municipio;
  const cruz = data.cruzamento_portal;
  const isStale = Boolean(
    data.desatualizado ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'stale_upstream' ||
      data.status_coleta === 'error'
  );
  const isHigh = Boolean(data.nivel_alto_ativo);
  const isElevated = Boolean(data.nivel_elevado_ativo);
  const hojeStyle = getDayStyle(hoje);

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
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <HeartPulse className="w-5 h-5 text-[#FF8244] shrink-0" />
            <h2 className="text-base sm:text-lg font-bold text-[#14213D] dark:text-white">
              Painel Clima e Saúde — Excesso de Calor (EHF)
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${hojeStyle.badge}`}
            >
              <span
                className="w-2 h-2 rounded-full border border-black/15"
                style={{ backgroundColor: hojeStyle.dot }}
              />
              <span>Hoje: {hoje?.severidade_label || hojeStyle.label}</span>
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 mt-1">
            Monitoramento oficial de saúde pública do Ministério da Saúde (SVSA/CNIE) para Rio das Ostras (IBGE 3304524) — camada complementar à sensação térmica e ao protocolo COR-Rio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            Ref.: {data.data_referencia_br || '--'} · Coleta: {data.atualizado_em_brt || '--'}
          </span>
          <a
            href={data.portal_url || 'https://clima.saude.gov.br/rj/rio-das-ostras?modo=ehf'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-xs font-semibold text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>Painel oficial</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Aviso explícito caso o dado esteja desatualizado ou a coleta tenha falhado */}
      {isStale && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/45 text-amber-900 dark:text-amber-200 text-xs sm:text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
          <div>
            <span className="font-bold">Dado do Painel Clima e Saúde (EHF) desatualizado: </span>
            exibindo o último registro válido obtido em {data.atualizado_em_brt || '--'} (referência {data.data_referencia_br || '--'}, idade aproximada de {fmtNum(data.idade_horas, 1)} h). Não trate este registro como risco confirmado de hoje.
            {data.erro_coleta ? ` Motivo: ${data.erro_coleta}.` : ''}
          </div>
        </div>
      )}

      {/* Grade dos dias (hoje + próximos dias previstos ECMWF) */}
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

      {/* Cruzamento com o site + Explicação simples do EHF */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {cruz?.disponivel && cruz.texto && (
          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-[#E5E5E5]/85">
            <div className="flex items-center gap-1.5 font-bold text-[#14213D] dark:text-white">
              <ThermometerSun className="w-4 h-4 text-[#FF8244]" />
              <span>Leitura integrada (EHF × Sensação Térmica &amp; Avisos)</span>
            </div>
            <p>{cruz.texto}</p>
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
              Limiares locais oficiais: T média p95 = {fmtNum(lim.tmean_p95_c, 1)}°C · EHF99 = {fmtNum(lim.ehf99, 2)} · Atualização diária (ECMWF, hoje + 4 dias).
            </p>
          )}
        </div>
      </div>

      {/* Escala oficial + Orientações de saúde (sempre visíveis em nível elevado; compactas em nível normal) */}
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
          Fonte: Ministério da Saúde (SVSA/CNIE · clima.saude.gov.br)
        </span>
      </div>

      {isElevated && (data.orientacoes_saude || []).length > 0 && (
        <div className="p-3.5 rounded-xl bg-orange-50/70 dark:bg-[#0B1324] border border-orange-300 dark:border-orange-500/40 space-y-1.5 text-xs text-slate-800 dark:text-[#E5E5E5]/90">
          <div className="flex items-center gap-1.5 font-bold text-[#9A3412] dark:text-[#FFB085]">
            <ShieldCheck className="w-4 h-4" />
            <span>Orientações de proteção à saúde no calor</span>
          </div>
          <ul className="list-disc pl-5 space-y-1">
            {data.orientacoes_saude!.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
