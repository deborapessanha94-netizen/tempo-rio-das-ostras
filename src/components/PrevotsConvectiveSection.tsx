import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudLightning,
  ExternalLink,
  Info,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import type { BoletimMetadata, InmetAviso, PrevotsDataset } from '../services/siteData';
import { parseTimestampBrtOrUtcMs } from '../services/timezoneUtils';

interface PrevotsConvectiveSectionProps {
  prevots: PrevotsDataset | null;
  inmetOstrasVigentes: InmetAviso[];
  boletimMeta?: (BoletimMetadata & Record<string, any>) | null;
  nowMs?: number;
  siteBase?: string;
}

function levelBadgeStyle(nivelNum: number): string {
  if (nivelNum >= 4) return 'bg-fuchsia-100 dark:bg-fuchsia-950/50 text-fuchsia-800 dark:text-fuchsia-300 border-fuchsia-300 dark:border-fuchsia-700';
  if (nivelNum === 3) return 'bg-red-100 dark:bg-red-950/50 text-red-800 dark:text-red-300 border-red-300 dark:border-red-700';
  if (nivelNum === 2) return 'bg-orange-100 dark:bg-orange-950/50 text-orange-800 dark:text-orange-300 border-orange-300 dark:border-orange-700';
  if (nivelNum === 1) return 'bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-700';
  if (nivelNum === 0) return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
  return 'bg-slate-100 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700';
}

