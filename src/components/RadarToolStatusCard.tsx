import React from 'react';
import { AlertTriangle, ExternalLink, Radar, ShieldAlert } from 'lucide-react';
import type { IneaRadarToolDataset } from '../services/siteData';

interface RadarToolStatusCardProps {
  data: IneaRadarToolDataset | null;
  nowClockMs?: number;
}

const STAGE_STYLE: Record<number, { badge: string; dot: string }> = {
  0: {
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
    dot: 'bg-[#70ad47]',
  },
  1: {
    badge: 'bg-amber-400/20 text-amber-800 dark:text-amber-300 border-amber-500/45',
    dot: 'bg-[#ffc000]',
  },
  2: {
    badge: 'bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-500/45',
    dot: 'bg-[#ec7c30]',
  },
  3: {
    badge: 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-500/45',
    dot: 'bg-[#ff0000]',
  },
  4: {
    badge: 'bg-purple-600/20 text-purple-800 dark:text-purple-300 border-purple-500/50',
    dot: 'bg-[#7030a0]',
  },
};

function computeLiveAgeMin(iso?: string | null, fallback?: number | null, nowMs?: number): number | null {
  if (iso) {
    const t = Date.parse(iso);
    if (!Number.isNaN(t)) {
      const ref = nowMs && nowMs > 0 ? nowMs : Date.now();
      return Math.max(0, Math.round(((ref - t) / 60000) * 10) / 10);
    }
  }
  return typeof fallback === 'number' ? fallback : null;
}

function formatAge(mins: number | null): string {
  if (mins === null) return '--';
  if (mins < 60) return `${Math.round(mins)} min`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

export const RadarToolStatusCard: React.FC<RadarToolStatusCardProps> = ({ data, nowClockMs }) => {
  if (!data) return null;

  const validadeMin = data.validade_minutos ?? 120;
  const liveAgeMin = computeLiveAgeMin(
    data.horario_dado_utc || data.atualizado_em,
    data.idade_minutos ?? null,
    nowClockMs
  );

  // Nunca apresenta estágio antigo como atual se a coleta falhou ou excedeu a validade (120 min)
  const isStale = Boolean(
    data.desatualizado ||
      !data.disponivel ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'stale_source' ||
      data.status_coleta === 'error' ||
      (liveAgeMin !== null && liveAgeMin > validadeMin)
  );

  const idx = typeof data.estagio_indice === 'number' ? data.estagio_indice : 0;
  const st = STAGE_STYLE[idx] || STAGE_STYLE[0];
  const vizinhosEntries = Object.entries(data.vizinhos_bacia || {});

  return (
    <div
      className={`rounded-xl border p-4 space-y-2.5 ${
        isStale
          ? 'bg-rose-500/8 border-rose-500/35'
          : 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isStale ? (
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          ) : (
            <Radar className="w-4 h-4 text-[#FF8244] shrink-0" />
          )}
          <span className="text-xs sm:text-sm font-bold text-[#14213D] dark:text-white">
            Estágio Operacional INEA RadarTool — Rio das Ostras
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isStale ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/40">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Desatualizado ({formatAge(liveAgeMin)})</span>
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border ${st.badge}`}
            >
              <span className={`w-2 h-2 rounded-full ${st.dot}`} />
              <span>{data.estagio || 'Vigilância'}</span>
            </span>
          )}

          <a
            href={data.url || 'https://radartool.inea.rj.gov.br/radar-tool/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] text-[11px] font-medium text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
          >
            <span>RadarTool INEA</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {isStale ? (
        <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
          <strong>Sem estágio atual confirmado pelo RadarTool INEA:</strong> a última coleta falhou ou o dado
          excedeu o limite operacional de {Math.round(validadeMin / 60)}h (último registro histórico:{' '}
          <span className="font-mono">{data.horario_dado_brt || data.atualizado_em || '--'}</span>). Por segurança
          hidrológica, o estágio anterior não é exibido como condição vigente — consulte diretamente o portal do INEA.
        </p>
      ) : (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
            <span>Dado INEA: {data.horario_dado_brt || '--'}</span>
            <span>Idade: {formatAge(liveAgeMin)}</span>
            {data.rota_usada && <span>Coleta: {data.rota_usada}</span>}
          </div>

          {vizinhosEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
              <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/60">Bacia / Entorno:</span>
              {vizinhosEntries.map(([mun, info]) => (
                <span
                  key={mun}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-[#E5E5E5]"
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: info.cor || '#70ad47' }} />
                  <span className="capitalize">{mun.toLowerCase()}</span>: <strong>{info.estagio}</strong>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
