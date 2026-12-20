import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  Layers,
  MapPin,
  Mountain,
  ShieldAlert,
} from 'lucide-react';
import { SITE_BASE, type CemadenGeoRiskDataset, type GeoRiskHorizonData } from '../services/siteData';

interface GeoRiskCemadenSectionProps {
  data: CemadenGeoRiskDataset | null;
  nowClockMs?: number;
  compact?: boolean;
  onOpenFull?: () => void;
}

function computeAgeHours(isoUtc?: string | null, fallback?: number | null, nowMs?: number): number | null {
  if (isoUtc) {
    const t = Date.parse(isoUtc);
    if (!Number.isNaN(t)) {
      const ref = nowMs && nowMs > 0 ? nowMs : Date.now();
      return Math.max(0, Math.round(((ref - t) / 3_600_000) * 10) / 10);
    }
  }
  return typeof fallback === 'number' ? fallback : null;
}

function formatAgeH(h: number | null): string {
  if (h === null) return '--';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  return `${h.toFixed(1).replace('.', ',')} h`;
}

const ROUTE_LABEL: Record<string, string> = {
  direto: 'Coleta direta',
  proxy: 'Via proxy',
  tarefa_local: 'Tarefa local Windows',
  cache: 'Cache preservado',
  nenhuma: 'Indisponível',
};