export const PrevotsConvectiveSection: React.FC<PrevotsConvectiveSectionProps> = ({
  prevots,
  inmetOstrasVigentes,
  boletimMeta,
  nowMs,
  siteBase = '.',
}) => {
  const refNow = nowMs ?? Date.now();
  const isExpired = useMemo(() => {
    if (!prevots?.validade_fim_utc) return true;
    const endMs = parseTimestampBrtOrUtcMs(prevots.validade_fim_utc);
    return endMs <= 0 || refNow > endMs;
  }, [prevots?.validade_fim_utc, refNow]);

  const ro = prevots?.rio_das_ostras;
  const nivelNum = ro?.nivel_num ?? -1;
  const isElevatedLocal = !isExpired && nivelNum >= 1;

  // Em dia sem nível severo (Tempestades ou Sem nível) ou vencido, exibe compacto/discreto
  const [expanded, setExpanded] = useState<boolean>(isElevatedLocal);
  const [showOriginalExcerpt, setShowOriginalExcerpt] = useState<boolean>(false);

  // Extrai contexto convectivo do CPTEC (probabilístico tempo severo) e VIME (CAPE, cisalhamento, água precipitável)
  const convectiveContext = useMemo(() => {
    const hoje = boletimMeta?.dias_resumo?.[0];
    const insp =
      boletimMeta?.inspecao_minuciosa_tempo_severo?.hoje_inspecao ||
      boletimMeta?.inspecao_minuciosa_tempo_severo?.dias_inspecionados?.[0];
    const vime = boletimMeta?.vime_indices || boletimMeta?.vime_inmet || null;
    const hojeIso = insp?.data_iso || hoje?.data_iso || null;
    const dailyVimeMap = vime?.daily_vime_vars || {};
    const dailyVime = (hojeIso && dailyVimeMap[hojeIso]) || Object.values(dailyVimeMap)[0] || null;

    const formatRangeObj = (val: any, defaultUnit: string): string | null => {
      if (val == null) return null;
      if (typeof val === 'number' && Number.isFinite(val)) return `${val} ${defaultUnit}`;
      if (typeof val === 'string' && val.trim()) return val.includes(defaultUnit) ? val.trim() : `${val.trim()} ${defaultUnit}`;
      if (typeof val === 'object') {
        if (val.faixa) {
          const u = val.unidade || defaultUnit;
          return String(val.faixa).includes(u) ? String(val.faixa) : `${val.faixa} ${u}`;
        }
        if (val.rep != null) return `${val.rep} ${val.unidade || defaultUnit}`;
        if (val.max != null) return `${val.max} ${val.unidade || defaultUnit}`;
      }
      return null;
    };

    const cptecNowcast = boletimMeta?.cptec_oficial?.probabilistico_nowcast || null;
    const cptecSevero24 = cptecNowcast?.tempo_severo?.['24h']?.rotulo || null;
    const cptecChuva24 = cptecNowcast?.chuva_intensa?.['24h']?.rotulo || null;

    const capeStr =
      formatRangeObj(dailyVime?.cape_faixa, 'J/kg') ||
      formatRangeObj(vime?.cape, 'J/kg') ||
      formatRangeObj(dailyVime?.cape_max_jkg ?? vime?.cape_max ?? insp?.cape_max_jkg, 'J/kg');
    const capeNum = Number(dailyVime?.cape_max_jkg ?? vime?.cape?.max ?? vime?.cape?.rep ?? vime?.cape_max ?? 0);

    const pwStr =
      formatRangeObj(dailyVime?.pwat_faixa, 'mm') ||
      formatRangeObj(vime?.agua_precipitavel, 'mm') ||
      formatRangeObj(dailyVime?.pwat_max_mm ?? vime?.agua_precipitavel_mm ?? vime?.pw_mm, 'mm');

    const shearLow = dailyVime?.cisal_700_950_max_ms;
    const shearHigh = dailyVime?.cisal_250_500_max_ms;
    let shearStr: string | null = null;
    if (typeof shearLow === 'number' || typeof shearHigh === 'number') {
      const sParts: string[] = [];
      if (typeof shearLow === 'number') sParts.push(`baixos níveis ${shearLow.toFixed(1)} m/s`);
      if (typeof shearHigh === 'number') sParts.push(`altos níveis ${shearHigh.toFixed(1)} m/s`);
      shearStr = sParts.join(' · ');
    } else if (vime?.cisalhamento_kt != null) {
      shearStr = `${vime.cisalhamento_kt} kt`;
    } else if (vime?.shear_ms != null) {
      shearStr = `${vime.shear_ms} m/s`;
    }

    const parts: string[] = [];
    if (cptecSevero24) parts.push(`CPTEC Tempo Severo (24h): ${cptecSevero24}`);
    if (cptecChuva24) parts.push(`CPTEC Chuva Intensa (24h): ${cptecChuva24}`);
    if (capeStr) parts.push(`CAPE (VIME): ${capeStr}`);
    if (pwStr) parts.push(`Água precipitável (VIME): ${pwStr}`);
    if (shearStr) parts.push(`Cisalhamento (VIME): ${shearStr}`);

    return {
      summaryText: parts.length ? parts.join(' · ') : 'Consulte a aba Previsão e os índices VIME/CPTEC para detalhes horários.',
      hasSevereSignal: Boolean(
        capeNum >= 1200 ||
        (cptecSevero24 && /nível\s*[1-4]/i.test(cptecSevero24)) ||
        (insp?.risco_severo && !/baixo|sem/i.test(String(insp.risco_severo)))
      ),
    };
  }, [boletimMeta]);

  // Cruzamento honesto entre INMET (oficial) e PREVOTS (experimental), sem tirar média
  const crossCheckSummary = useMemo(() => {
    const hasInmet = (inmetOstrasVigentes || []).length > 0;
    const topInmet = hasInmet ? inmetOstrasVigentes[0] : null;
    const inmetLabel = topInmet
      ? `${topInmet.descricao} (${topInmet.severidade || topInmet.cor_badge || 'Oficial'}) · até ${topInmet.fim_formatado || topInmet.fim}`
      : 'Sem aviso oficial do INMET vigente para Rio das Ostras';

    let reconciliation = '';
    if (isExpired) {
      reconciliation = hasInmet
        ? 'A previsão experimental da PREVOTS está vencida e fora de destaque; vale exclusivamente o aviso oficial vigente do INMET.'
        : 'A previsão experimental da PREVOTS está vencida e não há aviso oficial do INMET ativo para Rio das Ostras.';
    } else if (hasInmet && nivelNum >= 1) {
      reconciliation =
        'Concordância de atenção: há aviso oficial vigente do INMET para Rio das Ostras e nível experimental ativo na PREVOTS. O aviso oficial do INMET comanda o destaque e as orientações.';
    } else if (hasInmet && nivelNum <= 0) {
      reconciliation =
        'Divergência entre fontes (sem média de nível): o INMET mantém aviso oficial vigente para Rio das Ostras — ele prevalece no destaque — enquanto o mapa experimental da PREVOTS indica apenas faixa de tempestades isoladas/baixo risco severo ou fora de nível para a região.';
    } else if (!hasInmet && nivelNum >= 1) {
      reconciliation =
        'Divergência entre fontes (sem média de nível): não há aviso oficial do INMET vigente para Rio das Ostras no momento, mas a previsão experimental da PREVOTS sinaliza nível de atenção para a região. Acompanhe atualizações oficiais do INMET e da Defesa Civil.';
    } else {
      reconciliation =
        'Concordância de cenário sem alerta severo local: sem aviso oficial do INMET vigente para Rio das Ostras e sem Nível 1–4 da PREVOTS na nossa área (apenas possibilidade de tempestades isoladas com baixo risco severo, se na faixa verde).';
    }

    return { hasInmet, topInmet, inmetLabel, reconciliation };
  }, [inmetOstrasVigentes, isExpired, nivelNum]);

  if (!prevots) return null;

  const isFailedCache = prevots.coleta_status && prevots.coleta_status.atualizado_ok === false;
  const mapSrc = prevots.mapa_local ? `${siteBase}/${prevots.mapa_local}` : null;

  return (
    <section
      className={`rounded-xl border transition-colors ${
        isElevatedLocal
          ? 'bg-white dark:bg-[#14213D] border-amber-300 dark:border-amber-700/70 shadow-xs'
          : 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354]'
      } p-4 sm:p-5 space-y-3.5`}
      data-testid="prevots-convective-section"
    >
      {/* Cabeçalho com selo experimental obrigatório */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700">
              Previsão Experimental · Não é Aviso Oficial
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono text-[10.5px] font-bold ${
                isExpired
                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  : levelBadgeStyle(nivelNum)
              }`}
            >
              <CloudLightning className="w-3 h-3 shrink-0" />
              {isExpired ? 'Previsão Vencida (fora de destaque)' : `Rio das Ostras: ${ro?.nivel_label || 'Indisponível'}`}
            </span>
            {isFailedCache && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                Coleta não atualizada
              </span>
            )}
          </div>

          <h3 className="font-display text-sm sm:text-base font-bold text-[#14213D] dark:text-white flex items-center gap-1.5">
            PREVOTS — Previsão Convectiva Diária (Camada Complementar)
          </h3>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-[#FF8244]" />
              Validade: <strong className="text-[#14213D] dark:text-white">{prevots.validade_rotulo}</strong>
            </span>
            <span>· Emissão: {prevots.emissao_brt} ({prevots.emissao_utc.slice(11, 16)} UTC)</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={prevots.url_oficial || 'https://prevots.org/previsao-convectiva/'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] hover:border-[#FF8244] text-[11px] font-medium text-[#14213D] dark:text-[#E5E5E5]"
          >
            Ver na PREVOTS <ExternalLink className="w-3 h-3 text-[#FF8244]" />
          </a>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] hover:border-[#FF8244] text-[11px] font-semibold text-[#14213D] dark:text-white cursor-pointer"
          >
            {expanded ? (
              <>
                Recolher <ChevronUp className="w-3.5 h-3.5 text-[#FF8244]" />
              </>
            ) : (
              <>
                Detalhes &amp; Mapa <ChevronDown className="w-3.5 h-3.5 text-[#FF8244]" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Aviso se vencida */}
      {isExpired ? (
        <div className="rounded-lg px-3 py-2 bg-slate-100 dark:bg-[#14213D]/60 border border-slate-200 dark:border-[#233354] text-xs text-slate-600 dark:text-[#E5E5E5]/75">
          A última previsão experimental da PREVOTS venceu em <strong>{prevots.validade_fim_brt}</strong> ({prevots.validade_fim_utc.slice(11, 16)} UTC) e foi retirada do destaque automaticamente. Previsão vencida nunca é exibida como risco atual.
        </div>
      ) : (
        <p className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
          {ro?.observacao_area}{' '}
          <span className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
            ({ro?.metodo_determinacao_label})
          </span>
        </p>
      )}

      {/* Conteúdo detalhado (sempre aberto se Nível >= 1 vigente; expansível nos dias discretos) */}
      {expanded && (
        <div className="space-y-4 pt-3 border-t border-[#E5E5E5] dark:border-[#233354]">
          {/* Enquadramento obrigatório */}
          <div className="rounded-lg px-3 py-2 bg-white dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354] text-[11.5px] text-slate-600 dark:text-[#E5E5E5]/80 flex items-start gap-2">
            <Info className="w-4 h-4 text-[#FF8244] shrink-0 mt-0.5" />
            <span>{prevots.aviso_enquadramento}</span>
          </div>

          {/* Riscos citados + Resumo fiel da discussão */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-3">
              {!isExpired && ro && (ro.riscos_citados || []).length > 0 && (
                <div className="p-3 rounded-lg bg-white dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                  <div className="text-[11px] font-mono font-bold uppercase text-[#14213D] dark:text-white flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#FF8244]" /> Riscos Citados para Nossa Faixa
                  </div>
                  <ul className="list-disc list-inside text-xs text-slate-700 dark:text-[#E5E5E5]/85 space-y-0.5">
                    {ro.riscos_citados.map((rk, i) => (
                      <li key={i}>{rk}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="p-3 rounded-lg bg-white dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                <div className="text-[11px] font-mono font-bold uppercase text-[#14213D] dark:text-white">
                  Resumo da Discussão — Centro-Sul / Sudeste &amp; RJ
                </div>
                <p className="text-xs text-slate-700 dark:text-[#E5E5E5]/85 leading-relaxed">
                  {prevots.discussao_resumo_sudeste_rj}
                </p>
                {prevots.discussao_trecho_original && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowOriginalExcerpt((v) => !v)}
                      className="text-[11px] font-mono text-[#FF8244] hover:underline cursor-pointer"
                    >
                      {showOriginalExcerpt ? '− Ocultar trecho original da PREVOTS' : '+ Ler trecho original da discussão'}
                    </button>
                    {showOriginalExcerpt && (
                      <blockquote className="mt-1.5 pl-3 border-l-2 border-[#FF8244]/60 text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 italic leading-relaxed">
                        {prevots.discussao_trecho_original}
                      </blockquote>
                    )}
                  </div>
                )}
              </div>

              {/* Áreas de Nível 1-4 no Brasil (contexto nacional da emissão) */}
              {(prevots.niveis_ativos_brasil || []).length > 0 && (
                <div className="p-3 rounded-lg bg-white dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                  <div className="text-[11px] font-mono font-bold uppercase text-slate-600 dark:text-[#E5E5E5]/75">
                    Níveis 1–4 Ativos no Brasil nesta Emissão
                  </div>
                  <div className="space-y-1 text-[11.5px] text-slate-700 dark:text-[#E5E5E5]/85">
                    {prevots.niveis_ativos_brasil.map((nv, i) => (
                      <div key={i} className="leading-snug">
                        <strong className="text-[#14213D] dark:text-white">{nv.nivel}:</strong>{' '}
                        {nv.descricao.replace(/^N[íi]vel\s+\d+\s*/i, '')}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Mapa oficial PREVOTS com crédito */}
            {mapSrc && (
              <div className="p-3 rounded-lg bg-white dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354] space-y-2 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/75">
                  <span className="font-bold text-[#14213D] dark:text-white">Mapa Experimental PREVOTS</span>
                  <a
                    href={prevots.url_oficial}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#FF8244] hover:underline"
                  >
                    Abrir original ↗
                  </a>
                </div>
                <div className="rounded-md overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-slate-50 dark:bg-black/20">
                  <img
                    src={mapSrc}
                    alt="Mapa de Previsão Convectiva Experimental da PREVOTS"
                    className="w-full h-auto object-contain"
                    loading="lazy"
                  />
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65 flex flex-wrap items-center justify-between gap-1">
                  <span>{prevots.mapa_credito}</span>
                  <span>Leitura RJ/RO: interpretação visual (sem polígono oficial)</span>
                </div>
              </div>
            )}
          </div>

          {/* Cruzamento com INMET (oficial), CPTEC e VIME */}
          <div className="p-3.5 rounded-lg bg-white dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#14213D] dark:text-white">
              <Layers className="w-3.5 h-3.5 text-[#FF8244]" />
              Cruzamento com Fontes Oficiais &amp; Índices Convectivos (sem média de nível)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11.5px]">
              <div className="p-2.5 rounded-md bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                <div className="font-mono text-[10px] font-bold uppercase text-slate-500">
                  1. INMET (Aviso Oficial · Principal)
                </div>
                <div className="mt-1 font-medium text-[#14213D] dark:text-white leading-snug">
                  {crossCheckSummary.inmetLabel}
                </div>
              </div>
              <div className="p-2.5 rounded-md bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                <div className="font-mono text-[10px] font-bold uppercase text-slate-500">
                  2. PREVOTS (Experimental)
                </div>
                <div className="mt-1 font-medium text-[#14213D] dark:text-white leading-snug">
                  {isExpired ? 'Previsão vencida' : ro?.nivel_label} · {prevots.validade_inicio_brt.slice(0, 5)}–{prevots.validade_fim_brt.slice(0, 5)}
                </div>
              </div>
              <div className="p-2.5 rounded-md bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                <div className="font-mono text-[10px] font-bold uppercase text-slate-500">
                  3. CPTEC &amp; VIME (Índices)
                </div>
                <div className="mt-1 text-slate-700 dark:text-[#E5E5E5]/85 leading-snug">
                  {convectiveContext.summaryText}
                </div>
              </div>
            </div>
            <p className="text-[11.5px] text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
              <strong>Leitura integrada:</strong> {crossCheckSummary.reconciliation}
            </p>
          </div>

          {/* Glossário curto de termos técnicos citados na discussão */}
          {(prevots.glossario_termos_citados || []).length > 0 && (
            <div className="p-3 rounded-lg bg-white dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
              <div className="text-[11px] font-mono font-bold uppercase text-slate-600 dark:text-[#E5E5E5]/75 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#FF8244]" /> Glossário Rápido dos Termos Citados na Discussão
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-[#E5E5E5]/80">
                {prevots.glossario_termos_citados.map((g) => (
                  <div key={g.termo}>
                    <strong className="text-[#14213D] dark:text-white">{g.termo}:</strong> {g.explicacao}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Rodapé de créditos */}
          <div className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/65 flex flex-wrap items-center justify-between gap-2">
            <span>Crédito: {prevots.credito}</span>
            <span>Coleta: {prevots.coleta_status?.ultima_tentativa_brt || prevots.emissao_brt}</span>
          </div>
        </div>
      )}
    </section>
  );
};
