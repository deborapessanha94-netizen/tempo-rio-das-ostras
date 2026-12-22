import type { ComparisonStatus, ForecastVsObservedDataset } from '../services/forecastVsObserved';
import {
  createHiResExportCanvas,
  exportCanvasToPngDownload,
  loadImageSafe,
  roundRectPath,
  type InstagramFormat,
} from './instagramCanvasShared';

export interface ExportComparisonImageOptions {
  dataset: ForecastVsObservedDataset;
  format: InstagramFormat;
  darkTheme: boolean;
  siteBase?: string;
  previewScale?: number;
}

function statusColors(status: ComparisonStatus, darkTheme: boolean): { bg: string; fg: string; border: string } {
  switch (status) {
    case 'dentro':
      return darkTheme
        ? { bg: 'rgba(16, 185, 129, 0.16)', fg: '#34D399', border: 'rgba(16, 185, 129, 0.45)' }
        : { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' };
    case 'acima':
      return darkTheme
        ? { bg: 'rgba(249, 115, 22, 0.18)', fg: '#FB923C', border: 'rgba(249, 115, 22, 0.48)' }
        : { bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' };
    case 'abaixo':
    case 'parcial':
      return darkTheme
        ? { bg: 'rgba(59, 130, 246, 0.18)', fg: '#60A5FA', border: 'rgba(59, 130, 246, 0.45)' }
        : { bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' };
    default:
      return darkTheme
        ? { bg: 'rgba(148, 163, 184, 0.14)', fg: '#94A3B8', border: 'rgba(148, 163, 184, 0.35)' }
        : { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' };
  }
}

async function drawComparisonCanvas(opts: ExportComparisonImageOptions): Promise<HTMLCanvasElement> {
  const { dataset, format, darkTheme, siteBase = '.', previewScale } = opts;
  const W = 2160;
  const H = format === 'story' ? 3840 : 2700;
  const isStory = format === 'story';

  const desiredScale = previewScale ?? 1.5;
  const { canvas, ctx } = createHiResExportCanvas(W, H, desiredScale);

  if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
    try {
      await (document as any).fonts.ready;
    } catch {}
  }

  const logoSrc = darkTheme
    ? `${siteBase}/img/logo-transparent.png`
    : `${siteBase}/img/logo-dark-text.png`;
  const logoImg = await loadImageSafe(logoSrc);

  // Paleta sóbria e elegante do portal (sem excesso de cores)
  const bg = darkTheme ? '#05080F' : '#F4F6FA';
  const cardBg = darkTheme ? '#0D1526' : '#FFFFFF';
  const innerBg = darkTheme ? '#070E1C' : '#F8FAFC';
  const borderCol = darkTheme ? '#233354' : '#CBD5E1';
  const textMain = darkTheme ? '#FFFFFF' : '#14213D';
  const textMuted = darkTheme ? '#94A3B8' : '#475569';
  const barPrevCol = darkTheme ? '#475569' : '#334155';
  const barObsCol = '#FF8244';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.84, H * 0.06, 60, W * 0.84, H * 0.06, W * 0.72);
  glow.addColorStop(0, darkTheme ? 'rgba(255, 130, 68, 0.10)' : 'rgba(20, 33, 61, 0.05)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const padX = 86;
  const topSafe = isStory ? 180 : 76;
  const botSafe = isStory ? 170 : 68;
  const contentW = W - padX * 2;
  let y = topSafe;

  // ============================================================================
  // CABEÇALHO (@tempoemriodasostras)
  // ============================================================================
  const logoH = isStory ? 128 : 102;
  if (logoImg) {
    const ratio = logoImg.width / Math.max(1, logoImg.height);
    ctx.drawImage(logoImg, padX, y, logoH * ratio, logoH);
  } else {
    ctx.fillStyle = textMain;
    ctx.font = '800 50px Inter, system-ui, sans-serif';
    ctx.fillText('TEMPO EM RIO DAS OSTRAS', padX, y + 62);
  }

  const tagText = '@tempoemriodasostras';
  ctx.font = '700 36px "JetBrains Mono", monospace';
  const tagPadX = 36;
  const tagW = ctx.measureText(tagText).width + tagPadX * 2;
  const tagH = 68;
  const tagX = W - padX - tagW;
  const tagY = y + Math.round((logoH - tagH) / 2);
  roundRectPath(ctx, tagX, tagY, tagW, tagH, 34);
  ctx.fillStyle = 'rgba(255, 130, 68, 0.14)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#FF8244';
  ctx.stroke();
  ctx.fillStyle = '#FF8244';
  ctx.textBaseline = 'middle';
  ctx.fillText(tagText, tagX + tagPadX, tagY + tagH / 2 + 1);
  ctx.textBaseline = 'alphabetic';

  y += isStory ? 196 : 162;

  // Título + Pílula do período
  const perText = dataset.periodBadge;
  ctx.font = '700 30px "JetBrains Mono", monospace';
  const perW = ctx.measureText(perText).width + 48;
  const perH = 62;
  const perX = W - padX - perW;
  const perY = y - 48;

  ctx.fillStyle = textMain;
  ctx.font = `800 ${isStory ? 70 : 62}px Inter, system-ui, sans-serif`;
  ctx.fillText('Previsto × Realizado', padX, y, Math.max(460, perX - padX - 24));

  roundRectPath(ctx, perX, perY, perW, perH, 16);
  ctx.fillStyle = darkTheme ? '#14213D' : '#E2E8F0';
  ctx.fill();
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#FF8244';
  ctx.font = '700 30px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(perText, perX + perW / 2, perY + perH / 2 + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  y += 42;
  ctx.fillStyle = textMuted;
  ctx.font = '600 30px Inter, system-ui, sans-serif';
  const subLine =
    dataset.excludedStationNotes.length > 0
      ? `Todas as variáveis · ${dataset.approvedStationsCount} estação(ões) aprovadas no QC (sinalizadas excluídas: ${dataset.excludedStationNotes.join(', ')})`
      : `Todas as variáveis em Rio das Ostras · ${dataset.approvedStationsCount}/${dataset.totalEvaluatedStations} estações aprovadas no controle de qualidade`;
  ctx.fillText(subLine, padX, y, contentW);

  // Legenda compacta Previsto vs Realizado
  y += 44;
  ctx.fillStyle = barPrevCol;
  roundRectPath(ctx, padX, y - 20, 34, 22, 6);
  ctx.fill();
  ctx.fillStyle = textMain;
  ctx.font = '700 28px "JetBrains Mono", monospace';
  ctx.fillText('PREVISTO (INMET/CPTEC/Open-Meteo)', padX + 48, y);

  const leg2X = padX + 740;
  ctx.fillStyle = barObsCol;
  roundRectPath(ctx, leg2X, y - 20, 34, 22, 6);
  ctx.fill();
  ctx.fillStyle = textMain;
  ctx.fillText('REALIZADO (Estações Aprovadas QC)', leg2X + 48, y);

  y += isStory ? 46 : 36;

  // ============================================================================
  // GRADE DAS 6 VARIÁVEIS (2 colunas × 3 linhas, proporção equilibrada)
  // ============================================================================
  const footerH = 104;
  const chartBlockH = isStory ? 1020 : 680;
  const chartGap = isStory ? 44 : 32;
  const gridAvailH = H - botSafe - footerH - chartBlockH - chartGap - y;
  const colGap = 32;
  const rowGap = isStory ? 34 : 26;
  const cols = 2;
  const rows = 3;
  const cardW = (contentW - colGap) / cols;
  const cardH = Math.floor((gridAvailH - rowGap * (rows - 1)) / rows);

  dataset.variables.slice(0, 6).forEach((v, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = padX + col * (cardW + colGap);
    const cy = y + row * (cardH + rowGap);

    roundRectPath(ctx, cx, cy, cardW, cardH, 26);
    ctx.fillStyle = cardBg;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = borderCol;
    ctx.stroke();

    // Faixa lateral discreta na paleta institucional (evita visual arco-íris)
    roundRectPath(ctx, cx, cy + 20, 8, cardH - 40, 4);
    ctx.fillStyle = v.observedNum !== null ? '#FF8244' : borderCol;
    ctx.fill();

    const cPad = 36;
    const innerW = cardW - cPad * 2;
    const sc = statusColors(v.status, darkTheme);

    // Linha 1: Nome da variável + Pílula de veredito
    ctx.font = '700 24px "JetBrains Mono", monospace';
    const badgeW = Math.min(360, ctx.measureText(v.statusLabel).width + 36);
    const badgeH = 46;
    const badgeX = cx + cardW - cPad - badgeW;
    const badgeY = cy + 26;

    ctx.fillStyle = textMain;
    ctx.font = `800 ${isStory ? 40 : 35}px Inter, system-ui, sans-serif`;
    ctx.fillText(v.label, cx + cPad, cy + 60, Math.max(240, badgeX - (cx + cPad) - 16));

    roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 12);
    ctx.fillStyle = sc.bg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = sc.border;
    ctx.stroke();
    ctx.fillStyle = sc.fg;
    ctx.font = '700 23px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.statusLabel, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1, badgeW - 14);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // Linha 2: Caixas PREVISTO vs REALIZADO com boa respiração
    const boxTop = cy + Math.round(cardH * 0.21);
    const boxH = Math.round(cardH * 0.34);
    const boxGap = 20;
    const halfW = (innerW - boxGap) / 2;

    // Caixa PREVISTO
    roundRectPath(ctx, cx + cPad, boxTop, halfW, boxH, 18);
    ctx.fillStyle = innerBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = borderCol;
    ctx.stroke();

    ctx.fillStyle = textMuted;
    ctx.font = '700 23px "JetBrains Mono", monospace';
    ctx.fillText('PREVISTO', cx + cPad + 22, boxTop + Math.round(boxH * 0.30));
    ctx.fillStyle = textMain;
    ctx.font = `800 ${isStory ? 48 : 40}px "JetBrains Mono", monospace`;
    ctx.fillText(v.forecastDisplay, cx + cPad + 22, boxTop + Math.round(boxH * 0.74), halfW - 36);

    // Caixa REALIZADO
    const obsX = cx + cPad + halfW + boxGap;
    roundRectPath(ctx, obsX, boxTop, halfW, boxH, 18);
    ctx.fillStyle = innerBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = v.observedNum !== null ? '#FF8244' : borderCol;
    ctx.stroke();

    ctx.fillStyle = '#FF8244';
    ctx.font = '700 23px "JetBrains Mono", monospace';
    ctx.fillText('REALIZADO', obsX + 22, boxTop + Math.round(boxH * 0.30));
    ctx.fillStyle = textMain;
    ctx.font = `800 ${isStory ? 48 : 40}px "JetBrains Mono", monospace`;
    ctx.fillText(v.observedDisplay, obsX + 22, boxTop + Math.round(boxH * 0.74), halfW - 36);

    // Linha 3: Barras comparativas proporcionais com rótulos claros
    const barSectionTop = boxTop + boxH + Math.round(cardH * 0.07);
    const barH = isStory ? 22 : 16;
    const labelColW = 136;
    const barStartX = cx + cPad + labelColW;
    const barMaxW = innerW - labelColW;
    const fVal = v.forecastNum ?? 0;
    const oVal = v.observedNum ?? 0;
    const refMax =
      v.id === 'pressure'
        ? Math.max(1030, fVal, oVal)
        : v.id === 'humidity'
          ? 100
          : Math.max(1, fVal, oVal) * 1.12;
    const refMin = v.id === 'pressure' ? 995 : 0;
    const norm = (val: number) => Math.max(0.04, Math.min(1, (val - refMin) / Math.max(1, refMax - refMin)));

    // Track Previsto
    ctx.fillStyle = textMuted;
    ctx.font = '700 21px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText('Previsto', cx + cPad, barSectionTop + barH / 2);
    roundRectPath(ctx, barStartX, barSectionTop, barMaxW, barH, 8);
    ctx.fillStyle = darkTheme ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
    ctx.fill();
    if (v.forecastNum !== null) {
      roundRectPath(ctx, barStartX, barSectionTop, barMaxW * norm(fVal), barH, 8);
      ctx.fillStyle = barPrevCol;
      ctx.fill();
    }

    // Track Realizado
    const barY2 = barSectionTop + barH + (isStory ? 20 : 14);
    ctx.fillStyle = '#FF8244';
    ctx.fillText('Realizado', cx + cPad, barY2 + barH / 2);
    roundRectPath(ctx, barStartX, barY2, barMaxW, barH, 8);
    ctx.fillStyle = darkTheme ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
    ctx.fill();
    if (v.observedNum !== null) {
      roundRectPath(ctx, barStartX, barY2, barMaxW * norm(oVal), barH, 8);
      ctx.fillStyle = barObsCol;
      ctx.fill();
    }
    ctx.textBaseline = 'alphabetic';

    // Linha 4: Diferença (Δ) + projeção/detalhe no rodapé do card
    const sepY = cy + cardH - (isStory ? 104 : 84);
    ctx.strokeStyle = darkTheme ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + cPad, sepY);
    ctx.lineTo(cx + cardW - cPad, sepY);
    ctx.stroke();

    const footLine1Y = sepY + (isStory ? 40 : 34);
    ctx.fillStyle = sc.fg;
    ctx.font = `800 ${isStory ? 28 : 25}px "JetBrains Mono", monospace`;
    ctx.fillText(`Δ ${v.deltaDisplay}`, cx + cPad, footLine1Y, 360);

    if (v.fullDayForecastNote) {
      ctx.fillStyle = textMuted;
      ctx.font = `600 ${isStory ? 24 : 22}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'right';
      ctx.fillText(v.fullDayForecastNote, cx + cardW - cPad, footLine1Y, innerW - 370);
      ctx.textAlign = 'left';
    }

    const footLine2Y = cy + cardH - (isStory ? 24 : 18);
    ctx.fillStyle = textMuted;
    ctx.font = `500 ${isStory ? 23 : 21}px Inter, system-ui, sans-serif`;
    ctx.fillText(v.detailLine, cx + cPad, footLine2Y, innerW);
  });

  // ============================================================================
  // PAINEL INFERIOR: GRÁFICO HORÁRIO COMPARATIVO (TEMPERATURA + CHUVA)
  // ============================================================================
  const chartTop = y + rows * cardH + (rows - 1) * rowGap + chartGap;
  roundRectPath(ctx, padX, chartTop, contentW, chartBlockH, 28);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = borderCol;
  ctx.stroke();

  const chPadX = 44;
  ctx.fillStyle = textMain;
  ctx.font = `800 ${isStory ? 38 : 34}px Inter, system-ui, sans-serif`;
  ctx.fillText('Curva Horária Comparativa — Temperatura (°C) e Chuva (mm)', padX + chPadX, chartTop + 56);

  // Legenda do gráfico inferior
  ctx.font = '700 24px "JetBrains Mono", monospace';
  const legY = chartTop + 98;
  ctx.strokeStyle = barPrevCol;
  ctx.lineWidth = 5;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.moveTo(padX + chPadX, legY - 8);
  ctx.lineTo(padX + chPadX + 54, legY - 8);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = textMuted;
  ctx.fillText('Temp. Prevista', padX + chPadX + 68, legY);

  ctx.strokeStyle = barObsCol;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(padX + chPadX + 320, legY - 8);
  ctx.lineTo(padX + chPadX + 374, legY - 8);
  ctx.stroke();
  ctx.fillStyle = textMain;
  ctx.fillText('Temp. Realizada (QC)', padX + chPadX + 388, legY);

  ctx.fillStyle = 'rgba(59, 130, 246, 0.35)';
  roundRectPath(ctx, padX + chPadX + 760, legY - 20, 28, 20, 4);
  ctx.fill();
  ctx.fillStyle = textMuted;
  ctx.fillText('Chuva Prevista', padX + chPadX + 802, legY);

  ctx.fillStyle = '#2563EB';
  roundRectPath(ctx, padX + chPadX + 1070, legY - 20, 28, 20, 4);
  ctx.fill();
  ctx.fillStyle = textMain;
  ctx.fillText('Chuva Realizada', padX + chPadX + 1112, legY);

  const series = dataset.hourlySeries;
  const plotX = padX + 110;
  const plotY = chartTop + 136;
  const plotW = contentW - 190;
  const plotH = chartBlockH - 216;

  if (series.length >= 2) {
    const tempsAll = series
      .flatMap((p) => [p.tempPrev, p.tempObs])
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const tMin = tempsAll.length ? Math.floor(Math.min(...tempsAll) - 1.5) : 18;
    const tMax = tempsAll.length ? Math.ceil(Math.max(...tempsAll) + 1.5) : 34;
    const tSpan = Math.max(4, tMax - tMin);

    const rainsAll = series
      .flatMap((p) => [p.rainPrev ?? 0, p.rainObs ?? 0])
      .filter((v) => Number.isFinite(v));
    const rMax = Math.max(4, ...rainsAll) * 1.25;

    const getX = (i: number) => plotX + (i / Math.max(1, series.length - 1)) * plotW;
    const getTY = (t: number) => plotY + plotH - ((t - tMin) / tSpan) * plotH;

    // Grade horizontal
    ctx.strokeStyle = darkTheme ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.fillStyle = textMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const gy = plotY + (s / steps) * plotH;
      const tVal = tMax - (s / steps) * tSpan;
      ctx.beginPath();
      ctx.moveTo(plotX, gy);
      ctx.lineTo(plotX + plotW, gy);
      ctx.stroke();
      ctx.fillText(`${tVal.toFixed(0)}°`, plotX - 16, gy);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // Barras de chuva prevista e realizada no fundo do gráfico
    const barUnit = Math.max(10, Math.min(24, (plotW / series.length) * 0.34));
    series.forEach((p, i) => {
      const x = getX(i);
      if (p.rainPrev && p.rainPrev > 0) {
        const bh = Math.max(6, (p.rainPrev / rMax) * (plotH * 0.55));
        ctx.fillStyle = 'rgba(59, 130, 246, 0.32)';
        roundRectPath(ctx, x - barUnit, plotY + plotH - bh, barUnit - 2, bh, 4);
        ctx.fill();
      }
      if (p.rainObs && p.rainObs > 0) {
        const bh = Math.max(6, (p.rainObs / rMax) * (plotH * 0.55));
        ctx.fillStyle = '#2563EB';
        roundRectPath(ctx, x + 2, plotY + plotH - bh, barUnit - 2, bh, 4);
        ctx.fill();
      }
    });

    // Linha tracejada: Temperatura Prevista
    ctx.beginPath();
    let startedPrev = false;
    series.forEach((p, i) => {
      if (p.tempPrev === null) return;
      const x = getX(i);
      const yy = getTY(p.tempPrev);
      if (!startedPrev) {
        ctx.moveTo(x, yy);
        startedPrev = true;
      } else {
        ctx.lineTo(x, yy);
      }
    });
    ctx.strokeStyle = barPrevCol;
    ctx.lineWidth = 6;
    ctx.setLineDash([16, 10]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Linha sólida: Temperatura Realizada (estações aprovadas no QC)
    ctx.beginPath();
    let startedObs = false;
    series.forEach((p, i) => {
      if (p.tempObs === null) return;
      const x = getX(i);
      const yy = getTY(p.tempObs);
      if (!startedObs) {
        ctx.moveTo(x, yy);
        startedObs = true;
      } else {
        ctx.lineTo(x, yy);
      }
    });
    ctx.strokeStyle = barObsCol;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Pontos destacados na curva realizada
    series.forEach((p, i) => {
      if (p.tempObs === null) return;
      if (i % 3 !== 0 && i !== series.length - 1) return;
      const x = getX(i);
      const yy = getTY(p.tempObs);
      ctx.beginPath();
      ctx.arc(x, yy, 9, 0, Math.PI * 2);
      ctx.fillStyle = cardBg;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = barObsCol;
      ctx.stroke();
    });

    // Eixo X (horários a cada 3h)
    ctx.fillStyle = textMuted;
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    series.forEach((p, i) => {
      const hr = Number(p.hora.slice(0, 2));
      if (hr % 3 === 0 || i === series.length - 1) {
        ctx.fillText(p.hora.slice(0, 2) + 'h', getX(i), plotY + plotH + 40);
      }
    });
    ctx.textAlign = 'left';
  } else {
    ctx.fillStyle = textMuted;
    ctx.font = '600 30px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Aguardando série horária do dia para curva comparativa', padX + contentW / 2, plotY + plotH / 2);
    ctx.textAlign = 'left';
  }

  // ============================================================================
  // RODAPÉ INSTITUCIONAL
  // ============================================================================
  const footerY = H - botSafe - 24;
  ctx.fillStyle = textMuted;
  ctx.font = '600 25px "JetBrains Mono", monospace';
  ctx.fillText(dataset.sourcesFooter, padX, footerY, contentW - 360);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#FF8244';
  ctx.font = '700 26px "JetBrains Mono", monospace';
  ctx.fillText('TEMPO EM RIO DAS OSTRAS', W - padX, footerY);
  ctx.textAlign = 'left';

  return canvas;
}

export async function renderForecastVsObservedPreviewUrl(
  opts: ExportComparisonImageOptions
): Promise<string> {
  const canvas = await drawComparisonCanvas({ ...opts, previewScale: opts.previewScale ?? 0.6 });
  return canvas.toDataURL('image/png');
}

export async function exportForecastVsObservedPng(
  opts: ExportComparisonImageOptions
): Promise<string> {
  const canvas = await drawComparisonCanvas({ ...opts, previewScale: 1.5 });
  const safeDate = opts.dataset.dateIso.replace(/-/g, '_');
  const tag = opts.format === 'story' ? 'stories_9x16' : 'post_4x5';
  const filename = `previsto_vs_realizado_${tag}_${safeDate}.png`;
  return exportCanvasToPngDownload(canvas, filename);
}
