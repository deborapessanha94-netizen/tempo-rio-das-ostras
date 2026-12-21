import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CloudRain,
  Clock,
  MapPin,
  Mountain,
  PhoneCall,
  ShieldAlert,
  Waves,
  Wind,
  X,
} from 'lucide-react';
import type {
  RiskBannerEvaluation,
  RiskBannerLevel,
  RiskConditionCategory,
  RiskConditionKind,
} from '../services/riskAlertBannerEngine';

interface RiskAlertBannerProps {
  evaluation: RiskBannerEvaluation | null;
}

const STORAGE_KEY = 'tempo_ro_dismissed_risk_banner_key';

const LEVEL_STYLES: Record<
  RiskBannerLevel,
  {
    wrapper: string;
    header: string;
    itemBorder: string;
    pill: string;
    guidanceBox: string;
    closeBtn: string;
  }
> = {
  amarelo: {
    wrapper:
      'border-2 border-amber-500 dark:border-amber-400 bg-amber-50 dark:bg-[#1E1B10] shadow-md',
    header: 'bg-amber-400 text-[#3B1D00] dark:bg-amber-500 dark:text-[#1C1200]',
    itemBorder: 'border-amber-300/90 dark:border-amber-500/40 bg-white dark:bg-[#141A29]',
    pill: 'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/50',
    guidanceBox:
      'bg-amber-100/80 dark:bg-amber-950/35 border-amber-300 dark:border-amber-500/40 text-amber-950 dark:text-amber-100',
    closeBtn: 'hover:bg-black/10 text-[#3B1D00] dark:text-[#1C1200]',
  },
  laranja: {
    wrapper:
      'border-2 border-[#EA580C] dark:border-orange-500 bg-orange-50 dark:bg-[#1F1512] shadow-lg',
    header: 'bg-[#C2410C] text-white dark:bg-[#EA580C] dark:text-white',
    itemBorder: 'border-orange-300/90 dark:border-orange-500/45 bg-white dark:bg-[#141A29]',
    pill: 'bg-orange-100 text-orange-950 border-orange-400 dark:bg-orange-500/20 dark:text-orange-200 dark:border-orange-500/50',
    guidanceBox:
      'bg-orange-100/80 dark:bg-orange-950/35 border-orange-300 dark:border-orange-500/45 text-orange-950 dark:text-orange-100',
    closeBtn: 'hover:bg-white/15 text-white',
  },
  vermelho: {
    wrapper:
      'border-2 border-red-700 dark:border-red-500 bg-red-50 dark:bg-[#221215] shadow-lg',
    header: 'bg-[#B91C1C] text-white dark:bg-red-700 dark:text-white',
    itemBorder: 'border-red-300 dark:border-red-500/50 bg-white dark:bg-[#141A29]',
    pill: 'bg-red-100 text-red-950 border-red-400 dark:bg-red-500/25 dark:text-red-100 dark:border-red-500/55',
    guidanceBox:
      'bg-red-100/85 dark:bg-red-950/40 border-red-300 dark:border-red-500/50 text-red-950 dark:text-red-100',
    closeBtn: 'hover:bg-white/15 text-white',
  },
};

const KIND_BADGE: Record<RiskConditionKind, { label: string; cls: string }> = {
  observado: {
    label: 'OBSERVADO AGORA',
    cls: 'bg-[#14213D] text-white dark:bg-slate-100 dark:text-[#14213D]',
  },
  aviso_oficial: {
    label: 'AVISO OFICIAL VIGENTE',
    cls: 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900',
  },
  previsao_preventiva: {
    label: 'PREVISÃO PREVENTIVA',
    cls: 'bg-sky-800 text-white dark:bg-sky-300 dark:text-slate-950',
  },
};

function CategoryIcon({ category }: { category: RiskConditionCategory }) {
  switch (category) {
    case 'vento':
      return <Wind className="w-4 h-4 shrink-0" aria-hidden="true" />;
    case 'chuva_observada':
    case 'chuva_prevista':
      return <CloudRain className="w-4 h-4 shrink-0" aria-hidden="true" />;
    case 'hidrologico':
      return <Waves className="w-4 h-4 shrink-0" aria-hidden="true" />;
    case 'geologico':
      return <Mountain className="w-4 h-4 shrink-0" aria-hidden="true" />;
    case 'inmet':
    default:
      return <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />;
  }
}