export const GeoRiskCemadenSection: React.FC<GeoRiskCemadenSectionProps> = ({
  data,
  nowClockMs,
  compact = false,
  onOpenFull,
}) => {
  const [selectedDia, setSelectedDia] = useState<'dia_0' | 'dia_1' | 'dia_2' | 'dia_3'>('dia_0');

  if (!data) {
    return null;
  }

  const liveAgeH = computeAgeHours(data.emissao_grade_utc, data.idade_horas ?? null, nowClockMs);
  const isStale = Boolean(
    data.desatualizado ||
      data.status_coleta === 'degraded_cache' ||
      data.status_coleta === 'error' ||
      (liveAgeH !== null && liveAgeH > 12)
  );

  const d0: GeoRiskHorizonData | undefined = data.horizontes?.dia_0;
  const activeHz: GeoRiskHorizonData | undefined = data.horizontes?.[selectedDia] || d0;
  const roHex = activeHz?.rio_das_ostras_grade_hex;
  const roMax = roHex?.nivel_maximo;
  const roPred = roHex?.nivel_predominante;
  const roMun = activeHz?.rio_das_ostras_municipal;
  const roIme = activeHz?.regiao_imediata_macae_ro;

  if (compact) {
    const d0Max = d0?.rio_das_ostras_grade_hex?.nivel_maximo;
    const d0Mun = d0?.rio_das_ostras_municipal;
    return (
      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Mountain className="w-4 h-4 text-[#FF8244]" />
            <span className="font-bold text-[#14213D] dark:text-white">
              GeoRisk CEMADEN — Grade de Deslizamentos (Complementar)
            </span>
            {isStale ? (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                ⚠ Desatualizado ({formatAgeH(liveAgeH)})
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-mono font-bold border border-black/15 text-slate-900"
                style={{ backgroundColor: d0Max?.cor || '#4D9C4D' }}
              >
                Hoje (D0): {d0Max?.nivel_rotulo || '--'} ({d0Max?.indice_prob?.toFixed(2) ?? '--'})
              </span>
            )}
          </div>
          {onOpenFull && (
            <button
              onClick={onOpenFull}
              className="px-2.5 py-1 rounded-md bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] text-[11px] font-semibold cursor-pointer hover:opacity-90"
            >
              Ver Grade, 4 Horizontes &amp; Mapa
            </button>
          )}
        </div>
        <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
          {isStale
            ? `Grade GeoRisk desatualizada há ${formatAgeH(liveAgeH)} — não utilizada como risco atual.`
            : data.cruzamento_riscos?.resumo ||
              `Risco geológico estimado pelo GeoRisk em Rio das Ostras: municipal ${d0Mun?.nivel_rotulo || '--'} (${d0Mun?.indice_prob ?? '--'}) e máximo na grade hexagonal ${d0Max?.nivel_rotulo || '--'} (${d0Max?.indice_prob ?? '--'}).`}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
          <span>Atualização: {data.emissao_grade_brt || '--'}</span>
          <span>Somente deslizamentos (risco hidrológico segue no CEMADEN-RJ/Nacional)</span>
        </div>
      </div>
    );
  }

  const mapSrc = data.mapa_local
    ? `${SITE_BASE}/${data.mapa_local}?t=${encodeURIComponent(data.emissao_grade_utc || data.atualizado_em_utc || '')}`
    : null;

  return (
    <div className="space-y-5">
      {/* Cabeçalho & Explicação em Linguagem Simples */}
      <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold px-2.5 py-0.5 rounded bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]">
                <Mountain className="w-3.5 h-3.5" />
                CEMADEN / MCTI · GeoRisk (Deslizamentos)
              </span>
              {isStale ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35">
                  <AlertTriangle className="w-3 h-3" />
                  {data.status_coleta === 'degraded_cache' ? 'Cache degradado' : 'Grade desatualizada'} ({formatAgeH(liveAgeH)})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35">
                  <CheckCircle2 className="w-3 h-3" /> Atualizada · Idade {formatAgeH(liveAgeH)}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/70">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-[#FF8244]" />
                Emissão da grade: <strong>{data.emissao_grade_brt || '--'}</strong> ({data.emissao_grade_utc?.replace('T', ' ').replace('Z', ' UTC') || '--'})
              </span>
              {data.rota_usada && <span>Rota: {ROUTE_LABEL[data.rota_usada] || data.rota_usada}</span>}
              <span>Resolução hexagonal: ~42,7 × 37,2 km/célula</span>
            </div>
          </div>

          <a
            href={data.portal_url || 'https://georisk.cemaden.gov.br/?grid=imediata'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244]"
          >
            Portal GeoRisk <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {/* Explicação clara + Aviso de não-promessa */}
        <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed space-y-1">
          <p>
            <strong>O que é o GeoRisk e a camada imediata:</strong> sistema oficial do CEMADEN/MCTI que combina chuva observada (pluviômetros PCD) com múltiplos modelos meteorológicos para estimar o <strong>risco de deslizamentos de terra</strong> em até 72h+ (<code className="font-mono">Hoje</code> a <code className="font-mono">D+3</code>). A camada <code className="font-mono">grid=imediata</code> agrupa a <strong>Região Geográfica Imediata (Macaé–Rio das Ostras)</strong>, complementada aqui pelo recorte <strong>Municipal</strong> e pela <strong>Grade Hexagonal</strong>.
          </p>
          <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
            <strong>Importante:</strong> trata-se de <em>risco probabilístico estimado em escala regional (~40 km por célula)</em> — não é garantia de ocorrência nem define risco por rua ou bairro específico, e não modela risco hidrológico/alagamentos (que seguem no Boletim Nacional e no Painel CEMADEN-RJ).
          </p>
        </div>

        {isStale && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-800 dark:text-rose-200 text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Grade GeoRisk desatualizada ({formatAgeH(liveAgeH)}): </span>
              {data.erro_coleta
                ? `falha na última coleta (${data.erro_coleta}). `
                : 'última atualização acima de 12 horas. '}
              Exibida apenas como referência histórica — o Boletim Nacional CEMADEN e o Painel CEMADEN-RJ permanecem ativos.
            </div>
          </div>
        )}
      </div>

      {/* Seletor de Horizontes Oficiais (Hoje / Amanhã / D+2 / D+3) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['dia_0', 'dia_1', 'dia_2', 'dia_3'] as const).map((dk) => {
            const hz = data.horizontes?.[dk];
            if (!hz) return null;
            const active = selectedDia === dk;
            const hMax = hz.rio_das_ostras_grade_hex?.nivel_maximo;
            return (
              <button
                key={dk}
                onClick={() => setSelectedDia(dk)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors border ${
                  active
                    ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-transparent'
                    : 'bg-white dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/85 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full border border-black/25 shrink-0"
                  style={{ backgroundColor: hMax?.cor || '#4D9C4D' }}
                />
                <span>{hz.rotulo}</span>
                {hz.data_previsao && <span className="text-[10px] font-mono opacity-75">({hz.data_previsao.slice(8, 10)}/{hz.data_previsao.slice(5, 7)})</span>}
              </button>
            );
          })}
        </div>
        {activeHz?.nruntimes && (
          <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            Modelos calibrados: {activeHz.nruntimes} rodadas · Chuva obs.: {activeHz.fonte_chuva_observada || 'PCD'}
          </span>
        )}
      </div>

      {/* KPIs do Horizonte Selecionado */}
      {activeHz && !isStale && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
            <div className="text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
              Máximo na Grade (Rio das Ostras)
            </div>
            <div className="flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-sm border border-black/20 shrink-0"
                style={{ backgroundColor: roMax?.cor || '#4D9C4D' }}
              />
              <span className="text-sm font-bold text-[#14213D] dark:text-white">
                {roMax?.nivel_rotulo || '--'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
              Índice: <strong>{roMax?.indice_prob?.toFixed(2) ?? '--'}</strong> · Célula H{roMax?.cd_hex || '--'}
            </div>
            <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60 font-mono">
              Pontuais: {roMax?.prob_pontuais_pct ?? 0}% · Esparsos: {roMax?.prob_esparsos_pct ?? 0}%
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
            <div className="text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
              Nível Predominante (% Área)
            </div>
            <div className="flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-sm border border-black/20 shrink-0"
                style={{ backgroundColor: roPred?.cor || '#4D9C4D' }}
              />
              <span className="text-sm font-bold text-[#14213D] dark:text-white">
                {roPred?.nivel_rotulo || '--'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
              {roPred?.percentual_area ?? '--'}% do território municipal
            </div>
            {roHex?.percentual_area_por_nivel && (
              <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60 font-mono">
                {Object.entries(roHex.percentual_area_por_nivel)
                  .map(([k, v]) => `${k.replace(/_/g, ' ').toLowerCase()}: ${v}%`)
                  .join(' · ')}
              </div>
            )}
          </div>

          <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
            <div className="text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
              Municipal × Região Imediata
            </div>
            <div className="text-xs font-semibold text-[#14213D] dark:text-white">
              Município (3304524): {roMun?.nivel_rotulo || '--'} ({roMun?.indice_prob?.toFixed(2) ?? '--'})
            </div>
            <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/80">
              Imediata (Macaé–RO): {roIme?.nivel_rotulo || '--'} ({roIme?.indice_prob?.toFixed(2) ?? '--'})
            </div>
            <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60">
              Comparação entre escalas oficiais
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
              <Info className="w-3.5 h-3.5 text-sky-500" />
              <span>Risco Hidrológico</span>
            </div>
            <div className="text-xs font-bold text-[#14213D] dark:text-white">
              Não modelado no GeoRisk
            </div>
            <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 leading-snug">
              Acompanhe alagamentos/inundações no Painel CEMADEN-RJ, Boletim Nacional e Nível do Rio Jundiá.
            </div>
          </div>
        </div>
      )}

      {/* Cruzamento com CEMADEN-RJ, Boletim Nacional, Rio Jundiá, Chuva e INMET */}
      {data.cruzamento_riscos && !isStale && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
            data.cruzamento_riscos.status === 'atencao_diferenca'
              ? 'bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-200'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          {data.cruzamento_riscos.status === 'atencao_diferenca' ? (
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <div className="font-bold">{data.cruzamento_riscos.rotulo}</div>
            <p className="leading-relaxed">{data.cruzamento_riscos.resumo}</p>
          </div>
        </div>
      )}

      {/* Mapa Recortado + Células sobre Rio das Ostras */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {mapSrc && (
          <div className="lg:col-span-2 rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#0B1324]">
            <a href={mapSrc} target="_blank" rel="noreferrer" className="block group cursor-zoom-in">
              <img
                src={mapSrc}
                alt={`Mapa recortado CEMADEN GeoRisk Rio das Ostras e REDEC 1 (${data.emissao_grade_brt || ''})`}
                className="w-full h-auto block transition-transform group-hover:scale-[1.01]"
                loading="lazy"
              />
            </a>
            <div className="px-3.5 py-2 bg-white dark:bg-[#0B1324] border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
              <span>Recorte: Grade Hexagonal GeoRisk (Hoje · D0) + Limites IBGE 2024</span>
              <span>Crédito: {data.credito || 'CEMADEN / MCTI — GeoRisk'}</span>
            </div>
          </div>
        )}

        <div className="space-y-3">
          {/* Células hexagonais que interceptam Rio das Ostras */}
          {roHex?.celulas_municipio && roHex.celulas_municipio.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase font-bold text-[#14213D] dark:text-white">
                <MapPin className="w-3.5 h-3.5 text-[#FF8244]" />
                <span>Células sobre Rio das Ostras ({activeHz?.rotulo})</span>
              </div>
              {roHex.celulas_municipio.map((c) => (
                <div key={c.cd_hex} className="p-2.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#14213D] dark:text-white">
                      Hexágono H{c.cd_hex} ({c.area_pct_municipio}% da área)
                    </span>
                    <span
                      className="px-2 py-0.5 rounded text-[10px] font-mono font-bold text-slate-900 border border-black/15"
                      style={{ backgroundColor: c.cor }}
                    >
                      {c.nivel_rotulo} ({c.indice_prob?.toFixed(2) ?? '--'})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">{c.setor_aproximado}</div>
                  <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                    Centroide: {c.centroide_lat?.toFixed(3)}°, {c.centroide_lon?.toFixed(3)}° · Pontuais: {c.prob_pontuais_pct ?? 0}%
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Contexto dos municípios da REDEC 1 */}
          {activeHz?.municipios_redec1 && activeHz.municipios_redec1.length > 0 && (
            <details className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]" open>
              <summary className="cursor-pointer flex items-center gap-1.5 text-[11px] font-mono uppercase font-bold text-[#14213D] dark:text-white">
                <Layers className="w-3.5 h-3.5 text-sky-500" />
                <span>Municípios REDEC 1 ({activeHz.rotulo})</span>
              </summary>
              <div className="mt-2.5 space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {activeHz.municipios_redec1.map((m) => (
                  <div
                    key={m.cd_mun}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-[11px] ${
                      m.destaque
                        ? 'bg-[#14213D]/10 dark:bg-[#FF8244]/15 font-bold border border-[#FF8244]/40'
                        : 'bg-white dark:bg-[#14213D] border border-[#E5E5E5]/70 dark:border-[#233354]/70'
                    }`}
                  >
                    <span className="text-[#14213D] dark:text-white truncate">{m.nome}</span>
                    <span className="inline-flex items-center gap-1.5 font-mono shrink-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs border border-black/20"
                        style={{ backgroundColor: m.cor }}
                      />
                      <span className="text-slate-700 dark:text-[#E5E5E5]">
                        {m.nivel_rotulo} ({m.indice_prob?.toFixed(2) ?? '--'})
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
};