export const RiskAlertBanner: React.FC<RiskAlertBannerProps> = ({ evaluation }) => {
  const [dismissedKey, setDismissedKey] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? window.sessionStorage.getItem(STORAGE_KEY) : null;
    } catch {
      return null;
    }
  });

  // Se o modo de simulação estiver ativo, sempre mostra o balão para inspeção visual
  useEffect(() => {
    if (evaluation?.isSimulation) {
      setDismissedKey(null);
    }
  }, [evaluation?.isSimulation, evaluation?.dismissKey]);

  // Sem condição ativa: não ocupa nenhum espaço no topo!
  if (!evaluation || !evaluation.active || !evaluation.level || evaluation.conditions.length === 0) {
    return null;
  }

  // Se o visitante recolheu exatamente este conjunto/nível nesta visita, oculta até o nível subir ou surgir condição nova
  if (!evaluation.isSimulation && dismissedKey && dismissedKey === evaluation.dismissKey) {
    return null;
  }

  const st = LEVEL_STYLES[evaluation.level];
  const HeaderIcon = evaluation.level === 'vermelho' ? AlertOctagon : AlertTriangle;

  const handleDismiss = () => {
    setDismissedKey(evaluation.dismissKey);
    try {
      window.sessionStorage.setItem(STORAGE_KEY, evaluation.dismissKey);
    } catch {
      // ignora restrição de storage
    }
  };

  return (
    <section
      id="risk-alert-banner"
      role="region"
      aria-live="polite"
      aria-label={`Alerta de risco meteorológico para Rio das Ostras: ${evaluation.levelLabel}`}
      className={`rounded-2xl overflow-hidden min-w-0 w-full ${st.wrapper}`}
    >
      {/* Faixa de cabeçalho de alto contraste */}
      <div className={`px-4 py-3 sm:px-5 sm:py-3.5 flex items-start sm:items-center justify-between gap-3 ${st.header}`}>
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <HeaderIcon className="w-5 h-5 sm:w-6 sm:h-6 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-extrabold tracking-tight uppercase leading-snug">
                {evaluation.levelLabel}
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-black/15">
                {evaluation.conditions.length}{' '}
                {evaluation.conditions.length === 1 ? 'condição ativa' : 'condições ativas'}
              </span>
              {evaluation.isSimulation && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase bg-white/90 text-slate-900">
                  MODO SIMULAÇÃO
                </span>
              )}
            </div>
            <p className="text-xs opacity-95 mt-0.5">
              Rio das Ostras · Avaliação atualizada em {evaluation.evaluatedAtBrt}
              {evaluation.simulationLabel ? ` · ${evaluation.simulationLabel}` : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Recolher aviso de alerta nesta visita"
          title="Recolher nesta visita (reaparece automaticamente se o nível subir ou surgir condição nova)"
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold shrink-0 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current ${st.closeBtn}`}
        >
          <span className="hidden sm:inline">Fechar</span>
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Corpo com condições ordenadas da mais grave para a menos grave */}
      <div className="p-3.5 sm:p-5 space-y-3">
        <div className="space-y-2.5">
          {evaluation.conditions.map((cond) => {
            const condSt = LEVEL_STYLES[cond.level];
            const kindBadge = KIND_BADGE[cond.kind];
            return (
              <article
                key={cond.id}
                className={`rounded-xl border p-3.5 sm:p-4 space-y-2 ${condSt.itemBorder}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-extrabold tracking-wide uppercase ${kindBadge.cls}`}
                    >
                      {kindBadge.label}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${condSt.pill}`}
                    >
                      <CategoryIcon category={cond.category} />
                      <span>{cond.levelLabel}</span>
                    </span>
                  </div>
                  <span className="text-xs font-mono font-bold text-[#14213D] dark:text-white">
                    {cond.valueLabel}
                  </span>
                </div>

                <h3 className="text-sm sm:text-[15px] font-bold text-[#14213D] dark:text-white leading-snug">
                  {cond.title}
                </h3>

                <p className="text-xs sm:text-[13px] text-slate-700 dark:text-[#E5E5E5]/90 leading-relaxed">
                  {cond.detail}
                </p>

                {cond.areasCited && cond.areasCited.length > 0 && (
                  <p className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
                    <strong className="text-[#14213D] dark:text-white">Áreas / bairros citados pela fonte: </strong>
                    {cond.areasCited.join(' · ')}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5 border-t border-slate-200/80 dark:border-slate-700/60 text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{cond.location}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {cond.timestampBrt}
                      {cond.timestampUtc ? ` (${cond.timestampUtc})` : ''}
                    </span>
                  </span>
                  <span className="font-semibold text-[#14213D] dark:text-[#E5E5E5]">
                    Fonte: {cond.source}
                  </span>
                  <span className="font-mono text-[10.5px] opacity-85">
                    Critério: {cond.referenceRule}
                  </span>
                </div>
              </article>
            );
          })}
        </div>

        {/* Orientações curtas oficiais + telefones de emergência 199 / 193 */}
        <div className={`rounded-xl border p-3.5 space-y-2 text-xs ${st.guidanceBox}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-extrabold uppercase tracking-wide text-[11px]">
              Orientações de segurança
            </span>
            <span className="inline-flex items-center gap-1.5 font-extrabold text-xs px-2.5 py-1 rounded-lg bg-white/85 dark:bg-black/35 text-[#14213D] dark:text-white border border-black/10 dark:border-white/15">
              <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Emergência: Defesa Civil 199 · Bombeiros 193</span>
            </span>
          </div>
          <ul className="space-y-1 leading-relaxed">
            {evaluation.guidance.map((g) => (
              <li key={g.category}>
                <strong>{g.title}:</strong> {g.text}
              </li>
            ))}
          </ul>
        </div>

        {/* Transparência caso alguma fonte complementar esteja desatualizada ou em divergência QC */}
        {evaluation.staleSources.length > 0 && (
          <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/70 px-1 space-y-0.5">
            {evaluation.staleSources.map((s, idx) => (
              <p key={idx}>
                <span className="font-semibold">Nota de atualização ({s.source}):</span> dado de{' '}
                {s.lastTimestampBrt} (idade: {s.ageLabel}) — {s.reason}
              </p>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
